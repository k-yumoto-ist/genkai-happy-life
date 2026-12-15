// ステージ、珍事件、エンディング、難易度の定義。
// 譜面は rhythm/charts.ts、曲は audio/songs.ts（fire-salesman-happy-life から移植した譜面型のリズム）

export type StageType = 'beat' | 'jump' | 'hold' | 'choice' | 'boss';
export type RoundType = StageType | 'mashRound' | 'bow';

/** ステージの番号（読みやすさのための名前） */
export const ST = { alarm: 0, dash: 1, train: 2, bow: 3, work: 4, toilet: 5, lunch: 6, boss: 7, extra: 8 } as const;

export interface Stage {
  time: string;
  name: string;
  /** 叩く合図の絵の種類（譜面の x の既定） */
  type: StageType;
  words: string[];
}

export interface Difficulty {
  label: string;
  /** クリアに必要な成功の割合（音符の数に対して） */
  clearRate: number;
  /** 裏拍から始まるフレーズや 16 分音符を含む譜面を使う */
  advancedRhythm: boolean;
  /** 判定の幅の倍率（標準 ±110ms） */
  windowScale: number;
  /** 連打の回数の上乗せ */
  mashExtra: number;
  /** お辞儀を離す幅（標準 27。27 で判定の幅の 1.3 倍） */
  bowTolerance: number;
  /** 判定の帯に音符の流れるレーンを出す（標準だけ） */
  lane: boolean;
}

export interface Ending {
  life: number;
  title: string;
  /** {name} は主人公の名前に置き換える */
  line: string;
  joke: string;
}

export const defaultPlayerName = '限界サラリーマン';
export const nameLimit = 16;

export const stages: Stage[] = [
  { time: '07:00', name: '目覚まし時計との死闘', type: 'beat', words: ['起床！', '歯磨き！', '着替え！', 'いってきます！'] },
  { time: '08:15', name: '駅まで猛ダッシュ', type: 'jump', words: ['うんち', 'ヤンキー', '自転車', 'バナナ', '巨大ハト', '工事中コーン'] },
  { time: '08:30', name: '満員電車ファイター', type: 'hold', words: ['巨大リュック', '急ブレーキ', 'おじさんの圧', '回送!?'] },
  { time: '09:00', name: '究極のお辞儀', type: 'choice', words: ['同僚', '部長', '社長', '会長', '電話中'] },
  { time: '10:00', name: '仕事をしてはいけない！？', type: 'beat', words: ['メンションの嵐', '承認依頼', '承認を送る', 'ミュートしたまま待つ', '仕様変更：新しいボタン', '金曜の本番反映は待つ'] },
  { time: '11:45', name: 'トイレ無限回廊', type: 'beat', words: [] },
  { time: '12:00', name: 'サラリーマンの昼休み', type: 'beat', words: [] },
  { time: '18:00', name: '残業魔王・最終決戦', type: 'boss', words: ['今日中に！', '明日の朝まで！', 'ちょっと会議！', '顧客が激怒！', '定時退社拳！'] },
  { time: '23:59', name: '真・最終ミッション ゴミ出し', type: 'jump', words: ['ゴミ袋', 'カラス', '段差', '収集車', 'ゴミ袋', '集積所'] },
];

/** ステージ開始前に出す [目的, 操作] */
export const stageHints: [string, string][] = [
  ['筋肉目覚ましを迎え撃て', '拍に合わせてタップ → 最後は連打'],
  ['通勤を突破し、客先の椅子を捕まえろ', 'タップでジャンプ・ヤンキーは 2 連打 → 連打'],
  ['押しつぶされる前に踏ん張れ', '拍で押して、帯の終わりまで長押し → 改札をタップ'],
  ['相手に合わせて角度を決めろ', '拍で押して、偉い人ほど長く伸ばし、拍で離す'],
  ['未読・承認・会議をさばけ', 'ウラのリズムでタップ・赤は待つ・3 連打'],
  ['ひとつだけ空く個室に滑り込め', '「コッ」の 1 拍あと、空いた瞬間にタップ'],
  ['行列と席取りを切り抜けろ', '裏拍でタップ・上司の誘いは待つ'],
  ['赤い監視画面から残業魔王が迫る', '速いリズムで反撃・チャットは待つ → 連打'],
  ['家より大きなゴミ袋を運べ', 'タップでジャンプ・資源ゴミは待つ'],
];

/** ステージ紹介の画面で見せる場面（譜面の合図の pose） */
export const introPoses = [0, 0, 0, 0, 0, 0, 0, 6, 0];

export const lunchTopics = ['レジが空く瞬間', 'レンジが空く瞬間', '上司の誘いを待つ', '空いた席にダッシュ', '寝落ちの前に起きる', '寝落ちの前に起きる'];

const lateIncidentNames = ['87年後に起床', '電車の勝利ポーズ', '人間ICカード・残高不足', '社内ニュース速報', 'PCが退職届を提出', '歴史の教科書に掲載', '昼休みが溶けた', 'オフィスが新居になる', 'カラスにゴミを返された'];
const lateIncidentLines = ['目覚まし「もう定年です。」', '電車「WINNER！」', '駅員「チャージしてください。」', 'ニュース速報：挨拶事故発生。', 'PC「お世話になりました。」', '日本史：トイレの乱。', '昼休み終了。気づけばもう午後の会議。', '上司「新婚祝いにデスクを２つ。」', '妻「やり直し！」'];

/** [名前, 説明]。0〜8 はステージ中の珍事件、9 は筋肉事故、10〜17 はステージ失敗、18 はゴミ出し失敗 */
export const incidents: [string, string][] = [
  ['目覚ましの反乱', '目覚まし時計が巨大化し、労働契約を要求した。'],
  ['逃げる客先の椅子', '座ろうとすると、椅子がオフィスごと走り出す。'],
  ['人間ICカード', 'ピッ。残高不足です。'],
  ['お辞儀の限界突破', '180度のお辞儀。もはや体操競技。'],
  ['仕様変更の無限ループ', 'チャット、会議、設定画面。全部で自分が作業している。'],
  ['限界ダッシュ', '全個室が使用中。ひとつ空いた瞬間に滑り込んだ。'],
  ['ハート付きの特別弁当', '昼休みにだけ、時々出会う。うまく開けると光と湯気があふれる。'],
  ['最終確認フォーム', '監視画面が一斉に赤転。スマホの着信と同時にフォームが迫ってくる。'],
  ['終わらないエンディング', 'THE ENDのあとにゴミ出しが待っていた。'],
  ['筋肉による自損事故', 'ガッツポーズでシャツが爆散。予備の服で復旧。'],
  ...lateIncidentNames.map((v, i): [string, string] => [v, lateIncidentLines[i]]),
];

export const difficulties: Difficulty[] = [
  { label: '標準', advancedRhythm: false, clearRate: 0.65, windowScale: 1, mashExtra: 0, bowTolerance: 27, lane: true },
  { label: 'ハード', advancedRhythm: true, clearRate: 0.8, windowScale: 0.75, mashExtra: 1, bowTolerance: 20, lane: false },
  { label: '激ムズ', advancedRhythm: true, clearRate: 0.9, windowScale: 0.55, mashExtra: 3, bowTolerance: 13, lane: false },
];

/** ゴミ出しの挑戦回数（プレイ時間の上限 playBudgetMs は rhythm/charts.ts で譜面の長さから計算する） */
export const bonusAttempts = 3;

export const ends: Ending[] = [
  { life: 4, title: '愛の完全勝利', line: '妻「おかえり♡」\n{name}「た、ただいま……！」', joke: '{name}は泣いた。\n今日はただ、普通に帰宅しただけである。' },
  { life: 3, title: '消えた上着', line: '妻「あれ？ 上着は？」\n{name}「話せば長くなる。」', joke: '妻「ご飯食べながら聞くね。」\n{name}は愛を感じた。' },
  { life: 2, title: '野生の新婚夫', line: '妻「今日、会社行ったんだよね？」\n{name}「ああ。もちろんだ。」', joke: '妻「……とりあえず服着て。」\n優しくパジャマを渡された。' },
  { life: 1, title: 'パンツで帰る英雄', line: '妻「……誰？」\n{name}「俺だよ！ 君の夫だよ！」', joke: '妻「結婚する前はこんな人じゃなかった。」\n{name}「俺もそう思う。」' },
  { life: 0, title: '社会的に死亡', line: 'スマホ「夫が社会的に死亡しました」\n妻「えっ？」', joke: '妻「……迎えに行くか。」\n新婚生活はまだ始まったばかりである。' },
  { life: 4, title: '真のはっぴーらいふ', line: '{name}「明日、有給取れたよ。」\n妻「本当！？ やったー！」', joke: '二人は明日のデートの計画を立てた。\n残業魔王には内緒である。' },
];

export const failureLines = ['二度寝の魔力に敗れた。', '駅までたどり着けなかった。', '満員電車に敗北した。', '空気が完全に凍りついた。', '未読通知に埋もれた。', '個室が間に合わなかった。', '昼食で力尽きた。', '残業魔王に敗れた。'];

/** エンディング各場面の長さ（ms） */
export const durations = [2700, 3000, 3300, 4000, 3000];
