import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { badRequest, conflict, notFound } from '../errors.js';
import { writeAudit } from '../lib/audit.js';
import { toSummary, type UserRow } from '../types.js';

const requestSchema = z.object({
  handle: z.string().regex(/^[A-Za-z0-9_]{3,20}$/, 'ユーザー名の形式が正しくありません'),
});
const idSchema = z.string().uuid();

interface FriendRow {
  id: string;
  requester_id: string;
  addressee_id: string;
  status: 'pending' | 'accepted';
  created_at: Date;
  responded_at: Date | null;
}

export function registerFriendRoutes(app: FastifyInstance) {
  app.get('/api/v1/friends', async (request) => {
    const me = app.requireUser(request);

    const { rows: accepted } = await app.pool.query<UserRow & { friendship_id: string; since: Date | null }>(
      `SELECT u.*, f.id AS friendship_id, f.responded_at AS since
         FROM friendships f
         JOIN users u ON u.id = CASE WHEN f.requester_id = $1 THEN f.addressee_id ELSE f.requester_id END
        WHERE (f.requester_id = $1 OR f.addressee_id = $1) AND f.status = 'accepted'
        ORDER BY f.responded_at DESC NULLS LAST`,
      [me.id],
    );

    const { rows: incoming } = await app.pool.query<UserRow & { friendship_id: string; requested_at: Date }>(
      `SELECT u.*, f.id AS friendship_id, f.created_at AS requested_at
         FROM friendships f JOIN users u ON u.id = f.requester_id
        WHERE f.addressee_id = $1 AND f.status = 'pending'
        ORDER BY f.created_at DESC`,
      [me.id],
    );

    const { rows: outgoing } = await app.pool.query<UserRow & { friendship_id: string; requested_at: Date }>(
      `SELECT u.*, f.id AS friendship_id, f.created_at AS requested_at
         FROM friendships f JOIN users u ON u.id = f.addressee_id
        WHERE f.requester_id = $1 AND f.status = 'pending'
        ORDER BY f.created_at DESC`,
      [me.id],
    );

    return {
      friends: accepted.map((u) => ({ ...toSummary(u), friendshipId: u.friendship_id, since: u.since })),
      incoming: incoming.map((u) => ({ ...toSummary(u), requestId: u.friendship_id, requestedAt: u.requested_at })),
      outgoing: outgoing.map((u) => ({ ...toSummary(u), requestId: u.friendship_id, requestedAt: u.requested_at })),
    };
  });

  app.post('/api/v1/friends/requests', async (request, reply) => {
    const me = app.requireUser(request);
    const input = requestSchema.parse(request.body);

    const { rows } = await app.pool.query<UserRow>(
      `SELECT * FROM users WHERE handle = $1 AND status = 'active'`,
      [input.handle.toLowerCase()],
    );
    const target = rows[0];
    if (!target) throw notFound('相手が見つかりません');
    if (target.id === me.id) throw badRequest('cannot_friend_self', '自分には申請できません');

    const blocked = await app.pool.query(
      `SELECT 1 FROM blocks
        WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)`,
      [me.id, target.id],
    );
    if ((blocked.rowCount ?? 0) > 0) throw notFound('相手が見つかりません');

    const { rows: existing } = await app.pool.query<FriendRow>(
      `SELECT * FROM friendships
        WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)
        LIMIT 1`,
      [me.id, target.id],
    );
    const row = existing[0];

    if (row?.status === 'accepted') throw conflict('already_friends', 'すでにフレンドです');

    if (row && row.status === 'pending') {
      if (row.requester_id === me.id) {
        throw conflict('request_pending', 'すでに申請しています');
      }
      // 相手から申請が来ていた → そのまま承認する
      await app.pool.query(
        `UPDATE friendships SET status = 'accepted', responded_at = now() WHERE id = $1`,
        [row.id],
      );
      await app.pool.query(
        `INSERT INTO notifications (user_id, kind, payload) VALUES ($1, 'friend_accepted', $2)`,
        [row.requester_id, JSON.stringify({ byUserId: me.id, byHandle: me.handle })],
      );
      await writeAudit(app.pool, {
        actorId: me.id,
        action: 'friend.accept',
        targetType: 'friendship',
        targetId: row.id,
        ip: request.ip,
        metadata: { via: 'request', userId: target.id },
      });
      await app.cityHub.refreshRelationsFor([me.id, target.id]);
      return reply.code(200).send({ id: row.id, status: 'accepted' });
    }

    const { rows: inserted } = await app.pool.query<{ id: string }>(
      `INSERT INTO friendships (requester_id, addressee_id, status) VALUES ($1, $2, 'pending') RETURNING id`,
      [me.id, target.id],
    );
    const friendshipId = inserted[0]!.id;
    await app.pool.query(
      `INSERT INTO notifications (user_id, kind, payload) VALUES ($1, 'friend_request', $2)`,
      [target.id, JSON.stringify({ fromUserId: me.id, fromHandle: me.handle, friendshipId })],
    );
    await writeAudit(app.pool, {
      actorId: me.id,
      action: 'friend.request',
      targetType: 'friendship',
      targetId: friendshipId,
      ip: request.ip,
      metadata: { userId: target.id },
    });
    return reply.code(201).send({ id: friendshipId, status: 'pending' });
  });

  app.post('/api/v1/friends/requests/:id/accept', async (request) => {
    const me = app.requireUser(request);
    const params = request.params as { id: string };
    if (!idSchema.safeParse(params.id).success) throw notFound();

    const { rows } = await app.pool.query<{ requester_id: string }>(
      `UPDATE friendships SET status = 'accepted', responded_at = now()
        WHERE id = $1 AND addressee_id = $2 AND status = 'pending'
        RETURNING requester_id`,
      [params.id, me.id],
    );
    const updated = rows[0];
    if (!updated) throw notFound('申請が見つかりません');

    await app.pool.query(
      `INSERT INTO notifications (user_id, kind, payload) VALUES ($1, 'friend_accepted', $2)`,
      [updated.requester_id, JSON.stringify({ byUserId: me.id, byHandle: me.handle })],
    );
    await writeAudit(app.pool, {
      actorId: me.id,
      action: 'friend.accept',
      targetType: 'friendship',
      targetId: params.id,
      ip: request.ip,
      metadata: { userId: updated.requester_id },
    });
    await app.cityHub.refreshRelationsFor([me.id, updated.requester_id]);
    return { id: params.id, status: 'accepted' };
  });

  app.delete('/api/v1/friends/:id', async (request, reply) => {
    const me = app.requireUser(request);
    const params = request.params as { id: string };
    if (!idSchema.safeParse(params.id).success) throw notFound();

    const { rows } = await app.pool.query<{ id: string; requester_id: string; addressee_id: string }>(
      `DELETE FROM friendships
        WHERE id = $1 AND (requester_id = $2 OR addressee_id = $2)
        RETURNING id, requester_id, addressee_id`,
      [params.id, me.id],
    );
    const removed = rows[0];
    if (!removed) throw notFound('フレンド関係が見つかりません');
    await writeAudit(app.pool, {
      actorId: me.id,
      action: 'friend.remove',
      targetType: 'friendship',
      targetId: params.id,
      ip: request.ip,
    });
    await app.cityHub.refreshRelationsFor([removed.requester_id, removed.addressee_id]);
    return reply.code(204).send();
  });
}
