// G8L-211 手機一鍵實測第二版（odin-fxprobe.mjs；幀數計畫 g211-fps-hunt/PLAN.md FPS-0）：流程、算式、還原。
// 假手機＋假時鐘：每一筆繪圖有自己的價錢，畫幾筆就花幾毫秒；關掉哪一項，那一項真的少畫，實測才量得出來。連畫的時間要等讀回 1 點才算完；沒有每次送出（flush）的話，攢著的讀回時多花五成（iPhone 就是這樣把連畫量高的）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createBalance } from '../ops/ro-stack/dashboard/odin-balance.mjs';
import { normalizeHuntDiag } from '../ops/ro-stack/dashboard/odin-hunt-diary.mjs';

const D = join(import.meta.dirname, '../ops/ro-stack/dashboard'), read = f => readFileSync(join(D, f), 'utf8'), SOURCE = read('odin-fxprobe.mjs').replace("from './odin-hunt-diary.mjs'", `from ${JSON.stringify(new URL('../ops/ro-stack/dashboard/odin-hunt-diary.mjs', import.meta.url).href)}`);
let seq = 0;
const load = (from, to) => { if (from !== undefined) assert.equal(SOURCE.split(from).length, 2, `變異錨點要剛好一處：${from}`); return import(`data:text/javascript;base64,${Buffer.from(`${from === undefined ? SOURCE : SOURCE.replace(from, () => to)}\n// ${seq++}`).toString('base64')}`); };
// 每一筆的價錢（毫秒，3 倍解析度）：玻璃合成 4、水滴 1＋2、玻璃其他 2、房子 2＋1、地面 3（不混色省 0.5）、天空 2（不混色省 0.3）、人物 1、星雲繞身 1.2、腳下 0.8；技能光 6、人影 5、遮擋 1.5、雨 1、夜燈 2、霧 1；固定 1
const DRAWS = [['model', 2, ['uG211VtxW'], 'drawElements'], ['anim', 1, ['uMatrixTexture'], 'drawElements'], ['ground', 3, ['uG211Pud'], 'drawArrays', 0.5], ['sky', 2, ['uPhotoA'], 'drawArrays', 0.3], ['sprite', 1, ['uDisableDepthCorrection'], 'drawArraysInstanced'], ['aura', 0.8, ['uOrbit'], 'drawArrays'], ['aura', 1.2, ['uOrbit'], 'drawArraysInstanced'], ['other', 1, ['uFog'], 'drawArrays']], GLASS = [['comp', 4, ['uTrailOn', 'uScene'], 'drawArrays'], ['drops', 1, ['uBead'], 'drawArrays'], ['drops', 2, ['uGrow'], 'drawArraysInstanced']];
const SAVE = { glass: 10, comp: 3.9, drops: 3, air: 1, glow: 6, shadow: 5, model: 3, ground: 3, sky: 2, flat: 0.8, sprite: 1, rain: 1, lamp3: 1.5, lamp0: 2, feet: 1.2, aura: 2 }; // 遮擋詢問 1.5、毛玻璃 3：真的跑來比

async function phone(mod, mode, { heat = 0, js = 6, eye = true, ready = true, sky = true, leave = null, jolt = null, share = 1, press = null, own60 = false, hz = 60, vsync = false, flying = '', full = true, send = false, slow = null, grow = null, twice = false, hit = 0 } = {}) {
  const V = 1000 / hz; let drew = 0, loose = 0;
  let now = 1000, queue = [], gpu = 0, busy = false, glassOn = () => 'light', seen = null; let frozen = false, turn = 0; const rows = [], events = [], sizes = [], camera = [], burst = [], count = { prog: 3, tex: 50, bytes: 0, load: false }, forced = { time: 'x', weather: 'x', glass: 'x' };
  const element = tag => ({ tag, style: {}, children: [], text: '', on: {}, append(...c) { for (const x of c) { x.remove?.(); this.children.push(x); x.parent = this; } }, remove() { if (this.parent) this.parent.children = this.parent.children.filter(x => x !== this); this.parent = null; }, addEventListener(t, f) { this.on[t] = f; }, set textContent(v) { this.text = v; this.children = []; }, get textContent() { return this.text + this.children.map(c => c.textContent).join(' '); } });
  const body = element('body'), sheet = [{ name: '頁面自己的' }], doc = { createElement: element, body, documentElement: { classList: { contains: k => full && k === 'odin-fs' } }, hidden: false, fullscreenElement: null, adoptedStyleSheets: sheet }, find = text => { const walk = e => (e.tag === 'button' && e.textContent.includes(text) ? e : e.children.map(walk).find(Boolean)); return walk(body); };
  const prog = new Map(), programs = list => list.map(([kind, cost, u, call, flat = 0]) => { const key = u.join(); if (!prog.has(key)) prog.set(key, { u }); return { kind, cost, p: prog.get(key), call, flat }; }), scene = programs(DRAWS), glassDraws = programs(GLASS); let bound = null, blend = true, area = 1; const tired = () => (slow && now - 1000 > slow.at ? slow.times : 1), hot = () => (1 + heat * (now - 1000) / 60000) * area * share * tired();
  const pay = call => { const e = [...scene, ...glassDraws].find(x => x.p === bound && x.call === call); gpu += (e ? e.cost - (blend ? 0 : e.flat) : bound.free ? 0 : 0.1) * hot(); }; // 認不得的＝實測自己那支「原樣搬一次」
  const gl = { ACTIVE_UNIFORMS: 1, VERTEX_SHADER: 2, FRAGMENT_SHADER: 3, TRIANGLES: 4, BLEND: 5, canvas: { width: 1170, height: 2532 }, getProgramParameter: p => p.u.length, getActiveUniform: (p, i) => ({ name: p.u[i] }), createProgram: () => ({ u: ['uTex'] }), createShader: () => ({}), shaderSource() {}, compileShader() {}, attachShader() {}, bindAttribLocation() {}, getAttribLocation: () => 0, linkProgram() {}, uniform1i() {}, getUniformLocation: () => ({}), deleteProgram() {},
    isEnabled: () => blend, enable() { blend = true; }, disable() { blend = false; }, useProgram(p) { bound = p; }, flush() { loose = 0; }, readPixels() { now += gpu * (loose > 1 ? 1.5 : 1); gpu = loose = 0; if (seen) { burst.push(seen.n); seen = null; } } };
  for (const k of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) gl[k] = () => pay(k); const own = { ...gl };
  const balance = createBalance({ phone: true }), settings = { occluderFade: 'dither' }, extra = Object.fromEntries(['glow', 'shadow', 'glassAir', 'rain', 'ask'].map(k => [k, { u: [k], free: true }]));
  const render = () => { // 一格：平衡器與設定管的那幾項各算一筆（錢在下面加）
    loose++; C.update(renderer.tick); saw.push(C.modelView[0]); now += js * tired(); const many = grow && now - 1000 > grow.at ? grow.times : 1, A = k => balance.amount(k), glass = glassOn() !== 'off'; for (const d of [...scene.filter(x => sky || x.kind !== 'sky'), ...(glass ? glassDraws : [])]) { gl.useProgram(d.p); const n = (d.kind === 'model' ? 90000 : 600) * many; if (d.call === 'drawElements') gl[d.call](4, n, 5123, 0); else gl[d.call](4, 0, n, 1); }
    const asks = settings.occluderFade !== 'off' && !frozen; if (asks && turn++ % 7 < 5) for (let i = 0; i < 105; i++) { gl.useProgram(extra.ask); gl.drawArrays(4, 0, 6); } // 問的那一格把房子樹木多畫一遍；有時問、有時不問（真機：同一個畫面 249 筆或 144 筆）
    for (const [k, on] of [['glow', A('glow')], ['shadow', A('shadow')], ['rain', A('rain')], ['glassAir', glass && A('glassAir')]]) if (on) { gl.useProgram(extra[k]); gl.drawArrays(4, 0, 6); }
    gpu += ((glass ? 2 + A('glassAir') : 0) + 6 * A('glow') + 5 * A('shadow') + (asks ? 1.5 : 0) + (actor.flash ? hit : 0) + A('rain') + 2 * A('lamps') + 1) * hot(); if (!busy) (seen ??= { n: 0 }).n++;
  }, renderer = { renderCallbacks: [render], tick: 1, frameLimit: 60 }, saw = [], move = function () { if (this !== C) throw new Error('沒有用鏡頭自己叫'); C.modelView[0] += 1; C.projection[5] = 2 + C.modelView[0]; }, C = { modelView: new Float32Array(16), projection: new Float32Array(16), normalMat: new Float32Array(9), focus: [0, 0, 0], update: move }; // 鏡頭自己每格都在動（空拍、導覽、自動轉）
  const stage = { active: () => eye && !leave?.eye?.(now), ready: () => ready, diagnostics: () => ({ immersive: { on: flying === '沉浸' }, drone: { on: flying === '空拍' } }), immersive: on => flown.push(on), size(w, h, d) { gl.canvas.width = Math.round(w * d); area = (d / 3) ** 2; sizes.push(d); }, cameraReset: () => camera.push('reset'), cameraLook: (x, y) => camera.push(y) };
  const flown = [], posted = [], mail = []; class MessageChannel { constructor() { this.port2 = {}; this.port1 = { postMessage: () => { mail.push(this.port2); } }; } } class CSSStyleSheet { replaceSync(t) { this.text = t; } }
  const view = { document: doc, MessageChannel, CSSStyleSheet, performance: { now: () => now }, requestAnimationFrame: f => queue.push(f), postHuntDiag: async d => { posted.push(d); if (send === 'throw') throw new Error('斷線'); return send; }, navigator: { userAgent: 'iPhone' }, screen: { width: 390, height: 844 }, devicePixelRatio: 3 }, diary = globalThis[Symbol.for('odin.hunt.diary')]; diary.current = { note: (kind, more) => rows.push([kind, more]) };
  const actor = { flash: 1 }; const p = mod.installFxProbe({ stage, balance, parts: () => ({ gl, renderer, settings, camera: C, ask: { hold(on) { frozen = on; } }, gfx: { forceTime(v) { forced.time = v; }, forceWeather(v) { forced.weather = v; }, actor }, glass: { force(v) { forced.glass = v ?? null; } } }), strength: fn => { const w = glassOn; glassOn = fn; return w; }, local: e => events.push(e), hero: () => ({ id: 7, x: 100, y: 100 }), counts: () => ({ ...count }) }, view); stage.size(390, 844, 3);
  press?.(find); if (twice) void p.start(mode); const began = now; let end = false, longest = 0; const done = p.start(mode).then(() => { end = true; });
  while (!end && now - began < 900000) {
    stage.size(390, 844, 3); const t0 = now, jolted = jolt && now - began > jolt.at && !jolt.done, q = queue; queue = []; for (const f of q) f(t0); await new Promise(setImmediate); const probed = now - t0; longest = Math.max(longest, probed); // 眼睛每格都會給尺寸；先跑實測自己的，再跑舞台自己的那一格
    const a = now, draws = t0 - drew >= 1000 / renderer.frameLimit - 1; if (draws) { drew = t0; renderer.tick++; busy = true; render(); busy = false; } for (const b of mail.splice(0)) b.onmessage?.(); let cost = own60 || !draws ? 1 : now - a + gpu + (doc.adoptedStyleSheets.length > 1 ? 0 : 3); gpu = 0; if (jolted) { jolt.done = true; count.prog += 2; count.tex += 4; cost = 300; } // 毛玻璃 3 毫秒
    now = probed > 60 ? now : t0 + (vsync ? Math.max(1, Math.ceil(cost / V - 1e-6)) * V : Math.max(V, cost)); // 平常不對齊 60 格的節拍，好對答案；vsync：對齊
    if ((leave?.at && now - began > leave.at) || leave?.when?.(p.state(), settings)) doc.hidden = true; if (leave?.stop && now - began > leave.stop) { leave.stop = 0; find('停止')?.on.click(); }
  }
  await done; diary.current = null; return { p, actor, rows, events, sizes, camera, burst, gl, own, balance, forced, settings, sheet, doc, text: () => body.textContent, glass: () => glassOn(), frozen: () => frozen, limit: () => renderer.frameLimit, saw, C, move, flown, posted, took: now - began, longest, fx: () => mod.decode((rows[0]?.[1] ?? posted[0].rows[0]).fx) };
}
const RULES = {
  async 快測(mod) { // 三個場景；平常的格距分布、主程式、最慢那格在做什麼；連畫 3／2／1 倍與空畫面
    const r = await phone(mod, 'q', { jolt: { at: 9000 }, press: find => { find('充電中').on.click(); } }), q = r.fx(); assert.ok(r.took < 62000, `一分鐘內：${r.took}`); assert.deepEqual([r.rows.length, r.rows[0][0], q.mode, q.cond, q.px, q.scenes.map(s => s.id), q.fixed.map(f => f.want)], [1, 'fxprobe', 'q', '1001', '1170x2532', ['rain', 'mobs', 'sun'], [30]]);
    const [rain, mobs] = q.scenes, whole = 38.5 + 6 + 3; assert.ok(Math.abs(rain.avg - whole) < 1, `${rain.avg}／${whole}`); assert.ok(Math.abs(rain.main - 6) < 0.3, `主程式 ${rain.main}`); assert.ok(rain.d[2] >= 95 && Math.abs(rain.d.reduce((a, x) => a + x) - 100) <= 1, rain.d.join()); assert.deepEqual([rain.worst, rain.why], [300, 'p2t4']); assert.ok(mobs.worst < 60);
    assert.ok(rain.b[0] > rain.b[1] && rain.b[1] > rain.b[2] && rain.b[2] > rain.b[3] && rain.b[1] > rain.b[4] && Math.abs(rain.js - 6) < 0.3, rain.b.join()); assert.match(r.text(), /當場編譯 2 支程式、新建 4 張貼圖/); assert.match(r.text(), /全螢幕 1170×2532、充電中、亮度一般、手機不熱/); assert.match(r.text(), /頭尾一樣快/); assert.match(r.text(), /顯示晶片先到頂/); assert.match(r.text(), /請截圖/); assert.match(r.text(), /夜雨抬頭：平均每格.*30 隻怪：平均每格.*晴天抬頭：平均每格/);
    const born = r.events.filter(e => e.e === 'in'), gone = r.events.filter(e => e.e === 'out'); assert.deepEqual([born.length, gone.map(e => e.id).sort((a, b) => a - b)], [30, born.map(e => e.id).sort((a, b) => a - b)], '30 隻假怪，量完拿掉'); assert.ok(r.events.some(e => e.e === 'act')); assert.ok(r.camera.some(y => typeof y === 'number' && y < 0.55 * 844), '抬頭');
  },
  async 固定間隔(mod) { // 每張固定 33.3 毫秒；網頁跑得到 120 格的再加 25。和不限制的比間隔平均差幾毫秒；主程式只算有畫的那幾格
    const r = await phone(mod, 'q', { share: 0.05, vsync: true }), q = r.fx(), [f] = q.fixed; assert.ok(Math.abs(f.avg - 33.3) < 0.3 && f.sway < 0.4, JSON.stringify(f)); assert.ok(Math.abs(f.main - 6) < 0.3, `主程式 ${f.main}`); assert.match(r.text(), /每張固定 33\.3 毫秒 0.*25 毫秒那段做不到/); assert.equal(r.limit(), 60, '限速還原');
    const pro = (await phone(mod, 'q', { share: 0.2, hz: 120, vsync: true })).fx(); assert.deepEqual(pro.fixed.map(x => x.want), [30, 40]); assert.ok(Math.abs(pro.fixed[1].avg - 25) < 0.3); assert.equal((await phone(mod, 'q', { share: 0.3, leave: { when: () => false, at: 14000 } })).limit(), 60, '限速中切走也還原');
    assert.equal(mod.stat([10, 30, 10, 30], []).sway, 10);
  },
  async 先到頂的是誰(mod) {
    assert.match(mod.limitOf([20, 12, 9, 8, 3]), /^顯示晶片先到頂$/); assert.match(mod.limitOf([20, 19, 18, 18, 12]), /^主程式先到頂$/); assert.match(mod.limitOf([20, 17, 16, 15, 8]), /^兩邊差不多$/); assert.match(mod.limitOf([12, 9, 7, 6, 2], [3, 95, 2, 0]), /低電量模式/); assert.doesNotMatch(mod.limitOf([30, 20, 12, 10, 2], [3, 95, 2, 0]), /低電量/, '畫一格真的要 30 毫秒：不是鎖的');
  },
  async 細測量得出誰在吃(mod) { // 越畫越熱（一分鐘慢兩成）：每一項省的還是對的
    const r = await phone(mod, 'd', { heat: 0.2, hit: 2 }), d = r.fx(), got = Object.fromEntries(d.items.map(x => [x.id, x])); assert.ok(r.took < 62000, `一分鐘內：${r.took}`); assert.deepEqual(d.items.map(x => x.id), mod.ITEMS.map(x => x.id));
    for (const [id, ms] of Object.entries(SAVE)) assert.ok(Math.abs(got[id].save / 1.08 - ms) < 0.45, `${id} 省 ${got[id].save}，應該約 ${ms}`); assert.ok(got.r1.save > got.r2.save && got.r2.save > 12 && got.empty.save > 25, JSON.stringify([got.r1, got.r2, got.empty])); assert.ok(Math.abs(d.full.js - 6) < 0.2 && d.full.drawn === 15, JSON.stringify(d.full));
    assert.deepEqual([got.glass.cut, got.model.cut, got.feet.cut, got.aura.cut, got.shadow.cut, got.r1.cut, got.empty.cut], [4, 2, 1, 2, 1, 0, 9], '少畫幾筆只反映那一項（遮擋詢問一次多 105 筆，凍住了不算進來）'); assert.ok(got.r73.save > got.r2.save && got.r73.save < got.r1.save); assert.ok(Math.abs(d.blur - 3) < 0.6 && Math.abs(d.ask / 1.17 - 1.5) < 0.5, `毛玻璃 ${d.blur}、遮擋 ${d.ask}`); assert.ok(Math.abs(d.hit / 1.17 - 2) < 0.5, `受擊亮 ${d.hit}`); assert.match(r.text(), /受擊亮（打 11 隻） 每格/); assert.match(r.text(), /玻璃整塊 1[01]\.\d（\d+%）/); assert.match(r.text(), /瀏覽器毛玻璃 每格 [23]/);
  },
  async 鏡頭釘住(mod) { // 鏡頭自己一直在動（空拍、導覽、自動轉）：量的時候每一格都一樣，量完放它走；本來開著空拍或沉浸的還給他
    for (const flying of ['', '空拍', '沉浸']) {
      const r = await phone(mod, 'd', { flying }), runs = []; for (const v of r.saw) if (runs.at(-1)?.[0] === v) runs.at(-1)[1]++; else runs.push([v, 1]); assert.ok(Math.max(...runs.map(x => x[1])) > 700, `同一個鏡頭連續 ${Math.max(...runs.map(x => x[1]))} 格`); assert.equal(r.C.update, r.move, '量完還原'); assert.deepEqual(r.flown, flying ? [true] : [], flying); assert.equal(r.camera[0], 'reset', '先收掉自動的鏡頭');
    }
    const cut = await phone(mod, 'd', { flying: '空拍', leave: { at: 20000 } }); assert.equal(cut.C.update, cut.move); assert.deepEqual(cut.flown, [true]);
  },
  async 畫面有變不算(mod) {
    const row = (id, ms, drawn = 155, tris = 240000) => ({ id, ms, js: 1, drawn, tris, hidden: 1 }), changed = [row('full', 22), row('glass', 18), row('comp', 20), row('full', 23, 155, 150000)], fine = [row('full', 22), row('glass', 18), row('comp', 20), row('full', 22)];
    assert.deepEqual(mod.judge([changed]).map(mod.verdict), ['畫面有變，不算', '畫面有變，不算']); assert.deepEqual(mod.judge([changed, fine]).map(x => [x.bad, x.save]), [['', 4], ['', 2]], '另一輪是好的就用那一輪'); assert.equal(mod.between(row('full', 22), row('full', 22, 168)), '', '路人、小火花的筆數本來就會差幾筆'); assert.equal(mod.between(row('full', 22), row('full', 22, 190)), 'm');
    const r = await phone(mod, 'd', { grow: { at: 40000, times: 3 } }); assert.match(r.text(), /頭尾畫面不一樣，不能比快慢/);
  },
  async 手機忽然變慢(mod) { // 使用者 12/23 真機：量到一半，畫面和主程式同時慢一倍。跨過那一刻的不算，其他照樣準；結論寫「手機變慢了」
    const r = await phone(mod, 'd', { slow: { at: 14000, times: 2 } }), items = r.fx().items; assert.match(r.text(), /手機變慢了（發熱或省電）：同一個畫面連畫 開頭 4\d(\.\d)? → 結尾 8\d/); for (const x of items) if (!x.bad && x.id !== 'glass') assert.ok(x.save < 80 && x.share <= 0.95 && x.share >= 0, JSON.stringify(x)); assert.ok(items.find(x => x.id === 'glow').share > 0.1 && items.find(x => x.id === 'glow').share < 0.17, '佔幾成不受快慢影響');
    assert.equal(mod.verdict(mod.judge([[{ id: 'full', ms: 22, drawn: 9, tris: 9 }, { id: 'glow', ms: 41, drawn: 9, tris: 9 }, { id: 'full', ms: 45, drawn: 9, tris: 9 }]])[0]), '手機忽然變速，不算'); assert.match((await phone(mod, 'q', { slow: { at: 30000, times: 2 } })).text(), /手機變慢了/);
  },
  async 視窗版先提醒(mod) { const r = await phone(mod, 'd', { full: false }); assert.equal(r.rows.length + r.camera.length, 0); assert.match(r.text(), /現在是視窗版.*請先開全螢幕再按/); const again = await phone(mod, 'd', { full: false, twice: true }); assert.equal(again.fx().cond, '0000', '再按一次就量，表上寫視窗版'); assert.match(again.text(), /視窗版/); },
  async 當場送出(mod) {
    const ok = await phone(mod, 'd', { send: true }); assert.equal(ok.rows.length, 0, '送到了就不用等下次開頁'); const [d] = ok.posted; assert.deepEqual([d.actionId, d.unclean, d.rows.length, d.rows[0].kind, d.dev.os], ['immersive_hunt_diag', false, 1, 'fxprobe', 'ios']); assert.equal(normalizeHuntDiag(d).rows[0].fx, d.rows[0].fx); assert.match(ok.text(), /結果已經送出/);
    for (const send of [false, 'throw']) { const r = await phone(mod, 'd', { send }); assert.equal(r.rows.length, 1, '沒送到的留在日記'); assert.match(r.text(), /這次沒送出去：請截圖，重新整理這一頁會再送一次/); }
  },
  async 越畫越熱要扣掉(mod) { // 兩次全開之間從 30 慢到 36：第一項和 32 比、第二項和 34 比
    const row = (id, ms) => ({ id, ms, js: 1, drawn: 5, tris: 9, hidden: 1 }), out = mod.judge([[row('full', 30), row('glass', 24), row('comp', 27), row('full', 36)], [row('full', 30), row('glass', 22), row('comp', 27), row('full', 36)]]); assert.deepEqual(out.map(x => [x.id, x.save, x.share, x.wide]), [['glass', 9, 0.28, 2], ['comp', 7, 0.21, 0]]);
  },
  async 沒在畫就說沒在畫(mod) { const r = await phone(mod, 'd', { sky: false }), sky = r.fx().items.find(x => x.id === 'sky'); assert.equal(mod.verdict(sky), '這時沒在畫'); assert.equal(mod.verdict({ id: 'lamp3', cut: 0, share: 0.05, save: 1.5 }), '1.5（5%）', '夜燈筆數本來就不變'); assert.equal(mod.verdict({ id: 'rain', cut: 1, share: 0.01, save: 0.3 }), '沒差'); },
  async 連畫的次數(mod) { // 偶數（技能光隔一格才更新）、4～20 次、一次不超過一秒多；空畫兩次不算進去
    for (const share of [0.2, 0.5, 0.7, 1, 1.3, 2]) { const r = await phone(mod, 'd', { share }), many = r.burst.filter(n => n > 2); assert.ok(many.length > 50 && many.every(n => n % 2 === 0 && n >= 4 && n <= 20), [...new Set(many)].join()); assert.ok(r.longest < 800, `最長一口氣 ${r.longest}`); }
  },
  async 量完全部還原(mod) {
    for (const [mode, opts, note] of [['d', {}, /請截圖/], ['q', {}, /請截圖/], ['d', { leave: { when: s => s?.off } }, /中途切走了/], ['d', { leave: { when: (s, set) => set.occluderFade === 'off' } }, /中途切走了/], ['d', { leave: { when: s => s?.dpr === 1 } }, /中途切走了/], ['q', { leave: { at: 22000 } }, /中途切走了/], ['d', { leave: { stop: 12000 } }, /停下來了/], ['d', { leave: { eye: t => t > 50000 } }, /奧丁之眼關掉了/]]) {
      const at = JSON.stringify([mode, opts]), r = await phone(mod, mode, opts); assert.equal(r.p.state(), null, at); for (const k of ['useProgram', 'drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) assert.equal(r.gl[k], r.own[k], `${at} ${k}`);
      assert.deepEqual([r.glass(), r.forced.time, r.forced.weather, r.forced.glass, r.sizes.at(-1), r.settings.occluderFade, r.camera.at(-1), r.balance.pinned, r.frozen()], ['light', null, null, null, 3, 'dither', 'reset', false, false], at); assert.equal(r.actor.flash, 1, at); assert.equal(r.doc.adoptedStyleSheets, r.sheet, at); assert.equal(r.events.filter(e => e.e === 'in').length, r.events.filter(e => e.e === 'out').length, at); assert.match(r.text(), note, at); assert.equal(r.rows.length, opts.leave ? 0 : 1, at);
    }
    for (const [opts, note] of [[{ ready: false }, /先打開奧丁之眼/], [{ eye: false }, /先打開奧丁之眼/]]) { const r = await phone(mod, 'q', opts); assert.equal(r.rows.length + r.camera.length, 0); assert.match(r.text(), note); }
  },
  async 耐熱(mod) { const r = await phone(mod, 'h', { heat: 0.05 }), h = r.fx(); assert.deepEqual([h.mode, h.mins.map(m => m.at)], ['h', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]]); assert.ok(r.took > 600000 && r.took < 625000, `${r.took}`); assert.ok(h.mins.at(-1).ms > h.mins[0].ms * 1.3, '越來越慢看得出來'); assert.match(r.text(), /第 10 分鐘/); },
  async 毛玻璃量不出就說(mod) { const r = await phone(mod, 'd', { own60: true }); assert.deepEqual([r.fx().blur, r.fx().ask, r.fx().hit], [null, null, null]); assert.match(r.text(), /瀏覽器毛玻璃 量不出/); },
};
for (const [name, rule] of Object.entries(RULES)) void test(name, { timeout: 120000 }, async () => rule(await load()));
for (const [name, from, to, rule] of [
  ['不扣飄移', '(rows[z].ms - rows[a].ms) * (i - a) / (z - a)', '0', '越畫越熱要扣掉'],
  ['連畫沒有每次送出（偏高）', ' gl.flush(); }', ' }', '細測量得出誰在吃'],
  ['沒等它畫完', 'const b = clock(); done(); const c = clock();', 'const b = clock(); const c = clock(); done();', '細測量得出誰在吃'],
  ['空畫的也算進去', 'once(2); done(); run.want.drawn = run.want.hidden = run.want.dots = 0;', 'run.want.drawn = run.want.hidden = run.want.dots = 0; once(2);', '細測量得出誰在吃'],
  ['合成關掉就黑畫面', "if (k === 'comp') copy(); return undefined;", 'return undefined;', '合成要搬一次'],
  ['腳下那片也不畫', "(s === 'cloud' && k === 'aura' && name === 'drawArraysInstanced')", "(s === 'cloud' && k === 'aura')", '細測量得出誰在吃'],
  ['混色沒關', 'gl.disable(gl.BLEND); own[name]', 'own[name]', '細測量得出誰在吃'],
  ['比較時遮擋沒凍住', 'run.parts.ask?.hold(true); set(x);', 'set(x);', '細測量得出誰在吃'], ['連畫完沒放開（詢問那段量不到）', 'r = burst(n); run.parts.ask?.hold(false);', 'r = burst(n);', '細測量得出誰在吃'], ['停下來沒放開', 'r.parts.ask?.hold(false); r.unmuffle();', 'r.unmuffle();', '量完全部還原'],
  ['受擊亮沒關', 'x.hit === false ? 0 : run.flash', 'run.flash', '細測量得出誰在吃'],
  ['遮擋沒關', "run.parts.settings.occluderFade = x.ask === false ? 'off' : run.fade;", '', '細測量得出誰在吃'],
  ['限速沒還原', 'r.parts.renderer.frameLimit = r.limit;', '', '固定間隔'],
  ['沒畫的格也算', 'if (R.tick === tick) continue;', '', '固定間隔'],
  ['73 萬點沒算', 'x.dots && args ? Math.sqrt(x.dots / (args[0] * args[1])) : x.dpr ?? null', 'x.dpr ?? null', '細測量得出誰在吃'],
  ['攔下的沒數', 'w.hidden++;', '', '細測量得出誰在吃'],
  ['眼睛一給尺寸就蓋掉', 'run?.dpr ? Math.min(d, run.dpr) : d', 'd', '細測量得出誰在吃'],
  ['沒在畫也說省', "SKIPS.has(r.id) && r.cut === 0 ? '這時沒在畫' : ", '', '沒在畫就說沒在畫'],
  ['次數是單數', '2 * Math.round(PROBE.burstMs / (run.pace ?? 999) / 2)', 'Math.round(PROBE.burstMs / (run.pace ?? 999))', '連畫的次數'],
  ['假怪沒拿掉', 'hold(false); herd(0); run = null;', 'hold(false); run = null;', '量完全部還原'],
  ['繪圖指令沒還原', 'r.unmuffle();', '', '量完全部還原'],
  ['玻璃設定沒還原', 'strength(r.was);', '', '量完全部還原'],
  ['遮擋沒還原', 'r.parts.settings.occluderFade = r.fade;', '', '量完全部還原'],
  ['解析度沒還原', 'strength(r.was); if (args) stage.size(...args);', 'strength(r.was);', '量完全部還原'],
  ['平衡器沒放開', 'balance.pin(null);', '', '量完全部還原'],
  ['鏡頭沒還原', 'balance.hold(3000, clock()); stage.cameraReset();', 'balance.hold(3000, clock());', '量完全部還原'],
  ['切到背景照量', "else if (doc.hidden) no(new Gone('中途切走了，請再按一次'));", '', '量完全部還原'],
  ['鏡頭沒釘住', 'for (const [m, v] of still) for (let i = 0; i < v.length; i++) m[i] = v[i];', '', '鏡頭釘住'],
  ['鏡頭沒放開', 'const r = run; hold(false); herd(0);', 'const r = run; herd(0);', '鏡頭釘住'],
  ['空拍沒還他', 'if (r.flying) stage.immersive(true);', '', '鏡頭釘住'],
  ['畫面變了照算', "less(a.drawn, z.drawn) > PROBE.crowd || less(a.tris, z.tris) > PROBE.move ? 'm'", "false ? 'm'", '畫面有變不算'],
  ['忽然變慢照算', "> PROBE.jump ? 's' : ''", "> 99 ? 's' : ''", '手機忽然變慢'],
  ['頭尾沒比', 'up > PROBE.tired ?', 'up > 99 ?', '手機忽然變慢'],
  ['視窗版不提醒', '!whole() && !warned', 'false', '視窗版先提醒'],
  ['送失敗就沒了', "if (!sent) noteDiary('fxprobe', { fx });", '', '當場送出'],
  ['送到了還留一份', "if (!sent) noteDiary('fxprobe', { fx });", "noteDiary('fxprobe', { fx });", '當場送出'],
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
  const mod = await load(), scenes = Object.keys(mod.SCENES).map(id => ({ id, avg: 123.4, p90: 166.7, d: [10, 20, 30, 40], main: 45.6, worst: 1234, why: 'p12t34m56.7L', b: [123.4, 100.1, 88.8, 77.7, 11.1], js: 45.6, sway: 12.3 })), fixed = [{ want: 30, avg: 33.3, sway: 1.2, main: 12.3 }, { want: 40, avg: 25, sway: 0.4, main: 12.3 }], items = mod.ITEMS.map(x => ({ id: x.id, save: 123.4, share: 0.99, cut: 1234, wide: 12.3, bad: '' })), ends = [{ ms: 123.4, drawn: 1234, tris: 1234000 }, { ms: 234.5, drawn: 1234, tris: 1234000 }], top = { cond: '1011', px: '1170x2532', ends }, broken = items.map((x, i) => (i % 3 ? x : { ...x, save: 0, share: 0, cut: 0, wide: 0, bad: i % 2 ? 'm' : 's' })), mins = Array.from({ length: 11 }, (_, at) => ({ at, avg: 123.4, d: [99], ms: 123.4 }));
  for (const r of [{ mode: 'q', ...top, scenes, fixed }, { mode: 'd', ...top, full: { ms: 123.4, js: 45.6, drawn: 1234 }, blur: 12.3, ask: 2.1, hit: 0.4, items }, { mode: 'd', ...top, full: { ms: 1, js: 1, drawn: 1 }, blur: null, ask: null, hit: null, items: broken }, { mode: 'h', ...top, mins }]) {
    const fx = mod.encode(r), sent = normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: [{ kind: 'fxprobe', t: 5, fx }] }); assert.ok(fx.length <= 700, `${r.mode} ${fx.length}`); assert.equal(sent.rows[0].fx, fx); assert.deepEqual(mod.decode(fx), r); assert.ok(mod.explain(mod.decode(fx)).length > 3 && !/undefined|NaN|舊量法/.test(mod.explain(mod.decode(fx)).join()));
    const was = fx.replace(/^([qdh])2/, '$1'); assert.notEqual(was, fx); assert.deepEqual(mod.decode(was), { ...r, old: true }, '12/24 之前量的'); assert.match(mod.explain(mod.decode(was))[0], /舊量法：連畫偏高/);
  }
});
void test('平常完全不載：只有網址帶 ?fxprobe=1 才 import，打包檔裡沒有它', () => {
  const app = read('app.js'), at = app.indexOf("import('./odin-fxprobe.mjs')"), re = /[?&]fxprobe=1(&|$)/; assert.ok(at > 0 && app.split('odin-fxprobe.mjs').length === 2); assert.ok(app.slice(at - 120, at).includes(String(re)), '前面就是網址那個條件'); for (const [q, on] of [['', false], ['?fxprobe=1', true], ['?a=2&fxprobe=1&b', true], ['?fxprobe=0', false], ['?fxprobe=12', false], ['?xfxprobe=1', false]]) assert.equal(re.test(q), on, q);
  assert.ok(!read('odin-rbl-bundle/odin-rbl-stage.js').includes('快測')); assert.ok(!read('odin-rbl-stage.mjs').includes("from './odin-fxprobe.mjs'"));
});
void test('認得出要關的那幾支繪圖程式：每個參數名真的在原始碼裡', () => {
  const where = { uTrailOn: 'odin-glass.mjs', uBead: 'odin-glass-water-gl.mjs', uGrow: 'odin-glass-water-gl.mjs', uG211VtxW: 'odin-gfx-glsl.mjs', uMatrixTexture: 'vendor/rbl/Renderer/Map/AnimatedModels.vs.raw.js', uG211Pud: 'odin-gfx-glsl.mjs', uPhotoA: 'odin-sky.mjs', uOrbit: 'odin-strike-aura.mjs', uDisableDepthCorrection: 'vendor/rbl/Renderer/SpriteBatch.vs.raw.js' };
  const marks = [...SOURCE.matchAll(/\['(?:comp|drops|model|ground|sky|aura|sprite)', '(\w+)'\]/g)].map(m => m[1]); assert.deepEqual(new Set(marks), new Set(Object.keys(where))); for (const [name, file] of Object.entries(where)) assert.ok(read(file).includes(name), `${file} 沒有 ${name}`);
});
void test('場景寫的遊戲時間就是真的時間（遊戲一天＝2 小時）；夜雨真的是夜裡', async () => {
  const { gameHour } = await import('../ops/ro-stack/dashboard/odin-gfx-sky.mjs'), { SCENES } = await load();
  for (const s of Object.values(SCENES)) assert.equal(Math.round(gameHour(Date.UTC(2027, 0, 5) + (s.hour - 8) * 3600000)), Number(/^遊戲 (\d+) 點/.exec(s.name)[1]), s.name);
  assert.match(SCENES.rain.name, /^遊戲 22 點夜雨/);
});
