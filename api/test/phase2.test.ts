import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import WebSocket from 'ws';
import { createPool, type Pool } from '../src/db.js';
import { LAYOUT, AREA_IDS } from '../src/city/layout.js';
import { HOUR_MS, environmentAt, phaseAt } from '../src/city/environment.js';
import { TEST_DB, TestClient, createTestApp, makeUserWithSession, migrate, truncateAll } from './helpers.js';

const BASE_NOW = Date.UTC(2026, 0, 1, 10, 30, 0); // 10:30 UTC

let app: FastifyInstance;
let pool: Pool;
let port: number;
let fakeNow = BASE_NOW;
const sockets: TestClientWS[] = [];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let connSeq = 0;

class TestClientWS {
  id = `s${++connSeq}`;
  queue: any[] = [];
  closedCode: number | null = null;
  private closeResolvers: ((code: number | null) => void)[] = [];
  private waiters: { pred: (m: any) => boolean; resolve: (m: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }[] = [];

  constructor(public ws: WebSocket) {
    sockets.push(this);
    ws.on('message', (data) => {
      let msg: any;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      this.push(msg);
    });
    ws.on('error', () => {
      /* 切断系は close 側で見る */
    });
    ws.on('close', (code) => {
      this.closedCode = code;
      for (const r of this.closeResolvers.splice(0)) r(code);
    });
  }

  private push(msg: any) {
    for (let i = 0; i < this.waiters.length; i++) {
      const w = this.waiters[i]!;
      if (w.pred(msg)) {
        this.waiters.splice(i, 1);
        clearTimeout(w.timer);
        w.resolve(msg);
        return;
      }
    }
    this.queue.push(msg);
  }

  send(msg: Record<string, unknown>) {
    this.ws.send(JSON.stringify(msg));
  }

  next(pred: (m: any) => boolean = () => true, timeout = 4000): Promise<any> {
    const idx = this.queue.findIndex(pred);
    if (idx >= 0) return Promise.resolve(this.queue.splice(idx, 1)[0]);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const i = this.waiters.findIndex((w) => w.timer === timer);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error(`timeout waiting for message (${this.id}); closed=${this.closedCode}`));
      }, timeout);
      this.waiters.push({ pred, resolve, reject, timer });
    });
  }

  async waitUntil(pred: (m: any) => boolean, timeout = 4000): Promise<any> {
    const deadline = Date.now() + timeout;
    while (true) {
      const remaining = Math.max(1, deadline - Date.now());
      const m = await this.next(pred, remaining);
      if (pred(m)) return m;
    }
  }

  close() {
    if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
      try {
        this.ws.close();
      } catch {
        /* すでに閉じた */
      }
    }
  }

  waitClosed(timeout = 4000): Promise<number | null> {
    if (this.closedCode !== null) return Promise.resolve(this.closedCode);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout waiting close')), timeout);
      this.closeResolvers.push((code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
  }
}

async function connectWs(cookie?: string): Promise<TestClientWS> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/city`, {
    headers: cookie ? { cookie } : {},
  });
  const client = new TestClientWS(ws);
  if (cookie) {
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
      ws.once('close', (code) => reject(new Error(`closed before open: ${code}`)));
    });
  }
  return client;
}

async function enter(client: TestClientWS, area: string, pos?: { x: number; z: number }) {
  client.send({ type: 'enter', area, ...(pos ?? {}) });
  return client.next((m) => m.type === 'welcome' && m.area === area);
}

function restFor(cookie: string): TestClient {
  const c = new TestClient(app);
  c.cookies.set('sid', cookie.replace(/^sid=/, ''));
  return c;
}

async function joinUser(handle: string, opts?: Parameters<typeof makeUserWithSession>[2]) {
  const u = await makeUserWithSession(pool, handle, opts);
  return { ...u, rest: restFor(u.cookie) };
}

beforeAll(async () => {
  pool = createPool(TEST_DB);
  await migrate(pool);
  ({ app } = await createTestApp(() => fakeNow));
  await app.listen({ port: 0, host: '127.0.0.1' });
  port = (app.server.address() as AddressInfo).port;
});

afterEach(async () => {
  for (const c of sockets.splice(0)) c.close();
  for (let i = 0; i < 40; i++) {
    if (app.cityHub.stats().connections === 0) break;
    await sleep(25);
  }
});

beforeEach(async () => {
  fakeNow = BASE_NOW;
  await truncateAll(pool);
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe('第2段階: 3D都市のレイアウトと環境', () => {
  it('5つの施設（モール・開発センター・中央広場・学習センター・運営本部）と内装エリアがある', () => {
    const names = LAYOUT.facilities.map((f) => f.name);
    expect(names).toEqual(
      expect.arrayContaining(['ショッピングモール', '開発センター', '中央広場', '学習センター', '運営本部']),
    );
    expect(LAYOUT.facilities).toHaveLength(5);
    const interiors = AREA_IDS.filter((a) => LAYOUT.areas[a].kind === 'interior');
    expect(interiors).toHaveLength(4); // 中央広場は屋外施設
    expect(LAYOUT.stores).toHaveLength(4);
    expect(new Set(LAYOUT.stores.map((s) => s.design)).size).toBe(4);

    // すべての施設の入口と着地点は都市の範囲内、すべてのエリアのスポーンは範囲内
    for (const f of LAYOUT.facilities) {
      expect(Math.abs(f.door.x)).toBeLessThanOrEqual(LAYOUT.areas.city.bounds.x);
      expect(Math.abs(f.door.z)).toBeLessThanOrEqual(LAYOUT.areas.city.bounds.z);
    }
    for (const area of AREA_IDS) {
      const a = LAYOUT.areas[area];
      expect(Math.abs(a.spawn.x)).toBeLessThanOrEqual(a.bounds.x);
      expect(Math.abs(a.spawn.z)).toBeLessThanOrEqual(a.bounds.z);
      for (const p of a.entryPoints) {
        expect(Math.abs(p.x)).toBeLessThanOrEqual(a.bounds.x);
        expect(Math.abs(p.z)).toBeLessThanOrEqual(a.bounds.z);
      }
    }
    // NPC には必ず NP C の表示が付く
    for (const npc of LAYOUT.npcs) expect(npc.name).toContain('NPC');
  });

  it('昼夜はサーバー時刻から1時間ごとに昼と夕方を交互に切り替わり、全員同じになる', async () => {
    const a = environmentAt(BASE_NOW);
    const b = environmentAt(BASE_NOW + HOUR_MS);
    const c = environmentAt(BASE_NOW + 2 * HOUR_MS);
    expect(a.phase).not.toBe(b.phase);
    expect(a.phase).toBe(c.phase);
    expect(new Date(a.nextSwitchAt).getTime()).toBe(Math.floor(BASE_NOW / HOUR_MS) * HOUR_MS + HOUR_MS);

    const state1 = await app.inject({ method: 'GET', url: '/api/v1/world/state' });
    expect(state1.statusCode).toBe(200);
    const body = state1.json();
    expect(body.environment.phase).toBe(phaseAt(BASE_NOW).phase);
    expect(body.layout.facilities).toHaveLength(5);
    expect(body.layoutVersion).toBe(LAYOUT.version);
  });

  it('アバターのカタログが取得でき、着せ替えはカタログにあるパーツだけ許可される', async () => {
    const alice = new TestClient(app);
    await alice.register({ email: 'alice@example.com', handle: 'alice', displayName: 'アリス' });

    const catalog = await alice.json('GET', '/api/v1/world/catalog');
    expect(catalog.status).toBe(200);
    expect(catalog.body.avatar).toEqual({
      hair: 'hair_short',
      outfit: 'outfit_casual',
      color: 'color_navy',
      accessory: 'acc_none',
    });
    expect(catalog.body.items.length).toBeGreaterThanOrEqual(16);
    expect(catalog.body.stores).toHaveLength(4);
    const glasses = catalog.body.items.find((i: any) => i.assetKey === 'acc_glasses');
    expect(glasses.available).toBe(false);
    expect(glasses.pricePoints).toBeGreaterThan(0);

    const ok = await alice.json('PUT', '/api/v1/avatar', { hair: 'hair_long', color: 'color_coral' });
    expect(ok.status).toBe(200);
    expect(ok.body.avatar.hair).toBe('hair_long');
    expect(ok.body.avatar.outfit).toBe('outfit_casual'); // 指定しなかった枠はそのまま

    const me = await alice.json('GET', '/api/v1/me');
    expect(me.body.user.avatar.hair).toBe('hair_long');

    const bad = await alice.json('PUT', '/api/v1/avatar', { hair: 'does_not_exist' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('invalid_avatar');

    const wrongKind = await alice.json('PUT', '/api/v1/avatar', { hair: 'outfit_suit' });
    expect(wrongKind.status).toBe(400);

    const locked = await alice.json('PUT', '/api/v1/avatar', { accessory: 'acc_glasses' });
    expect(locked.status).toBe(400);
    expect(locked.body.error.code).toBe('avatar_item_locked');

    // 持っているアイテムなら着けられる
    const user = await pool.query('SELECT id FROM users WHERE handle = $1', ['alice']);
    const item = await pool.query('SELECT id FROM avatar_items WHERE asset_key = $1', ['acc_glasses']);
    await pool.query('INSERT INTO user_inventory (user_id, item_id) VALUES ($1, $2)', [user.rows[0].id, item.rows[0].id]);
    const owned = await alice.json('PUT', '/api/v1/avatar', { accessory: 'acc_glasses' });
    expect(owned.status).toBe(200);
    expect(owned.body.avatar.accessory).toBe('acc_glasses');

    // PATCH /me の avatar も同じ検証を通る
    const viaMe = await alice.json('PATCH', '/api/v1/me', { avatar: { hair: 'nope' } });
    expect(viaMe.status).toBe(400);
  });
});

describe('第2段階: 都市のリアルタイム接続・移動・公開範囲', () => {
  it('ログインしていない WebSocket は拒否される', async () => {
    const c = await connectWs();
    const code = await c.waitClosed();
    expect(code).toBe(4401);
  });

  it('入場すると環境・アバター・NPCを受け取り、同じ場所の人の移動が差分で届く', async () => {
    const alice = await joinUser('alice');
    const bob = await joinUser('bob');

    const a = await connectWs(alice.cookie);
    const w1 = await enter(a, 'city');
    expect(w1.self.displayName).toBe('alice');
    expect(w1.self.avatar.hair).toBe('hair_short');
    expect(w1.area).toBe('city');
    expect(w1.shard).toBe(0);
    expect(w1.capacity).toBe(LAYOUT.areas.city.capacity);
    expect(w1.environment.phase).toBe(phaseAt(BASE_NOW).phase);
    expect(w1.players).toEqual([]);
    expect(w1.npcs.length).toBe(3);
    expect(w1.npcs.every((n: any) => n.npc && n.name.includes('NPC'))).toBe(true);

    const b = await connectWs(bob.cookie);
    const w2 = await enter(b, 'city');
    expect(w2.players.map((p: any) => p.displayName)).toEqual(['alice']);
    expect(w2.players[0].avatar).toBeTruthy();

    // alice 側に bob の参加が届く（名前・アバター付き）
    const join = await a.waitUntil((m) => m.type === 'tick' && m.updates.some((u: any) => u.id === w2.self.id));
    const joinUpdate = join.updates.find((u: any) => u.id === w2.self.id);
    expect(joinUpdate.displayName).toBe('bob');
    expect(joinUpdate.handle).toBe('bob');
    expect(joinUpdate.avatar).toBeTruthy();

    // bob が歩く → alice に位置の更新だけが届く
    b.send({ type: 'move', x: 0.8, y: 0, z: 33.5, yaw: Math.PI, state: 'walk' });
    const move = await a.waitUntil((m) => m.type === 'tick' && m.updates.some((u: any) => u.id === w2.self.id && u.x === 0.8));
    const moveUpdate = move.updates.find((u: any) => u.id === w2.self.id);
    expect(moveUpdate.displayName).toBeUndefined(); // 差分だけ（プロフィールは再送しない）
    expect(moveUpdate.state).toBe('walk');

    // 範囲外への移動は拒否され、サーバーの位置が返る
    b.send({ type: 'move', x: 999, y: 0, z: 999, yaw: 0, state: 'run' });
    const corrected = await b.next((m) => m.type === 'correct');
    expect(corrected.x).toBe(0.8);

    // 瞬間移動のような大きな移動も拒否される
    b.send({ type: 'move', x: 30, y: 0, z: -30, yaw: 0, state: 'run' });
    const corrected2 = await b.next((m) => m.type === 'correct');
    expect(corrected2.x).toBe(0.8);

    // 形式が壊れたメッセージにはエラーを返す
    b.send({ type: 'move', x: 'abc', y: 0, z: 0, yaw: 0 });
    const err = await b.next((m) => m.type === 'error');
    expect(err.code).toBe('invalid_move');
  });

  it('施設の内装エリアへ入ると、同じ内装にいる人にだけ見える', async () => {
    const alice = await joinUser('alice');
    const bob = await joinUser('bob');
    const a = await connectWs(alice.cookie);
    const b = await connectWs(bob.cookie);
    const wa = await enter(a, 'city');
    const wb = await enter(b, 'city');
    await a.waitUntil((m) => m.type === 'tick' && m.updates.some((u: any) => u.id === wb.self.id));

    // bob がショッピングモールへ入る
    b.send({ type: 'enter', area: 'mall', x: 0, z: 7 });
    const wm = await b.next((m) => m.type === 'welcome' && m.area === 'mall');
    expect(wm.areaName).toBe('ショッピングモール');
    expect(wm.players).toEqual([]);
    expect(wm.npcs.map((n: any) => n.name)).toEqual(['受付ロボ・NPC']);

    // alice（外観にいる）は bob が見えなくなる（削除の差分）
    const removed = await a.waitUntil((m) => m.type === 'tick' && m.updates.some((u: any) => u.id === wb.self.id && u.remove));
    expect(removed).toBeTruthy();

    // モールには入れない位置（遠すぎる）への入場は拒否
    b.send({ type: 'enter', area: 'mall', x: -13, z: -9 });
    // 入口付近なら許可される（店舗前）
    b.send({ type: 'enter', area: 'mall', x: -9, z: -4.5 });
    const wm2 = await b.next((m) => m.type === 'welcome' && m.area === 'mall');
    expect(wm2.area).toBe('mall');

    // エレベーター・階段などの入口以外（遠い場所）は拒否される
    const c = await joinUser('charlie');
    const cc = await connectWs(c.cookie);
    cc.send({ type: 'enter', area: 'mall', x: 13.5, z: -9.5 });
    const err = await cc.next((m) => m.type === 'error' || m.type === 'welcome');
    expect(err.type).toBe('error');
    expect(err.code).toBe('invalid_position');
  });

  it('公開範囲（全員・フレンド・自分）とブロックがサーバー側で反映される', async () => {
    const alice = await joinUser('alice'); // public
    const bob = await joinUser('bob', { presenceVisibility: 'friends' });
    const charlie = await joinUser('charlie', { presenceVisibility: 'self' });

    const a = await connectWs(alice.cookie);
    const b = await connectWs(bob.cookie);
    const c = await connectWs(charlie.cookie);
    await enter(a, 'city');
    const wb = await enter(b, 'city');
    const wc = await enter(c, 'city');
    await sleep(300);

    // 同じ場所の全員を見るため、alice の公開設定を更新して最新の一覧を受け取る
    await alice.rest.ensureCsrf();
    const patch = await alice.rest.json('PATCH', '/api/v1/me', { presenceVisibility: 'public' });
    expect(patch.status).toBe(200);
    const refreshed = await a.next((m) => m.type === 'welcome' && m.area === 'city');
    // bob は「フレンドのみ」でまだフレンドでない → 見えない。charlie は「自分のみ」→ 見えない
    expect(refreshed.players).toEqual([]);

    // alice → bob にフレンド申請、bob が承認 → 互いに見えるようになる
    await alice.rest.ensureCsrf();
    const req = await alice.rest.json('POST', '/api/v1/friends/requests', { handle: 'bob' });
    expect(req.status).toBe(201);
    await bob.rest.ensureCsrf();
    const accept = await bob.rest.json('POST', `/api/v1/friends/requests/${req.body.id}/accept`);
    expect(accept.status).toBe(200);

    const aReset = await a.waitUntil((m) => m.type === 'welcome' && m.area === 'city');
    expect(aReset.players.map((p: any) => p.displayName)).toEqual(['bob']);
    expect(aReset.players[0].id).toBe(wb.self.id);
    const bReset = await b.waitUntil((m) => m.type === 'welcome' && m.area === 'city');
    expect(bReset.players.map((p: any) => p.displayName)).toEqual(['alice']);

    // alice が bob をブロック → 両方から見えなくなる
    await alice.rest.ensureCsrf();
    const block = await alice.rest.json('POST', `/api/v1/users/${bob.userId}/block`);
    expect(block.status).toBe(204);
    const aBlocked = await a.waitUntil((m) => m.type === 'welcome' && m.area === 'city');
    expect(aBlocked.players).toEqual([]);
    const bBlocked = await b.waitUntil((m) => m.type === 'welcome' && m.area === 'city');
    expect(bBlocked.players).toEqual([]);

    // charlie からは alice（全員公開）だけが見え、bob（フレンドのみ）は見えない
    expect(wc.players.map((p: any) => p.displayName)).toEqual(['alice']);
  });

  it('同じエリアでも人数の上限を超えると別の部屋（シャード）に分かれる', async () => {
    // 運営本部（上限12）に13人入る → 12人と1人に分かれる
    const entries: { client: TestClientWS; welcome: any }[] = [];
    for (let i = 0; i < 13; i++) {
      const u = await joinUser(`user${i}`);
      const c = await connectWs(u.cookie);
      const w = await enter(c, 'ops-hq');
      entries.push({ client: c, welcome: w });
    }
    const shards = entries.map((e) => e.welcome.shard);
    expect(shards.filter((s) => s === 0)).toHaveLength(12);
    expect(shards.filter((s) => s === 1)).toHaveLength(1);
    expect(entries[12]!.welcome.capacity).toBe(12);
    const stats = app.cityHub.stats();
    expect(stats.groups['ops-hq:0']).toBe(12);
    expect(stats.groups['ops-hq:1']).toBe(1);
  });

  it('時刻が1時間進むと、接続中の全員に同じ昼夜の切り替わりが届く', async () => {
    const alice = await joinUser('alice');
    const bob = await joinUser('bob');
    const a = await connectWs(alice.cookie);
    const b = await connectWs(bob.cookie);
    const wa = await enter(a, 'city');
    await enter(b, 'city');
    const before = wa.environment.phase;

    fakeNow += HOUR_MS;
    app.cityHub.checkEnvironment();
    const ea = await a.next((m) => m.type === 'environment');
    const eb = await b.next((m) => m.type === 'environment');
    expect(ea.environment.phase).not.toBe(before);
    expect(eb.environment.phase).toBe(ea.environment.phase);
    expect(ea.environment.nextSwitchAt).toBe(new Date(Math.floor(fakeNow / HOUR_MS) * HOUR_MS + HOUR_MS).toISOString());
  });

  it('メッセージを送りすぎると接続を切られる', async () => {
    const alice = await joinUser('alice');
    const a = await connectWs(alice.cookie);
    await enter(a, 'city');
    for (let i = 0; i < 50; i++) a.send({ type: 'ping' });
    const code = await a.waitClosed();
    expect(code).toBe(4429);
  });
});
