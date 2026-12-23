// G8L-211 手機一鍵實測：網址帶 ?fxprobe=1 才載（app.js loadOdinRblStage），平常不下載、不建任何東西。
// 使用者 12/23：「如果查出來是玻璃特效吃太多，有沒有辦法大幅優化，不降特效、不降畫質」：先在他的手機上量出誰在吃。
// 按一次：平衡器鎖在全開、天氣固定夜晚下雨（特效最多），輪流只關一項，每段 3 秒（丟掉前 0.5 秒）；每一項前後都有一段「全開」，照時間內插扣掉越跑越熱的飄移。
// 玻璃的水滴與合成那一趟，產品沒有單獨的開關：量的那一分鐘攔下那幾個繪圖指令，量完還原。其他走平衡器的 amount、玻璃設定與畫布密度。
// 手機的瀏覽器看不到顯示卡時間，只看得到每格隔多久，而且最快 60 格：全開已經是 16.7 毫秒就看不出差別，表上寫「已到上限」＝量不出。
import { noteDiary } from './odin-hunt-diary.mjs';

export const PROBE = Object.freeze({ segMs: 3000, dropMs: 500, warmMs: 5000, capMs: 17.6, sameMs: 0.8, fxMs: 1500, fx: 49 }); // warm：雨量與水滴長滿；cap：這以下＝60 格上限；same：差這麼少算沒差；fx：每 1.5 秒在主角身上放一次的小火花（有特效時技能光那條才會跑）
const FULL = Object.freeze({ id: 'full', name: '全開' });
export const ITEMS = Object.freeze([
  { id: 'glass', name: '玻璃整塊', glass: 'off' }, { id: 'comp', name: '玻璃・合成', skip: 'comp' }, { id: 'drops', name: '玻璃・水滴', skip: 'drops' }, { id: 'air', name: '玻璃・霧與光暈', amt: { glassAir: 0 } },
  { id: 'glow', name: '技能光', amt: { glow: 0 } }, { id: 'shadow', name: '人物影子', amt: { shadow: 0 } }, { id: 'dof', name: '景深', amt: { dof: 0 } },
  { id: 'r25', name: '解析度 2.5 倍', dpr: 2.5 }, { id: 'r2', name: '解析度 2 倍', dpr: 2 },
]);
export const PLAN = Object.freeze([FULL, ...ITEMS.flatMap(x => (x.id === 'r25' ? [x] : [x, FULL]))]);

const round = v => Math.round(v * 10) / 10;
export function stat(gaps, busy) { // gaps：每格隔幾毫秒；busy：那一格主程式忙幾毫秒。avg：去掉最慢的一成再平均（偶爾頓一下、記憶體回收，和關哪一項無關，2.5 秒裡碰到一次就會把平均拉歪）
  const s = [...gaps].sort((a, b) => a - b), mean = list => (list.length ? list.reduce((a, x) => a + x, 0) / list.length : 0), at = p => s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0;
  return { n: s.length, avg: round(mean(s.slice(0, Math.max(1, Math.ceil(s.length * 0.9))))), mid: round(at(0.5)), p90: round(at(0.9)), main: round(mean(busy)) };
}
// 每一項省幾毫秒：和前後兩段「全開」照位置內插的那個值比。capped＝關掉後已到 60 格上限（真的省的只會更多）；none＝全開就在上限，量不出
export function judge(rows) {
  return rows.flatMap((r, i) => {
    if (r.id === 'full') return [];
    const a = rows.findLastIndex((x, k) => k < i && x.id === 'full'), z = rows.findIndex((x, k) => k > i && x.id === 'full'), base = rows[a].avg + (rows[z].avg - rows[a].avg) * (i - a) / (z - a);
    return [{ ...r, base: round(base), save: round(base - r.avg), capped: r.avg <= PROBE.capMs, none: base <= PROBE.capMs }];
  });
}
export const verdict = r => (r.none ? '已到上限' : r.save < PROBE.sameMs ? '沒差' : `${r.capped ? '至少省' : '省'} ${r.save.toFixed(1)}`);
export const encode = rows => rows.map(r => `${r.id}:${r.avg}/${r.mid}/${r.p90}/${r.main}/${r.dpr}`).join(';'); // 日記那一筆（odin-hunt-diary.mjs fx）：平均／中位／九成／主程式／解析度倍數
export const decode = text => String(text ?? '').split(';').filter(Boolean).map(p => { const [id, v = ''] = p.split(':'), [avg, mid, p90, main, dpr] = v.split('/').map(Number); return { id, name: ITEMS.find(x => x.id === id)?.name ?? FULL.name, avg, mid, p90, main, dpr }; }); // 報表用（scripts/player-crash-report.mjs --fxprobe）

// 攔繪圖指令：skip() 回 'comp' 時合成那一趟換成原樣搬一次、'drops' 時水滴不畫。回傳還原
function muffle(gl, skip) {
  const kinds = new WeakMap(), use = gl.useProgram, arrays = gl.drawArrays, many = gl.drawArraysInstanced; let program = null, plain = null;
  const kindOf = p => { let k = kinds.get(p); if (k === undefined) { const names = Array.from({ length: gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) ?? 0 }, (_, i) => gl.getActiveUniform(p, i).name); k = names.includes('uTrailOn') ? 'comp' : names.some(n => n === 'uBead' || n === 'uGrow') ? 'drops' : ''; kinds.set(p, k); } return k; };
  const hit = () => { const s = skip(); return s && program && kindOf(program) === s ? s : null; };
  function copy() {
    if (!plain) {
      plain = gl.createProgram();
      for (const [type, text] of [[gl.VERTEX_SHADER, '#version 300 es\nin vec2 aPosition; out vec2 v; void main() { v = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }'], [gl.FRAGMENT_SHADER, '#version 300 es\nprecision mediump float; in vec2 v; uniform sampler2D uTex; out vec4 o; void main() { o = texture(uTex, v); }']]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(plain, s); }
      gl.bindAttribLocation(plain, gl.getAttribLocation(program, 'aPosition'), 'aPosition'); gl.linkProgram(plain); use.call(gl, plain); gl.uniform1i(gl.getUniformLocation(plain, 'uTex'), 0);
    }
    use.call(gl, plain); arrays.call(gl, gl.TRIANGLES, 0, 6); use.call(gl, program); // 場景綁在第 0 格、四邊形是合成那趟剛設好的（odin-glass.mjs pass）
  }
  gl.useProgram = function (p) { program = p; return use.call(this, p); };
  gl.drawArrays = function (...a) { const s = hit(); if (s === null) return arrays.apply(this, a); if (s === 'comp') copy(); return undefined; };
  gl.drawArraysInstanced = function (...a) { return hit() === 'drops' ? undefined : many.apply(this, a); };
  return () => { gl.useProgram = use; gl.drawArrays = arrays; gl.drawArraysInstanced = many; if (plain) gl.deleteProgram(plain); };
}

// 舞台給的（odin-rbl-stage.mjs probe）：stage、balance、parts()＝{ gfx, glass, gl }、strength(fn)＝換掉玻璃設定並回傳原來那個、play(特效編號)。view：瀏覽器（測試換假的）
export function installFxProbe({ stage, balance, parts, strength, play }, view = globalThis) {
  const doc = view.document, bus = new view.MessageChannel(), clock = () => view.performance.now(); let run = null, busyFrom = null, dpr = null, args = null;
  const size = stage.size; stage.size = function (w, h, d, ...rest) { args = [w, h, d, ...rest]; return size.call(this, w, h, dpr === null ? d : Math.min(d, dpr), ...rest); }; // 眼睛每次給的尺寸照收，只換密度
  const el = (tag, text, style, parent) => { const e = doc.createElement(tag); if (text) e.textContent = text; Object.assign(e.style, style); parent?.append(e); return e; };
  const root = el('div', '', { position: 'fixed', left: '0', right: '0', bottom: 'calc(env(safe-area-inset-bottom, 0px) + 84px)', zIndex: '2147483647', display: 'flex', justifyContent: 'center', pointerEvents: 'none', font: '13px/1.5 system-ui, sans-serif' }), shade = el('div', '', { position: 'fixed', inset: '0', zIndex: '2147483646', touchAction: 'none' });
  const box = el('div', '', { pointerEvents: 'auto', boxSizing: 'border-box', maxWidth: '98vw', maxHeight: '78vh', overflow: 'auto', background: 'rgba(18, 20, 26, .94)', color: '#f4f1e8', borderRadius: '12px', padding: '10px 6px', textAlign: 'center' }, root);
  const button = (text, fn) => { const b = el('button', text, { margin: '6px 4px 0', padding: '8px 14px', borderRadius: '9px', border: '0', background: '#e8c66a', color: '#221b08', font: 'inherit', fontWeight: '700' }, box); b.type = 'button'; b.addEventListener('click', fn); return b; };
  const clear = () => { box.textContent = ''; }, home = () => doc.fullscreenElement ?? doc.body;
  function idle(note = '站在原地、不要掛機；按下後手先不要碰畫面') { clear(); el('div', note, {}, box); button('開始實測（約 1 分鐘）', start); home().append(root); }
  function table(rows) {
    clear(); const head = rows[0], t = el('table', '', { borderCollapse: 'collapse', margin: '4px auto', textAlign: 'right', fontSize: '11px' }), row = (cells, bold) => { const tr = el('tr', '', {}, t); cells.forEach((c, i) => el('td', String(c), { padding: '2px 4px', borderBottom: '1px solid rgba(255,255,255,.16)', textAlign: i ? 'right' : 'left', fontWeight: bold ? '700' : '400', whiteSpace: 'nowrap' }, tr)); };
    el('div', '手機實測：每格幾毫秒（夜晚下雨）', { fontWeight: '700' }, box); row(['只關這一項', '每格省', '平均', '中位', '九成', '主程式'], true);
    for (const r of judge(rows)) row([r.name, verdict(r), r.avg, r.mid, Math.round(r.p90), Math.round(r.main)]);
    const full = rows.filter(r => r.id === 'full'); row(['全開（頭／尾）', '', `${head.avg}／${full.at(-1).avg}`, head.mid, Math.round(head.p90), Math.round(head.main)], true); box.append(t);
    el('div', `畫面 ${head.px}（${head.dpr} 倍）。最快 60 格＝16.7 毫秒：全開就到上限的量不出，關掉才到上限的只知道「至少省」。平均不算最慢的一成；差 1 毫秒以內是誤差。`, { fontSize: '11px', opacity: '.8', whiteSpace: 'normal', maxWidth: '340px', margin: '0 auto' }, box);
    el('div', '請截圖；重新整理這一頁，結果也會自動送回。', { fontSize: '11px', marginTop: '3px' }, box); button('再測一次', start); button('關閉', () => root.remove());
  }
  function set(seg) { // 換到這一段
    balance.pin({ ...seg.amt }); run.skip = seg.skip ?? null; run.off = seg.glass === 'off';
    if (dpr !== (seg.dpr ?? null)) { dpr = seg.dpr ?? null; if (args) stage.size(...args); }
  }
  function stop(note) {
    if (!run) return; const r = run; run = null; r.undo(); r.parts.gfx.forceTime(null); r.parts.gfx.forceWeather(null); r.parts.glass.force(); strength(r.was); dpr = null; if (args) stage.size(...args);
    balance.pin(null); balance.hold(3000, clock()); shade.remove(); if (note) { idle(note); return; }
    noteDiary('fxprobe', { fx: encode(r.rows) }); table(r.rows);
  }
  function start() {
    if (run) return; if (!(stage.active() && stage.ready())) { idle('先打開奧丁之眼，等地圖出現再按'); return; }
    const p = parts(), day = 86400000, ms = Math.floor((Date.now() + 8 * 3600000) / day) * day + 13.5 * 3600000; // 台北今天 21:30
    run = { parts: p, rows: [], at: -1, from: null, last: null, gaps: [], busy: [], played: -Infinity, skip: null, off: false, was: null, undo: null };
    const mine = run; mine.undo = muffle(p.gl, () => mine.skip); mine.was = strength(() => (mine.off ? 'off' : 'std')); p.gfx.forceTime(ms); p.gfx.forceWeather('rain'); p.glass.force({ ms, weather: 'rain', wet: 1 });
    set(FULL); clear(); home().append(shade, root); mine.text = el('div', '準備中…手先不要碰畫面', {}, box); view.requestAnimationFrame(frame);
  }
  bus.port2.onmessage = () => { if (run && busyFrom !== null && run.keep) run.busy.push(clock() - busyFrom); busyFrom = null; };
  function frame(ts) { // 每格一次。這一格裡別的繪圖排在前面或後面都一樣：主程式忙多久＝從這一格開始到訊息輪得到為止
    if (!run) return; if (doc.hidden) { stop('中途切走了，請再按一次'); return; } if (!stage.active()) { stop('奧丁之眼關掉了，打開後再按一次'); return; }
    const r = run; r.from ??= ts; const warm = r.at < 0, t = ts - r.from;
    if (ts - r.played >= PROBE.fxMs) { r.played = ts; play(PROBE.fx); }
    r.keep = !warm && t >= PROBE.dropMs; if (r.keep && r.last !== null && r.last >= r.from + PROBE.dropMs) r.gaps.push(ts - r.last); r.last = ts;
    if (t >= (warm ? PROBE.warmMs : PROBE.segMs)) {
      if (!warm) { const c = p1(r); r.rows.push({ ...PLAN[r.at], ...stat(r.gaps, r.busy), ...c }); }
      r.at++; r.from = ts; r.last = null; r.gaps = []; r.busy = []; r.played = -Infinity; r.keep = false;
      if (r.at >= PLAN.length) { stop(); return; }
      set(PLAN[r.at]); r.text.textContent = `實測中 ${r.at + 1}／${PLAN.length}：${PLAN[r.at].id === 'full' ? '全開' : `${PLAN[r.at].dpr ? '' : '只關'}${PLAN[r.at].name}`}　手先不要碰`;
    }
    busyFrom = ts; bus.port1.postMessage(0); view.requestAnimationFrame(frame);
  }
  const p1 = r => { const c = r.parts.gl.canvas; return { px: `${c.width}×${c.height}`, dpr: round(c.width / Math.max(1, args?.[0] ?? c.width)) }; }; // 實際畫多大
  idle(); return { start, stop, state: () => run && { at: run.at, id: PLAN[run.at]?.id ?? null } };
}
