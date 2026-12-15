// 効果音と BGM。外部の音源ファイルは使わず、すべて WebAudio で合成する。
// BGM はすべてバンドサウンド（audio/band.ts、曲は audio/songs.ts。fire-salesman-happy-life から移植）。
// AudioContext は最初の操作の中で unlock() を呼んで作り、resume() してから鳴らす。
// ミュートの保存と初期値は main.ts が受け持つ（localStorage の tenyu-mute）。

import { Band, type BandRequest } from './audio/band';
import { SONGS, type SongName } from './audio/songs';
import { StageTransport } from './audio/transport';

/** 全体の音量（0〜1） */
const MASTER = 0.9;
/** 効果音の音量（元の sound() の 0.045 に合わせる） */
const SFX_VOL = 0.05;

/** ?offset=ms: 音の遅れの補正（正の値で音を早める。-200〜200） */
const offsetParam = Number(new URLSearchParams(location.search).get('offset') ?? '0');
const OFFSET_MS = Number.isFinite(offsetParam) ? Math.max(-200, Math.min(200, offsetParam)) : 0;

export type { SongName };

class AudioSystem {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  muted = true;
  readonly stage = new StageTransport(OFFSET_MS);
  /** バンド（すべての BGM） */
  readonly band = new Band(this);
  /** setBgm() で流し続ける曲 */
  private want: SongName | null = null;
  private wantId = 0;
  private wantStart = 0;

  /** 操作（pointerdown など）の中で呼ぶ。何度呼んでもよい */
  unlock(): void {
    try {
      if (!this.ctx) {
        const ctx = new AudioContext();
        this.ctx = ctx;
        this.master = ctx.createGain();
        this.master.gain.value = this.muted ? 0 : MASTER;
        this.master.connect(ctx.destination);
        // ノイズ（ドラム用）。1 秒分を作っておく。音の素材なので、ゲームの乱数（?seed=）とは別に決まった列を使う
        const len = ctx.sampleRate;
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const d = buf.getChannelData(0);
        let x = 12345;
        for (let i = 0; i < len; i++) {
          x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
          d[i] = x / 2147483648 - 1;
        }
        this.noiseBuf = buf;
      }
      if (this.ctx.state !== 'running' && this.ctx.state !== 'closed') void this.ctx.resume().catch(() => {});
    } catch {
      // 音が使えない環境でもゲームは続ける
      this.ctx = null;
      this.master = null;
    }
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : MASTER, this.ctx.currentTime, 0.01);
    if (m) this.band.stop();
  }

  // --- BandHost ---
  get context(): AudioContext | null {
    return this.ctx;
  }
  get output(): GainNode | null {
    return this.master;
  }
  get noiseBuffer(): AudioBuffer | null {
    return this.noiseBuf;
  }

  /** 短い効果音（元の sound()）。f は周波数、d は秒 */
  sound(f = 440, d = 0.09, wave: OscillatorType = 'square'): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || this.muted || ctx.state !== 'running') return;
    try {
      const t = ctx.currentTime;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = wave;
      o.frequency.value = f;
      g.gain.setValueAtTime(SFX_VOL, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + d);
      o.connect(g);
      g.connect(this.master);
      o.start(t);
      o.stop(t + d + 0.02);
    } catch {
      // 音が鳴らせなくてもゲームは続ける
    }
  }

  // --- BGM ---
  /** 流し続ける曲を決める（タイトル、メニュー、エンディング）。同じ曲なら何もしない。null で止める */
  setBgm(name: SongName | null): void {
    if (name === this.want) return;
    this.want = name;
    this.wantId++;
    this.wantStart = performance.now();
  }
  /** ステージの曲（毎フレーム呼ぶ） */
  playStage(req: BandRequest): void {
    this.band.play(req);
  }
  /** 毎フレーム、ステージの処理のあとに呼ぶ。ステージの曲を頼まれていなければ setBgm() の曲を流す */
  update(): void {
    if (!this.want || this.band.requested) return;
    const song = SONGS[this.want];
    const now = performance.now() - this.wantStart;
    this.band.play({ track: `bgm:${this.wantId}`, song, clock: { bpm: song.bpm, swing: song.swing, origin: 0 }, now, form: song.form, loop: true });
  }
  /** 毎フレームの終わりに呼ぶ。このフレームに頼まれなかった曲を止める */
  endFrame(): void {
    this.band.endFrame();
  }
  /** すぐに曲を止める（タブが隠れたとき） */
  stopMusic(): void {
    this.band.stop();
  }
}

export const audio = new AudioSystem();
