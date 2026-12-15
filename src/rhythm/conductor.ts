// 拍の時計（fire-salesman-happy-life から移植）。判定（rhythm/engine.ts）と曲の予約（audio/band.ts）は、どちらもここから時刻を求める。
// 時刻はシーンの時計（ms）。位置は 16 分音符を 1 とする「ステップ」（1 拍 = 4、1 小節 = 16）。描画も音も使わない。

export const STEPS_PER_BEAT = 4;
export const STEPS_PER_BAR = 16;

export interface Clock {
  /** 1 分間の拍数 */
  bpm: number;
  /** はね具合（0 はまっすぐ、1 は 3 連符のシャッフル）。裏の 8 分音符（各拍の 3 番目のステップ）だけを遅らせる */
  swing: number;
  /** ステップ 0（カウントの小節の頭）の時刻（ms） */
  origin: number;
}

/** 1 ステップの長さ（ms） */
export function stepMs(bpm: number): number {
  return 15000 / bpm;
}
/** 1 拍の長さ（ms） */
export function beatMs(bpm: number): number {
  return 60000 / bpm;
}
/** 1 小節の長さ（ms） */
export function barMs(bpm: number): number {
  return 240000 / bpm;
}

/** はねを入れた、整数のステップの時刻（origin からの ms） */
function gridMs(c: Clock, s: number): number {
  const base = stepMs(c.bpm);
  // 3 連符のシャッフルでは、裏の 8 分音符が拍の 1/2 から 2/3 へずれる（拍の 1/6 だけ遅れる）
  const shift = c.swing > 0 && ((s % 4) + 4) % 4 === 2 ? (c.swing * base * 4) / 6 : 0;
  return s * base + shift;
}

/** ステップ（小数も可）→ 時刻（ms） */
export function msAt(c: Clock, step: number): number {
  const s = Math.floor(step);
  const a = gridMs(c, s);
  return c.origin + a + (gridMs(c, s + 1) - a) * (step - s);
}

/** 時刻（ms）→ ステップ（小数） */
export function stepAt(c: Clock, ms: number): number {
  const x = ms - c.origin;
  let s = Math.floor(x / stepMs(c.bpm));
  // はねでずれた分を直す
  while (gridMs(c, s) > x) s--;
  while (gridMs(c, s + 1) <= x) s++;
  const a = gridMs(c, s);
  return s + (x - a) / (gridMs(c, s + 1) - a);
}

/** 時刻（ms）→ 拍（小数） */
export function beatAt(c: Clock, ms: number): number {
  return stepAt(c, ms) / STEPS_PER_BEAT;
}
/** 時刻（ms）→ 小節の番号（0 はカウント） */
export function barAt(c: Clock, ms: number): number {
  return Math.floor(stepAt(c, ms) / STEPS_PER_BAR);
}
/** 拍の位相（拍の頭で 0、次の拍の直前で 1 に近づく） */
export function beatPhase(c: Clock, ms: number): number {
  const b = beatAt(c, ms);
  return b - Math.floor(b);
}
