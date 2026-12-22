import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { SignJWT, createRemoteJWKSet, importPKCS8, jwtVerify } from 'jose';
import type { Config } from '../config.js';
import { HttpError, notFound } from '../errors.js';
import { writeAudit } from '../lib/audit.js';
import { createSession } from '../lib/session.js';
import type { UserRow } from '../types.js';

export type Provider = 'google' | 'github' | 'discord' | 'apple';
const PROVIDERS: Provider[] = ['google', 'github', 'discord', 'apple'];
const OAUTH_COOKIE = 'oa';
const OAUTH_COOKIE_MAX_AGE = 600; // 10 分

interface OAuthState {
  p: Provider;
  state: string;
  verifier: string;
  nonce?: string;
  exp: number;
}

interface ProviderSettings {
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string;
  clientId: string;
  clientSecret: string | null; // Apple は実行時に署名した JWT を作る
  pkce: boolean;
  extraAuthParams?: Record<string, string>;
}

function isProvider(v: string): v is Provider {
  return (PROVIDERS as string[]).includes(v);
}

function packState(obj: OAuthState, secret: string): string {
  const body = Buffer.from(JSON.stringify(obj)).toString('base64url');
  const sig = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function unpackState(cookieValue: string, secret: string): OAuthState | null {
  const [body, sig] = cookieValue.split('.');
  if (!body || !sig) return null;
  const expected = createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as OAuthState;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp * 1000 < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function providerSettings(provider: Provider, config: Config): ProviderSettings | null {
  switch (provider) {
    case 'google':
      if (!config.GOOGLE_CLIENT_ID || !config.GOOGLE_CLIENT_SECRET) return null;
      return {
        authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
        tokenUrl: 'https://oauth2.googleapis.com/token',
        scopes: 'openid email profile',
        clientId: config.GOOGLE_CLIENT_ID,
        clientSecret: config.GOOGLE_CLIENT_SECRET,
        pkce: true,
      };
    case 'github':
      if (!config.GITHUB_CLIENT_ID || !config.GITHUB_CLIENT_SECRET) return null;
      return {
        authorizeUrl: 'https://github.com/login/oauth/authorize',
        tokenUrl: 'https://github.com/login/oauth/access_token',
        scopes: 'read:user user:email',
        clientId: config.GITHUB_CLIENT_ID,
        clientSecret: config.GITHUB_CLIENT_SECRET,
        pkce: false,
      };
    case 'discord':
      if (!config.DISCORD_CLIENT_ID || !config.DISCORD_CLIENT_SECRET) return null;
      return {
        authorizeUrl: 'https://discord.com/oauth2/authorize',
        tokenUrl: 'https://discord.com/api/oauth2/token',
        scopes: 'identify email',
        clientId: config.DISCORD_CLIENT_ID,
        clientSecret: config.DISCORD_CLIENT_SECRET,
        pkce: false,
      };
    case 'apple':
      if (
        !config.APPLE_CLIENT_ID ||
        !config.APPLE_TEAM_ID ||
        !config.APPLE_KEY_ID ||
        !config.APPLE_PRIVATE_KEY
      ) {
        return null;
      }
      return {
        authorizeUrl: 'https://appleid.apple.com/auth/authorize',
        tokenUrl: 'https://appleid.apple.com/auth/token',
        scopes: 'name email',
        clientId: config.APPLE_CLIENT_ID,
        clientSecret: null, // 呼び出し時に JWT を署名する
        pkce: false,
        extraAuthParams: { response_mode: 'form_post' },
      };
  }
}

async function appleClientSecret(config: Config): Promise<string> {
  const pem = (config.APPLE_PRIVATE_KEY ?? '').replace(/\\n/g, '\n');
  const key = await importPKCS8(pem, 'ES256');
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: config.APPLE_KEY_ID! })
    .setIssuer(config.APPLE_TEAM_ID!)
    .setSubject(config.APPLE_CLIENT_ID!)
    .setAudience('https://appleid.apple.com')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(key);
}

function callbackUrl(config: Config, provider: Provider): string {
  return `${config.APP_ORIGIN}/api/v1/auth/oauth/${provider}/callback`;
}

interface OAuthProfile {
  providerUserId: string;
  email: string | null;
  emailVerified: boolean;
  displayName: string | null;
}

async function fetchProfile(
  provider: Provider,
  accessToken: string | null,
  idToken: string | null,
  expectedNonce: string | undefined,
  config: Config,
): Promise<OAuthProfile> {
  if (provider === 'google') {
    const res = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) throw new Error('google userinfo failed');
    const data = (await res.json()) as {
      sub: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
    };
    return {
      providerUserId: data.sub,
      email: data.email ?? null,
      emailVerified: Boolean(data.email_verified),
      displayName: data.name ?? null,
    };
  }

  if (provider === 'github') {
    const headers = {
      authorization: `Bearer ${accessToken}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'freedom-of-inaction',
    };
    const res = await fetch('https://api.github.com/user', { headers });
    if (!res.ok) throw new Error('github user failed');
    const data = (await res.json()) as { id: number; login: string; name?: string | null; email?: string | null };
    let email = data.email ?? null;
    let verified = false;
    if (!email) {
      const res2 = await fetch('https://api.github.com/user/emails', { headers });
      if (res2.ok) {
        const emails = (await res2.json()) as { email: string; primary: boolean; verified: boolean }[];
        const primary = emails.find((e) => e.primary) ?? emails[0];
        if (primary) {
          email = primary.email;
          verified = primary.verified;
        }
      }
    } else {
      verified = true;
    }
    return {
      providerUserId: String(data.id),
      email,
      emailVerified: verified,
      displayName: data.name ?? data.login,
    };
  }

  if (provider === 'discord') {
    const res = await fetch('https://discord.com/api/users/@me', {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) throw new Error('discord user failed');
    const data = (await res.json()) as {
      id: string;
      username: string;
      global_name?: string | null;
      email?: string | null;
      verified?: boolean;
    };
    return {
      providerUserId: data.id,
      email: data.email ?? null,
      emailVerified: Boolean(data.verified),
      displayName: data.global_name ?? data.username,
    };
  }

  // Apple: id_token を Apple の公開鍵で検証する
  if (!idToken) throw new Error('apple id_token missing');
  const jwks = createRemoteJWKSet(new URL('https://appleid.apple.com/auth/keys'));
  const { payload } = await jwtVerify(idToken, jwks, {
    issuer: 'https://appleid.apple.com',
    audience: config.APPLE_CLIENT_ID!,
  });
  if (expectedNonce && payload.nonce !== expectedNonce) {
    throw new Error('apple nonce mismatch');
  }
  return {
    providerUserId: String(payload.sub),
    email: typeof payload.email === 'string' ? payload.email : null,
    emailVerified: payload.email_verified === true || payload.email_verified === 'true',
    displayName: null, // Apple は名前を最初の認可時しか返さない
  };
}

function makeHandleBase(provider: Provider, providerUserId: string): string {
  const cleaned = `${provider}${providerUserId}`.toLowerCase().replace(/[^a-z0-9_]/g, '');
  return (cleaned.slice(0, 14) || 'user').padEnd(3, '0');
}

async function findOrCreateUser(
  app: FastifyInstance,
  provider: Provider,
  profile: OAuthProfile,
): Promise<UserRow> {
  const { rows: linked } = await app.pool.query<UserRow>(
    `SELECT u.* FROM oauth_accounts o JOIN users u ON u.id = o.user_id
      WHERE o.provider = $1 AND o.provider_user_id = $2`,
    [provider, profile.providerUserId],
  );
  if (linked[0]) return linked[0];

  // 同じメールの既存ユーザーがいれば連携する（メール確認済みのときだけ）
  let user: UserRow | undefined;
  if (profile.email && profile.emailVerified) {
    const { rows } = await app.pool.query<UserRow>(
      'SELECT * FROM users WHERE email = $1 AND status = $2',
      [profile.email.toLowerCase(), 'active'],
    );
    user = rows[0];
  }

  if (!user) {
    const email = (profile.email ?? `${provider}-${profile.providerUserId}@users.noreply.invalid`).toLowerCase();
    const displayName = (profile.displayName ?? provider).slice(0, 40);
    const base = makeHandleBase(provider, profile.providerUserId);
    let handle = base;
    for (let attempt = 0; attempt < 5; attempt++) {
      const exists = await app.pool.query('SELECT 1 FROM users WHERE handle = $1', [handle]);
      if (!exists.rowCount) break;
      handle = `${base.slice(0, 12)}${randomBytes(2).toString('hex')}`;
    }
    const { rows } = await app.pool.query<UserRow>(
      `INSERT INTO users (email, handle, display_name, email_verified_at)
       VALUES ($1, $2, $3, CASE WHEN $4 THEN now() ELSE NULL END)
       RETURNING *`,
      [email, handle, displayName, profile.emailVerified && !email.endsWith('@users.noreply.invalid')],
    );
    user = rows[0]!;
  }

  await app.pool.query(
    `INSERT INTO oauth_accounts (user_id, provider, provider_user_id) VALUES ($1, $2, $3)
     ON CONFLICT (provider, provider_user_id) DO NOTHING`,
    [user.id, provider, profile.providerUserId],
  );
  return user;
}

export function registerOAuthRoutes(app: FastifyInstance) {
  const failRedirect = (reply: FastifyReply, code: string) =>
    reply.redirect(`${app.config.APP_ORIGIN}/?oauth_error=${encodeURIComponent(code)}`);

  app.get('/api/v1/auth/oauth/:provider/start', async (request, reply) => {
    const provider = (request.params as { provider: string }).provider;
    if (!isProvider(provider)) throw notFound();
    const settings = providerSettings(provider, app.config);
    if (!settings) {
      throw new HttpError(503, 'oauth_not_configured', `${provider} のログインはまだ設定されていません`);
    }

    const state = randomBytes(24).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const nonce = provider === 'google' || provider === 'apple' ? randomBytes(16).toString('base64url') : undefined;
    const packed = packState(
      { p: provider, state, verifier, nonce, exp: Math.floor(Date.now() / 1000) + OAUTH_COOKIE_MAX_AGE },
      app.config.SESSION_SECRET,
    );
    reply.setCookie(OAUTH_COOKIE, packed, {
      httpOnly: true,
      secure: app.config.COOKIE_SECURE,
      sameSite: 'lax',
      path: '/',
      maxAge: OAUTH_COOKIE_MAX_AGE,
    });

    const url = new URL(settings.authorizeUrl);
    url.searchParams.set('client_id', settings.clientId);
    url.searchParams.set('redirect_uri', callbackUrl(app.config, provider));
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', settings.scopes);
    url.searchParams.set('state', state);
    if (nonce) url.searchParams.set('nonce', nonce);
    if (settings.pkce) {
      url.searchParams.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'));
      url.searchParams.set('code_challenge_method', 'S256');
    }
    for (const [k, v] of Object.entries(settings.extraAuthParams ?? {})) url.searchParams.set(k, v);

    return reply.redirect(url.toString());
  });

  const handleCallback = async (request: FastifyRequest, reply: FastifyReply) => {
    const provider = (request.params as { provider: string }).provider;
    if (!isProvider(provider)) throw notFound();
    const settings = providerSettings(provider, app.config);
    if (!settings) {
      throw new HttpError(503, 'oauth_not_configured', `${provider} のログインはまだ設定されていません`);
    }

    const saved = request.cookies[OAUTH_COOKIE] ? unpackState(request.cookies[OAUTH_COOKIE]!, app.config.SESSION_SECRET) : null;
    reply.clearCookie(OAUTH_COOKIE, { path: '/' });

    const input = (request.method === 'POST' ? request.body : request.query) as Record<string, string | undefined> | undefined;
    const code = input?.code;
    const state = input?.state;
    const error = input?.error;

    if (error) return failRedirect(reply, error);
    if (!saved || saved.p !== provider || !state || saved.state !== state) {
      return failRedirect(reply, 'invalid_state');
    }
    if (!code) return failRedirect(reply, 'missing_code');

    try {
      const clientSecret = provider === 'apple' ? await appleClientSecret(app.config) : settings.clientSecret!;
      const form = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: callbackUrl(app.config, provider),
        client_id: settings.clientId,
        client_secret: clientSecret,
      });
      if (settings.pkce) form.set('code_verifier', saved.verifier);

      const tokenRes = await fetch(settings.tokenUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: form,
      });
      if (!tokenRes.ok) return failRedirect(reply, 'token_exchange_failed');
      const tokenData = (await tokenRes.json()) as { access_token?: string; id_token?: string };
      if (!tokenData.access_token && !tokenData.id_token) return failRedirect(reply, 'token_exchange_failed');

      const profile = await fetchProfile(
        provider,
        tokenData.access_token ?? null,
        tokenData.id_token ?? null,
        saved.nonce,
        app.config,
      );
      const user = await findOrCreateUser(app, provider, profile);

      const token = await createSession(app.pool, user.id, {
        ip: request.ip,
        userAgent: request.headers['user-agent'] ?? null,
        ttlDays: app.config.SESSION_TTL_DAYS,
      });
      reply.setCookie('sid', token, {
        httpOnly: true,
        secure: app.config.COOKIE_SECURE,
        sameSite: 'lax',
        path: '/',
        maxAge: app.config.SESSION_TTL_DAYS * 24 * 60 * 60,
      });
      await app.pool.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
      await writeAudit(app.pool, {
        actorId: user.id,
        action: 'auth.oauth_login',
        targetType: 'user',
        targetId: user.id,
        ip: request.ip,
        metadata: { provider },
      });
      return reply.redirect(app.config.APP_ORIGIN);
    } catch (err) {
      request.log.error(err);
      return failRedirect(reply, 'oauth_failed');
    }
  };

  app.get('/api/v1/auth/oauth/:provider/callback', handleCallback);
  app.post('/api/v1/auth/oauth/:provider/callback', handleCallback);

  // 画面が「どの事業者が使えるか」を知るための一覧
  app.get('/api/v1/auth/oauth-providers', async () => {
    const providers = PROVIDERS.map((p) => ({ provider: p, configured: providerSettings(p, app.config) !== null }));
    return { providers };
  });
}
