import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AVATAR_SLOTS, normalizeAvatar, resolveAvatar, type AvatarItemRow, type AvatarSlot } from '../city/avatar.js';
import { LAYOUT } from '../city/layout.js';
import { writeAudit } from '../lib/audit.js';
import { toSelf, type UserRow } from '../types.js';

const avatarPatchSchema = z
  .object({
    hair: z.string().min(1).max(64).optional(),
    outfit: z.string().min(1).max(64).optional(),
    color: z.string().min(1).max(64).optional(),
    accessory: z.string().min(1).max(64).optional(),
  })
  .strict();

interface CatalogItemRow extends AvatarItemRow {
  sort_order: number;
}

interface StoreRow {
  slug: string;
  name: string;
  kind: 'official' | 'partner';
  description: string;
  link_url: string | null;
  asset_key: string;
}

export function registerWorldRoutes(app: FastifyInstance) {
  // 都市の環境（昼夜・季節）とレイアウト。昼夜はサーバー時刻から決まる。
  app.get('/api/v1/world/state', async () => {
    await app.cityHub.refreshEnvironment();
    return {
      environment: app.cityHub.environment,
      layout: LAYOUT,
      layoutVersion: LAYOUT.version,
    };
  });

  app.get('/api/v1/world/layout', async () => ({ layout: LAYOUT, layoutVersion: LAYOUT.version }));

  // アバターのパーツ一覧（持っているもの・装着中・使えるか）と店舗
  app.get('/api/v1/world/catalog', async (request) => {
    const me = app.requireUser(request);
    const { rows: items } = await app.pool.query<CatalogItemRow>(
      `SELECT id, name, kind, price_points, asset_key, color_hex, sort_order
         FROM avatar_items ORDER BY sort_order, asset_key`,
    );
    const { rows: inventory } = await app.pool.query<{ item_id: string }>(
      `SELECT item_id FROM user_inventory WHERE user_id = $1`,
      [me.id],
    );
    const ownedIds = new Set(inventory.map((r) => r.item_id));
    const avatar = normalizeAvatar(me.avatar);
    const { rows: stores } = await app.pool.query<StoreRow>(
      `SELECT slug, name, kind, description, link_url, asset_key
         FROM shop_stores ORDER BY sort_order, slug`,
    );

    return {
      avatar,
      slots: AVATAR_SLOTS,
      items: items.map((item) => {
        const owned = item.price_points === 0 || ownedIds.has(item.id);
        const equipped = avatar[item.kind as AvatarSlot] === item.asset_key;
        return {
          id: item.id,
          name: item.name,
          kind: item.kind,
          pricePoints: item.price_points,
          assetKey: item.asset_key,
          colorHex: item.color_hex,
          owned,
          equipped,
          available: owned,
        };
      }),
      stores: stores.map((s) => ({
        slug: s.slug,
        name: s.name,
        kind: s.kind,
        description: s.description,
        linkUrl: s.link_url,
        assetKey: s.asset_key,
      })),
    };
  });

  // アバターの着せ替え（アカウント設定）
  app.put('/api/v1/avatar', async (request) => {
    const me = app.requireUser(request);
    const input = avatarPatchSchema.parse(request.body ?? {});
    const avatar = await resolveAvatar(app.pool, me.id, input, me.avatar);
    const { rows } = await app.pool.query<UserRow>(
      `UPDATE users SET avatar = $1, updated_at = now() WHERE id = $2 RETURNING *`,
      [JSON.stringify(avatar), me.id],
    );
    await writeAudit(app.pool, {
      actorId: me.id,
      action: 'avatar.update',
      targetType: 'user',
      targetId: me.id,
      ip: request.ip,
      metadata: { avatar },
    });
    // 次の入場・再接続から新しいアバターが反映される（切断はしない）
    return { user: toSelf(rows[0]!), avatar };
  });
}
