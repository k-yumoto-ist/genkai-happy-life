// 限界サラリーマン はっぴーらいふ 本体
// 元は1つの HTML に書かれていたゲームを、Vite + TypeScript の構成に移したもの。
// ステージは、曲を止めずに流して譜面の音符を拍どおりに叩く「譜面型」のリズム
// （rhythm/*、音は audio/*。fire-salesman-happy-life から移植）
import { markReady, rng, setScene } from './qa';
import { ST, bonusAttempts, defaultPlayerName, difficulties, durations, ends, failureLines, incidents, introPoses, nameLimit, stageHints, stages } from './data';
import {
  C, R, T, actor, c, chair, chatTile, commuteObstacle, digitalWindow, endingPartner, gold, green, heart, heroDamage, impact, initDraw, ink, line,
  lunchSteam, lunchTray, oval, paper, red, shape, slab, stalledWindow, star, type ActorOptions,
} from './draw';
import { audio, type SongName } from './audio';
import { stageSongs } from './audio/songs';
import { barMs, beatPhase, msAt } from './rhythm/conductor';
import { chartDurationMs, chartFor, demoCue, extraReplayMs, noteCount, playBudgetMs, type Cue } from './rhythm/charts';
import { RhythmGame, hitWindow, roundCue, type Reaction as NoteReaction, type Round, type ScoreAcc, type Timing } from './rhythm/engine';

type State = 'title' | 'book' | 'incidents' | 'intro' | 'bonusIntro' | 'play' | 'pause' | 'result' | 'ending' | 'end';

/** 直前の判定結果（演出用）。時刻は画面の時計（clock） */
interface Reaction {
  ok: boolean;
  /** 空気が凍った（押してはいけない場面で押した） */
  cold?: boolean;
  onBeat?: boolean;
  /** 通勤で、ぴったりのジャンプで自転車に飛び乗った */
  ride?: boolean;
  /** お辞儀しすぎて床に刺さった */
  stuck?: boolean;
  at: number;
  until: number;
}

// --- DOM ------------------------------------------------------------------
const root = document.getElementById('tenyu2')!;
function $<E extends HTMLElement = HTMLElement>(s: string): E {
  const el = root.querySelector<E>(s);
  if (!el) throw new Error(`要素が見つかりません: ${s}`);
  return el;
}
const cv = $<HTMLCanvasElement>('#cv2');
const ctx = cv.getContext('2d')!;
const actBtn = $<HTMLButtonElement>('#act2');
const overEl = $<HTMLDivElement>('#over2');
const dialogEl = $<HTMLDivElement>('#dialog2');
const muteBtn = $<HTMLButtonElement>('#mute2');
initDraw(ctx);

// 右クリックメニューを出さない
window.addEventListener('contextmenu', (e) => e.preventDefault());

// 長押しでボタンの文字が選択されないようにする（名前入力欄だけは選択を許す）
function isTextField(t: EventTarget | null): boolean {
  return t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement;
}
document.addEventListener('selectstart', (e) => {
  if (!isTextField(e.target)) e.preventDefault();
});
document.addEventListener('dragstart', (e) => e.preventDefault());
function clearSelection(): void {
  if (isTextField(document.activeElement)) return;
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0) sel.removeAllRanges();
}

// --- 画面サイズ（論理座標 640×400。devicePixelRatio は 2 まで） ---------------------
const VW = 640;
const VH = 400;
let currentDpr = 0;
function resize(): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (dpr === currentDpr) return;
  currentDpr = dpr;
  cv.width = Math.floor(VW * dpr);
  cv.height = Math.floor(VH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
resize();
window.addEventListener('resize', resize);

// --- 保存データ --------------------------------------------------------------
function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // 保存できない環境（プライベートモードなど）では何もしない
  }
}
function loadArray(key: string): number[] {
  try {
    const v: unknown = JSON.parse(load(key) || '[]');
    return Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : [];
  } catch {
    return [];
  }
}

const playerNameKey = 'tenyu2-player-name';
function cleanPlayerName(value: string): string {
  return Array.from(value.trim()).slice(0, nameLimit).join('') || defaultPlayerName;
}
let playerName = cleanPlayerName(load(playerNameKey) || '');
function personalize(text: string): string {
  return text.replaceAll('{name}', () => playerName);
}

const seen = loadArray('tenyu3-incidents');
function discover(i: number): void {
  if (!seen.includes(i)) {
    seen.push(i);
    save('tenyu3-incidents', JSON.stringify(seen));
  }
}
let best = Number(load('tenyu2-best')) || 0;
const unlocked = loadArray('tenyu2-ends');

// --- ゲームの状態 -------------------------------------------------------------
let difficultyIndex = 0;
let difficulty = difficulties[0];

let state: State = 'title';
let idx = 0;
let life = 4;
/** スコア、コンボ、隠し技。判定エンジンと共有する。begin() で作り直す */
let acc: ScoreAcc = { score: 0, combo: 0, maxCombo: 0, secret: false };
let damageCount = 0;
let ending = 0;
let scene = 0;
let sceneAt = 0;
let endNote = -1;
let viewing = false;
let endingScore = 0;
let failedAt = 0;
let runGood = 0;
let runRounds = 0;
let bonusPending = false;
let bonusRetries = 0;
let bonusBaseScore = 0;
let bonusBaseCombo = 0;
let incidentAt = -1;
/** ステージをプレイしていた時間の合計（ms）。一時停止中は数えない */
let activeStageMs = 0;
/** 昼休みに特別弁当が出る回か（プレイごとに抽選） */
let specialLunch = false;
/** トイレの扉の位置を決める種（プレイごとに抽選。?seed= で固定できる） */
let chartSeed = 1;

// --- 時計 -------------------------------------------------------------------
/** 画面の時計（ms）。プレイ中は曲に同期し、一時停止中は進めない。 */
let clock = 0;
let lastReal = performance.now();

// --- ステージ（譜面型のリズム） ---------------------------------------------------
let game: RhythmGame | null = null;
/** ステージの時計の 0 が、画面の時計のどこにあたるか */
let stageOrigin = 0;
let stageSerial = 0;
/** ステージの曲の名前。リトライのたびに変えて、曲を頭から鳴らし直す */
let stageTrack = '';
/** 最後の音符が決まった時刻（clock）。-1 はまだ */
let finishAt = -1;
/** 長押し・お辞儀の間に伸ばしているコードを止める関数 */
let stopSustain: (() => void) | null = null;
/** 判定の文字（ぴったり！ など） */
let popup: { text: string; color: string; at: number } | null = null;

// 絵のための値。プレイ中は毎フレーム game から写す。紹介画面では見本の合図から作る
let slot = 0;
let good = 0;
let bad = 0;
let held = false;
let roundPress = 0;
/** お辞儀の角度（度）。離したあとも合図が変わるまで残す */
let bowAngleNow = 0;
let jumpUntil = 0;
let flashUntil = 0;
let reaction: Reaction | null = null;
/** 通勤とゴミ出しでよけ損ねた障害物。主人公に跡が残る */
let commuteMarks: ReadonlySet<string> = new Set<string>();
let artCue: Cue | null = null;
let cueIndex = 0;
let artRound: Round = { type: 'beat', word: '', w: 110, go: true, goal: 0, period: 1000, target: 660 };
/** 拍の位相（0〜1）。絵とボタンを拍で弾ませる */
let artBeat = 0;
/** ステージの残り時間（ms）。昼休みの時計に使う */
let stageLeftMs = 0;

/** 今の合図の絵のまとまり（仕事の場面、昼休みの話題） */
function artGroup(): number {
  return artCue?.group ?? 0;
}
/** 拍の頭で 1、拍の 1/4 までに 0 へ落ちる（弾む動きに使う） */
function beatBounce(beat: number): number {
  const u = Math.max(0, 1 - beat * 4);
  return u * u;
}

// --- 音 ---------------------------------------------------------------------
let mute = true;
/** プレイヤーが自分でミュートを切り替えたか。切り替えていなければ、出勤時に音を ON にする */
let soundChosen = false;
const savedMute = load('tenyu-mute');
if (savedMute !== null) {
  mute = savedMute !== '0';
  soundChosen = true;
}
audio.muted = mute;
let firstInput = true;

// 操作のたびに AudioContext を resume する（ブラウザの制限で、操作の前には鳴らせない）。
// 最初の操作では、ミュートを自分で選んでいなければ音を ON にしてタイトルの BGM を流す
function onAnyInput(e: Event): void {
  if (firstInput) {
    firstInput = false;
    // ミュートボタンを押したときは、ボタンの処理で切り替えるので、ここでは ON にしない
    const onMuteButton = e.target instanceof Node && muteBtn.contains(e.target);
    if (!soundChosen && mute && !onMuteButton) setMute(false);
  }
  if (!mute) audio.unlock();
}
window.addEventListener('pointerdown', onAnyInput);
window.addEventListener('keydown', onAnyInput);

function sound(f = 440, d = 0.09, wave: OscillatorType = 'square'): void {
  if (!mute) audio.sound(f, d, wave);
}

function setMute(value: boolean): void {
  mute = value;
  audio.setMuted(value);
  muteBtn.textContent = mute ? '♪ OFF' : '♪ ON';
  muteBtn.setAttribute('aria-pressed', String(!mute));
  if (!mute) {
    audio.unlock();
    sound();
  }
}

/** エンディングで BGM を流す場面か（目覚ましが鳴る場面と最後の場面は除く） */
function isEndingMusic(): boolean {
  return state === 'ending' && (scene < 4 || (scene === 4 && ending === 5));
}

/** 画面ごとの BGM（ステージの曲は playStage で別に流す） */
function bgmFor(): SongName | null {
  if (document.hidden) return null;
  switch (state) {
    case 'title':
      return 'title';
    case 'book':
    case 'incidents':
    case 'intro':
    case 'bonusIntro':
    case 'result':
    case 'end':
      return 'menu';
    case 'ending':
      return isEndingMusic() ? (ending === 4 ? 'fail' : 'ending') : null;
    default:
      return null;
  }
}

// --- ステージの進行 -------------------------------------------------------------
/** ステージの時計（ms） */
function localNow(): number {
  return clock - stageOrigin;
}
/** 入力イベントが発生した瞬間をステージの時刻に変換する。 */
function inputNow(event?: Event): number {
  const now = performance.now();
  return audio.stage.inputAt(event?.timeStamp ?? now, now);
}
function toClock(r: NoteReaction): Reaction {
  return { ...r, at: r.at + stageOrigin, until: r.until + stageOrigin };
}
function endSustain(): void {
  stopSustain?.();
  stopSustain = null;
}
function showPopup(text: string, color: string): void {
  popup = { text, color, at: clock };
}

/** 判定エンジンの出来事を、音と演出につなぐ */
function flush(): void {
  if (!game) return;
  const events = game.events;
  game.events = [];
  for (const e of events) {
    switch (e.type) {
      case 'judge': {
        const r = e.reaction;
        if (e.kind === 'hold' || e.kind === 'bow') endSustain();
        if (e.ok) {
          // 曲のコードに合わせて返す。ぴったりなら高い和音を重ねる（バンドが鳴っていなければ短い音）
          if (e.kind === 'tap') {
            if (!audio.band.hit(r.onBeat)) sound(r.onBeat ? 1320 : 880, 0.08, 'triangle');
          } else if (e.kind !== 'wait') {
            if (!audio.band.hit(true)) sound(990, 0.1, 'triangle');
          }
          if (r.ride) sound(1320, 0.12, 'triangle');
          if (e.kind === 'wait') showPopup('スルー！', green);
          else if (r.onBeat) showPopup('ぴったり！', gold);
          else showPopup('ナイス！', green);
        } else {
          if (!audio.band.miss()) sound(115, 0.17, 'sawtooth');
          if (!r.cold) showPopup('ミス…', '#c9c3d1');
        }
        hud();
        break;
      }
      case 'holdStart':
        endSustain();
        stopSustain = audio.band.sustain();
        break;
      case 'twist':
        discover(idx);
        break;
      case 'mash':
        if (!audio.band.roll(e.count)) sound(190 + e.count * 30, 0.04);
        break;
      case 'secret':
        flashUntil = clock + 1300;
        sound(990, 0.4, 'sawtooth');
        hud();
        break;
      case 'finish':
        endSustain();
        finishAt = clock;
        break;
      case 'cue':
        bowAngleNow = 0;
        break;
      case 'beat':
        break;
    }
  }
}

/** 絵のための値を game から写す */
function syncArt(): void {
  if (!game) return;
  const now = localNow();
  slot = game.slot;
  good = game.good;
  bad = game.bad;
  held = game.held;
  roundPress = game.roundPress;
  const angle = game.bowAngle(now);
  if (angle > 0) bowAngleNow = angle;
  jumpUntil = game.jumpAt + stageOrigin + 340;
  const re = game.reaction;
  reaction = re ? toClock(re) : null;
  commuteMarks = game.marks;
  artCue = game.cue;
  cueIndex = game.cueIndex;
  stageLeftMs = Math.max(0, game.endMs - now);
}

/** 毎フレーム: 時計を進め、ステージを進め、曲を頼む */
function tick(): void {
  const real = performance.now();
  // タブ復帰時などに大きな経過時間で判定が狂わないよう、1 フレームは 200ms までにする
  const step = Math.min(200, Math.max(0, real - lastReal));
  lastReal = real;
  if (state !== 'play' || !game) {
    if (state !== 'pause') clock += step;
    return;
  }
  clock = stageOrigin + audio.stage.update(audio.context, real);
  game.update(localNow());
  flush();
  if (finishAt >= 0 && clock - finishAt >= 700) {
    finish();
    return;
  }
  // BGM: ステージの最初から最後まで、1 本の曲を止めずに流す
  if (!document.hidden) {
    audio.playStage({
      track: stageTrack,
      song: stageSongs[idx],
      clock: game.clock,
      now: localNow(),
      audioZero: audio.stage.audioZero,
      startPosition: audio.stage.startPosition,
      form: game.chart.sections,
      listenBar: game.chart.listen?.bar,
      loop: false,
      thin: game.thin,
      accents: game.accents,
    });
  }
}

/** ゴミ出しをもう一度遊んでも、エンディングまでプレイ時間の上限に収まるか */
function canRetryExtra(): boolean {
  if (bonusRetries >= bonusAttempts) return false;
  const endingBudget = durations.reduce((total, sceneDuration) => total + sceneDuration, 0);
  return activeStageMs + extraReplayMs() + endingBudget <= playBudgetMs;
}

/** ACTION ボタンの文言と色。操作のタイミングで縁が光る。 */
function updateButton(): void {
  if (!game) return;
  const now = localNow();
  const r = game.round();
  const q = game.timing(now);
  const cue = roundCue(idx, r);
  let label: string;
  let cueType = '';
  let spec = '';
  let beat = '';
  if (finishAt >= 0 || game.done) label = 'ステージ終了！';
  else if (game.listening(now)) label = 'まず聴く';
  else if (q.preview) label = game.chart.listen?.bar === 1 ? '次：まず聴く' : '次：' + cue;
  else {
    label = cue + '！';
    let wait = r.type === 'choice' && !r.go;
    // トイレは扉が空いている間だけ押してよい
    if (idx === ST.toilet) wait = !(Math.abs(q.p - r.target) <= r.w) || !!game.reaction;
    cueType = wait ? 'wait' : 'go';
    // 仕様変更の場面では、ボタンが左右に逃げる
    if (idx === ST.work && game.group() === 4) spec = game.cueIndex % 2 ? 'right' : 'left';
    if (game.actionPulse(now)) beat = '1';
  }
  if (actBtn.textContent !== label) actBtn.textContent = label;
  if (actBtn.dataset.cue !== cueType) actBtn.dataset.cue = cueType;
  if (actBtn.dataset.spec !== spec) actBtn.dataset.spec = spec;
  if (actBtn.dataset.beat !== beat) actBtn.dataset.beat = beat;
}

// --- 画面（HUD とオーバーレイ） -------------------------------------------------
function isMenu(): boolean {
  return state === 'title' || state === 'book' || state === 'incidents';
}
function isEnding(): boolean {
  return state === 'ending' || state === 'end';
}

function setAction(text: string, cue = ''): void {
  actBtn.hidden = false;
  actBtn.textContent = text;
  actBtn.dataset.cue = cue;
  actBtn.dataset.spec = '';
  actBtn.dataset.beat = '';
}

function hud(): void {
  const menu = isMenu();
  $('#stage2').textContent = menu ? 'STAGE 0/8' : idx === 8 ? 'EXTRA STAGE' : `STAGE ${idx + 1}/8`;
  const lifeEl = $('#life2');
  lifeEl.textContent = '◆'.repeat(life) + '◇'.repeat(4 - life);
  lifeEl.setAttribute('aria-label', 'ライフ' + life);
  const displayedScore = isEnding() ? endingScore : acc.score;
  $('#score2').textContent = viewing && isEnding() ? '—' : String(displayedScore).padStart(6, '0') + ' PT';
  $('#route2').innerHTML = stages
    .slice(0, 8)
    .map((_, i) => `<span class="${menu ? '' : i < idx ? 'clear' : i === idx ? 'current' : ''}"></span>`)
    .join('');
}

function overlay(title: string, body: string, button: string, fn: () => void, main = false): HTMLDivElement {
  overEl.hidden = false;
  overEl.dataset.screen = state;
  overEl.classList.toggle('title-menu', main);
  // タイトル、イントロ、結果では画面内のボタンだけを使う
  if (main || state === 'intro' || state === 'bonusIntro' || state === 'result') actBtn.hidden = true;
  else setAction(button);
  overEl.classList.toggle('incident-overlay', state === 'result' && incidentAt >= 0);
  overEl.replaceChildren();
  dialogEl.hidden = true;
  const h = document.createElement(main ? 'h1' : 'h2');
  h.innerHTML = title;
  const p = document.createElement('p');
  p.innerHTML = body;
  const b = document.createElement('button');
  b.className = 'primary';
  b.textContent = button;
  b.onclick = () => {
    sound(620);
    fn();
  };
  overEl.append(h, p, b);
  return overEl;
}

function addButton(parent: HTMLElement, text: string, fn: () => void, disabled = false): HTMLButtonElement {
  const b = document.createElement('button');
  b.textContent = text;
  b.disabled = disabled;
  b.onclick = fn;
  parent.append(b);
  return b;
}

function title(): void {
  state = 'title';
  life = 4;
  idx = 0;
  acc = { score: 0, combo: 0, maxCombo: 0, secret: false };
  game = null;
  reaction = null;
  viewing = false;
  held = false;
  hud();
  const o = overlay('限界サラリーマン<br>はっぴーらいふ', '◆はライフ。％はステージクリアに必要な成功率。', '出勤する ▶', begin, true);

  const label = document.createElement('label');
  const select = document.createElement('select');
  label.className = 'difficulty';
  label.textContent = '難易度';
  difficulties.forEach((d, i) => {
    const option = document.createElement('option');
    option.value = String(i);
    option.textContent = `${d.label}（${Math.round(d.clearRate * 100)}%）`;
    select.append(option);
  });
  select.value = String(difficultyIndex);
  select.onchange = () => {
    difficultyIndex = Number(select.value);
  };
  label.append(select);

  const nameLabel = document.createElement('label');
  const nameInput = document.createElement('input');
  nameLabel.className = 'player-name';
  nameLabel.textContent = '主人公の名前';
  nameInput.id = 'playerName2';
  nameInput.type = 'text';
  nameInput.maxLength = nameLimit;
  nameInput.autocomplete = 'off';
  nameInput.placeholder = defaultPlayerName;
  nameInput.value = playerName === defaultPlayerName ? '' : playerName;
  nameLabel.append(nameInput);

  const startButton = o.querySelector('.primary');
  o.insertBefore(nameLabel, startButton);
  o.insertBefore(label, startButton);
  addButton(o, `エンディング図鑑 ${unlocked.length}/6`, book);
  addButton(o, `珍事件図鑑 ${seen.length}/${incidents.length}`, incidentBook);
}

function incidentBook(): void {
  state = 'incidents';
  hud();
  const o = overlay('珍事件図鑑', `発見済み ${seen.length} / ${incidents.length}`, 'タイトルに戻る', title);
  const g = document.createElement('div');
  g.className = 'book incidents-list';
  incidents.forEach((v, i) => {
    const found = seen.includes(i);
    addButton(g, found ? v[0] : '？？？？', () => overlay(v[0], v[1], '図鑑へ戻る', incidentBook), !found);
  });
  o.insertBefore(g, o.lastChild);
}

function book(): void {
  state = 'book';
  hud();
  const o = overlay('エンディング図鑑', `解放済み ${unlocked.length} / 6`, 'タイトルに戻る', title);
  const g = document.createElement('div');
  g.className = 'book';
  ends.forEach((e, i) => {
    const open = unlocked.includes(i);
    addButton(g, open ? e.title : '？？？？', () => {
      ending = i;
      viewing = true;
      endingScore = 0;
      goEnding(0);
    }, !open);
  });
  o.insertBefore(g, o.lastChild);
}

// --- 進行 -------------------------------------------------------------------
/** 1回のプレイを始める。プレイ中の値はすべてここで初期化する */
function begin(): void {
  const nameInput = root.querySelector<HTMLInputElement>('#playerName2');
  if (nameInput) {
    playerName = cleanPlayerName(nameInput.value);
    save(playerNameKey, playerName);
  }
  if (!soundChosen && mute) setMute(false);
  specialLunch = rng() < 1 / 3;
  chartSeed = Math.floor(rng() * 2 ** 31);
  difficulty = difficulties[difficultyIndex];
  idx = 0;
  life = 4;
  acc = { score: 0, combo: 0, maxCombo: 0, secret: false };
  damageCount = 0;
  runGood = runRounds = activeStageMs = 0;
  reaction = null;
  viewing = false;
  bonusPending = false;
  bonusRetries = 0;
  incidentAt = -1;
  failedAt = 0;
  intro();
}

/** 絵のための値を、まだ何もしていない状態に戻す */
function resetArt(): void {
  slot = good = bad = roundPress = cueIndex = 0;
  bowAngleNow = 0;
  held = false;
  jumpUntil = flashUntil = 0;
  reaction = null;
  popup = null;
  commuteMarks = new Set<string>();
}

function intro(): void {
  state = idx === 8 ? 'bonusIntro' : 'intro';
  endSustain();
  game = null;
  resetArt();
  // 見本の場面は、譜面の合図から選ぶ
  const chart = chartFor(idx, { specialLunch, seed: chartSeed });
  const cue = demoCue(chart, introPoses[idx]);
  artCue = cue;
  cueIndex = chart.cues.indexOf(cue);
  slot = cue.pose;
  artRound = {
    type: cue.type,
    word: cue.word,
    w: hitWindow(difficulty),
    go: cue.go,
    goal: cue.type === 'mashRound' ? cue.goal + difficulty.mashExtra : cue.goal,
    period: 1000,
    target: 660,
  };
  stageLeftMs = chartDurationMs(chart);
  hud();
  const s = stages[idx];
  const label = idx === 8 ? 'EXTRA' : `STAGE ${idx + 1}`;
  const [goal, controls] = stageHints[idx];
  overlay(`${label}　${s.name}`, `${goal}<br><strong>${controls}</strong>`, 'いくぞ！', play);
}

function play(): void {
  state = 'play';
  overEl.hidden = true;
  dialogEl.hidden = true;
  incidentAt = -1;
  endSustain();
  resetArt();
  game = new RhythmGame(idx, { difficulty, specialLunch, seed: chartSeed }, acc);
  stageOrigin = clock;
  if (!mute) audio.unlock();
  audio.stage.start(audio.context, 0, performance.now());
  finishAt = -1;
  stageTrack = `stage:${idx}:${stageSerial++}`;
  flush();
  syncArt();
  setAction('次：' + roundCue(idx, game.round()));
  hud();
}

function finish(): void {
  if (state !== 'play' || !game) return;
  syncArt();
  endSustain();
  const n = game.n;
  const required = Math.ceil(noteCount(idx) * difficulty.clearRate);
  const pass = good >= required;
  held = false;
  runGood += good;
  runRounds += n;
  activeStageMs += Math.max(0, localNow());
  stageLeftMs = 0;
  game = null;
  const now = clock;
  if (idx === 8) {
    if (pass) {
      acc.score += 500;
      state = 'result';
      hud();
      reaction = { ok: true, at: now, until: Infinity };
      overlay('ゴミ出し成功！', `${good} / ${n} 成功`, 'エンディング', finishBonus);
      return;
    }
    discover(18);
    bonusRetries++;
    acc.score = bonusBaseScore;
    acc.combo = bonusBaseCombo;
    state = 'result';
    incidentAt = 18;
    hud();
    reaction = { ok: false, at: now, until: Infinity };
    const retry = canRetryExtra();
    overlay('ゴミ出し失敗！', retry ? 'カラスに追い返された！' : '今日はここまで。帰ろう。', retry ? 'もう一度' : 'エンディング', retry ? intro : finishBonus);
    return;
  }
  let healed = false;
  const lastOutcome = reaction;
  if (!pass) {
    life--;
    damageCount++;
    incidentAt = 10 + idx;
    discover(incidentAt);
    sound(85, 0.26, 'triangle');
    reaction = { ok: false, cold: idx === 3, stuck: !!reaction?.stuck, at: now, until: Infinity };
  } else {
    if (bad === 0) {
      acc.score += 500;
      sound(880, 0.2);
      if (idx === 0 || idx === 3) {
        discover(9);
        incidentAt = 9;
      }
    }
    if (idx === 6 && life < 4) {
      life++;
      healed = true;
      sound(990, 0.4, 'triangle');
    }
    reaction = { ok: true, at: now, until: Infinity };
  }
  // トイレと昼休みは、最後の合図の結果をそのまま見せる
  if ((idx === 5 || idx === 6) && lastOutcome) reaction = { ...lastOutcome, until: Infinity };
  state = 'result';
  hud();
  const endingNext = life === 0 || idx === 7;
  overlay(healed ? 'ライフ回復！' : pass ? 'クリア！' : 'ライフ −1', `${good} / ${n} 成功 ・ 必要 ${required}`, endingNext ? 'その後…' : '次のステージ', () => {
    incidentAt = -1;
    if (life === 0) {
      failedAt = idx;
      startEnding(false);
    } else if (idx === 7) startEnding(true);
    else {
      idx++;
      intro();
    }
  });
}

function finishBonus(): void {
  bonusPending = false;
  commitEnding();
  goEnding(4);
}

/** 押した */
function down(event: Event): void {
  if (state !== 'play' || !game || game.held || finishAt >= 0) return;
  const now = inputNow(event);
  if (game.listening(now)) return;
  const hit = game.down(now);
  flush();
  // どの音符にも当たらない空振りも、0.1 秒以内に音で返す
  if (!hit && !audio.band.ghost()) sound(300, 0.03, 'triangle');
}

/** 離した */
function up(event?: Event): void {
  if (state !== 'play' || !game) return;
  game.up(inputNow(event));
  flush();
  if (!game.held) endSustain();
}

function pause(): void {
  if (state === 'play') {
    clock = stageOrigin + audio.stage.update(audio.context, performance.now());
    up();
    endSustain();
    audio.stopMusic();
    state = 'pause';
    overlay('一時停止', '妻「ちゃんと休んでね。」', '再開', () => {
      // 時計は止めてあるので、続きから進める（曲は止めた位置から合わせ直す）
      if (!mute) audio.unlock();
      lastReal = performance.now();
      audio.stage.start(audio.context, localNow(), lastReal);
      state = 'play';
      overEl.hidden = true;
      actBtn.hidden = false;
      updateButton();
    });
  } else if (state === 'pause') action();
}

/** プレイ中以外の ACTION ボタン / Space は、画面の決定ボタンを押したことにする */
function action(): void {
  if (state === 'ending') nextEnding();
  else if (!overEl.hidden) overEl.querySelector<HTMLButtonElement>('.primary')?.click();
}

// --- エンディング -------------------------------------------------------------
function startEnding(win: boolean): void {
  ending = win ? (damageCount === 0 && acc.secret ? 5 : 4 - life) : 4;
  endingScore = acc.score;
  viewing = false;
  bonusPending = win;
  if (!win) commitEnding();
  goEnding(0);
}

function commitEnding(): void {
  endingScore = acc.score;
  if (!unlocked.includes(ending)) unlocked.push(ending);
  best = Math.max(best, acc.score);
  save('tenyu2-best', String(best));
  save('tenyu2-ends', JSON.stringify(unlocked));
}

function bonusIntro(): void {
  discover(8);
  bonusBaseScore = acc.score;
  bonusBaseCombo = acc.combo;
  idx = 8;
  intro();
}

function goEnding(i: number): void {
  state = 'ending';
  hud();
  scene = i;
  sceneAt = clock;
  endNote = -1;
  held = false;
  overEl.hidden = true;
  dialogEl.hidden = false;
  setAction('次へ');
  const e = ends[ending];
  const captions = [
    ending === 4 ? 'その頃、自宅では……\n' + (viewing ? playerName + 'は力尽きた。' : failureLines[failedAt]) : '長い一日だった。\n早く、あの人のところへ帰ろう。',
    personalize(e.line),
    personalize(e.joke),
    '限界サラリーマン はっぴーらいふ\n新婚生活編　STAFF ROLL',
    ending === 5 ? '二人だけの、はっぴーらいふ。' : 'そして、今日も仕事である。',
  ];
  if (i >= 5) {
    state = 'end';
    dialogEl.hidden = true;
    const summary = viewing
      ? 'エンディング図鑑'
      : `SCORE ${String(endingScore).padStart(6, '0')} PT / BEST ${best}<br>空気読み度 ${Math.round((100 * runGood) / Math.max(1, runRounds))}％`;
    const o = overlay(
      e.title,
      `${summary}<br>エンディング ${unlocked.length}/6 解放<br>` + (ending === 5 ? 'TRUE HAPPY END ♥' : ending === 4 ? 'GAME OVER' : 'THE END？'),
      viewing ? '図鑑へ戻る' : 'もう一度出勤',
      viewing ? book : begin,
    );
    addButton(o, 'タイトルに戻る', title);
    return;
  }
  dialogEl.textContent = captions[i];
}

function nextEnding(): void {
  if (state !== 'ending') return;
  if (scene === 3 && bonusPending && !viewing) bonusIntro();
  else goEnding(scene + 1);
}

// --- 入力（Pointer Events でマウスとタッチをまとめて扱う） ---------------------------
// キーボードでボタンを押したとき（click の detail が 0）
actBtn.onclick = (e) => {
  if (e.detail === 0 && state !== 'play') action();
};
for (const el of [actBtn, cv] as HTMLElement[]) {
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    clearSelection();
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // キャプチャできなくても操作は続ける
    }
    if (state === 'play') down(e);
    else if (el === actBtn || state === 'title') action();
  });
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('lostpointercapture', up);
  // iOS Safari は pointerdown を止めても長押しで文字選択や拡大鏡が出るため、touchstart も止める。
  // ACTION ボタンと canvas は pointerdown で動くので、click が出なくなっても困らない
  el.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
}

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    const a = document.activeElement;
    if (a && root.contains(a) && ['BUTTON', 'SELECT', 'INPUT'].includes(a.tagName) && state !== 'play') return;
    e.preventDefault();
    if (!e.repeat) {
      if (state === 'play') down(e);
      else action();
    }
  }
  if (e.code === 'Escape') pause();
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') up(e);
});
window.addEventListener('blur', () => {
  if (state === 'play') pause();
});
// タブが隠れたら一時停止する
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    audio.stopMusic();
    if (state === 'play') pause();
  }
});
muteBtn.onclick = () => {
  soundChosen = true;
  setMute(!mute);
  save('tenyu-mute', mute ? '1' : '0');
};
$<HTMLButtonElement>('#pause2').onclick = pause;

// --- 描画 -------------------------------------------------------------------
/** 主人公。コンボ中はキラキラ、失敗直後は驚き顔。ライフ 1 では魂が抜けかける */
function hero(x: number, y: number, size: number, now: number, opts: ActorOptions = {}): void {
  const happy = acc.combo >= 3;
  const shock = !!reaction && !reaction.ok && now < reaction.until;
  if (life === 1) {
    actor(x + 45, y - 55 + Math.sin(now / 160) * 10, size * 0.78, life, { mood: 'shock', ghost: true, lean: 0.18 });
    for (let i = 0; i < 3; i++) C(x + 24 + i * 9, y - 29 - i * 10, 5 - i, '#b7efff80');
  }
  if (happy) {
    for (let i = 0; i < 5; i++) {
      const a = now / 550 + i * 1.256;
      star(x + Math.cos(a) * 78 * size, y + Math.sin(a) * 82 * size, (7 + (i % 2) * 4) * size);
    }
  }
  const mood = shock ? 'shock' : happy ? 'polished' : opts.mood;
  // プレイ中は拍の頭で少し弾む
  if (state === 'play') y -= Math.round(beatBounce(artBeat) * 3);
  actor(x, y, size, life, { ...opts, mood });
  // ステージ中の失敗の跡は、プレイ中と結果表示のときだけ重ねる
  if (state === 'play' || state === 'pause' || state === 'result') heroDamage(idx, bad, commuteMarks, x, y, size, opts.lean ?? 0, opts.squash ?? 1, now);
}

function titleArt(now: number): void {
  R(0, 0, 640, 400, '#ffcc56');
  for (let i = 0; i < 14; i++) {
    const x = (i * 87 - now * 0.29) % 760;
    line(x, 280 - (i % 6) * 37, x + 100, 270 - (i % 6) * 37, '#fff3b880', 8);
  }
  shape([[0, 338], [640, 268], [640, 400], [0, 400]], '#fb7884');
  C(494, 147, 98, '#fff0aa');
  c.save();
  c.translate(121, 172);
  c.rotate(-0.3 + Math.sin(now / 180) * 0.09);
  slab(-67, -45, 134, 90, '#34446d');
  shape([[-31, -45], [0, -7], [31, -45]], paper);
  line(0, -7, 0, 28, '#e94767', 10);
  c.restore();
  const stride = Math.sin(now / 73) * 33;
  actor(353, 208 + Math.sin(now / 73) * 7, 1.47, 1, { run: stride, pose: stride, lean: 0.2, mood: 'shock' });
  heart(526, 119, 0.83, '#e94767');
  heart(567, 86, 0.4, '#e94767');
  for (let i = 0; i < 3; i++) C(473 - i * 25, 184 + i * 19, 9 - i * 2, '#8fe0ff');
}

function faceCrowd(now: number, cold: boolean, happy: boolean): void {
  for (let i = 0; i < 3; i++) {
    const x = 97 + i * 222;
    const y = 108 + (happy ? Math.sin(now / 83 + i) * 7 : 0);
    slab(x - 36, y - 24, 72, 51, cold ? '#bdc3cf' : '#f0ba94');
    R(x - 33, y - 23, 66, 10, cold ? '#5d5f6f' : ink);
    R(x - 19, y - 2, 10, 5, ink);
    R(x + 9, y - 2, 10, 5, ink);
    if (happy) oval(x, y + 14, 13, 7, ink);
    else R(x - 13, y + 13, 26, 3, ink);
  }
}

function toiletArt(now: number, q: Timing, r: Round, demo: boolean): void {
  // 空く個室は合図ごとに変わる
  const target = [3, 1, 0, 2][cueIndex % 4] ?? 1;
  const phase = demo ? (now % 2500) / 2500 : q.p / q.period;
  const result = demo ? null : reaction;
  const won = !!result?.ok;
  const lost = !!result && !result.ok;
  const open = demo ? phase > 0.62 && phase < 0.85 : !q.preview && !result && Math.abs(q.p - r.target) <= r.w;
  const slide = won && result ? Math.min(1, Math.max(0, (now - result.at) / 255)) : 0;
  const entryX = 64 + target * 151;
  const stride = Math.sin(now / 52) * 36;
  const drained = phase > 0.79 || lost;
  const face = phase > 0.51 ? '#b497e6' : '#98d7ff';
  R(0, 0, 640, 307, '#c0dade');
  R(0, 243, 640, 64, '#7c9da5');
  for (let i = 0; i < 6; i++) line(i * 121, 244, i * 151 - 44, 307, '#5f828d', 3);
  for (let i = 0; i < 4; i++) {
    const x = 12 + i * 151;
    const lit = i === target;
    slab(x, 22, 132, 225, '#527783');
    const swing = lit ? (open ? 1 : won ? 1 - slide : 0) : 0;
    if (swing > 0) {
      R(x + 8, 34, 115, 200, '#294a57');
      R(x + 8, 34, 115, 200, '#ffed926e');
      oval(x + 63, 171, 29, 8, paper);
      slab(x + 44, 171, 40, 21, paper);
      slab(x + 45, 138, 22, 25, paper);
    }
    const width = 115 - 78 * swing;
    slab(x + 8, 34, width, 200, '#9abdc5');
    C(x + width - 7, 143, 6, gold);
    slab(x + 32, 43, 64, 25, swing > 0.75 ? green : red);
    T(swing > 0.75 ? '空室' : '使用中', x + 64, 55, 14, ink);
  }
  if (won) {
    if (slide < 1) {
      hero(entryX - 92 + slide * 92, 221 - slide * 42, 0.86, now, { lean: 1.05 * (1 - slide), pose: 48, mood: 'happy' });
      impact(entryX, 176, 94, gold);
    } else {
      star(entryX, 124, 31, gold);
      star(entryX + 35, 155, 15, paper);
      oval(entryX, 185, 34, 28, '#fff0a2');
      for (const x of [entryX - 10, entryX + 10]) {
        line(x - 5, 180, x, 176, ink, 2);
        line(x, 176, x + 5, 180, ink, 2);
      }
      oval(entryX, 192, 9, 5, ink);
    }
    return;
  }
  const runnerX = lost ? entryX - 52 : Math.min(entryX - 49, 84 + phase * (entryX - 112));
  const runnerY = lost ? 240 : 217 + Math.sin(now / 52) * 5;
  hero(runnerX, runnerY, 0.78, now, { run: lost ? 0 : stride, pose: 31, lean: lost ? 1.41 : 0.5, mood: 'shock', skin: face });
  if (!lost) {
    for (let i = 0; i < 4; i++) oval(runnerX - 34 - i * 16, runnerY - 98 + (i % 2) * 15 + Math.cos(now / 82 + i) * 9, 8 - i, 5, '#cbf2ff');
    for (let i = 0; i < 3; i++) line(runnerX - 40 - i * 12, runnerY + 27 + i * 6, runnerX - 80 - i * 13, runnerY + 28 + i * 6, paper, 3);
  }
  if (drained) {
    const x = runnerX + 39;
    const y = runnerY - 111 - Math.sin(now / 180) * 11;
    actor(x, y, 0.61, life, { ghost: true, mood: 'shock', lean: -0.16 });
    for (let i = 0; i < 3; i++) C(x - i * 12, y + 35 + i * 9, 5 - i, '#e2faffaa');
  }
}

/** 昼休みの残り時間 */
function lunchClock(): void {
  // 曲の残り時間をそのまま休憩の残りとして見せる
  const remaining = state === 'result' ? 0 : stageLeftMs;
  const seconds = String(Math.ceil(remaining / 1000)).padStart(2, '0');
  slab(14, 18, 126, 35, remaining < 5000 ? '#ed899a' : paper);
  T('休憩 00:' + seconds, 77, 35, 17, ink);
}

function lunchLine(now: number, q: Timing, microwave: boolean, win: boolean): void {
  const p = q.p / q.period;
  R(0, 0, 640, 307, microwave ? '#ecdfcd' : '#aad3c2');
  R(0, 249, 640, 58, '#6e9990');
  for (let i = 0; i < 6; i++) R(i * 110, 258, 60, 5, '#c4ead4');
  if (microwave) {
    slab(477, 153, 163, 78, '#906a71');
    slab(485, 75, 137, 81, '#e0d6e6');
    slab(497, 86, 83, 57, '#443c55');
    slab(589, 94, 22, 17, win ? green : '#86bb97');
    for (let i = 0; i < 3; i++) C(599, 119 + i * 8, 2, ink);
    lunchTray(540, 127, 0.66);
    if (win) lunchSteam(542, 66, now);
  } else {
    slab(454, 52, 185, 15, '#f47986');
    R(454, 69, 185, 8, paper);
    R(454, 79, 185, 7, '#72c695');
    slab(484, 176, 161, 81, '#799e9d');
    slab(518, 144, 61, 27, '#616b87');
    slab(524, 134, 43, 16, '#a5dfba');
    R(522, 162, 48, 5, ink);
    actor(589, 156, 0.58, 4, { mood: win ? 'happy' : '', skin: '#f8bb93' });
  }
  for (let i = 0; i < 8; i++) {
    const x = -8 + i * 64 + (win ? 20 * p : 0);
    const y = 204 - i * 5;
    if (i === 2) hero(x, y, 0.56, now, { mood: win ? 'happy' : 'shock', pose: 21 });
    else actor(x, y, 0.52, 4, { pose: 17, skin: i % 2 ? '#f8bb93' : '#edbf9b' });
    if (microwave) lunchTray(x + 25, y + 12, 0.74);
    else {
      slab(x + 17, y + 4, 28, 13, '#f09d7f');
      R(x + 21, y + 8, 16, 3, paper);
    }
  }
}

function lunchBoss(now: number, q: Timing, win: boolean): void {
  R(0, 0, 640, 307, '#c9c5e4');
  // 上司の誘いが、拍ごとに画面を埋めていく
  const zoom = 1.4 + (q.p / q.period) * 1.04;
  actor(428, 217, zoom, 4, { mood: 'happy', pose: 52 });
  hero(91, 223, 0.74, now, { mood: 'shock', lean: -0.25 });
  slab(475, 200, 105, 48, '#f6dba6');
  lunchTray(525, 227, 1.1);
  for (let i = 0; i < 3; i++) oval(274 - i * 29, 108 + i * 20, 12 - i * 3, 7 - i, paper);
  if (win) heart(283, 182, 0.72, '#e986a3');
}

function lunchSeats(now: number, q: Timing, win: boolean): void {
  R(0, 0, 640, 307, '#efc0c4');
  const p = q.p / q.period;
  oval(457, 153, 134, 81, ink);
  oval(457, 146, 128, 75, '#f4d3a8');
  chair(323, 237, 0.8);
  chair(583, 186, 0.66);
  const dash = Math.min(0.91, 0.14 + p * 0.69);
  for (const [x, y] of [[12, 107], [37, 183], [61, 267]]) {
    const xx = x + (317 - x) * dash;
    const yy = y + (223 - y) * dash;
    line(xx - 62, yy + 9, xx - 21, yy + 9, paper, 5);
    actor(xx, yy, 0.47, 4, { run: Math.sin(now / 55 + x) * 35, lean: 0.37, mood: 'shock' });
  }
  hero(win ? 311 : 103 + p * 132, win ? 220 : 239, 0.65, now, { lean: win ? 0 : 0.41, run: win ? 0 : Math.sin(now / 53) * 36, pose: 29 });
  if (win) impact(321, 231, 63, gold);
}

function lunchMeeting(now: number, q: Timing, result: Reaction | null): void {
  R(0, 0, 640, 307, '#aba6c9');
  R(0, 234, 640, 73, '#958eb6');
  digitalWindow(373, 29, 241, 135, '#68789e', '午後の会議');
  for (let i = 0; i < 3; i++) {
    slab(384 + i * 74, 65, 62, 71, '#e1adc5');
    actor(415 + i * 74, 100, 0.29, 4, { mood: result?.ok ? 'happy' : '' });
  }
  const dozing = result?.ok ? 0 : Math.min(1, q.p / q.target);
  c.save();
  c.translate(233, 168 + dozing * 25);
  c.rotate(dozing * 1.48);
  hero(0, 0, 1.02, now, { mood: result?.ok ? 'happy' : '', pose: 19 });
  c.restore();
  slab(78, 224, 313, 27, '#b88284');
  R(92, 249, 18, 57, ink);
  R(352, 249, 17, 57, ink);
  if (dozing > 0.86) impact(331, 214, 44, result?.ok ? green : gold);
  else if (!result?.ok) {
    T('z', 299, 84, 25, paper);
    T('z', 327, 64, 33, paper);
  }
}

function lunchBento(now: number, q: Timing, r: Round, demo: boolean): void {
  R(0, 0, 640, 307, '#b66c9c');
  const result = demo ? null : reaction;
  const won = !!result?.ok;
  const reveal = result ? Math.min(1, Math.max(0, (now - result.at) / 220)) : 0;
  const glimpse = !q.preview && Math.abs(q.p - r.target) <= r.w;
  const lid = Math.max(glimpse ? 0.36 : 0, reveal);
  const rays = won ? ['#ffdf8f', '#ffeabc', '#ffbf81'] : ['#f4c0ed', '#dba3cc'];
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    shape([[360, 158], [360 + Math.cos(a) * 430, 158 + Math.sin(a) * 430], [360 + Math.cos(a + 0.22) * 430, 158 + Math.sin(a + 0.22) * 430]], rays[i % rays.length]);
  }
  slab(170, 101, 382, 178, '#955370');
  slab(185, 113, 352, 151, won ? '#fff0a9' : paper);
  for (let i = 0; i < (won ? 22 : 49); i++) oval(201 + ((i * 31) % 317), 126 + ((i * 23) % 125), 8, 3, '#ffffff');
  if (won) {
    const foods = ['#ed777d', '#77bd96', '#f1b34d', '#875b9c', '#de8b62'];
    for (let i = 0; i < 5; i++) {
      const x = 251 + (i % 3) * 101;
      const y = 151 + Math.floor(i / 3) * 69;
      oval(x, y, 38, 27, ink);
      oval(x, y, 34, 23, foods[i]);
      R(x - 17, y - 6, 34, 4, '#fff2d4');
      star(x + 15, y - 17, 10, paper);
    }
    lunchSteam(437, 73, now);
    star(145, 110, 21, gold);
    star(564, 192, 25, gold);
  }
  if (lid < 1) {
    c.save();
    c.translate(361, 107 - lid * 80);
    c.rotate(-lid * 0.4);
    slab(-193, 0, 386, 151 - lid * 94, '#cd859b');
    heart(0, 61 - lid * 39, 1.09, paper);
    c.restore();
  }
  slab(495, 44, 79, 52, paper);
  heart(535, 69, 0.98, '#e9557b');
  hero(93, 222, 0.74, now, { mood: won ? 'happy' : 'shock' });
}

/** ステージごとの場面 */
function sceneArt(now: number, q: Timing, demo = false): void {
  // 今の合図（プレイ中は判定エンジンから、紹介画面では見本の合図から作る）。
  // 空気が凍ったときに絵を止めるのは render() が q を止めて行う
  const r = artRound;
  const outcome: Reaction | null = demo && idx === 3 ? { ok: false, cold: true, stuck: true, at: now, until: now } : reaction && now < reaction.until ? reaction : null;
  const cold = !!outcome?.cold;
  const win = !!outcome?.ok;
  const frozenNow = cold && outcome ? outcome.at : now;
  const beat = Math.max(0, 1 - Math.abs(q.p - (r.type === 'hold' ? q.target - r.w : q.target)) / 145);
  const bop = Math.sin(frozenNow / 90);
  const move = Math.max(0, Math.min(1, (jumpUntil - now) / 340));
  const punch = move > 0 ? Math.sin(move * Math.PI) : 0;
  const backgrounds = ['#ffce71', '#94daeb', '#a5c3d7', '#d8d5ee', '#e2d5b7', '#7ac5ac', '#f1ad96', '#675078', '#354275'];
  R(0, 0, 640, 400, cold ? '#c2cbd8' : backgrounds[idx]);
  R(0, 275, 640, 32, cold ? '#8792a8' : '#fff4d933');
  c.save();
  c.beginPath();
  c.rect(0, 0, 640, 307);
  c.clip();
  switch (idx) {
    case 0: {
      // 巨大な筋肉目覚まし。3〜4 ラウンド目は針が逆回転する
      const rewind = slot >= 3 && slot < 5;
      const phase = q.p / q.period;
      const motion = rewind ? 1 - phase : phase;
      const cy = 104 + motion * 109 - punch * 45;
      const cx = 365;
      for (let i = 0; i < 6; i++) {
        const x = 14 + i * 108;
        const y = 212 + (i % 3) * 18;
        slab(x, y, 71, 104, '#a87485');
        R(x + 12, y + 10, 46, 18, paper);
      }
      for (const side of [-1, 1]) {
        const hx = cx + side * (149 + punch * 12);
        const hy = cy + 47;
        line(cx + side * 75, cy + 26, hx, hy, ink, 66);
        line(cx + side * 75, cy + 26, hx, hy, '#ee7c76', 56);
        oval(hx, hy, 36, 32, ink);
        oval(hx, hy, 30, 26, '#f8ae95');
        for (let i = 0; i < 3; i++) line(hx - 14 + i * 11, hy - 12, hx - 14 + i * 11, hy + 4, '#b75859', 3);
      }
      oval(cx, cy, 120, 111, ink);
      oval(cx, cy, 111, 103, '#e9556d');
      oval(cx, cy, 90, 82, paper);
      // 殴るたびに文字盤のひびが増え、ばんそうこうが貼られる
      const cracks: [number, number, number, number][] = [[-20, -60, -48, -20], [30, -50, 62, -12], [-40, 30, -10, 66], [44, 24, 18, 64], [-64, -6, -30, 4], [8, -74, 20, -40]];
      for (let i = 0; i < Math.min(good, cracks.length); i++) {
        const [a, b, d, e] = cracks[i];
        line(cx + a, cy + b, cx + (a + d) / 2 + 8, cy + (b + e) / 2, ink, 3);
        line(cx + (a + d) / 2 + 8, cy + (b + e) / 2, cx + d, cy + e, ink, 3);
      }
      if (good >= 4) {
        c.save();
        c.translate(cx - 70, cy - 60);
        c.rotate(-0.6);
        R(-22, -8, 44, 16, '#f4d6b4');
        R(-6, -8, 12, 16, '#e5b98f');
        c.restore();
      }
      const angle = (rewind ? -1 : 1) * phase * Math.PI * 2;
      line(cx, cy, cx + Math.sin(angle) * 61, cy - Math.cos(angle) * 61, ink, 8);
      line(cx, cy, cx - 34, cy - 14, ink, 7);
      oval(cx - 65, cy - 88, 37, 13, ink);
      oval(cx + 65, cy - 88, 37, 13, ink);
      hero(115 + punch * 42, 195 - punch * 25, 0.76, now, { pose: punch * 90, lean: punch * 0.14, mood: win ? 'happy' : 'shock' });
      if (rewind) T('◀◀ 06:59', 88, 50, 24, ink);
      if (win || punch > 0.54) {
        impact(193 + punch * 28, 141, 41, gold);
        star(217 + punch * 25, 137, 26, paper);
      }
      break;
    }
    case 1: {
      const phase = q.p / q.period;
      // 逃げる椅子は連打の合図
      const fleeing = r.type === 'mashRound';
      const distance = fleeing ? Math.min(1, roundPress / r.goal) : phase;
      // 見下ろし視点で、道が斜めに流れる
      shape([[0, 275], [150, 307], [640, 40], [584, 0]], '#52829b');
      for (let i = 0; i < 7; i++) {
        const t = (i / 7 + 1 - distance) % 1;
        const x = 591 - 618 * t;
        const y = 26 + 318 * t;
        line(x, y, x + 55, y - 28, paper, 5);
      }
      const x = fleeing ? 456 - distance * 123 : 490 - distance * 300;
      const y = fleeing ? 104 + distance * 62 : 91 + distance * 146;
      if (fleeing) {
        for (const [dx, dy] of [[-54, -18], [6, -42], [72, 20]]) chair(x + dx, y + dy, 0.63);
        slab(x - 79, y + 22, 163, 52, '#625b94');
        T('客先', x, y + 44, 24, paper);
        line(x - 54, y + 76, x - 72 + bop * 19, y + 101, ink, 16);
        line(x + 57, y + 76, x + 74 - bop * 19, y + 97, ink, 16);
      } else {
        slab(490, 54, 103, 32, '#466681');
        T('駅', 542, 70, 21, paper);
      }
      const yankee = !fleeing && r.word === 'ヤンキー';
      const ride = !fleeing && !!outcome?.ride;
      const since = outcome ? now - outcome.at : 0;
      // 判定の瞬間に、障害物が主人公の目の前（230, 217）に来るように流す
      const rel = (q.p - q.target) / q.period;
      const ox = 230 - rel * 300;
      const oy = 217 + rel * 146;
      if (!fleeing && !ride) {
        if (yankee && outcome?.ok) {
          // パンチでヤンキーが回りながら吹っ飛ぶ
          const t = Math.min(1, since / 420);
          c.save();
          c.translate(232 + t * 330, 235 - t * 190 + t * t * 60);
          c.rotate(t * 7);
          commuteObstacle(r.word, 0, 0, now);
          c.restore();
          if (t < 0.5) {
            impact(240, 180, 44, gold);
            star(240, 180, 20, paper);
          }
          T('ﾄﾞｺﾞｫ!', 300, 120, 26, red);
        } else commuteObstacle(r.word, ox, oy + 18, now);
      }
      oval(158, 254, 39, 11, '#487e9355');
      if (ride) {
        // 自転車に飛び乗って、そのまま駅のほうへ走り出す
        const hx = 151 + Math.min(110, since * 0.22);
        const hy = 191 - Math.min(110, since * 0.22) * 0.48;
        hero(hx, hy - 34, 0.85, now, { run: bop * 12, lean: 0.2, mood: 'happy' });
        commuteObstacle('自転車', hx + 6, hy + 66, now);
        T('自転車ゲット！ +150', hx + 60, hy - 120, 22, gold);
      } else {
        // ヤンキーには跳ばずに踏み込んで殴る
        const hx = yankee ? 151 + punch * 44 : 151 + (fleeing ? distance * 90 : punch * 31);
        const hy = yankee ? 191 : 191 - punch * 66;
        const lean = yankee ? 0.37 + punch * 0.14 : 0.37;
        // よけ損ねた直後は、ぶつかった障害物に合わせてよろける
        const hitBy = !fleeing && outcome && !outcome.ok ? r.word : '';
        const wobble = hitBy ? Math.sin(since / 40) * 0.12 * Math.max(0, 1 - since / 600) : 0;
        hero(hx, hy, 0.85, now, { run: bop * 30, pose: yankee ? punch * 90 : 0, lean: lean + wobble });
        const cry: Record<string, string> = {
          'うんち': 'ﾍﾞﾁｬｯ…', 'ヤンキー': 'ｵﾗｧ! ﾋﾞﾘｨ!', '自転車': 'チリリン! ｷｷｰ!', 'バナナ': 'ツルーン!', '巨大ハト': 'ポッ… ﾎﾟﾄｯ', '工事中コーン': 'ｶﾎﾟｯ!',
        };
        if (hitBy) T(cry[hitBy] ?? 'ドテッ!', 250, 112 - Math.min(20, since / 20), 24, red);
        // うんちを踏むと、しばらく茶色いしぶきが飛ぶ
        if (hitBy === 'うんち' && since < 300) for (let i = 0; i < 5; i++) C(hx - 30 + i * 15, hy + 80 - since * 0.08 * (1 + (i % 3)), 4, '#8a5a34');
        if (hitBy === 'ヤンキー' && since < 300) for (let i = 0; i < 4; i++) R(hx + 40 + since * 0.2 + i * 10, hy - 20 + i * 14 - since * 0.05, 9, 6, '#34446d');
      }
      break;
    }
    case 2: {
      const depth = demo ? 0.78 : Math.min(1.12, (q.p / q.period) * 0.8 + beat * 0.32);
      // 長押し以外（改札、チャージの連打）は押しつぶされたまま
      const compress = r.type !== 'hold' ? 0.63 : 1 - depth * (held ? 0.2 : 0.44);
      const cx = 320;
      const cy = 136;
      for (const [x, y] of [[0, 0], [640, 0], [0, 307], [640, 307]]) line(cx, cy, x, y, '#56788d', 8);
      for (let row = 0; row < 4; row++) {
        const size = 24 + row * 29 + depth * 38;
        c.strokeStyle = '#51768d';
        c.lineWidth = 5;
        c.strokeRect(cx - size * 2, cy - size * 0.67, size * 4, size * 1.34);
      }
      for (let i = 0; i < 5; i++) {
        const x = 320 + (i - 2) * (66 + depth * 34);
        const y = 124 + depth * 83;
        if (i === 2) {
          hero(x, y, 0.78 + depth * 0.42, now, { squash: compress, pose: held ? 31 : 0 });
          continue;
        }
        const size = 25 + depth * 22;
        slab(x - size, y - size, 2 * size, 1.5 * size, '#f5b891');
        R(x - size, y - size, 2 * size, 13, ink);
        for (const offset of [-0.45, 0.45]) R(x + offset * size - 5, y - size * 0.25, 10, 6, ink);
        R(x - 13, y + size * 0.1, 26, 5, ink);
      }
      if (held) impact(318, 168, 107, green);
      break;
    }
    case 3: {
      faceCrowd(frozenNow, cold, win);
      const stuck = !!outcome?.stuck;
      const bowed = r.type === 'bow' ? Math.min(198, bowAngleNow) : punch * 28;
      if (stuck) {
        // お辞儀しすぎて頭から床に刺さる
        R(0, 251, 640, 53, '#aaa8bd');
        oval(220, 252, 54, 11, ink);
        for (let i = 0; i < 4; i++) line(220, 252, 155 + i * 41, 254 + (i % 2) * 31, '#685878', 4);
        c.save();
        c.translate(218, 207);
        c.rotate(Math.PI + 0.13);
        hero(0, 0, 0.86, now, { run: bop * 17, mood: 'shock' });
        c.restore();
        R(126, 255, 185, 42, '#aaa8bd');
      } else {
        c.save();
        c.translate(212, 207);
        c.rotate(((bowed > 100 ? 100 + (bowed - 100) * 0.52 : bowed) * Math.PI) / 180);
        hero(0, 0, 0.88, now, { mood: win ? 'happy' : cold ? 'shock' : '' });
        c.restore();
      }
      const zoom = r.type === 'bow' ? 0.77 + r.goal / 500 + Math.min(0.47, (q.p / q.period) * 0.55) : 0.91;
      // 部長は 3 人が 1 人にまとまって現れる
      const merging = r.word === '部長';
      const spread = (1 - Math.min(1, (q.p / q.period) * 2.1)) * 81;
      if (merging) {
        for (let i = -1; i <= 1; i++) {
          if (spread > 10) actor(455 + i * spread, 194, 0.57, 4, { mood: win ? 'happy' : '' });
        }
        if (spread <= 34 && !cold) {
          impact(455, 153, 93, gold);
          star(455, 102, 22, gold);
        }
      }
      if (!merging || spread <= 34) actor(457, 205, zoom, 4, { mood: win ? 'happy' : '', pose: r.goal >= 150 ? 22 : 0 });
      if (r.type === 'bow') {
        if (!stuck) {
          const aim = Math.min(100, r.goal) + Math.max(0, r.goal - 100) * 0.52;
          const angle = (aim * Math.PI) / 180;
          const x = 212 + Math.sin(angle) * 64;
          const y = 207 - Math.cos(angle) * 64;
          c.save();
          c.setLineDash([5, 6]);
          line(212, 207, x, y, '#615b8599', 3);
          c.restore();
          star(x, y, 8, green);
        }
        const stars = r.goal === 180 ? 4 : r.goal >= 90 ? 3 : r.goal >= 45 ? 2 : 1;
        for (let i = 0; i < stars; i++) star(422 + i * 35, 79, 13);
      } else if (!r.go) {
        slab(486, 139, 23, 49, '#2c435d');
        R(491, 146, 13, 28, '#86d8df');
      }
      if (cold) {
        for (let i = 0; i < 3; i++) line(99 + i * 220, 134, 215, 195, '#55547448', 2);
      }
      break;
    }
    case 4: {
      const work = artGroup();
      const phase = q.p / q.period;
      if (work === 0) {
        // メンションの嵐
        R(0, 0, 640, 307, '#696591');
        hero(318, 169 + Math.max(0, phase - 0.28) * 75, 0.91, now, { pose: punch * 55 });
        for (let i = 0; i < 9; i++) {
          const x = 20 + ((i * 131) % 551);
          const y = ((i * 0.227 + phase * 1.16) % 1) * 277 - 32;
          chatTile(x, y, 78, i + cueIndex * 9);
        }
        for (let i = 0; i < 5; i++) chatTile(218 + (i % 3) * 71, 238 - Math.floor(i / 3) * 28 - Math.max(0, phase - 0.25) * 107, 96, 100 + cueIndex * 7 + i);
        chatTile(274, 22 + phase * 129, 103, 99 + cueIndex * 24);
        if (win) impact(320, 154, 84, green);
      } else if (work === 1 || work === 2) {
        // 承認ワークフロー
        R(0, 0, 640, 307, '#b6d4e1');
        digitalWindow(97, 53, 455, 198, '#eeeafd', '承認ワークフロー');
        for (let i = 0; i < 3; i++) {
          const x = 174 + i * 142;
          if (i < 2) line(x, 148, x + 141, 148, '#726e97', 6);
          C(x, 148, 30, ink);
          C(x, 148, 24, i === 2 ? '#c9c3d1' : green);
          T(i === 2 ? '…' : '✓', x, 148, 26, ink);
        }
        T('あと１人：オフライン', 328, 212, 24, ink);
        const elusive = 493 + Math.sin(phase * Math.PI * 2) * 53;
        actor(elusive, 157, 0.49, 4, { ghost: true, mood: 'shock', run: bop * 23 });
        hero(142, 243, 0.54, now, { pose: punch * 34 });
      } else if (work === 3) {
        // 会議の延長とオンライン飲み会。画面が傾いていく
        R(0, 0, 640, 307, '#2d2547');
        c.save();
        c.translate(320, 155);
        const drinks = r.word.includes('飲み会');
        c.rotate(0.08 + phase * 0.28 + (drinks ? 0.19 : 0));
        digitalWindow(-207, -114, 414, 202, '#564967', drinks ? 'オンライン飲み会' : '会議　延長中');
        for (let i = 0; i < 4; i++) {
          const x = -191 + (i % 2) * 198;
          const y = -80 + Math.floor(i / 2) * 82;
          slab(x, y, 181, 68, i === 2 ? '#ee93ad' : '#8a9ed1');
          actor(x + 91, y + 40, 0.34, 4, { mood: win ? 'happy' : cold ? '' : i === 2 ? 'shock' : '', pose: win ? bop * 26 : i === 2 ? 29 : 0 });
          if (i === 2 && !cold) {
            if (drinks) {
              slab(x + 126, y + 24, 22, 26, '#ffc75c');
              R(x + 127, y + 23, 20, 8, paper);
              for (let j = 0; j < 3; j++) C(x + 145 + j * 7, y + 10 - ((phase * 23 + j * 11) % 20), 4, paper);
            } else {
              line(x + 129, y + 22, x + 153, y + 46, ink, 5);
              oval(x + 151, y + 49, 19, 9, '#e86d9a');
              C(x + 160, y + 52, 5, ink);
            }
          }
        }
        c.restore();
        const wave = phase * 41 + 27;
        for (let i = 0; i < 3; i++) {
          c.strokeStyle = '#ffdc70';
          c.lineWidth = 4;
          c.beginPath();
          c.ellipse(174, 190, wave + i * 17, 20 + i * 9, 0, -0.85, 0.85);
          c.stroke();
        }
        slab(459, 236, 132, 40, '#ee7794');
        T('ミュート忘れ', 525, 256, 17, ink);
      } else if (work === 4) {
        // 仕様変更。3つの画面すべてで自分が作業している
        R(0, 0, 640, 307, '#302449');
        const colors = ['#93abe1', '#efa2bd', '#90ccb3'];
        for (let i = 0; i < 3; i++) {
          const x = 16 + i * 207;
          const y = 35 + (i === 1 ? 17 : 0);
          digitalWindow(x, y, 194, 222, colors[i], ['チャット', '会議', '設定'][i]);
          actor(x + 96, y + 77, 0.49, 4, { mood: win ? 'happy' : 'shock', lean: (i - 1) * 0.14, pose: punch * 31 });
          if (phase > 0.56 && i === cueIndex % 3) {
            slab(x + 65, y + 40, 63, 50, '#a7e2d8');
            R(x + 76, y + 53, 13, 6, ink);
            R(x + 104, y + 53, 13, 6, ink);
            oval(x + 97, y + 73, 13, 7, ink);
            line(x + 96, y + 40, x + 96, y + 29, ink, 3);
            C(x + 96, y + 28, 5, gold);
          }
          const active = i === cueIndex % 3;
          const urgency = Math.max(0, 1 - phase * (1 + i * 0.27));
          R(x + 15, y + 137, 163, 6, '#574779');
          R(x + 15, y + 137, 163 * urgency, 6, i === 2 ? red : gold);
          const controlX = x + 31 + Math.sin(phase * 5 + i) * 13;
          slab(controlX, y + 153, 126, 31, active ? (win ? green : '#ffcc56') : '#a69bbb');
          T(active ? (win ? '✓' : '押す！') : '…', controlX + 63, y + 169, 17, ink);
          C(x + 158, y + 33, 14, red);
          T(String(7 + Math.floor((phase + i) * 6)), x + 158, y + 33, 12, paper);
        }
        if (q.preview) {
          for (let i = 0; i < 13; i++) R(207 + (i % 2) * 207 + (i % 3) * 8, 50 + ((i * 31) % 209), 9 + (i % 3) * 5, 8 + (i % 4) * 3, colors[i % 3]);
        }
        slab(225, 262, 190, 30, '#e97eaa');
        T('また仕様変更', 320, 278, 19, ink);
      } else {
        // 金曜の本番反映
        R(0, 0, 640, 307, '#3e2b51');
        digitalWindow(212, 44, 389, 204, '#efe1f0', '金曜　17:59');
        slab(247, 108, 316, 63, '#e9556d');
        T('本番に反映', 405, 140, 31, paper);
        T('リリースは月曜', 407, 212, 24, ink);
        hero(111, 192, 0.91, now, { mood: 'shock', pose: win ? 0 : 38 });
        if (cold) stalledWindow('反映しました');
      }
      break;
    }
    case 5:
      toiletArt(now, q, r, demo);
      break;
    case 6: {
      const topic = artGroup();
      if (artCue?.special) lunchBento(now, q, r, demo);
      else if (topic < 2) lunchLine(now, q, topic === 1, win);
      else if (topic === 2) lunchBoss(now, q, win);
      else if (topic === 3) lunchSeats(now, q, win);
      else lunchMeeting(now, q, outcome);
      lunchClock();
      break;
    }
    case 7: {
      const phase = q.p / q.period;
      const closing = demo ? 0.82 : Math.min(1, phase * 0.9 + beat * 0.2);
      const form = slot >= 6;
      R(0, 0, 640, 307, form ? '#673756' : '#2f2e53');
      for (const [x, y] of [[0, 0], [640, 0], [0, 306], [640, 306]]) line(320, 134, x, y, '#a56f8b', 5);
      for (let i = 0; i < 3; i++) {
        const x = 27 + i * 204;
        const y = 42 + (i % 2) * 143;
        digitalWindow(x, y, 178, 105, form ? '#8e355b' : '#354064', i === 0 ? '監視' : i === 1 ? '障害通知' : '締め切り');
        for (let j = 0; j < 4; j++) R(x + 17 + j * 36, y + 76 - j * 7, 20, 10 + j * 7, form ? red : '#ac8bb9');
      }
      const size = 0.63 + closing * 0.94;
      const x = 361;
      // 魔王も拍で弾む
      const y = 156 - punch * 17 - beatBounce(artBeat) * 4;
      if (form) {
        c.save();
        c.translate(x, y);
        c.scale(size, size);
        digitalWindow(-103, -72, 206, 144, '#ef779c', '最終確認フォーム');
        shape([[-101, -47], [-119, -106], [-74, -71]], red);
        shape([[100, -47], [119, -106], [73, -71]], red);
        R(-62, -22, 31, 13, ink);
        R(31, -22, 31, 13, ink);
        oval(0, 17, 36, 19, ink);
        slab(-51, 44, 102, 18, '#fdd0db');
        T('再確認', 0, 53, 14, ink);
        c.restore();
      } else {
        actor(x, y, size, 4, { pose: beat * 69, mood: 'shock', skin: '#e17a91' });
        for (const dir of [-1, 1]) shape([[x + dir * 47, y - 74 * size], [x + dir * 63, y - 105 * size], [x + dir * 20, y - 90 * size]], red);
        // 反撃が決まるたびに、魔王にばんそうこうと青あざが増える
        c.save();
        c.translate(x, y);
        c.scale(size, size);
        const patches: [number, number, number][] = [[-22, -62, -0.5], [26, -30, 0.4], [-10, 20, 0.2], [20, -82, -0.3]];
        for (let i = 0; i < Math.min(good, patches.length); i++) {
          c.save();
          c.translate(patches[i][0], patches[i][1]);
          c.rotate(patches[i][2]);
          R(-14, -5, 28, 10, '#f4d6b4');
          R(-4, -5, 8, 10, '#e5b98f');
          c.restore();
        }
        if (good >= 5) oval(24, -48, 12, 9, '#6b4f8a99');
        c.restore();
      }
      // 残業が進むと壁の時計が溶けていく
      const melt = Math.min(74, (slot + phase) * 5.2);
      c.save();
      c.translate(548, 108);
      c.rotate(0.1 + melt * 0.004);
      oval(0, 0, 41, 34, ink);
      shape([[-30, -1], [27, -4], [26, 22 + melt * 0.44], [15, 41 + melt], [0, 33 + melt * 0.77], [-15, 28 + melt * 0.4]], ink);
      oval(0, 0, 34, 28, paper);
      shape([[-24, 3], [21, 1], [20, 20 + melt * 0.44], [14, 33 + melt], [2, 25 + melt * 0.77], [-11, 20 + melt * 0.4]], paper);
      const hand = (slot + phase) * 0.68;
      line(0, 0, Math.sin(hand) * 23, -Math.cos(hand) * 23, ink, 4);
      line(0, 0, -13, 7, ink, 4);
      if (melt > 38) oval(14, 50 + melt + phase * 15, 6, 9, paper);
      c.restore();
      const shake = Math.sin(frozenNow / 36) * 5;
      slab(62 + shake, 64, 48, 78, '#e9556d');
      T('☎', 86 + shake, 105, 29, paper);
      impact(85, 103, 43, '#e78bad');
      hero(143 + punch * 45, 225 - punch * 18, 0.75, now, { pose: punch * 72, lean: punch * 0.18 });
      if (win) {
        impact(269, 136, 53, green);
        star(269, 136, 27);
      }
      if (acc.secret && now < flashUntil) heart(288, 141, 1.11, '#ff719e');
      if (!r.go && r.type === 'choice' && cold) stalledWindow('ゲームは動作中');
      break;
    }
    case 8: {
      C(542, 65, 38, '#fae398');
      for (let i = 0; i < 6; i++) {
        const x = 5 + i * 114;
        const y = 225 + (i % 2) * 17;
        slab(x, y, 84, 65, '#4b5a82');
        shape([[x - 7, y], [x + 76, y], [x + 35, y - 35]], '#71658f');
        R(x + 18, y + 17, 13, 12, paper);
      }
      // 家より大きなゴミ袋
      const bagX = 371;
      const bagY = demo ? 131 : 100 + (q.p / q.period) * 89 - punch * 46;
      shape([[bagX - 34, bagY - 102], [bagX - 73, bagY - 152], [bagX + 57, bagY - 149], [bagX + 28, bagY - 102]], '#76c9a3');
      oval(bagX, bagY + 6, 144, 110, ink);
      oval(bagX, bagY + 6, 137, 103, '#76c9a3');
      line(bagX - 28, bagY - 98, bagX + 28, bagY - 98, ink, 12);
      heart(bagX, bagY + 24, 0.9, '#c3ebbd');
      line(154, 177 - punch * 31, bagX - 101, bagY - 33, paper, 5);
      hero(131, 210 - punch * 63, 0.75, now, { pose: 51, run: bop * 21, lean: -0.19, mood: 'shock' });
      if (!r.go) T('♻', 528, 171, 62, paper);
      break;
    }
  }
  // 成功・失敗の直後に、ステージごとの擬音を出す（通勤は障害物ごとに別で出す）
  if (outcome && idx !== 1 && state === 'play' && !demo) {
    const since = now - outcome.at;
    const okWords = ['ｺﾞﾝｯ!', '', 'ﾌﾝﾊﾞﾘ!', 'おぉ…!', '片付いた!', 'ｽｯｷﾘ!', 'もぐっ!', 'ｸﾞﾊｯ!', 'ﾎﾟｲｯ!'];
    const ngWordsByStage = ['ジリリリ!', '', 'ﾑｷﾞｭｰ…', 'ｻﾞﾜｯ…', 'また増えた…', 'ﾓｼﾞﾓｼﾞ…', 'ｸﾞｩ〜…', 'ﾌﾊﾊﾊ!', 'ｶｧｰ!'];
    const text = outcome.ok ? okWords[idx] : ngWordsByStage[idx];
    if (text && since < 700) {
      const ty = 34 - Math.min(14, since / 30);
      T(text, 322, ty + 2, 28, ink);
      T(text, 320, ty, 28, outcome.ok ? gold : red);
    }
  }
  c.restore();
  if (cold) {
    R(0, 53, 640, 251, '#20274213');
    for (let i = 0; i < 3; i++) C(303 + i * 16, 74, 4, '#40465d');
  } else if (win) {
    star(43, 97, 13, green);
    star(594, 239, 15, green);
  }
}

/**
 * プレイ中の下の帯（y 307〜400）。標準は音符が右から流れてくるレーンと拍の点。ハード以上は指示の文言と拍の点だけ
 */
function drawPanel(now: number): void {
  if (!game) return;
  const ln = localNow();
  const y0 = 307;
  R(0, y0, 640, 93, ink);
  const r = game.round();
  const q = game.timing(ln);
  const beat = game.beatAt(ln);
  const lane = difficulty.lane;
  const listening = game.listening(ln);
  const cue = roundCue(idx, r);
  // 上の行: 指示
  if (listening) {
    T('聴く → 次の小節で同じリズム', 320, y0 + (lane ? 15 : 25), lane ? 20 : 24, gold);
  } else if (q.preview) {
    const n = Math.max(1, Math.min(4, Math.floor(beat) + 1));
    T(`${'・'.repeat(n - 1)}${n}`, 320, y0 + (lane ? 15 : 22), lane ? 22 : 32, gold);
    if (!lane) T('最初：' + cue, 320, y0 + 50, 20, '#d5cbe2');
  } else {
    const wait = r.type === 'choice' && !r.go;
    const label =
      r.type === 'mashRound' ? `連打！  ${Math.min(roundPress, r.goal)} / ${r.goal}` : r.type === 'bow' ? `${r.word}  ${r.goal}°：${cue}` : r.word ? `${cue}：${r.word}` : cue;
    T(label, 320, y0 + (lane ? 15 : 24), lane ? 20 : 26, wait ? red : paper);
  }
  if (lane) {
    // レーン: 右から流れてきて、左の線に重なったら叩く（1 小節ぶんを画面の幅に並べる）
    const bar = barMs(game.chart.bpm);
    const ly = y0 + 30;
    const lh = 26;
    const jx = 60;
    const pxPerMs = (640 - jx - 12) / bar;
    const cy = ly + lh / 2;
    R(0, ly, 640, lh, '#3a3150');
    R(jx - 2, ly - 3, 4, lh + 6, game.actionPulse(ln) ? gold : paper);
    const xOf = (ms: number) => jx + (ms - ln) * pxPerMs;
    if (listening) {
      for (const step of game.chart.listen?.steps ?? []) {
        const x = xOf(msAt(game.clock, step));
        if (x < jx - 12) continue;
        C(x, cy, 9, ink);
        C(x, cy, 7, gold);
      }
    }
    for (let k = 0; k < game.n; k++) {
      const st = game.noteState(k);
      if (st === 'ok' || st === 'miss') continue;
      const { start, end } = game.noteMs(k);
      if (start - ln > bar * 1.05) break;
      if (end < ln - 150) continue;
      const kind = game.chart.notes[k].kind;
      const x = xOf(start);
      if (kind === 'tap') {
        C(x, cy, 9, ink);
        C(x, cy, 7, green);
      } else if (kind === 'wait') {
        line(x - 7, cy - 7, x + 7, cy + 7, red, 4);
        line(x - 7, cy + 7, x + 7, cy - 7, red, 4);
      } else {
        const x0 = st === 'active' ? jx : x;
        const x1 = Math.max(x0 + 6, xOf(end));
        const col = kind === 'roll' ? gold : kind === 'bow' ? '#b497e6' : '#8fe0ff';
        R(x0, cy - 8, x1 - x0, 16, ink);
        R(x0 + 1, cy - 6, x1 - x0 - 2, 12, col);
        if (kind !== 'roll') C(x1, cy, 6, paper);
        if (st !== 'active') {
          C(x, cy, 9, ink);
          C(x, cy, 7, col);
        }
      }
    }
  }
  // 拍の点（4 拍。小節の頭は大きく）
  const cur = ((Math.floor(beat) % 4) + 4) % 4;
  const pulse = beatBounce(beat - Math.floor(beat));
  const dotY = lane ? y0 + 76 : y0 + 66;
  for (let i = 0; i < 4; i++) {
    const on = q.preview ? i <= cur : i === cur;
    C(320 - 54 + i * 36, dotY, (i === 0 ? 6 : 4.5) + (on ? pulse * 3 : 0), on ? (i === 0 ? gold : paper) : '#5b5470');
  }
  T(`${good + bad} / ${game.n}`, 598, dotY, 16, '#c9c3d1');
  // 判定の演出
  const last = reaction && now < reaction.until ? reaction : null;
  if (last) {
    if (last.ok && last.at > now - 220) impact(328, 154, 118, green);
    if (last.onBeat) {
      star(580, 61, 38, gold);
      star(617, 34, 12, paper);
    }
  }
  if (popup && now - popup.at < 450) {
    const rise = Math.min(14, (now - popup.at) / 25);
    T(popup.text, 487, 92 - rise, 26, ink);
    T(popup.text, 485, 90 - rise, 26, popup.color);
  }
}

// --- エンディングの場面 -------------------------------------------------------
function endingBackdrop(sky: string, floor: string): void {
  R(0, 0, 640, 400, sky);
  R(0, 265, 640, 135, floor);
  R(0, 265, 640, 5, ink);
}

function endingHome(): void {
  endingBackdrop('#f9d5ab', '#e5948d');
  slab(31, 44, 146, 225, '#97616e');
  slab(49, 62, 110, 189, '#c0837d');
  C(140, 157, 8, gold);
  slab(438, 44, 154, 86, '#5c5b82');
  C(548, 79, 23, '#fff0a7');
  R(511, 44, 6, 86, ink);
  R(438, 87, 154, 5, ink);
  slab(272, 38, 79, 56, paper);
  heart(311, 64, 0.58, '#e94767');
}

function endingStreet(tm: number, health: number): void {
  endingBackdrop('#444970', '#4a4162');
  C(523, 78, 43, '#fff0a7');
  for (let i = 0; i < 9; i++) {
    const x = i * 81 - 24;
    const y = 117 + (i % 3) * 27;
    slab(x, y, 69, 264 - y, i % 2 ? '#63587f' : '#565475');
    for (let j = 0; j < 3; j++) R(x + 12, y + 19 + j * 26, 28, 10, '#ffdc9088');
  }
  for (let i = 0; i < 5; i++) star(40 + i * 105, 51 + (i % 2) * 35, 5 + (i % 3), gold);
  const stride = Math.sin(tm / 78) * 32;
  const x = 135 + Math.min(1, tm / durations[0]) * 296;
  actor(x, 179 + Math.sin(tm / 78) * 7, 1.12, health, { run: stride, pose: stride, lean: 0.18, mood: health === 1 ? 'shock' : 'happy' });
  heart(540, 194, 0.91, '#f47893');
}

function endingArrival(tm: number, health: number): void {
  endingHome();
  if (ending === 4) {
    endingPartner(456, 170, 1.02, 'shock');
    c.save();
    c.translate(171, 158);
    c.rotate(-0.12);
    slab(-79, -101, 158, 202, '#524966');
    slab(-63, -83, 126, 147, paper);
    R(-63, -83, 126, 31, '#e94767');
    T('緊急通知', 0, -67, 20, paper);
    actor(0, 13, 0.34, 1, { ghost: true, mood: 'shock' });
    T('社会的に死亡', 0, 47, 19, ink);
    C(0, 80, 6, paper);
    c.restore();
    impact(275, 124, 32, '#e94767');
    return;
  }
  const happy = health >= 3 || (health === 2 && scene >= 2);
  actor(207, 175, 1.07, health, { mood: happy ? 'happy' : 'shock', lean: health === 1 ? 0.14 : 0 });
  endingPartner(443, 169, 1.05, happy ? 'happy' : health === 1 ? 'shock' : 'neutral');
  if (health === 4) {
    heart(326, 149, 1.31 + Math.sin(tm / 280) * 0.15, '#e94767');
    star(272, 115, 13);
    star(386, 100, 11);
  } else if (health === 3) {
    star(304, 136, 14);
    C(327, 126, 6, paper);
  } else if (health === 2 && scene >= 2) {
    // 渡されたパジャマ
    slab(302, 147, 79, 47, '#aca3dc');
    line(338, 150, 338, 191, ink, 3);
  } else if (health === 1) {
    for (let i = 0; i < 3; i++) C(322 + i * 21, 126, 5, ink);
    impact(386, 100, 27, '#e94767');
  }
}

function endingCredits(tm: number): void {
  R(0, 0, 640, 400, '#463954');
  C(105, 144, 75, '#ffd953');
  C(538, 149, 73, '#ff889e');
  actor(108, 155, 0.77, 4, { mood: 'happy', run: Math.sin(tm / 105) * 13, pose: 21 });
  endingPartner(538, 160, 0.76, 'happy');
  slab(211, 35, 218, 239, '#282237');
  c.save();
  c.beginPath();
  c.rect(218, 39, 203, 228);
  c.clip();
  const credits = ['限界サラリーマン', 'はっぴーらいふ', 'CAST', playerName, '愛する奥さん', '残業魔王', '巨大リュックのおじさん', '', 'SPECIAL THANKS', '新婚の二人を見守る皆様', '全国の残業戦士たち', '', '愛はすべてに勝る（たぶん）'];
  credits.forEach((text, i) => {
    const size = Math.min(i < 2 ? 18 : 15, Math.floor(190 / Math.max(1, Array.from(text).length)));
    T(text, 320, 243 + i * 25 - tm * 0.101, size, i < 2 ? gold : paper);
  });
  c.restore();
}

function endingDate(tm: number): void {
  endingBackdrop('#96dce6', '#8fbf87');
  C(506, 81, 40, '#ffe792');
  for (let i = 0; i < 6; i++) {
    const x = 30 + i * 117;
    slab(x + 9, 193, 16, 71, '#846078');
    oval(x + 17, 190, 52, 57, i % 2 ? '#70aa91' : '#86bd8c');
  }
  shape([[142, 400], [216, 266], [447, 266], [528, 400]], '#f8d0a0');
  const stride = Math.sin(tm / 100) * 18;
  actor(251, 180 + Math.sin(tm / 100) * 4, 1.04, 3, { mood: 'happy', run: stride, pose: 24 });
  endingPartner(394, 177, 1.02, 'happy');
  heart(320, 102, 1.55 + Math.sin(tm / 290) * 0.12, '#e94767');
  star(267, 51, 12, paper);
  star(378, 65, 13, paper);
  T('有給休暇　新婚デート', 320, 29, 27, ink);
}

function endingAlarm(tm: number): void {
  endingBackdrop('#ffce71', '#e5948d');
  slab(46, 41, 176, 105, '#88c9df');
  C(83, 78, 22, '#fff0a7');
  R(124, 41, 6, 105, ink);
  R(46, 92, 176, 5, ink);
  slab(38, 205, 344, 71, '#97616e');
  slab(47, 191, 318, 47, paper);
  c.save();
  c.translate(141, 210);
  c.rotate(-Math.PI / 2);
  actor(0, 0, 0.64, 3, { mood: tm > 1000 ? 'shock' : '' });
  c.restore();
  slab(163, 194, 211, 51, '#98abda');
  const shake = tm > 1000 ? Math.sin(tm / 26) * 7 : 0;
  c.save();
  c.translate(493 + shake, 164);
  c.rotate(shake * 0.025);
  oval(0, 0, 77, 72, ink);
  oval(0, 0, 70, 65, '#e9556d');
  oval(0, 0, 54, 49, paper);
  line(0, 0, 15, -31, ink, 6);
  line(0, 0, -20, 4, ink, 6);
  line(-33, -21, -7, -12, ink, 5);
  line(34, -21, 7, -12, ink, 5);
  oval(-44, -62, 24, 11, ink);
  oval(44, -62, 24, 11, ink);
  c.restore();
  if (tm > 1000) {
    impact(493, 161, 111, '#e9556d');
    T('ジリリリリ！！', 479, 272, 24, ink);
  }
  if (tm > 2400) T('……出勤か。', 310, 43, 25, ink);
}

function endingScene(now: number): void {
  const health = ends[ending].life;
  const tm = now - sceneAt;
  if (scene === 0 && ending !== 4) endingStreet(tm, health);
  else if (scene <= 2) endingArrival(tm, health);
  else if (scene === 3) endingCredits(tm);
  else if (scene === 5 && ending !== 5) endingArrival(tm, health);
  else if (ending === 5) endingDate(tm);
  else endingAlarm(tm);
  if (state !== 'ending' || scene >= 5) return;
  const n = Math.floor(tm / 570);
  if (n !== endNote) {
    endNote = n;
    // メロディは BGM（musicThemes.ending）が受け持つ。ここでは目覚ましの音だけ鳴らす
    const ringing = scene === 4 && ending !== 5 && tm > 1000;
    if (ringing) sound(820 + (n % 2) * 130, 0.13, 'triangle');
  }
  // 場面の切り替わりで暗転させる
  const alpha = Math.max(0, 1 - tm / 400, 1 - (durations[scene] - tm) / 400);
  if (alpha > 0) R(0, 0, 640, 400, `rgba(0,0,0,${Math.min(1, alpha)})`);
  if (scene === 3 && bonusPending && !viewing && tm >= durations[scene] - 1800) {
    R(0, 0, 640, 400, '#ffcc56');
    shape([[0, 318], [640, 235], [640, 400], [0, 400]], '#fb7884');
    star(125, 129, 26, paper);
    star(515, 129, 26, paper);
    T('THE END', 320, 151, 67, ink);
    T('ご結婚おめでとうございます。', 320, 215, 24, ink);
  }
  if (tm >= durations[scene]) nextEnding();
}

function render(): void {
  tick();
  if (state === 'play') {
    syncArt();
    updateButton();
  }
  const now = clock;
  if (isEnding()) endingScene(now);
  else if (isMenu()) titleArt(now);
  else {
    const demo = state === 'intro' || state === 'bonusIntro';
    let q: Timing = { p: demo ? artRound.target : 0, target: artRound.target, period: artRound.period, preview: false };
    if ((state === 'play' || state === 'pause') && game) {
      // 空気が凍ったら、1 拍のあいだ絵を止める（曲は止めない）
      const ln = localNow();
      const re = game.reaction;
      const artNow = game.frozen(ln) && re ? re.at : ln;
      artRound = game.round();
      q = game.timing(artNow);
      artBeat = beatPhase(game.clock, artNow);
    } else artBeat = 0;
    sceneArt(now, q, demo);
    if ((state === 'play' || state === 'pause') && game) drawPanel(now);
  }
  audio.setBgm(bgmFor());
  audio.update();
  audio.endFrame();
  setScene(state);
  requestAnimationFrame(render);
}

// 起動時はボタンの表示だけ合わせる（操作前に AudioContext を作らない）
muteBtn.textContent = mute ? '♪ OFF' : '♪ ON';
muteBtn.setAttribute('aria-pressed', String(!mute));
title();
requestAnimationFrame(() => {
  render();
  markReady();
});
