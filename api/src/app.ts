import path from 'node:path';
import cookie from '@fastify/cookie';
import formbody from '@fastify/formbody';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import type { Config } from './config.js';
import type { Pool } from './db.js';
import { HttpError, forbidden, unauthorized } from './errors.js';
import { safeEqual } from './lib/compare.js';
import { normalizeAvatar } from './city/avatar.js';
import { CityHub } from './city/hub.js';
import { CSRF_COOKIE, CSRF_HEADER, SESSION_COOKIE, findSessionUser } from './lib/session.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerFriendRoutes } from './routes/friends.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerMeRoutes } from './routes/me.js';
import { registerOAuthRoutes } from './routes/oauth.js';
import { registerUserRoutes } from './routes/users.js';
import { registerWorldRoutes } from './routes/world.js';
import type { UserRow } from './types.js';

declare module 'fastify' {
  interface FastifyInstance {
    config: Config;
    pool: Pool;
    cityHub: CityHub;
    requireUser: (request: FastifyRequest) => UserRow;
  }
  interface FastifyRequest {
    user: UserRow | null;
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
// OAuth のコールバックは外部からの POST（Apple の form_post）を含むため CSRF 検査の対象外。
// state クッキーとの照合で保護する。
const CSRF_EXEMPT = [/^\/api\/v1\/auth\/oauth\/[a-z]+\/callback$/];

export interface BuildAppOptions {
  config: Config;
  pool: Pool;
  webRoot?: string;
  /** 現在時刻（テストで差し替え可能） */
  now?: () => number;
}

export async function buildApp({ config, pool, webRoot, now }: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: config.NODE_ENV === 'test' ? false : { level: config.NODE_ENV === 'development' ? 'info' : 'warn' },
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 64 * 1024,
  });

  app.decorate('config', config);
  app.decorate('pool', pool);
  const cityHub = new CityHub({ pool, now });
  app.decorate('cityHub', cityHub);
  app.decorateRequest('user', null);
  app.decorate('requireUser', (request: FastifyRequest): UserRow => {
    if (!request.user) throw unauthorized();
    return request.user;
  });

  await app.register(cookie);
  await app.register(formbody);
  await app.register(websocket, { options: { maxPayload: 2048 } });
  await app.register(rateLimit, {
    global: true,
    max: config.RATE_LIMIT_MAX,
    timeWindow: '1 minute',
    keyGenerator: (req) => req.ip ?? 'unknown',
    errorResponseBuilder: () => ({
      error: { code: 'rate_limited', message: '回数が多すぎます。少し待ってからお試しください' },
    }),
  });

  // セッションの読み込み
  app.addHook('onRequest', async (request) => {
    request.user = null;
    const token = request.cookies[SESSION_COOKIE];
    if (token) {
      request.user = await findSessionUser(pool, token);
    }
  });

  // CSRF（状態を変えるメソッドのみ）: Origin の確認 + ダブルサブミット
  app.addHook('preHandler', async (request) => {
    if (SAFE_METHODS.has(request.method)) return;
    const routePath = request.url.split('?')[0] ?? '';
    if (CSRF_EXEMPT.some((re) => re.test(routePath))) return;
    const origin = request.headers.origin;
    if (origin && origin !== config.APP_ORIGIN) {
      // プレビュー用のリバースプロキシ経由では、転送されたホストと Origin が一致する。
      // 同一ホスト（スキームを除く）からのリクエストは同じサイトからのものとして許可する。
      let sameHost = false;
      try {
        const u = new URL(origin);
        const forwarded = request.headers['x-forwarded-host'];
        const forwardedHost = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim();
        const host = forwardedHost || request.headers.host;
        sameHost = Boolean(host) && u.host === host;
      } catch {
        sameHost = false;
      }
      if (!sameHost) {
        throw forbidden('csrf_origin', '許可されていない送信元からのリクエストです');
      }
    }
    const cookieToken = request.cookies[CSRF_COOKIE];
    const headerToken = request.headers[CSRF_HEADER];
    if (
      !cookieToken ||
      typeof headerToken !== 'string' ||
      !safeEqual(cookieToken, headerToken)
    ) {
      throw forbidden('csrf_failed', 'CSRF トークンが確認できませんでした');
    }
  });

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({
        error: {
          code: 'invalid_input',
          message: '入力が正しくありません',
          details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      });
    }
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({ error: { code: err.code, message: err.message } });
    }
    const code = (err as { code?: string }).code;
    if (code === '23505') {
      return reply.code(409).send({ error: { code: 'conflict', message: 'すでに存在します' } });
    }
    if (code === '23514' || code === '23503') {
      return reply.code(400).send({ error: { code: 'invalid_input', message: '条件を満たしていません' } });
    }
    request.log.error(err);
    return reply.code(500).send({ error: { code: 'internal_error', message: 'サーバーで問題が起きました' } });
  });

  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/')) {
      return reply.code(404).send({ error: { code: 'not_found', message: '見つかりません' } });
    }
    return reply.code(404).type('text/plain; charset=utf-8').send('見つかりません');
  });

  app.addHook('onReady', async () => {
    cityHub.start();
  });
  app.addHook('onClose', async () => {
    cityHub.close();
  });

  // 都市のリアルタイム接続（位置・アバター・昼夜）。ログインが必要。
  app.get('/ws/city', { websocket: true, config: { rateLimit: false } }, (socket, request) => {
    const user = request.user;
    if (!user) {
      socket.close(4401, 'unauthorized');
      return;
    }
    cityHub.handleConnection(socket, {
      id: user.id,
      handle: user.handle,
      displayName: user.display_name,
      avatar: normalizeAvatar(user.avatar),
      presenceVisibility: user.presence_visibility,
    });
  });

  registerHealthRoutes(app);
  registerAuthRoutes(app);
  registerOAuthRoutes(app);
  registerMeRoutes(app);
  registerUserRoutes(app);
  registerFriendRoutes(app);
  registerWorldRoutes(app);

  if (webRoot) {
    await app.register(fastifyStatic, {
      root: path.resolve(webRoot),
      index: ['index.html'],
      cacheControl: false,
    });
  }

  return app;
}
