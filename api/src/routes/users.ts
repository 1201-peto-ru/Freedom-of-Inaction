import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { notFound, badRequest } from '../errors.js';
import { writeAudit } from '../lib/audit.js';
import { toPublicProfile, toSelf, type UserRow } from '../types.js';

const idSchema = z.string().uuid();
const handleSchema = z.string().regex(/^[A-Za-z0-9_]{3,20}$/);

type Relation = 'none' | 'pending_out' | 'pending_in' | 'accepted';

async function getRelation(app: FastifyInstance, meId: string | null, targetId: string): Promise<Relation> {
  if (!meId || meId === targetId) return 'none';
  const { rows } = await app.pool.query<{ requester_id: string; status: string }>(
    `SELECT requester_id, status FROM friendships
      WHERE (requester_id = $1 AND addressee_id = $2)
         OR (requester_id = $2 AND addressee_id = $1)
      LIMIT 1`,
    [meId, targetId],
  );
  const row = rows[0];
  if (!row) return 'none';
  if (row.status === 'accepted') return 'accepted';
  return row.requester_id === meId ? 'pending_out' : 'pending_in';
}

async function isBlockedEitherWay(app: FastifyInstance, a: string, b: string): Promise<boolean> {
  const { rowCount } = await app.pool.query(
    'SELECT 1 FROM blocks WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)',
    [a, b],
  );
  return (rowCount ?? 0) > 0;
}

export function registerUserRoutes(app: FastifyInstance) {
  app.get('/api/v1/users/:handle', async (request) => {
    const params = request.params as { handle: string };
    if (!handleSchema.safeParse(params.handle).success) throw notFound();
    const { rows } = await app.pool.query<UserRow>(
      `SELECT * FROM users WHERE handle = $1 AND status = 'active'`,
      [params.handle.toLowerCase()],
    );
    const target = rows[0];
    if (!target) throw notFound();

    const me = request.user;
    if (me && me.id === target.id) {
      return { profile: toSelf(target), relationship: 'self' };
    }

    if (me && (await isBlockedEitherWay(app, me.id, target.id))) {
      // ブロックしている・されている相手は存在を教えない
      throw notFound();
    }

    const relationship = await getRelation(app, me?.id ?? null, target.id);

    const allowed =
      target.profile_visibility === 'public' ||
      (target.profile_visibility === 'friends' && relationship === 'accepted');

    if (!allowed) throw notFound();

    return { profile: toPublicProfile(target), relationship };
  });

  app.post('/api/v1/users/:id/block', async (request, reply) => {
    const me = app.requireUser(request);
    const params = request.params as { id: string };
    if (!idSchema.safeParse(params.id).success) throw badRequest('invalid_id', 'ID が正しくありません');
    if (params.id === me.id) throw badRequest('cannot_block_self', '自分はブロックできません');

    const { rowCount } = await app.pool.query(`SELECT 1 FROM users WHERE id = $1 AND status = 'active'`, [params.id]);
    if (!rowCount) throw notFound();

    await app.pool.query(
      'INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [me.id, params.id],
    );
    // ブロックしたらフレンド関係は解除（申請も消える）
    await app.pool.query(
      `DELETE FROM friendships
        WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)`,
      [me.id, params.id],
    );
    await writeAudit(app.pool, {
      actorId: me.id,
      action: 'user.block',
      targetType: 'user',
      targetId: params.id,
      ip: request.ip,
    });
    // 都市内でも互いに見えなくなる（サーバー側で配信を止める）
    await app.cityHub.refreshRelationsFor([me.id, params.id]);
    return reply.code(204).send();
  });

  app.delete('/api/v1/users/:id/block', async (request, reply) => {
    const me = app.requireUser(request);
    const params = request.params as { id: string };
    if (!idSchema.safeParse(params.id).success) throw badRequest('invalid_id', 'ID が正しくありません');
    await app.pool.query('DELETE FROM blocks WHERE blocker_id = $1 AND blocked_id = $2', [me.id, params.id]);
    await writeAudit(app.pool, {
      actorId: me.id,
      action: 'user.unblock',
      targetType: 'user',
      targetId: params.id,
      ip: request.ip,
    });
    await app.cityHub.refreshRelationsFor([me.id, params.id]);
    return reply.code(204).send();
  });
}
