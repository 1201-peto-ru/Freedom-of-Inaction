import * as THREE from 'three';
import { createLabelSprite } from './avatar-model.js';

/**
 * 参照イメージ（グラフィックデザイナー作・昼の俯瞰）の色味:
 * ガラス青灰・石ベージュ・緑・アンバーの差し色。
 */
export const PALETTE = {
  stone: '#d8d2c4',
  stoneDark: '#b9b3a6',
  stoneLight: '#e9e4d8',
  glassBlue: '#8fb3c7',
  glassDeep: '#5f7f96',
  green: '#6f8f5f',
  greenDark: '#4f6b45',
  amber: '#e3a21a',
  amberDark: '#9a5b00',
  water: '#7fb0c4',
  metal: '#4a5560',
  wood: '#a97c50',
};

const materialCache = new Map();

function std(color, opts = {}) {
  const key = `${color}|${JSON.stringify(opts)}`;
  let m = materialCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: 0.78, metalness: 0.06, ...opts });
    materialCache.set(key, m);
  }
  return m;
}

function emissiveStd(color, emissive, intensity = 1) {
  return new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: intensity, roughness: 0.5 });
}

function box(w, h, d, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  return m;
}

function cylinder(rt, rb, h, material, x = 0, y = 0, z = 0, seg = 16) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), material);
  m.position.set(x, y, z);
  return m;
}

function plane(w, h, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
  m.position.set(x, y, z);
  return m;
}

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function canvasTexture(width, height, draw, opts = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  draw(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = opts.wrapS ?? THREE.RepeatWrapping;
  tex.wrapT = opts.wrapT ?? THREE.RepeatWrapping;
  if (opts.repeat) tex.repeat.set(opts.repeat[0], opts.repeat[1]);
  tex.anisotropy = 4;
  return tex;
}

/** 窓のある外観のテクスチャ（ガラス青灰 + アンバーの灯り） */
function facadeMaterial({ base = '#c9d6de', glass = PALETTE.glassBlue, lit = '#ffcf87', cols = 6, rows = 8, litRatio = 0.3, seed = 1, roughness = 0.32, metalness = 0.2 }) {
  const rand = seeded(seed);
  const size = 256;
  const design = () => {
    const cells = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        cells.push({ c, r, shade: rand(), litOn: rand() < litRatio });
      }
    }
    return cells;
  };
  const cellsMap = design();
  const cellsEm = design();
  const map = canvasTexture(size, size, (ctx, w, h) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    const cw = w / cols;
    const ch = h / rows;
    for (const cell of cellsMap) {
      const pad = Math.max(1.5, cw * 0.12);
      ctx.fillStyle = glass;
      ctx.globalAlpha = 0.72 + cell.shade * 0.28;
      ctx.fillRect(cell.c * cw + pad, cell.r * ch + pad, cw - pad * 2, ch - pad * 2);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(240,246,250,0.55)';
      ctx.lineWidth = Math.max(1, cw * 0.05);
      ctx.strokeRect(cell.c * cw + pad, cell.r * ch + pad, cw - pad * 2, ch - pad * 2);
    }
  });
  const emissiveMap = canvasTexture(size, size, (ctx, w, h) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);
    const cw = w / cols;
    const ch = h / rows;
    for (const cell of cellsEm) {
      if (!cell.litOn) continue;
      const pad = Math.max(1.5, cw * 0.12);
      ctx.fillStyle = lit;
      ctx.globalAlpha = 0.5 + cell.shade * 0.5;
      ctx.fillRect(cell.c * cw + pad, cell.r * ch + pad, cw - pad * 2, ch - pad * 2);
      ctx.globalAlpha = 1;
    }
  });
  const m = new THREE.MeshStandardMaterial({
    map,
    emissiveMap,
    emissive: '#ffffff',
    emissiveIntensity: 0.15,
    roughness,
    metalness,
  });
  m.userData.glowMaterial = true;
  return m;
}

function pavingTexture(kind = 'stone') {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = kind === 'road' ? '#b3ada0' : PALETTE.stone;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = kind === 'road' ? 'rgba(120,114,102,0.55)' : 'rgba(160,152,138,0.55)';
    ctx.lineWidth = 3;
    const step = 64;
    for (let i = 0; i <= w; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(w, i);
      ctx.stroke();
    }
    const rand = seeded(kind === 'road' ? 7 : 11);
    for (let i = 0; i < 140; i++) {
      ctx.fillStyle = `rgba(255,255,255,${rand() * 0.06})`;
      ctx.fillRect(rand() * w, rand() * h, 3 + rand() * 6, 2 + rand() * 4);
    }
  });
}

function tileTexture(base, line) {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = line;
    ctx.lineWidth = 2;
    const step = 64;
    for (let i = 0; i <= w; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(w, i);
      ctx.stroke();
    }
  });
}

function woodTexture() {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#b58a5c';
    ctx.fillRect(0, 0, w, h);
    const rand = seeded(23);
    for (let i = 0; i < 30; i++) {
      ctx.strokeStyle = `rgba(90,60,32,${0.08 + rand() * 0.12})`;
      ctx.lineWidth = 1 + rand() * 2;
      const y = rand() * h;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(w * 0.3, y + (rand() - 0.5) * 12, w * 0.7, y + (rand() - 0.5) * 12, w, y);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(70,45,22,0.25)';
    ctx.lineWidth = 2;
    for (let x = 0; x <= w; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
  });
}

function bookTexture() {
  return canvasTexture(256, 256, (ctx, w, h) => {
    const colors = ['#7a4b3a', '#3f6070', '#6d7a4a', '#a67c3c', '#5b4b6b', '#994f4f', '#3e6b5a', '#c2a06a'];
    const rand = seeded(31);
    ctx.fillStyle = '#3a2e24';
    ctx.fillRect(0, 0, w, h);
    const shelfH = h / 4;
    for (let s = 0; s < 4; s++) {
      const y = s * shelfH;
      ctx.fillStyle = '#2a211a';
      ctx.fillRect(0, y + shelfH - 10, w, 10);
      let x = 4;
      while (x < w - 8) {
        const bw = 8 + rand() * 16;
        const bh = shelfH - 18 - rand() * 26;
        ctx.fillStyle = colors[Math.floor(rand() * colors.length)];
        ctx.fillRect(x, y + shelfH - 10 - bh, bw, bh);
        x += bw + 2;
      }
    }
  });
}

// ---------------------------------------------------------------
// 都市（外観）の組み立て
// ---------------------------------------------------------------

export function buildCity(layout) {
  const group = new THREE.Group();
  const colliders = [];
  const doors = [];
  const interactables = [];
  const windowMaterials = [];
  const lampMaterials = [];
  const lodGroups = [];
  const facilityLights = [];

  const gw = layout.areas.city.bounds.x * 2 + 30;

  // 地面（石の舗装）
  const groundTex = pavingTexture('stone');
  groundTex.repeat.set(gw / 8, gw / 8);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(gw, gw),
    new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.92 }),
  );
  ground.rotation.x = -Math.PI / 2;
  group.add(ground);

  // 大通り（十字路）
  const roadTex = pavingTexture('road');
  roadTex.repeat.set(4, 22);
  for (const [w, d, x, z] of [
    [8, gw, 0, 0],
    [gw, 8, 0, 0],
  ]) {
    const road = box(w, 0.04, d, new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.95 }), x, 0.02, z);
    group.add(road);
  }

  // 中央広場（緑地と水辺）
  const lawnMat = std(PALETTE.green, { roughness: 0.95 });
  for (const [x, z] of [
    [-6, -6],
    [6, -6],
    [-6, 6],
    [6, 6],
  ]) {
    const lawn = box(8.4, 0.08, 8.4, lawnMat, x, 0.04, z);
    group.add(lawn);
    const edge = box(8.8, 0.05, 8.8, std(PALETTE.stoneLight), x, 0.03, z);
    group.add(edge);
  }
  const waterMat = new THREE.MeshStandardMaterial({
    color: PALETTE.water,
    transparent: true,
    opacity: 0.72,
    roughness: 0.15,
    metalness: 0.3,
  });
  for (const [x, z, w, d] of [
    [-1.9, -6, 0.7, 7.6],
    [1.9, -6, 0.7, 7.6],
    [-1.9, 6, 0.7, 7.6],
    [1.9, 6, 0.7, 7.6],
    [8.6, 0, 0.7, 7.6],
    [-8.6, 0, 0.7, 7.6],
  ]) {
    const water = box(w, 0.06, d, waterMat, x, 0.06, z);
    group.add(water);
  }

  // 噴水（中央広場）
  const fountain = new THREE.Group();
  fountain.add(cylinder(2.2, 2.3, 0.42, std(PALETTE.stoneLight), 0, 0.21, 0, 24));
  const basin = cylinder(1.95, 1.95, 0.08, waterMat, 0, 0.44, 0, 24);
  fountain.add(basin);
  fountain.add(cylinder(0.34, 0.42, 1.7, std(PALETTE.stone), 0, 1.05, 0, 14));
  fountain.add(cylinder(0.7, 0.2, 0.18, std(PALETTE.stoneLight), 0, 1.95, 0, 18));
  const jetMat = new THREE.MeshStandardMaterial({
    color: '#cfe8f2',
    transparent: true,
    opacity: 0.55,
    emissive: '#a9d6e8',
    emissiveIntensity: 0.35,
  });
  const jet = cylinder(0.08, 0.14, 1.2, jetMat, 0, 2.6, 0, 8);
  fountain.add(jet);
  group.add(fountain);
  colliders.push({ x: 0, z: 0, r: 2.6 });

  // 街路樹
  const trunkMat = std('#6b5238', { roughness: 0.9 });
  const leafMat = std(PALETTE.green, { roughness: 0.95 });
  const leafMat2 = std(PALETTE.greenDark, { roughness: 0.95 });
  const treePositions = [
    [-10.5, -10], [10.5, -10], [-10.5, 10], [10.5, 10],
    [-20, -5], [20, -5], [-20, 5], [20, 5],
    [-4.5, -22], [4.5, -22], [-4.5, 22], [4.5, 22],
    [-4.5, -40], [4.5, -40], [-4.5, 44], [4.5, 44],
    [-42, -2], [42, -2], [-42, 6], [42, 6],
    [-18, -34], [18, -34], [-18, 34], [18, 34],
  ];
  for (const [x, z] of treePositions) {
    const tree = new THREE.Group();
    tree.add(cylinder(0.22, 0.3, 2.4, trunkMat, 0, 1.2, 0, 8));
    tree.add(cylinder(0.05, 0.12, 1.3, trunkMat, 0.4, 2.2, 0, 6));
    const leafGeo = new THREE.SphereGeometry(1.35, 12, 10);
    const crown = new THREE.Mesh(leafGeo, leafMat);
    crown.position.set(0, 3.6, 0);
    crown.scale.set(1, 0.85, 1);
    tree.add(crown);
    const crown2 = new THREE.Mesh(new THREE.SphereGeometry(0.9, 10, 8), leafMat2);
    crown2.position.set(0.6, 3.1, 0.3);
    tree.add(crown2);
    tree.position.set(x, 0, z);
    group.add(tree);
    colliders.push({ x, z, r: 0.55 });
  }

  // 街灯（夕方に灯る）
  const lampPostMat = std(PALETTE.metal, { metalness: 0.5, roughness: 0.4 });
  const lampPositions = [];
  for (let z = -44; z <= 46; z += 15) {
    lampPositions.push([-3.8, z], [3.8, z]);
  }
  for (let x = -44; x <= 44; x += 16) {
    if (Math.abs(x) < 6) continue;
    lampPositions.push([x, -3.8], [x, 3.8]);
  }
  for (const [px, pz] of [[-12, -8], [12, -8], [-12, 8], [12, 8]]) {
    lampPositions.push([px, pz]);
  }
  for (const [x, z] of lampPositions) {
    const lamp = new THREE.Group();
    lamp.add(cylinder(0.07, 0.1, 3.6, lampPostMat, 0, 1.8, 0, 8));
    const arm = box(0.9, 0.07, 0.07, lampPostMat, 0.42, 3.6, 0);
    lamp.add(arm);
    const bulbMat = emissiveStd('#fff3d6', '#ffcf87', 0.2);
    bulbMat.userData.lampMaterial = true;
    lampMaterials.push(bulbMat);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), bulbMat);
    bulb.position.set(0.82, 3.52, 0);
    lamp.add(bulb);
    lamp.position.set(x, 0, z);
    group.add(lamp);
    colliders.push({ x, z, r: 0.22 });
  }

  // ベンチ
  const benchWood = std(PALETTE.wood);
  for (const [x, z, rot] of [
    [-3.2, 0, 0], [3.2, 0, Math.PI], [0, -3.4, Math.PI / 2], [0, 3.4, -Math.PI / 2],
  ]) {
    const bench = new THREE.Group();
    bench.add(box(2.1, 0.12, 0.55, benchWood, 0, 0.48, 0));
    bench.add(box(2.1, 0.5, 0.1, benchWood, 0, 0.76, -0.25));
    bench.add(box(0.12, 0.46, 0.5, std(PALETTE.metal), -0.85, 0.24, 0));
    bench.add(box(0.12, 0.46, 0.5, std(PALETTE.metal), 0.85, 0.24, 0));
    bench.position.set(x, 0, z);
    bench.rotation.y = rot;
    group.add(bench);
    colliders.push({ x: x - 1, z: z - 0.3, minX: x - 1, maxX: x + 1, minZ: z - 0.32, maxZ: z + 0.32 });
  }

  // 施設の建物
  for (const facility of layout.facilities) {
    if (!facility.interiorArea) {
      // 中央広場（屋外）: 案内板とワープメニュー
      buildPlazaBoard(group, interactables, windowMaterials);
      continue;
    }
    const { position, size, theme, door, name } = facility;
    const fx = position.x;
    const fz = position.z;
    const frontZ = fz + size.d / 2;

    const themeSpec = {
      mall: { base: '#d9d2c2', glass: PALETTE.glassBlue, cols: 8, rows: 4, litRatio: 0.55, seed: 41 },
      'dev-center': { base: '#c3ccd4', glass: PALETTE.glassDeep, cols: 7, rows: 9, litRatio: 0.35, seed: 42 },
      'learning-center': { base: '#d8d2c4', glass: '#7fa08e', cols: 7, rows: 4, litRatio: 0.4, seed: 43 },
      'ops-hq': { base: '#cfc5b4', glass: '#8e9aa4', cols: 6, rows: 5, litRatio: 0.5, seed: 44 },
    }[facility.id] ?? { base: PALETTE.stone, glass: PALETTE.glassBlue, cols: 6, rows: 5, litRatio: 0.4, seed: 45 };

    const facade = facadeMaterial(themeSpec);
    windowMaterials.push(facade);
    const roofMat = std('#8d949a', { roughness: 0.85 });
    const stoneMat = std(themeSpec.base, { roughness: 0.88 });
    const fgroup = new THREE.Group();
    const baseH = Math.min(2.6, size.h * 0.3);
    const towerH = size.h - baseH;

    // 石の台座とガラスの主棟
    fgroup.add(box(size.w, baseH, size.d, stoneMat, fx, baseH / 2, fz));
    const towerMats = [facade, facade, roofMat, roofMat, facade, facade];
    const tower = new THREE.Mesh(new THREE.BoxGeometry(size.w * 0.94, towerH, size.d * 0.94), towerMats);
    tower.position.set(fx, baseH + towerH / 2, fz);
    fgroup.add(tower);
    // 屋根の縁（石）
    fgroup.add(box(size.w * 0.98, 0.25, size.d * 0.98, stoneMat, fx, size.h + 0.05, fz));

    const detail = new THREE.Group();
    fgroup.add(detail);

    // 施設ごとの見分け（アンバーの差し色・アクセント）
    if (facility.id === 'mall') {
      const band = emissiveStd('#f4e6c8', PALETTE.amber, 0.4);
      band.userData.lampMaterial = true;
      lampMaterials.push(band);
      detail.add(box(size.w * 0.94 + 0.1, 0.35, 0.18, band, fx, baseH + 0.15, frontZ - 0.1));
      // 大きな入口のガラス張り
      const entranceGlass = std('#bfe0ee', { transparent: true, opacity: 0.55, roughness: 0.2, metalness: 0.3 });
      detail.add(box(7.2, 3.4, 0.16, entranceGlass, fx, baseH + 1.8, frontZ - 0.12));
    } else if (facility.id === 'dev-center') {
      const fin = emissiveStd(PALETTE.amber, PALETTE.amber, 0.5);
      fin.userData.lampMaterial = true;
      lampMaterials.push(fin);
      detail.add(box(0.45, towerH, 0.3, fin, fx - size.w * 0.47, baseH + towerH / 2, frontZ - 0.2));
      // 上層のセットバック
      detail.add(box(size.w * 0.6, size.h * 0.16, size.d * 0.6, facade, fx, size.h + size.h * 0.08, fz));
    } else if (facility.id === 'learning-center') {
      const greenWall = std(PALETTE.green, { roughness: 0.95 });
      detail.add(box(0.25, towerH * 0.82, size.d * 0.7, greenWall, fx - size.w * 0.47, baseH + towerH * 0.45, fz));
      detail.add(box(0.25, towerH * 0.82, size.d * 0.7, greenWall, fx + size.w * 0.47, baseH + towerH * 0.45, fz));
    } else if (facility.id === 'ops-hq') {
      const redStone = std('#9c6a55', { roughness: 0.85 });
      detail.add(box(size.w * 0.55, 0.5, 0.3, redStone, fx, baseH + 0.4, frontZ + 0.02));
      detail.add(box(0.6, baseH, 0.5, redStone, fx - size.w * 0.3, baseH / 2, frontZ + 0.02));
      detail.add(box(0.6, baseH, 0.5, redStone, fx + size.w * 0.3, baseH / 2, frontZ + 0.02));
    } else if (facility.id === 'learning-center') {
      // 追加の装飾なし
    }

    // ひさしと自動ドア
    const canopyMat = std(PALETTE.stoneLight);
    detail.add(box(4.6, 0.18, 2.0, canopyMat, fx, 2.95, frontZ + 0.9));
    const postMat = std(PALETTE.metal, { metalness: 0.5, roughness: 0.4 });
    detail.add(box(0.12, 2.9, 0.12, postMat, fx - 2.0, 1.45, frontZ + 1.75));
    detail.add(box(0.12, 2.9, 0.12, postMat, fx + 2.0, 1.45, frontZ + 1.75));
    // ドア枠
    detail.add(box(2.7, 2.6, 0.18, postMat, fx, 1.3, frontZ + 0.02));
    const doorGlassMat = new THREE.MeshStandardMaterial({
      color: '#bfe0ee',
      transparent: true,
      opacity: 0.55,
      roughness: 0.15,
      metalness: 0.4,
      emissive: '#ffcf87',
      emissiveIntensity: 0.15,
    });
    const left = box(1.05, 2.3, 0.1, doorGlassMat, fx - 0.56, 1.2, frontZ + 0.14);
    const right = box(1.05, 2.3, 0.1, doorGlassMat, fx + 0.56, 1.2, frontZ + 0.14);
    detail.add(left, right);
    doors.push({
      facilityId: facility.id,
      targetArea: facility.interiorArea,
      door: { x: door.x, z: door.z },
      left,
      right,
      baseLeftX: fx - 0.56,
      baseRightX: fx + 0.56,
      open: 0,
    });

    // 施設名の看板
    const sign = createLabelSprite(name, { bg: 'rgba(15, 26, 38, 0.82)', color: '#fdf6e3', height: 1.25 });
    sign.position.set(fx, 4.3, frontZ + 1.9);
    detail.add(sign);

    // 入口わきのワープメニュー端末
    const kioskX = fx + (fx < 0 ? size.w * 0.18 + 3.0 : -(size.w * 0.18 + 3.0));
    const kioskZ = frontZ + 1.3;
    const kiosk = new THREE.Group();
    kiosk.add(cylinder(0.12, 0.15, 1.25, postMat, 0, 0.62, 0, 10));
    const screenMat = emissiveStd(PALETTE.amber, PALETTE.amber, 0.7);
    screenMat.userData.lampMaterial = true;
    lampMaterials.push(screenMat);
    kiosk.add(box(0.85, 0.62, 0.12, screenMat, 0, 1.55, 0));
    kiosk.position.set(kioskX, 0, kioskZ);
    detail.add(kiosk);
    const kioskLabel = createLabelSprite('ワープ', { bg: 'rgba(227,162,26,0.9)', color: '#1d2833', height: 0.5 });
    kioskLabel.position.set(kioskX, 2.15, kioskZ);
    detail.add(kioskLabel);
    interactables.push({
      type: 'warp',
      x: kioskX,
      z: kioskZ,
      radius: 2.6,
      label: 'ワープメニュー',
    });
    colliders.push({ x: kioskX, z: kioskZ, r: 0.35 });

    group.add(fgroup);
    // 建物の当たり判定（入口の手前までで止まる）
    colliders.push({
      minX: fx - size.w / 2,
      maxX: fx + size.w / 2,
      minZ: fz - size.d / 2,
      maxZ: frontZ - 0.1,
    });
    lodGroups.push({ position: { x: fx, z: fz }, detail, distance: 88 });
  }

  // 遠景のビル群（歩ける範囲の外・背景）
  const skyline = new THREE.Group();
  const skyMatCache = [
    facadeMaterial({ base: '#b9c7d1', glass: '#8aa6b8', litRatio: 0.25, seed: 51, cols: 8, rows: 14 }),
    facadeMaterial({ base: '#c7ccd1', glass: '#7d95a6', litRatio: 0.2, seed: 52, cols: 7, rows: 16 }),
    facadeMaterial({ base: '#b8bfc6', glass: '#93a8b5', litRatio: 0.22, seed: 53, cols: 9, rows: 12 }),
  ];
  for (const m of skyMatCache) windowMaterials.push(m);
  const skyRoof = std('#7e868e');
  const skyRects = [
    [-72, -40, 16, 34, 22], [-72, -10, 14, 26, 18], [-72, 22, 18, 40, 24],
    [72, -44, 18, 44, 24], [72, -8, 14, 28, 16], [72, 24, 16, 36, 22],
    [-38, -72, 20, 38, 22], [-8, -74, 16, 30, 20], [24, -72, 22, 46, 26],
    [52, -68, 16, 34, 20], [-52, 70, 18, 32, 22], [-16, 72, 16, 26, 20],
    [20, 72, 20, 42, 24], [54, 68, 16, 30, 20], [-86, -52, 22, 52, 26],
    [86, 40, 20, 48, 24],
  ];
  skyRects.forEach(([x, z, w, h, d], i) => {
    const facadeMat = skyMatCache[i % skyMatCache.length];
    const mats = [facadeMat, facadeMat, skyRoof, skyRoof, facadeMat, facadeMat];
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mats);
    b.position.set(x, h / 2, z);
    skyline.add(b);
  });
  group.add(skyline);

  const groundHeightAt = () => 0;

  return {
    group,
    colliders,
    doors,
    interactables,
    groundHeightAt,
    windowMaterials,
    lampMaterials,
    lodGroups,
    lights: facilityLights,
  };
}

function buildPlazaBoard(group, interactables, windowMaterials) {
  const postMat = std(PALETTE.metal, { metalness: 0.5, roughness: 0.4 });
  const board = new THREE.Group();
  board.add(box(0.18, 2.2, 0.18, postMat, -1.5, 1.1, 0));
  board.add(box(0.18, 2.2, 0.18, postMat, 1.5, 1.1, 0));
  board.add(box(3.4, 1.7, 0.16, std(PALETTE.stoneLight), 0, 2.0, 0));
  const screen = box(
    3.0,
    1.35,
    0.06,
    new THREE.MeshStandardMaterial({
      color: '#27455c',
      emissive: '#3f7d9e',
      emissiveIntensity: 0.35,
      roughness: 0.4,
    }),
    0,
    2.0,
    0.11,
  );
  board.add(screen);
  const label = createLabelSprite('中央広場・ワープメニュー', { bg: 'rgba(227,162,26,0.92)', color: '#1d2833', height: 0.55 });
  label.position.set(0, 3.3, 0);
  board.add(label);
  board.position.set(3.2, 0, 9.4);
  board.rotation.y = -0.25;
  group.add(board);
  interactables.push({ type: 'warp', x: 3.2, z: 9.4, radius: 2.9, label: 'ワープメニュー' });
  // 案内板の小さな灯り
  const glow = new THREE.MeshStandardMaterial({ color: '#fff4d6', emissive: '#ffcf87', emissiveIntensity: 0.4 });
  glow.userData.glowMaterial = true;
  windowMaterials.push(glow);
  return board;
}

// ---------------------------------------------------------------
// 施設の内装（エリアごとに色・素材・間取りを変える）
// ---------------------------------------------------------------

function buildRoomShell(bounds, { floor, wall, trim, height = 5, ceiling = '#232a33', lights = [] }) {
  const group = new THREE.Group();
  const bx = bounds.x;
  const bz = bounds.z;
  if (typeof floor === 'string') {
    const m = new THREE.MeshStandardMaterial({ map: tileTexture(floor, 'rgba(0,0,0,0.12)'), roughness: 0.85 });
    m.map.repeat.set(bx, bz);
    const f = plane(bx * 2, bz * 2, m, 0, 0, 0);
    f.rotation.x = -Math.PI / 2;
    group.add(f);
  } else {
    const f = plane(bx * 2, bz * 2, floor, 0, 0, 0);
    f.rotation.x = -Math.PI / 2;
    group.add(f);
  }
  const wallMat = typeof wall === 'string' ? std(wall, { roughness: 0.9 }) : wall;
  const trimMat = std(trim, { roughness: 0.7 });
  const wallH = height;
  // 四周の壁（内側に向けた板）と巾木
  const addWall = (w, x, z, rotY) => {
    const planeMesh = new THREE.Mesh(new THREE.PlaneGeometry(w, wallH), wallMat);
    planeMesh.position.set(x, wallH / 2, z);
    planeMesh.rotation.y = rotY;
    group.add(planeMesh);
    const trimMesh = box(w, 0.35, 0.12, trimMat, x, 0.175, z);
    trimMesh.rotation.y = rotY;
    group.add(trimMesh);
  };
  addWall(bx * 2, 0, -bz + 0.02, 0); // 北の壁（+z 向き）
  addWall(bx * 2, 0, bz - 0.02, Math.PI); // 南の壁
  addWall(bz * 2, -bx + 0.02, 0, Math.PI / 2); // 西
  addWall(bz * 2, bx - 0.02, 0, -Math.PI / 2); // 東

  // 天井
  const ceilMat = std(ceiling, { roughness: 0.95 });
  const ceil = plane(bx * 2, bz * 2, ceilMat, 0, wallH, 0);
  ceil.rotation.x = Math.PI / 2;
  group.add(ceil);

  // 天井の照明（発光パネル + 点光源）
  const panelMat = emissiveStd('#fff6e0', '#ffe9bd', 1.1);
  const positions = [
    [-bx * 0.45, -bz * 0.4],
    [bx * 0.45, -bz * 0.4],
    [0, bz * 0.35],
  ];
  for (const [x, z] of positions) {
    group.add(box(1.6, 0.04, 0.5, panelMat, x, wallH - 0.06, z));
    const light = new THREE.PointLight('#ffe9c4', 32, 20, 2);
    light.position.set(x, wallH - 0.3, z);
    group.add(light);
    lights.push(light);
  }
  return group;
}

function addExitDoor(group, bounds, interactables) {
  const z = bounds.z - 0.12;
  const frameMat = std(PALETTE.metal, { metalness: 0.4, roughness: 0.4 });
  const amber = emissiveStd(PALETTE.amber, PALETTE.amber, 0.7);
  group.add(box(2.9, 2.8, 0.16, frameMat, 0, 1.4, z));
  group.add(box(2.4, 2.45, 0.1, std('#3a4753', { roughness: 0.5 }), 0, 1.25, z - 0.02));
  group.add(box(2.7, 0.16, 0.2, amber, 0, 2.85, z - 0.05));
  const label = createLabelSprite('外へ', { bg: 'rgba(227,162,26,0.9)', color: '#1d2833', height: 0.45 });
  label.position.set(0, 3.35, z - 0.2);
  group.add(label);
  const exitPoint = { x: 0, z: bounds.z - 0.9, radius: 1.35 };
  interactables.push({ type: 'exit', x: 0, z: bounds.z - 1.0, radius: 1.5, label: '外へ出る' });
  return exitPoint;
}

function addElevator(group, interactables, x, z, color = PALETTE.amber) {
  const glass = new THREE.MeshStandardMaterial({
    color: '#bfe0ee',
    transparent: true,
    opacity: 0.32,
    roughness: 0.1,
    metalness: 0.5,
  });
  const metal = std(PALETTE.metal, { metalness: 0.6, roughness: 0.35 });
  const ring = emissiveStd(color, color, 0.8);
  group.add(cylinder(1.15, 1.15, 2.8, glass, x, 1.4, z, 20));
  group.add(cylinder(1.25, 1.25, 0.18, metal, x, 2.9, z, 20));
  group.add(cylinder(1.2, 1.2, 0.1, ring, x, 3.0, z, 20));
  group.add(cylinder(1.16, 1.16, 0.12, metal, x, 0.06, z, 20));
  const label = createLabelSprite('エレベーター', { bg: 'rgba(227,162,26,0.92)', color: '#1d2833', height: 0.45 });
  label.position.set(x, 3.55, z);
  group.add(label);
  interactables.push({ type: 'elevator', x, z, radius: 2.9, label: 'エレベーター（館内移動）' });
  return { x, z, r: 1.15 };
}

function addStairsVisual(group, xMin, xMax, zBase, zTop, height, color = PALETTE.stoneLight) {
  // zBase（低い側）から zTop（高い側）へ上がる階段の見た目
  const steps = 8;
  const mat = std(color, { roughness: 0.85 });
  const railMat = std(PALETTE.metal, { metalness: 0.5, roughness: 0.4 });
  const width = xMax - xMin;
  const cx = (xMin + xMax) / 2;
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps;
    const z = zBase + (zTop - zBase) * t;
    const h = height * t;
    const step = box(width, 0.14, Math.abs(zBase - zTop) / steps + 0.02, mat, cx, h, z);
    group.add(step);
  }
  const len = Math.abs(zBase - zTop);
  // 手すり
  for (const rx of [xMin + 0.05, xMax - 0.05]) {
    const midZ = (zBase + zTop) / 2;
    const handrail = box(0.07, 0.07, Math.hypot(len, height), railMat, rx, height / 2 + 0.95, midZ);
    handrail.rotation.x = Math.atan2(height, zBase - zTop) * Math.sign(zBase - zTop) * -1;
    group.add(handrail);
    group.add(box(0.07, 1.0, 0.07, railMat, rx, height * 0.25 + 0.5, zBase + (zTop - zBase) * 0.25));
    group.add(box(0.07, 1.0, 0.07, railMat, rx, height * 0.75 + 0.5, zBase + (zTop - zBase) * 0.75));
  }
}

function buildMall(layout) {
  const area = layout.areas.mall;
  const bounds = area.bounds;
  const group = new THREE.Group();
  const lights = [];
  const interactables = [];
  const colliders = [];

  const shell = buildRoomShell(bounds, {
    floor: '#e8e2d6',
    wall: '#d4dde4',
    trim: PALETTE.glassDeep,
    height: 5.4,
    ceiling: '#2c3742',
    lights,
  });
  group.add(shell);

  // 天窓（ガラス屋根の明るい帯）
  const skylight = plane(14, 5, new THREE.MeshStandardMaterial({
    color: '#cfe9f7',
    emissive: '#b9dcf0',
    emissiveIntensity: 0.6,
    transparent: true,
    opacity: 0.55,
    roughness: 0.2,
  }), 0, 5.35, -1.5);
  skylight.rotation.x = Math.PI / 2;
  group.add(skylight);

  // 店舗ごとに別デザインの内装
  for (const store of layout.stores) {
    const sx = store.position.x;
    const backZ = -bounds.z + 0.35;
    const design = store.design;

    if (design === 'boutique') {
      const pink = std('#f3d9dc', { roughness: 0.85 });
      const gold = std('#d9b26a', { metalness: 0.45, roughness: 0.35 });
      group.add(box(5.2, 4.2, 0.3, pink, sx, 2.1, backZ));
      group.add(box(0.4, 3.4, 2.2, pink, sx - 2.5, 1.7, backZ + 1.1));
      group.add(box(0.4, 3.4, 2.2, pink, sx + 2.5, 1.7, backZ + 1.1));
      group.add(box(5.2, 0.45, 0.5, gold, sx, 3.65, backZ + 1.9));
      group.add(box(4.6, 1.1, 0.85, std('#f8efe6'), sx, 0.55, backZ + 4.0));
      colliders.push({ minX: sx - 2.3, maxX: sx + 2.3, minZ: backZ + 3.55, maxZ: backZ + 4.45 });
      // マネキン
      for (const [mx, color] of [[sx - 1.3, '#c46a54'], [sx + 0.4, '#2a7f7a'], [sx + 1.6, '#2f3e66']]) {
        group.add(box(0.28, 1.15, 0.24, std(color), mx, 0.58, backZ + 2.6));
        group.add(cylinder(0.11, 0.11, 0.5, std(color), mx, 1.42, backZ + 2.6, 10));
        group.add(new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), std('#e6c2a2')).translateX(mx).translateY(1.82).translateZ(backZ + 2.6));
      }
      // 試着室カーテン
      group.add(box(0.14, 2.4, 2.0, std('#d9a7b0'), sx - 2.45, 1.2, backZ + 3.1));
    } else if (design === 'tech') {
      const dark = std('#232b36', { roughness: 0.55, metalness: 0.3 });
      const cyan = emissiveStd('#39d0e6', '#39d0e6', 0.9);
      group.add(box(5.2, 4.2, 0.3, dark, sx, 2.1, backZ));
      group.add(box(5.0, 0.12, 0.08, cyan, sx, 3.4, backZ + 0.22));
      group.add(box(5.0, 0.12, 0.08, cyan, sx, 2.7, backZ + 0.22));
      // 棚とガジェット
      for (let r = 0; r < 2; r++) {
        group.add(box(4.4, 0.14, 0.7, std('#39434f'), sx, 1.2 + r * 0.85, backZ + 1.2));
        for (let i = 0; i < 4; i++) {
          const c = ['#2a7f7a', '#c46a54', '#d4be86', '#5d6c7d'][(i + r) % 4];
          group.add(box(0.55, 0.4, 0.45, std(c, { metalness: 0.3 }), sx - 1.6 + i * 1.05, 1.47 + r * 0.85, backZ + 1.2));
        }
      }
      group.add(box(4.6, 1.05, 0.8, std('#2e3844', { metalness: 0.35 }), sx, 0.52, backZ + 4.0));
      group.add(box(1.4, 0.8, 0.08, cyan, sx + 1.6, 1.25, backZ + 4.0));
      colliders.push({ minX: sx - 2.3, maxX: sx + 2.3, minZ: backZ + 3.55, maxZ: backZ + 4.45 });
    } else if (design === 'design') {
      const wood = new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.85 });
      group.add(box(5.2, 4.2, 0.3, wood, sx, 2.1, backZ));
      // カラースウォッチの壁
      const swatches = ['#2f3e66', '#2a7f7a', '#c46a54', '#3a3d45', '#e3a21a', '#d8d2c4', '#6f8f5f', '#8fb3c7'];
      swatches.forEach((c, i) => {
        group.add(box(0.58, 0.58, 0.06, std(c), sx - 1.4 + (i % 4) * 0.75, 2.7 - Math.floor(i / 4) * 0.72, backZ + 0.22));
      });
      // 製図台と見本棚
      group.add(box(2.6, 0.12, 1.2, std('#e8ddcb'), sx - 0.8, 0.95, backZ + 3.4));
      group.add(box(0.12, 0.9, 1.0, std(PALETTE.wood), sx - 1.9, 0.47, backZ + 3.4));
      group.add(box(0.12, 0.9, 1.0, std(PALETTE.wood), sx + 0.3, 0.47, backZ + 3.4));
      group.add(box(1.6, 1.9, 0.6, std('#c7b299'), sx + 1.6, 0.95, backZ + 2.2));
      colliders.push({ minX: sx - 2.3, maxX: sx + 0.4, minZ: backZ + 2.75, maxZ: backZ + 4.05 });
      colliders.push({ minX: sx + 0.75, maxX: sx + 2.45, minZ: backZ + 1.85, maxZ: backZ + 2.55 });
    } else {
      // cafe: レンガ + アンバーの日よけ
      const brick = std('#8a5a4a', { roughness: 0.95 });
      group.add(box(5.2, 4.2, 0.3, brick, sx, 2.1, backZ));
      for (let i = 0; i < 6; i++) {
        group.add(box(0.86, 0.16, 1.4, std(i % 2 === 0 ? '#e3a21a' : '#f4ead6'), sx - 2.15 + i * 0.86, 3.305, backZ + 0.85));
      }
      group.add(box(4.8, 1.15, 0.85, std('#6f4a38'), sx, 0.57, backZ + 3.9));
      group.add(box(1.2, 0.55, 0.7, std('#c9cdd2', { metalness: 0.4 }), sx - 0.9, 1.44, backZ + 3.9));
      group.add(box(1.4, 0.08, 0.7, std('#e8ddcb'), sx + 1.2, 1.19, backZ + 3.9));
      // 丸テーブルと椅子
      for (const tx of [sx - 1.5, sx + 1.4]) {
        group.add(cylinder(0.55, 0.55, 0.08, std('#e8ddcb'), tx, 0.78, backZ + 5.4, 16));
        group.add(cylinder(0.08, 0.12, 0.78, std(PALETTE.metal), tx, 0.39, backZ + 5.4, 8));
        group.add(cylinder(0.28, 0.3, 0.45, std('#8a5a4a'), tx - 0.9, 0.225, backZ + 5.4, 12));
        group.add(cylinder(0.28, 0.3, 0.45, std('#8a5a4a'), tx + 0.9, 0.225, backZ + 5.4, 12));
        colliders.push({ x: tx, z: backZ + 5.4, r: 0.62 });
      }
      colliders.push({ minX: sx - 2.4, maxX: sx + 2.4, minZ: backZ + 3.45, maxZ: backZ + 4.35 });
    }

    // 店舗名の看板
    const sign = createLabelSprite(store.name, { bg: 'rgba(15, 26, 38, 0.85)', color: '#fdf6e3', height: 0.72 });
    sign.position.set(sx, 4.15, backZ + 2.3);
    group.add(sign);

    interactables.push({
      type: 'store',
      x: store.position.x,
      z: store.position.z,
      radius: 2.6,
      label: `${store.name}を見る`,
      store,
    });
  }

  // 館内の案内板（入口ちかく）
  const board = new THREE.Group();
  board.add(box(0.12, 1.4, 0.12, std(PALETTE.metal), 0, 0.7, 0));
  board.add(box(1.5, 0.9, 0.1, std(PALETTE.stoneLight), 0, 1.55, 0));
  board.position.set(-3.6, 0, 5.0);
  group.add(board);
  colliders.push({ x: -3.6, z: 5.0, r: 0.35 });

  // プランター
  for (const [px, pz] of [[-5.2, 2.2], [5.2, 2.2], [-2.6, -1.2], [2.6, -1.2]]) {
    group.add(cylinder(0.55, 0.45, 0.5, std(PALETTE.stoneLight), px, 0.25, pz, 12));
    group.add(new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 8), std(PALETTE.green)).translateX(px).translateY(0.78).translateZ(pz));
    colliders.push({ x: px, z: pz, r: 0.65 });
  }

  // エレベーターと階段
  const elevatorPoint = area.entryPoints[1];
  const stairsPoint = area.entryPoints[2];
  colliders.push(addElevator(group, interactables, elevatorPoint.x, elevatorPoint.z));

  // 東側の階段（z=8 から z=4 へ上がる）→ 昇った先のデッキ y=2.4
  addStairsVisual(group, 10.2, 13.6, 8.0, 4.0, 2.4, PALETTE.stoneLight);
  group.add(box(3.6, 0.22, 5.0, std(PALETTE.stoneLight), 11.9, 2.4, 1.5));
  group.add(box(3.6, 2.3, 0.18, std(PALETTE.glassDeep), 11.9, 1.15, -0.95));
  group.add(box(0.12, 1.0, 5.0, std(PALETTE.metal), 10.1, 2.9, 1.5));
  const stairsLabel = createLabelSprite('階段・2階デッキ', { bg: 'rgba(74,85,96,0.88)', color: '#ffffff', height: 0.45 });
  stairsLabel.position.set(stairsPoint.x, 1.5, stairsPoint.z + 0.8);
  group.add(stairsLabel);

  const point = { x: stairsPoint.x, z: stairsPoint.z };
  interactables.push({ type: 'stairs', x: point.x, z: point.z, radius: 2.2, label: '階段（2階デッキへ）' });

  const groundHeightAt = (x, z) => {
    // 東側の階段とデッキ（デッキは z=-1.5〜4.0）
    if (x >= 10.0 && z <= 8.0) {
      if (z <= 4.0 && z >= -1.5) return 2.4;
      if (z > 4.0) return ((8.0 - z) / 4.0) * 2.4;
    }
    return 0;
  };

  const exit = addExitDoor(group, bounds, interactables);
  return { group, colliders, interactables, groundHeightAt, exit, lights, windowMaterials: [], lampMaterials: [] };
}

function buildDevCenter(layout) {
  const area = layout.areas['dev-center'];
  const bounds = area.bounds;
  const group = new THREE.Group();
  const lights = [];
  const interactables = [];
  const colliders = [];

  group.add(buildRoomShell(bounds, {
    floor: '#3a4654',
    wall: '#4d5b68',
    trim: PALETTE.amber,
    height: 5.2,
    ceiling: '#20272f',
    lights,
  }));

  // 床の光るライン（アンバー）
  const lineMat = emissiveStd(PALETTE.amber, PALETTE.amber, 0.75);
  group.add(box(0.12, 0.04, 14, lineMat, -4.6, 0.03, 0));
  group.add(box(0.12, 0.04, 14, lineMat, 4.6, 0.03, 0));

  // 作業机とモニター（2列 × 3台）
  const deskMat = std('#2c343d', { roughness: 0.6 });
  const screenMat = emissiveStd('#3f6f8f', '#5fb6d9', 0.8);
  const screenMat2 = emissiveStd('#7a5a2a', '#e3a21a', 0.8);
  const deskPositions = [
    [-6.5, -1.2], [-2.2, -1.2], [2.1, -1.2],
    [-6.5, 2.6], [-2.2, 2.6], [2.1, 2.6],
  ];
  deskPositions.forEach(([dx, dz], i) => {
    const desk = new THREE.Group();
    desk.add(box(2.8, 0.12, 1.15, deskMat, 0, 0.82, 0));
    desk.add(box(0.12, 0.8, 1.05, std(PALETTE.metal), -1.25, 0.4, 0));
    desk.add(box(0.12, 0.8, 1.05, std(PALETTE.metal), 1.25, 0.4, 0));
    const monitor = box(1.15, 0.68, 0.07, i % 2 === 0 ? screenMat : screenMat2, 0, 1.32, -0.25);
    desk.add(monitor);
    desk.add(box(0.3, 0.18, 0.16, deskMat, 0, 0.96, -0.28));
    desk.add(box(0.55, 0.06, 0.2, std('#1c2228'), 0, 0.9, 0.12)); // キーボード
    const chair = new THREE.Group();
    chair.add(box(0.55, 0.1, 0.55, std('#3e4a56'), 0, 0.48, 0));
    chair.add(box(0.55, 0.62, 0.1, std('#3e4a56'), 0, 0.79, -0.22));
    chair.add(cylinder(0.06, 0.28, 0.45, std(PALETTE.metal), 0, 0.23, 0, 8));
    chair.position.set(0.2, 0, 0.95);
    desk.add(chair);
    desk.position.set(dx, 0, dz);
    group.add(desk);
    colliders.push({ minX: dx - 1.45, maxX: dx + 1.45, minZ: dz - 0.62, maxZ: dz + 0.62 });
  });

  // 会議室（北西: ガラス張り）
  const glassMat = new THREE.MeshStandardMaterial({ color: '#9fd0e0', transparent: true, opacity: 0.28, roughness: 0.1, metalness: 0.4 });
  group.add(box(6.8, 3.2, 0.12, glassMat, -8.6, 1.6, -5.2));
  group.add(box(0.12, 3.2, 4.2, glassMat, -5.2, 1.6, -7.3));
  group.add(box(0.2, 3.2, 0.2, std(PALETTE.metal), -12.0, 1.6, -5.2));
  const table = box(4.0, 0.14, 1.9, std('#6b4f3a'), -8.6, 0.82, -7.2);
  group.add(table);
  group.add(cylinder(0.35, 0.4, 0.78, std(PALETTE.metal), -8.6, 0.39, -7.2, 10));
  colliders.push({ minX: -10.7, maxX: -6.5, minZ: -8.3, maxZ: -6.1 });
  for (const cx of [-10.1, -8.6, -7.1]) {
    group.add(box(0.55, 0.58, 0.55, std('#37424d'), cx, 0.5, -5.9));
  }

  // 受付カウンター（北東）
  group.add(box(4.6, 1.1, 0.95, std('#5e6b77'), 7.2, 0.55, -7.0));
  group.add(box(4.8, 0.12, 1.1, std(PALETTE.amber), 7.2, 1.16, -7.0));
  colliders.push({ minX: 4.7, maxX: 9.7, minZ: -7.55, maxZ: -6.45 });
  const receptionLabel = createLabelSprite('受付', { bg: 'rgba(227,162,26,0.9)', color: '#1d2833', height: 0.5 });
  receptionLabel.position.set(7.2, 2.2, -7.0);
  group.add(receptionLabel);

  // ホワイトボード（西の壁）
  group.add(box(0.1, 1.7, 4.2, std('#e9edf0'), -12.85, 2.3, 2.0));
  const boardLabel = createLabelSprite('進行ボード', { bg: 'rgba(15,26,38,0.8)', color: '#fff', height: 0.42 });
  boardLabel.position.set(-12.4, 3.6, 2.0);
  group.add(boardLabel);

  // 2階ギャラリー（北側デッキ y=2.6）と東側の階段（z=8 → z=-7）
  group.add(box(26, 0.22, 3.4, std('#55626f'), 0, 2.6, -8.3));
  group.add(box(0.1, 1.0, 3.4, std(PALETTE.metal), 4.0, 3.1, -6.6));
  group.add(box(13, 0.1, 0.1, std(PALETTE.metal), -6.5, 3.1, -6.6));
  addStairsVisual(group, 9.8, 12.9, 8.0, -7.0, 2.6, '#6a7684');
  const galleryDesk = box(3.0, 0.12, 0.9, deskMat, -6, 2.75, -8.6);
  group.add(galleryDesk);
  const galleryMon = box(1.0, 0.6, 0.06, screenMat, -6, 3.15, -8.9);
  group.add(galleryMon);
  const galleryLabel = createLabelSprite('2階ギャラリー', { bg: 'rgba(74,85,96,0.9)', color: '#fff', height: 0.5 });
  galleryLabel.position.set(-8.5, 4.2, -7.0);
  group.add(galleryLabel);

  const elevatorPoint = area.entryPoints[1];
  const stairsPoint = area.entryPoints[2];
  colliders.push(addElevator(group, interactables, elevatorPoint.x, elevatorPoint.z, PALETTE.amber));
  interactables.push({ type: 'stairs', x: stairsPoint.x, z: stairsPoint.z, radius: 2.2, label: '階段（2階ギャラリーへ）' });
  interactables.push({ type: 'gallery', x: 0, z: -7, radius: 2.8, label: '2階ギャラリー' });

  const groundHeightAt = (x, z) => {
    if (z <= -6.6) return 2.6;
    if (x >= 9.8 && z <= 8.0) return ((8.0 - z) / 15.0) * 2.6;
    return 0;
  };

  const exit = addExitDoor(group, bounds, interactables);
  return { group, colliders, interactables, groundHeightAt, exit, lights, windowMaterials: [], lampMaterials: [] };
}

function buildLearningCenter(layout) {
  const area = layout.areas['learning-center'];
  const bounds = area.bounds;
  const group = new THREE.Group();
  const lights = [];
  const interactables = [];
  const colliders = [];

  const wood = new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.88 });
  wood.map.repeat.set(bounds.x, bounds.z);
  group.add(buildRoomShell(bounds, {
    floor: wood,
    wall: '#e6e0cf',
    trim: PALETTE.greenDark,
    height: 4.8,
    ceiling: '#2d3229',
    lights,
  }));

  // 緑のアクセント壁
  const greenMat = std(PALETTE.green, { roughness: 0.95 });
  group.add(box(bounds.x * 2 - 0.6, 1.2, 0.12, greenMat, 0, 3.6, -bounds.z + 0.2));

  // 本棚（4列）
  const booksTex = bookTexture();
  const bookMat = new THREE.MeshStandardMaterial({ map: booksTex, roughness: 0.9 });
  for (const [bx, bz] of [[-8.6, -3.0], [-8.6, 0.6], [7.4, -3.4], [7.4, 0.2]]) {
    const shelf = box(2.6, 2.4, 0.55, bookMat, bx, 1.2, bz);
    group.add(shelf);
    group.add(box(2.75, 0.14, 0.65, std(PALETTE.wood), bx, 2.45, bz));
    colliders.push({ minX: bx - 1.4, maxX: bx + 1.4, minZ: bz - 0.33, maxZ: bz + 0.33 });
  }

  // 講義席（北側・横3列）
  for (let r = 0; r < 3; r++) {
    const z = -7.6 + r * 1.1;
    for (let i = 0; i < 4; i++) {
      const x = -3.9 + i * 2.6;
      group.add(box(1.8, 0.1, 0.6, std(PALETTE.wood), x, 0.48, z));
      group.add(box(1.8, 0.55, 0.1, std('#6b8f72'), x, 0.78, z - 0.3));
      group.add(box(0.1, 0.45, 0.5, std(PALETTE.metal), x - 0.8, 0.23, z));
      group.add(box(0.1, 0.45, 0.5, std(PALETTE.metal), x + 0.8, 0.23, z));
    }
  }
  colliders.push({ minX: -5.0, maxX: 5.2, minZ: -8.0, maxZ: -5.2 });

  // 演台と黒板
  group.add(box(3.0, 0.14, 0.9, std(PALETTE.wood), 0, 0.9, -8.6));
  group.add(box(0.3, 0.85, 0.5, std(PALETTE.wood), 0, 0.43, -8.6));
  group.add(box(6.5, 1.9, 0.1, std('#2f4638'), 0, 2.9, -bounds.z + 0.12));

  // 読書テーブルとランプ
  for (const [tx, tz] of [[-4.6, 3.2], [0.2, 3.2], [-2.2, 6.2]]) {
    group.add(box(3.2, 0.12, 1.3, std(PALETTE.wood), tx, 0.78, tz));
    group.add(box(0.14, 0.75, 1.1, std(PALETTE.metal), tx - 1.4, 0.38, tz));
    group.add(box(0.14, 0.75, 1.1, std(PALETTE.metal), tx + 1.4, 0.38, tz));
    const lampMat = emissiveStd('#fff3d6', '#ffe0a3', 0.9);
    for (const lx of [-0.9, 0.9]) {
      group.add(cylinder(0.05, 0.07, 0.35, std(PALETTE.metal), tx + lx, 1.0, tz, 8));
      const shade = cylinder(0.18, 0.12, 0.2, lampMat, tx + lx, 1.25, tz, 12);
      group.add(shade);
    }
    colliders.push({ minX: tx - 1.6, maxX: tx + 1.6, minZ: tz - 0.65, maxZ: tz + 0.65 });
  }

  // 東側の階段 → 2階の読書スペース（y=2.0）
  addStairsVisual(group, 9.0, 11.8, 8.0, 4.2, 2.0, PALETTE.wood);
  group.add(box(2.8, 0.2, 4.2, std(PALETTE.wood), 10.4, 2.0, 2.1));
  group.add(box(2.8, 0.1, 0.1, std(PALETTE.metal), 10.4, 2.9, 0.05));
  group.add(box(0.12, 0.9, 0.12, std(PALETTE.metal), 9.1, 2.5, 0.1));
  const nookLabel = createLabelSprite('2階読書スペース', { bg: 'rgba(79,107,69,0.9)', color: '#fff', height: 0.45 });
  nookLabel.position.set(10.4, 3.3, 2.0);
  group.add(nookLabel);
  group.add(box(1.6, 0.12, 0.7, std(PALETTE.wood), 10.4, 2.6, 2.2));
  group.add(box(0.5, 0.1, 0.36, std('#3e6070'), 10.4, 2.72, 2.2));

  const elevatorPoint = area.entryPoints[1];
  const stairsPoint = area.entryPoints[2];
  colliders.push(addElevator(group, interactables, elevatorPoint.x, elevatorPoint.z, PALETTE.green));
  interactables.push({ type: 'stairs', x: stairsPoint.x, z: stairsPoint.z, radius: 2.2, label: '階段（2階読書スペースへ）' });

  const groundHeightAt = (x, z) => {
    if (x >= 9.0 && z <= 4.2) return 2.0;
    if (x >= 9.0 && z <= 8.0) return ((8.0 - z) / 3.8) * 2.0;
    return 0;
  };

  const exit = addExitDoor(group, bounds, interactables);
  return { group, colliders, interactables, groundHeightAt, exit, lights, windowMaterials: [], lampMaterials: [] };
}

function buildOpsHq(layout) {
  const area = layout.areas['ops-hq'];
  const bounds = area.bounds;
  const group = new THREE.Group();
  const lights = [];
  const interactables = [];
  const colliders = [];

  group.add(buildRoomShell(bounds, {
    floor: '#cfc5b4',
    wall: '#5b5650',
    trim: '#9c6a55',
    height: 4.6,
    ceiling: '#262524',
    lights,
  }));

  // 赤い絨毯の通路
  group.add(box(2.2, 0.025, bounds.z * 2 - 1.2, std('#8f4b3f', { roughness: 0.95 }), 0, 0.013, 0));

  // 受付カウンター
  group.add(box(5.0, 1.15, 1.0, std('#7a6a5c'), 0, 0.57, -4.8));
  group.add(box(5.3, 0.14, 1.16, std(PALETTE.amber), 0, 1.22, -4.8));
  colliders.push({ minX: -2.65, maxX: 2.65, minZ: -5.35, maxZ: -4.25 });
  const reception = createLabelSprite('運営受付', { bg: 'rgba(227,162,26,0.92)', color: '#1d2833', height: 0.55 });
  reception.position.set(0, 2.4, -4.8);
  group.add(reception);
  // 受付の奥の壁（赤茶）
  group.add(box(8.0, 2.2, 0.14, std('#9c6a55'), 0, 2.2, -bounds.z + 0.2));

  // 掲示板（左右の壁）
  for (const [x, z, rot] of [[-bounds.x + 0.2, -1.0, Math.PI / 2], [bounds.x - 0.2, -1.0, -Math.PI / 2]]) {
    const board = box(0.1, 1.6, 3.4, std('#e9e2d4'), x, 2.0, z);
    board.rotation.y = rot;
    group.add(board);
  }
  const noticeMat = std('#f7f0de');
  for (let i = 0; i < 4; i++) {
    group.add(box(0.05, 0.42, 0.5, noticeMat, -bounds.x + 0.28, 2.3 - (i % 2) * 0.52, -2.1 + Math.floor(i / 2) * 0.9));
    group.add(box(0.05, 0.42, 0.5, noticeMat, bounds.x - 0.28, 2.3 - (i % 2) * 0.52, -2.1 + Math.floor(i / 2) * 0.9));
  }

  // 執務デスク（左右）
  const deskMat = std('#4a4038');
  for (const [dx, dz] of [[-7.2, 1.8], [6.0, 4.0]]) {
    group.add(box(2.6, 0.12, 1.1, deskMat, dx, 0.8, dz));
    group.add(box(0.12, 0.78, 1.0, std(PALETTE.metal), dx - 1.15, 0.4, dz));
    group.add(box(0.12, 0.78, 1.0, std(PALETTE.metal), dx + 1.15, 0.4, dz));
    group.add(box(1.0, 0.62, 0.06, emissiveStd('#3f6f8f', '#5fb6d9', 0.7), dx, 1.25, dz - 0.25));
    group.add(box(0.55, 0.1, 0.55, std('#3e3833'), dx, 0.5, dz + 0.95));
    colliders.push({ minX: dx - 1.35, maxX: dx + 1.35, minZ: dz - 0.6, maxZ: dz + 0.6 });
  }

  // 階段（北東の小部屋デッキ y=1.6）とエレベーター
  addStairsVisual(group, 7.6, 10.4, 5.6, 2.0, 1.6, '#b8ab98');
  group.add(box(2.8, 0.2, 2.2, std('#b8ab98'), 9.0, 1.6, 0.9));
  group.add(box(0.12, 0.9, 0.12, std(PALETTE.metal), 7.65, 2.05, 0.0));
  group.add(box(2.8, 0.1, 0.1, std(PALETTE.metal), 9.0, 2.45, 2.0));
  const deckLabel = createLabelSprite('2階の小部屋', { bg: 'rgba(156,106,85,0.9)', color: '#fff', height: 0.45 });
  deckLabel.position.set(9.0, 2.9, 0.9);
  group.add(deckLabel);
  group.add(box(1.3, 0.5, 0.6, std('#6b5a4d'), 9.0, 1.95, 0.9));

  const elevatorPoint = area.entryPoints[1];
  const stairsPoint = area.entryPoints[2];
  colliders.push(addElevator(group, interactables, elevatorPoint.x, elevatorPoint.z, '#c96b55'));
  interactables.push({ type: 'stairs', x: stairsPoint.x, z: stairsPoint.z, radius: 2.2, label: '階段（2階の小部屋へ）' });

  const groundHeightAt = (x, z) => {
    if (x >= 7.6 && z <= 2.0 && z >= -0.2) return 1.6;
    if (x >= 7.6 && z > 2.0 && z <= 5.6) return ((5.6 - z) / 3.6) * 1.6;
    return 0;
  };

  const exit = addExitDoor(group, bounds, interactables);
  return { group, colliders, interactables, groundHeightAt, exit, lights, windowMaterials: [], lampMaterials: [] };
}

export function buildInterior(areaId, layout) {
  switch (areaId) {
    case 'mall':
      return buildMall(layout);
    case 'dev-center':
      return buildDevCenter(layout);
    case 'learning-center':
      return buildLearningCenter(layout);
    case 'ops-hq':
      return buildOpsHq(layout);
    default:
      throw new Error(`内装のないエリアです: ${areaId}`);
  }
}
