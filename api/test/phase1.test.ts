import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createPool, type Pool } from '../src/db.js';
import { TEST_DB, TestClient, createTestApp, migrate, truncateAll } from './helpers.js';

let app: FastifyInstance;
let pool: Pool;

beforeAll(async () => {
  pool = createPool(TEST_DB);
  await migrate(pool);
  ({ app } = await createTestApp());
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

beforeEach(async () => {
  await truncateAll(pool);
});

describe('第1段階: アカウント・認証・権限・セキュリティ', () => {
  it('メールとパスワードで登録するとセッションができ、自分の情報を取得できる', async () => {
    const alice = new TestClient(app);
    const reg = await alice.register({ email: 'Alice@Example.com', handle: 'alice', displayName: 'アリス' });
    expect(reg.status).toBe(201);
    expect(reg.body.user.handle).toBe('alice');
    expect(reg.body.user.email).toBe('alice@example.com');
    expect(reg.body.user).not.toHaveProperty('password_hash');
    expect(reg.body.user).not.toHaveProperty('passwordHash');

    const session = await alice.json('GET', '/api/v1/auth/session');
    expect(session.status).toBe(200);
    expect(session.body.user.handle).toBe('alice');

    const me = await alice.json('GET', '/api/v1/me');
    expect(me.status).toBe(200);
    expect(me.body.user.displayName).toBe('アリス');
  });

  it('同じメールアドレス・ユーザー名では登録できない', async () => {
    const alice = new TestClient(app);
    await alice.register({ email: 'a@example.com', handle: 'alice' });
    const other = new TestClient(app);
    const dupEmail = await other.register({ email: 'a@example.com', handle: 'alice2' });
    expect(dupEmail.status).toBe(409);
    expect(dupEmail.body.error.code).toBe('email_taken');
    const dupHandle = await other.register({ email: 'b@example.com', handle: 'alice' });
    expect(dupHandle.status).toBe(409);
    expect(dupHandle.body.error.code).toBe('handle_taken');
  });

  it('CSRF トークンがない・Origin が違うリクエストは拒否される', async () => {
    const c = new TestClient(app);
    const noCsrf = await c.json('POST', '/api/v1/auth/register', {
      email: 'x@example.com',
      password: 'correct horse battery',
      handle: 'xuser',
      displayName: 'X',
    });
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.error.code).toBe('csrf_failed');

    await c.ensureCsrf();
    const badOrigin = await c.raw(
      'POST',
      '/api/v1/auth/register',
      { email: 'x@example.com', password: 'correct horse battery', handle: 'xuser', displayName: 'X' },
      { origin: 'https://evil.example' },
    );
    expect(badOrigin.statusCode).toBe(403);
    expect(badOrigin.json().error.code).toBe('csrf_origin');

    // CSRF トークンがヘッダーとクッキーで食い違う場合も拒否
    const mismatch = await c.raw(
      'POST',
      '/api/v1/auth/register',
      { email: 'x@example.com', password: 'correct horse battery', handle: 'xuser', displayName: 'X' },
      { 'x-csrf-token': 'different-token' },
    );
    expect(mismatch.statusCode).toBe(403);
  });

  it('ログインに失敗し続けると一時的に拒否される（不正ログイン対策）', async () => {
    const c = new TestClient(app);
    await c.register({ email: 'lock@example.com', handle: 'lockuser' });
    await c.ensureCsrf();
    await c.json('POST', '/api/v1/auth/logout');

    for (let i = 0; i < 5; i++) {
      const res = await c.json('POST', '/api/v1/auth/login', {
        email: 'lock@example.com',
        password: 'wrong password!!',
      });
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('invalid_credentials');
    }
    const locked = await c.json('POST', '/api/v1/auth/login', {
      email: 'lock@example.com',
      password: 'correct horse battery',
    });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('too_many_attempts');
  });

  it('ログイン成功でセッションが発行され、ログアウトで失効する', async () => {
    const reg = new TestClient(app);
    await reg.register({ email: 'login@example.com', handle: 'loginuser' });
    await reg.ensureCsrf();

    const fresh = new TestClient(app);
    await fresh.ensureCsrf();
    const login = await fresh.json('POST', '/api/v1/auth/login', {
      email: 'login@example.com',
      password: 'correct horse battery',
    });
    expect(login.status).toBe(200);
    expect(login.body.user.handle).toBe('loginuser');
    expect((await fresh.json('GET', '/api/v1/auth/session')).body.user.handle).toBe('loginuser');
    const sessionCookie = fresh.cookies.get('sid');

    const logout = await fresh.json('POST', '/api/v1/auth/logout');
    expect(logout.status).toBe(204);
    expect((await fresh.json('GET', '/api/v1/auth/session')).body.user).toBeNull();

    // ログアウト前のセッショントークンをそのまま使っても無効になっている
    const replay = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/session',
      headers: { cookie: `sid=${sessionCookie}` },
    });
    expect(replay.json().user).toBeNull();
  });

  it('フレンド申請・承認・解除ができ、ブロックすると相手から見えなくなる', async () => {
    const alice = new TestClient(app);
    const bob = new TestClient(app);
    const aliceReg = await alice.register({ email: 'alice@example.com', handle: 'alice', displayName: 'アリス' });
    const bobReg = await bob.register({ email: 'bob@example.com', handle: 'bob', displayName: 'ボブ' });

    const req = await alice.json('POST', '/api/v1/friends/requests', { handle: 'bob' });
    expect(req.status).toBe(201);
    expect(req.body.status).toBe('pending');

    const bobIncoming = await bob.json('GET', '/api/v1/friends');
    expect(bobIncoming.body.incoming).toHaveLength(1);
    expect(bobIncoming.body.incoming[0].handle).toBe('alice');

    const accepted = await bob.json('POST', `/api/v1/friends/requests/${req.body.id}/accept`);
    expect(accepted.status).toBe(200);
    expect(accepted.body.status).toBe('accepted');

    const aliceFriends = await alice.json('GET', '/api/v1/friends');
    expect(aliceFriends.body.friends.map((f: { handle: string }) => f.handle)).toEqual(['bob']);

    const bobProfileBefore = await bob.json('GET', '/api/v1/users/alice');
    expect(bobProfileBefore.status).toBe(200);
    expect(bobProfileBefore.body.relationship).toBe('accepted');
    expect(bobProfileBefore.body.profile).not.toHaveProperty('email');

    // ブロックすると、相手からはプロフィールもフレンド関係も見えなくなる
    const block = await alice.json('POST', `/api/v1/users/${bobReg.body.user.id}/block`);
    expect(block.status).toBe(204);

    const bobView = await bob.json('GET', '/api/v1/users/alice');
    expect(bobView.status).toBe(404);
    const bobRequest = await bob.json('POST', '/api/v1/friends/requests', { handle: 'alice' });
    expect(bobRequest.status).toBe(404);
    const aliceAfter = await alice.json('GET', '/api/v1/friends');
    expect(aliceAfter.body.friends).toHaveLength(0);
    const aliceViewBob = await alice.json('GET', '/api/v1/users/bob');
    expect(aliceViewBob.status).toBe(404);

    // 解除で送れて、承認でフレンドになる（逆方向の申請は自動承認）
    const unblock = await alice.json('DELETE', `/api/v1/users/${bobReg.body.user.id}/block`);
    expect(unblock.status).toBe(204);
    const bobReq2 = await bob.json('POST', '/api/v1/friends/requests', { handle: 'alice' });
    expect(bobReq2.status).toBe(201);
    const autoAccept = await alice.json('POST', '/api/v1/friends/requests', { handle: 'bob' });
    expect(autoAccept.status).toBe(200);
    expect(autoAccept.body.status).toBe('accepted');
    // すでにフレンドなら再申請は 409
    const again = await bob.json('POST', '/api/v1/friends/requests', { handle: 'alice' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('already_friends');
    // 解除
    const friends = await alice.json('GET', '/api/v1/friends');
    const remove = await alice.json('DELETE', `/api/v1/friends/${friends.body.friends[0].friendshipId}`);
    expect(remove.status).toBe(204);

    void aliceReg;
    void bobReg;
  });

  it('プロフィールの公開範囲（全員・フレンド・自分のみ）がサーバー側で守られる', async () => {
    const alice = new TestClient(app);
    const carol = new TestClient(app);
    await alice.register({ email: 'alice@example.com', handle: 'alice' });
    await carol.register({ email: 'carol@example.com', handle: 'carol' });

    // 自分のみ
    let patch = await alice.json('PATCH', '/api/v1/me', { profileVisibility: 'self', bio: '秘密のメモ' });
    expect(patch.status).toBe(200);
    expect((await carol.json('GET', '/api/v1/users/alice')).status).toBe(404);
    expect((await alice.json('GET', '/api/v1/users/alice')).body.profile.profileVisibility).toBe('self');

    // フレンドのみ → フレンドでないと見えない
    patch = await alice.json('PATCH', '/api/v1/me', { profileVisibility: 'friends' });
    expect(patch.status).toBe(200);
    expect((await carol.json('GET', '/api/v1/users/alice')).status).toBe(404);

    // フレンドになると見える
    const req = await alice.json('POST', '/api/v1/friends/requests', { handle: 'carol' });
    await carol.json('POST', `/api/v1/friends/requests/${req.body.id}/accept`);
    const asFriend = await carol.json('GET', '/api/v1/users/alice');
    expect(asFriend.status).toBe(200);
    expect(asFriend.body.profile.bio).toBe('秘密のメモ');

    // 全員 → フレンドでなくても見える
    await alice.json('PATCH', '/api/v1/me', { profileVisibility: 'public' });
    const outsider = new TestClient(app);
    expect((await outsider.json('GET', '/api/v1/users/alice')).status).toBe(200);

    // 入力の検証
    const bad = await alice.json('PATCH', '/api/v1/me', { profileVisibility: 'everyone' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('invalid_input');
  });

  it('未ログインでは /me やフレンド機能を使えず、監査ログが残る', async () => {
    const anon = new TestClient(app);
    expect((await anon.json('GET', '/api/v1/me')).status).toBe(401);
    expect((await anon.json('GET', '/api/v1/friends')).status).toBe(401);
    await anon.ensureCsrf();
    expect((await anon.json('POST', '/api/v1/friends/requests', { handle: 'nobody' })).status).toBe(401);

    const alice = new TestClient(app);
    await alice.register({ email: 'alice@example.com', handle: 'alice' });
    await alice.json('PATCH', '/api/v1/me', { bio: 'こんにちは' });
    await alice.json('POST', '/api/v1/auth/logout');

    const { rows } = await pool.query<{ action: string }>('SELECT action FROM audit_logs ORDER BY id');
    const actions = rows.map((r) => r.action);
    expect(actions).toContain('auth.register');
    expect(actions).toContain('profile.update');
    expect(actions).toContain('auth.logout');
  });

  it('OAuth は未設定の事業者では 503 を返し、設定状況の一覧を返す', async () => {
    const c = new TestClient(app);
    const list = await c.json('GET', '/api/v1/auth/oauth-providers');
    expect(list.status).toBe(200);
    expect(list.body.providers.map((p: { provider: string }) => p.provider)).toEqual([
      'google',
      'github',
      'discord',
      'apple',
    ]);
    expect(list.body.providers.every((p: { configured: boolean }) => p.configured === false)).toBe(true);

    const start = await c.json('GET', '/api/v1/auth/oauth/google/start');
    expect(start.status).toBe(503);
    expect(start.body.error.code).toBe('oauth_not_configured');
  });

  it('ヘルスチェックが DB 接続を確認する', async () => {
    const c = new TestClient(app);
    const health = await c.json('GET', '/api/v1/health');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: 'ok', db: true });
  });
});
