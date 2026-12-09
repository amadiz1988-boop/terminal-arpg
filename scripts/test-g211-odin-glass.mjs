// G8L-211 畫面增強 第三段「鏡頭玻璃層」G1（g211-gfx-glass PLAN.md §0 進場表、§5、§7、§8；使用者 12/09 五點）：純規則＋安裝在假 GL 上的接法。
// 期望值的出處：
// - 玻璃濕度：使用者 12/09 更正「雨停後玻璃保持濕（陰天也不乾），直到天氣轉晴才開始變乾」；轉晴後 3 分鐘乾（使用者 12/09 ③原「3 分鐘」）；
//   天氣段由第二段 odin-gfx-sky weatherOfSegment 決定（同一張圖、同一時刻大家相同）。
// - 成本 0：PLAN §0「玻璃上沒有東西時，成本一律是 0」＝ isActive false、不留任何目標貼圖。
// - 擦／轉：使用者 12/09 ①「手指起點落在有霧／水的地方＝只擦不轉鏡頭」；G1 擦痕還沒上線＝一律不搶（拖曳照原廠轉鏡頭，Mobile.js:349）。
// - 降級：odin-dof DOF（5 秒內 >10% 的幀 >25 ms 降一級、不回升）。
// - 傷害數字不被玻璃折射：PLAN §5「UI 文字不受影響」；Legacy 的 Damage.render 在後製之前（MapRenderer.js:406 < :427）。
// - 零卡頓：12/09 使用者「loading 完之後就不要再產生任何卡頓」＝程式在安裝（logo 期間的 boot）時建立並各畫一次，換圖重新登記不再編譯。
import assert from 'node:assert/strict';
import test from 'node:test';
import { GLASS, LEVEL, STRENGTH, claims, glassParams, glassWet, installGlass } from '../ops/ro-stack/dashboard/odin-glass.mjs';
import { WEATHER, WEATHER_WEIGHTS, boundary, environment, weatherOfSegment } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { COMP_FS, DROPS_FS } from '../ops/ro-stack/dashboard/odin-glass-glsl.mjs';

const rainy = k => WEATHER[k].rain > 0, HOLD = k => k === 'cloudy' || k === 'fog';
// 找一段天氣序列：從第 k0 段往後，map 上第一個「pattern(k) 為真」的 k（測試只用第二段真的天氣表，不造假天氣）
function find(map, pattern, from = 0, span = 4000) { for (let k = from; k < from + span; k++) if (pattern(k)) return k; throw Error(`no segment for ${map}`); }
const W = (map, k) => weatherOfSegment(map, k);

void test('glass wet: 下雨那一段從 0 起 2 分鐘長滿', () => {
  const map = 'prontera', k = find(map, j => rainy(W(map, j)));
  const s = boundary(k);
  assert.equal(glassWet(map, s), 0);
  assert.equal(glassWet(map, s + GLASS.rampMs / 2), 0.5);
  assert.equal(glassWet(map, s + GLASS.rampMs), 1);
  assert.equal(glassWet(map, s + GLASS.rampMs * 3), 1);
});

void test('glass wet: 雨停後陰天／霧保持濕（不會乾），整段都是 1', () => {
  const map = 'prontera', k = find(map, j => rainy(W(map, j - 1)) && HOLD(W(map, j)));
  for (const f of [0, 0.3, 0.99]) assert.equal(glassWet(map, boundary(k) + f * (boundary(k + 1) - boundary(k))), 1, `${W(map, k)} after rain at ${f}`);
});

void test('glass wet: 雨→陰→晴：陰天保持 1，晴天那一段開始才往 0 走，3 分鐘乾', () => {
  const map = 'prontera', k = find(map, j => rainy(W(map, j - 2)) && HOLD(W(map, j - 1)) && !rainy(W(map, j)) && !HOLD(W(map, j)));
  const s = boundary(k);
  assert.equal(glassWet(map, s - 1000), 1, 'the overcast segment before: still wet');
  assert.equal(glassWet(map, s), 1);
  assert.equal(glassWet(map, s + GLASS.dryMs / 2), 0.5);
  assert.equal(glassWet(map, s + GLASS.dryMs), 0);
});

void test('glass wet: 雨直接轉晴：轉晴那刻開始乾', () => {
  const map = 'comodo', k = find(map, j => rainy(W(map, j - 1)) && !rainy(W(map, j)) && !HOLD(W(map, j)));
  const s = boundary(k);
  assert.equal(glassWet(map, s + GLASS.dryMs / 4), 0.75);
  assert.equal(glassWet(map, s + GLASS.dryMs + 1), 0);
});

void test('glass wet: 前面沒有雨（晴→陰、沙漠、室內）＝乾', () => {
  const map = 'prontera', k = find(map, j => !rainy(W(map, j - 1)) && !HOLD(W(map, j - 1)) && HOLD(W(map, j)));
  assert.equal(glassWet(map, boundary(k) + 60e3), 0);
  for (let t = 0; t < 50; t++) assert.equal(glassWet('morocc', boundary(t * 7) + 1000), 0, 'desert never rains');
  assert.equal(glassWet('prt_in', boundary(find('prontera', j => rainy(W('prontera', j)))) + 10 * 60e3), 0, 'indoor');
});

void test('glass wet: 往回找一定會停（每種氣候都有不是陰／霧的天氣）；雨→霧也保持濕', () => {
  for (const [climate, w] of Object.entries(WEATHER_WEIGHTS)) assert.ok(Object.keys(w).some(k => !HOLD(k)), climate);
  const map = 'prontera', k = find(map, j => rainy(W(map, j - 1)) && W(map, j) === 'fog');
  assert.equal(glassWet(map, boundary(k) + 5 * 60e3), 1, 'fog after rain: wet');
  const c = find(map, j => rainy(W(map, j - 1)) && W(map, j) === 'cloudy');
  assert.equal(glassWet(map, boundary(c) + 5 * 60e3), 1, 'cloudy after rain: wet');
});

const env = (map, kind, ms = Date.parse('2026-12-09T12:00:00+08:00')) => environment(map, ms, kind);
void test('glass params: 沒東西＝不跑（晴、乾、室內、強度關）；下雨、玻璃濕才跑', () => {
  assert.equal(glassParams(env('prontera', 'clear'), 0).on, false);
  assert.equal(glassParams(env('prontera', 'cloudy'), 0).on, false);
  assert.equal(glassParams(env('prt_in', 'rain'), 1).on, false, 'indoor');
  assert.equal(glassParams(env('prontera', 'rain'), 1, { strength: STRENGTH.off }).on, false, 'off');
  assert.equal(glassParams(null, 1).on, false);
  const r = glassParams(env('prontera', 'rain'), 0);
  assert.equal(r.on, true); assert.equal(r.rain, 1); assert.equal(r.wet, 1, 'raining: the glass is wet');
  assert.equal(glassParams(env('prontera', 'storm'), 0).rain, 1, 'storm 1.6 clamped');
  const after = glassParams(env('prontera', 'cloudy'), 1);
  assert.equal(after.on, true); assert.equal(after.rain, 0); assert.equal(after.wet, 1);
  assert.equal(glassParams(env('prontera', 'clear'), 0, { vendor: true }).rain, 1, "server's EF_RAIN (map flag) counts as rain");
  assert.equal(glassParams(env('prontera', 'rain'), 1, { strength: STRENGTH.light }).k, 0.5);
  assert.equal(glassParams(env('prontera', 'rain'), 1, { strength: STRENGTH.std }).k, 1);
});

void test('claims (使用者 ①): 擦痕沒上線＝一律不搶；上線後起點在水上才搶、擦乾淨的地方照轉鏡頭', () => {
  const wet = { rain: 1, wet: 1, k: 1, on: true }, dry = { rain: 0, wet: 0, k: 0, on: false };
  assert.equal(GLASS.wipe, false, 'G1: no wipe yet');
  assert.equal(claims(wet), false);
  assert.equal(claims(wet, { wipe: true }), true);
  assert.equal(claims(wet, { wipe: true, wiped: () => true }), false);
  assert.equal(claims(dry, { wipe: true }), false);
  assert.equal(claims({ rain: 0, wet: 0.1, k: 1, on: true }, { wipe: true }), false, 'a few drops left: not a wipe');
  assert.equal(claims(null, { wipe: true }), false);
});

void test('shader 字串：Heartfelt／RainEffect 署名在檔頭、水滴場中央減量與雨停後靜止水點都由 uniform 控制', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../ops/ro-stack/dashboard/odin-glass-glsl.mjs', import.meta.url), 'utf8');
  assert.match(src, /Heartfelt.*Martijn Steinrucken aka BigWIngs.*ltffzl/);
  assert.match(src, /RainEffect.*Lucas Bebber.*Codrops/);
  for (const u of ['uRain', 'uWet', 'uHero', 'uCenter']) assert.ok(DROPS_FS.includes(u), u);
  for (const u of ['uK', 'uCenterRefract', 'uRefract']) assert.ok(COMP_FS.includes(u), u);
});

// ---- 安裝在假 GL 上 ----
function fakeGl() {
  const log = { draws: 0, textures: new Set(), deleted: 0, programs: 0 };
  let id = 0;
  const gl = new Proxy({ drawingBufferWidth: 390, drawingBufferHeight: 844, canvas: { width: 390, height: 844 } }, {
    get(target, key) {
      if (key in target) return target[key];
      if (typeof key === 'string' && /^[A-Z0-9_]+$/.test(key)) return key; // 常數
      if (key === 'drawArrays') return () => { log.draws++; };
      if (key === 'createTexture') return () => { const t = { t: ++id }; log.textures.add(t); return t; };
      if (key === 'deleteTexture') return t => { log.textures.delete(t); log.deleted++; };
      if (key === 'isEnabled') return () => false;
      if (key === 'getParameter') return () => null;
      return () => ({ id: ++id });
    },
  });
  return { gl, log };
}
function legacy() {
  const calls = [];
  const PostProcess = { list: [], register(m) { this.list.push(m); m.init(); }, clean() { this.list = []; }, beforeRenderPass() {}, afterRenderPass() {},
    render(g) { for (const m of this.active) m.render(g, 'scene', null); calls.push('post'); }, prepare() { this.active = this.list.filter(m => m.isActive()); } };
  const Damage = { render() { calls.push('damage'); } };
  return { PostProcess, Damage, calls };
}
const program = () => ({ attribute: { aPosition: 0 }, uniform: new Proxy({}, { get: (_, k) => k }) });
function setup(o = {}) {
  const { gl, log } = fakeGl(), L = legacy();
  let t = 1000, made = 0;
  const g = installGlass({ gl, PostProcess: L.PostProcess, Damage: L.Damage, createProgram: () => { made++; return program(); }, map: () => 'prontera', now: () => t, ...o });
  const frame = (dt = 16) => { t += dt; L.PostProcess.prepare(); L.Damage.render(); L.PostProcess.render(gl); };
  return { g, gl, log, L, frame, advance: dt => { t += dt; }, made: () => made };
}

void test('install: 三支程式在安裝時建立並各畫一次（logo 期間），暖機的暫存貼圖都放掉；換圖重新登記不再編譯', () => {
  const s = setup();
  assert.equal(s.made(), 3);
  assert.ok(s.log.draws >= 4, `warm draws ${s.log.draws}`); // 模糊 4 趟＋水滴場＋合成
  assert.equal(s.log.textures.size, 0, 'no texture kept after the warm');
  s.g.force({ weather: 'rain' });
  s.frame(); s.frame();
  s.L.PostProcess.clean(); s.frame(); s.frame();
  assert.equal(s.made(), 3, 'not compiled again');
});

void test('install: 晴天乾玻璃＝模組不啟用、沒有貼圖、傷害數字照原廠順序（在後製之前）', () => {
  const s = setup();
  s.g.force({ weather: 'clear', wet: 0 });
  for (let i = 0; i < 4; i++) s.frame();
  assert.equal(s.g.diagnostics().active, false);
  assert.equal(s.g.diagnostics().targets, null);
  assert.equal(s.log.textures.size, 0);
  assert.deepEqual(s.L.calls.slice(-2), ['damage', 'post']);
});

void test('install: 下雨＝模組排在最後、啟用；傷害數字延後到後製之後畫（不被折射），每幀只畫一次', () => {
  const s = setup();
  const other = { program: () => 1, isActive: () => true, init() {}, clean() {}, render() {} };
  s.L.PostProcess.register(other);
  s.g.force({ weather: 'rain' });
  s.frame(); // 這一幀登記（後製開始前沒有它）
  assert.notEqual(s.L.PostProcess.list.at(-1), other, 'the glass is after every module registered before it');
  s.L.calls.length = 0;
  s.frame();
  assert.equal(s.g.diagnostics().active, true); assert.equal(s.g.diagnostics().drawn, true);
  assert.deepEqual(s.L.calls, ['post', 'damage']);
  s.L.PostProcess.clean(); s.L.calls.length = 0; s.frame();
  assert.deepEqual(s.L.calls, ['damage', 'post'], 'after a map change, until it is registered again: Legacy order');
});

void test('install: 畫面增強關、讓位（VerticalFlip／Blind／效能模式）、室內＝不啟用', () => {
  for (const o of [{ enabled: () => false }, { standDown: () => true }, { map: () => 'prt_in' }]) {
    const s = setup(o); s.g.force({ weather: 'rain' }); s.frame(); s.frame();
    assert.equal(s.g.diagnostics().active, false, JSON.stringify(Object.keys(o)));
  }
});

void test('install: 降級照 odin-dof（5 秒內 >10% 的幀 >25 ms 降一級、不回升）；換圖後 3 秒不量', () => {
  const s = setup(); s.g.force({ weather: 'rain' });
  s.frame(); s.frame(); // 第一幀登記、第二幀起模組才被問（換圖的 3 秒從這時起算）
  s.advance(GLASS.settleMs);
  for (let i = 0; i < 200; i++) s.frame(30);
  assert.equal(s.g.level(), LEVEL.LITE);
  for (let i = 0; i < 200; i++) s.frame(30);
  assert.equal(s.g.level(), LEVEL.NONE);
  assert.equal(s.g.diagnostics().active, false);
  const f = setup(); f.g.force({ weather: 'rain' });
  for (let i = 0; i < 400; i++) f.frame(16);
  assert.equal(f.g.level(), LEVEL.FULL, 'fast frames: stays');
  const m = setup(); m.g.force({ weather: 'rain' });
  for (let i = 0; i < 95; i++) m.frame(30); // 換圖後 2.85 秒的慢幀：不量
  for (let i = 0; i < 400; i++) m.frame(16);
  assert.equal(m.g.level(), LEVEL.FULL);
  const g = setup(); g.g.force({ weather: 'rain' }); g.frame(); g.frame(); g.advance(GLASS.settleMs);
  for (let i = 0; i < 600; i++) g.frame(i % 5 === 4 ? 1500 : 16); // 切出頁面回來的長間隔（≥1 秒）不算
  assert.equal(g.g.level(), LEVEL.FULL);
  const d = setup(); d.g.force({ weather: 'clear', wet: 0 }); d.frame(); d.frame(); d.advance(GLASS.settleMs);
  for (let i = 0; i < 400; i++) d.frame(30); // 玻璃沒開時的慢幀不算玻璃的
  assert.equal(d.g.level(), LEVEL.FULL);
});

void test('install: 強度關／淡／標準 → 合成的 uK（0 不跑、0.5、1）', () => {
  for (const [k, on] of [[STRENGTH.off, false], [STRENGTH.light, true], [STRENGTH.std, true]]) {
    const s = setup({ strength: () => k }); s.g.force({ weather: 'rain' }); s.frame(); s.frame();
    assert.equal(s.g.diagnostics().active, on); if (on) assert.equal(s.g.params().k, k);
  }
});

void test('install: 雨停轉晴乾了＝放掉貼圖；強制 wet（截圖用）蓋過天氣；環境每秒才算一次', () => {
  let clockCalls = 0;
  const s = setup({ clock: () => { clockCalls++; return Date.parse('2026-12-09T12:00:00+08:00'); } });
  s.g.force({ weather: 'rain' }); s.frame(); s.frame();
  assert.notEqual(s.g.diagnostics().targets, null);
  s.g.force({ weather: 'clear', wet: 0 }); s.frame(1100); s.frame();
  assert.equal(s.g.diagnostics().targets, null);
  assert.equal(s.log.textures.size, 0);
  s.g.force({ weather: 'cloudy', wet: 1 }); s.frame(1100); s.frame();
  assert.equal(s.g.diagnostics().active, true, 'forced wet glass under clouds');
  s.g.force(); clockCalls = 0; s.frame(1100);
  for (let i = 0; i < 100; i++) s.frame(16);
  assert.ok(clockCalls <= 3, `environment once a second (${clockCalls})`);
});
