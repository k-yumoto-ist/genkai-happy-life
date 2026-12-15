// 描画の部品（図形、文字、キャラクター）。座標は 640×400 の論理座標

/** 描画先。initDraw で設定する */
export let c: CanvasRenderingContext2D;

export function initDraw(ctx: CanvasRenderingContext2D): void {
  c = ctx;
}

export const ink = '#272033';
export const paper = '#fff7de';
export const green = '#63edab';
export const red = '#ff687a';
export const gold = '#ffd953';

export type Point = [number, number];

/** 塗りつぶした長方形 */
export function R(x: number, y: number, w: number, h: number, col: string): void {
  c.fillStyle = col;
  c.fillRect(x, y, w, h);
}

/** 文字 */
export function T(s: string, x: number, y: number, size = 23, col = '#fff', align: CanvasTextAlign = 'center'): void {
  c.font = `900 ${size}px system-ui,sans-serif`;
  c.fillStyle = col;
  c.textAlign = align;
  c.textBaseline = 'middle';
  c.fillText(s, x, y);
}

/** 塗りつぶした円 */
export function C(x: number, y: number, r: number, col: string): void {
  c.fillStyle = col;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}

export function line(x: number, y: number, X: number, Y: number, col: string, w = 2): void {
  c.strokeStyle = col;
  c.lineWidth = w;
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(X, Y);
  c.stroke();
}

export function heart(x: number, y: number, s: number, col = '#e96f88'): void {
  c.save();
  c.translate(x, y);
  c.scale(s, s);
  c.fillStyle = col;
  c.beginPath();
  c.moveTo(0, 12);
  c.bezierCurveTo(-27, -6, -13, -20, 0, -9);
  c.bezierCurveTo(13, -20, 27, -6, 0, 12);
  c.fill();
  c.restore();
}

/** 縁取り付きの長方形 */
export function slab(x: number, y: number, w: number, h: number, color: string): void {
  R(x - 3, y - 3, w + 6, h + 6, ink);
  R(x, y, w, h, color);
}

/** 多角形 */
export function shape(points: Point[], color: string): void {
  c.beginPath();
  c.moveTo(...points[0]);
  for (const point of points.slice(1)) c.lineTo(...point);
  c.closePath();
  c.fillStyle = color;
  c.fill();
}

export function oval(x: number, y: number, rx: number, ry: number, color: string): void {
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  c.fillStyle = color;
  c.fill();
}

export function star(x: number, y: number, size: number, color = gold): void {
  shape(
    [
      [x, y - size], [x + size * 0.22, y - size * 0.22], [x + size, y], [x + size * 0.22, y + size * 0.22],
      [x, y + size], [x - size * 0.22, y + size * 0.22], [x - size, y], [x - size * 0.22, y - size * 0.22],
    ],
    color,
  );
}

/** 当たったときの放射線 */
export function impact(x: number, y: number, size: number, color: string): void {
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    line(x + Math.cos(a) * size * 0.78, y + Math.sin(a) * size * 0.78, x + Math.cos(a) * size, y + Math.sin(a) * size, color, 5);
  }
}

export interface ActorOptions {
  pose?: number;
  mood?: string;
  run?: number;
  ghost?: boolean;
  squash?: number;
  lean?: number;
  skin?: string;
}

/** 人物。health は服装（4: スーツ 〜 0: 最低限） */
export function actor(x: number, y: number, size: number, health: number, opts: ActorOptions = {}): void {
  const { pose = 0, mood = '', run = 0, ghost = false, squash = 1, lean = 0 } = opts;
  let skin = opts.skin ?? '#f6b88f';
  c.save();
  c.translate(x, y);
  c.rotate(lean);
  c.scale(size / squash, size * squash);
  if (ghost) {
    c.globalAlpha = 0.36;
    skin = '#c9f5ff';
  }
  const clothes = ['#a05337', '#ad683b', '#b77943', '#fff1e6', '#34446d'];
  const eyes = mood === 'shock';
  const polished = mood === 'polished';
  const smile = mood === 'happy' || polished;
  for (const side of [-1, 1]) {
    const xx = side * 25;
    const step = run * side;
    line(xx, 42, xx + step, 94 - Math.abs(step) * 0.43, ink, 24);
    line(xx, 44, xx + step, 90 - Math.abs(step) * 0.43, health >= 3 ? '#34446d' : skin, 17);
    slab(xx + step - 12, 88 - Math.abs(step) * 0.43, 29, 12, health >= 3 ? ink : skin);
  }
  slab(-42, -6, 84, 57, health >= 3 ? clothes[health] : skin);
  slab(-59, 1 + pose * 0.36, 15, 45, health >= 3 ? clothes[health] : skin);
  slab(44, -5 - pose * 0.62, 18 + Math.max(0, pose * 0.48), 36, health >= 3 ? clothes[health] : skin);
  C(57 + Math.max(0, pose * 0.48), 27 - pose * 0.62, 12, skin);
  if (health === 4) shape([[-7, -6], [8, -6], [5, 32], [0, 39], [-6, 32]], '#ea526f');
  if (health === 3) {
    shape([[9, 51], [14, 20], [20, 35], [25, 25], [30, 51]], skin);
    R(-20, 18, 16, 4, ink);
  }
  if (health <= 2) {
    slab(-39, 33, 78, 28, '#e94767');
    heart(0, 47, 0.53, paper);
  }
  if (health === 2) {
    // 上半身裸。胸と へそ を描き、ネクタイだけが首に残っている
    C(-18, 10, 3, '#d9826a');
    C(18, 10, 3, '#d9826a');
    C(0, 26, 2.5, '#d9826a');
    shape([[-7, -6], [8, -6], [3, 2], [-2, 2]], '#ea526f');
    shape([[-2, 2], [3, 2], [9, 30], [3, 37], [-3, 30]], '#ea526f');
  }
  slab(-45, -83, 90, 75, skin);
  shape([[-49, -74], [-43, -94], [19, -103], [45, -92], [51, -65], [25, -78], [-21, -70], [-35, -58]], ink);
  if (health === 1) {
    line(-21, -99, 25, -94, paper, 12);
    for (const [ax, ay] of [[-23, -104], [-24, -94], [27, -99], [25, -89]]) C(ax, ay, 6, paper);
  }
  for (const xx of [-25, 24]) {
    if (eyes) {
      const ox = xx * 1.19;
      oval(ox, -49, 16, 19, paper);
      C(ox + 4, -51, 6, ink);
      line(ox + 13, -37, ox + 10, -12, '#8edfff', 6);
      C(ox + 10, -10, 4, '#8edfff');
    } else if (polished) {
      line(xx - 9, -54, xx + 9, -57, ink, 3);
      line(xx - 8, -46, xx + 8, -48, ink, 4);
      star(xx + 11, -41, 5, paper);
    } else if (smile) {
      line(xx - 9, -45, xx, -52, ink, 4);
      line(xx, -52, xx + 9, -45, ink, 4);
    } else R(xx - 7, -50, 13, 5, ink);
  }
  if (eyes) {
    oval(0, -21, 27, 20, ink);
    oval(1, -11, 11, 5, '#f1819e');
  } else if (smile) {
    oval(0, -27, 23, 13, ink);
    R(-17, -31, 34, 5, paper);
  } else R(-16, -27, 32, 4, ink);
  c.restore();
}

/** 妻（エンディング用） */
export function endingPartner(x: number, y: number, size: number, mood: string): void {
  c.save();
  c.translate(x, y);
  c.scale(size, size);
  slab(-48, -86, 96, 118, '#54344b');
  slab(-37, -73, 74, 65, '#f6b88f');
  shape([[-48, -60], [-48, -91], [37, -94], [48, -61], [8, -76], [-24, -63]], ink);
  for (const side of [-1, 1]) {
    const sx = side * 24;
    slab(sx - 12, 43, 21, 51, '#f6b88f');
    slab(sx - 15, 86, 28, 13, paper);
    slab(side < 0 ? -54 : 40, 10, 14, 43, '#f4a2b9');
  }
  slab(-38, -5, 76, 50, '#f4a2b9');
  shape([[-38, 30], [38, 30], [52, 75], [-52, 75]], ink);
  shape([[-35, 34], [35, 34], [45, 69], [-45, 69]], '#a7a6db');
  for (const ex of [-20, 20]) {
    if (mood === 'happy') {
      line(ex - 8, -44, ex, -51, ink, 4);
      line(ex, -51, ex + 8, -44, ink, 4);
      oval(ex, -34, 8, 4, '#f18c9f');
    } else if (mood === 'shock') {
      oval(ex, -43, 11, 14, paper);
      C(ex - 3, -44, 4, ink);
    } else R(ex - 7, -46, 14, 4, ink);
  }
  if (mood === 'happy') oval(0, -26, 16, 9, ink);
  else if (mood === 'shock') oval(0, -25, 9, 11, ink);
  else R(-12, -27, 24, 4, ink);
  c.restore();
}

/** 客先の椅子 */
export function chair(x: number, y: number, size: number): void {
  c.save();
  c.translate(x, y);
  c.scale(size, size);
  slab(-30, -50, 60, 61, '#f290a4');
  slab(-40, 15, 81, 24, '#625b94');
  line(0, 40, 0, 74, ink, 8);
  line(-31, 73, 31, 73, ink, 7);
  C(-32, 76, 7, ink);
  C(32, 76, 7, ink);
  c.restore();
}

/** 通勤ステージの障害物。(x, y) は足もとの中心。名前に合う絵がなければ謎の物体を描く */
export function commuteObstacle(name: string, x: number, y: number, now: number): void {
  const bob = Math.sin(now / 90);
  c.save();
  c.translate(x, y);
  oval(0, 4, 40, 10, '#2b4f6355');
  switch (name) {
    case 'うんち': {
      // 3段のとぐろ。ハエが周りを飛ぶ
      oval(0, -6, 34, 14, ink);
      oval(0, -8, 30, 11, '#8a5a34');
      oval(0, -22, 24, 11, ink);
      oval(0, -24, 20, 9, '#9c6a3f');
      oval(0, -36, 15, 9, ink);
      oval(0, -38, 11, 7, '#ad7a4c');
      shape([[-4, -44], [6, -56], [5, -42]], '#ad7a4c');
      C(-7, -24, 4, paper);
      C(7, -24, 4, paper);
      C(-6, -24, 2, ink);
      C(8, -24, 2, ink);
      for (let i = 0; i < 2; i++) {
        const a = now / 140 + i * Math.PI;
        C(Math.cos(a) * 38, -46 + Math.sin(a * 1.7) * 10, 3, ink);
      }
      for (let i = 0; i < 3; i++) line(-14 + i * 14, -60 - i % 2 * 4, -10 + i * 14, -74 + bob * 3, '#6b8a4c', 3);
      break;
    }
    case 'ヤンキー': {
      // うんこ座りでガンを飛ばす。リーゼントが揺れる
      oval(-16, -6, 14, 8, ink);
      oval(16, -6, 14, 8, ink);
      slab(-24, -40, 48, 30, '#3f3a63');
      slab(-22, -74, 44, 36, '#e8eaf2');
      line(-4, -70, 6, -44, '#c7cad6', 3);
      oval(0, -88, 20, 19, ink);
      oval(0, -88, 17, 16, '#f3be97');
      oval(10 + bob * 2, -108, 26, 10, ink);
      oval(10 + bob * 2, -109, 22, 7, '#3a2a2a');
      line(-11, -93, -3, -90, ink, 3);
      line(11, -93, 3, -90, ink, 3);
      line(-5, -79, 5, -81, ink, 3);
      T('ｱｧ?', 32, -118, 16, red);
      break;
    }
    case '自転車': {
      // 走ってくる自転車。ベルの音マーク付き
      const spin = now / 60;
      for (const wx of [-30, 30]) {
        C(wx, -18, 19, ink);
        C(wx, -18, 14, '#d9e8ee');
        line(wx - Math.cos(spin) * 13, -18 - Math.sin(spin) * 13, wx + Math.cos(spin) * 13, -18 + Math.sin(spin) * 13, ink, 2);
        C(wx, -18, 3, ink);
      }
      line(-30, -18, -4, -44, '#e05a5a', 6);
      line(-4, -44, 24, -44, '#e05a5a', 6);
      line(-4, -44, 0, -18, '#e05a5a', 6);
      line(0, -18, 24, -44, '#e05a5a', 6);
      line(24, -44, 30, -18, '#e05a5a', 6);
      line(-10, -54, 4, -54, ink, 6);
      line(26, -44, 22, -58, ink, 4);
      line(16, -60, 32, -58, ink, 4);
      slab(-38, -34, 16, 12, '#8db6c8');
      T('チリン', 36, -76 + bob * 3, 15, ink);
      break;
    }
    case 'バナナ': {
      // バナナの皮。踏んだら滑る
      oval(0, -6, 26, 9, ink);
      oval(0, -7, 22, 6, '#f5d649');
      for (const [px, py, rot] of [[-22, -4, -0.6], [22, -4, 0.6], [0, -2, 0]] as [number, number, number][]) {
        c.save();
        c.translate(px, py);
        c.rotate(rot);
        oval(0, 0, 9, 16, ink);
        oval(0, 0, 6, 13, '#f8e47a');
        c.restore();
      }
      R(-3, -22, 6, 10, '#6b5a2b');
      for (let i = 0; i < 3; i++) star(-26 + i * 26, -34 + (i % 2) * 6 + bob * 3, 5, paper);
      break;
    }
    case '巨大ハト': {
      // 道をふさぐ巨大なハト。首を前後に振る
      const peck = Math.max(0, Math.sin(now / 120)) * 8;
      line(-10, -4, -12, 6, '#e07a5f', 4);
      line(10, -4, 12, 6, '#e07a5f', 4);
      oval(0, -30, 42, 30, ink);
      oval(0, -30, 38, 26, '#9aa3b5');
      oval(-20, -34, 22, 14, '#7c8597');
      oval(22 + peck, -62, 18, 17, ink);
      oval(22 + peck, -62, 15, 14, '#8b94a8');
      oval(16 + peck * 0.5, -46, 12, 8, '#6fae9a');
      C(27 + peck, -66, 5, '#f4a23a');
      C(28 + peck, -66, 2, ink);
      shape([[36 + peck, -62], [48 + peck, -58], [36 + peck, -55]], '#f0c26b');
      T('ポッ', -34, -78, 15, ink);
      break;
    }
    case '工事中コーン': {
      // 赤白のカラーコーンと点滅ランプ
      for (const cx of [-26, 26]) {
        shape([[cx - 18, 0], [cx - 4, -56], [cx + 4, -56], [cx + 18, 0]], ink);
        shape([[cx - 14, -2], [cx - 2, -52], [cx + 2, -52], [cx + 14, -2]], '#f2643f');
        shape([[cx - 10, -18], [cx - 7, -32], [cx + 7, -32], [cx + 10, -18]], paper);
        R(cx - 21, -4, 42, 7, ink);
      }
      slab(-24, -40, 48, 9, '#f6d24a');
      C(0, -50, 6, Math.sin(now / 110) > 0 ? '#ffdf4a' : '#8a6b23');
      break;
    }
    default: {
      // 未定義の名前でも何か出す
      oval(0, -18, 37, 23, ink);
      oval(0, -18, 34, 20, '#ecaa55');
      C(-10, -26, 6, ink);
      C(11, -26, 6, ink);
    }
  }
  c.restore();
}

/** 付箋 */
function sticky(x: number, y: number, rot: number, color: string): void {
  c.save();
  c.translate(x, y);
  c.rotate(rot);
  R(-11, -11, 22, 22, ink);
  R(-9, -9, 18, 18, color);
  R(-6, -3, 12, 2, '#00000044');
  R(-6, 2, 9, 2, '#00000044');
  c.restore();
}

/**
 * ステージ中の失敗で主人公に残る跡。actor() と同じ位置・大きさ・傾きで重ねて描く。
 * fails はそのステージの失敗回数。marks は通勤でよけ損ねた障害物の名前
 */
export function heroDamage(stage: number, fails: number, marks: ReadonlySet<string>, x: number, y: number, size: number, lean: number, squash: number, now: number): void {
  if (stage === 1 ? !marks.size : fails <= 0) return;
  c.save();
  c.translate(x, y);
  c.rotate(lean);
  c.scale(size / squash, size * squash);
  const n = Math.min(fails, 6);
  switch (stage) {
    case 0:
      // 寝不足が積み重なる：寝ぐせ → よだれ → 枕の跡
      for (let i = 0; i < Math.min(n, 3) + 1; i++) {
        const bx = -30 + i * 20;
        shape([[bx - 7, -96], [bx + (i % 2 ? 12 : -10), -128 - (i % 2) * 8], [bx + 7, -98]], ink);
      }
      if (n >= 2) {
        line(10, -24, 13, -6, '#bfe8ff', 4);
        C(13, -5, 3, '#bfe8ff');
      }
      if (n >= 3) for (let i = 0; i < 3; i++) line(-40, -40 + i * 7, -26, -42 + i * 7, '#d98b78', 2);
      if (n >= 4) T('Zz', 60, -96, 22, ink);
      break;
    case 2:
      // もみくちゃ：ネクタイが肩へ → 顔にリュックの跡 → 汗だく
      line(0, -4, 34 + n * 4, -12 + Math.sin(now / 120) * 4, '#ea526f', 9);
      if (n >= 2) {
        R(-34, -66, 24, 30, '#9a7b6a66');
        R(-30, -60, 16, 3, '#6b4e4088');
      }
      if (n >= 3) for (let i = 0; i < 3; i++) C(38 + i * 6, -70 + i * 14 + ((now / 9 + i * 13) % 12), 4, '#8edfff');
      if (n >= 4) for (const bx of [-24, 24]) line(bx - 10, 20, bx + 10, 30, '#00000044', 3);
      break;
    case 3:
      // お辞儀の失敗：冷や汗が増え、3回目からおでこにたんこぶ
      for (let i = 0; i < Math.min(n, 4); i++) {
        const sx = i % 2 ? 48 : -50;
        const sy = -78 + i * 16 + ((now / 14 + i * 9) % 10);
        C(sx, sy, 5, '#8edfff');
        shape([[sx - 4, sy - 1], [sx, sy - 11], [sx + 4, sy - 1]], '#8edfff');
      }
      if (n >= 3) {
        oval(-8, -86, 14, 10, '#e2706d');
        oval(-11, -89, 5, 3, '#ffffff88');
      }
      break;
    case 4: {
      // 未処理のタスクが付箋になって体に貼りつく
      const spots: [number, number, number][] = [[-22, 8, -0.3], [18, 30, 0.25], [-30, -60, 0.4], [30, -40, -0.2], [-4, 40, 0.1], [10, -88, -0.35]];
      const colors = ['#ffe36e', '#ff9fb8', '#8fe3c7', '#9fc6ff'];
      for (let i = 0; i < n; i++) sticky(spots[i][0], spots[i][1], spots[i][2] + Math.sin(now / 300 + i) * 0.05, colors[i % 4]);
      break;
    }
    case 5:
      // 我慢の限界：顔が青ざめ、足が内股でふるえる
      oval(0, -46, 45, 37, `rgba(110,150,230,${Math.min(0.55, n * 0.14)})`);
      for (let i = 0; i < Math.min(n, 3); i++) line(-30 + i * 10, -76, -26 + i * 10, -64, '#5d6fb3', 3);
      if (n >= 2) for (const side of [-1, 1]) line(side * 40 + Math.sin(now / 30) * 3, 70, side * 50, 64, ink, 2);
      if (n >= 3) T('ﾌﾞﾙﾌﾞﾙ', 0, -122, 18, '#3a4f9e');
      break;
    case 6:
      // 昼食の失敗：おなかが鳴り、カレーのしみ、ほおにご飯つぶ
      if (n >= 1) T('ｸﾞｩ〜', 56, 34, 16, ink);
      if (n >= 2) {
        oval(-14, 24, 13, 9, '#d9932e');
        C(-4, 32, 5, '#d9932e');
      }
      if (n >= 3) for (const [gx, gy] of [[30, -30], [36, -24], [-34, -22]]) oval(gx, gy, 4, 3, paper);
      if (n >= 4) line(-20, -100, 10, -112 + Math.sin(now / 200) * 4, '#f3d66b', 4);
      break;
    case 7:
      // 残業のダメージ：目の下のクマ → 白髪 → コーヒーのしみ
      for (const xx of [-25, 24]) oval(xx, -38, 11, 4, '#6b4f8a88');
      if (n >= 2) for (let i = 0; i < Math.min(n, 5); i++) line(-38 + i * 18, -96 + (i % 2) * 4, -30 + i * 18, -78, '#e8e8f0', 4);
      if (n >= 3) {
        oval(16, 20, 14, 10, '#6b4226');
        C(4, 32, 4, '#6b4226');
      }
      if (n >= 4) {
        c.save();
        c.translate(-6, -112);
        c.rotate(-0.3);
        R(-16, -10, 32, 20, ink);
        R(-14, -8, 28, 16, paper);
        R(-10, -4, 18, 2, '#9a93b0');
        c.restore();
      }
      break;
    case 8:
      // カラスに荒らされ、ゴミがくっつく：魚の骨 → 羽根 → 空き缶
      c.save();
      c.translate(-10, -110);
      c.rotate(0.3);
      line(-18, 0, 18, 0, paper, 3);
      for (let i = 0; i < 4; i++) line(-12 + i * 8, -6, -12 + i * 8, 6, paper, 2);
      shape([[18, 0], [26, -6], [26, 6]], paper);
      c.restore();
      if (n >= 2) {
        line(36, -80, 58, -108, ink, 6);
        line(44, -92, 54, -90, '#55526a', 2);
      }
      if (n >= 3) {
        slab(-40, 30, 16, 22, '#c9cdd6');
        R(-37, 36, 10, 6, red);
      }
      break;
  }
  if (stage === 1 && marks.has('うんち')) {
    // 靴にべったり。においとハエ付き
    for (const xx of [-25, 25]) {
      oval(xx + 2, 96, 15, 7, '#7a4a28');
      C(xx - 6, 92, 5, '#9c6a3f');
    }
    for (let i = 0; i < 3; i++) {
      const w = Math.sin(now / 160 + i) * 4;
      line(-30 + i * 30 + w, 78, -26 + i * 30 - w, 58, '#7f9a52', 3);
    }
    const a = now / 120;
    C(Math.cos(a) * 46, 70 + Math.sin(a * 1.6) * 10, 3, ink);
  }
  if (marks.has('ヤンキー')) {
    // 服がボロボロ。破れ目と足跡、顔にばんそうこう
    for (const [px, py] of [[-30, 4], [10, 22], [-12, 40]]) {
      shape([[px, py], [px + 9, py + 4], [px + 4, py + 10], [px + 13, py + 15], [px - 2, py + 13], [px - 6, py + 6]], '#f6b88f');
    }
    shape([[40, 14], [44, 4], [44, 30]], '#f6b88f');
    oval(18, 6, 10, 15, '#6b5d5d88');
    for (let i = 0; i < 3; i++) R(12 + i * 5, -6, 3, 6, '#6b5d5d88');
    c.save();
    c.translate(-24, -34);
    c.rotate(-0.5);
    R(-12, -4, 24, 8, '#f4d6b4');
    R(-3, -4, 6, 8, '#e5b98f');
    c.restore();
  }
  if (marks.has('自転車')) {
    // 体を斜めに横切るタイヤの跡
    for (let i = 0; i < 6; i++) R(-40 + i * 14, 44 - i * 9, 8, 6, '#2a2433cc');
  }
  if (marks.has('バナナ')) {
    // 頭にバナナの皮
    for (const rot of [-0.9, 0, 0.9]) {
      c.save();
      c.translate(0, -102);
      c.rotate(rot);
      oval(0, -10, 7, 15, ink);
      oval(0, -10, 5, 12, '#f5d649');
      c.restore();
    }
  }
  if (marks.has('巨大ハト')) {
    // 肩と頭にフン、羽根が刺さる
    oval(30, -100, 11, 6, paper);
    C(26, -96, 4, paper);
    oval(-34, -4, 9, 5, paper);
    line(-12, -102, -22, -128, '#9aa3b5', 6);
    line(-17, -115, -26, -122, '#7c8597', 2);
  }
  if (marks.has('工事中コーン')) {
    // カラーコーンを頭にかぶったまま
    shape([[-24, -88], [-5, -134], [5, -134], [24, -88]], ink);
    shape([[-20, -90], [-3, -130], [3, -130], [20, -90]], '#f2643f');
    shape([[-13, -106], [-8, -118], [8, -118], [13, -106]], paper);
  }
  c.restore();
}

/** タイトルバー付きのウィンドウ */
export function digitalWindow(x: number, y: number, w: number, h: number, color: string, title: string): void {
  slab(x, y, w, h, color);
  R(x, y, w, 24, '#392c56');
  T(title, x + 9, y + 12, 14, paper, 'left');
}

export function chatTile(x: number, y: number, w: number, count: number): void {
  digitalWindow(x, y, w, 45, '#a6b8e4', 'チャット');
  R(x + 9, y + 33, w - 20, 5, '#6e6796');
  C(x + w - 3, y + 4, 18, '#e9556d');
  T(count > 99 ? '99+' : String(count + 1), x + w - 3, y + 4, 13, paper);
}

/** 空気が凍ったときの「応答なし」ウィンドウ */
export function stalledWindow(subtitle: string): void {
  digitalWindow(178, 86, 284, 152, '#f4deea', '実行中のゲーム');
  T('応答なし', 320, 143, 39, ink);
  T(subtitle, 320, 193, 19, '#5d4775');
}

export function lunchTray(x: number, y: number, size: number): void {
  c.save();
  c.translate(x, y);
  c.scale(size, size);
  slab(-24, -12, 47, 24, '#f4dca9');
  R(-18, -7, 18, 14, '#fffdf4');
  R(3, -7, 14, 14, '#d87577');
  c.restore();
}

export function lunchSteam(x: number, y: number, now: number): void {
  for (let i = 0; i < 3; i++) {
    const dx = x + (i - 1) * 24;
    const dy = y + ((now * 0.032 + i * 10) % 24);
    c.save();
    c.strokeStyle = '#ffffffbc';
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(dx, dy + 25);
    c.quadraticCurveTo(dx + 15, dy + 13, dx, dy);
    c.stroke();
    c.restore();
  }
}
