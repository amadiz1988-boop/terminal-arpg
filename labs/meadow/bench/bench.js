// 實機測試頁：同一段路、同一個亂數，量「畫完一格要幾毫秒」。連續畫一段後讀回一個點，逼手機把前面的全部畫完，才算得到真正的時間。
// 手機會自己調快調慢，同一個東西隔幾秒量就能差三成以上。所以每一項都夾在兩次「現在」中間，只看和前後的差；再把「現在」自己也夾進去量一次，當作誤差尺。
{
const $ = id => document.getElementById(id), T = self.benchTune ?? { frames: 48, rounds: 5, warm: 24, heatUp: 150, live: 8, heat: 300, slice: 10 };
const REAL = '62.5,50,15', NEAR = '17.65,50,50', KEY = 'meadow-bench-3', now = () => performance.now(), rest = (ms = 0) => new Promise(r => setTimeout(r, ms)), frame = () => new Promise(r => requestAnimationFrame(r));
const mid = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; }, ms = v => v.toFixed(1);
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
/** 先連續畫一段讓手機熱起來，中間不停，再連續畫 n 格，回傳平均一格幾毫秒。每次走的路完全一樣 */
async function run(s, n = T.frames) { s.show(); home(s); await rest(); if (halt) throw 'halt'; for (let i = 0; i < T.warm; i++) go(s); finish(s); const a = now(); for (let i = 0; i < n; i++) go(s); finish(s); return (now() - a) / n; }
/** 照螢幕的速度走幾秒，數有幾格來不及 */
async function live(s, sec, tell) { s.show(); const gaps = []; let was = await frame(); const end = now() + sec * 1000; while (now() < end) { const t = await frame(); gaps.push(t - was); go(s, Math.min(.05, (t - was) / 1000)); was = t; if (halt) throw 'halt'; tell?.(); } const beat = mid(gaps); return { fps: Math.round(1000 / (gaps.reduce((a, v) => a + v, 0) / gaps.length)), late: gaps.filter(g => g > beat * 1.5).length / gaps.length * 100, beat }; }

const plain = () => { self.meadowHide = null; self.meadowNoPlot = self.meadowOne = self.meadowSlim = false; self.meadowView.dpr = 1.6; }, hide = re => () => { self.meadowHide = re; }, TRY = [
  ['再量一次', '和現在完全一樣（誤差尺）', () => { }], ['一張圖', '草的小圖只用一張（最早的寫法）', () => { self.meadowOne = true; }], ['小格式', '畫面緩衝用一半大的格式', () => { self.meadowSlim = true; }],
  ['關地面', '地面', hide(/^地面$/)], ['關草', '草', hide(/草$/)], ['關花', '花', hide(/^.*花$/)], ['關葉片', '樹葉', hide(/^葉片$/)], ['關石頭', '石頭', hide(/^石(頭|腳陰影)$/)], ['關影子', '重畫影子', hide(/投影|地面的影子/)],
  ['四分之一', '畫面點數剩四分之一', () => { self.meadowView.dpr = .8; }], ['只剩後製', '景物全部不畫', hide(/^(?!空氣|亮部|暈開|上螢幕|手機一次完成|縮回)/)]];
const PARTS = ['關地面', '關草', '關花', '關葉片', '關石頭', '關影子'], LABEL = Object.fromEntries(TRY.map(([k, n]) => [k, n]));
/** 甲乙甲乙甲…：每個乙減掉前後兩個甲的平均 */
const apart = (a, b) => b.map((v, i) => v - (a[i] + a[i + 1]) / 2), two = v => +v.toFixed(2);

async function lock() { try { return await navigator.wakeLock?.request('screen'); } catch { return null; } }
async function guard(btn, job) {
  if (busy) return; busy = true; halt = seenAway = false; for (const b of ['go', 'heat']) $(b).disabled = true; $('stop').hidden = false; $('err').hidden = true; const w = await lock();
  try { await job(); } catch (e) { if (e === 'halt') say('已停止', 0); else fail(e); } finally { plain(); S?.parts(3); S?.show(); w?.release?.(); busy = false; for (const b of ['go', 'heat']) $(b).disabled = !S; $('stop').hidden = true; keep(); draw(); }
}
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { } };
function device() { const gl = S.gl, x = gl.getExtension('WEBGL_debug_renderer_info'), i = S.info(); return { ua: navigator.userAgent, gpu: String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER)), screen: `${screen.width}×${screen.height}@${devicePixelRatio}`, size: i.size.join('×'), mb: i.mb, astc: !!gl.getExtension('WEBGL_compressed_texture_astc'), multi: !!gl.getExtension('WEBGL_multi_draw') }; }

/** 同一格用兩種格式各畫一次，數有幾成的點差超過 8（滿分 255），看樹葉邊緣有沒有壞。站在樹旁邊看 */
function twin() {
  const shot = on => { self.meadowSlim = on; S.step(0); const gl = S.gl, [w, h] = S.info().canvas, d = new Uint8Array(w * h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, d); return d; };
  plain(); home(S); S.stick.y = 0; Object.assign(S.man, { x: -9, z: -6, yaw: .6 }); S.step(1 / 60); const a = shot(false), b = shot(true), c = shot(false), off = (p, q) => { let n = 0; for (let i = 0; i < p.length; i += 4) if (Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i + 1] - q[i + 1]), Math.abs(p[i + 2] - q[i + 2])) > 8) n++; return two(n / (p.length / 4) * 100); }; plain(); return [off(a, b), off(a, c)];
}
async function quick() {
  const total = T.rounds * TRY.length; let n = 0; data.quick = { at: new Date().toLocaleString('zh-TW'), device: device() }; const Z = data.quick, base = [], diff = Object.fromEntries(TRY.map(([k]) => [k, []])), raw = Object.fromEntries(TRY.map(([k]) => [k, []]));
  say('先讓手機熱起來', 0); await rest(50); await run(S, T.heatUp); base.push(await run(S));
  for (let r = 0; r < T.rounds; r++) for (let i = 0; i < TRY.length; i++) { const [k, name, on] = TRY[(i * 3 + r * 7) % TRY.length]; say(`第 ${r + 1}／${T.rounds} 輪：${name}`, n++ / total * .7); on(); const v = await run(S); plain(); base.push(await run(S)); raw[k].push(v); diff[k].push(v - (base.at(-1) + base.at(-2)) / 2); }
  Z.now = two(mid(base)); Z.base = base.map(v => +v.toFixed(1)); Z.diff = Object.fromEntries(Object.entries(diff).map(([k, v]) => [k, v.map(two)])); Z.raw = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, two(mid(v))])); Z.cpu = two(S.info().cpu); Z.size = S.info().size.join('×'); keep();
  Z.slim = twin(); Z.live = {}; for (const [k, on] of [['現在', false], ['小格式', true]]) { say(`照螢幕速度走一段：${k}`, k === '現在' ? .72 : .77); self.meadowSlim = on; home(S); const l = await live(S, T.live); Z.live[k] = [l.fps, +l.late.toFixed(1)]; } plain(); keep();
  if (self.meadowFirst !== false) { // 兩版用同一個替代鏡頭，輪流量。最早的版本直接套遊戲鏡頭會發白，不能比
    let a = null, b = null; try { say('載入同鏡頭的現在版', .8); b = await load('now', NEAR, '現在版'); say('載入最早的版本', .85); a = await load('first', NEAR, '最早的版本'); await run(a); await run(b, T.heatUp); const vb = [await run(b)], va = []; for (let r = 0; r < T.rounds; r++) { say(`最早的版本和現在輪流量（${r + 1}／${T.rounds}）`, .88 + r / T.rounds * .12); va.push(await run(a)); vb.push(await run(b)); } Z.versus = { first: two(mid(va)), now: two(mid(vb)), diff: apart(vb, va).map(two), mb: [a.info().mb, b.info().mb] }; } finally { a && drop(a); b && drop(b); S.show(); }
  }
  Z.away = seenAway; say(`量完了：每格 ${ms(Z.now)} 毫秒`, 1);
}
async function heat() {
  const p = +document.querySelector('input[name=how]:checked').value, Z = { at: new Date().toLocaleString('zh-TW'), parts: p, rows: [], warm: '' }; (data.heat ??= []).push(Z); if (data.heat.length > 4) data.heat.shift(); S.parts(p); home(S); const end = Math.ceil(T.heat / T.slice);
  for (let i = 0; i < end; i++) { const l = await live(S, T.slice, () => { const left = Math.ceil(T.heat - i * T.slice); say(`發熱測試，剩約 ${left} 秒`, i / end); }), v = await run(S, T.frames); Z.rows.push([(i + 1) * T.slice, l.fps, +l.late.toFixed(1), two(v)]); Z.away = seenAway; keep(); trend(Z); }
  say('發熱測試做完了', 1); $('ask').hidden = false; $('ask').scrollIntoView({ block: 'center' });
}

const bar = (list, most) => list.map(([name, v, cls = '', note = '']) => { const li = document.createElement('li'), d = document.createElement('div'), s = document.createElement('span'), b = document.createElement('b'), i = document.createElement('i'); li.className = cls; s.textContent = name; b.textContent = note || `${ms(v)} 毫秒`; i.style.width = `${Math.max(1, Math.min(100, v / most * 100))}%`; d.append(s, b); li.append(d, i); return li; }), fill = (id, list, most = Math.max(...list.map(r => r[1]), .1)) => $(id).replaceChildren(...bar(list, most));
/** 誤差尺：同樣的東西量兩次，差最多的那次。差得比它小的都不算數 */
const slack = Z => Math.max(...Z.diff['再量一次'].map(Math.abs)), told = (Z, v) => Math.abs(v) <= slack(Z) ? '量不出差別' : `${v < 0 ? '少' : '多'} ${ms(Math.abs(v))} 毫秒`;
function trend(Z) { $('hot').hidden = false; const step = Math.max(1, Math.ceil(Z.rows.length / 10)); fill('trend', Z.rows.filter((_, i) => i % step === 0 || i === Z.rows.length - 1).map(([t, fps, late, v]) => [`第 ${t} 秒，每秒 ${fps} 格`, v])); }
function draw() {
  const Z = data.quick; if (Z?.diff) {
    $('found').hidden = false; $('head').textContent = `現在畫一格 ${ms(Z.now)} 毫秒，目標 8 毫秒以內`; const v = Z.versus, row = k => { const d = mid(Z.diff[k]); return [LABEL[k], Math.abs(d), '', told(Z, d)]; };
    fill('versus', [['遊戲鏡頭，現在', Z.now, 'now'], ...(v ? [['替代鏡頭，最早的版本', v.first, 'old'], ['替代鏡頭，現在', v.now, 'now']] : []), ...['一張圖', '小格式', '四分之一', '只剩後製'].map(k => [LABEL[k], Z.raw[k]])]);
    fill('cost', PARTS.map(row).sort((a, b) => b[1] - a[1])); $('slack').textContent = `這次的誤差是正負 ${ms(slack(Z))} 毫秒，比它小的都寫「量不出差別」。`;
    if (Z.live) $('live').textContent = Object.entries(Z.live).map(([k, [f, l]]) => `${k}：每秒 ${f} 格，來不及的有 ${l}%`).join('；') + '。';
  }
  const H = data.heat?.at(-1); if (H?.rows.length) trend(H); const t = words(); $('give').hidden = !t; $('text').value = t;
}
function words() {
  const o = [], Z = data.quick; if (Z?.diff) { const d = Z.device; o.push(`草原實機測試（第三版）　${Z.at}${Z.away ? '　（中途切走過，數字可能不準）' : ''}`, `裝置 ${d.gpu}｜${d.screen}｜畫面 ${d.size}｜記憶體 ${d.mb} MB｜ASTC ${d.astc ? '有' : '沒有'}｜multi_draw ${d.multi ? '有' : '沒有'}`, d.ua, `現在每格 ${Z.now} 毫秒，程式 ${Z.cpu}，誤差 ±${two(slack(Z))}`, '和前後兩次「現在」的差（中間值｜各輪）：', ...Object.entries(Z.diff).map(([k, v]) => `${k} ${two(mid(v))}｜${v.join(' ')}｜本身 ${Z.raw[k]}`), `小格式的畫面差：${Z.slim?.[0]}%（同一種畫兩次差 ${Z.slim?.[1]}%）`, `每次「現在」：${Z.base.join(' ')}`);
    if (Z.live) o.push(`照螢幕速度：${Object.entries(Z.live).map(([k, [f, l]]) => `${k} 每秒 ${f} 格、來不及 ${l}%`).join('；')}`); if (Z.versus) o.push(`替代鏡頭：最早 ${Z.versus.first}、現在 ${Z.versus.now}，最早減現在 ${two(mid(Z.versus.diff))}｜${Z.versus.diff.join(' ')}（記憶體 ${Z.versus.mb.join(' → ')} MB）`); }
  for (const H of data.heat ?? []) if (H.rows.length) o.push(`發熱測試　${H.at}　${H.parts === 3 ? '拆三格' : '不拆'}　摸起來：${H.warm || '沒填'}${H.away ? '　（中途切走過）' : ''}`, H.rows.map(r => `${r[0]}秒 ${r[1]}格 慢${r[2]}% ${r[3]}`).join('｜')); return o.join('\n');
}
$('go').onclick = async () => { await guard('go', quick); if (data.quick?.live) $('found').scrollIntoView(); }; $('heat').onclick = () => { $('ask').hidden = true; guard('heat', heat); }; $('stop').onclick = () => { halt = true; };
for (const b of document.querySelectorAll('[data-warm]')) b.onclick = () => { const H = data.heat?.at(-1); if (H) H.warm = b.dataset.warm; $('ask').hidden = true; keep(); draw(); $('give').scrollIntoView(); };
$('copy').onclick = async () => { try { await navigator.clipboard.writeText($('text').value); $('copy').textContent = '已複製'; } catch { $('text').focus(); $('text').select(); $('text').setSelectionRange(0, 1e6); $('copy').textContent = document.execCommand?.('copy') ? '已複製' : '請長按下面的字複製'; } setTimeout(() => { $('copy').textContent = '複製結果'; }, 2500); };
$('wipe').onclick = () => { data = {}; keep(); for (const i of ['found', 'hot', 'give', 'ask']) $(i).hidden = true; say('清掉了，可以重測', 0); };
draw(); load('now', REAL, '草原').then(s => { S = s; plain(); home(S); for (let i = 0; i < 3; i++) go(S); for (const b of ['go', 'heat']) $(b).disabled = false; say('準備好了，按開始快測', 0); self.benchReady = true; }).catch(fail);
self.benchState = () => ({ busy, data });
}
