import type { WebSocket } from 'ws';
import type { Pool } from '../db.js';
import { environmentAt, phaseAt, type Environment } from './environment.js';
import {
  AREA_IDS,
  LAYOUT,
  getArea,
  isAreaId,
  nearEntryPoint,
  npcPosition,
  withinBounds,
  type AreaId,
  type NpcDef,
} from './layout.js';

export type MoveState = 'idle' | 'walk' | 'run' | 'jump';
const MOVE_STATES = new Set<MoveState>(['idle', 'walk', 'run', 'jump']);
const MAX_Y = 20;

export interface HubUser {
  id: string;
  handle: string;
  displayName: string;
  avatar: Record<string, unknown>;
  presenceVisibility: 'public' | 'friends' | 'self';
}

interface ClientState {
  connId: string;
  ws: WebSocket;
  userId: string;
  handle: string;
  displayName: string;
  avatar: Record<string, unknown>;
  presenceVisibility: HubUser['presenceVisibility'];
  area: AreaId;
  shard: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  state: MoveState;
  joinedAt: number;
  lastMoveAt: number;
  relations: { friends: Set<string>; blocked: Set<string> };
  /** このクライアントへ最後に送った内容（id → snapshot 文字列）。差分の計算に使う。 */
  sent: Map<string, string>;
  npcSent: Map<string, string>;
  lastNpcAt: number;
  msgWindowStart: number;
  msgCount: number;
  alive: boolean;
  closed: boolean;
}

interface WorldMeta {
  season: string;
  activeEvent: Environment['activeEvent'];
}

export interface CityHubOptions {
  pool: Pool;
  /** 現在時刻（テストで差し替え可能） */
  now?: () => number;
  /** 位置の配信間隔 */
  tickMs?: number;
  /** 1接続あたり1秒に受け付けるメッセージ数の上限 */
  maxMessagesPerSecond?: number;
  /** 位置メッセージの移動速度の余裕（m/s） */
  maxMoveSpeed?: number;
}

const obj = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const round2 = (n: number) => Math.round(n * 100) / 100;

function playerSnapshot(c: ClientState): string {
  return `${round2(c.x)},${round2(c.y)},${round2(c.z)},${round2(c.yaw)},${c.state}`;
}

function npcSnapshot(p: { x: number; z: number; yaw: number }): string {
  return `${round2(p.x)},${round2(p.z)},${round2(p.yaw)}`;
}

/**
 * 都市のリアルタイム配信（WebSocket）。
 * - 同じエリア・同じシャード（部屋）にいる人だけに位置を配る
 * - 位置はまとめて配り、動いた人だけ差分で送る（静止している人には送らない）
 * - 公開範囲（全員・フレンド・自分のみ）とブロックをサーバー側で絞り込む
 * - 昼夜は全員に同じ環境を配る（接続時 + 切り替わり時）
 */
export class CityHub {
  private readonly pool: Pool;
  private readonly now: () => number;
  private readonly tickMs: number;
  private readonly maxMessagesPerSecond: number;
  private readonly maxMoveSpeed: number;

  private readonly clients = new Set<ClientState>();
  private readonly groups = new Map<string, Set<ClientState>>();
  private nextConn = 1;
  private currentEnv: Environment;
  private worldMeta: WorldMeta = { season: 'standard', activeEvent: null };

  private tickTimer: NodeJS.Timeout | null = null;
  private envTimer: NodeJS.Timeout | null = null;
  private metaTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private started = false;

  constructor(options: CityHubOptions) {
    this.pool = options.pool;
    this.now = options.now ?? (() => Date.now());
    this.tickMs = options.tickMs ?? 200;
    this.maxMessagesPerSecond = options.maxMessagesPerSecond ?? 40;
    this.maxMoveSpeed = options.maxMoveSpeed ?? 18;
    this.currentEnv = environmentAt(this.now());
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.tickTimer = setInterval(() => this.tick(), this.tickMs);
    this.tickTimer.unref?.();
    this.heartbeatTimer = setInterval(() => this.heartbeat(), 15_000);
    this.heartbeatTimer.unref?.();
    this.metaTimer = setInterval(() => {
      void this.refreshEnvironment();
    }, 300_000);
    this.metaTimer.unref?.();
    this.scheduleEnvSwitch();
    void this.refreshEnvironment();
  }

  close(): void {
    this.started = false;
    for (const timer of [this.tickTimer, this.envTimer, this.metaTimer, this.heartbeatTimer]) {
      if (timer) clearInterval(timer);
    }
    this.tickTimer = null;
    this.envTimer = null;
    this.metaTimer = null;
    this.heartbeatTimer = null;
    for (const client of [...this.clients]) {
      try {
        client.ws.close(1001, 'server closing');
      } catch {
        /* すでに閉じている */
      }
    }
    this.clients.clear();
    this.groups.clear();
  }

  get environment(): Environment {
    return this.currentEnv;
  }

  /** DB から季節・イベントを読み直し、環境が変わっていれば全員に配る */
  async refreshEnvironment(): Promise<boolean> {
    try {
      const { rows } = await this.pool.query<{ season: string; event_id: string | null; title: string | null; config: unknown }>(
        `SELECT ws.season,
                e.id AS event_id,
                e.title,
                e.config
           FROM world_state ws
           LEFT JOIN season_events e
             ON e.id = ws.active_event_id
            AND now() >= e.starts_at
            AND now() < e.ends_at
          WHERE ws.id = 1`,
      );
      const row = rows[0];
      if (row) {
        this.worldMeta = {
          season: row.season,
          activeEvent: row.event_id ? { id: row.event_id, title: row.title ?? '', config: obj(row.config) } : null,
        };
      }
    } catch {
      // DB が一時的に読めなくても、標準の季節で配信を続ける
    }
    return this.checkEnvironment();
  }

  /** 時刻・季節・イベントから環境を計算し、変わっていれば全員へ通知する */
  checkEnvironment(nowMs = this.now()): boolean {
    const next = environmentAt(nowMs, this.worldMeta.season, this.worldMeta.activeEvent);
    const prev = this.currentEnv;
    const same =
      prev.phase === next.phase &&
      prev.hourIndex === next.hourIndex &&
      prev.season === next.season &&
      JSON.stringify(prev.activeEvent) === JSON.stringify(next.activeEvent);
    this.currentEnv = next;
    if (same) return false;
    if (prev.hourIndex !== next.hourIndex) this.scheduleEnvSwitch(nowMs);
    for (const client of this.clients) {
      this.send(client, { type: 'environment', environment: next });
    }
    return true;
  }

  private scheduleEnvSwitch(nowMs = this.now()): void {
    if (this.envTimer) clearTimeout(this.envTimer);
    const { nextSwitchAt } = phaseAt(nowMs);
    const delay = Math.max(50, Math.min(nextSwitchAt - nowMs + 25, 2 ** 31 - 1));
    this.envTimer = setTimeout(() => {
      void this.refreshEnvironment();
      this.scheduleEnvSwitch();
    }, delay);
    this.envTimer.unref?.();
  }

  /** 接続を受け付ける（認証済みのユーザー） */
  handleConnection(ws: WebSocket, user: HubUser): void {
    const client: ClientState = {
      connId: `c${this.nextConn++}`,
      ws,
      userId: user.id,
      handle: user.handle,
      displayName: user.displayName,
      avatar: user.avatar,
      presenceVisibility: user.presenceVisibility,
      area: 'city',
      shard: 0,
      x: LAYOUT.areas.city.spawn.x,
      y: 0,
      z: LAYOUT.areas.city.spawn.z,
      yaw: LAYOUT.areas.city.spawnYaw,
      state: 'idle',
      joinedAt: this.now(),
      lastMoveAt: this.now(),
      relations: { friends: new Set(), blocked: new Set() },
      sent: new Map(),
      npcSent: new Map(),
      lastNpcAt: 0,
      msgWindowStart: this.now(),
      msgCount: 0,
      alive: true,
      closed: false,
    };
    this.clients.add(client);
    client.sent = new Map();

    let entered = false;
    const enterTimeout = setTimeout(() => {
      if (!entered) {
        this.send(client, { type: 'error', code: 'enter_timeout', message: '入場メッセージがありませんでした' });
        ws.close(4400, 'enter timeout');
      }
    }, 10_000);
    enterTimeout.unref?.();

    ws.on('pong', () => {
      client.alive = true;
    });

    ws.on('message', (raw) => {
      void this.onMessage(client, raw.toString()).then(async (ok) => {
        if (!ok) return;
        if (!entered && client.area) {
          entered = true;
          clearTimeout(enterTimeout);
        }
      }).catch(() => {
        this.send(client, { type: 'error', code: 'internal_error', message: '処理できませんでした' });
      });
    });

    ws.on('close', () => {
      clearTimeout(enterTimeout);
      client.closed = true;
      this.clients.delete(client);
      this.leaveGroup(client);
    });

    ws.on('error', () => {
      client.closed = true;
      this.clients.delete(client);
      this.leaveGroup(client);
    });
  }

  private async onMessage(client: ClientState, text: string): Promise<boolean> {
    const now = this.now();
    // メッセージの回数制限（位置の連投を止める）
    if (now - client.msgWindowStart >= 1000) {
      client.msgWindowStart = now;
      client.msgCount = 0;
    }
    client.msgCount++;
    if (client.msgCount > this.maxMessagesPerSecond) {
      this.send(client, { type: 'error', code: 'rate_limited', message: '送信が多すぎます' });
      client.ws.close(4429, 'rate limited');
      return false;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      this.send(client, { type: 'error', code: 'invalid_json', message: '形式が正しくありません' });
      return false;
    }
    const msg = obj(parsed);
    const type = msg.type;

    if (type === 'ping') {
      this.send(client, { type: 'pong', serverTime: new Date(now).toISOString() });
      return false;
    }

    if (type === 'enter') {
      const area = msg.area;
      if (!isAreaId(area)) {
        this.send(client, { type: 'error', code: 'invalid_area', message: 'エリアが正しくありません' });
        return false;
      }
      const def = getArea(area);
      let x = def.spawn.x;
      let z = def.spawn.z;
      if (finite(msg.x) && finite(msg.z)) {
        x = msg.x;
        z = msg.z;
        if (!withinBounds(area, x, z) || !nearEntryPoint(area, x, z, 6)) {
          this.send(client, { type: 'error', code: 'invalid_position', message: '入れない場所です' });
          return false;
        }
      }
      await this.enterArea(client, area, x, z, now);
      return true;
    }

    if (type === 'move') {
      if (!finite(msg.x) || !finite(msg.z) || !finite(msg.yaw)) {
        this.send(client, { type: 'error', code: 'invalid_move', message: '位置の形式が正しくありません' });
        return false;
      }
      const y = finite(msg.y) ? Math.max(0, Math.min(MAX_Y, msg.y)) : 0;
      const x = msg.x;
      const z = msg.z;
      if (!withinBounds(client.area, x, z)) {
        this.send(client, { type: 'correct', x: client.x, y: client.y, z: client.z });
        return false;
      }
      const dt = Math.max((now - client.lastMoveAt) / 1000, 0.001);
      const distance = Math.hypot(x - client.x, z - client.z);
      const maxDistance = 1.5 + dt * this.maxMoveSpeed;
      if (distance > maxDistance) {
        this.send(client, { type: 'correct', x: client.x, y: client.y, z: client.z });
        return false;
      }
      client.x = x;
      client.y = y;
      client.z = z;
      client.yaw = Math.atan2(Math.sin(msg.yaw), Math.cos(msg.yaw));
      client.state = typeof msg.state === 'string' && MOVE_STATES.has(msg.state as MoveState)
        ? (msg.state as MoveState)
        : 'idle';
      client.lastMoveAt = now;
      return false;
    }

    this.send(client, { type: 'error', code: 'unknown_type', message: '対応していない種類です' });
    return false;
  }

  private groupKey(area: AreaId, shard: number): string {
    return `${area}:${shard}`;
  }

  private leaveGroup(client: ClientState): void {
    const key = this.groupKey(client.area, client.shard);
    const group = this.groups.get(key);
    if (!group) return;
    group.delete(client);
    if (group.size === 0) this.groups.delete(key);
  }

  /** 空いているシャード（部屋）を探す。いっぱいなら新しい部屋を作る。 */
  private assignShard(area: AreaId): number {
    const capacity = getArea(area).capacity;
    for (let shard = 0; shard < 64; shard++) {
      const group = this.groups.get(this.groupKey(area, shard));
      if (!group || group.size < capacity) return shard;
    }
    return -1;
  }

  private async enterArea(client: ClientState, area: AreaId, x: number, z: number, now: number): Promise<void> {
    this.leaveGroup(client);
    const shard = this.assignShard(area);
    if (shard < 0) {
      this.send(client, { type: 'error', code: 'area_full', message: 'この場所はいま混み合っています' });
      return;
    }
    const def = getArea(area);
    client.area = area;
    client.shard = shard;
    client.x = x;
    client.z = z;
    client.y = 0;
    client.yaw = def.spawnYaw;
    client.state = 'idle';
    client.joinedAt = now;
    client.lastMoveAt = now;
    const key = this.groupKey(area, shard);
    let group = this.groups.get(key);
    if (!group) {
      group = new Set();
      this.groups.set(key, group);
    }
    group.add(client);

    // 接続時・エリア変更時に、見える範囲の人だけを渡す
    client.relations = await this.loadRelations(client.userId);
    this.sendWelcome(client);
  }

  private async loadRelations(userId: string): Promise<{ friends: Set<string>; blocked: Set<string> }> {
    const friends = new Set<string>();
    const blocked = new Set<string>();
    try {
      const { rows: friendRows } = await this.pool.query<{ other: string }>(
        `SELECT CASE WHEN requester_id = $1 THEN addressee_id ELSE requester_id END AS other
           FROM friendships
          WHERE status = 'accepted' AND (requester_id = $1 OR addressee_id = $1)`,
        [userId],
      );
      for (const row of friendRows) friends.add(row.other);
      const { rows: blockRows } = await this.pool.query<{ blocker_id: string; blocked_id: string }>(
        `SELECT blocker_id, blocked_id FROM blocks WHERE blocker_id = $1 OR blocked_id = $1`,
        [userId],
      );
      for (const row of blockRows) {
        if (row.blocker_id === userId) blocked.add(row.blocked_id);
        else blocked.add(row.blocker_id);
      }
    } catch {
      // 読めないときは「友だちなし・ブロックなし」として扱う（公開範囲は下の判定で守られる）
    }
    return { friends, blocked };
  }

  /** ブロック・フレンド関係が変わったときに呼ぶ。関係者全員の表示を組み直す。 */
  async refreshRelationsFor(userIds: string[]): Promise<void> {
    const ids = [...new Set(userIds)];
    const loaded = new Map<string, { friends: Set<string>; blocked: Set<string> }>();
    for (const id of ids) loaded.set(id, await this.loadRelations(id));
    for (const client of [...this.clients]) {
      const updated = loaded.get(client.userId);
      if (!updated) continue;
      client.relations = updated;
      this.sendWelcome(client);
    }
  }

  private canSee(observer: ClientState, target: ClientState): boolean {
    if (observer.connId === target.connId) return true;
    if (observer.relations.blocked.has(target.userId)) return false;
    if (target.relations.blocked.has(observer.userId)) return false;
    switch (target.presenceVisibility) {
      case 'public':
        return true;
      case 'friends':
        return observer.relations.friends.has(target.userId);
      case 'self':
        return false;
    }
  }

  private playerPayload(target: ClientState, join: boolean): Record<string, unknown> {
    const base: Record<string, unknown> = {
      id: target.connId,
      x: round2(target.x),
      y: round2(target.y),
      z: round2(target.z),
      yaw: round2(target.yaw),
      state: target.state,
    };
    if (join) {
      return {
        ...base,
        userId: target.userId,
        handle: target.handle,
        displayName: target.displayName,
        avatar: target.avatar,
      };
    }
    return base;
  }

  private npcsForArea(area: AreaId): NpcDef[] {
    return LAYOUT.npcs.filter((n) => n.area === area);
  }

  private npcPayloads(area: AreaId, now: number) {
    return this.npcsForArea(area).map((npc) => {
      const pos = npcPosition(npc, now);
      return {
        id: npc.id,
        name: npc.name,
        color: npc.color,
        npc: true,
        x: round2(pos.x),
        y: 0,
        z: round2(pos.z),
        yaw: round2(pos.yaw),
      };
    });
  }

  private sendWelcome(client: ClientState): void {
    const now = this.now();
    client.sent = new Map();
    client.npcSent = new Map();
    client.lastNpcAt = now;
    const key = this.groupKey(client.area, client.shard);
    const group = this.groups.get(key) ?? new Set<ClientState>();
    const players: Record<string, unknown>[] = [];
    for (const target of group) {
      if (target.connId === client.connId) continue;
      if (!this.canSee(client, target)) continue;
      client.sent.set(target.connId, playerSnapshot(target));
      players.push(this.playerPayload(target, true));
    }
    const npcs = this.npcPayloads(client.area, now);
    for (const npc of npcs) {
      client.npcSent.set(String(npc.id), `${npc.x},${npc.z},${npc.yaw}`);
    }
    this.send(client, {
      type: 'welcome',
      self: {
        id: client.connId,
        userId: client.userId,
        handle: client.handle,
        displayName: client.displayName,
        avatar: client.avatar,
        x: round2(client.x),
        y: round2(client.y),
        z: round2(client.z),
        yaw: round2(client.yaw),
      },
      area: client.area,
      areaName: getArea(client.area).name,
      shard: client.shard,
      capacity: getArea(client.area).capacity,
      environment: this.currentEnv,
      players,
      npcs,
      bounds: getArea(client.area).bounds,
    });
  }

  private send(client: ClientState, payload: Record<string, unknown>): void {
    if (client.closed || client.ws.readyState !== 1) return;
    try {
      client.ws.send(JSON.stringify(payload));
    } catch {
      /* 切断済み */
    }
  }

  /** 位置の差分配信と環境の切り替わり確認 */
  tick(nowMs = this.now()): void {
    this.checkEnvironment(nowMs);
    const nowNpcs = nowMs - 400 >= 0;
    for (const client of [...this.clients]) {
      const key = this.groupKey(client.area, client.shard);
      const group = this.groups.get(key);
      const updates: Record<string, unknown>[] = [];
      const nextSent = new Map<string, string>();
      if (group) {
        for (const target of group) {
          if (target.connId === client.connId) continue;
          if (!this.canSee(client, target)) continue;
          const snap = playerSnapshot(target);
          nextSent.set(target.connId, snap);
          const prevSnap = client.sent.get(target.connId);
          if (prevSnap === undefined) {
            updates.push(this.playerPayload(target, true));
          } else if (prevSnap !== snap) {
            updates.push(this.playerPayload(target, false));
          }
        }
      }
      // 見えなくなった・出ていった人を取り除く
      for (const id of client.sent.keys()) {
        if (!nextSent.has(id)) updates.push({ id, remove: true });
      }
      client.sent = nextSent;

      // NPC は 0.4 秒ごとにまとめて配る（全員同じ位置）
      if (nowNpcs && nowMs - client.lastNpcAt >= 400) {
        client.lastNpcAt = nowMs;
        const npcs = this.npcPayloads(client.area, nowMs);
        const nextNpcSent = new Map<string, string>();
        for (const npc of npcs) {
          const id = String(npc.id);
          const snap = `${npc.x},${npc.z},${npc.yaw}`;
          nextNpcSent.set(id, snap);
          if (client.npcSent.get(id) !== snap) updates.push(npc);
        }
        for (const id of client.npcSent.keys()) {
          if (!nextNpcSent.has(id)) updates.push({ id, remove: true });
        }
        client.npcSent = nextNpcSent;
      }

      if (updates.length > 0) {
        this.send(client, { type: 'tick', t: new Date(nowMs).toISOString(), updates });
      }
    }
  }

  private heartbeat(): void {
    for (const client of [...this.clients]) {
      if (!client.alive) {
        try {
          client.ws.terminate();
        } catch {
          /* すでに切断 */
        }
        this.clients.delete(client);
        this.leaveGroup(client);
        continue;
      }
      client.alive = false;
      try {
        client.ws.ping();
      } catch {
        /* 切断済み */
      }
    }
  }

  /** テスト用: いま接続している人数とグループ内訳 */
  stats(): { connections: number; groups: Record<string, number> } {
    const groups: Record<string, number> = {};
    for (const [key, set] of this.groups) groups[key] = set.size;
    return { connections: this.clients.size, groups };
  }
}

export { AREA_IDS };
