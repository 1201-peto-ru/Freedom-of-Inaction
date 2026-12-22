import * as THREE from 'three';

/**
 * アバター（髪型・服装・色・小物）を手続き的に組む。
 * 参考: アカウント設定とショッピングモールで選んだパーツ。
 */

export const COLOR_HEX = {
  color_navy: '#2f3e66',
  color_teal: '#2a7f7a',
  color_coral: '#c46a54',
  color_charcoal: '#3a3d45',
};

const SKIN = '#e6c2a2';
const HAIR = '#2c2522';
const PANTS = '#3b4048';
const SHOE = '#23262b';

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05, ...opts });
}

function mesh(geometry, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  return m;
}

/** 名前ラベル（スプライト）。NPC は名前の末尾に「・NPC」が付く。 */
export function createLabelSprite(text, opts = {}) {
  const fontPx = 44;
  const padding = 24;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  ctx.font = `600 ${fontPx}px system-ui, "Noto Sans JP", sans-serif`;
  const textWidth = Math.ceil(ctx.measureText(text).width);
  canvas.width = Math.min(1024, textWidth + padding * 2);
  canvas.height = 96;
  const c2 = canvas.getContext('2d');
  c2.font = `600 ${fontPx}px system-ui, "Noto Sans JP", sans-serif`;
  c2.fillStyle = opts.bg ?? 'rgba(15, 22, 32, 0.72)';
  const r = 20;
  c2.beginPath();
  c2.moveTo(r, 4);
  c2.arcTo(canvas.width - 4, 4, canvas.width - 4, canvas.height - 4, r);
  c2.arcTo(canvas.width - 4, canvas.height - 4, 4, canvas.height - 4, r);
  c2.arcTo(4, canvas.height - 4, 4, 4, r);
  c2.arcTo(4, 4, canvas.width - 4, 4, r);
  c2.closePath();
  c2.fill();
  c2.fillStyle = opts.color ?? '#ffffff';
  c2.textBaseline = 'middle';
  c2.textAlign = 'center';
  c2.fillText(text, canvas.width / 2, canvas.height / 2 + 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false });
  const sprite = new THREE.Sprite(material);
  const worldHeight = opts.height ?? 0.42;
  const aspect = canvas.width / canvas.height;
  sprite.scale.set(worldHeight * aspect, worldHeight, 1);
  sprite.renderOrder = 20;
  return sprite;
}

/**
 * @param {{hair?:string,outfit?:string,color?:string,accessory?:string}} avatar
 * @param {{name?:string, isNpc?:boolean}} opts
 */
export function buildAvatar(avatar = {}, opts = {}) {
  const config = {
    hair: avatar.hair || 'hair_short',
    outfit: avatar.outfit || 'outfit_casual',
    color: avatar.color || 'color_navy',
    accessory: avatar.accessory || 'acc_none',
  };
  const accent = COLOR_HEX[config.color] || COLOR_HEX.color_navy;
  const root = new THREE.Group();

  // 近景用の詳しいモデル
  const detail = new THREE.Group();
  const skinMat = mat(SKIN);
  const hairMat = mat(HAIR, { roughness: 0.9 });
  const outfitMat = mat(accent);
  const pantsMat = mat(config.outfit === 'outfit_dress' ? accent : PANTS);
  const shoeMat = mat(SHOE);

  // 脚と靴
  const legGeo = new THREE.CylinderGeometry(0.115, 0.1, 0.62, 10);
  const legL = mesh(legGeo, pantsMat, -0.14, 0.36, 0);
  const legR = mesh(legGeo, pantsMat, 0.14, 0.36, 0);
  const shoeGeo = new THREE.BoxGeometry(0.17, 0.09, 0.28);
  const shoeL = mesh(shoeGeo, shoeMat, -0.14, 0.055, 0.03);
  const shoeR = mesh(shoeGeo, shoeMat, 0.14, 0.055, 0.03);
  detail.add(legL, legR, shoeL, shoeR);

  // 胴体（服装ごとに形を変える）
  if (config.outfit === 'outfit_dress') {
    const skirt = mesh(new THREE.ConeGeometry(0.42, 0.95, 14, 1, true), outfitMat, 0, 0.82, 0);
    const torso = mesh(new THREE.CapsuleGeometry(0.23, 0.34, 4, 12), outfitMat, 0, 1.28, 0);
    const belt = mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.07, 14), mat('#e3a21a'), 0, 1.05, 0);
    detail.add(skirt, torso, belt);
  } else if (config.outfit === 'outfit_suit') {
    const torso = mesh(new THREE.BoxGeometry(0.5, 0.62, 0.28), mat(accent, { roughness: 0.55 }), 0, 1.14, 0);
    const shirt = mesh(new THREE.BoxGeometry(0.14, 0.42, 0.3), mat('#e9eef3'), 0, 1.18, 0.01);
    const tie = mesh(new THREE.BoxGeometry(0.05, 0.24, 0.31), mat('#e3a21a'), 0, 1.15, 0.02);
    detail.add(torso, shirt, tie);
  } else {
    const torso = mesh(new THREE.CapsuleGeometry(0.26, 0.36, 4, 12), outfitMat, 0, 1.14, 0);
    detail.add(torso);
    if (config.outfit === 'outfit_hoodie') {
      const hood = mesh(new THREE.SphereGeometry(0.2, 12, 10), outfitMat, 0, 1.46, -0.16);
      const pocket = mesh(new THREE.BoxGeometry(0.3, 0.14, 0.05), mat(accent, { roughness: 0.9 }), 0, 1.0, 0.27);
      detail.add(hood, pocket);
    }
  }

  // 腕
  const armGeo = new THREE.CylinderGeometry(0.075, 0.065, 0.58, 8);
  const armL = mesh(armGeo, config.outfit === 'outfit_dress' ? skinMat : outfitMat, -0.33, 1.12, 0);
  const armR = mesh(armGeo, config.outfit === 'outfit_dress' ? skinMat : outfitMat, 0.33, 1.12, 0);
  armL.rotation.z = 0.12;
  armR.rotation.z = -0.12;
  const handGeo = new THREE.SphereGeometry(0.075, 8, 8);
  const handL = mesh(handGeo, skinMat, -0.37, 0.82, 0);
  const handR = mesh(handGeo, skinMat, 0.37, 0.82, 0);
  detail.add(armL, armR, handL, handR);

  // 頭と顔
  const head = mesh(new THREE.SphereGeometry(0.245, 18, 14), skinMat, 0, 1.66, 0);
  const eyeGeo = new THREE.SphereGeometry(0.028, 8, 8);
  const eyeMat = mat('#1c1f24');
  const eyeL = mesh(eyeGeo, eyeMat, -0.085, 1.69, 0.22);
  const eyeR = mesh(eyeGeo, eyeMat, 0.085, 1.69, 0.22);
  detail.add(head, eyeL, eyeR);

  // 髪型
  const capGeo = new THREE.SphereGeometry(0.262, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.58);
  const cap = mesh(capGeo, hairMat, 0, 1.69, -0.01);
  detail.add(cap);
  if (config.hair === 'hair_long') {
    const back = mesh(new THREE.CapsuleGeometry(0.18, 0.5, 4, 10), hairMat, 0, 1.38, -0.16);
    const sideL = mesh(new THREE.CapsuleGeometry(0.075, 0.36, 4, 8), hairMat, -0.21, 1.5, 0);
    const sideR = mesh(new THREE.CapsuleGeometry(0.075, 0.36, 4, 8), hairMat, 0.21, 1.5, 0);
    detail.add(back, sideL, sideR);
  } else if (config.hair === 'hair_bob') {
    const bob = mesh(new THREE.CylinderGeometry(0.275, 0.3, 0.24, 16, 1, true), hairMat, 0, 1.56, -0.02);
    detail.add(bob);
  } else if (config.hair === 'hair_bun') {
    const bun = mesh(new THREE.SphereGeometry(0.13, 12, 10), hairMat, 0, 1.96, -0.06);
    detail.add(bun);
  }

  // 小物
  if (config.accessory === 'acc_glasses') {
    const frameMat = mat('#20242a');
    const rimGeo = new THREE.TorusGeometry(0.07, 0.014, 6, 14);
    const rimL = mesh(rimGeo, frameMat, -0.09, 1.69, 0.245);
    const rimR = mesh(rimGeo, frameMat, 0.09, 1.69, 0.245);
    const bridge = mesh(new THREE.BoxGeometry(0.06, 0.018, 0.018), frameMat, 0, 1.69, 0.25);
    detail.add(rimL, rimR, bridge);
  } else if (config.accessory === 'acc_cap') {
    const capTop = mesh(new THREE.CylinderGeometry(0.265, 0.275, 0.12, 16), mat(accent), 0, 1.86, 0);
    const brim = mesh(new THREE.BoxGeometry(0.36, 0.03, 0.22), mat(accent), 0, 1.8, 0.24);
    detail.add(capTop, brim);
  } else if (config.accessory === 'acc_bag') {
    const bag = mesh(new THREE.BoxGeometry(0.16, 0.26, 0.34), mat('#6b4f3a'), 0.4, 0.92, 0);
    const strap = mesh(new THREE.BoxGeometry(0.045, 0.64, 0.05), mat('#4a3627'), 0.33, 1.28, 0);
    detail.add(bag, strap);
  }

  root.add(detail);

  // 遠景用の簡易モデル（近くの詳細と同じ色だけ持つ）
  const simple = new THREE.Group();
  const sBody = mesh(new THREE.CapsuleGeometry(0.26, 0.72, 3, 8), outfitMat, 0, 1.05, 0);
  const sHead = mesh(new THREE.SphereGeometry(0.23, 10, 8), skinMat, 0, 1.66, 0);
  const sHair = mesh(new THREE.SphereGeometry(0.245, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), hairMat, 0, 1.69, 0);
  simple.add(sBody, sHead, sHair);
  simple.visible = false;
  root.add(simple);

  // 名前ラベル
  let label = null;
  if (opts.name) {
    label = createLabelSprite(opts.name, {
      bg: opts.isNpc ? 'rgba(40, 60, 80, 0.78)' : 'rgba(12, 20, 30, 0.72)',
      color: opts.isNpc ? '#d8f0ff' : '#ffffff',
    });
    label.position.set(0, opts.isNpc ? 2.0 : 2.3, 0);
    root.add(label);
  }

  // 足元の影（簡易的な丸）
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.42, 16),
    new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.18, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.02;
  root.add(shadow);

  /** 0=近景の詳細, 1=簡易 + ラベル, 2=簡易のみ（ラベルも間引く） */
  const setLod = (level) => {
    detail.visible = level === 0;
    simple.visible = level > 0;
    if (label) label.visible = level < 2;
  };

  /** アバター設定を変えたとき（将来の着せ替え反映用） */
  const userData = { config, detail, simple, label, shadow };
  root.userData = userData;
  return { group: root, setLod, detail, simple, label };
}
