// 曲の譜面（fire-salesman-happy-life から移植）。すべて WebAudio で合成するバンドサウンド（audio/band.ts が鳴らす）。
// 1 小節は 16 文字（16 分音符）。ステージの曲は、譜面（rhythm/charts.ts）の小節ごとのセクション名に合わせて鳴る。
//
// ドラム   k: x キック / s: x スネア、g ゴースト / h: x クローズ、o オープン / c: x シンバル / t: h m l タム
// ベース   r 根音、t 3 度、f 5 度、S 6 度、s 7 度、o 1 オクターブ上、- 伸ばす、. 休み
// 伴奏     X 鳴らす（- で伸ばす）、x ミュートした短い音（ギターのブリッジミュート、カッティングの「チャッ」）
// メロディ 1 小節を 4 / 8 / 16 個の音名（C5、F#4、Bb4）で書く。- は前の音を伸ばす、. は休み

export type CompVoice = 'dist' | 'clean' | 'brass' | 'keys';
export type LeadVoice = 'gtr' | 'surf' | 'brass' | 'bell';

export interface Drums {
  k: string;
  s: string;
  h: string;
  c?: string;
  t?: string;
}

export interface Section {
  /** 小節ごとのコード（くり返す） */
  chords: string[];
  drums: Drums;
  bass: string;
  comp: string;
  /** 2 つ目の伴奏（Song.layer の音色） */
  layer?: string;
  /** 小節ごとのメロディ（くり返す） */
  melody?: string[];
  /** このセクションだけメロディの音色を変える */
  lead?: LeadVoice;
  /** セクションの最後の小節で、オカズ（フィル）を入れるか（既定は入れる） */
  fill?: boolean;
}

export interface Song {
  bpm: number;
  /** はね（0 まっすぐ、1 シャッフル） */
  swing: number;
  comp: CompVoice;
  layer?: CompVoice;
  lead: LeadVoice;
  sections: Record<string, Section>;
  /** ループする曲の小節ごとのセクション名（ステージの曲は譜面の並びを使う） */
  form: string[];
  /** 締めの一打のコード */
  end: string;
}

// --- 音名とコード ------------------------------------------------------------------
const PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** 'C5'、'F#4'、'Bb3' → MIDI ノート番号（C4 = 60）。読めなければ -1 */
export function midiOf(name: string): number {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) return -1;
  return PC[m[1]!]! + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + (Number(m[3]) + 1) * 12;
}

export interface Chord {
  /** 根音の音名のクラス（0〜11） */
  pc: number;
  /** 根音からの半音（3 度、5 度、7 度） */
  tones: number[];
  third: number;
  seventh: number;
}
/** 'C'、'Am'、'F#m'、'Bb'、'E5'（パワーコード）、'G7'、'Am7'、'Fmaj7' */
export function parseChord(name: string): Chord {
  const m = /^([A-G])([#b]?)(m(?!aj))?(maj7|7|5)?$/.exec(name);
  if (!m) throw new Error(`コードが読めない: ${name}`);
  const pc = (PC[m[1]!]! + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
  const power = m[4] === '5';
  const third = power ? 7 : m[3] ? 3 : 4;
  const seventh = m[4] === '7' ? 10 : m[4] === 'maj7' ? 11 : -1;
  const tones = power ? [0, 7] : [0, third, 7];
  if (seventh > 0) tones.push(seventh);
  return { pc, tones, third, seventh: seventh > 0 ? seventh : 10 };
}

// --- よく使う刻み -------------------------------------------------------------------
const H8 = 'x.x.x.x.x.x.x.x.';
const H16 = 'xxxxxxxxxxxxxxxx';
const HQ = 'x...x...x...x...';
const OPENQ = 'o...o...o...o...';
const OFF8 = '..x...x...x...x.';
const NONE = '................';
const BACK = '....x.......x...';
const ROCK_K = 'x.......x.x.....';
const PUNK_K = 'x.....x.x.....x.';
const FOUR = 'x...x...x...x...';
const K8 = 'x.x.x.x.x.x.x.x.';
const B8 = 'r.r.r.r.r.r.r.r.';
const B8O = 'r.r.o.r.r.r.o.r.';
const BOOGIE = 'r.f.S.f.r.f.S.f.';
const CHUG8 = 'x.x.x.x.x.x.x.x.';
const CHUG16 = 'xxxxxxxxxxxxxxxx';
const STRUM8 = 'X-X-X-X-X-X-X-X-';
const HALF = 'X-------X-------';
const DRIVE = 'X-x.x.x.X-x.x.x.';
const WHOLE = 'X---------------';

/** 8 個ずつのトレモロ（同じ音の 16 分の連打）のメロディ */
function trem(a: string, b = a): string {
  return `${`${a} `.repeat(8)}${`${b} `.repeat(8)}`.trim();
}

// --- ステージの曲 -------------------------------------------------------------------
/** 07:00 目覚まし: ポップパンク（ハ長調、160） */
const alarm: Song = {
  bpm: 160,
  swing: 0,
  comp: 'dist',
  lead: 'gtr',
  end: 'C',
  form: [],
  sections: {
    A: { chords: ['C', 'G', 'Am', 'F'], drums: { k: PUNK_K, s: BACK, h: H8 }, bass: B8, comp: CHUG8 },
    B: {
      chords: ['F', 'G', 'Em', 'Am'],
      drums: { k: PUNK_K, s: BACK, h: H8 },
      bass: B8O,
      comp: DRIVE,
      melody: ['A5 - G5 - F5 - E5 -', 'D5 - E5 - G5 - - .', 'G5 - F5 - E5 - D5 -', 'C5 - B4 - C5 - - .'],
    },
    C: {
      chords: ['C', 'G', 'Am', 'F'],
      drums: { k: FOUR, s: BACK, h: OPENQ },
      bass: B8,
      comp: STRUM8,
      melody: ['E5 - E5 - G5 - E5 D5', 'D5 - D5 - B4 - G4 -', 'C5 - C5 - E5 - A5 -', 'G5 - F5 - E5 - D5 -'],
    },
    D: { chords: ['G'], drums: { k: K8, s: BACK, h: H16 }, bass: B8, comp: CHUG16 },
    E: { chords: ['G'], drums: { k: 'x...............', s: NONE, h: NONE, c: 'x...............' }, bass: 'r-----..r.r.r.r.', comp: 'X-----..x.x.x.x.', fill: false },
  },
};

/** 08:15 駅まで猛ダッシュ: 2 ビートのパンク（ニ短調、168） */
const dash: Song = {
  bpm: 168,
  swing: 0,
  comp: 'dist',
  lead: 'gtr',
  end: 'Dm',
  form: [],
  sections: {
    A: {
      chords: ['Dm', 'Bb', 'F', 'C'],
      drums: { k: FOUR, s: OFF8, h: H8 },
      bass: B8,
      comp: STRUM8,
      melody: ['D5 - F5 - A5 - F5 -', 'Bb4 - D5 - F5 - D5 -', 'C5 - F5 - A5 - C6 -', 'G5 - E5 - C5 - E5 -'],
    },
    B: { chords: ['Gm', 'Bb', 'Dm', 'C'], drums: { k: FOUR, s: BACK, h: H8 }, bass: B8, comp: CHUG8 },
    C: {
      chords: ['Dm', 'Bb', 'F', 'C'],
      drums: { k: FOUR, s: OFF8, h: OPENQ },
      bass: B8O,
      comp: STRUM8,
      melody: ['A5 - - - F5 - D5 -', 'D6 - - - Bb5 - F5 -', 'C6 - - - A5 - F5 -', 'G5 - A5 - Bb5 - C6 -'],
    },
    D: { chords: ['Bb', 'C'], drums: { k: K8, s: OFF8, h: H16 }, bass: B8, comp: CHUG16 },
    E: { chords: ['A'], drums: { k: FOUR, s: BACK, h: H8, c: 'x...............' }, bass: 'r...r...r...r...', comp: 'X---X---X---X---', fill: false },
  },
};

/** 08:30 満員電車: ハーフタイムの重いロック（ホ短調、120） */
const train: Song = {
  bpm: 120,
  swing: 0,
  comp: 'dist',
  lead: 'gtr',
  end: 'Em',
  form: [],
  sections: {
    A: {
      chords: ['E5', 'C5', 'D5', 'B5'],
      drums: { k: 'x.......x.....x.', s: '........x.......', h: H8 },
      bass: 'r-------r.....r.',
      comp: 'X---------x.x.x.',
      melody: ['B4 - - - G4 - - -', 'E4 - - - - - . .', 'F#4 - - - A4 - - -', 'D#4 - - - F#4 - B4 -'],
    },
    B: { chords: ['E5', 'G5', 'C5', 'B5'], drums: { k: 'x.x.....x.....x.', s: '........x.......', h: OPENQ }, bass: 'r-r.....r-....r.', comp: HALF },
    C: { chords: ['Am', 'B'], drums: { k: FOUR, s: BACK, h: H8 }, bass: B8, comp: CHUG8 },
    D: { chords: ['B5'], drums: { k: K8, s: BACK, h: H16 }, bass: B8, comp: CHUG16 },
    E: { chords: ['B'], drums: { k: 'x...............', s: NONE, h: NONE, c: 'x...............' }, bass: 'r-----..r.r.r.r.', comp: 'X-----..x.x.x.x.', fill: false },
  },
};

/** 09:00 お辞儀: シャッフルのブルースロック（ヘ長調、108） */
const bow: Song = {
  bpm: 108,
  swing: 1,
  comp: 'dist',
  lead: 'gtr',
  end: 'F',
  form: [],
  sections: {
    A: {
      chords: ['F', 'Bb', 'F', 'C'],
      drums: { k: 'x.......x.......', s: BACK, h: H8 },
      bass: BOOGIE,
      comp: 'X-..X-..X-..X-..',
      melody: ['F5 - Ab5 F5 C5 - . .', 'Bb4 - C5 - Eb5 - C5 -', 'F5 - Ab5 Bb5 C6 - . .', 'Bb5 - Ab5 - F5 - - .'],
    },
    B: { chords: ['Bb', 'Bb', 'F', 'F'], drums: { k: 'x.......x.x.....', s: BACK, h: OPENQ }, bass: BOOGIE, comp: 'X---X---X---X-x.' },
    C: {
      chords: ['C', 'Bb', 'F', 'C'],
      drums: { k: 'x...x...x...x...', s: BACK, h: H8 },
      bass: BOOGIE,
      comp: 'X-..X-..X-..X-..',
      melody: ['C6 - - Bb5 Ab5 - F5 -', 'D5 - F5 - Ab5 - - .'],
    },
  },
};

/** 10:00 仕事: ファンク（イ短調、116。16 分） */
const work: Song = {
  bpm: 116,
  swing: 0,
  comp: 'clean',
  layer: 'brass',
  lead: 'brass',
  end: 'Am7',
  form: [],
  sections: {
    A: { chords: ['Am7', 'D7'], drums: { k: 'x.....x...x.....', s: '....x..g.g..x...', h: H16 }, bass: 'r..r..o.r..f.r.o', comp: 'X..x..X.x.X..x..', layer: 'X-..............' },
    B: { chords: ['Dm7', 'G7'], drums: { k: 'x..x..x...x.....', s: '....x..g.g..x..g', h: H16 }, bass: 'r..r..o.r..f.r..', comp: '.xX..xX..xX..xX.' },
    C: {
      chords: ['Fmaj7', 'E7'],
      drums: { k: 'x.....x.x.....x.', s: BACK, h: H8, c: 'x...............' },
      bass: 'r.r.o.r.r.r.o.r.',
      comp: 'X-..X-..X-..X-..',
      melody: ['A5 - . A5 C6 - A5 .', 'G#5 - . E5 - . . .'],
    },
    D: { chords: ['Am7', 'D7'], drums: { k: 'x.....x...x.....', s: '....x..g.g..x...', h: H16 }, bass: 'r..r..o.r..f.r.o', comp: 'X..x..X.x.X..x..', layer: '......X-......X-' },
    E: { chords: ['E7'], drums: { k: 'x...............', s: NONE, h: NONE, c: 'x...............' }, bass: 'r-------........', comp: 'X-------........', layer: 'X-------........', fill: false },
  },
};

/** 11:45 トイレ: サーフロック風のサスペンス（ハ短調、140） */
const toilet: Song = {
  bpm: 140,
  swing: 0,
  comp: 'clean',
  lead: 'surf',
  end: 'Cm',
  form: [],
  sections: {
    A: { chords: ['Cm', 'Cm', 'Ab', 'G'], drums: { k: 'x.......x.......', s: BACK, h: H8 }, bass: 'r..r..r.f..f..f.', comp: 'X---..X-X---..X-' },
    B: {
      chords: ['Cm', 'Bb', 'Ab', 'G'],
      drums: { k: 'x..x....x..x....', s: BACK, h: H8, t: '..............ml' },
      bass: 'r..r..r.f..f..f.',
      comp: 'X---..X-X---..X-',
      melody: [trem('C5', 'Eb5'), trem('D5', 'Bb4'), trem('C5', 'Ab4'), trem('B4', 'D5')],
    },
    C: {
      chords: ['Fm', 'Cm', 'Ab', 'G'],
      drums: { k: FOUR, s: BACK, h: OPENQ },
      bass: B8,
      comp: STRUM8,
      melody: [trem('F5', 'Ab5'), trem('G5', 'Eb5'), trem('Eb5', 'C5'), trem('D5', 'B4')],
    },
    E: { chords: ['G'], drums: { k: 'x...............', s: NONE, h: NONE, c: 'x...............' }, bass: 'r-----..r.r.r.r.', comp: 'X-----..x.x.x.x.', fill: false },
  },
};

/** 12:00 昼休み: スカ（変ロ長調、136。裏打ち） */
const lunch: Song = {
  bpm: 136,
  swing: 0,
  comp: 'clean',
  layer: 'brass',
  lead: 'brass',
  end: 'Bb',
  form: [],
  sections: {
    A: {
      chords: ['Bb', 'Eb', 'F', 'Bb'],
      drums: { k: 'x.......x.......', s: BACK, h: OFF8 },
      bass: 'r...t...f...t...',
      comp: '..X...X...X...X.',
      melody: ['D5 - F5 - Bb5 - F5 -', 'G5 - Bb5 - Eb6 - Bb5 -', 'C6 - A5 - F5 - A5 -', 'Bb5 - - - . . . .'],
    },
    B: { chords: ['Gm', 'Eb', 'F', 'F'], drums: { k: 'x.......x.......', s: BACK, h: OFF8 }, bass: 'r...t...f...t...', comp: '..X...X...X...X.', layer: 'X.....X.........' },
    C: {
      chords: ['Bb', 'Gm', 'Eb', 'F'],
      drums: { k: FOUR, s: BACK, h: OFF8 },
      bass: 'r.o.r.o.r.o.r.o.',
      comp: '..X...X...X...X.',
      melody: ['F5 - Bb5 - D6 - C6 Bb5', 'G5 - Bb5 - D6 - - -', 'Eb6 - D6 - C6 - Bb5 -', 'A5 - C6 - F6 - - -'],
    },
    E: { chords: ['F'], drums: { k: 'x...............', s: NONE, h: NONE, c: 'x...............' }, bass: 'r-----..r.r.r.r.', comp: '..X...X.........', layer: 'X-----..X.X.X.X.', fill: false },
  },
};

/** 18:00 残業魔王: メタル（イ短調、172。ツーバス） */
const boss: Song = {
  bpm: 172,
  swing: 0,
  comp: 'dist',
  lead: 'gtr',
  end: 'A5',
  form: [],
  sections: {
    A: {
      chords: ['Am', 'F', 'G', 'E'],
      drums: { k: K8, s: BACK, h: HQ },
      bass: 'r.rrr.rrr.rrr.rr',
      comp: 'X-xxX-xxX-xxX-xx',
      melody: ['A5 - C6 - B5 - A5 -', 'F5 - A5 - C6 - - -', 'G5 - B5 - D6 - B5 -', 'G#5 - B5 - E6 - - -'],
    },
    C: { chords: ['A5', 'Bb5'], drums: { k: H16, s: BACK, h: NONE, c: 'x.......x.......' }, bass: 'rrrrrrrrrrrrrrrr', comp: CHUG16 },
    D: { chords: ['F', 'G'], drums: { k: K8, s: BACK, h: H8 }, bass: B8, comp: 'X---X---X---X---' },
    E: { chords: ['E5', 'E5'], drums: { k: H16, s: BACK, h: NONE, c: 'x...x...x...x...' }, bass: 'rrrrrrrrrrrrrrrr', comp: CHUG16 },
  },
};

/** 23:59 ゴミ出し: ポップパンクのアンセム（ニ長調、150） */
const extra: Song = {
  bpm: 150,
  swing: 0,
  comp: 'dist',
  lead: 'gtr',
  end: 'D',
  form: [],
  sections: {
    A: {
      chords: ['D', 'A', 'Bm', 'G'],
      drums: { k: ROCK_K, s: BACK, h: H8 },
      bass: B8,
      comp: HALF,
      melody: ['F#5 - - - A5 - F#5 -', 'E5 - - - C#5 - A4 -', 'D5 - F#5 - B5 - A5 -', 'G5 - - - . . . .'],
    },
    B: { chords: ['G', 'D', 'A', 'A'], drums: { k: PUNK_K, s: BACK, h: H8 }, bass: B8O, comp: DRIVE },
    C: {
      chords: ['D', 'A', 'G', 'D'],
      drums: { k: FOUR, s: BACK, h: OPENQ },
      bass: B8,
      comp: STRUM8,
      melody: ['A5 - - - F#5 - D5 -', 'C#6 - - - A5 - E5 -', 'B5 - - - G5 - D5 -', 'A5 - F#5 - D5 - - -'],
    },
    E: { chords: ['A'], drums: { k: 'x...............', s: NONE, h: NONE, c: 'x...............' }, bass: 'r-----..r.r.r.r.', comp: 'X-----..x.x.x.x.', fill: false },
  },
};

// --- メニューまわりの曲（ループ） -------------------------------------------------------------
const rep = (name: string, n: number): string[] => Array.from({ length: n }, () => name);

/** タイトル: J-ROCK のアンセム（ト長調、140） */
const title: Song = {
  bpm: 140,
  swing: 0,
  comp: 'dist',
  lead: 'gtr',
  end: 'G',
  form: [...rep('A', 4), ...rep('B', 4), ...rep('C', 4)],
  sections: {
    A: {
      chords: ['G', 'D', 'Em', 'C'],
      drums: { k: ROCK_K, s: BACK, h: H8 },
      bass: B8,
      comp: 'X-------x.x.x.x.',
      melody: ['B5 - D6 - B5 - A5 G5', 'A5 - - - F#5 - D5 -', 'G5 - B5 - E6 - D6 B5', 'C6 - - - B5 - A5 -'],
    },
    B: {
      chords: ['C', 'D', 'Bm', 'Em'],
      drums: { k: PUNK_K, s: BACK, h: H8 },
      bass: B8O,
      comp: DRIVE,
      melody: ['E5 - G5 - C6 - B5 -', 'A5 - F#5 - D5 - - -', 'D5 - F#5 - B5 - A5 -', 'G5 - - - . . . .'],
    },
    C: {
      chords: ['G', 'D', 'Em', 'C'],
      drums: { k: FOUR, s: BACK, h: OPENQ },
      bass: B8,
      comp: STRUM8,
      melody: ['D6 - - - B5 - G5 -', 'A5 - - - F#5 - D5 -', 'E5 - G5 - B5 - D6 -', 'C6 - B5 - A5 - G5 -'],
    },
  },
};

/** メニュー、ステージ紹介、結果、図鑑: 軽いシャッフルのロック（ハ長調、110） */
const menu: Song = {
  bpm: 110,
  swing: 1,
  comp: 'clean',
  layer: 'keys',
  lead: 'bell',
  end: 'C',
  form: [...rep('A', 4), ...rep('B', 4)],
  sections: {
    A: {
      chords: ['C', 'F', 'C', 'G'],
      drums: { k: 'x.......x.......', s: BACK, h: H8 },
      bass: BOOGIE,
      comp: 'X-.xX-.xX-.xX-.x',
      melody: ['E5 - - - G5 - - -', 'A5 - - - G5 - E5 -', 'G5 - - - E5 - C5 -', 'D5 - - - - - . .'],
    },
    B: {
      chords: ['F', 'F', 'C', 'G'],
      drums: { k: 'x.......x.x.....', s: BACK, h: H8 },
      bass: BOOGIE,
      comp: 'X-.xX-.xX-.xX-.x',
      layer: 'X---------------',
      melody: ['A5 - C6 - A5 - F5 -', 'G5 - - - F5 - - -', 'E5 - G5 - C6 - G5 -', 'D5 - E5 - G5 - - -'],
    },
  },
};

/** エンディング: ロックバラード（ハ長調、84） */
const ending: Song = {
  bpm: 84,
  swing: 0,
  comp: 'keys',
  layer: 'clean',
  lead: 'gtr',
  end: 'C',
  form: [...rep('A', 4), ...rep('B', 4)],
  sections: {
    A: {
      chords: ['C', 'G', 'Am', 'F'],
      drums: { k: 'x.......x.x.....', s: BACK, h: H8 },
      bass: 'r-------r---f---',
      comp: WHOLE,
      layer: '..x...x...x...x.',
      melody: ['E5 - - - D5 - C5 -', 'D5 - - - - - G4 -', 'C5 - - - E5 - A5 -', 'G5 - - - F5 - E5 -'],
      fill: false,
    },
    B: {
      chords: ['F', 'G', 'Em', 'Am'],
      drums: { k: 'x.......x.x.....', s: BACK, h: OPENQ },
      bass: 'r-------r---f---',
      comp: WHOLE,
      layer: 'X-------X-------',
      melody: ['A5 - - - G5 - F5 -', 'D5 - - - - - . .', 'G5 - - - E5 - C5 -', 'E5 - - - - - . .'],
    },
  },
};

/** 失敗（ライフ −1、負けのエンディング）: スローブルース（イ、72） */
const fail: Song = {
  bpm: 72,
  swing: 1,
  comp: 'keys',
  layer: 'clean',
  lead: 'gtr',
  end: 'A7',
  form: rep('A', 12),
  sections: {
    A: {
      chords: ['A7', 'D7', 'A7', 'A7', 'D7', 'D7', 'A7', 'A7', 'E7', 'D7', 'A7', 'E7'],
      drums: { k: 'x.......x.......', s: BACK, h: H8 },
      bass: 'r...t...f...S...',
      comp: 'X-------X-------',
      layer: '..x...x...x...x.',
      melody: ['E5 - C5 - A4 - - -', 'G4 - A4 - - - . .', '. . C5 D5 Eb5 - E5 -', 'A4 - - - . . . .'],
      fill: false,
    },
  },
};

export const SONGS = { alarm, dash, train, bow, work, toilet, lunch, boss, extra, title, menu, ending, fail } as const;
export type SongName = keyof typeof SONGS;

/** ステージの曲（data.ts の ST と同じ並び） */
export const stageSongs: readonly Song[] = [alarm, dash, train, bow, work, toilet, lunch, boss, extra];
