// G8L-211 手機一鍵實測第二版（odin-fxprobe.mjs；幀數計畫 g211-fps-hunt/PLAN.md FPS-0）：流程、算式、還原。
// 假手機＋假時鐘：每一筆繪圖有自己的價錢，畫幾筆就花幾毫秒；關掉哪一項，那一項真的少畫，實測才量得出來。連畫的時間要等讀回 1 點才算完。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createBalance } from '../ops/ro-stack/dashboard/odin-balance.mjs';
import { normalizeHuntDiag } from '../ops/ro-stack/dashboard/odin-hunt-diary.mjs';

const D = join(import.meta.dirname, '../ops/ro-stack/dashboard'), read = f => readFileSync(join(D, f), 'utf8'), SOURCE = read('odin-fxprobe.mjs').replace("from './odin-hunt-diary.mjs'", `from ${JSON.stringify(new URL('../ops/ro-stack/dashboard/odin-hunt-diary.mjs', import.meta.url).href)}`);
let seq = 0;
const load = (from, to) => { if (from !== undefined) assert.equal(SOURCE.split(from).length, 2, `變異錨點要剛好一處：${from}`); return import(`data:text/javascript;base64,${Buffer.from(`${from === undefined ? SOURCE : SOURCE.replace(from, () => to)}\n// ${seq++}`).toString('base64')}`); };
const V = 1000 / 60;
// 每一筆的價錢（毫秒，3 倍解析度）：玻璃合成 4、水滴 1＋2、玻璃其他 2、房子 2＋1、地面 3（不混色省 0.5）、天空 2（不混色省 0.3）、人物 1、星雲繞身 1.2、腳下 0.8；技能光 6、人影 5、遮擋 1.5、雨 1、夜燈 2、霧 1；固定 1
const DRAWS = [['model', 2, ['uG211VtxW'], 'drawElements'], ['anim', 1, ['uMatrixTexture'], 'drawElements'], ['ground', 3, ['uG211Pud'], 'drawArrays', 0.5], ['sky', 2, ['uPhotoA'], 'drawArrays', 0.3], ['sprite', 1, ['uDisableDepthCorrection'], 'drawArraysInstanced'], ['aura', 0.8, ['uOrbit'], 'drawArrays'], ['aura', 1.2, ['uOrbit'], 'drawArraysInstanced'], ['other', 1, ['uFog'], 'drawArrays']], GLASS = [['comp', 4, ['uTrailOn', 'uScene'], 'drawArrays'], ['drops', 1, ['uBead'], 'drawArrays'], ['drops', 2, ['uGrow'], 'drawArraysInstanced']];
const SAVE = { glass: 10, comp: 3.9, drops: 3, air: 1, glow: 6, shadow: 5, model: 3, ground: 3, sky: 2, ask: 1.5, flat: 0.8, sprite: 1, rain: 1, lamp3: 1.5, lamp0: 2, feet: 1.2, aura: 2 };

async function phone(mod, mode, { heat = 0, js = 6, eye = true, ready = true, immersive = false, sky = true, leave = null, jolt = null, share = 1, press = null, own60 = false } = {}) {
  let now = 1000, queue = [], gpu = 0, busy = false, glassOn = () => 'light', seen = null; const rows = [], events = [], sizes = [], camera = [], burst = [], count = { prog: 3, tex: 50, bytes: 0, load: false }, forced = { time: 'x', weather: 'x', glass: 'x' };
  const element = tag => ({ tag, style: {}, children: [], text: '', on: {}, append(...c) { for (const x of c) { x.remove?.(); this.children.push(x); x.parent = this; } }, remove() { if (this.parent) this.parent.children = this.parent.children.filter(x => x !== this); this.parent = null; }, addEventListener(t, f) { this.on[t] = f; }, set textContent(v) { this.text = v; this.children = []; }, get textContent() { return this.text + this.children.map(c => c.textContent).join(' '); } });
  const body = element('body'), sheet = [{ name: '頁面自己的' }], doc = { createElement: element, body, hidden: false, fullscreenElement: null, adoptedStyleSheets: sheet }, find = text => { const walk = e => (e.tag === 'button' && e.textContent.includes(text) ? e : e.children.map(walk).find(Boolean)); return walk(body); };
  const prog = new Map(), programs = list => list.map(([kind, cost, u, call, flat = 0]) => { const key = u.join(); if (!prog.has(key)) prog.set(key, { u }); return { kind, cost, p: prog.get(key), call, flat }; }), scene = programs(DRAWS), glassDraws = programs(GLASS); let bound = null, blend = true, area = 1; const hot = () => (1 + heat * (now - 1000) / 60000) * area * share;
  const pay = call => { const e = [...scene, ...glassDraws].find(x => x.p === bound && x.call === call); gpu += (e ? e.cost - (blend ? 0 : e.flat) : bound.free ? 0 : 0.1) * hot(); }; // 認不得的＝實測自己那支「原樣搬一次」
  const gl = { ACTIVE_UNIFORMS: 1, VERTEX_SHADER: 2, FRAGMENT_SHADER: 3, TRIANGLES: 4, BLEND: 5, canvas: { width: 1170, height: 2532 }, getProgramParameter: p => p.u.length, getActiveUniform: (p, i) => ({ name: p.u[i] }), createProgram: () => ({ u: ['uTex'] }), createShader: () => ({}), shaderSource() {}, compileShader() {}, attachShader() {}, bindAttribLocation() {}, getAttribLocation: () => 0, linkProgram() {}, uniform1i() {}, getUniformLocation: () => ({}), deleteProgram() {},
    isEnabled: () => blend, enable() { blend = true; }, disable() { blend = false; }, useProgram(p) { bound = p; }, readPixels() { now += gpu; gpu = 0; if (seen) { burst.push(seen.n); seen = null; } } };
  for (const k of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) gl[k] = () => pay(k); const own = { ...gl };
  const balance = createBalance({ phone: true }), settings = { occluderFade: 'dither' }, extra = Object.fromEntries(['glow', 'shadow', 'glassAir', 'rain', 'ask'].map(k => [k, { u: [k], free: true }]));
  const render = () => { // 一格：平衡器與設定管的那幾項各算一筆（錢在下面加）
    now += js; const A = k => balance.amount(k), glass = glassOn() !== 'off'; for (const d of [...scene.filter(x => sky || x.kind !== 'sky'), ...(glass ? glassDraws : [])]) { gl.useProgram(d.p); gl[d.call](4, 0, 6); }
    const asks = settings.occluderFade !== 'off'; for (const [k, on] of [['glow', A('glow')], ['shadow', A('shadow')], ['rain', A('rain')], ['glassAir', glass && A('glassAir')], ['ask', asks]]) if (on) { gl.useProgram(extra[k]); gl.drawArrays(4, 0, 6); }
    gpu += ((glass ? 2 + A('glassAir') : 0) + 6 * A('glow') + 5 * A('shadow') + (asks ? 1.5 : 0) + A('rain') + 2 * A('lamps') + 1) * hot(); if (!busy) (seen ??= { n: 0 }).n++;
  }, renderer = { renderCallbacks: [render], tick: 1 };
  const stage = { active: () => eye && !leave?.eye?.(now), ready: () => ready, diagnostics: () => ({ immersive: { on: immersive } }), size(w, h, d) { gl.canvas.width = Math.round(w * d); area = (d / 3) ** 2; sizes.push(d); }, cameraReset: () => camera.push('reset'), cameraLook: (x, y) => camera.push(y) };
  const mail = []; class MessageChannel { constructor() { this.port2 = {}; this.port1 = { postMessage: () => { mail.push(this.port2); } }; } } class CSSStyleSheet { replaceSync(t) { this.text = t; } }
  const view = { document: doc, MessageChannel, CSSStyleSheet, performance: { now: () => now }, requestAnimationFrame: f => queue.push(f) }, diary = globalThis[Symbol.for('odin.hunt.diary')]; diary.current = { note: (kind, more) => rows.push([kind, more]) };
  const p = mod.installFxProbe({ stage, balance, parts: () => ({ gl, renderer, settings, gfx: { forceTime(v) { forced.time = v; }, forceWeather(v) { forced.weather = v; } }, glass: { force(v) { forced.glass = v ?? null; } } }), strength: fn => { const w = glassOn; glassOn = fn; return w; }, local: e => events.push(e), hero: () => ({ id: 7, x: 100, y: 100 }), counts: () => ({ ...count }) }, view); stage.size(390, 844, 3);
  press?.(find); const began = now; let end = false, longest = 0; const done = p.start(mode).then(() => { end = true; });
  while (!end && now - began < 900000) {
    stage.size(390, 844, 3); const t0 = now, jolted = jolt && now - began > jolt.at && !jolt.done, q = queue; queue = []; for (const f of q) f(t0); await new Promise(setImmediate); const probed = now - t0; longest = Math.max(longest, probed); // 眼睛每格都會給尺寸；先跑實測自己的，再跑舞台自己的那一格
    busy = true; const a = now; render(); busy = false; for (const b of mail.splice(0)) b.onmessage?.(); let cost = own60 ? 1 : now - a + gpu + (doc.adoptedStyleSheets.length > 1 ? 0 : 3); gpu = 0; if (jolted) { jolt.done = true; count.prog += 2; count.tex += 4; cost = 300; } // 毛玻璃 3 毫秒
    now = probed > 60 ? now : t0 + Math.max(V, cost); // 不對齊 60 格的節拍，好對答案
    if ((leave?.at && now - began > leave.at) || leave?.when?.(p.state(), settings)) doc.hidden = true; if (leave?.stop && now - began > leave.stop) { leave.stop = 0; find('停止')?.on.click(); }
  }
  await done; diary.current = null; return { p, rows, events, sizes, camera, burst, gl, own, balance, forced, settings, sheet, doc, text: () => body.textContent, glass: () => glassOn(), took: now - began, longest, fx: () => mod.decode(rows[0][1].fx) };
}
const RULES = {
  async 快測(mod) { // 三個場景；平常的格距分布、主程式、最慢那格在做什麼；連畫 3／2／1 倍與空畫面
    const r = await phone(mod, 'q', { jolt: { at: 9000 }, press: find => { find('充電中').on.click(); } }), q = r.fx(); assert.ok(r.took < 62000, `一分鐘內：${r.took}`); assert.deepEqual([r.rows.length, r.rows[0][0], q.mode, q.cond, q.scenes.map(s => s.id)], [1, 'fxprobe', 'q', '100', ['rain', 'mobs', 'sun']]);
    const [rain, mobs] = q.scenes, whole = 38.5 + 6 + 3; assert.ok(Math.abs(rain.avg - whole) < 1, `${rain.avg}／${whole}`); assert.ok(Math.abs(rain.main - 6) < 0.3, `主程式 ${rain.main}`); assert.ok(rain.d[2] >= 95 && Math.abs(rain.d.reduce((a, x) => a + x) - 100) <= 1, rain.d.join()); assert.deepEqual([rain.worst, rain.why], [300, 'p2t4']); assert.ok(mobs.worst < 60);
    assert.ok(rain.b[0] > rain.b[1] && rain.b[1] > rain.b[2] && rain.b[1] > rain.b[3] && Math.abs(rain.js - 6) < 0.3, rain.b.join()); assert.match(r.text(), /當場編譯 2 支程式、新建 4 張貼圖/); assert.match(r.text(), /充電中、亮度一般、手機不熱/); assert.match(r.text(), /顯示晶片先到頂/); assert.match(r.text(), /請截圖/);
    const born = r.events.filter(e => e.e === 'in'), gone = r.events.filter(e => e.e === 'out'); assert.deepEqual([born.length, gone.map(e => e.id).sort()], [30, born.map(e => e.id).sort()], '30 隻假怪，量完拿掉'); assert.ok(r.events.some(e => e.e === 'act')); assert.ok(r.camera.some(y => typeof y === 'number' && y < 0.55 * 844), '抬頭');
  },
  async 先到頂的是誰(mod) {
    assert.match(mod.limitOf([20, 12, 8, 3]), /^顯示晶片先到頂$/); assert.match(mod.limitOf([20, 19, 18, 12]), /^主程式先到頂$/); assert.match(mod.limitOf([20, 17, 15, 8]), /^兩邊差不多$/); assert.match(mod.limitOf([12, 9, 6, 2], [3, 95, 2, 0]), /低電量模式/); assert.doesNotMatch(mod.limitOf([30, 20, 10, 2], [3, 95, 2, 0]), /低電量/, '畫一格真的要 30 毫秒：不是鎖的');
  },
  async 細測量得出誰在吃(mod) { // 越畫越熱（一分鐘慢兩成）：每一項省的還是對的
    const r = await phone(mod, 'd', { heat: 0.2 }), d = r.fx(), got = Object.fromEntries(d.items.map(x => [x.id, x])); assert.ok(r.took < 62000, `一分鐘內：${r.took}`); assert.deepEqual(d.items.map(x => x.id), mod.ITEMS.map(x => x.id));
    for (const [id, ms] of Object.entries(SAVE)) assert.ok(Math.abs(got[id].save / 1.08 - ms) < 0.45, `${id} 省 ${got[id].save}，應該約 ${ms}`); assert.ok(got.r1.save > got.r2.save && got.r2.save > 12 && got.empty.save > 25, JSON.stringify([got.r1, got.r2, got.empty])); assert.ok(Math.abs(d.full.js - 6) < 0.2 && d.full.drawn === 16, JSON.stringify(d.full));
    assert.deepEqual([got.glass.cut, got.model.cut, got.feet.cut, got.aura.cut, got.ask.cut, got.r1.cut], [4, 2, 1, 2, 1, 0]); assert.ok(Math.abs(d.blur - 3) < 0.6, `毛玻璃 ${d.blur}`); assert.match(r.text(), /玻璃整塊 1[01]\.\d（\d+%）/); assert.match(r.text(), /瀏覽器毛玻璃：每格 [23]/);
  },
  async 越畫越熱要扣掉(mod) { // 兩次全開之間從 30 慢到 36：第一項和 32 比、第二項和 34 比
    const row = (id, ms) => ({ id, ms, js: 1, drawn: 5 }), out = mod.judge([[row('full', 30), row('glass', 24), row('comp', 27), row('full', 36)], [row('full', 30), row('glass', 22), row('comp', 27), row('full', 36)]]); assert.deepEqual(out.map(x => [x.id, x.save, x.share, x.wide]), [['glass', 9, 0.28, 2], ['comp', 7, 0.21, 0]]);
  },
  async 沒在畫就說沒在畫(mod) { const r = await phone(mod, 'd', { sky: false }), sky = r.fx().items.find(x => x.id === 'sky'); assert.equal(mod.verdict(sky), '這時沒在畫'); assert.equal(mod.verdict({ id: 'lamp3', cut: 0, share: 0.05, save: 1.5 }), '1.5（5%）', '夜燈筆數本來就不變'); assert.equal(mod.verdict({ id: 'rain', cut: 1, share: 0.01, save: 0.3 }), '沒差'); },
  async 連畫的次數(mod) { // 偶數（技能光隔一格才更新）、4～20 次、一次不超過一秒多；空畫兩次不算進去
    for (const share of [0.2, 0.5, 1, 2]) { const r = await phone(mod, 'd', { share }), many = r.burst.filter(n => n > 2); assert.ok(many.length > 50 && many.every(n => n % 2 === 0 && n >= 4 && n <= 20), [...new Set(many)].join()); assert.ok(r.longest < 800, `最長一口氣 ${r.longest}`); }
  },
  async 量完全部還原(mod) {
    for (const [mode, opts, note] of [['d', {}, /請截圖/], ['q', {}, /請截圖/], ['d', { leave: { when: s => s?.off } }, /中途切走了/], ['d', { leave: { when: (s, set) => set.occluderFade === 'off' } }, /中途切走了/], ['d', { leave: { when: s => s?.dpr === 1 } }, /中途切走了/], ['q', { leave: { at: 22000 } }, /中途切走了/], ['d', { leave: { stop: 12000 } }, /停下來了/], ['d', { leave: { eye: t => t > 50000 } }, /奧丁之眼關掉了/]]) {
      const at = `${mode} ${JSON.stringify(opts)}`, r = await phone(mod, mode, opts); assert.equal(r.p.state(), null, at); for (const k of ['useProgram', 'drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) assert.equal(r.gl[k], r.own[k], `${at} ${k}`);
      assert.deepEqual([r.glass(), r.forced.time, r.forced.weather, r.forced.glass, r.sizes.at(-1), r.settings.occluderFade, r.camera.at(-1), r.balance.pinned], ['light', null, null, null, 3, 'dither', 'reset', false], at); assert.equal(r.doc.adoptedStyleSheets, r.sheet, at); assert.equal(r.events.filter(e => e.e === 'in').length, r.events.filter(e => e.e === 'out').length, at); assert.match(r.text(), note, at); assert.equal(r.rows.length, opts.leave ? 0 : 1, at);
    }
    for (const [opts, note] of [[{ ready: false }, /先打開奧丁之眼/], [{ eye: false }, /先打開奧丁之眼/], [{ immersive: true }, /請先關掉沉浸模式/]]) { const r = await phone(mod, 'q', opts); assert.equal(r.rows.length + r.camera.length, 0); assert.match(r.text(), note); }
  },
  async 耐熱(mod) { const r = await phone(mod, 'h', { heat: 0.05 }), h = r.fx(); assert.deepEqual([h.mode, h.mins.map(m => m.at)], ['h', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]]); assert.ok(r.took > 600000 && r.took < 625000, `${r.took}`); assert.ok(h.mins.at(-1).ms > h.mins[0].ms * 1.3, '越來越慢看得出來'); assert.match(r.text(), /第 10 分鐘/); },
  async 毛玻璃量不出就說(mod) { const r = await phone(mod, 'd', { own60: true }); assert.equal(r.fx().blur, null); assert.match(r.text(), /瀏覽器毛玻璃：量不出/); },
};
for (const [name, rule] of Object.entries(RULES)) void test(name, { timeout: 120000 }, async () => rule(await load()));
for (const [name, from, to, rule] of [
  ['不扣飄移', '(rows[z].ms - rows[a].ms) * (i - a) / (z - a)', '0', '越畫越熱要扣掉'],
  ['沒等它畫完', 'const b = clock(); done(); const c = clock();', 'const b = clock(); const c = clock(); done();', '細測量得出誰在吃'],
  ['空畫的也算進去', 'once(2); done(); run.want.drawn = 0;', 'run.want.drawn = 0; once(2);', '細測量得出誰在吃'],
  ['合成關掉就黑畫面', "if (k === 'comp') copy(); return undefined;", 'return undefined;', '合成要搬一次'],
  ['腳下那片也不畫', "(s === 'cloud' && k === 'aura' && name === 'drawArraysInstanced')", "(s === 'cloud' && k === 'aura')", '細測量得出誰在吃'],
  ['混色沒關', 'gl.disable(gl.BLEND); own[name]', 'own[name]', '細測量得出誰在吃'],
  ['遮擋沒關', "run.parts.settings.occluderFade = x.ask === false ? 'off' : run.fade;", '', '細測量得出誰在吃'],
  ['眼睛一給尺寸就蓋掉', 'run?.dpr ? Math.min(d, run.dpr) : d', 'd', '細測量得出誰在吃'],
  ['沒在畫也說省', "!PINNED.has(r.id) && r.cut === 0 ? '這時沒在畫' : ", '', '沒在畫就說沒在畫'],
  ['次數是單數', '2 * Math.round(PROBE.burstMs / (run.pace ?? 999) / 2)', 'Math.round(PROBE.burstMs / (run.pace ?? 999))', '連畫的次數'],
  ['假怪沒拿掉', 'const r = run; herd(0); run = null;', 'const r = run; run = null;', '量完全部還原'],
  ['繪圖指令沒還原', 'r.unmuffle();', '', '量完全部還原'],
  ['玻璃設定沒還原', 'strength(r.was);', '', '量完全部還原'],
  ['遮擋沒還原', 'r.parts.settings.occluderFade = r.fade;', '', '量完全部還原'],
  ['解析度沒還原', 'strength(r.was); if (args) stage.size(...args);', 'strength(r.was);', '量完全部還原'],
  ['平衡器沒放開', 'balance.pin(null);', '', '量完全部還原'],
  ['鏡頭沒還原', 'balance.hold(3000, clock()); stage.cameraReset();', 'balance.hold(3000, clock());', '量完全部還原'],
  ['切到背景照量', "else if (doc.hidden) no(new Gone('中途切走了，請再按一次'));", '', '量完全部還原'],
  ['沉浸中也量', 'if (stage.diagnostics().immersive?.on) {', 'if (false) {', '量完全部還原'],
  ['最慢那格沒說原因', 'worst = gap; why = causeOf(was, c, c.load);', 'worst = gap;', '快測'],
]) void test(`變異 ${name} 必須紅`, { timeout: 120000 }, async () => { const mod = await load(from, to); await assert.rejects(async () => RULES[rule](mod), e => e instanceof assert.AssertionError || e instanceof TypeError, `${name} 沒被抓到`); });
RULES.合成要搬一次 = async mod => { // 合成那趟關掉＝換成原樣搬一次（畫面不能黑）：多花 0.1 毫秒，所以省 3.9 不是 4
  const r = await phone(mod, 'd'), comp = r.fx().items.find(x => x.id === 'comp'), glass = r.fx().items.find(x => x.id === 'glass'); assert.ok(comp.save > 3.7 && comp.save < 3.97, `${comp.save}`); assert.ok(glass.save > comp.save);
};
void test('合成要搬一次', { timeout: 120000 }, async () => RULES.合成要搬一次(await load()));

void test('平衡器鎖住時：慢也不動、每一項照給的；放開照舊', () => {
  const b = createBalance({ phone: true }); let t = 0; assert.equal(b.pinned, false); b.pin({ glow: 0 }); assert.equal(b.pinned, true); for (let i = 0; i < 300; i++) b.frame(60, t += 60); assert.deepEqual([b.level, b.amount('glow'), b.amount('lamps'), b.effects()], [0, 0, 1, 140]); b.pin(null); assert.equal(b.amount('glow'), 1); for (let i = 0; i < 100; i++) b.frame(60, t += 60); assert.ok(b.level > 0);
});
void test('日記：三種結果各一筆、白名單過得去、700 字以內；報表讀得回來', async () => {
  const mod = await load(), scenes = Object.keys(mod.SCENES).map(id => ({ id, avg: 123.4, p90: 166.7, d: [10, 20, 30, 40], main: 45.6, worst: 1234, why: 'p12t34m56.7L', b: [123.4, 100.1, 88.8, 11.1], js: 45.6 })), items = mod.ITEMS.map(x => ({ id: x.id, save: 123.4, share: 0.99, cut: 1234, wide: 12.3 })), mins = Array.from({ length: 11 }, (_, at) => ({ at, avg: 123.4, d: [99], ms: 123.4 }));
  for (const r of [{ mode: 'q', cond: '101', scenes }, { mode: 'd', cond: '010', full: { ms: 123.4, js: 45.6, drawn: 1234 }, blur: 12.3, items }, { mode: 'd', cond: '010', full: { ms: 1, js: 1, drawn: 1 }, blur: null, items }, { mode: 'h', cond: '000', mins }]) {
    const fx = mod.encode(r), sent = normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: [{ kind: 'fxprobe', t: 5, fx }] }); assert.ok(fx.length <= 700, `${r.mode} ${fx.length}`); assert.equal(sent.rows[0].fx, fx); assert.deepEqual(mod.decode(fx), r); assert.ok(mod.explain(mod.decode(fx)).length > 3 && !/undefined|NaN/.test(mod.explain(mod.decode(fx)).join()));
  }
});
void test('平常完全不載：只有網址帶 ?fxprobe=1 才 import，打包檔裡沒有它', () => {
  const app = read('app.js'), at = app.indexOf("import('./odin-fxprobe.mjs')"), re = /[?&]fxprobe=1(&|$)/; assert.ok(at > 0 && app.split('odin-fxprobe.mjs').length === 2); assert.ok(app.slice(at - 120, at).includes(String(re)), '前面就是網址那個條件'); for (const [q, on] of [['', false], ['?fxprobe=1', true], ['?a=2&fxprobe=1&b', true], ['?fxprobe=0', false], ['?fxprobe=12', false], ['?xfxprobe=1', false]]) assert.equal(re.test(q), on, q);
  assert.ok(!read('odin-rbl-bundle/odin-rbl-stage.js').includes('快測')); assert.ok(!read('odin-rbl-stage.mjs').includes("from './odin-fxprobe.mjs'"));
});
void test('認得出要關的那幾支繪圖程式：每個參數名真的在原始碼裡', () => {
  const where = { uTrailOn: 'odin-glass.mjs', uBead: 'odin-glass-water-gl.mjs', uGrow: 'odin-glass-water-gl.mjs', uG211VtxW: 'odin-gfx-glsl.mjs', uMatrixTexture: 'vendor/rbl/Renderer/Map/AnimatedModels.vs.raw.js', uG211Pud: 'odin-gfx-glsl.mjs', uPhotoA: 'odin-sky.mjs', uOrbit: 'odin-strike-aura.mjs', uDisableDepthCorrection: 'vendor/rbl/Renderer/SpriteBatch.vs.raw.js' };
  const marks = [...SOURCE.matchAll(/\['(?:comp|drops|model|ground|sky|aura|sprite)', '(\w+)'\]/g)].map(m => m[1]); assert.deepEqual([...marks].sort(), Object.keys(where).sort()); for (const [name, file] of Object.entries(where)) assert.ok(read(file).includes(name), `${file} 沒有 ${name}`);
});
