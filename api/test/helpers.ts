import { createHash, randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig, type Config } from '../src/config.js';
import { createPool, type Pool } from '../src/db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const TEST_DB =
  process.env.TEST_DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5433/freedom_test';

export async function migrate(pool: Pool): Promise<void> {
  const dir = path.resolve(__dirname, '../../db/migrations');
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const sql = await readFile(path.join(dir, file), 'utf8');
    await pool.query(sql);
  }
}

export async function truncateAll(pool: Pool): Promise<void> {
  await pool.query(
    `TRUNCATE users, oauth_accounts, sessions, friendships, blocks, notifications,
              point_transactions, login_attempts, audit_logs RESTART IDENTITY CASCADE`,
  );
}

export function testConfig(): Config {
  return loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: TEST_DB,
    APP_ORIGIN: 'http://localhost:3000',
    SESSION_SECRET: 'test-secret-test-secret-test-secret',
    COOKIE_SECURE: 'false',
    RATE_LIMIT_MAX: '100000',
    AUTH_RATE_LIMIT_MAX: '100000',
    LOGIN_MAX_FAILURES: '5',
    LOGIN_LOCK_MINUTES: '15',
  } as NodeJS.ProcessEnv);
}

export async function createTestApp(now?: () => number): Promise<{ app: FastifyInstance; pool: Pool }> {
  const pool = createPool(TEST_DB);
  const config = testConfig();
  const app = await buildApp({ config, pool, now });
  return { app, pool };
}

/** パスワード登録を通さずに、テスト用のユーザーと有効なセッションを直接作る（WebSocket テスト用） */
export async function makeUserWithSession(
  pool: Pool,
  handle: string,
  opts: { presenceVisibility?: 'public' | 'friends' | 'self'; avatar?: Record<string, unknown> } = {},
): Promise<{ userId: string; token: string; cookie: string }> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO users (email, handle, display_name, email_verified_at, presence_visibility, avatar)
     VALUES ($1, $2, $3, now(), $4, $5) RETURNING id`,
    [
      `${handle}@example.com`,
      handle,
      handle,
      opts.presenceVisibility ?? 'public',
      JSON.stringify(opts.avatar ?? {}),
    ],
  );
  const userId = rows[0]!.id;
  const token = randomBytes(24).toString('base64url');
  const hash = createHash('sha256').update(token).digest();
  await pool.query(
    `INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 day')`,
    [userId, hash],
  );
  return { userId, token, cookie: `sid=${token}` };
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export class TestClient {
  cookies = new Map<string, string>();

  constructor(private app: FastifyInstance) {}

  private cookieHeader(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  private absorb(res: { headers: Record<string, unknown> }): void {
    const raw = res.headers['set-cookie'];
    const arr = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
    for (const sc of arr) {
      const [pair] = sc.split(';');
      const idx = pair.indexOf('=');
      if (idx < 0) continue;
      const name = pair.slice(0, idx).trim();
      const value = pair.slice(idx + 1).trim();
      const wiped = /Max-Age=0/i.test(sc) || /Expires=Thu, 01 Jan 1970/i.test(sc);
      if (!value || wiped) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  async raw(method: Method, url: string, body?: unknown, extraHeaders: Record<string, string> = {}) {
    const headers: Record<string, string> = { ...extraHeaders };
    if (this.cookies.size) headers.cookie = this.cookieHeader();
    if (body !== undefined) headers['content-type'] = 'application/json';
    const csrf = this.cookies.get('csrf');
    if (csrf && method !== 'GET' && !('x-csrf-token' in extraHeaders)) {
      headers['x-csrf-token'] = csrf;
    }
    const res = await this.app.inject({ method, url, headers, payload: body as never });
    this.absorb(res);
    return res;
  }

  async json<T = any>(method: Method, url: string, body?: unknown) {
    const res = await this.raw(method, url, body);
    let parsed: T | null = null;
    try {
      parsed = res.json() as T;
    } catch {
      parsed = null;
    }
    return { status: res.statusCode, body: parsed as T };
  }

  async ensureCsrf(): Promise<void> {
    if (!this.cookies.has('csrf')) await this.raw('GET', '/api/v1/auth/csrf');
  }

  async register(input: { email: string; password?: string; handle: string; displayName?: string }) {
    await this.ensureCsrf();
    return this.json('POST', '/api/v1/auth/register', {
      password: 'correct horse battery',
      displayName: input.handle,
      ...input,
    });
  }
}
