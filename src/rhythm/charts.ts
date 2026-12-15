// ステージの譜面（fire-salesman-happy-life から移植。駅のホームの譜面は除いた）。曲を止めずに流し、合図が拍どおりに次々とやってくる「譜面型」。
// 1 小節を 16 文字（16 分音符）で書く。描画も音も使わない（テストできるように）。
//
// 文字の意味:
//   .  休み
//   x  叩く（新しい合図）           +  叩く（前の合図の続き。2 連打、3 連打など）
//   o  押さずに待つ（フェイント）
//   h  長押しの始まり              b  お辞儀の始まり（押して、角度の拍数ぶん伸ばし、拍で離す）
//   r  連打の始まり（太鼓の達人の黄色い音符。区間の中で何回でも叩く）
//   =  前の h / b / r を伸ばす（次の小節の頭から書けば、小節をまたいで伸ばせる）
import { ST, bonusAttempts, durations, lunchTopics, stages, type RoundType } from '../data';
import { STEPS_PER_BAR, STEPS_PER_BEAT, msAt, type Clock } from './conductor';

export type NoteKind = 'tap' | 'wait' | 'hold' | 'bow' | 'roll';
export type RhythmAccent = NoteKind | 'release' | 'pickup';

export interface Note {
  /** 始まりのステップ（カウントの小節の頭から数える） */
  step: number;
  /** 終わりのステップ（tap と wait は step と同じ。hold / bow は離す位置、roll は区間の終わり） */
  end: number;
  kind: NoteKind;
  /** 属する合図の番号 */
  cue: number;
}

/** 合図（絵の 1 場面。前の Round にあたる）。1 つ以上の音符を持つ */
export interface Cue {
  type: RoundType;
  word: string;
  /** 押してよいか（wait なら false） */
  go: boolean;
  /** 連打の回数、お辞儀の角度 */
  goal: number;
  /** 絵の場面番号（前のラウンド番号。main.ts の絵が slot として使う） */
  pose: number;
  /** 絵のまとまり（昼休みの場面の切り替えなど） */
  group: number;
  /** この合図が始まると珍事件 */
  twist: boolean;
  /** 昼休みの特別弁当 */
  special: boolean;
  /** 音符の番号 */
  notes: number[];
}

export interface Chart {
  stage: number;
  bpm: number;
  swing: number;
  /** 伴奏の並び。見本の小節では、次の本番と同じセクションを先に演奏する。 */
  sections: string[];
  /** 最初の裏拍を含むパターンを 1 小節先に聴かせる。ここに判定する音符は置かない。 */
  listen?: { bar: number; steps: number[] };
  notes: Note[];
  cues: Cue[];
}

export interface CueSpec {
  word?: string;
  type?: RoundType;
  goal?: number;
  pose?: number;
  group?: number;
  twist?: boolean;
  special?: boolean;
}

export interface ChartOptions {
  specialLunch: boolean;
  /** 乱数の種（トイレの扉が開く位置） */
  seed: number;
}

/** 譜面の組み立て */
export class ChartBuilder {
  readonly sections: string[] = ['count'];
  readonly notes: Note[] = [];
  readonly cues: Cue[] = [];
  constructor(
    private readonly stage: number,
    private readonly bpm: number,
    private readonly base: RoundType,
    private readonly swing = 0,
  ) {}

  /** 1 小節を足す。specs は新しい合図に順に割り当てる（足りなければくり返す） */
  bar(section: string, pattern: string, specs: CueSpec | CueSpec[] = {}): this {
    if (pattern.length !== STEPS_PER_BAR) throw new Error(`譜面は 16 文字: ${pattern}`);
    const list = Array.isArray(specs) ? specs : [specs];
    const barIndex = this.sections.length;
    this.sections.push(section);
    let k = 0;
    for (let i = 0; i < STEPS_PER_BAR; i++) {
      const ch = pattern[i]!;
      const step = barIndex * STEPS_PER_BAR + i;
      if (ch === '.') continue;
      if (ch === '=') {
        const last = this.notes[this.notes.length - 1];
        if (!last || (last.kind !== 'hold' && last.kind !== 'bow' && last.kind !== 'roll') || last.end !== step) throw new Error(`= の前に h / b / r がない: ${pattern}`);
        last.end = step + 1;
        continue;
      }
      if (ch === '+') {
        const cue = this.cues.length - 1;
        if (cue < 0) throw new Error('+ の前に合図がない');
        this.push({ step, end: step, kind: 'tap', cue });
        continue;
      }
      const kind: NoteKind | null = ch === 'x' ? 'tap' : ch === 'o' ? 'wait' : ch === 'h' ? 'hold' : ch === 'b' ? 'bow' : ch === 'r' ? 'roll' : null;
      if (!kind) throw new Error(`知らない文字 ${ch}: ${pattern}`);
      const spec = list[k++ % list.length] ?? {};
      const type: RoundType = spec.type ?? (kind === 'wait' ? 'choice' : kind === 'hold' ? 'hold' : kind === 'bow' ? 'bow' : kind === 'roll' ? 'mashRound' : this.base);
      const index = this.cues.length;
      this.cues.push({
        type,
        word: spec.word ?? '',
        go: kind !== 'wait',
        goal: spec.goal ?? (kind === 'roll' ? 6 : kind === 'bow' ? 45 : 0),
        pose: spec.pose ?? index,
        group: spec.group ?? 0,
        twist: !!spec.twist,
        special: !!spec.special,
        notes: [],
      });
      this.push({ step, end: kind === 'hold' || kind === 'bow' || kind === 'roll' ? step + 1 : step, kind, cue: index });
    }
    return this;
  }

  private push(n: Note): void {
    this.cues[n.cue]!.notes.push(this.notes.length);
    this.notes.push(n);
  }

  build(): Chart {
    const chart: Chart = { stage: this.stage, bpm: this.bpm, swing: this.swing, sections: [...this.sections, 'end'], notes: this.notes, cues: this.cues };
    const firstOffbeat = this.notes.find(note => note.kind === 'tap' && note.step % STEPS_PER_BEAT !== 0);
    if (!firstOffbeat) return chart;
    const bar = Math.floor(firstOffbeat.step / STEPS_PER_BAR);
    const from = bar * STEPS_PER_BAR;
    const to = from + STEPS_PER_BAR;
    // 小節をまたぐ長押しの途中には見本を挟まない。
    if (this.notes.some(note => note.step < from && note.end > from)) return chart;

    chart.listen = {
      bar,
      steps: this.notes.filter(note => note.kind === 'tap' && note.step >= from && note.step < to).map(note => note.step),
    };
    chart.notes = this.notes.map(note => note.step < from ? note : {
      ...note,
      step: note.step + STEPS_PER_BAR,
      end: note.end + STEPS_PER_BAR,
    });
    return chart;
  }
}

/** ステージの曲の BPM（音と判定で同じ値を使う） */
export const stageBpm = [160, 168, 120, 108, 116, 140, 136, 172, 150];
/** シャッフル（はね）のステージ */
export const stageSwing = [0, 0, 0, 1, 0, 0, 0, 0, 0];

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- ステージごとの譜面 ----------------------------------------------------------------
function alarm(): Chart {
  const [a, b, c, d] = stages[ST.alarm]!.words as [string, string, string, string];
  const morning = [{ word: a, pose: 0 }, { word: b, pose: 1 }, { word: c, pose: 2 }, { word: d, pose: 0 }];
  // 3〜4 の場面は針が逆回転する（二度寝の誘惑）
  const rewind = [{ word: '二度寝の誘惑！', pose: 3 }, { word: 'スヌーズ！', pose: 4 }];
  return new ChartBuilder(ST.alarm, stageBpm[ST.alarm]!, 'beat')
    .bar('A', 'x.......x.......', morning)
    .bar('A', 'x.......x.......', morning.slice(2))
    .bar('A', 'x...x...x.......', morning)
    .bar('A', 'x...x...x...x...', morning)
    .bar('B', 'x...x...x...x...', rewind)
    .bar('B', 'x...x.x.x...x.x.', rewind)
    .bar('B', 'x.x.x.x.x...x...', rewind)
    .bar('B', 'x...x...x.x.x...', rewind)
    .bar('C', 'x...x.+.x...x.+.', morning)
    .bar('C', 'x...x.+.x.+.x...', morning)
    .bar('C', 'x.+.x.+.x.+.x...', morning)
    .bar('C', 'x...x...x.+.+...', morning)
    .bar('D', 'r===============', { word: '巨大目覚ましを殴れ！', goal: 6, pose: 5, twist: true })
    .bar('E', 'x...............', { word: '止まれー！', pose: 0 })
    .build();
}

function dash(): Chart {
  const o = (word: string): CueSpec => ({ word });
  const [poo, yan, bike, banana, pigeon, cone] = stages[ST.dash]!.words.map(o) as [CueSpec, CueSpec, CueSpec, CueSpec, CueSpec, CueSpec];
  return new ChartBuilder(ST.dash, stageBpm[ST.dash]!, 'jump')
    .bar('A', 'x.......x.......', [poo, banana])
    .bar('A', 'x.......x.......', [cone, pigeon])
    .bar('A', 'x...x...x.......', [poo, banana, cone])
    .bar('A', 'x.......x.+.....', [pigeon, yan])
    .bar('B', 'x.+.....x.......', [yan, poo])
    .bar('B', '..x.....x.......', [bike, banana])
    .bar('B', 'x...x...x.+.....', [cone, pigeon, yan])
    .bar('B', '..x.....x...x...', [bike, poo, banana])
    .bar('C', 'x...x...x...x...', [poo, cone, pigeon, banana])
    .bar('C', 'x.+.x...x.+.x...', [yan, pigeon, yan, cone])
    .bar('C', 'x...x...x.x.x...', [banana, poo, pigeon, cone, poo])
    .bar('C', '..x...x.x.......', [bike, banana, cone])
    .bar('D', 'r===============', { word: '客先の椅子が逃げた！', goal: 10, twist: true })
    .bar('D', '================')
    .bar('E', 'x...............', banana)
    .build();
}

function train(): Chart {
  const w = stages[ST.train]!.words.map((word) => ({ word }));
  const gate = { word: '改札にタッチ！', type: 'beat' as const };
  return new ChartBuilder(ST.train, stageBpm[ST.train]!, 'hold')
    .bar('A', 'h=======........', w[0]!)
    .bar('A', 'h=======........', w[1]!)
    .bar('A', 'h===....h===....', [w[2]!, w[3]!])
    .bar('A', 'h===============', w[0]!)
    .bar('B', 'h===....h=======', [w[1]!, w[2]!])
    .bar('B', 'h===....h===....', [w[3]!, w[0]!])
    .bar('B', 'h===============', w[2]!)
    .bar('C', 'x.......x.......', gate)
    .bar('C', 'x...x...x.x.x...', gate)
    .bar('D', 'r===============', { word: '残高不足！ チャージ！', goal: 8, twist: true })
    .bar('E', 'x...............', gate)
    .build();
}

function bow(): Chart {
  const col = { word: '同僚', goal: 25 };
  const boss = { word: '部長', goal: 45 };
  const pres = { word: '社長', goal: 90 };
  const chair = { word: '会長', goal: 180, twist: true };
  const phone = { word: '電話中' };
  return new ChartBuilder(ST.bow, stageBpm[ST.bow]!, 'bow', stageSwing[ST.bow])
    .bar('A', 'b===....b===....', col)
    .bar('A', 'b=======o.......', [boss, phone])
    .bar('A', 'b===....b=======', [col, boss])
    .bar('A', 'o.......b===....', [phone, col])
    .bar('B', 'b===============', pres)
    .bar('B', 'o.......b=======', [phone, boss])
    .bar('B', 'b===============', chair)
    .bar('B', '========o.......', phone)
    .bar('C', 'b===....b===....', col)
    .bar('C', 'b===o...b===o...', [col, phone])
    .build();
}

function work(): Chart {
  const g = (group: number, word: string): CueSpec => ({ word, group, pose: group });
  const words = ['メンションの嵐', '承認依頼', '承認を送る', 'ミュートしたまま待つ', '仕様変更：新しいボタン', '金曜の本番反映は待つ'];
  const W = words.map((w, i) => g(i, w));
  return new ChartBuilder(ST.work, stageBpm[ST.work]!, 'beat')
    .bar('A', 'x..x..x...x.x...', W[0]!)
    .bar('A', 'x..x..x.x.x.....', W[0]!)
    .bar('A', 'x...x...x.x...x.', W[1]!)
    .bar('A', 'x.x...x.x.x...x.', W[1]!)
    .bar('B', '..x...x...x.x+..', W[2]!)
    .bar('B', 'o..o..o.........', W[3]!)
    .bar('B', 'x..x..x.x.x.x...', W[2]!)
    .bar('B', 'o...o...o...o...', W[3]!)
    .bar('C', 'x++.....x++.....', { ...W[4]!, twist: true })
    .bar('C', 'x++.....x++.x...', W[4]!)
    .bar('D', 'x...o...x...o...', [g(5, '承認を送る'), W[5]!])
    .bar('D', 'x.x.o...x.x.o...', [g(5, '承認を送る'), g(5, '承認を送る'), W[5]!])
    .bar('E', 'o...............', g(3, 'オンライン飲み会：ミュートのまま待つ'))
    .build();
}

function toilet(seed: number): Chart {
  const rnd = seeded(seed ^ 0x51ed);
  const b = new ChartBuilder(ST.toilet, stageBpm[ST.toilet]!, 'beat');
  const word = '緑の空室に滑り込め';
  // 最初の 2 小節は拍の頭。そのあとは裏拍に不規則に空く（前の扉から 2 拍以上あける）
  b.bar('A', 'x.......x.......', { word });
  b.bar('A', 'x...........x...', { word });
  let prev = 2 * STEPS_PER_BAR + 12;
  const spots = [2, 3, 6, 7, 10, 11, 14];
  for (let i = 0; i < 10; i++) {
    const barStart = (3 + i) * STEPS_PER_BAR;
    const ok = spots.filter((s) => barStart + s >= prev + 8);
    const s = ok[Math.floor(rnd() * ok.length)] ?? 14;
    prev = barStart + s;
    const pat = Array.from({ length: STEPS_PER_BAR }, (_, k) => (k === s ? 'x' : '.')).join('');
    b.bar(i < 5 ? 'B' : 'C', pat, { word: i === 1 ? '全個室が使用中…' : word, twist: i === 1 });
  }
  b.bar('E', 'x...............', { word: '滑り込め！' });
  return b.build();
}

function lunch(special: boolean): Chart {
  const g = (group: number): CueSpec => ({ word: lunchTopics[group] ?? '', group });
  const last: CueSpec = special ? { word: '光る瞬間に蓋を開ける', group: 5, special: true, twist: true } : g(5);
  const last2: CueSpec = special ? { ...last, twist: false } : g(5);
  return new ChartBuilder(ST.lunch, stageBpm[ST.lunch]!, 'beat')
    .bar('A', '..x...x...x...x.', g(0))
    .bar('A', '..x...x...x.x.x.', g(0))
    .bar('A', 'x.....x.x.....x.', g(1))
    .bar('A', 'x.....x.x...x...', g(1))
    .bar('B', 'o...o...o.o.o...', g(2))
    .bar('B', '..x...x.x.x...x.', g(3))
    .bar('B', '..x.x...x...x.x.', g(3))
    .bar('B', 'o.......o...o...', g(2))
    .bar('C', 'x.......x.......', g(4))
    .bar('C', 'x...x...x.......', g(4))
    .bar('C', 'x.+.+...x.+.+...', [last, last2])
    .bar('C', 'x.+.+...x.+.+...', last2)
    .bar('E', 'x...............', last2)
    .build();
}

function boss(): Chart {
  const w = stages[ST.boss]!.words;
  const a = w.slice(0, 4).map((word, i) => ({ word, pose: i }));
  const form = { word: '第二形態：最終確認フォーム', pose: 6 };
  const chat = { word: 'チャットへの返信は待つ！', pose: 9 };
  return new ChartBuilder(ST.boss, stageBpm[ST.boss]!, 'boss')
    .bar('A', 'x...x...x...x...', a)
    .bar('A', 'x...x...x.x.x...', a)
    .bar('A', 'x.x.x...x.x.x...', a)
    .bar('A', 'x..x..x.x..x..x.', a)
    .bar('C', 'x...x...x...x...', [{ ...form, twist: true }, form])
    .bar('C', 'x..x..x.x..x..x.', form)
    .bar('C', 'x.x.x.x.x.x.x...', form)
    .bar('D', 'o...x...o...x...', [chat, form])
    .bar('D', 'o.o.x...o...x.x.', [chat, chat, form, chat, form])
    .bar('E', 'r===============', { word: '最終確認フォームを押し返せ！', goal: 8, pose: 11 })
    .bar('E', 'x...............', { word: w[4] ?? '定時退社拳！', pose: 11 })
    .build();
}

function extra(): Chart {
  const [bag, crow, step, truck, , depot] = stages[ST.extra]!.words.map((word) => ({ word })) as CueSpec[];
  const recycle = { word: '資源ゴミ！ 捨てるな！' };
  return new ChartBuilder(ST.extra, stageBpm[ST.extra]!, 'jump')
    .bar('A', 'x.......x.......', [bag!, crow!])
    .bar('A', 'x...x...x.......', [step!, truck!, bag!])
    .bar('B', 'x...o...x...o...', [bag!, recycle])
    .bar('B', 'o...x...x...o...', [recycle, crow!, step!, recycle])
    .bar('C', 'x...x...x.x.x...', [bag!, crow!, step!, truck!, bag!])
    .bar('C', 'x.x.x...x...x...', [crow!, bag!, step!, truck!, crow!])
    .bar('E', 'x...............', depot!)
    .build();
}

/** stage の譜面。トイレは seed で扉の位置が決まり、昼休みは specialLunch で最後の場面の文言が変わる（音符の数は変わらない） */
export function chartFor(stage: number, o: ChartOptions): Chart {
  switch (stage) {
    case ST.alarm:
      return alarm();
    case ST.dash:
      return dash();
    case ST.train:
      return train();
    case ST.bow:
      return bow();
    case ST.work:
      return work();
    case ST.toilet:
      return toilet(o.seed);
    case ST.lunch:
      return lunch(o.specialLunch);
    case ST.boss:
      return boss();
    default:
      return extra();
  }
}

const plain: ChartOptions = { specialLunch: false, seed: 1 };
const counts: number[] = [];
/** 判定する音符の数（クリアに必要な成功数の計算に使う。乱数の種や特別弁当では変わらない） */
export function noteCount(stage: number): number {
  return (counts[stage] ??= chartFor(stage, plain).notes.length);
}
/** 譜面の時計（origin はステージの頭からの ms） */
export function chartClock(chart: Chart, origin: number): Clock {
  return { bpm: chart.bpm, swing: chart.swing, origin };
}
/** カウントの前に置く余白（ms）。音の準備と、シーンに入ってすぐの取りこぼしを防ぐ */
export const LEAD_MS = 400;
/** ステージ全体の長さ（ms）。締めの小節の半分まで */
export function chartDurationMs(chart: Chart): number {
  const endBar = chart.sections.length - (chart.listen ? 0 : 1);
  return msAt(chartClock(chart, LEAD_MS), endBar * STEPS_PER_BAR + 8);
}
/** ステージ紹介の見本に使う合図（pose が一致する最初の合図） */
export function demoCue(chart: Chart, pose: number): Cue {
  return chart.cues.find((c) => c.pose === pose) ?? chart.cues[0]!;
}

/** ゴミ出しをもう一度遊ぶのにかかる時間の見込み（ms） */
export function extraReplayMs(): number {
  return chartDurationMs(chartFor(ST.extra, plain)) + 500;
}
/**
 * 1 回のプレイ時間の上限（ms）。本編 9 ステージ、ゴミ出しを最大回数、エンディングの合計に 20 秒の余裕を足す。
 * 譜面を長くしても、この値が自動で追いつく。ゴミ出しの再挑戦は、エンディングまでこの時間に収まるときだけ許す
 */
export const playBudgetMs = (() => {
  let total = 20000 + durations.reduce((t, d) => t + d, 0);
  for (let s = 0; s < ST.extra; s++) total += chartDurationMs(chartFor(s, plain));
  return total + extraReplayMs() * (bonusAttempts + 1);
})();
