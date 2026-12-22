/**
 * プレイヤーの移動と当たり判定（描画に依存しない純粋な計算。テストで検証する）。
 * 座標系: x が東、z が南。yaw=0 で +z（南）を向く。前方向 = (sin(yaw), cos(yaw))。
 */

export const PLAYER_RADIUS = 0.42;

export function normalizeAngle(a) {
  const twoPi = Math.PI * 2;
  let r = a % twoPi;
  if (r > Math.PI) r -= twoPi;
  if (r < -Math.PI) r += twoPi;
  return r;
}

export function lerpAngle(from, to, t) {
  return normalizeAngle(from + normalizeAngle(to - from) * Math.max(0, Math.min(1, t)));
}

export function createPlayerState({ x, z, yaw = Math.PI }) {
  return {
    x,
    z,
    y: 0,
    vy: 0,
    yaw,
    pitch: -0.18,
    grounded: true,
    camMode: 'third',
    state: 'idle',
  };
}

/**
 * 1ステップ分の移動を計算する。
 * @param {object} player
 * @param {{forward:number, strafe:number, lookYaw:number, lookPitch:number, jump:boolean, run:boolean}} input
 * @param {number} dt
 * @param {object} cfg {movement:{walk,run,jump,gravity}, bounds:{x,z}, colliders:Array, groundHeightAt?:Function, radius?:number}
 * @returns {object} 新しいプレイヤー状態（引数は変更しない）
 */
export function stepPlayer(player, input, dt, cfg) {
  const radius = cfg.radius ?? PLAYER_RADIUS;
  const move = cfg.movement;
  const clampedDt = Math.max(0, Math.min(dt, 0.1));

  const next = {
    ...player,
    yaw: normalizeAngle(player.yaw + (input.lookYaw ?? 0)),
    pitch: Math.max(-1.15, Math.min(0.55, player.pitch + (input.lookPitch ?? 0))),
  };

  // 向きから前後・左右のベクトルを作る
  const fx = Math.sin(next.yaw);
  const fz = Math.cos(next.yaw);
  const rx = -Math.cos(next.yaw);
  const rz = Math.sin(next.yaw);
  let mx = fx * (input.forward ?? 0) + rx * (input.strafe ?? 0);
  let mz = fz * (input.forward ?? 0) + rz * (input.strafe ?? 0);
  const len = Math.hypot(mx, mz);
  if (len > 1) {
    mx /= len;
    mz /= len;
  }

  const moving = len > 0.01;
  const speed = input.run ? move.run : move.walk;
  const airFactor = next.grounded ? 1 : 0.65;

  let x = next.x + mx * speed * clampedDt * airFactor;
  let z = next.z + mz * speed * clampedDt * airFactor;

  // 当たり判定（箱と円）から押し出す
  const colliders = cfg.colliders ?? [];
  for (let iter = 0; iter < 2; iter++) {
    for (const c of colliders) {
      if (c.minX !== undefined) {
        const cx = Math.max(c.minX, Math.min(x, c.maxX));
        const cz = Math.max(c.minZ, Math.min(z, c.maxZ));
        const dx = x - cx;
        const dz = z - cz;
        const d = Math.hypot(dx, dz);
        if (d < radius) {
          if (d > 0.0001) {
            x = cx + (dx / d) * radius;
            z = cz + (dz / d) * radius;
          } else {
            // 箱の中に入り込んだ: 一番近い辺へ出す
            const left = Math.abs(x - c.minX);
            const right = Math.abs(c.maxX - x);
            const top = Math.abs(z - c.minZ);
            const bottom = Math.abs(c.maxZ - z);
            const m = Math.min(left, right, top, bottom);
            if (m === left) x = c.minX - radius;
            else if (m === right) x = c.maxX + radius;
            else if (m === top) z = c.minZ - radius;
            else z = c.maxZ + radius;
          }
        }
      } else if (c.r !== undefined) {
        const dx = x - c.x;
        const dz = z - c.z;
        const minD = radius + c.r;
        const d = Math.hypot(dx, dz);
        if (d < minD) {
          if (d > 0.0001) {
            x = c.x + (dx / d) * minD;
            z = c.z + (dz / d) * minD;
          } else {
            x = c.x + minD;
          }
        }
      }
    }
  }

  // 歩ける範囲に収める
  const b = cfg.bounds;
  const maxX = Math.max(0, b.x - radius);
  const maxZ = Math.max(0, b.z - radius);
  x = Math.max(-maxX, Math.min(maxX, x));
  z = Math.max(-maxZ, Math.min(maxZ, z));

  // 上下（ジャンプ・重力・階段の高さ）
  const groundAt = typeof cfg.groundHeightAt === 'function' ? cfg.groundHeightAt(x, z) : 0;
  if (input.jump && next.grounded) {
    next.vy = move.jump;
    next.grounded = false;
  }
  let y = next.y;
  let vy = next.vy;
  if (!next.grounded) {
    vy -= move.gravity * clampedDt;
    y += vy * clampedDt;
    if (y <= groundAt) {
      y = groundAt;
      vy = 0;
      next.grounded = true;
    }
  } else {
    // 地面が少し上がったらそのまま乗る（階段・スロープ）
    if (groundAt >= y - 0.05) {
      y = groundAt;
    } else {
      // 下り坂・段差の下り
      y = Math.max(groundAt, y - 9 * clampedDt);
      if (y - groundAt > 0.6) {
        next.grounded = false;
      }
    }
    vy = 0;
  }

  next.x = x;
  next.z = z;
  next.y = y;
  next.vy = vy;
  next.state = !next.grounded ? 'jump' : moving ? (input.run ? 'run' : 'walk') : 'idle';
  return next;
}

export function distance2D(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** 遠くの相手を滑らかに近づける補間（0〜1） */
export function approach(current, target, rate, dt) {
  const t = 1 - Math.exp(-rate * Math.max(0, dt));
  return current + (target - current) * t;
}
