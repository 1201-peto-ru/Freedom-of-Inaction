/**
 * 昼夜の環境。設計書 03章「昼夜・季節の同期」:
 * 昼夜はサーバー時刻から決まり、1時間ごとに昼と夕方を交互に切り替わる。
 * 全ユーザーが同じ値を受け取るため、DB には保存しない。
 */

export const HOUR_MS = 60 * 60 * 1000;

export type DayPhase = 'day' | 'evening';

export interface Environment {
  /** 'day'（昼）または 'evening'（夕方） */
  phase: DayPhase;
  /** その時間帯の番号（UNIX 時間を1時間で割ったもの） */
  hourIndex: number;
  serverTime: string;
  /** 次に切り替わる時刻（ISO 8601） */
  nextSwitchAt: string;
  /** 次の時間帯が始まってからの経過割合 0〜1（空の色の補間には使わない。補間はクライアント側で phase をなめらかに繋ぐ） */
  season: string;
  activeEvent: { id: string; title: string; config: Record<string, unknown> } | null;
}

/** 時刻だけから決まる昼夜（純粋関数） */
export function phaseAt(nowMs: number): { phase: DayPhase; hourIndex: number; nextSwitchAt: number } {
  const hourIndex = Math.floor(nowMs / HOUR_MS);
  // 偶数時間帯 = 昼、奇数時間帯 = 夕方。UNIX 時間基準なので全員同じ。
  const phase: DayPhase = ((hourIndex % 2) + 2) % 2 === 0 ? 'day' : 'evening';
  return { phase, hourIndex, nextSwitchAt: (hourIndex + 1) * HOUR_MS };
}

export function environmentAt(
  nowMs: number,
  season = 'standard',
  activeEvent: Environment['activeEvent'] = null,
): Environment {
  const { phase, hourIndex, nextSwitchAt } = phaseAt(nowMs);
  return {
    phase,
    hourIndex,
    serverTime: new Date(nowMs).toISOString(),
    nextSwitchAt: new Date(nextSwitchAt).toISOString(),
    season,
    activeEvent,
  };
}

/** クライアントとテストで使う、時間帯ごとの空と光の色 */
export const SKY_PRESETS: Record<DayPhase, {
  skyTop: string;
  skyHorizon: string;
  fog: string;
  sunColor: string;
  sunIntensity: number;
  ambient: string;
  ambientIntensity: number;
  windowGlow: number;
}> = {
  day: {
    skyTop: '#5b9bd5',
    skyHorizon: '#d9e8f4',
    fog: '#d3e2ee',
    sunColor: '#fff6e0',
    sunIntensity: 1.65,
    ambient: '#b8cde0',
    ambientIntensity: 0.85,
    windowGlow: 0.15,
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
  },
};
