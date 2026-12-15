// Web Audio の時間（秒）と performance.now() の時間（ms）を、出力デバイスの時刻で対応づける。
const START_LEAD_SECONDS = 0.055;
// ステージの曲と合図は固定の先読み遅延を持つ DynamicsCompressorNode を通る。
const COMPRESSOR_DELAY_SECONDS = 0.006;

function outputTime(ctx: AudioContext, now: number): number {
  const { contextTime = NaN, performanceTime = NaN } = ctx.getOutputTimestamp?.() ?? {};
  if (Number.isFinite(contextTime) && contextTime >= 0 && Number.isFinite(performanceTime) && performanceTime > 0) {
    return contextTime + (now - performanceTime) / 1000;
  }
  const base = Number.isFinite(ctx.baseLatency) ? ctx.baseLatency : 0;
  const output = Number.isFinite(ctx.outputLatency) ? ctx.outputLatency : 0;
  return ctx.currentTime - base - output;
}

export class StageTransport {
  /** 譜面の 0 ms に対応する音声の予約時刻。再生中は固定する。 */
  audioZero: number | null = null;
  startPosition = 0;
  private position = 0;
  private sampledAt = 0;
  private startedAt = 0;
  private rawPosition = 0;

  constructor(private readonly offsetMs: number) {}

  start(ctx: AudioContext | null, position: number, now: number): void {
    this.audioZero = ctx?.state === 'running'
      ? ctx.currentTime + START_LEAD_SECONDS + Math.max(0, -this.offsetMs) / 1000 - position / 1000
      : null;
    this.startPosition = this.position = this.rawPosition = position;
    this.startedAt = this.sampledAt = now;
  }

  update(ctx: AudioContext | null, now: number): number {
    const elapsed = Math.max(0, now - this.sampledAt);
    if (ctx?.state === 'running') {
      const presented = outputTime(ctx, now) - COMPRESSOR_DELAY_SECONDS - this.offsetMs / 1000;
      // 音声が途中から使える場合は、その時点の譜面位置から曲を合流させる。
      this.audioZero ??= presented - (this.position + elapsed) / 1000;
      this.rawPosition = (presented - this.audioZero) * 1000;
    } else {
      this.audioZero = null;
      this.rawPosition = this.position + elapsed;
    }
    this.sampledAt = now;
    // 出力時刻の推定に揺れがあっても、表示と状態は逆戻りさせない。
    this.position = Math.max(this.position, this.rawPosition);
    return this.position;
  }

  inputAt(at: number, now: number): number {
    // 古い実装の epoch ベースのイベント時刻や、無効な時刻は受信時刻に戻す。
    const time = Number.isFinite(at) && at > 0 && at <= now ? at : now;
    return Math.max(this.startPosition, this.rawPosition + Math.max(this.startedAt, time) - this.sampledAt);
  }
}
