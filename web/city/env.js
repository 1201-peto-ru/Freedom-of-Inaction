/**
 * 昼夜の空と光の色（サーバーの SKY_PRESETS と同じ値）。
 * 切り替わりはクライアント側で時間をかけて滑らかに繋ぐ。
 */

export const SKY_PRESETS = {
  day: {
    skyTop: '#5b9bd5',
    skyHorizon: '#d9e8f4',
    fog: '#d3e2ee',
    sunColor: '#fff6e0',
    sunIntensity: 1.65,
    ambient: '#b8cde0',
    ambientIntensity: 0.85,
    windowGlow: 0.15,
    lampGlow: 0.0,
  },
  evening: {
    skyTop: '#3a3f73',
    skyHorizon: '#e8a76a',
    fog: '#d9a377',
    sunColor: '#ffb36b',
    sunIntensity: 1.15,
    ambient: '#8d7f9c',
    ambientIntensity: 0.55,
    windowGlow: 0.85,
    lampGlow: 1.0,
  },
};

function clamp01(t) {
  return Math.max(0, Math.min(1, t));
}

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rgbToHex({ r, g, b }) {
  const to = (v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

export function lerpHex(a, b, t) {
  const k = clamp01(t);
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  return rgbToHex({
    r: ca.r + (cb.r - ca.r) * k,
    g: ca.g + (cb.g - ca.g) * k,
    b: ca.b + (cb.b - ca.b) * k,
  });
}

export function mixPresets(a, b, t) {
  const k = clamp01(t);
  const pick = (key) => lerpHex(a[key], b[key], k);
  const num = (key) => a[key] + (b[key] - a[key]) * k;
  return {
    skyTop: pick('skyTop'),
    skyHorizon: pick('skyHorizon'),
    fog: pick('fog'),
    sunColor: pick('sunColor'),
    sunIntensity: num('sunIntensity'),
    ambient: pick('ambient'),
    ambientIntensity: num('ambientIntensity'),
    windowGlow: num('windowGlow'),
    lampGlow: num('lampGlow'),
  };
}

const COLOR_KEYS = ['skyTop', 'skyHorizon', 'fog', 'sunColor', 'ambient'];
const NUMBER_KEYS = ['sunIntensity', 'ambientIntensity', 'windowGlow', 'lampGlow'];

/**
 * いま表示している色を目標の時間帯へ近づける（dt 秒あたり）。
 * 色は表示用の16進で返すが、内部では小数の RGB を隠し持って補間する
 * （16進に丸めた値だけで補間すると、目標の手前で色が止まってしまうため）。
 */
export function transitionPalette(current, target, dt, rate = 1.6) {
  const k = 1 - Math.exp(-rate * Math.max(0, dt));
  const prevRgb = current && current.__rgb ? current.__rgb : null;
  const out = {};
  const rgbState = {};
  for (const key of COLOR_KEYS) {
    const a = prevRgb ? prevRgb[key] : hexToRgb(current[key]);
    const b = hexToRgb(target[key]);
    const mixed = {
      r: a.r + (b.r - a.r) * k,
      g: a.g + (b.g - a.g) * k,
      b: a.b + (b.b - a.b) * k,
    };
    rgbState[key] = mixed;
    out[key] = rgbToHex(mixed);
  }
  for (const key of NUMBER_KEYS) {
    out[key] = current[key] + (target[key] - current[key]) * k;
  }
  Object.defineProperty(out, '__rgb', { value: rgbState, enumerable: false });
  return out;
}
