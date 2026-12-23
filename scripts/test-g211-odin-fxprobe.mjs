// G8L-211 手機一鍵實測（odin-fxprobe.mjs）：流程、算式、還原。假瀏覽器＋假時鐘：每格幾毫秒由「現在關了什麼」決定，實測要量得出來、扣得掉飄移，量完什麼都要還原。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createBalance } from '../ops/ro-stack/dashboard/odin-balance.mjs';
import { normalizeHuntDiag } from '../ops/ro-stack/dashboard/odin-hunt-diary.mjs';

const D = join(import.meta.dirname, '../ops/ro-stack/dashboard'), read = f => readFileSync(join(D, f), 'utf8'), SOURCE = read('odin-fxprobe.mjs').replace("from './odin-hunt-diary.mjs'", `from ${JSON.stringify(new URL('../ops/ro-stack/dashboard/odin-hunt-diary.mjs', import.meta.url).href)}`);
let seq = 0;
const load = (from, to) => { if (from !== undefined) assert.equal(SOURCE.split(from).length, 2, `變異錨點要剛好一處：${from}`); return import(`data:text/javascript;base64,${Buffer.from(`${from === undefined ? SOURCE : SOURCE.replace(from, () => to)}\n// ${seq++}`).toString('base64')}`); };
const SAVE = { glass: 9, comp: 4, drops: 3, air: 2, glow: 6, shadow: 5, dof: 0 }, F = 1000 / 60;

// 一支假手機：全開 base 毫秒、每分鐘變慢 drift；關掉哪一項就省多少（SAVE），解析度照像素比例。不對齊 60 格的節拍，好對答案
async function phone(mod, { base = 34, drift = 3, leave = null, ready = true } = {}) {
  let now = 1000, tick = null, glassOn = () => 'light', forced = {}, effects = 0; const nodes = [], rows = [], sizes = [], draws = { comp: 0, drops: 0, copy: 0, other: 0 };
  const element = tag => { const e = { tag, style: {}, children: [], text: '', on: {}, append(...c) { for (const x of c) { x.remove?.(); this.children.push(x); x.parent = this; } }, remove() { if (this.parent) this.parent.children = this.parent.children.filter(x => x !== this); this.parent = null; }, addEventListener(t, f) { this.on[t] = f; }, set textContent(v) { this.text = v; if (v === '') this.children = []; }, get textContent() { return this.text + this.children.map(c => c.textContent).join(' '); } }; nodes.push(e); return e; };
  const body = element('body'), doc = { createElement: element, body, hidden: false, fullscreenElement: null };
  const P = { comp: ['uScene', 'uTrailOn', 'uGlowOn'], drop: ['uData', 'uGrow'], bead: ['uBead', 'uS'], ground: ['uFog'] }, prog = Object.fromEntries(Object.entries(P).map(([k, u]) => [k, { k, u }])); let bound = null;
  const gl = { ACTIVE_UNIFORMS: 1, VERTEX_SHADER: 2, FRAGMENT_SHADER: 3, TRIANGLES: 4, canvas: { width: 1170, height: 2532 }, getProgramParameter: p => p.u?.length ?? 0, getActiveUniform: (p, i) => ({ name: p.u[i] }), createProgram: () => ({ k: 'copy', u: ['uTex'] }), createShader: () => ({}), shaderSource() {}, compileShader() {}, attachShader() {}, bindAttribLocation() {}, getAttribLocation: () => 0, linkProgram() {}, uniform1i() {}, getUniformLocation: () => ({}), deleteProgram() {},
    useProgram(p) { bound = p; }, drawArrays() { draws[{ comp: 'comp', bead: 'drops', copy: 'copy' }[bound.k] ?? 'other']++; }, drawArraysInstanced() { draws.drops++; } }, own = { ...gl };
  const balance = createBalance({ phone: true }), stage = { active: () => leave?.eye !== true, ready: () => ready, size(w, h, d) { gl.canvas.width = Math.round(w * d); gl.canvas.height = Math.round(h * d); sizes.push(d); } };
  const parts = () => ({ gl, gfx: { forceTime(v) { forced.time = v; }, forceWeather(v) { forced.weather = v; } }, glass: { force(v) { forced.glass = v ?? null; } } });
  class MessageChannel { constructor() { this.port2 = {}; this.port1 = { postMessage: () => { this.due = () => this.port2.onmessage(); buses.push(this); } }; } } const buses = [];
  const view = { document: doc, MessageChannel, performance: { now: () => now }, requestAnimationFrame: f => { tick = f; } }, diary = globalThis[Symbol.for('odin.hunt.diary')]; diary.current = { note: (kind, extra) => rows.push([kind, extra]) };
  const p = mod.installFxProbe({ stage, balance, parts, strength: fn => { const w = glassOn; glassOn = fn; return w; }, play: () => { effects++; } }, view); stage.size(390, 844, 3); // 眼睛每格都會給尺寸
  const began = now, seen = []; p.start();
  while (tick && now - began < 200000) {
    const f = tick; tick = null; stage.size(390, 844, 3); const t0 = now; f(now); const id = p.state()?.id ?? 'full', at = p.state()?.at ?? -1; seen.push([at, id]);
    for (const k of ['ground', 'comp', 'bead', 'drop']) { gl.useProgram(prog[k]); if (k === 'drop') gl.drawArraysInstanced(); else gl.drawArrays(); }
    now = t0 + 7; for (const b of buses.splice(0)) b.due?.(); // 主程式忙 7 毫秒
    const off = glassOn() === 'off' ? SAVE.glass : 0, amt = [['glassAir', 'air'], ['glow', 'glow'], ['shadow', 'shadow'], ['dof', 'dof']].reduce((s, [k, n]) => s + (1 - balance.amount(k)) * SAVE[n], 0), cut = { comp: SAVE.comp, drops: SAVE.drops }[id] ?? 0, area = (gl.canvas.width / 1170) ** 2;
    now = t0 + Math.max(F, (base + drift * (t0 - began) / 60000 - off - amt - cut) * (0.3 + 0.7 * area)); if (leave?.at && now - began > leave.at) doc.hidden = true;
  }
  diary.current = null; const text = () => body.textContent;
  return { p, rows, sizes, draws, gl, own, balance, forced, seen, effects, text, stage, glass: () => glassOn(), took: now - began, doc, body };
}
const RULES = {
  async 一分鐘內跑完每一項(mod) {
    const { PLAN, ITEMS, PROBE } = mod; assert.deepEqual(ITEMS.map(x => x.id), ['glass', 'comp', 'drops', 'air', 'glow', 'shadow', 'dof', 'r25', 'r2']); assert.ok(PROBE.warmMs + PLAN.length * PROBE.segMs <= 60000, '加上準備不到一分鐘'); assert.ok(PLAN[0].id === 'full' && PLAN.at(-1).id === 'full');
    for (const [i, x] of PLAN.entries()) if (!['full', 'r25', 'r2'].includes(x.id)) assert.ok(PLAN[i - 1].id === 'full' && PLAN[i + 1].id === 'full', `${x.id} 前後都要有一段全開`);
    const r = await phone(mod); assert.ok(r.took < 62000, `${r.took}`); assert.deepEqual([...new Set(r.seen.map(x => x.join()))].filter(x => !x.startsWith('-1')).map(x => x.split(',')[1]), PLAN.map(x => x.id)); assert.ok(r.effects > 30, '技能光那條要一直有特效才會跑');
  },
  async 量得出誰在吃(mod) { // 越跑越熱（一分鐘內慢 15 毫秒）：每一項省的還是對的
    const r = await phone(mod, { drift: 15 }), [kind, { fx }] = r.rows[0]; assert.deepEqual([r.rows.length, kind], [1, 'fxprobe']); const got = Object.fromEntries(mod.judge(mod.decode(fx)).map(x => [x.id, x]));
    for (const [id, ms] of Object.entries(SAVE)) assert.ok(Math.abs(got[id].save - ms) < 0.45, `${id} 省 ${got[id].save}，應該 ${ms}`); assert.ok(got.r2.save > got.r25.save && got.r25.save > 4); assert.deepEqual([got.r25.dpr, got.r2.dpr, got.glow.dpr], [2.5, 2, 3]); assert.ok(Object.values(got).every(x => Math.abs(x.main - 7) < 0.2), '主程式忙幾毫秒');
    assert.equal(mod.verdict(got.dof), '沒差'); assert.match(mod.verdict(got.glow), /^省 [56]\.\d$/); assert.match(r.text(), /玻璃整塊.*省 [89]\.\d/); assert.match(r.text(), /請截圖/);
  },
  async 上限要說清楚(mod) { // 全開就 60 格：量不出；關了才到 60 格：至少省
    const fast = await phone(mod, { base: 12, drift: 0 }); assert.equal(mod.judge(mod.decode(fast.rows[0][1].fx)).filter(x => mod.verdict(x) === '已到上限').length, 9); assert.match(fast.text(), /全開就到上限的量不出/);
    const edge = await phone(mod, { base: 22, drift: 0 }), glass = mod.judge(mod.decode(edge.rows[0][1].fx)).find(x => x.id === 'glass'); assert.match(mod.verdict(glass), /^至少省 5\.\d$/);
  },
  async 只關那幾筆(mod) { // 合成那趟關掉＝換成原樣搬一次；水滴關掉＝不畫；別的程式照畫
    const r = await phone(mod), n = id => r.seen.filter(x => x[1] === id && x[0] >= 0).length, total = r.seen.length; assert.ok(Math.abs(r.draws.copy - n('comp')) <= 1, '合成換成搬一次，畫面不能黑'); assert.ok(Math.abs(r.draws.comp - (total - n('comp'))) <= 1); assert.ok(Math.abs(r.draws.drops - 2 * (total - n('drops'))) <= 2); assert.equal(r.draws.other, total);
  },
  async 量完全部還原(mod) {
    for (const opts of [{}, { leave: { at: 9500 } }, { leave: { at: 54500 } }]) { // 整段跑完；關著玻璃、解析度 2 倍的時候切走
      const r = await phone(mod, opts); assert.equal(r.p.state(), null); for (const k of ['useProgram', 'drawArrays', 'drawArraysInstanced']) assert.equal(r.gl[k], r.own[k], `${k} 還原`); assert.deepEqual([r.glass(), r.forced.time, r.forced.weather, r.forced.glass, r.gl.canvas.width], ['light', null, null, null, 1170], '玩家自己的設定');
      assert.equal(r.balance.amount('glow'), 1); for (let t = 100000, i = 0; i < 200; i++) r.balance.frame(45, t += 45); assert.ok(r.balance.level > 0, '平衡器又在看快慢');
      if (opts.leave) { assert.deepEqual(r.rows, [], '中途切走：不記'); assert.match(r.text(), /中途切走了，請再按一次/); }
    }
    const early = await phone(mod, { ready: false }); assert.equal(early.rows.length, 0); assert.match(early.text(), /先打開奧丁之眼/);
  },
  async 長頓不拉歪平均(mod) { // 換設定那一下會頓（重配畫布、重編）：每段前 0.5 秒不算；中間偶爾頓一下（記憶體回收）落在最慢的一成裡，也不進平均
    assert.deepEqual(mod.stat([10, 20, 30, 40], [5, 7]), { n: 4, avg: 25, mid: 30, p90: 40, main: 6 }); assert.equal(mod.stat([...Array(80).fill(30), 900], []).avg, 30); const r = await phone(mod, { drift: 0 }), full = mod.decode(r.rows[0][1].fx).filter(x => x.id === 'full'); assert.ok(full.every(x => Math.abs(x.avg - 34) < 0.2)); assert.equal(mod.PROBE.dropMs, 500);
  },
};
for (const [name, rule] of Object.entries(RULES)) void test(name, { timeout: 60000 }, async () => rule(await load()));
for (const [name, from, to, rule] of [
  ['不扣飄移', '(rows[z].avg - rows[a].avg) * (i - a) / (z - a)', '0', '量得出誰在吃'],
  ['上限沒說', "r.none ? '已到上限' : ", '', '上限要說清楚'],
  ['到上限當成剛好', "r.capped ? '至少省' : '省'", "'省'", '上限要說清楚'],
  ['合成關掉就黑畫面', "if (s === 'comp') copy();", '', '只關那幾筆'],
  ['長頓照算', 's.slice(0, Math.max(1, Math.ceil(s.length * 0.9)))', 's', '長頓不拉歪平均'],
  ['別的程式也不畫', "kindOf(program) === s ? s : null", 's', '只關那幾筆'],
  ['繪圖指令沒還原', 'gl.useProgram = use; gl.drawArrays = arrays;', '', '量完全部還原'],
  ['玻璃設定沒還原', 'strength(r.was);', '', '量完全部還原'],
  ['天氣沒還原', 'r.parts.gfx.forceWeather(null);', '', '量完全部還原'],
  ['解析度沒還原', 'dpr = null; if (args) stage.size(...args);\n    balance', 'balance', '量完全部還原'],
  ['平衡器沒放開', 'balance.pin(null);', '', '量完全部還原'],
  ['切到背景照量', "if (doc.hidden) { stop('中途切走了，請再按一次'); return; }", '', '量完全部還原'],
  ['特效只放一次', 'r.played = -Infinity; r.keep', 'r.played = Infinity; r.keep', '一分鐘內跑完每一項'],
  ['眼睛一給尺寸就蓋掉', 'dpr === null ? d : Math.min(d, dpr)', 'd', '量得出誰在吃'],
]) void test(`變異 ${name} 必須紅`, { timeout: 60000 }, async () => { const mod = await load(from, to); await assert.rejects(async () => RULES[rule](mod), e => e instanceof assert.AssertionError || e instanceof TypeError, `${name} 沒被抓到`); });

void test('平衡器鎖住時：慢也不動、每一項照給的；放開照舊', () => {
  const b = createBalance({ phone: true }); let t = 0; b.pin({ glow: 0 }); for (let i = 0; i < 300; i++) b.frame(60, t += 60); assert.deepEqual([b.level, b.amount('glow'), b.amount('lamps'), b.effects()], [0, 0, 1, 140]); b.pin(null); assert.equal(b.amount('glow'), 1); for (let i = 0; i < 100; i++) b.frame(60, t += 60); assert.ok(b.level > 0);
});
void test('日記：結果一筆、白名單過得去、整份不超過 8 KB；水位再多也留著最近一次', async () => {
  const mod = await load(), rows = mod.PLAN.map(x => ({ ...x, avg: 123.4, mid: 133.3, p90: 166.7, main: 45.6, dpr: 2.5 })), fx = mod.encode(rows); assert.ok(fx.length <= 700, `${fx.length}`); const sent = normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: [{ kind: 'fxprobe', t: 5, fx }] });
  assert.equal(sent.rows[0].fx, fx); assert.deepEqual(mod.decode(fx).map(x => [x.id, x.avg, x.main]), rows.map(x => [x.id, 123.4, 45.6])); assert.equal(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: [{ kind: 'fxprobe', fx: '<script>' }] }).rows[0].fx, undefined);
});
void test('平常完全不載：只有網址帶 ?fxprobe=1 才 import，打包檔裡沒有它', () => {
  const app = read('app.js'), at = app.indexOf("import('./odin-fxprobe.mjs')"), re = /[?&]fxprobe=1(&|$)/; assert.ok(at > 0 && app.split('odin-fxprobe.mjs').length === 2); assert.ok(app.slice(at - 120, at).includes(String(re)), '前面就是網址那個條件'); for (const [q, on] of [['', false], ['?fxprobe=1', true], ['?a=2&fxprobe=1&b', true], ['?fxprobe=0', false], ['?fxprobe=12', false], ['?xfxprobe=1', false]]) assert.equal(re.test(q), on, q);
  assert.ok(!read('odin-rbl-bundle/odin-rbl-stage.js').includes('開始實測')); assert.ok(!read('odin-rbl-stage.mjs').includes("from './odin-fxprobe.mjs'"));
});
