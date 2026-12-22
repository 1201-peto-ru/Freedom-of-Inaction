/**
 * 共有3D都市の論理レイアウト。
 * サーバー（検証・可視範囲・NPC配置）と Web クライアント（描画）の両方が
 * この定義を正とする。クライアントは GET /api/v1/world/layout で受け取る。
 *
 * 座標系: x が東、z が南（+z が南）。地面上が y=0。yaw=0 は +z（南）を向く。
 * 前方向 = (sin(yaw), cos(yaw))。
 */

export type AreaId = 'city' | 'mall' | 'dev-center' | 'learning-center' | 'ops-hq';

export interface Vec2 {
  x: number;
  z: number;
}

export interface AreaDef {
  id: AreaId;
  name: string;
  kind: 'exterior' | 'interior';
  /** 歩ける範囲の半分の幅（原点から ±bounds） */
  bounds: { x: number; z: number };
  spawn: Vec2;
  spawnYaw: number;
  /** エリア切替・ワープで立てる場所（これ以外への直接移動は受け付けない） */
  entryPoints: Vec2[];
  /** 1シャードあたりの同時接続上限 */
  capacity: number;
  /** 施設内に戻る都市のエリア */
  returnTo?: { area: AreaId; position: Vec2 };
}

export interface FacilityDef {
  id: string;
  name: string;
  /** 入れる内装のエリア。外から入れない屋外施設は null */
  interiorArea: AreaId | null;
  position: Vec2;
  size: { w: number; d: number; h: number };
  /** 外観の自動ドアの位置（都市座標） */
  door: Vec2;
  /** ワープメニューで移動するときの着地点 */
  warpPoint: Vec2;
  theme: string;
  description: string;
}

export interface StoreDef {
  slug: string;
  name: string;
  kind: 'official' | 'partner';
  description: string;
  /** モール内装での店舗の位置 */
  position: Vec2;
  /** 店舗ごとに異なる内装デザインのキー */
  design: 'boutique' | 'tech' | 'design' | 'cafe';
}

export interface NpcDef {
  id: string;
  name: string;
  area: AreaId;
  path: Vec2[];
  speed: number;
  color: string;
}

export interface CityLayout {
  version: number;
  areas: Record<AreaId, AreaDef>;
  facilities: FacilityDef[];
  stores: StoreDef[];
  npcs: NpcDef[];
  /** 徒歩の速さ（m/s）・走りの速さ・ジャンプ初速・重力 */
  movement: { walk: number; run: number; jump: number; gravity: number };
  /** 描画の間引き距離（m） */
  lod: { avatarNear: number; avatarFar: number; buildingFar: number };
  /** 描画・ゲーム用の定数 */
  interaction: { doorRadius: number; interactRadius: number };
}

export const CITY_BOUNDS = { x: 56, z: 56 };

const CITY_ENTRY_POINTS: Vec2[] = [
  { x: 0, z: 34 }, // 南の入口（メインスポーン）
  { x: 0, z: 11 }, // 中央広場（ワープ着地点）
  { x: -30, z: -13.2 }, // モール前
  { x: 30, z: -14.2 }, // 開発センター前
  { x: -32, z: 28.2 }, // 学習センター前
  { x: 32, z: 29.2 }, // 運営本部前
];

const MALL_STORE_X = [-9, -3, 3, 9];

export const LAYOUT: CityLayout = {
  version: 2,
  areas: {
    city: {
      id: 'city',
      name: '都市（外観）',
      kind: 'exterior',
      bounds: CITY_BOUNDS,
      spawn: { x: 0, z: 34 },
      spawnYaw: Math.PI,
      entryPoints: CITY_ENTRY_POINTS,
      capacity: 40,
    },
    mall: {
      id: 'mall',
      name: 'ショッピングモール',
      kind: 'interior',
      bounds: { x: 14, z: 10 },
      spawn: { x: 0, z: 7 },
      spawnYaw: Math.PI,
      entryPoints: [
        { x: 0, z: 7 },
        { x: -11.5, z: 6 },
        { x: 11.5, z: 7.4 },
        ...MALL_STORE_X.map((x) => ({ x, z: -4.5 })),
      ],
      capacity: 24,
      returnTo: { area: 'city', position: { x: -30, z: -13.2 } },
    },
    'dev-center': {
      id: 'dev-center',
      name: '開発センター',
      kind: 'interior',
      bounds: { x: 13, z: 10 },
      spawn: { x: 0, z: 7 },
      spawnYaw: Math.PI,
      entryPoints: [
        { x: 0, z: 7 },
        { x: -11, z: 6 },
        { x: 11, z: 7.4 },
        { x: 0, z: -7 },
      ],
      capacity: 16,
      returnTo: { area: 'city', position: { x: 30, z: -14.2 } },
    },
    'learning-center': {
      id: 'learning-center',
      name: '学習センター',
      kind: 'interior',
      bounds: { x: 12, z: 9 },
      spawn: { x: 0, z: 6 },
      spawnYaw: Math.PI,
      entryPoints: [
        { x: 0, z: 6 },
        { x: -9.5, z: 5 },
        { x: 9.8, z: 7.2 },
      ],
      capacity: 16,
      returnTo: { area: 'city', position: { x: -32, z: 28.2 } },
    },
    'ops-hq': {
      id: 'ops-hq',
      name: '運営本部',
      kind: 'interior',
      bounds: { x: 11, z: 8 },
      spawn: { x: 0, z: 5 },
      spawnYaw: Math.PI,
      entryPoints: [
        { x: 0, z: 5 },
        { x: -8.5, z: 4 },
        { x: 8.5, z: 5.4 },
      ],
      capacity: 12,
      returnTo: { area: 'city', position: { x: 32, z: 29.2 } },
    },
  },
  facilities: [
    {
      id: 'mall',
      name: 'ショッピングモール',
      interiorArea: 'mall',
      position: { x: -30, z: -24 },
      size: { w: 22, d: 16, h: 11 },
      door: { x: -30, z: -15.6 },
      warpPoint: { x: 0, z: 7 },
      theme: 'glass-blue',
      description: '店舗ごとに内装の違うモール。アバター衣装店・ガジェット館・デザイン工房・喫茶ミナモが入っています。',
    },
    {
      id: 'dev-center',
      name: '開発センター',
      interiorArea: 'dev-center',
      position: { x: 30, z: -26 },
      size: { w: 22, d: 18, h: 15 },
      door: { x: 30, z: -16.6 },
      warpPoint: { x: 0, z: 7 },
      theme: 'steel-amber',
      description: '作業机とモニターが並ぶ共同開発の中心。2階ギャラリー（階段）とエレベーターがあります。',
    },
    {
      id: 'learning-center',
      name: '学習センター',
      interiorArea: 'learning-center',
      position: { x: -32, z: 18 },
      size: { w: 20, d: 14, h: 9 },
      door: { x: -32, z: 25.6 },
      warpPoint: { x: 0, z: 6 },
      theme: 'wood-green',
      description: '図書室と講義室のある学習スペース。',
    },
    {
      id: 'ops-hq',
      name: '運営本部',
      interiorArea: 'ops-hq',
      position: { x: 32, z: 18 },
      size: { w: 20, d: 16, h: 10 },
      door: { x: 32, z: 26.6 },
      warpPoint: { x: 0, z: 5 },
      theme: 'stone-red',
      description: '運営の受付と掲示板がある建物。',
    },
    {
      id: 'plaza',
      name: '中央広場',
      interiorArea: null,
      position: { x: 0, z: 0 },
      size: { w: 22, d: 22, h: 0 },
      door: { x: 0, z: 11 },
      warpPoint: { x: 0, z: 11 },
      theme: 'plaza',
      description: '噴水とベンチのある中央広場。ワープメニューから各施設へ移動できます。',
    },
  ],
  stores: [
    {
      slug: 'avatar-boutique',
      name: 'アバター衣装店',
      kind: 'official',
      description: '髪型・服装・色・小物を試せるショールーム。第9段階で購入に対応します。',
      position: { x: MALL_STORE_X[0]!, z: -4.5 },
      design: 'boutique',
    },
    {
      slug: 'tech-garage',
      name: 'ガジェット館',
      kind: 'partner',
      description: '開発道具と工作キットの専門店。',
      position: { x: MALL_STORE_X[1]!, z: -4.5 },
      design: 'tech',
    },
    {
      slug: 'design-studio',
      name: 'デザイン工房',
      kind: 'official',
      description: '素材見本とデザインツールのショールーム。',
      position: { x: MALL_STORE_X[2]!, z: -4.5 },
      design: 'design',
    },
    {
      slug: 'cafe-minamo',
      name: '喫茶ミナモ',
      kind: 'partner',
      description: '一息つくためのカフェ。',
      position: { x: MALL_STORE_X[3]!, z: -4.5 },
      design: 'cafe',
    },
  ],
  npcs: [
    {
      id: 'npc-guide',
      name: '案内ロボ・NPC',
      area: 'city',
      path: [
        { x: -6, z: 8 },
        { x: 6, z: 8 },
        { x: 6, z: -2 },
        { x: -6, z: -2 },
      ],
      speed: 1.2,
      color: '#8fb7d6',
    },
    {
      id: 'npc-clean',
      name: '清掃ロボ・NPC',
      area: 'city',
      path: [
        { x: -20, z: 2 },
        { x: 20, z: 2 },
        { x: 20, z: 12 },
        { x: -20, z: 12 },
      ],
      speed: 0.8,
      color: '#b8c4a8',
    },
    {
      id: 'npc-delivery',
      name: '配達ロボ・NPC',
      area: 'city',
      path: [
        { x: 0, z: 30 },
        { x: 12, z: 20 },
        { x: 0, z: 16 },
        { x: -12, z: 20 },
      ],
      speed: 1.0,
      color: '#d6b48f',
    },
    {
      id: 'npc-shop',
      name: '受付ロボ・NPC',
      area: 'mall',
      path: [
        { x: 0, z: -2 },
        { x: 6, z: -2 },
        { x: 6, z: 2 },
        { x: -6, z: 2 },
      ],
      speed: 0.7,
      color: '#d0a8c8',
    },
  ],
  movement: { walk: 6, run: 9.5, jump: 7.2, gravity: 20 },
  lod: { avatarNear: 26, avatarFar: 46, buildingFar: 78 },
  interaction: { doorRadius: 2.6, interactRadius: 2.6 },
};

export const AREA_IDS = Object.keys(LAYOUT.areas) as AreaId[];

export function isAreaId(value: unknown): value is AreaId {
  return typeof value === 'string' && value in LAYOUT.areas;
}

export function getArea(id: AreaId): AreaDef {
  return LAYOUT.areas[id];
}

export function getFacility(id: string): FacilityDef | undefined {
  return LAYOUT.facilities.find((f) => f.id === id);
}

/** 指定エリアの入口候補（スポーン・ワープ地点・店舗・エレベーター・階段） */
export function entryPointsFor(area: AreaId): Vec2[] {
  return LAYOUT.areas[area].entryPoints;
}

export function withinBounds(area: AreaId, x: number, z: number): boolean {
  const b = LAYOUT.areas[area].bounds;
  return x >= -b.x && x <= b.x && z >= -b.z && z <= b.z;
}

/** エリア切替で立てる地点の近くか（直接テレポートでの不正移動を防ぐ） */
export function nearEntryPoint(area: AreaId, x: number, z: number, radius = 6): boolean {
  return entryPointsFor(area).some((p) => Math.hypot(p.x - x, p.z - z) <= radius);
}

/** NPC の時刻による位置（全クライアントで同じ） */
export function npcPosition(npc: NpcDef, nowMs: number): { x: number; z: number; yaw: number } {
  const points = npc.path;
  if (points.length === 0) return { x: 0, z: 0, yaw: 0 };
  if (points.length === 1) return { x: points[0]!.x, z: points[0]!.z, yaw: 0 };
  const segLengths: number[] = [];
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    segLengths.push(len);
    total += len;
  }
  if (total === 0) return { x: points[0]!.x, z: points[0]!.z, yaw: 0 };
  const distance = ((nowMs / 1000) * npc.speed) % total;
  let remaining = distance;
  for (let i = 0; i < points.length; i++) {
    const len = segLengths[i]!;
    if (remaining <= len) {
      const a = points[i]!;
      const b = points[(i + 1) % points.length]!;
      const t = len === 0 ? 0 : remaining / len;
      return {
        x: a.x + (b.x - a.x) * t,
        z: a.z + (b.z - a.z) * t,
        yaw: Math.atan2(b.x - a.x, b.z - a.z),
      };
    }
    remaining -= len;
  }
  return { x: points[0]!.x, z: points[0]!.z, yaw: 0 };
}
