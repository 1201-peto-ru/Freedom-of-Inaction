import * as THREE from 'three';
import { buildCity, buildInterior } from './world-build.js';
import { buildAvatar } from './avatar-model.js';
import { InputController } from './input.js';
import { CitySocket } from './net.js';
import { SKY_PRESETS, transitionPalette } from './env.js';
import { createPlayerState, stepPlayer, distance2D, lerpAngle, approach, normalizeAngle } from './physics.js';

const $ = (id) => document.getElementById(id);
const canvas = $('scene-canvas');

const game = {
  user: null,
  layout: null,
  environment: null,
  targetPhase: 'day',
  palette: { ...SKY_PRESETS.day },
  currentArea: 'city',
  areaName: '都市（外観）',
  sceneData: null,
  areaCache: new Map(),
  selfId: null,
  selfAvatar: null,
  selfAvatarKey: '',
  players: new Map(),
  npcs: new Map(),
  player: null,
  shard: 0,
  capacity: 0,
  modalOpen: false,
  pendingArea: null,
  pendingTimer: null,
  areaCooldown: 0,
  ready: false,
  nearest: null,
  lastPromptKey: null,
  lastSent: { x: 0, y: 0, z: 0, yaw: 0, state: 'idle', t: 0 },
};

let renderer;
let scene;
let camera;
let hemiLight;
let sunLight;
let skyDome;
let dynamicRoot;
let input;
let socket;
let lastFrame = 0;
let toastTimer = null;
let fpsErrorShown = false;

const NPC_AVATARS = {
  'npc-guide': { hair: 'hair_short', outfit: 'outfit_suit', color: 'color_navy', accessory: 'acc_glasses' },
  'npc-clean': { hair: 'hair_bob', outfit: 'outfit_casual', color: 'color_teal', accessory: 'acc_none' },
  'npc-delivery': { hair: 'hair_bun', outfit: 'outfit_hoodie', color: 'color_coral', accessory: 'acc_bag' },
  'npc-shop': { hair: 'hair_long', outfit: 'outfit_dress', color: 'color_charcoal', accessory: 'acc_none' },
};

const timeFormatter = new Intl.DateTimeFormat('ja-JP', {
  hour: '2-digit',
  minute: '2-digit',
  timeZoneName: 'short',
});

function showToast(text, ms = 2600) {
  const el = $('hud-toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

function showFatal(message) {
  $('loading').hidden = false;
  $('loading-text').textContent = '';
  $('loading-text').hidden = true;
  const err = $('error-text');
  err.textContent = message;
  err.hidden = false;
  $('back-link').hidden = false;
  $('hud').hidden = true;
}

// ---------------------------------------------------------------
// Three.js の初期化
// ---------------------------------------------------------------

function initThree() {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  scene = new THREE.Scene();
  scene.background = new THREE.Color('#d3e2ee');
  scene.fog = new THREE.Fog('#d3e2ee', 35, 185);

  camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 500);
  camera.position.set(0, 6, 42);

  hemiLight = new THREE.HemisphereLight('#b8cde0', '#7b8574', 0.85);
  scene.add(hemiLight);
  sunLight = new THREE.DirectionalLight('#fff6e0', 1.65);
  sunLight.position.set(45, 70, 35);
  scene.add(sunLight);

  // グラデーションの空（昼と夕方で色をなめらかに切り替える）
  const skyGeo = new THREE.SphereGeometry(380, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      topColor: { value: new THREE.Color('#5b9bd5') },
      bottomColor: { value: new THREE.Color('#d9e8f4') },
      offset: { value: 30 },
      exponent: { value: 0.72 },
    },
    vertexShader: `
      varying vec3 vWorldPosition;
      void main() {
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldPosition = worldPosition.xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 bottomColor;
      uniform float offset;
      uniform float exponent;
      varying vec3 vWorldPosition;
      void main() {
        float h = normalize(vWorldPosition + vec3(0.0, offset, 0.0)).y;
        gl_FragColor = vec4(mix(bottomColor, topColor, max(pow(max(h, 0.0), exponent), 0.0)), 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  skyDome = new THREE.Mesh(skyGeo, skyMat);
  scene.add(skyDome);

  dynamicRoot = new THREE.Group();
  scene.add(dynamicRoot);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
}

function getAreaData(areaId) {
  let data = game.areaCache.get(areaId);
  if (!data) {
    data = areaId === 'city' ? buildCity(game.layout) : buildInterior(areaId, game.layout);
    game.areaCache.set(areaId, data);
  }
  return data;
}

function activateArea(areaId) {
  const data = getAreaData(areaId);
  if (game.sceneData) scene.remove(game.sceneData.group);
  scene.add(data.group);
  game.sceneData = data;
  game.currentArea = areaId;
  game.areaName = game.layout.areas[areaId].name;
  game.lastPromptKey = null;
  $('hud-area').textContent = game.areaName;
  $('hud-area').textContent = game.areaName;
}

function applyPalette() {
  const p = game.palette;
  const isCity = game.currentArea === 'city';
  if (skyDome) {
    skyDome.visible = isCity;
    skyDome.material.uniforms.topColor.value.set(p.skyTop);
    skyDome.material.uniforms.bottomColor.value.set(p.skyHorizon);
  }
  if (scene.background && scene.background.isColor) scene.background.set(isCity ? p.skyHorizon : '#161e27');
  if (scene.fog) {
    scene.fog.color.set(isCity ? p.fog : '#1a232c');
    scene.fog.near = isCity ? 40 : 16;
    scene.fog.far = isCity ? 185 : 75;
  }
  if (hemiLight) {
    hemiLight.color.set(p.ambient);
    hemiLight.intensity = p.ambientIntensity * (isCity ? 1 : 0.62);
  }
  if (sunLight) {
    sunLight.color.set(p.sunColor);
    sunLight.intensity = p.sunIntensity * (isCity ? 1 : 0.3);
  }
  const data = game.sceneData;
  if (data) {
    for (const m of data.windowMaterials ?? []) {
      if (m.userData.glowMaterial) m.emissiveIntensity = p.windowGlow;
    }
    for (const m of data.lampMaterials ?? []) {
      m.emissiveIntensity = 0.2 + p.lampGlow * 1.9;
    }
  }
}

// ---------------------------------------------------------------
// アバター・NPC の表示
// ---------------------------------------------------------------

function disposeGroup(group) {
  group.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
    for (const m of mats) {
      if (m.map) m.map.dispose();
      if (m.emissiveMap) m.emissiveMap.dispose();
      m.dispose();
    }
  });
}

function clearDynamic() {
  while (dynamicRoot.children.length) {
    const child = dynamicRoot.children.pop();
    disposeGroup(child);
  }
  game.players.clear();
  game.npcs.clear();
}

function createEntity(id, payload, isNpc) {
  const avatarConfig = isNpc ? NPC_AVATARS[id] ?? { hair: 'hair_short', outfit: 'outfit_suit', color: 'color_navy', accessory: 'acc_none' } : payload.avatar ?? {};
  const built = buildAvatar(avatarConfig, { name: payload.displayName ?? payload.name ?? '', isNpc });
  const target = { x: payload.x ?? 0, y: payload.y ?? 0, z: payload.z ?? 0, yaw: payload.yaw ?? 0 };
  const entity = {
    id,
    group: built.group,
    setLod: built.setLod,
    label: built.label,
    x: target.x,
    y: target.y,
    z: target.z,
    yaw: target.yaw,
    target,
    state: payload.state ?? 'idle',
    displayName: payload.displayName ?? payload.name ?? '',
    handle: payload.handle ?? '',
    avatar: avatarConfig,
    isNpc,
  };
  built.group.position.set(entity.x, entity.y, entity.z);
  built.group.rotation.y = entity.yaw;
  dynamicRoot.add(built.group);
  return entity;
}

function setEntityTarget(entity, payload) {
  entity.target.x = payload.x ?? entity.target.x;
  entity.target.y = payload.y ?? entity.target.y;
  entity.target.z = payload.z ?? entity.target.z;
  entity.target.yaw = payload.yaw ?? entity.target.yaw;
  if (payload.state) entity.state = payload.state;
}

function addOrUpdatePlayer(payload) {
  const id = payload.id;
  const existing = game.players.get(id);
  if (existing) {
    setEntityTarget(existing, payload);
    return existing;
  }
  const entity = createEntity(id, payload, false);
  game.players.set(id, entity);
  return entity;
}

function addOrUpdateNpc(payload) {
  const id = payload.id;
  const existing = game.npcs.get(id);
  if (existing) {
    setEntityTarget(existing, payload);
    return existing;
  }
  const entity = createEntity(id, payload, true);
  game.npcs.set(id, entity);
  return entity;
}

function removeEntity(map, id) {
  const entity = map.get(id);
  if (!entity) return;
  dynamicRoot.remove(entity.group);
  disposeGroup(entity.group);
  map.delete(id);
}

function ensureSelfAvatar(avatar, displayName) {
  const key = `${JSON.stringify(avatar)}|${displayName}`;
  if (game.selfAvatar && game.selfAvatarKey === key) return;
  if (game.selfAvatar) {
    scene.remove(game.selfAvatar.group);
    disposeGroup(game.selfAvatar.group);
  }
  const built = buildAvatar(avatar ?? {}, { name: displayName });
  if (built.label) built.label.visible = false;
  game.selfAvatar = built;
  game.selfAvatarKey = key;
  scene.add(built.group);
}

// ---------------------------------------------------------------
// 通信
// ---------------------------------------------------------------

function initSocket() {
  socket = new CitySocket({
    onOpen: () => {
      $('hud-connection').textContent = '接続中…';
      socket.enter(game.currentArea);
    },
    onWelcome: (msg) => handleWelcome(msg),
    onTick: (msg) => handleTick(msg),
    onEnvironment: (msg) => setEnvironment(msg.environment),
    onCorrect: (msg) => {
      game.player.x = msg.x;
      game.player.z = msg.z;
      game.player.y = msg.y ?? 0;
      game.lastSent = { x: msg.x, y: game.player.y, z: msg.z, yaw: game.player.yaw, state: game.player.state, t: 0 };
    },
    onError: (msg) => {
      if (msg.code === 'rate_limited') return;
      if (game.pendingArea) {
        game.pendingArea = null;
        clearTimeout(game.pendingTimer);
        $('fade').classList.remove('active');
      }
      showToast(msg.message || 'エラーが起きました');
    },
    onClose: (code) => {
      if (code === 4401) {
        showFatal('ログインの有効期限が切れました。ログインし直してください。');
        return;
      }
      $('hud-connection').textContent = '再接続中…';
    },
  });
  socket.connect();
}

function handleWelcome(msg) {
  const previousArea = game.currentArea;
  const areaChanged = !game.sceneData || previousArea !== msg.area;
  if (areaChanged) activateArea(msg.area);
  if (game.pendingArea) {
    clearTimeout(game.pendingTimer);
    game.pendingArea = null;
  }
  game.selfId = msg.self.id;
  game.shard = msg.shard;
  game.capacity = msg.capacity;
  game.areaName = msg.areaName;
  game.ready = true;
  setEnvironment(msg.environment);

  clearDynamic();
  for (const p of msg.players) addOrUpdatePlayer(p);
  for (const n of msg.npcs) addOrUpdateNpc(n);

  ensureSelfAvatar(msg.self.avatar, msg.self.displayName);
  const p = game.player;
  p.x = msg.self.x;
  p.y = msg.self.y ?? 0;
  p.z = msg.self.z;
  p.yaw = msg.self.yaw ?? p.yaw;
  p.vy = 0;
  p.grounded = true;
  p.state = 'idle';
  game.lastSent = { x: p.x, y: p.y, z: p.z, yaw: p.yaw, state: 'idle', t: 0 };
  game.areaCooldown = 0.9;

  $('hud-area').textContent = msg.areaName;
  $('hud-connection').textContent = '接続済み';
  $('hud-shard').textContent = `部屋 ${msg.shard + 1}`;
  $('loading').hidden = true;
  $('hud').hidden = false;
  updateOnlineHud();

  if (areaChanged) {
    // 場所が変わったらカメラを新しい位置へ寄せる
    updateCamera(0);
  }
  setTimeout(() => $('fade').classList.remove('active'), 60);
}

let onlineHudCache = '';
function updateOnlineHud() {
  const text = `同じ場所に ${game.players.size + 1} 人 ／ 部屋 ${game.shard + 1}（定員 ${game.capacity}）`;
  if (text !== onlineHudCache) {
    onlineHudCache = text;
    $('hud-online').textContent = text;
  }
}

function handleTick(msg) {
  for (const update of msg.updates ?? []) {
    if (update.remove) {
      removeEntity(game.players, update.id);
      removeEntity(game.npcs, update.id);
      continue;
    }
    if (update.npc) {
      addOrUpdateNpc(update);
    } else if (update.displayName !== undefined) {
      addOrUpdatePlayer(update);
    } else {
      const entity = game.players.get(update.id);
      if (entity) setEntityTarget(entity, update);
    }
  }
  updateOnlineHud();
}

function setEnvironment(env) {
  game.environment = env;
  game.targetPhase = env.phase === 'evening' ? 'evening' : 'day';
  const phaseEl = $('hud-phase');
  phaseEl.textContent = env.phase === 'evening' ? '夕方' : '昼';
  if (env.activeEvent && env.activeEvent.title) phaseEl.textContent += `・${env.activeEvent.title}`;
  const nextEl = $('hud-switch');
  if (env.nextSwitchAt) {
    try {
      nextEl.textContent = `${timeFormatter.format(new Date(env.nextSwitchAt))} に切替`;
    } catch {
      nextEl.textContent = '';
    }
  }
}

function requestArea(area, pos) {
  if (game.pendingArea) return;
  if (!socket || !socket.isOpen()) {
    showToast('接続を待っています。少ししてからもう一度お試しください');
    return;
  }
  const point = pos ?? game.layout.areas[area].spawn;
  setModal(false);
  game.pendingArea = { area, x: point.x, z: point.z };
  game.areaCooldown = 1.2;
  $('fade').classList.add('active');
  socket.enter(area, point.x, point.z);
  clearTimeout(game.pendingTimer);
  game.pendingTimer = setTimeout(() => {
    if (game.pendingArea) {
      game.pendingArea = null;
      $('fade').classList.remove('active');
      showToast('移動できませんでした。もう一度お試しください');
    }
  }, 4000);
}

// ---------------------------------------------------------------
// メニュー（ワープ・店舗）
// ---------------------------------------------------------------

function setModal(open) {
  if (game.modalOpen === open) return;
  game.modalOpen = open;
  input?.setModalOpen(open);
  if (open && document.pointerLockElement) {
    try {
      document.exitPointerLock();
    } catch {
      /* そのまま */
    }
  }
  if (!open) {
    $('warp-menu').hidden = true;
    $('store-panel').hidden = true;
  }
  if (open) $('hud-prompt').hidden = true;
}

function buildWarpMenu() {
  const box = $('warp-list');
  box.textContent = '';
  const areas = game.layout.areas;
  const addSection = (title, items) => {
    if (!items.length) return;
    const h = document.createElement('h3');
    h.textContent = title;
    box.append(h);
    const grid = document.createElement('div');
    grid.className = 'warp-grid';
    for (const it of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'warp-item';
      const main = document.createElement('span');
      main.textContent = it.label;
      btn.append(main);
      if (it.sub) {
        const sm = document.createElement('small');
        sm.textContent = it.sub;
        btn.append(sm);
      }
      btn.addEventListener('click', () => {
        setModal(false);
        requestArea(it.area, { x: it.x, z: it.z });
      });
      grid.append(btn);
    }
    box.append(grid);
  };

  addSection('施設へ移動', [
    { label: '都市（外観）', sub: '南の入口', area: 'city', x: areas.city.spawn.x, z: areas.city.spawn.z },
    { label: '中央広場', sub: '屋外・噴水前', area: 'city', x: 0, z: 11 },
    { label: areas.mall.name, sub: '店舗のある館内', area: 'mall', x: areas.mall.spawn.x, z: areas.mall.spawn.z },
    { label: areas['dev-center'].name, sub: '作業机とギャラリー', area: 'dev-center', x: areas['dev-center'].spawn.x, z: areas['dev-center'].spawn.z },
    { label: areas['learning-center'].name, sub: '図書室と講義室', area: 'learning-center', x: areas['learning-center'].spawn.x, z: areas['learning-center'].spawn.z },
    { label: areas['ops-hq'].name, sub: '受付と掲示板', area: 'ops-hq', x: areas['ops-hq'].spawn.x, z: areas['ops-hq'].spawn.z },
  ]);

  if (game.currentArea !== 'city') {
    const areaDef = areas[game.currentArea];
    const local = areaDef.entryPoints
      .map((p, i) => {
        if (i === 0) return { label: '入口', area: game.currentArea, x: p.x, z: p.z };
        if (i === 1) return { label: 'エレベーター前', sub: '館内移動', area: game.currentArea, x: p.x, z: p.z };
        if (i === 2) return { label: '階段前', sub: '2階へ', area: game.currentArea, x: p.x, z: p.z };
        if (game.currentArea === 'mall') {
          const store = game.layout.stores[i - 3];
          return store ? { label: store.name, sub: '店舗前', area: game.currentArea, x: p.x, z: p.z } : null;
        }
        if (game.currentArea === 'dev-center') return { label: '2階ギャラリー', sub: '階段の上', area: game.currentArea, x: p.x, z: p.z };
        return null;
      })
      .filter(Boolean);
    addSection(`${areaDef.name}の中`, local);
    if (areaDef.returnTo) {
      addSection('外へ出る', [
        {
          label: `${areas[areaDef.returnTo.area].name}へ`,
          sub: '入口の外',
          area: areaDef.returnTo.area,
          x: areaDef.returnTo.position.x,
          z: areaDef.returnTo.position.z,
        },
      ]);
    }
  }
}

function openWarpMenu() {
  if (game.modalOpen || game.pendingArea) return;
  buildWarpMenu();
  $('warp-menu').hidden = false;
  setModal(true);
}

function openStorePanel(store) {
  if (game.modalOpen || !store) return;
  $('store-name').textContent = store.name;
  $('store-desc').textContent = store.description;
  $('store-note').textContent =
    store.kind === 'partner'
      ? '提携店舗です。購入は第9段階（ショッピングモール・ポイント）で対応します。'
      : '購入は第9段階（ショッピングモール・ポイント）で対応します。';
  $('store-panel').hidden = false;
  setModal(true);
}

function handleInteract(it) {
  if (!it) return;
  if (it.type === 'warp' || it.type === 'elevator') {
    openWarpMenu();
  } else if (it.type === 'store') {
    openStorePanel(it.store);
  } else if (it.type === 'exit') {
    const returnTo = game.layout.areas[game.currentArea].returnTo;
    if (returnTo) requestArea(returnTo.area, returnTo.position);
  } else if (it.type === 'stairs' || it.type === 'gallery') {
    showToast('階段を歩いて上がれます（画面の階段へ）');
  }
}

function toggleCamMode() {
  const p = game.player;
  p.camMode = p.camMode === 'third' ? 'first' : 'third';
  $('crosshair').hidden = p.camMode !== 'first';
  showToast(p.camMode === 'first' ? '一人称視点' : '三人称視点', 1200);
}

// ---------------------------------------------------------------
// 描画・操作の更新
// ---------------------------------------------------------------

function updateCamera(dt) {
  const p = game.player;
  if (!p) return;
  if (p.camMode === 'first') {
    const eye = 1.62;
    camera.position.set(p.x + Math.sin(p.yaw) * 0.15, p.y + eye, p.z + Math.cos(p.yaw) * 0.15);
    const cp = Math.cos(p.pitch);
    const dx = Math.sin(p.yaw) * cp;
    const dy = Math.sin(p.pitch);
    const dz = Math.cos(p.yaw) * cp;
    camera.lookAt(camera.position.x + dx, camera.position.y + dy, camera.position.z + dz);
  } else {
    const dist = 5.8;
    const horiz = Math.cos(p.pitch) * dist;
    const camX = p.x - Math.sin(p.yaw) * horiz;
    const camZ = p.z - Math.cos(p.yaw) * horiz;
    const camY = Math.max(0.7, p.y + 1.55 + Math.sin(-p.pitch) * dist * 0.85);
    camera.position.set(camX, camY, camZ);
    camera.lookAt(p.x, p.y + 1.45, p.z);
  }
}

function updateDoorsAndTriggers(dt) {
  const data = game.sceneData;
  const p = game.player;
  if (!data || !p) return;

  if (data.doors) {
    for (const d of data.doors) {
      const dist = distance2D(p, d.door);
      const target = dist < game.layout.interaction.doorRadius ? 1 : 0;
      d.open = approach(d.open, target, 9, dt);
      d.left.position.x = d.baseLeftX - 1.0 * d.open;
      d.right.position.x = d.baseRightX + 1.0 * d.open;
    }
    if (!game.modalOpen && !game.pendingArea && game.areaCooldown <= 0) {
      for (const d of data.doors) {
        if (distance2D(p, d.door) < 1.1) {
          const interior = d.targetArea;
          requestArea(interior, game.layout.areas[interior].spawn);
          break;
        }
      }
    }
  }

  if (game.currentArea !== 'city' && data.exit) {
    const exit = data.exit;
    if (
      !game.modalOpen &&
      !game.pendingArea &&
      game.areaCooldown <= 0 &&
      distance2D(p, { x: exit.x, z: exit.z }) < exit.radius
    ) {
      const returnTo = game.layout.areas[game.currentArea].returnTo;
      if (returnTo) requestArea(returnTo.area, returnTo.position);
    }
  }
}

function findNearestInteractable() {
  if (game.modalOpen || game.pendingArea || !game.sceneData) return null;
  const p = game.player;
  let nearest = null;
  let best = Infinity;
  for (const it of game.sceneData.interactables) {
    const d = distance2D(p, it);
    if (d <= it.radius && d < best) {
      best = d;
      nearest = it;
    }
  }
  return nearest;
}

function updatePrompt(nearest) {
  const el = $('hud-prompt');
  if (!nearest || game.modalOpen) {
    if (!el.hidden) el.hidden = true;
    game.lastPromptKey = null;
    return;
  }
  if (game.lastPromptKey === nearest.label) return;
  game.lastPromptKey = nearest.label;
  el.textContent = '';
  if (!document.body.classList.contains('touch')) {
    const k = document.createElement('kbd');
    k.textContent = 'E';
    el.append(k);
  }
  el.append(document.createTextNode(nearest.label));
  el.hidden = false;
}

function updateRemote(dt) {
  const px = camera ? camera.position.x : 0;
  const pz = camera ? camera.position.z : 0;
  const lod = game.layout.lod;
  const updateMap = (map) => {
    for (const e of map.values()) {
      e.x = approach(e.x, e.target.x, 11, dt);
      e.y = approach(e.y, e.target.y, 11, dt);
      e.z = approach(e.z, e.target.z, 11, dt);
      e.yaw = lerpAngle(e.yaw, e.target.yaw, 1 - Math.exp(-11 * Math.max(dt, 0.001)));
      e.group.position.set(e.x, e.y, e.z);
      e.group.rotation.y = e.yaw;
      const dist = Math.hypot(px - e.x, pz - e.z);
      e.setLod(dist < lod.avatarNear ? 0 : dist < lod.avatarFar ? 1 : 2);
    }
  };
  updateMap(game.players);
  updateMap(game.npcs);

  if (game.currentArea === 'city' && game.sceneData?.lodGroups) {
    for (const lg of game.sceneData.lodGroups) {
      const d = Math.hypot(px - lg.position.x, pz - lg.position.z);
      lg.detail.visible = d < lg.distance;
    }
  }
}

function sendMovement(now) {
  if (!socket || !socket.isOpen() || !game.selfId || game.pendingArea || !game.ready) return;
  if (now - game.lastSent.t < 95) return;
  const p = game.player;
  const moved =
    Math.abs(p.x - game.lastSent.x) > 0.01 ||
    Math.abs(p.z - game.lastSent.z) > 0.01 ||
    Math.abs(p.y - game.lastSent.y) > 0.02 ||
    Math.abs(normalizeAngle(p.yaw - game.lastSent.yaw)) > 0.012 ||
    p.state !== game.lastSent.state;
  if (!moved) return;
  socket.move(p.x, p.y, p.z, p.yaw, p.state);
  game.lastSent = { x: p.x, y: p.y, z: p.z, yaw: p.yaw, state: p.state, t: now };
}

function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, Math.max(0.001, (now - lastFrame) / 1000 || 0.016));
  lastFrame = now;

  game.palette = transitionPalette(game.palette, SKY_PRESETS[game.targetPhase], dt);
  applyPalette();

  if (game.ready) {
    const frame = input.frame(dt);
    if (frame.view && !game.modalOpen) toggleCamMode();
    if (frame.warp && !game.modalOpen) openWarpMenu();
    if (game.areaCooldown > 0) game.areaCooldown -= dt;

    const p = game.player;
    if (!game.modalOpen && !game.pendingArea && game.sceneData) {
      const areaDef = game.layout.areas[game.currentArea];
      game.player = stepPlayer(p, frame, dt, {
        movement: game.layout.movement,
        bounds: areaDef.bounds,
        colliders: game.sceneData.colliders,
        groundHeightAt: game.sceneData.groundHeightAt,
      });
    }

    const cur = game.player;
    if (game.selfAvatar) {
      const showSelf = cur.camMode !== 'first';
      game.selfAvatar.group.visible = showSelf;
      game.selfAvatar.group.position.set(cur.x, cur.y, cur.z);
      game.selfAvatar.group.rotation.y = cur.yaw;
    }
    if (game.selfAvatar?.label) game.selfAvatar.label.visible = false;

    updateDoorsAndTriggers(dt);
    const nearest = findNearestInteractable();
    game.nearest = nearest;
    updatePrompt(nearest);
    if (frame.interact && nearest) handleInteract(nearest);

    updateCamera(dt);
    updateRemote(dt);
    sendMovement(now);
    if (nearest && document.body.classList.contains('touch')) updateOnlineHud();
  }

  renderer.render(scene, camera);
}

// ---------------------------------------------------------------
// 起動
// ---------------------------------------------------------------

async function init() {
  try {
    const sessionRes = await fetch('/api/v1/auth/session', { credentials: 'include' });
    if (!sessionRes.ok) {
      showFatal('ログインが必要です。');
      return;
    }
    const session = await sessionRes.json();
    if (!session.user) {
      showFatal('ログインが必要です。ログインしてから3D都市に入ってください。');
      return;
    }
    game.user = session.user;

    $('loading-text').textContent = '共有3D都市を準備しています…';
    const stateRes = await fetch('/api/v1/world/state', { credentials: 'include' });
    if (!stateRes.ok) throw new Error('都市の情報を取得できませんでした');
    const world = await stateRes.json();
    game.layout = world.layout;
    game.environment = world.environment;
    game.targetPhase = world.environment.phase === 'evening' ? 'evening' : 'day';
    game.palette = { ...SKY_PRESETS[game.targetPhase] };
    setEnvironment(world.environment);

    try {
      initThree();
    } catch (err) {
      console.error(err);
      showFatal('3D表示（WebGL）を開始できませんでした。WebGLに対応したブラウザでお試しください。');
      return;
    }

    input = new InputController(canvas);

    game.player = createPlayerState({
      x: game.layout.areas.city.spawn.x,
      z: game.layout.areas.city.spawn.z,
      yaw: game.layout.areas.city.spawn.yaw,
    });
    ensureSelfAvatar(session.user.avatar ?? {}, session.user.displayName);
    activateArea('city');

    initSocket();

    // メニューのボタン
    $('warp-close').addEventListener('click', () => setModal(false));
    $('store-close').addEventListener('click', () => setModal(false));
    window.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && game.modalOpen) setModal(false);
    });

    $('loading-text').textContent = '都市に接続しています…';
    lastFrame = performance.now();
    requestAnimationFrame(loop);
  } catch (err) {
    console.error(err);
    showFatal(err instanceof Error ? err.message : '読み込みに失敗しました');
  }
}

init();
