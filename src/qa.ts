// テスト用フック（docs/quality/test-hooks.md）。どのゲームでもこのファイルをそのまま使ってよい。

declare global {
  interface Window {
    __GAME__: { ready: boolean; scene: string };
  }
}

const params = new URLSearchParams(location.search);

// --- __GAME__ ---------------------------------------------------------------
window.__GAME__ = { ready: false, scene: 'boot' };

/** 場面が変わったときに呼ぶ */
export function setScene(scene: string): void {
  window.__GAME__.scene = scene;
}

/** 最初の画面を描画し、操作を受け付けられるようになったら呼ぶ */
export function markReady(): void {
  window.__GAME__.ready = true;
}

// --- 乱数（?seed= で固定できる） -----------------------------------------------
const seedParam = params.get('seed');
let seed = seedParam !== null ? Number(seedParam) >>> 0 : (Math.random() * 2 ** 32) >>> 0;

/** 0 以上 1 未満の乱数。Math.random() の代わりに使う（mulberry32） */
export function rng(): number {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// --- ?debug=1 -------------------------------------------------------------
export const isDebug = params.get('debug') === '1';

if (isDebug) {
  const el = document.createElement('div');
  el.style.cssText =
    'position:fixed;left:4px;top:4px;z-index:9999;padding:2px 6px;font:12px monospace;color:#0f0;background:rgba(0,0,0,.6);pointer-events:none';
  document.body.appendChild(el);
  let frames = 0;
  let last = performance.now();
  const loop = (now: number) => {
    frames++;
    if (now - last >= 500) {
      el.textContent = `FPS ${Math.round((frames * 1000) / (now - last))} | scene ${window.__GAME__.scene}`;
      frames = 0;
      last = now;
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
