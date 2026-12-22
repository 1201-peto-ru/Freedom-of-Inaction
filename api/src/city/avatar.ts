import type { Pool } from '../db.js';
import { badRequest } from '../errors.js';

export const AVATAR_SLOTS = ['hair', 'outfit', 'color', 'accessory'] as const;
export type AvatarSlot = (typeof AVATAR_SLOTS)[number];

export const DEFAULT_AVATAR = {
  hair: 'hair_short',
  outfit: 'outfit_casual',
  color: 'color_navy',
  accessory: 'acc_none',
} as const;

export type AvatarConfig = Record<AvatarSlot, string>;

export function normalizeAvatar(raw: unknown): AvatarConfig {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out = { ...DEFAULT_AVATAR } as AvatarConfig;
  for (const slot of AVATAR_SLOTS) {
    if (typeof src[slot] === 'string' && src[slot]) out[slot] = src[slot] as string;
  }
  return out;
}

export interface AvatarItemRow {
  id: string;
  name: string;
  kind: AvatarSlot;
  price_points: number;
  asset_key: string;
  color_hex: string | null;
}

/**
 * アバターの設定を検証して正規化する。
 * - 4つの枠（髪型・服装・色・小物）すべてに、実在するパーツを指定する必要がある
 * - 有料のパーツは user_inventory に持っているものだけ使える（第9段階で購入を実装）
 */
export async function resolveAvatar(
  pool: Pool,
  userId: string,
  input: unknown,
  current: unknown,
): Promise<AvatarConfig> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw badRequest('invalid_avatar', 'アバターの設定が正しくありません');
  }
  const patch = input as Record<string, unknown>;
  for (const key of Object.keys(patch)) {
    if (!(AVATAR_SLOTS as readonly string[]).includes(key)) {
      throw badRequest('invalid_avatar', 'アバターの項目が正しくありません');
    }
    if (typeof patch[key] !== 'string') {
      throw badRequest('invalid_avatar', 'アバターの値が正しくありません');
    }
  }
  const merged: AvatarConfig = { ...normalizeAvatar(current) };
  for (const slot of AVATAR_SLOTS) {
    if (typeof patch[slot] === 'string') merged[slot] = patch[slot] as string;
  }

  const keys = [...new Set(Object.values(merged))];
  const { rows: items } = await pool.query<AvatarItemRow>(
    `SELECT id, name, kind, price_points, asset_key, color_hex FROM avatar_items WHERE asset_key = ANY($1)`,
    [keys],
  );
  const byKey = new Map(items.map((item) => [item.asset_key, item]));
  for (const slot of AVATAR_SLOTS) {
    const item = byKey.get(merged[slot]);
    if (!item || item.kind !== slot) {
      throw badRequest('invalid_avatar', 'そのパーツは使えません');
    }
  }

  const paid = items.filter((item) => item.price_points > 0);
  if (paid.length > 0) {
    const { rows: owned } = await pool.query<{ item_id: string }>(
      `SELECT item_id FROM user_inventory WHERE user_id = $1 AND item_id = ANY($2)`,
      [userId, paid.map((i) => i.id)],
    );
    const ownedIds = new Set(owned.map((o) => o.item_id));
    for (const item of paid) {
      if (!ownedIds.has(item.id)) {
        throw badRequest('avatar_item_locked', 'まだ持っていないパーツです（第9段階のショッピングモールで購入できます）');
      }
    }
  }

  return merged;
}
