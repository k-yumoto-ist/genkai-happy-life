// 1 ボタンのリズムのステージの進行と判定（fire-salesman-happy-life から移植した譜面型）。
// 曲は止めずに流れ、譜面（rhythm/charts.ts）の音符が拍どおりにやってくる。音符ごとに成功か失敗かを決める。
// 描画も DOM も音も使わない。音と演出は events に積み、main.ts がつなぐ。
// 時刻はステージの時計（ms）。一時停止中は main.ts が時計を進めないので、ここでは一時停止を気にしない。
import { ST, type Difficulty, type RoundType } from '../data';
import { LEAD_MS, chartClock, chartDurationMs, chartFor, type Chart, type Cue, type Note, type NoteKind, type RhythmAccent } from './charts';
import { STEPS_PER_BAR, STEPS_PER_BEAT, beatMs, msAt, stepAt, type Clock } from './conductor';

/** 絵（main.ts の sceneArt）に渡す、今の合図の内容 */
export interface Round {
  type: RoundType;
  word: string;
  /** 判定の幅（ms） */
  w: number;
  /** 押してよいか */
  go: boolean;
  /** 連打の回数、お辞儀の角度 */
  goal: number;
  /** 合図の場面の長さ（ms） */
  period: number;
  /** 最初の音符の位置（場面の始まりからの ms） */
  target: number;
}

export interface Timing {
  /** 場面の始まりからの ms（0〜period） */
  p: number;
  period: number;
  target: number;
  /** カウントの小節の間 */
  preview: boolean;
}

export interface Reaction {
  ok: boolean;
  /** 空気が凍った（押してはいけないときに押した、お辞儀の失敗） */
  cold: boolean;
  /** 音符の中心から ±40ms 以内（和音で返す） */
  onBeat: boolean;
  /** 自転車に飛び乗った */
  ride: boolean;
  /** お辞儀で曲がりすぎて動けない */
  stuck: boolean;
  at: number;
  until: number;
}

export interface RhythmOptions {
  difficulty: Difficulty;
  specialLunch: boolean;
  /** トイレの扉の位置を決める乱数の種 */
  seed?: number;
}

/** 標準の判定の幅（±ms）。難易度の windowScale で狭める */
export const BASE_W = 110;
/** 「ぴったり」の幅（±ms） */
export const ON_BEAT_MS = 40;
/** 隠し必殺技: この間隔（ms）より速い連打を 4 回 */
export const SECRET_GAP_MS = 120;

export type RhythmEvent =
  | { type: 'judge'; ok: boolean; reaction: Reaction; kind: NoteKind; cue: number }
  /** 長押し・お辞儀を拍で押し始めた */
  | { type: 'holdStart'; kind: NoteKind }
  | { type: 'cue'; index: number; firstInGroup: boolean }
  /** ステージ中の珍事件が起きた（図鑑に記録する） */
  | { type: 'twist' }
  | { type: 'mash'; count: number }
  | { type: 'secret' }
  | { type: 'beat'; beat: number }
  | { type: 'finish' };

/** 1 ステージ分の進行。score と combo は呼んだ側（RunState）と共有するため、acc に書く */
export interface ScoreAcc {
  score: number;
  combo: number;
  maxCombo: number;
  secret: boolean;
}

type NoteState = 'open' | 'active' | 'ok' | 'miss';

// --- 純粋な関数 -------------------------------------------------------------------
/** ボタンの文言 */
export function roundCue(stage: number, r: Round): string {
  if (r.type === 'mashRound') return '連打';
  if (r.type === 'bow') return '押す → 拍で離す';
  if (r.type === 'hold') return '長押し';
  if (r.type === 'choice' && !r.go) return '待つ';
  if (stage === ST.dash && r.word === 'ヤンキー') return 'パンチ';
  return stage === ST.dash || stage === ST.extra ? 'ジャンプ' : 'タップ';
}
/** 判定の幅（±ms） */
export function hitWindow(d: Difficulty): number {
  return BASE_W * d.windowScale;
}
/** お辞儀を離す幅（±ms）。bowTolerance（標準 27）に比例させる */
export function releaseWindow(d: Difficulty): number {
  return hitWindow(d) * 1.3 * (d.bowTolerance / 27);
}
/** タイミングの判定 */
export function timingPassed(dt: number, w: number): boolean {
  return Math.abs(dt) <= w;
}
/** 長押しの判定: 押し始めは幅の中、離したのが終わりの幅より前なら失敗 */
export function holdPassed(releaseAt: number, end: number, w: number): boolean {
  return releaseAt >= end - w;
}
/** お辞儀の判定: 終わりの拍の前後 rw の中で離す */
export function bowPassed(releaseAt: number, end: number, rw: number): boolean {
  return Math.abs(releaseAt - end) <= rw;
}
/** 合図の場面の境目: 前の合図の最後の音符から、次の合図までの間の 40%（最大 3/4 拍）だけ進んだ所 */
export function cueBoundary(prevEnd: number, nextStart: number, beat: number): number {
  const gap = Math.max(0, nextStart - prevEnd);
  return prevEnd + Math.min(gap * 0.4, beat * 0.75);
}

export class RhythmGame {
  readonly stage: number;
  readonly opt: RhythmOptions;
  readonly acc: ScoreAcc;
  readonly chart: Chart;
  readonly clock: Clock;
  /** 判定する音符の数 */
  readonly n: number;
  /** 判定の幅（±ms） */
  readonly w: number;
  readonly rw: number;
  readonly beat: number;
  readonly endMs: number;
  readonly accents: ReadonlyMap<number, RhythmAccent>;
  now = 0;
  good = 0;
  bad = 0;
  done = false;
  /** 今の合図の番号（絵の場面） */
  cueIndex = 0;
  held = false;
  /** 押し続けている長押し・お辞儀の音符（-1 はなし） */
  holdNote = -1;
  holdStart = 0;
  bowStuck = false;
  /** 最後に押した時刻（ジャンプやパンチの動き） */
  jumpAt = -1e9;
  taps = 0;
  lastTap = -1e9;
  /** 通勤でよけ損ねた障害物（主人公に跡が残る） */
  readonly marks = new Set<string>();
  events: RhythmEvent[] = [];
  /** 空気が凍った区間（曲はハイハットだけにする） */
  thin: { from: number; to: number } | null = null;
  private readonly start: number[];
  private readonly end: number[];
  private readonly state: NoteState[];
  private readonly presses: number[];
  private readonly cueFrom: number[];
  private readonly cueReact: (Reaction | null)[];
  private first = 0;
  private lastBeat = -1;

  constructor(stage: number, opt: RhythmOptions, acc: ScoreAcc) {
    this.stage = stage;
    this.opt = opt;
    this.acc = acc;
    this.chart = chartFor(stage, { specialLunch: opt.specialLunch, seed: opt.seed ?? 1 });
    this.clock = chartClock(this.chart, LEAD_MS);
    this.n = this.chart.notes.length;
    this.w = hitWindow(opt.difficulty);
    this.rw = releaseWindow(opt.difficulty);
    this.beat = beatMs(this.chart.bpm);
    this.endMs = chartDurationMs(this.chart);
    this.start = this.chart.notes.map((x) => msAt(this.clock, x.step));
    this.end = this.chart.notes.map((x) => msAt(this.clock, x.end));
    this.state = this.chart.notes.map(() => 'open');
    this.presses = this.chart.notes.map(() => 0);
    this.cueReact = this.chart.cues.map(() => null);
    // 合図の場面の始まり。最初の合図はカウントの頭から
    this.cueFrom = this.chart.cues.map((c, i) => {
      if (i === 0) return 0;
      const prev = this.chart.cues[i - 1]!;
      const prevEnd = Math.max(...prev.notes.map((k) => this.end[k]!));
      return cueBoundary(prevEnd, this.start[c.notes[0]!]!, this.beat);
    });
    const accents = new Map<number, RhythmAccent>();
    const listen = this.chart.listen;
    if (listen) {
      for (const step of listen.steps) accents.set(step, 'tap');
    }
    const listenFrom = listen ? listen.bar * STEPS_PER_BAR : -2 * STEPS_PER_BAR;
    const responseFrom = listenFrom + STEPS_PER_BAR;
    const responseTo = responseFrom + STEPS_PER_BAR;
    let previousEnd = -Infinity;
    for (const note of this.chart.notes) {
      // 裏拍に離れて置かれた入力は、同じ拍の位置で 1 拍前に短い前振りを入れる。
      const pickup = note.step - STEPS_PER_BEAT;
      const inResponse = note.step >= responseFrom && note.step < responseTo;
      const pickupInDemo = pickup >= listenFrom && pickup < responseTo;
      if (!inResponse && !pickupInDemo && note.kind !== 'wait' && note.step % STEPS_PER_BEAT !== 0 &&
          pickup >= STEPS_PER_BAR && pickup >= previousEnd + STEPS_PER_BEAT / 2) {
        accents.set(pickup, 'pickup');
      }
      // 「待つ」と長押し・お辞儀の終了が重なったら、離す音を優先する。
      if (note.kind !== 'wait' || !accents.has(note.step)) accents.set(note.step, note.kind);
      if (note.kind === 'hold' || note.kind === 'bow') accents.set(note.end, 'release');
      previousEnd = Math.max(previousEnd, note.end);
    }
    this.accents = accents;
    this.events.push({ type: 'cue', index: 0, firstInGroup: true });
  }

  // --- 見た目のための値 -----------------------------------------------------------
  get cue(): Cue {
    return this.chart.cues[this.cueIndex]!;
  }
  /** 絵の場面番号 */
  get slot(): number {
    return this.cue.pose;
  }
  group(): number {
    return this.cue.group;
  }
  /** 今の合図の場面が始まった時刻（ms） */
  get cueFromMs(): number {
    return this.cueFrom[this.cueIndex]!;
  }
  /** 今の合図の場面の長さ（ms） */
  private cueSpan(i = this.cueIndex): { from: number; to: number } {
    return { from: this.cueFrom[i]!, to: this.cueFrom[i + 1] ?? this.endMs };
  }
  round(): Round {
    const c = this.cue;
    const span = this.cueSpan();
    const firstMs = this.start[c.notes[0]!]!;
    const goal = c.type === 'mashRound' ? c.goal + this.opt.difficulty.mashExtra : c.goal;
    return { type: c.type, word: c.word, w: this.w, go: c.go, goal, period: Math.max(1, span.to - span.from), target: firstMs - span.from };
  }
  timing(now = this.now): Timing {
    const r = this.round();
    const span = this.cueSpan();
    return { p: Math.max(0, Math.min(now - span.from, r.period)), period: r.period, target: r.target, preview: now < msAt(this.clock, STEPS_PER_BAR) };
  }
  /** 今の合図の最後の判定（場面が変わると消える） */
  get reaction(): Reaction | null {
    return this.cueReact[this.cueIndex] ?? null;
  }
  /** 今の合図の連打の回数 */
  get roundPress(): number {
    return this.cue.notes.reduce((t, k) => t + this.presses[k]!, 0);
  }
  /** 押し続けている ms（お辞儀の角度） */
  heldMs(now = this.now): number {
    return this.holdNote >= 0 && this.state[this.holdNote] === 'active' ? Math.max(0, now - this.holdStart) : 0;
  }
  /** お辞儀の角度（度）。終わりの拍でちょうど目標の角度になる */
  bowAngle(now = this.now): number {
    const k = this.holdNote;
    if (k < 0 || this.chart.notes[k]!.kind !== 'bow') return 0;
    const dur = Math.max(1, this.end[k]! - this.start[k]!);
    return (this.heldMs(now) / dur) * this.chart.cues[this.chart.notes[k]!.cue]!.goal;
  }
  /** 空気が凍っている途中か（絵を止める） */
  frozen(now = this.now): boolean {
    const r = this.reaction;
    return !!r?.cold && now >= r.at && now < r.at + this.beat;
  }
  /** 拍の位置（小数）。カウントの小節の頭が 0 */
  beatAt(now = this.now): number {
    return stepAt(this.clock, now) / 4;
  }
  listening(now: number): boolean {
    const listen = this.chart.listen;
    if (!listen) return false;
    return now >= msAt(this.clock, listen.bar * STEPS_PER_BAR) &&
      now < msAt(this.clock, (listen.bar + 1) * STEPS_PER_BAR);
  }
  /** 入力やリリースの瞬間だけ光らせる。BGM の拍はレーン下の拍の点で表示する。 */
  actionPulse(now: number): boolean {
    if (this.listening(now)) return false;
    const step = Math.floor(stepAt(this.clock, now));
    const accent = this.accents.get(step);
    return !!accent && accent !== 'wait' && accent !== 'pickup' && now - msAt(this.clock, step) < 65;
  }
  noteMs(k: number): { start: number; end: number } {
    return { start: this.start[k]!, end: this.end[k]! };
  }
  noteState(k: number): NoteState {
    return this.state[k]!;
  }
  /** まだ決まっていない最初の音符（テストと自動プレイ用） */
  nextNote(now = this.now): { index: number; kind: NoteKind; inMs: number; endInMs: number; word: string } | null {
    for (let k = this.first; k < this.n; k++) {
      if (this.state[k] === 'open' || this.state[k] === 'active') {
        const note = this.chart.notes[k]!;
        return { index: k, kind: note.kind, inMs: this.start[k]! - now, endInMs: this.end[k]! - now, word: this.chart.cues[note.cue]!.word };
      }
    }
    return null;
  }

  // --- 判定 ---------------------------------------------------------------------
  private judge(k: number, ok: boolean, now: number, dt = 0): void {
    if (this.state[k] === 'ok' || this.state[k] === 'miss') return;
    this.state[k] = ok ? 'ok' : 'miss';
    const note: Note = this.chart.notes[k]!;
    const cue = this.chart.cues[note.cue]!;
    const s = this.stage;
    const cold = !ok && (note.kind === 'wait' || s === ST.bow);
    const onBeat = ok && note.kind === 'tap' && Math.abs(dt) <= ON_BEAT_MS;
    const ride = ok && note.kind === 'tap' && s === ST.dash && cue.word === '自転車' && Math.abs(dt) <= this.w * 0.5;
    const stuck = s === ST.bow && this.bowStuck;
    const reaction: Reaction = { ok, cold, onBeat, ride, stuck, at: now, until: now + (cold ? this.beat : 320) };
    this.cueReact[note.cue] = reaction;
    const a = this.acc;
    if (ok) {
      this.good++;
      a.combo++;
      a.maxCombo = Math.max(a.maxCombo, a.combo);
      a.score += 100 + Math.min(a.combo, 10) * 10;
      if (ride) a.score += 150;
    } else {
      this.bad++;
      a.combo = 0;
      if ((s === ST.dash || s === ST.extra) && note.kind === 'tap' && cue.type === 'jump') this.marks.add(cue.word);
    }
    if (cold) {
      // 曲は止めずに、その小節の残りをハイハットだけにする（空気が凍る）
      const barEnd = msAt(this.clock, (Math.floor(stepAt(this.clock, now) / STEPS_PER_BAR) + 1) * STEPS_PER_BAR);
      this.thin = { from: now, to: Math.max(barEnd, now + this.beat) };
    }
    if (k === this.holdNote) this.holdNote = -1;
    this.events.push({ type: 'judge', ok, reaction, kind: note.kind, cue: note.cue });
  }

  /** 時計を now まで進める。押さずに過ぎた音符を決める */
  update(now: number): void {
    if (this.done) return;
    now = Math.max(this.now, now);
    this.now = now;
    for (let k = this.first; k < this.n; k++) {
      const st = this.state[k]!;
      const start = this.start[k]!;
      if (start - this.w * 2 > now) break;
      if (st === 'ok' || st === 'miss') continue;
      const kind = this.chart.notes[k]!.kind;
      const end = this.end[k]!;
      if (kind === 'roll') {
        if (now > end + this.w) {
          const cue = this.chart.cues[this.chart.notes[k]!.cue]!;
          this.judge(k, this.presses[k]! >= cue.goal + this.opt.difficulty.mashExtra, end);
        }
      } else if (kind === 'wait') {
        if (now > start + this.w) this.judge(k, true, start + this.w);
      } else if (st === 'open') {
        if (now > start + this.w) this.judge(k, false, start + this.w);
      } else if (kind === 'hold') {
        // 終わりまで押し続けた
        if (now >= end) this.judge(k, true, end);
      } else if (kind === 'bow' && now > end + this.rw) {
        // 曲がりすぎて戻れない
        this.bowStuck = true;
        this.judge(k, false, now);
      }
    }
    while (this.first < this.n && (this.state[this.first] === 'ok' || this.state[this.first] === 'miss')) this.first++;
    // 合図の場面を進める
    while (this.cueIndex + 1 < this.chart.cues.length && now >= this.cueFrom[this.cueIndex + 1]!) {
      this.cueIndex++;
      this.bowStuck = false;
      const c = this.cue;
      const prev = this.chart.cues[this.cueIndex - 1]!;
      if (c.twist && (this.stage !== ST.lunch || c.special)) this.events.push({ type: 'twist' });
      this.events.push({ type: 'cue', index: this.cueIndex, firstInGroup: prev.group !== c.group || prev.type !== c.type });
    }
    const beat = Math.floor(this.beatAt(now));
    if (beat !== this.lastBeat && beat >= 0) {
      this.lastBeat = beat;
      this.events.push({ type: 'beat', beat });
    }
    if (this.thin && now >= this.thin.to) this.thin = null;
    if (now >= this.endMs) {
      // 残った音符はすべて決める（ここまで来れば幅は過ぎている）
      for (let k = 0; k < this.n; k++) if (this.state[k] === 'open' || this.state[k] === 'active') this.judge(k, this.chart.notes[k]!.kind === 'wait', now);
      this.done = true;
      this.events.push({ type: 'finish' });
    }
  }

  /** 押した。何かの音符に反応したら true（どの音符にも当たらない空振りなら false） */
  down(now: number): boolean {
    if (this.held || this.done || this.listening(now)) return false;
    this.update(now);
    if (this.done) return false;
    this.held = true;
    this.jumpAt = now;
    this.taps = now - this.lastTap < SECRET_GAP_MS ? this.taps + 1 : 1;
    this.lastTap = now;
    // 残業魔王戦で素早く 4 連打すると隠し必殺技
    if (this.stage === ST.boss && this.taps >= 4 && !this.acc.secret && this.cue.type === 'boss') {
      this.acc.secret = true;
      this.acc.score += 1000;
      const nx = this.nextNote(now);
      if (nx && nx.kind === 'tap' && Math.abs(nx.inMs) <= this.w * 2) this.judge(nx.index, true, now);
      this.events.push({ type: 'secret' });
      return true;
    }
    // 幅の中で一番近い音符（連打の区間より先に見る。連打の直後の音符を取りこぼさない）
    let best = -1;
    let bestDt = Infinity;
    for (let k = this.first; k < this.n; k++) {
      const dt = now - this.start[k]!;
      if (dt < -this.w * 2) break;
      if (this.state[k] !== 'open' || this.chart.notes[k]!.kind === 'roll') continue;
      if (Math.abs(dt) <= this.w && Math.abs(dt) < Math.abs(bestDt)) {
        best = k;
        bestDt = dt;
      }
    }
    if (best >= 0) {
      const kind = this.chart.notes[best]!.kind;
      if (kind === 'hold' || kind === 'bow') {
        this.state[best] = 'active';
        this.holdNote = best;
        this.holdStart = now;
        this.events.push({ type: 'holdStart', kind });
      } else this.judge(best, kind === 'tap', now, bestDt);
      return true;
    }
    // 連打の区間（始まりの少し手前から、終わりまで）
    for (let k = this.first; k < this.n; k++) {
      if (this.start[k]! - this.w > now) break;
      if (this.chart.notes[k]!.kind !== 'roll' || (this.state[k] !== 'open' && this.state[k] !== 'active')) continue;
      if (now <= this.end[k]!) {
        this.state[k] = 'active';
        this.presses[k]!++;
        this.events.push({ type: 'mash', count: this.presses[k]! });
        return true;
      }
    }
    // 早すぎた（幅の手前 1 つ分）: 連打でごまかせないよう、その音符を失敗にする（待つ音符は除く）
    for (let k = this.first; k < this.n; k++) {
      const dt = now - this.start[k]!;
      if (dt < -this.w * 2) break;
      const kind = this.chart.notes[k]!.kind;
      if (this.state[k] === 'open' && kind !== 'roll' && kind !== 'wait' && dt < -this.w) {
        this.judge(k, false, now, dt);
        return true;
      }
    }
    return false;
  }

  /** 離した */
  up(now: number): void {
    this.update(now);
    const k = this.holdNote;
    if (this.held && k >= 0 && this.state[k] === 'active') {
      const kind = this.chart.notes[k]!.kind;
      const end = this.end[k]!;
      if (kind === 'hold') this.judge(k, holdPassed(now, end, this.w), now);
      else if (kind === 'bow') this.judge(k, bowPassed(now, end, this.rw), now);
    }
    this.held = false;
  }

  /** デバッグ用: 残りの音符を全部成功（または失敗）にしてステージを終える */
  forceFinish(pass: boolean): void {
    if (this.done) return;
    const need = Math.ceil(this.n * this.opt.difficulty.clearRate);
    if (pass) this.good = Math.max(this.good, need);
    else this.good = Math.min(this.good, need - 1);
    this.bad = this.n - this.good;
    this.done = true;
    this.events.push({ type: 'finish' });
  }
}
