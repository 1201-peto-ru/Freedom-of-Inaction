import { beforeAll, describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout.ts';

/**
 * 3Dシーンの手続き的な組み立てを Node で確認するテスト。
 * ブラウザの 2D Canvas は使えないので、テクスチャ用の最小スタブを入れる。
 * （描画そのものはブラウザでの目視確認が必要）
 */
function makeCtx() {
  return new Proxy(
    { measureText: (t) => ({ width: String(t).length * 22 }) },
    {
      get(target, prop) {
        if (prop in target) return target[prop];
        return () => {};
      },
      set(target, prop, value) {
        target[prop] = value;
        return true;
      },
    },
  );
}

let buildCity;
let buildInterior;
let buildAvatar;

beforeAll(async () => {
  globalThis.document = {
    createElement(tag) {
      if (tag === 'canvas') {
        const canvas = { width: 0, height: 0, style: {} };
        const ctx = makeCtx();
        ctx.canvas = canvas;
        canvas.getContext = () => ctx;
        return canvas;
      }
      return { style: {} };
    },
  };
  if (!globalThis.window) {
    globalThis.window = {
      devicePixelRatio: 1,
      innerWidth: 1280,
      innerHeight: 720,
      addEventListener() {},
      matchMedia: () => ({ matches: false }),
    };
  }
  ({ buildCity, buildInterior } = await import('../../web/city/world-build.js'));
  ({ buildAvatar } = await import('../../web/city/avatar-model.js'));
});

function countDrawables(obj) {
  let n = 0;
  obj.traverse((o) => {
    if (o.isMesh || o.isSprite) n++;
  });
  return n;
}

describe('第2段階クライアント: 3D都市と内装の組み立て', () => {
  it('都市の外観（施設・自動ドア・街灯・看板・ワープ端末）を組み立てられる', () => {
    const city = buildCity(LAYOUT);
    expect(city.group.children.length).toBeGreaterThan(20);
    expect(countDrawables(city.group)).toBeGreaterThan(150);
    expect(city.doors).toHaveLength(4);
    for (const door of city.doors) {
      expect(door.left).toBeTruthy();
      expect(door.right).toBeTruthy();
      expect(LAYOUT.areas[door.targetArea]).toBeTruthy();
    }
    expect(city.interactables.filter((i) => i.type === 'warp').length).toBeGreaterThanOrEqual(5);
    expect(city.colliders.length).toBeGreaterThan(20);
    expect(city.lodGroups).toHaveLength(4);
    expect(city.windowMaterials.length).toBeGreaterThan(0);
    expect(city.lampMaterials.length).toBeGreaterThan(0);
    expect(city.groundHeightAt(0, 0)).toBe(0);
  });

  it('施設ごとに別デザインの内装を組み立てられる（モールは店舗ごとに別）', () => {
    const interiors = {};
    for (const area of ['mall', 'dev-center', 'learning-center', 'ops-hq']) {
      const interior = buildInterior(area, LAYOUT);
      interiors[area] = interior;
      expect(interior.group.children.length).toBeGreaterThan(5);
      expect(countDrawables(interior.group)).toBeGreaterThan(30);
      expect(interior.exit).toBeTruthy();
      expect(interior.interactables.some((i) => i.type === 'elevator')).toBe(true);
      expect(interior.interactables.some((i) => i.type === 'exit')).toBe(true);
      expect(interior.interactables.some((i) => i.type === 'stairs')).toBe(true);
      for (const [x, z] of [[0, 0], [10, 5], [-5, 5], [0, 8]]) {
        expect(Number.isFinite(interior.groundHeightAt(x, z))).toBe(true);
      }
    }
    // モールには4店舗分の店舗インタラクトがある
    const stores = interiors.mall.interactables.filter((i) => i.type === 'store');
    expect(stores).toHaveLength(4);
    expect(stores.map((s) => s.store.design)).toEqual(['boutique', 'tech', 'design', 'cafe']);
    // 内装はエリアごとに別物（頂点数・物体数が同じにならない）
    const counts = Object.values(interiors).map((i) => countDrawables(i.group));
    expect(new Set(counts).size).toBeGreaterThan(1);
    // 階段は上がると高くなる
    expect(interiors.mall.groundHeightAt(11.5, 2.0)).toBe(2.4);
    expect(interiors.mall.groundHeightAt(11.5, 8.0)).toBe(0);
  });

  it('アバターは髪型・服装・色・小物の組み合わせすべてで作れる（LOD切替つき）', () => {
    let built = 0;
    for (const hair of ['hair_short', 'hair_long', 'hair_bob', 'hair_bun']) {
      for (const outfit of ['outfit_casual', 'outfit_hoodie', 'outfit_suit', 'outfit_dress']) {
        for (const accessory of ['acc_none', 'acc_glasses', 'acc_cap', 'acc_bag']) {
          const avatar = buildAvatar({ hair, outfit, color: 'color_teal', accessory }, { name: 'テスト', isNpc: false });
          expect(avatar.detail.children.length).toBeGreaterThanOrEqual(5);
          expect(avatar.label).toBeTruthy();
          avatar.setLod(0);
          expect(avatar.detail.visible).toBe(true);
          expect(avatar.simple.visible).toBe(false);
          avatar.setLod(1);
          expect(avatar.detail.visible).toBe(false);
          expect(avatar.simple.visible).toBe(true);
          expect(avatar.label.visible).toBe(true);
          avatar.setLod(2);
          expect(avatar.label.visible).toBe(false);
          built++;
        }
      }
    }
    expect(built).toBe(64);
  });
});
