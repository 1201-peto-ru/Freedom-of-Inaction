import { createHash, randomBytes } from 'node:crypto';
import type { Pool } from '../db.js';
import type { UserRow } from '../types.js';

export const SESSION_COOKIE = 'sid';
export const CSRF_COOKIE = 'csrf';
export const CSRF_HEADER = 'x-csrf-token';

export function newToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}

export async function createSession(
  pool: Pool,
  userId: string,
  opts: { ip?: string | null; userAgent?: string | null; ttlDays: number },
): Promise<string> {
  const token = newToken();
  await pool.query(
    `INSERT INTO sessions (user_id, token_hash, ip, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, now() + make_interval(days => $5))`,
    [userId, hashToken(token), opts.ip ?? null, opts.userAgent ?? null, opts.ttlDays],
  );
  return token;
}

export async function findSessionUser(pool: Pool, token: string): Promise<UserRow | null> {
  const { rows } = await pool.query<UserRow>(
    `SELECT u.* FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1
        AND s.revoked_at IS NULL
        AND s.expires_at > now()
        AND u.status = 'active'`,
    [hashToken(token)],
  );
  return rows[0] ?? null;
}

export async function revokeSession(pool: Pool, token: string): Promise<void> {
  await pool.query(
    `UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`,
    [hashToken(token)],
  );
}
