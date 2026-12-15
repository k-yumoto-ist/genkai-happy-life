// バンドの音源と予約（fire-salesman-happy-life から移植）。音源ファイルは使わず、ドラム、ベース、ギター、ブラス、鍵盤をすべて WebAudio で合成する。
// 毎フレーム play() を呼ぶと、拍の時計（rhythm/conductor.ts）で 150ms 先までの音を予約する。頼まれなかったフレームの終わりに止める。
// 全体をコンプレッサーに通して、音量のばらつきと耳が痛くなる音を抑える。
import type { RhythmAccent } from '../rhythm/charts';
import { STEPS_PER_BAR, STEPS_PER_BEAT, msAt, stepAt, stepMs, type Clock } from '../rhythm/conductor';
import { midiOf, parseChord, type Chord, type CompVoice, type LeadVoice, type Section, type Song } from './songs';

export interface BandHost {
  readonly context: AudioContext | null;
  readonly output: GainNode | null;
  readonly noiseBuffer: AudioBuffer | null;
  readonly muted: boolean;
}

export interface BandRequest {
  /** 曲の区切りの名前。変わったら鳴らし直す */
  track: string;
  song: Song;
  clock: Clock;
  /** 今の時刻（clock と同じ時計、ms） */
  now: number;
  /** ステージ中は譜面の 0 ms を AudioContext の固定時刻に置く。 */
  audioZero?: number | null;
  startPosition?: number;
  /** 小節ごとのセクション名（'count' はカウント、'end' は締め） */
  form: readonly string[];
  /** この小節を見本と本番で 2 回演奏する。 */
  listenBar?: number;
  /** form をくり返す */
  loop: boolean;
  /** この区間はハイハットだけにする（空気が凍った） */
  thin?: { from: number; to: number } | null;
  /** 譜面から作った演奏のアクセント。キーは判定と同じステップ番号。 */
  accents?: ReadonlyMap<number, RhythmAccent>;
}

/** 何ms 先まで予約するか */
export const LOOKAHEAD_MS = 150;

/** bar 小節目のセクションと、そのセクションの何小節目か。前後のセクション名も返す（オカズとシンバルに使う） */
export function sectionAt(form: readonly string[], bar: number, loop: boolean): { name: string; idx: number; prev: string; next: string } | null {
  const len = form.length;
  if (!len || bar < 0) return null;
  const at = (b: number): string => (loop ? form[((b % len) + len) % len]! : (form[b] ?? ''));
  const name = at(bar);
  if (!name) return null;
  let idx = 0;
  while (idx < len && at(bar - idx - 1) === name && (loop || bar - idx - 1 >= 0)) idx++;
  if (idx >= len) idx = ((bar % len) + len) % len;
  return { name, idx, prev: bar - 1 >= 0 || loop ? at(bar - 1) : '', next: at(bar + 1) };
}

/** ベースの根音（E1〜D#2） */
export function bassRoot(c: Chord): number {
  const m = 24 + c.pc;
  return m < 28 ? m + 12 : m;
}
/** 和音の音（C4 あたり） */
function voicing(c: Chord, base = 60): number[] {
  let root = base + c.pc;
  if (root > base + 6) root -= 12;
  return c.tones.map((t) => root + t);
}
const hz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

/** ベースの文字 → 根音からの半音 */
function bassInterval(ch: string, c: Chord): number | null {
  switch (ch) {
    case 'r':
      return 0;
    case 't':
      return c.third;
    case 'f':
      return 7;
    case 'S':
      return 9;
    case 's':
      return c.seventh;
    case 'o':
      return 12;
    default:
      return null;
  }
}
/** pattern の i 文字目から、続く '-' の数 + 1 */
function span(pattern: string, i: number): number {
  let n = 1;
  while (pattern[i + n] === '-') n++;
  return n;
}

export class Band {
  private bus: GainNode | null = null;
  private post: GainNode | null = null;
  private send: GainNode | null = null;
  private curve: Float32Array<ArrayBuffer> | null = null;
  private track = '';
  private nextStep = 0;
  private anchor = { clock: 0, audio: 0 };
  private wanted = false;
  private song: Song | null = null;
  /** [鳴る時刻（AudioContext）, コード] 。押した音を、今鳴っているコードに合わせる */
  private chords: [number, Chord][] = [];
  private melodyCache = new WeakMap<Section, (string | null)[][]>();

  constructor(private readonly host: BandHost) {}

  /** このフレームで play() が呼ばれたか */
  get requested(): boolean {
    return this.wanted;
  }
  get playing(): boolean {
    return !!this.bus;
  }

  stop(): void {
    const ctx = this.host.context;
    const post = this.post;
    const bus = this.bus;
    const send = this.send;
    if (ctx && post) {
      // ぷつっと切れないよう、短く絞ってから外す
      post.gain.cancelScheduledValues(ctx.currentTime);
      post.gain.setValueAtTime(post.gain.value, ctx.currentTime);
      post.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.05);
      setTimeout(() => {
        bus?.disconnect();
        send?.disconnect();
        post.disconnect();
      }, 120);
    }
    this.bus = this.post = this.send = null;
    this.track = '';
    this.song = null;
    this.chords = [];
  }
  /** 毎フレームの終わりに呼ぶ。このフレームに頼まれなかったら止める */
  endFrame(): void {
    if (!this.wanted && this.bus) this.stop();
    this.wanted = false;
  }

  private start(ctx: AudioContext, out: GainNode): void {
    const bus = ctx.createGain();
    bus.gain.value = 0.5;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 10;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.15;
    const post = ctx.createGain();
    post.gain.value = 0.8;
    bus.connect(comp);
    comp.connect(post);
    post.connect(out);
    // メロディ用のエコー
    const send = ctx.createGain();
    send.gain.value = 0.22;
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.27;
    const fb = ctx.createGain();
    fb.gain.value = 0.28;
    send.connect(delay);
    delay.connect(fb);
    fb.connect(delay);
    delay.connect(bus);
    this.bus = bus;
    this.post = post;
    this.send = send;
    if (!this.curve) {
      // ギターの歪み（なだらかに頭打ちになる曲線）
      const n = 1024;
      const k = 28;
      const c = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const x = (i * 2) / (n - 1) - 1;
        c[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
      }
      this.curve = c;
    }
  }

  play(req: BandRequest): void {
    this.wanted = true;
    const ctx = this.host.context;
    const out = this.host.output;
    if (!ctx || !out || ctx.state !== 'running' || this.host.muted) {
      if (this.bus) this.stop();
      return;
    }
    const { clock, now, audioZero } = req;
    if (audioZero === null) return;
    if (req.track !== this.track || !this.bus) {
      this.stop();
      this.track = req.track;
      this.start(ctx, out);
      this.anchor = { clock: now, audio: ctx.currentTime };
      this.nextStep = Math.max(0, Math.ceil(stepAt(clock, req.startPosition ?? now)));
    }
    this.song = req.song;
    // メニュー曲は画面の時計で進める。ステージではステージの固定時刻で予約する。
    let zero = audioZero ?? this.anchor.audio - this.anchor.clock / 1000;
    if (audioZero === undefined && Math.abs(zero + now / 1000 - ctx.currentTime) > 0.05) {
      this.anchor = { clock: now, audio: ctx.currentTime };
      zero = ctx.currentTime - now / 1000;
    }
    const earliest = Math.max(req.startPosition ?? -Infinity, (ctx.currentTime - zero) * 1000 - 10);
    const horizon = (ctx.currentTime - zero) * 1000 + LOOKAHEAD_MS;
    this.nextStep = Math.max(this.nextStep, Math.ceil(stepAt(clock, earliest)));
    const total = (req.form.length + (req.listenBar === undefined ? 0 : 1)) * STEPS_PER_BAR;
    while (msAt(clock, this.nextStep) <= horizon) {
      if (!req.loop && this.nextStep >= total) break;
      const ms = msAt(clock, this.nextStep);
      this.scheduleStep(ctx, req, this.nextStep, ms, Math.max(ctx.currentTime, zero + ms / 1000));
      this.nextStep++;
    }
    // 古いコードの記録を捨てる
    while (this.chords.length > 1 && this.chords[1]![0] <= ctx.currentTime) this.chords.shift();
  }

  private melody(sec: Section): (string | null)[][] {
    let m = this.melodyCache.get(sec);
    if (!m) {
      m = (sec.melody ?? []).map((bar) => bar.trim().split(/\s+/).map((t) => (t === '.' ? null : t)));
      this.melodyCache.set(sec, m);
    }
    return m;
  }

  private scheduleStep(ctx: AudioContext, req: BandRequest, step: number, ms: number, when: number): void {
    const bar = Math.floor(step / STEPS_PER_BAR);
    const s = step % STEPS_PER_BAR;
    const musicBar = req.listenBar !== undefined && bar > req.listenBar ? bar - 1 : bar;
    const at = sectionAt(req.form, musicBar, req.loop);
    if (!at) return;
    // 伴奏と同じ予約時刻に鳴らす。演出で伴奏を絞っても操作の目印は残す。
    const accent = req.accents?.get(step);
    if (accent) this.rhythmAccent(ctx, when, accent, s % STEPS_PER_BEAT === 0);
    const song = req.song;
    const sd = stepMs(song.bpm) / 1000;
    if (at.name === 'count') {
      if (s % 4 === 0) this.stick(ctx, when, s === 0);
      return;
    }
    if (at.name === 'end') {
      if (s === 0) {
        const c = parseChord(song.end);
        this.kick(ctx, when, 1);
        this.crash(ctx, when, 1.2);
        this.bassNote(ctx, when, bassRoot(c), 1.6);
        this.comp(ctx, song.comp, when, c, 1.8, false);
        if (song.layer) this.comp(ctx, song.layer, when, c, 1.8, false);
      }
      return;
    }
    const sec = song.sections[at.name];
    if (!sec) return;
    const chord = parseChord(sec.chords[at.idx % sec.chords.length]!);
    if (s === 0) this.chords.push([when, chord]);
    const thin = !!req.thin && ms >= req.thin.from && ms < req.thin.to;
    const d = sec.drums;
    if (thin) {
      // 空気が凍った: ハイハットだけが刻み続ける
      if (s % 2 === 0) this.hat(ctx, when, false, 0.6);
      return;
    }
    // --- ドラム ---
    const sectionStart = s === 0 && at.idx === 0 && at.prev !== at.name;
    if (sectionStart || d.c?.[s] === 'x') this.crash(ctx, when, 1);
    const fill = sec.fill !== false && at.next !== at.name && s >= 12;
    if (fill) {
      if (s === 12) this.kick(ctx, when, 0.9);
      if (s <= 13) this.tom(ctx, when, s === 12 ? 220 : 180);
      else if (s === 14) this.tom(ctx, when, 130);
      else this.snare(ctx, when, 1);
    } else {
      if (d.k[s] === 'x') this.kick(ctx, when, s % 4 === 0 ? 1 : 0.85);
      const sn = d.s[s];
      if (sn === 'x') this.snare(ctx, when, 1);
      else if (sn === 'g') this.snare(ctx, when, 0.25);
      const t = d.t?.[s];
      if (t === 'h') this.tom(ctx, when, 220);
      else if (t === 'm') this.tom(ctx, when, 165);
      else if (t === 'l') this.tom(ctx, when, 120);
    }
    const h = d.h[s];
    if (h === 'x') this.hat(ctx, when, false, s % 4 === 0 ? 1 : 0.7);
    else if (h === 'o') this.hat(ctx, when, true, 1);
    // --- ベース ---
    const bi = bassInterval(sec.bass[s] ?? '.', chord);
    if (bi !== null) this.bassNote(ctx, when, bassRoot(chord) + bi, span(sec.bass, s) * sd * 0.92);
    // --- 伴奏 ---
    const cc = sec.comp[s];
    if (cc === 'X' || cc === 'x') this.comp(ctx, song.comp, when, chord, span(sec.comp, s) * sd * 0.95, cc === 'x');
    const lc = sec.layer?.[s];
    if (song.layer && (lc === 'X' || lc === 'x')) this.comp(ctx, song.layer, when, chord, span(sec.layer!, s) * sd * 0.95, lc === 'x');
    // --- メロディ ---
    const mel = this.melody(sec);
    if (mel.length) {
      const tokens = mel[at.idx % mel.length]!;
      const per = STEPS_PER_BAR / tokens.length;
      if (Number.isInteger(per) && s % per === 0) {
        const i = s / per;
        const tok = tokens[i];
        if (tok && tok !== '-') {
          let n = 1;
          while (tokens[i + n] === '-') n++;
          const midi = midiOf(tok);
          if (midi > 0) this.lead(ctx, sec.lead ?? song.lead, when, midi, n * per * sd * 0.95);
        }
      }
    }
  }

  // --- 部品 ---------------------------------------------------------------------
  private gain(ctx: AudioContext, dest: AudioNode, when: number, peak: number, attack: number, hold: number, release: number): GainNode {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), when + attack);
    if (hold > 0) g.gain.setValueAtTime(Math.max(0.0002, peak), when + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, when + attack + hold + release);
    g.connect(dest);
    return g;
  }
  private osc(ctx: AudioContext, type: OscillatorType, freq: number, when: number, dur: number, dest: AudioNode, detune = 0): OscillatorNode {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, when);
    o.detune.value = detune;
    o.connect(dest);
    o.start(when);
    o.stop(when + dur + 0.05);
    return o;
  }
  private noise(ctx: AudioContext, when: number, dur: number, dest: AudioNode): void {
    const buf = this.host.noiseBuffer;
    if (!buf) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(dest);
    src.start(when, (when * 7.31) % 0.5);
    src.stop(when + dur + 0.02);
  }
  private filter(ctx: AudioContext, type: BiquadFilterType, freq: number, q: number, dest: AudioNode): BiquadFilterNode {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    f.connect(dest);
    return f;
  }
  private pan(ctx: AudioContext, v: number, dest: AudioNode): AudioNode {
    if (typeof ctx.createStereoPanner !== 'function') return dest;
    const p = ctx.createStereoPanner();
    p.pan.value = v;
    p.connect(dest);
    return p;
  }

  // --- ドラム ---
  private kick(ctx: AudioContext, when: number, vol: number): void {
    const bus = this.bus;
    if (!bus) return;
    const g = this.gain(ctx, bus, when, 0.95 * vol, 0.002, 0.02, 0.26);
    const o = this.osc(ctx, 'sine', 160, when, 0.3, g);
    o.frequency.exponentialRampToValueAtTime(48, when + 0.09);
    // 叩いた瞬間の「カッ」
    this.noise(ctx, when, 0.015, this.filter(ctx, 'highpass', 2500, 0.7, this.gain(ctx, bus, when, 0.25 * vol, 0.001, 0, 0.014)));
  }
  private snare(ctx: AudioContext, when: number, vol: number): void {
    const bus = this.bus;
    if (!bus) return;
    this.noise(ctx, when, 0.2, this.filter(ctx, 'bandpass', 2200, 0.6, this.gain(ctx, bus, when, 0.6 * vol, 0.001, 0, 0.17)));
    this.noise(ctx, when, 0.1, this.filter(ctx, 'highpass', 5000, 0.7, this.gain(ctx, bus, when, 0.18 * vol, 0.001, 0, 0.08)));
    const o = this.osc(ctx, 'triangle', 190, when, 0.1, this.gain(ctx, bus, when, 0.35 * vol, 0.001, 0, 0.09));
    o.frequency.exponentialRampToValueAtTime(140, when + 0.08);
  }
  private hat(ctx: AudioContext, when: number, open: boolean, vol: number): void {
    if (!this.bus) return;
    const dest = this.pan(ctx, 0.25, this.bus);
    this.noise(ctx, when, open ? 0.3 : 0.05, this.filter(ctx, 'highpass', 7500, 0.8, this.gain(ctx, dest, when, (open ? 0.12 : 0.13) * vol, 0.001, 0, open ? 0.26 : 0.035)));
  }
  private crash(ctx: AudioContext, when: number, vol: number): void {
    if (!this.bus) return;
    const dest = this.pan(ctx, -0.3, this.bus);
    this.noise(ctx, when, 1.5, this.filter(ctx, 'highpass', 4200, 0.5, this.gain(ctx, dest, when, 0.2 * vol, 0.002, 0, 1.4)));
  }
  private tom(ctx: AudioContext, when: number, f: number): void {
    const bus = this.bus;
    if (!bus) return;
    const o = this.osc(ctx, 'sine', f, when, 0.3, this.gain(ctx, bus, when, 0.55, 0.002, 0, 0.25));
    o.frequency.exponentialRampToValueAtTime(f * 0.62, when + 0.2);
    this.noise(ctx, when, 0.04, this.filter(ctx, 'bandpass', 1500, 1, this.gain(ctx, bus, when, 0.12, 0.001, 0, 0.03)));
  }
  /** カウントのスティック（カッ） */
  private stick(ctx: AudioContext, when: number, accent: boolean): void {
    const bus = this.bus;
    if (!bus) return;
    this.noise(ctx, when, 0.04, this.filter(ctx, 'bandpass', 3200, 4, this.gain(ctx, bus, when, accent ? 0.9 : 0.65, 0.001, 0, 0.03)));
    this.osc(ctx, 'square', accent ? 1900 : 1500, when, 0.03, this.gain(ctx, bus, when, 0.07, 0.001, 0, 0.025));
  }

  // --- ベース ---
  private bassNote(ctx: AudioContext, when: number, midi: number, dur: number): void {
    const bus = this.bus;
    if (!bus) return;
    const g = this.gain(ctx, bus, when, 0.34, 0.005, Math.max(0, dur - 0.05), 0.05);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 3;
    lp.frequency.setValueAtTime(1500, when);
    lp.frequency.exponentialRampToValueAtTime(450, when + 0.12);
    lp.connect(g);
    this.osc(ctx, 'sawtooth', hz(midi), when, dur, lp);
    this.osc(ctx, 'sine', hz(midi), when, dur, g);
  }

  // --- 伴奏 ---
  /** 歪んだギターのパワーコード（左右に 2 本。mute でブリッジミュート） */
  private distChord(ctx: AudioContext, when: number, root: number, dur: number, mute: boolean, vol = 1): GainNode[] {
    const bus = this.bus;
    if (!bus || !this.curve) return [];
    const envs: GainNode[] = [];
    for (const side of [-1, 1]) {
      const dest = this.pan(ctx, side * 0.45, bus);
      const len = mute ? 0.11 : dur;
      const env = this.gain(ctx, dest, when, 0.085 * vol, 0.003, mute ? 0 : Math.max(0, len - 0.06), mute ? 0.1 : 0.06);
      const hp = this.filter(ctx, 'highpass', 90, 0.7, env);
      const lp = this.filter(ctx, 'lowpass', mute ? 1300 : 3400, 0.8, hp);
      const sh = ctx.createWaveShaper();
      sh.curve = this.curve;
      sh.oversample = '2x';
      sh.connect(lp);
      const pre = ctx.createGain();
      pre.gain.value = 0.9;
      pre.connect(sh);
      for (const iv of [0, 7, 12]) {
        this.osc(ctx, 'sawtooth', hz(root + iv), when, len, pre, side * 7);
        this.osc(ctx, 'sawtooth', hz(root + iv), when, len, pre, -side * 4 + 3);
      }
      envs.push(env);
    }
    return envs;
  }
  private cleanChord(ctx: AudioContext, when: number, c: Chord, dur: number, mute: boolean, vol = 1): GainNode[] {
    const bus = this.bus;
    if (!bus) return [];
    if (mute) {
      // カッティングの「チャッ」
      this.noise(ctx, when, 0.04, this.filter(ctx, 'bandpass', 2600, 1.5, this.gain(ctx, this.pan(ctx, 0.3, bus), when, 0.12 * vol, 0.001, 0, 0.03)));
      return [];
    }
    const dest = this.pan(ctx, 0.3, bus);
    const env = this.gain(ctx, dest, when, 0.05 * vol, 0.003, 0, Math.min(1.5, Math.max(0.12, dur)));
    const bp = this.filter(ctx, 'bandpass', 1800, 0.6, env);
    for (const m of voicing(c, 62)) {
      this.osc(ctx, 'triangle', hz(m), when, dur + 0.2, bp);
      this.osc(ctx, 'square', hz(m), when, dur + 0.2, bp, 5);
    }
    return [env];
  }
  private brassChord(ctx: AudioContext, when: number, c: Chord, dur: number, mute: boolean, vol = 1): GainNode[] {
    const bus = this.bus;
    if (!bus) return [];
    const len = mute ? 0.09 : dur;
    const env = this.gain(ctx, this.pan(ctx, -0.2, bus), when, 0.05 * vol, 0.02, Math.max(0, len - 0.06), 0.06);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(600, when);
    lp.frequency.exponentialRampToValueAtTime(2800, when + 0.05);
    lp.frequency.exponentialRampToValueAtTime(1500, when + 0.25);
    lp.connect(env);
    for (const m of voicing(c, 64)) {
      this.osc(ctx, 'sawtooth', hz(m), when, len, lp, 6);
      this.osc(ctx, 'sawtooth', hz(m), when, len, lp, -6);
    }
    return [env];
  }
  private keysChord(ctx: AudioContext, when: number, c: Chord, dur: number, vol = 1): GainNode[] {
    const bus = this.bus;
    if (!bus) return [];
    const len = Math.max(0.6, dur);
    const env = this.gain(ctx, bus, when, 0.06 * vol, 0.006, 0, len);
    for (const m of voicing(c, 60)) {
      this.osc(ctx, 'sine', hz(m), when, len, env);
      this.osc(ctx, 'triangle', hz(m + 12), when, len, this.gain(ctx, env, when, 0.35, 0.004, 0, len * 0.5));
    }
    return [env];
  }
  private comp(ctx: AudioContext, voice: CompVoice, when: number, c: Chord, dur: number, mute: boolean, vol = 1): GainNode[] {
    switch (voice) {
      case 'dist':
        return this.distChord(ctx, when, bassRoot(c) + 12, dur, mute, vol);
      case 'clean':
        return this.cleanChord(ctx, when, c, dur, mute, vol);
      case 'brass':
        return this.brassChord(ctx, when, c, dur, mute, vol);
      default:
        return this.keysChord(ctx, when, c, dur, vol);
    }
  }

  // --- メロディ ---
  private lead(ctx: AudioContext, voice: LeadVoice, when: number, midi: number, dur: number): void {
    const bus = this.bus;
    if (!bus) return;
    const f = hz(midi);
    if (voice === 'bell') {
      // 発車メロディ風のベル
      const env = this.gain(ctx, bus, when, 0.06, 0.003, 0, Math.max(0.35, dur));
      this.osc(ctx, 'sine', f, when, dur + 0.4, env);
      this.osc(ctx, 'sine', f * 4.01, when, 0.2, this.gain(ctx, env, when, 0.25, 0.002, 0, 0.15));
      if (this.send) env.connect(this.send);
      return;
    }
    if (voice === 'brass') {
      const env = this.gain(ctx, bus, when, 0.055, 0.025, Math.max(0, dur - 0.06), 0.06);
      const lp = this.filter(ctx, 'lowpass', 2400, 1, env);
      this.osc(ctx, 'sawtooth', f, when, dur, lp, 5);
      this.osc(ctx, 'sawtooth', f, when, dur, lp, -5);
      if (this.send) env.connect(this.send);
      return;
    }
    if (voice === 'surf' || !this.curve) {
      const env = this.gain(ctx, bus, when, 0.05, 0.004, Math.max(0, dur - 0.04), 0.04);
      const lp = this.filter(ctx, 'lowpass', 2200, 1, env);
      this.osc(ctx, 'sawtooth', f, when, dur, lp);
      this.osc(ctx, 'triangle', f * 2, when, dur, lp);
      if (this.send) env.connect(this.send);
      return;
    }
    // 歪んだリードギター（少し遅れてビブラート）
    const env = this.gain(ctx, bus, when, 0.06, 0.006, Math.max(0, dur - 0.06), 0.06);
    const lp = this.filter(ctx, 'lowpass', 2800, 0.9, env);
    const sh = ctx.createWaveShaper();
    sh.curve = this.curve;
    sh.connect(lp);
    const o = this.osc(ctx, 'sawtooth', f, when, dur, sh);
    if (dur > 0.25) {
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      lfo.frequency.value = 5.5;
      depth.gain.setValueAtTime(0, when);
      depth.gain.linearRampToValueAtTime(f * 0.006, when + 0.25);
      lfo.connect(depth);
      depth.connect(o.frequency);
      lfo.start(when);
      lfo.stop(when + dur + 0.05);
    }
    if (this.send) env.connect(this.send);
  }

  /** 曲に重ねる短い打音。前振り、待つ音、離す音はタップの音と区別する。 */
  private rhythmAccent(ctx: AudioContext, when: number, accent: RhythmAccent, onBeat: boolean): void {
    const bus = this.bus;
    if (!bus) return;
    switch (accent) {
      case 'tap': {
        this.osc(ctx, 'sine', 1250, when, 0.042, this.gain(ctx, bus, when, onBeat ? 0.19 : 0.23, 0.001, 0, 0.037));
        this.osc(ctx, 'triangle', 2500, when, 0.024, this.gain(ctx, bus, when, 0.055, 0.001, 0, 0.02));
        break;
      }
      case 'hold':
      case 'bow': {
        const o = this.osc(ctx, 'sine', 740, when, 0.075, this.gain(ctx, bus, when, 0.21, 0.001, 0.01, 0.06));
        o.frequency.exponentialRampToValueAtTime(1120, when + 0.055);
        break;
      }
      case 'release': {
        const o = this.osc(ctx, 'triangle', 1120, when, 0.065, this.gain(ctx, bus, when, 0.16, 0.001, 0.01, 0.05));
        o.frequency.exponentialRampToValueAtTime(620, when + 0.05);
        break;
      }
      case 'roll':
        this.tom(ctx, when, 240);
        break;
      case 'wait':
        this.osc(ctx, 'sine', 220, when, 0.065, this.gain(ctx, bus, when, 0.14, 0.002, 0.01, 0.05));
        break;
      case 'pickup':
        this.osc(ctx, 'triangle', 880, when, 0.04, this.gain(ctx, bus, when, 0.095, 0.001, 0, 0.037));
        break;
    }
  }

  // --- 押した音（0.1 秒以内に、曲のコードに合わせて返す） ---------------------------
  private chordNow(ctx: AudioContext): Chord | null {
    let c: Chord | null = null;
    for (const [t, ch] of this.chords) if (t <= ctx.currentTime + 0.01) c = ch;
    return c ?? this.chords[0]?.[1] ?? null;
  }
  /** 音符に当たった: 今のコードを一発。ぴったりなら高い和音を重ねる */
  hit(onBeat: boolean): boolean {
    const ctx = this.host.context;
    if (!ctx || !this.bus || !this.song) return false;
    const c = this.chordNow(ctx) ?? parseChord(this.song.end);
    const t = ctx.currentTime;
    const voice = this.song.comp;
    if (voice === 'dist') this.distChord(ctx, t, bassRoot(c) + 12, 0.22, false, 1.3);
    else this.comp(ctx, voice, t, c, 0.2, false, 1.6);
    this.snare(ctx, t, 0.35);
    if (onBeat) for (const m of voicing(c, 84)) this.osc(ctx, 'sine', hz(m), t, 0.3, this.gain(ctx, this.bus, t, 0.05, 0.002, 0, 0.28));
    return true;
  }
  /** 連打: スネアとタム */
  roll(count: number): boolean {
    const ctx = this.host.context;
    if (!ctx || !this.bus) return false;
    const t = ctx.currentTime;
    this.snare(ctx, t, 0.7);
    if (count % 2 === 0) this.tom(ctx, t, 150 + (count % 8) * 12);
    return true;
  }
  /** 失敗: ミュートした弦を引っかく「ジャッ」 */
  miss(): boolean {
    const ctx = this.host.context;
    if (!ctx || !this.bus) return false;
    const t = ctx.currentTime;
    this.noise(ctx, t, 0.08, this.filter(ctx, 'bandpass', 1100, 1.2, this.gain(ctx, this.bus, t, 0.3, 0.002, 0, 0.07)));
    const o = this.osc(ctx, 'sawtooth', 98, t, 0.15, this.filter(ctx, 'lowpass', 600, 1, this.gain(ctx, this.bus, t, 0.12, 0.002, 0, 0.14)));
    o.frequency.exponentialRampToValueAtTime(70, t + 0.14);
    return true;
  }
  /** どの音符にも当たらない空振り: 小さな「チッ」 */
  ghost(): boolean {
    const ctx = this.host.context;
    if (!ctx || !this.bus) return false;
    const t = ctx.currentTime;
    this.noise(ctx, t, 0.03, this.filter(ctx, 'bandpass', 3000, 2, this.gain(ctx, this.bus, t, 0.12, 0.001, 0, 0.025)));
    return true;
  }
  /** 長押しの間、コードを伸ばす。返した関数で止める */
  sustain(): () => void {
    const ctx = this.host.context;
    if (!ctx || !this.bus || !this.song) return () => {};
    const c = this.chordNow(ctx) ?? parseChord(this.song.end);
    const t = ctx.currentTime;
    const envs = this.song.comp === 'dist' ? this.distChord(ctx, t, bassRoot(c) + 12, 6, false, 1.1) : this.comp(ctx, this.song.comp, t, c, 6, false, 1.4);
    return () => {
      const now = ctx.currentTime;
      for (const g of envs) {
        g.gain.cancelScheduledValues(now);
        g.gain.setValueAtTime(Math.max(0.0002, g.gain.value), now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
      }
    };
  }
}
