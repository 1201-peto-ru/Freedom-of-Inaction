import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { resolveAvatar } from '../city/avatar.js';
import { writeAudit } from '../lib/audit.js';
import { toSelf, type UserRow } from '../types.js';

const visibility = z.enum(['public', 'friends', 'self']);

const patchSchema = z.object({
  displayName: z.string().trim().min(1).max(40).optional(),
  bio: z.string().max(500).optional(),
  skills: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  avatar: z.record(z.string(), z.unknown()).optional(),
  profileVisibility: visibility.optional(),
  presenceVisibility: visibility.optional(),
});

export function registerMeRoutes(app: FastifyInstance) {
  app.get('/api/v1/me', async (request) => {
    const me = app.requireUser(request);
    return { user: toSelf(me) };
  });

  app.patch('/api/v1/me', async (request) => {
    const me = app.requireUser(request);
    const input = patchSchema.parse(request.body);

    const sets: string[] = [];
    const values: unknown[] = [];
    const push = (column: string, value: unknown) => {
      values.push(value);
      sets.push(`${column} = $${values.length}`);
    };

    if (input.displayName !== undefined) push('display_name', input.displayName);
    if (input.bio !== undefined) push('bio', input.bio);
    if (input.skills !== undefined) push('skills', input.skills);
    if (input.avatar !== undefined) {
      const avatar = await resolveAvatar(app.pool, me.id, input.avatar, me.avatar);
      push('avatar', JSON.stringify(avatar));
    }
    if (input.profileVisibility !== undefined) push('profile_visibility', input.profileVisibility);
    if (input.presenceVisibility !== undefined) push('presence_visibility', input.presenceVisibility);

    if (sets.length === 0) return { user: toSelf(me) };

    values.push(me.id);
    const { rows } = await app.pool.query<UserRow>(
      `UPDATE users SET ${sets.join(', ')}, updated_at = now() WHERE id = $${values.length} RETURNING *`,
      values,
    );
    const updated = rows[0]!;
    await writeAudit(app.pool, {
      actorId: me.id,
      action: 'profile.update',
      targetType: 'user',
      targetId: me.id,
      ip: request.ip,
      metadata: { fields: Object.keys(input) },
    });
    if (input.presenceVisibility !== undefined || input.profileVisibility !== undefined) {
      await app.cityHub.refreshRelationsFor([me.id]);
    }
    return { user: toSelf(updated) };
  });
}
