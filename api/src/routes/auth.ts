import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { conflict, HttpError, unauthorized } from '../errors.js';
import { writeAudit } from '../lib/audit.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import {
  CSRF_COOKIE,
  SESSION_COOKIE,
  createSession,
  newToken,
  revokeSession,
} from '../lib/session.js';
import { toSelf, type UserRow } from '../types.js';

const registerSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(10).max(200),
  handle: z.string().regex(/^[a-z0-9_]{3,20}$/, '半角英小文字・数字・_ の3〜20文字'),
  displayName: z.string().trim().min(1).max(40),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(200),
});

function setSessionCookie(app: FastifyInstance, reply: FastifyReply, token: string) {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: app.config.COOKIE_SECURE,
    sameSite: 'lax',
    path: '/',
    maxAge: app.config.SESSION_TTL_DAYS * 24 * 60 * 60,
  });
}

export function registerAuthRoutes(app: FastifyInstance) {
  const authLimit = {
    rateLimit: { max: app.config.AUTH_RATE_LIMIT_MAX, timeWindow: '1 minute' as const },
  };

  // CSRF トークンを配る（ログイン前にも必要）
  app.get('/api/v1/auth/csrf', async (_request, reply) => {
    const token = newToken(24);
    reply.setCookie(CSRF_COOKIE, token, {
      httpOnly: false, // 画面の JavaScript が読んでヘッダーに載せる
      secure: app.config.COOKIE_SECURE,
      sameSite: 'lax',
      path: '/',
      maxAge: 7 * 24 * 60 * 60,
    });
    return { csrfToken: token };
  });

  app.post('/api/v1/auth/register', { config: authLimit }, async (request, reply) => {
    const input = registerSchema.parse(request.body);
    const email = input.email.toLowerCase();
    const handle = input.handle.toLowerCase();

    const existing = await app.pool.query<{ email: string; handle: string }>(
      'SELECT email, handle FROM users WHERE email = $1 OR handle = $2',
      [email, handle],
    );
    if (existing.rows.some((r) => r.email === email)) {
      throw conflict('email_taken', 'このメールアドレスは登録済みです');
    }
    if (existing.rows.some((r) => r.handle === handle)) {
      throw conflict('handle_taken', 'このユーザー名は使われています');
    }

    const passwordHash = await hashPassword(input.password);
    const { rows } = await app.pool.query<UserRow>(
      `INSERT INTO users (email, password_hash, handle, display_name)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [email, passwordHash, handle, input.displayName],
    );
    const user = rows[0]!;

    const token = await createSession(app.pool, user.id, {
      ip: request.ip,
      userAgent: request.headers['user-agent'] ?? null,
      ttlDays: app.config.SESSION_TTL_DAYS,
    });
    setSessionCookie(app, reply, token);
    await writeAudit(app.pool, {
      actorId: user.id,
      action: 'auth.register',
      targetType: 'user',
      targetId: user.id,
      ip: request.ip,
    });
    return reply.code(201).send({ user: toSelf(user) });
  });

  app.post('/api/v1/auth/login', { config: authLimit }, async (request, reply) => {
    const input = loginSchema.parse(request.body);
    const email = input.email.toLowerCase();

    const { rows: attemptRows } = await app.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM login_attempts
        WHERE email = $1 AND created_at > now() - make_interval(mins => $2)`,
      [email, app.config.LOGIN_LOCK_MINUTES],
    );
    if ((attemptRows[0]?.n ?? 0) >= app.config.LOGIN_MAX_FAILURES) {
      throw new HttpError(
        429,
        'too_many_attempts',
        'ログインの失敗が続いています。しばらく待ってからお試しください',
      );
    }

    const { rows } = await app.pool.query<UserRow>('SELECT * FROM users WHERE email = $1', [email]);
    const user = rows[0];
    const ok = user?.password_hash ? await verifyPassword(user.password_hash, input.password) : false;

    if (!user || !ok || user.status !== 'active') {
      await app.pool.query('INSERT INTO login_attempts (email, ip) VALUES ($1, $2)', [email, request.ip]);
      await writeAudit(app.pool, {
        actorId: user?.id ?? null,
        action: 'auth.login_failed',
        targetType: 'user',
        targetId: user?.id ?? null,
        ip: request.ip,
        metadata: { email },
      });
      throw new HttpError(401, 'invalid_credentials', 'メールアドレスかパスワードが違います');
    }

    await app.pool.query('DELETE FROM login_attempts WHERE email = $1', [email]);
    await app.pool.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);

    const token = await createSession(app.pool, user.id, {
      ip: request.ip,
      userAgent: request.headers['user-agent'] ?? null,
      ttlDays: app.config.SESSION_TTL_DAYS,
    });
    setSessionCookie(app, reply, token);
    await writeAudit(app.pool, {
      actorId: user.id,
      action: 'auth.login',
      targetType: 'user',
      targetId: user.id,
      ip: request.ip,
    });
    return { user: toSelf({ ...user, last_login_at: new Date() }) };
  });

  app.post('/api/v1/auth/logout', async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE];
    if (token) await revokeSession(app.pool, token);
    if (request.user) {
      await writeAudit(app.pool, {
        actorId: request.user.id,
        action: 'auth.logout',
        targetType: 'user',
        targetId: request.user.id,
        ip: request.ip,
      });
    }
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.code(204).send();
  });

  app.get('/api/v1/auth/session', async (request) => {
    return { user: request.user ? toSelf(request.user) : null };
  });
}
