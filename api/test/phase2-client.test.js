import { describe, expect, it } from 'vitest';
import { createPlayerState, stepPlayer, PLAYER_RADIUS, normalizeAngle, lerpAngle } from '../../web/city/physics.js';
import { SKY_PRESETS, lerpHex, mixPresets, transitionPalette } from '../../web/city/env.js';

const baseCfg = {
  movement: { walk: 6, run: 9.5, jump: 7.2, gravity: 20 },
  bounds: { x: 20, z: 20 },
  colliders: [],
  groundHeightAt: () => 0,
};

describe('第2段階クライアント: 移動と当たり判定', () => {
  it('前に進むと向きの方向（yaw=π は北=-z）へ移動する', () => {
    const p = createPlayerState({ x: 0, z: 0, yaw: Math.PI });
    const next = stepPlayer(p, { forward: 1, strafe: 0, lookYaw: 0, lookPitch: 0, jump: false, run: false }, 0.1, baseCfg);
    expect(next.z).toBeLessThan(0);
    expect(next.z).toBeCloseTo(-0.6, 2);
    expect(p.z).toBe(0); // 元の状態は変更しない
    expect(next.state).toBe('walk');
  });

  it('走る（Shift）と速くなる', () => {
    const p = createPlayerState({ x: 0, z: 0, yaw: Math.PI });
    const walk = stepPlayer(p, { forward: 1, strafe: 0, lookYaw: 0, lookPitch: 0, jump: false, run: false }, 0.1, baseCfg);
    const run = stepPlayer(p, { forward: 1, strafe: 0, lookYaw: 0, lookPitch: 0, jump: false, run: true }, 0.1, baseCfg);
    expect(Math.abs(run.z)).toBeGreaterThan(Math.abs(walk.z));
    expect(run.state).toBe('run');
  });

  it('建物（箱）と障害物（円）を通り抜けられない', () => {
    const cfg = {
      ...baseCfg,
      colliders: [
        { minX: -1, maxX: 1, minZ: -6, maxZ: -4 },
        { x: 5, z: 0, r: 1 },
      ],
    };
    // 北へ進もうとすると箱の南側で止まる
    let p = createPlayerState({ x: 0, z: -2, yaw: Math.PI });
    for (let i = 0; i < 30; i++) {
      p = stepPlayer(p, { forward: 1, strafe: 0, lookYaw: 0, lookPitch: 0, jump: false, run: true }, 0.05, cfg);
    }
    expect(p.z).toBeLessThanOrEqual(-4 + -0 + PLAYER_RADIUS + 0.001);
    expect(p.z).toBeGreaterThan(-4.2 - 0.01 - 0.6);

    // 円の障害物の方へ歩くと縁で止まる
    let q = createPlayerState({ x: 2.5, z: 0, yaw: Math.PI / 2 });
    for (let i = 0; i < 30; i++) {
      q = stepPlayer(q, { forward: 1, strafe: 0, lookYaw: 0, lookPitch: 0, jump: false, run: true }, 0.05, cfg);
    }
    const dist = Math.hypot(q.x - 5, q.z - 0);
    expect(dist).toBeGreaterThanOrEqual(1 + PLAYER_RADIUS - 0.01);
  });

  it('歩ける範囲の外へは出られない', () => {
    const p = createPlayerState({ x: 0, z: 0, yaw: 0 });
    let q = p;
    for (let i = 0; i < 200; i++) {
      q = stepPlayer(q, { forward: 1, strafe: 0, lookYaw: 0, lookPitch: 0, jump: false, run: true }, 0.05, baseCfg);
    }
    expect(q.z).toBeLessThanOrEqual(20 - PLAYER_RADIUS + 0.001);
  });

  it('ジャンプで浮いて、重力で地面に戻る', () => {
    let p = createPlayerState({ x: 0, z: 0, yaw: Math.PI });
    p = stepPlayer(p, { forward: 0, strafe: 0, lookYaw: 0, lookPitch: 0, jump: true, run: false }, 0.05, baseCfg);
    expect(p.grounded).toBe(false);
    expect(p.y).toBeGreaterThan(0);
    expect(p.state).toBe('jump');
    for (let i = 0; i < 40; i++) {
      p = stepPlayer(p, { forward: 0, strafe: 0, lookYaw: 0, lookPitch: 0, jump: false, run: false }, 0.05, baseCfg);
    }
    expect(p.grounded).toBe(true);
    expect(p.y).toBe(0);
  });

  it('階段（地面の高さ）に乗ると上がっていく', () => {
    const cfg = {
      ...baseCfg,
      groundHeightAt: (x, z) => (z <= 4 ? 2.4 : z < 8 ? ((8 - z) / 4) * 2.4 : 0),
    };
    let p = createPlayerState({ x: 0, z: 8, yaw: Math.PI });
    for (let i = 0; i < 30; i++) {
      p = stepPlayer(p, { forward: 1, strafe: 0, lookYaw: 0, lookPitch: 0, jump: false, run: false }, 0.05, cfg);
      if (p.z <= 3.5) break;
    }
    expect(p.z).toBeLessThanOrEqual(4);
    expect(p.y).toBeCloseTo(2.4, 1);
  });

  it('角度は -π〜π に正規化され、なめらかに補間される', () => {
    expect(normalizeAngle(Math.PI * 3)).toBeCloseTo(Math.PI, 5);
    expect(normalizeAngle(-Math.PI * 1.5)).toBeCloseTo(Math.PI / 2, 5);
    const mid = lerpAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5);
    expect(Math.abs(Math.abs(mid) - Math.PI)).toBeLessThan(0.2);
  });
});

describe('第2段階クライアント: 昼夜の色', () => {
  it('昼と夕方のプリセットがあり、色を滑らかに混ぜられる', () => {
    expect(SKY_PRESETS.day.phase).toBeUndefined();
    expect(SKY_PRESETS.evening.skyTop).not.toBe(SKY_PRESETS.day.skyTop);
    expect(lerpHex('#000000', '#ffffff', 0)).toBe('#000000');
    expect(lerpHex('#000000', '#ffffff', 1)).toBe('#ffffff');
    expect(lerpHex('#000000', '#ffffff', 0.5)).toBe('#808080');
    const mixed = mixPresets(SKY_PRESETS.day, SKY_PRESETS.evening, 0.5);
    expect(mixed.sunIntensity).toBeCloseTo((SKY_PRESETS.day.sunIntensity + SKY_PRESETS.evening.sunIntensity) / 2, 4);
  });

  it('transitionPalette は時間をかけて目標の色に近づく', () => {
    let palette = { ...SKY_PRESETS.day };
    for (let i = 0; i < 600; i++) {
      palette = transitionPalette(palette, SKY_PRESETS.evening, 0.05);
    }
    expect(palette.skyTop).toBe(lerpHex(SKY_PRESETS.day.skyTop, SKY_PRESETS.evening.skyTop, 1));
    expect(palette.lampGlow).toBeCloseTo(SKY_PRESETS.evening.lampGlow, 1);
  });
});
