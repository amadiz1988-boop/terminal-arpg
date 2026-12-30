// G8L-211 聊天窗下緣那條線（使用者 12/30）：滿的開始，一直不理他就慢慢縮短，縮完他就道別離開；玩家有動作就補滿。
// 線和離開用同一個期限：start() 同時定好計時器和動畫。動畫交給瀏覽器跑（transform、opacity），這裡沒有每格的程式。
export const WAIT = Object.freeze({ fill: 200, last: 10000, breath: 1600 }); // 補滿幾毫秒、最後多久開始呼吸（總長不到 30 秒的，最後三分之一）、呼吸一次多久

export function createPatience({ doc, late, signal, win = globalThis, rules = WAIT, now = () => performance.now() }) {
  const el = tag => doc.createElement(tag), bar = el('div'), fill = el('i'), glow = el('b'); bar.className = 'odin-chat-wait'; bar.setAttribute('aria-hidden', 'true'); fill.append(glow); bar.append(fill);
  let timer = 0, end = Infinity, whole = 0, runs = [];
  const wide = () => { const m = /^matrix\(([-\d.e]+)/.exec(win.getComputedStyle?.(fill).transform ?? ''); return m ? Number(m[1]) : 1; }; // 現在畫面上多長：從那裡補回去，不跳
  function draw(ms, after) {
    if (!fill.animate) return; const was = wide(); for (const r of runs) r.cancel(); runs = []; const last = Math.min(rules.last, ms / 3), timing = { duration: ms, delay: after, fill: 'both' };
    if (ms) runs.push(fill.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], timing));
    if (ms && !win.matchMedia?.('(prefers-reduced-motion: reduce)').matches) runs.push(glow.animate([{ opacity: 0 }, { opacity: 0.7 }, { opacity: 0 }], { duration: rules.breath, delay: after + ms - last, iterations: Math.ceil(last / rules.breath), easing: 'ease-in-out' }));
    if (was < 0.99) runs.push(fill.animate([{ transform: `scaleX(${was})` }, { transform: 'scaleX(1)' }], { duration: rules.fill, easing: 'ease-out' }));
  }
  const out = () => { clearTimeout(timer); if (end === Infinity) return; end = Infinity; late(); };
  const set = (ms, after) => { clearTimeout(timer); whole = ms + after; end = ms ? now() + whole : Infinity; if (ms) timer = setTimeout(out, whole); draw(ms, after); };
  doc.addEventListener?.('visibilitychange', () => { if (doc.hidden || end === Infinity) return; const rest = end - now(); if (rest <= 0) { out(); return; } clearTimeout(timer); timer = setTimeout(out, rest); for (const r of runs) if (r.effect?.getTiming().fill === 'both') r.currentTime = whole - rest; }, { signal }); // 切到背景時計時可能被瀏覽器拖慢：回來對一次，過了就馬上道別
  return {
    bar, start: (ms, after = 0) => set(ms, after), // after：先滿著多久（他還在說話、玩家在打字）
    hold: () => set(0, 0), // 等他回話、正在錄音：滿的，不倒數
    stop() { clearTimeout(timer); end = Infinity; for (const r of runs) r.cancel(); runs = []; bar.hidden = true; }, left: () => (end === Infinity ? null : end - now()),
  };
}
