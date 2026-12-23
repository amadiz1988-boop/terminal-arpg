// G8L-211 諸神黃昏斷界：神力累積與「可以斬了」的提示（使用者 12/23 R43～R48）。跟著鼓聲，負片從主角身上擴開、再收回來；主角自己一直是彩色的。斬擊一開始也是負片，所以接得上。
// 這支只有時間軸（node 可測）與示範劃法；負片怎麼畫在 odin-strike.mjs pulse（畫面整個畫完之後疊一層，過了這一格就沒有了：任何時候停下來，下一格就是彩色）。
// 累積：神力過 20／40／60／80% 各小跳一次，一次比一次遠、鼓一次比一次重；平常什麼都不畫。滿了而且怪夠多：每 3.2 秒一次心跳，連跳 5 次休息 10 秒再來；休息時一樣可以出招。
// 光敏：每次跳動只進出一次負片，兩次起點至少隔 gapMs；不閃白。
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
// ★ 心跳的數值（毫秒）。outMs 第一下鼓：擴開到蓋滿畫面；holdMs 停一拍；inMs 第二下鼓：收回主角；glowMs 收到底主角身上輕輕一亮。everyMs 多久一次、beats 連跳幾次、restMs 休息多久；gapMs 任兩次跳動的起點至少隔多久；
// zoom 停的那一拍鏡頭推近幾成、duck 音樂壓低幾成；hintFrom 第幾次心跳起示範劃法；touchMs 手指碰到多快蓋滿、backMs 收掉多快；calmMs 減少動態時慢慢變、stayMs 停多久（之後一樣休息）
export const HEART = Object.freeze({ outMs: 150, holdMs: 280, inMs: 220, glowMs: 260, everyMs: 3200, beats: 5, restMs: 10000, gapMs: 3000, zoom: 0.012, duck: 0.6, hintFrom: 3, touchMs: 130, backMs: 240, calmMs: 1600, stayMs: 16000 });
// ★ 累積的小跳。at 神力過了幾成；reach 負片擴多遠（畫面短邊的幾成）
export const STEP = Object.freeze({ at: Object.freeze([0.2, 0.4, 0.6, 0.8]), reach: Object.freeze([0.15, 0.30, 0.50, 0.75]), outMs: 170, holdMs: 70, inMs: 260 });
export const READY = Object.freeze({ z: 42 }); // 示範的光疊在哪一層（全螢幕的眼 39～41 之上、視窗之下）

// 一次跳動開始後第 ms 毫秒：r 擴到幾成（0～1）、glow 主角亮幾成、still 停的那一拍走到哪（0→1→0）；phase：out、hold、in、glow；整個結束＝null
export function beatAt(ms, { outMs, holdMs, inMs } = HEART) {
  const a = ms - outMs, b = a - holdMs, c = b - inMs; if (ms < 0 || c >= HEART.glowMs) return null;
  if (a < 0) return { r: 1 - (1 - ms / outMs) ** 3, glow: 0, still: 0, phase: 'out' }; // 衝擊波：先快後慢
  if (b < 0) return { r: 1, glow: 0, still: Math.sin(Math.PI * a / holdMs), phase: 'hold' };
  if (c < 0) return { r: 1 - (b / inMs) ** 2.2, glow: 0, still: 0, phase: 'in' }; // 被吸回心臟：先慢後快
  return { r: 0, glow: (1 - c / HEART.glowMs) ** 2 * Math.min(1, c / 30), still: 0, phase: 'glow' };
}
// 負片現在多大：set 可不可以斬、step 神力過了第幾關、touch 手指碰了（擴滿停住）、drop 收回主角、reset 立刻沒有。at(毫秒, () => { short 短邊, full 蓋滿要多遠 }；要畫才會問) → { r 半徑 px, k 濃度 0～1, glow, zoom, duck, full }；null＝不用畫。
// beat(name, i)：該打鼓了（和負片同一格）：step 小跳、lub 第一下、dub 第二下；hint()：該示範劃法了；aside()：現在不要小跳，先記著，可以了再跳最新的那一關
export function createHeart({ beat = () => {}, hint = () => {}, aside = () => false } = {}) {
  let mode = 'off', t0 = 0, last = -Infinity, index = 0, from = { r: 0, k: 1 }, calm = false, eco = false, queued = null, shown = null, spent = false; const said = new Set(); // last 上一次跳動的起點；queued 太密、或主畫面不是主角時的小跳：先記著；spent 省電版已經跳過那一次
  const say = (key, call) => { if (!said.has(key)) { said.add(key); call(); } }; // 每一下只叫一次
  const enter = (next, t) => { from = shown ? { r: shown.r, k: shown.k } : { r: 0, k: calm ? 0 : 1 }; mode = next; t0 = t; said.clear(); };
  const drums = (p, tag, first, second, i) => { say(`${tag}a`, () => beat(first, i)); if (p.phase === 'in' || p.phase === 'glow') say(`${tag}b`, () => beat(second, i)); }; // 畫面卡一格跳過了某一段：該打的照樣打
  function look(t, size) {
    const ms = t - t0; if (mode === 'off') return null;
    if (mode === 'step') { const p = beatAt(ms, STEP); if (!p) { mode = 'off'; return null; } drums(p, 's', 'step', 'step2', index); return { r: p.r * STEP.reach[index] * size().short, k: 1, glow: p.glow * 0.6, zoom: 1, duck: 0, full: false }; }
    if (mode === 'beat') {
      const loop = HEART.beats * HEART.everyMs + HEART.restMs, u = ms % loop, i = Math.floor(u / HEART.everyMs), turn = Math.floor(ms / loop); if (ms < 0 || i >= HEART.beats) return null; if (eco && (turn || i)) { spent = true; return null; } // 省電：只跳第一次
      last = t0 + turn * loop + i * HEART.everyMs; const p = beatAt(u - i * HEART.everyMs); if (!p) { if (i >= HEART.hintFrom) say(`${turn}-${i}h`, hint); return null; }
      if (!i && p.phase === 'out') for (const key of said) if (!key.startsWith(`${turn}-`)) said.delete(key);
      drums(p, `${turn}-${i}`, 'lub', 'dub', turn ? i + 1 : i); return { r: p.r * size().full, k: 1, glow: p.glow, zoom: 1 + HEART.zoom * p.still, duck: HEART.duck * p.still, full: p.r >= 1 };
    }
    if (mode === 'calm') { const loop = HEART.stayMs + HEART.restMs, u = ms % loop, k = Math.min(1, u / HEART.calmMs, (HEART.stayMs - u) / HEART.calmMs); return k > 0 ? { r: size().full, k, glow: 0, zoom: 1, duck: 0, full: true } : null; } // 減少動態：不收放，慢慢變、停住、慢慢回來
    const { full } = size(); if (mode === 'touch') { const x = clamp(ms / HEART.touchMs), e = 1 - (1 - x) ** 3; return { r: calm ? full : mix(from.r, full, e), k: mix(from.k, 1, e), glow: 0, zoom: 1, duck: 0.7 * e, full: calm || x >= 1 }; }
    const x = ms / HEART.backMs; if (x >= 1) { mode = 'off'; return null; } // drop
    return calm ? { r: full, k: from.k * (1 - x), glow: 0, zoom: 1, duck: 0, full: true } : { r: Math.min(from.r, full) * (1 - x ** 2.2), k: from.k, glow: 0, zoom: 1, duck: 0, full: false };
  }
  return {
    mode: () => mode,
    // 可不可以斬；quiet 減少動態；thrifty 省電
    set(on, t, quiet = false, thrifty = false) {
      const changed = quiet !== calm; calm = quiet; eco = thrifty; if (mode === 'touch') return; if (!on) { queued = queued?.keep ? queued : null; spent = false; if (mode === 'beat' || mode === 'calm') { if (shown) enter('drop', t); else mode = 'off'; } return; }
      queued = null; if (spent || mode === (quiet ? 'calm' : 'beat')) return; if (changed && shown) { enter('drop', t); return; } if (mode === 'step' || mode === 'drop') return; // 小跳、收回演完再開始
      enter(quiet ? 'calm' : 'beat', quiet ? t : Math.max(t, last + HEART.gapMs));
    },
    // 神力過了第 i 關：小跳一次；離上一次太近就等一下、只跳最新的那一關
    step(i, t) { if (calm || eco || (mode !== 'off' && mode !== 'step')) return; queued = { i, keep: true }; this.tick(t); },
    tick(t) { if (queued && mode === 'off' && t >= last + HEART.gapMs && !aside()) { index = queued.i; queued = null; last = t; enter('step', t); } },
    skip() { queued = null; }, // 神力變少了：記著的那一關不算了
    touch(t) { queued = null; if (mode !== 'touch') { last = t; enter('touch', t); } },
    fill(full) { shown = { r: full, k: 1 }; }, // 現在整個畫面是負片（伺服器拒絕、斬擊收回時接著收）
    drop(t) { if (mode === 'off' || mode === 'drop') { if (!shown) return; } enter('drop', t); },
    reset() { mode = 'off'; shown = null; queued = null; said.clear(); spent = false; },
    at(t, size) { this.tick(t); const c = look(t, size); shown = c && c.r > 0.5 ? c : null; if (c) c.seed = last; return c; }, // seed：每次跳動邊緣長得不一樣
    busy: () => mode !== 'off' || queued !== null, shown: () => shown,
  };
}

// 示範的一刀：每次換位置、換方向，不出畫面 → { x, y, angle, length }
export function hintStroke(rnd, W, H) { const m = Math.min(W, H), length = m * (0.52 + 0.2 * rnd()), angle = rnd() * Math.PI * 2, hx = Math.abs(Math.cos(angle)) * length / 2 + 40, hy = Math.abs(Math.sin(angle)) * length / 2 + 60; return { x: mix(Math.min(hx, W / 2), Math.max(W - hx, W / 2), rnd()), y: mix(Math.min(hy, H / 2), Math.max(H - hy, H / 2), rnd()), angle, length }; }
// 一道光示範劃法：尖尾、頭亮，從一頭滑到另一頭；疊在最上面、不擋點擊（pointer-events: none），滑完就拿掉
export function createHint({ doc, box, mount, rnd = Math.random }) {
  const view = doc.defaultView; let root = null, timer = null;
  const make = (css, parent) => { const e = doc.createElement('div'); e.style.cssText = `position:absolute;pointer-events:none;${css}`; parent.append(e); return e; };
  const hide = () => { view.clearTimeout(timer); timer = null; root?.remove(); root = null; };
  return { hide, shown: () => root !== null, show() {
    hide(); const b = box(), s = hintStroke(rnd, b.w, b.h); root = doc.createElement('div'); root.className = 'odin-strike-ready'; root.setAttribute('aria-hidden', 'true'); root.style.cssText = `position:fixed;left:${b.left}px;top:${b.top}px;width:${b.w}px;height:${b.h}px;overflow:hidden;pointer-events:none;z-index:${READY.z}`; (mount?.() ?? doc.body).append(root);
    const e = make(`left:${s.x}px;top:${s.y}px;width:0;height:0;transform:rotate(${s.angle}rad)`, root); e.className = 'odin-strike-hint';
    const comet = make(`left:${-s.length / 2}px;top:-4.5px;width:${s.length * 0.62}px;height:9px;clip-path:polygon(0 50%,78% 0,100% 50%,78% 100%);background:linear-gradient(90deg,transparent,rgb(236 230 255 / 90%) 80%,#fff)`, e), tip = make(`left:${-s.length / 2 - 17}px;top:-17px;width:30px;height:30px;border-radius:50%;border:2px solid rgb(255 255 255 / 75%);background:rgb(255 255 255 / 22%);box-shadow:0 0 18px 3px rgb(170 150 255 / 55%)`, e), way = { duration: 950, easing: 'cubic-bezier(.4,0,.3,1)', fill: 'both' };
    tip.animate?.([{ transform: 'translateX(0)', opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.86 }, { transform: `translateX(${s.length}px)`, opacity: 0 }], way); comet.animate?.([{ transform: `translateX(${-s.length * 0.1}px) scaleX(.05)`, transformOrigin: '0 50%', opacity: 0 }, { opacity: 1, offset: 0.2 }, { transform: `translateX(${s.length * 0.38}px) scaleX(1)`, transformOrigin: '0 50%', opacity: 1, offset: 0.9 }, { transform: `translateX(${s.length * 0.44}px) scaleX(1)`, transformOrigin: '0 50%', opacity: 0 }], way);
    timer = view.setTimeout(hide, 1000);
  } };
}
