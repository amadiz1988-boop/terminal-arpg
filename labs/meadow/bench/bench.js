// 實機測試頁：同一段路、同一個亂數，量「畫完一格要幾毫秒」。每批畫幾格後讀回一個點，逼手機把前面的全部畫完，才算得到真正的時間。
{
const $ = id => document.getElementById(id), T = self.benchTune ?? { frames: 48, batch: 6, rounds: 4, warm: 8, single: 150, live: 10, heat: 300, slice: 10 };
const REAL = '62.5,50,15', NEAR = '17.65,50,50', KEY = 'meadow-bench-1', now = () => performance.now(), rest = (ms = 0) => new Promise(r => setTimeout(r, ms)), frame = () => new Promise(r => requestAnimationFrame(r));
const mid = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; }, part = (a, k) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * k))], ms = v => v.toFixed(1);
let S = null, halt = false, busy = false, seenAway = false, data = {}; try { data = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { }
const say = (t, k) => { $('say').textContent = t; if (k !== undefined) $('bar').style.width = `${Math.round(k * 100)}%`; };
const fail = e => { $('err').hidden = false; $('err').textContent = '出錯了，把這段貼回對話：\n' + (e?.stack || e?.reason?.stack || e?.message || e); say('停住了'); };
addEventListener('error', e => fail(e.error ?? e)); addEventListener('unhandledrejection', e => fail(e.reason));
document.addEventListener('visibilitychange', () => { if (document.hidden && busy) seenAway = true; });

/** 載入一版場景：給它自己的畫布和參數，回傳它的控制把手 */
async function load(dir, cam, name) {
  let got = 0; const last = document.querySelector('#stage canvas'); for (const id of ['c', 'hud', 'stick', 'mode']) $(id)?.removeAttribute('id');
  const c = document.createElement('canvas'), junk = document.createElement('div'); c.id = 'c'; junk.hidden = true; junk.innerHTML = '<div id="hud"><span></span><button id="mode"></button></div><div id="stick"><i></i></div>'; $('stage').prepend(c); $('stage').append(junk); if (last) last.style.display = 'none';
  self.meadowAsk = `lite=1&hold&clean&t=4&cam=${cam}`; self.meadowView = { w: 393, h: 852, dpr: 1.6 }; self.meadowGot = () => say(`載入${name}…已收到 ${++got} 個檔`);
  await import(new URL(`${dir}/main.js?${cam}`, document.baseURI)); const s = self.__meadow; s.canvas = c; s.show = () => { for (const q of document.querySelectorAll('#stage canvas')) q.style.display = q === c ? '' : 'none'; }; s.one = new Uint8Array(4); return s;
}
const drop = s => { s.gl.getExtension('WEBGL_lose_context')?.loseContext(); s.canvas.remove(); };
const finish = s => { const gl = s.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, s.one); };
/** 每次都從同一個地方走起，邊走邊慢慢轉 */
const home = s => { Object.assign(s.man, { x: .3, z: 12.5, dir: 0, step: 0, yaw: .06 }); s.stick.x = 0; s.stick.y = -1; }, go = (s, dt = 1 / 60) => { s.man.yaw += .2 * dt; s.step(dt); };
/** 連續畫，回傳每批平均一格幾毫秒 */
async function run(s, n) {
  s.show(); home(s); for (let i = 0; i < T.warm; i++) go(s); finish(s); const out = []; let t = now();
  for (let i = 0; i < n; i += T.batch) { const a = now(); for (let k = 0; k < T.batch; k++) go(s); finish(s); out.push((now() - a) / T.batch); if (now() - t > 150) { await rest(); if (halt) throw 'halt'; finish(s); t = now(); } } return out;
}
/** 一格一格等畫完，看最重的那格 */
async function each(s, n) { s.show(); home(s); for (let i = 0; i < T.warm; i++) go(s); finish(s); const out = []; let t = now(); for (let i = 0; i < n; i++) { const a = now(); go(s); finish(s); out.push(now() - a); if (now() - t > 150) { await rest(); if (halt) throw 'halt'; t = now(); } } return out; }
/** 照螢幕的速度走幾秒，數有幾格來不及 */
async function live(s, sec, tell) { s.show(); const gaps = []; let was = await frame(); const end = now() + sec * 1000; while (now() < end) { const t = await frame(); gaps.push(t - was); go(s, Math.min(.05, (t - was) / 1000)); was = t; if (halt) throw 'halt'; tell?.(); } const beat = mid(gaps); return { fps: Math.round(1000 / (gaps.reduce((a, v) => a + v, 0) / gaps.length)), late: gaps.filter(g => g > beat * 1.5).length / gaps.length * 100, beat }; }

const plain = () => { self.meadowHide = null; self.meadowNoPlot = self.meadowSame = false; self.meadowView.dpr = 1.6; }, TRY = [
  ['現在', '全部照現在', () => { }], ['當格讀', '頂點讀當格的圖（舊讀法）', () => { self.meadowSame = true; }], ['一格畫完', '影子不拆，一格畫完', () => S.parts(1), () => S.parts(3)], ['地影現算', '地面影子每格現算', () => { self.meadowNoPlot = true; }],
  ['地面', '地面', () => { self.meadowHide = /^地面$/; }], ['草', '草', () => { self.meadowHide = /草$/; }], ['近草', '近草', () => { self.meadowHide = /近草$/; }], ['短草', '短草', () => { self.meadowHide = /短草$/; }], ['遠草', '遠草', () => { self.meadowHide = /遠草$/; }], ['葉片', '樹葉', () => { self.meadowHide = /^葉片$/; }], ['石頭', '石頭', () => { self.meadowHide = /^石(頭|腳陰影)$/; }], ['影子', '重畫影子', () => { self.meadowHide = /投影|地面的影子/; }],
  ['四分之一', '畫面點數剩四分之一', () => { self.meadowView.dpr = .8; }]];
const PARTS = ['地面', '草', '近草', '短草', '遠草', '葉片', '石頭', '影子'], LABEL = Object.fromEntries(TRY.map(([k, n]) => [k, n]));

async function lock() { try { return await navigator.wakeLock?.request('screen'); } catch { return null; } }
async function guard(btn, job) {
  if (busy) return; busy = true; halt = seenAway = false; for (const b of ['go', 'heat']) $(b).disabled = true; $('stop').hidden = false; $('err').hidden = true; const w = await lock();
  try { await job(); } catch (e) { if (e === 'halt') say('已停止', 0); else fail(e); } finally { plain(); S?.parts(3); S?.show(); w?.release?.(); busy = false; for (const b of ['go', 'heat']) $(b).disabled = !S; $('stop').hidden = true; keep(); draw(); }
}
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { } };
function device() { const gl = S.gl, x = gl.getExtension('WEBGL_debug_renderer_info'), i = S.info(); return { ua: navigator.userAgent, gpu: String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER)), screen: `${screen.width}×${screen.height}@${devicePixelRatio}`, size: i.size.join('×'), mb: i.mb, astc: !!gl.getExtension('WEBGL_compressed_texture_astc'), multi: !!gl.getExtension('WEBGL_multi_draw') }; }

async function quick() {
  const all = Object.fromEntries(TRY.map(([k]) => [k, []])), total = T.rounds * TRY.length; let n = 0; data.quick = { at: new Date().toLocaleString('zh-TW'), device: device() }; const Z = data.quick;
  await run(S, T.batch); // 先暖身，第一次畫會比較慢
  for (let r = 0; r < T.rounds; r++) for (const [k, name, on, off] of r % 2 ? [...TRY].reverse() : TRY) { say(`量「${name}」`, n++ / total * .55); plain(); on(); const v = await run(S, T.frames); off?.(); all[k].push(...v); await rest(30); }
  plain(); S.gl.getError(); S.step(0); Z.ms = Object.fromEntries(Object.entries(all).map(([k, v]) => [k, +mid(v).toFixed(2)])); Z.spread = [part(all['現在'], .1), part(all['現在'], .9)].map(v => +v.toFixed(2));
  Z.jerk = {}; for (const [i, p] of [3, 1].entries()) { say(p === 3 ? '看最重的一格：影子拆三格' : '看最重的一格：影子不拆', .57 + i * .06); S.parts(p); const v = await each(S, T.single); Z.jerk[p] = { mid: +mid(v).toFixed(1), p95: +part(v, .95).toFixed(1), most: +Math.max(...v).toFixed(1) }; } S.parts(3);
  say('照螢幕速度走一段', .7); home(S); const l = await live(S, T.live); Z.live = { fps: l.fps, late: +l.late.toFixed(1), cpu: +S.info().cpu.toFixed(1) }; keep();
  if (self.meadowFirst !== false) { // 兩版用同一個替代鏡頭，輪流量。最早的版本直接套遊戲鏡頭會發白，不能比
    let a = null, b = null; try { say('載入同鏡頭的現在版', .8); b = await load('now', NEAR, '現在版'); say('載入最早的版本', .85); a = await load('first', NEAR, '最早的版本'); const va = [], vb = []; await run(a, T.batch); await run(b, T.batch); for (let r = 0; r < T.rounds; r++) { say(`最早的版本和現在輪流量（${r + 1}／${T.rounds}）`, .88 + r / T.rounds * .12); va.push(...await run(a, T.frames)); await rest(30); vb.push(...await run(b, T.frames)); await rest(30); } Z.versus = { first: +mid(va).toFixed(2), now: +mid(vb).toFixed(2), mb: [a.info().mb, b.info().mb] }; } finally { a && drop(a); b && drop(b); S.show(); }
  }
  Z.away = seenAway; say(`量完了：每格 ${ms(Z.ms['現在'])} 毫秒`, 1);
}
async function heat() {
  const p = +document.querySelector('input[name=how]:checked').value, Z = { at: new Date().toLocaleString('zh-TW'), parts: p, rows: [], warm: '' }; (data.heat ??= []).push(Z); if (data.heat.length > 4) data.heat.shift(); S.parts(p); home(S); const end = Math.ceil(T.heat / T.slice);
  for (let i = 0; i < end; i++) { const l = await live(S, T.slice, () => { const left = Math.ceil(T.heat - i * T.slice); say(`發熱測試，剩約 ${left} 秒`, i / end); }), v = await run(S, T.batch * 4); Z.rows.push([(i + 1) * T.slice, l.fps, +l.late.toFixed(1), +mid(v).toFixed(2)]); Z.away = seenAway; keep(); trend(Z); }
  say('發熱測試做完了', 1); $('ask').hidden = false; $('ask').scrollIntoView({ block: 'center' });
}

const bar = (list, most) => list.map(([name, v, cls = '', note = '']) => { const li = document.createElement('li'), d = document.createElement('div'), s = document.createElement('span'), b = document.createElement('b'), i = document.createElement('i'); li.className = cls; s.textContent = name; b.textContent = note || `${ms(v)} 毫秒`; i.style.width = `${Math.max(1, Math.min(100, v / most * 100))}%`; d.append(s, b); li.append(d, i); return li; }), fill = (id, list, most = Math.max(...list.map(r => r[1]), .1)) => $(id).replaceChildren(...bar(list, most));
const costs = Z => PARTS.filter(k => Z.ms[k]).map(k => [LABEL[k], Math.max(0, Z.ms['現在'] - Z.ms[k])]).sort((a, b) => b[1] - a[1]);
function trend(Z) { $('hot').hidden = false; const step = Math.max(1, Math.ceil(Z.rows.length / 10)); fill('trend', Z.rows.filter((_, i) => i % step === 0 || i === Z.rows.length - 1).map(([t, fps, late, v]) => [`第 ${t} 秒，每秒 ${fps} 格`, v])); }
function draw() {
  const Z = data.quick; if (Z?.ms) {
    $('found').hidden = false; $('head').textContent = `現在畫一格 ${ms(Z.ms['現在'])} 毫秒，目標 8 毫秒以內`; const v = Z.versus, rows = [['遊戲鏡頭，現在', Z.ms['現在'], 'now'], ...(v ? [['替代鏡頭，最早的版本', v.first, 'old'], ['替代鏡頭，現在', v.now, 'now']] : []), ...(Z.ms['當格讀'] ? [['頂點讀當格的圖（舊讀法）', Z.ms['當格讀'], 'old']] : []), ['影子不拆，一格畫完', Z.ms['一格畫完']], ['地面影子每格現算', Z.ms['地影現算']], ['畫面點數剩四分之一', Z.ms['四分之一']]]; fill('versus', rows); fill('cost', costs(Z));
    if (Z.jerk) fill('jerk', [3, 1].flatMap(p => [[p === 3 ? '影子拆三格，最重的一格' : '影子不拆，最重的一格', Z.jerk[p].most], [p === 3 ? '影子拆三格，平常' : '影子不拆，平常', Z.jerk[p].mid]])); if (Z.live) $('live').textContent = `照螢幕速度走 ${T.live} 秒：每秒 ${Z.live.fps} 格，來不及的有 ${Z.live.late}%。`;
  }
  const H = data.heat?.at(-1); if (H?.rows.length) trend(H); const t = words(); $('give').hidden = !t; $('text').value = t;
}
function words() {
  const o = [], Z = data.quick; if (Z?.ms) { const d = Z.device; o.push(`草原實機測試　${Z.at}${Z.away ? '　（中途切走過，數字可能不準）' : ''}`, `裝置 ${d.gpu}｜${d.screen}｜畫面 ${d.size}｜記憶體 ${d.mb} MB｜ASTC ${d.astc ? '有' : '沒有'}｜multi_draw ${d.multi ? '有' : '沒有'}`, d.ua, `每格毫秒（遊戲鏡頭）：${Object.entries(Z.ms).map(([k, v]) => `${PARTS.includes(k) ? '關' : ''}${k} ${v}`).join('、')}；現在的一成到九成 ${Z.spread.join('～')}`);
    if (Z.versus) o.push(`替代鏡頭：最早 ${Z.versus.first}、現在 ${Z.versus.now}（記憶體 ${Z.versus.mb.join(' → ')} MB）`); if (Z.jerk) o.push(...[3, 1].map(p => `${p === 3 ? '拆三格' : '不拆'}逐格：中間 ${Z.jerk[p].mid}、95% ${Z.jerk[p].p95}、最重 ${Z.jerk[p].most}`)); if (Z.live) o.push(`照螢幕速度：每秒 ${Z.live.fps} 格、來不及 ${Z.live.late}%、程式 ${Z.live.cpu}`); }
  for (const H of data.heat ?? []) if (H.rows.length) o.push(`發熱測試　${H.at}　${H.parts === 3 ? '拆三格' : '不拆'}　摸起來：${H.warm || '沒填'}${H.away ? '　（中途切走過）' : ''}`, H.rows.map(r => `${r[0]}秒 ${r[1]}格 慢${r[2]}% ${r[3]}`).join('｜')); return o.join('\n');
}
$('go').onclick = async () => { await guard('go', quick); if (data.quick?.live) $('found').scrollIntoView(); }; $('heat').onclick = () => { $('ask').hidden = true; guard('heat', heat); }; $('stop').onclick = () => { halt = true; };
for (const b of document.querySelectorAll('[data-warm]')) b.onclick = () => { const H = data.heat?.at(-1); if (H) H.warm = b.dataset.warm; $('ask').hidden = true; keep(); draw(); $('give').scrollIntoView(); };
$('copy').onclick = async () => { try { await navigator.clipboard.writeText($('text').value); $('copy').textContent = '已複製'; } catch { $('text').focus(); $('text').select(); $('text').setSelectionRange(0, 1e6); $('copy').textContent = document.execCommand?.('copy') ? '已複製' : '請長按下面的字複製'; } setTimeout(() => { $('copy').textContent = '複製結果'; }, 2500); };
$('wipe').onclick = () => { data = {}; keep(); for (const i of ['found', 'hot', 'give', 'ask']) $(i).hidden = true; say('清掉了，可以重測', 0); };
draw(); load('now', REAL, '草原').then(s => { S = s; plain(); home(S); for (let i = 0; i < 3; i++) go(S); for (const b of ['go', 'heat']) $(b).disabled = false; say('準備好了，按開始快測', 0); self.benchReady = true; }).catch(fail);
self.benchState = () => ({ busy, data });
}
