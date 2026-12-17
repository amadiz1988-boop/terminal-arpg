// G8L-211 畫面增強 第三段「鏡頭玻璃層」G1＋G2（g211-gfx-glass PLAN.md §0 進場表、§3、§5、§7、§8；使用者 12/09 五點、12/10 決定）：純規則＋安裝在假 GL 上的接法。
// 期望值的出處：
// - 玻璃濕度：使用者 12/09 更正「雨停後玻璃保持濕（陰天也不乾），直到天氣轉晴才開始變乾」；轉晴後 3 分鐘乾（使用者 12/09 ③原「3 分鐘」）；
//   天氣段由第二段 odin-gfx-sky weatherOfSegment 決定（同一張圖、同一時刻大家相同）。
// - 成本 0：PLAN §0「玻璃上沒有東西時，成本一律是 0」＝ isActive false、不留任何目標貼圖。
// - 擦／轉：使用者 12/09 ①「手指起點落在有霧／水的地方＝只擦不轉鏡頭」；G1 擦痕還沒上線＝一律不搶（拖曳照原廠轉鏡頭，Mobile.js:349）。
// - 降級：中控 12/10 裁定「只看玻璃自身成本（GPU 計時），不因遊戲本身慢就關玻璃」；上限＝中控規格「三段合計每幀 ≤3 ms」的一半；一次降一級、不回升（odin-dof nextLevel）。
// - 傷害數字不被玻璃折射：PLAN §5「UI 文字不受影響」；Legacy 的 Damage.render 在後製之前（MapRenderer.js:406 < :427）。
// - 零卡頓：12/09 使用者「loading 完之後就不要再產生任何卡頓」＝程式在安裝（logo 期間的 boot）時建立並各畫一次，換圖重新登記不再編譯。
// - G2（使用者 12/09 ②④：正午也要一點光暈＋淡髒污＋反光、鬼影圓；12/10：預設標準、雨中水滴跟風向 windDir 斜流、雷雨更斜）；
//   PLAN §3 天氣 × 時段表（晨昏光暈最強、夜裡沒有光暈、霧天霧最厚、清晨晨霧、冷／濕地圖夜霧、室內全無）；中控規格「光暈強度依太陽高度角、
//   太陽在鏡頭前方」（RO 預設鏡頭朝北、台灣太陽在南：背對時留 GLASS.behind，面向時全亮）。成本 0 的情況改成：室內、強度關、晴朗夜晚的溫帶／沙漠。
import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_STRENGTH, GLASS, LEVEL, STRENGTH, cameraAxes, claims, glassParams, glassWet, installGlass } from '../ops/ro-stack/dashboard/odin-glass.mjs';
import { GAME_DAY, GAME_EPOCH, WEATHER, WEATHER_WEIGHTS, boundary, environment, weatherOfSegment } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { COMP_FS, DIRT_FS, DROPS_FS } from '../ops/ro-stack/dashboard/odin-glass-glsl.mjs';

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

const T = h => { const [a, b] = h.split(':').map(Number); return GAME_EPOCH + (4100 + (a + b / 60) / 24) * GAME_DAY; }, NIGHT = T('23:00'); // 遊戲時刻（12/17：一天＝現實 2 小時）：日出約 06:00、正午仰角 ~65°、日落約 18:05
const env = (map, kind, ms = NIGHT) => environment(map, ms, kind);
void test('glass params: 室內、強度關＝不跑；室外一律跑（使用者 12/17：平常也要淡淡看得到玻璃）', () => {
  const n = glassParams(env('prontera', 'clear'), 0), c = glassParams(env('prontera', 'cloudy', T('12:00')), 0);
  assert.equal(n.on, true, 'dry clear night'); assert.ok(Math.abs(n.pane - GLASS.pane.night) < 1e-9 && Math.abs(c.pane - GLASS.pane.day) < 1e-9, `pane ${n.pane} ${c.pane}`);
  assert.equal(glassParams(env('prontera', 'cloudy'), 1).pane, 0, 'wet: the water shows the glass'); assert.equal(glassParams(env('prt_in', 'clear'), 0).pane, 0, 'indoor');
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
  assert.equal(glassParams(env('prontera', 'clear', T('12:00')), 0).on, true, 'noon (user ②): a faint flare, dirt and sheen');
  assert.equal(glassParams(env('prt_in', 'clear', T('12:00')), 0).on, false, 'indoor noon');
  assert.equal(glassParams(env('prontera', 'clear', T('12:00')), 0, { strength: STRENGTH.off }).on, false, 'off at noon');
  assert.equal(glassParams(env('lutie', 'clear'), 0).on, true, 'snow map clear night: only the mist');
  assert.equal(glassParams(env('prontera', 'clear'), 0.05).on, true, 'the last of the water while it dries (night)');
});

void test('claims (使用者 ①): 擦痕上線（G3）；起點在水上才搶、擦乾淨的地方照轉鏡頭；功能關＝一律不搶', () => {
  const wet = { rain: 1, wet: 1, k: 1, on: true }, dry = { rain: 0, wet: 0, k: 0, on: false };
  assert.equal(GLASS.wipe, true, 'G3: the wipe is on');
  assert.equal(claims(wet), true);
  assert.equal(claims(wet, { wipe: false }), false);
  assert.equal(claims(wet, { wipe: true }), true);
  assert.equal(claims(wet, { wipe: true, wiped: () => true }), false);
  assert.equal(claims(dry, { wipe: true }), false);
  assert.equal(claims({ rain: 0, wet: 0.1, k: 1, on: true }, { wipe: true }), false, 'a few drops left: not a wipe');
  assert.equal(claims(null, { wipe: true }), false);
});

void test('shader 字串：Heartfelt／RainEffect 署名在檔頭、雨停後靜止水點由 uniform 控制；水滴場不看主角位置（使用者 12/10：水滴完全隨機、中央不減量）', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../ops/ro-stack/dashboard/odin-glass-glsl.mjs', import.meta.url), 'utf8');
  assert.match(src, /Heartfelt.*Martijn Steinrucken aka BigWIngs.*ltffzl/);
  assert.match(src, /RainEffect.*Lucas Bebber.*Codrops/);
  for (const u of ['uRain', 'uWet']) assert.ok(DROPS_FS.includes(u), u);
  for (const u of ['uHero', 'uCenter']) assert.ok(!DROPS_FS.includes(u), `drops do not avoid the hero: ${u}`);
  for (const u of ['uK', 'uCenterRefract', 'uRefract', 'uFog', 'uFlare', 'uGhost', 'uDirtK', 'uSheen', 'uBokeh', 'uDirt', 'uDropsOn']) assert.ok(COMP_FS.includes(u), u);
  assert.ok(DROPS_FS.includes('uSlant'), 'slant');
  assert.match(DIRT_FS, /fbm/, 'the dirt texture is baked from noise once (no per-pixel noise in the composite)');
  assert.doesNotMatch(COMP_FS, /fbm|vn\(/, 'no per-pixel noise at full resolution');
});

// ---- 安裝在假 GL 上 ----
function fakeGl(extra = {}) {
  const log = { draws: 0, textures: new Set(), deleted: 0, programs: 0 };
  let id = 0;
  const gl = new Proxy({ drawingBufferWidth: 390, drawingBufferHeight: 844, canvas: { width: 390, height: 844 } }, {
    get(target, key) {
      if (key in target) return target[key];
      if (key in extra) return extra[key];
      if (key === 'getExtension') return () => null; // 預設：沒有 GPU 計時擴充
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
function setup(o = {}, extra = {}) {
  const { gl, log } = fakeGl(extra), L = legacy();
  let t = 1000, made = 0;
  const g = installGlass({ gl, PostProcess: L.PostProcess, Damage: L.Damage, createProgram: () => { made++; return program(); }, map: () => 'prontera', now: () => t, clock: () => NIGHT, ...o });
  const frame = (dt = 16) => { t += dt; L.PostProcess.prepare(); L.Damage.render(); L.PostProcess.render(gl); };
  return { g, gl, log, L, frame, advance: dt => { t += dt; }, made: () => made };
}

void test('install: 四支程式在安裝時建立並各畫一次（logo 期間），暖機的暫存貼圖都放掉、只留髒污貼圖；換圖重新登記不再編譯', () => {
  const s = setup();
  assert.equal(s.made(), 4);
  assert.ok(s.log.draws >= 7, `warm draws ${s.log.draws}`); // 髒污＋模糊 4 趟＋水滴場＋合成
  assert.equal(s.log.textures.size, 1, 'only the dirt texture is kept after the warm');
  s.g.force({ weather: 'rain' });
  s.frame(); s.frame();
  s.L.PostProcess.clean(); s.frame(); s.frame();
  assert.equal(s.made(), 4, 'not compiled again');
});

void test('install: 室內＝模組不啟用、沒有目標貼圖、傷害數字照原廠順序（在後製之前）', () => {
  const s = setup({ map: () => 'prt_in' });
  s.g.force({ weather: 'clear', wet: 0 });
  for (let i = 0; i < 4; i++) s.frame();
  assert.equal(s.g.diagnostics().active, false);
  assert.equal(s.g.diagnostics().targets, null);
  assert.equal(s.log.textures.size, 1, "only the dirt texture");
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

// 假的 GPU 計時擴充（EXT_disjoint_timer_query_webgl2）：玻璃那一趟花 gpuMs() 毫秒；disjoint()＝GPU 中斷；busy()＝別人正在量（例如整幀計時）；ready()＝結果好了沒
function timer({ gpuMs = () => 0.5, disjoint = () => false, busy = () => false, ready = () => true } = {}) {
  const ext = { TIME_ELAPSED_EXT: 'TE', CURRENT_QUERY_EXT: 'CQ', GPU_DISJOINT_EXT: 'GD' }, log = { begun: 0, open: 0 };
  return { log, extra: {
    getExtension: n => (n === 'EXT_disjoint_timer_query_webgl2' ? ext : null),
    getQuery: (target, pname) => (target === 'TE' && pname === 'CQ' && busy() ? {} : null),
    createQuery: () => ({ ms: null }),
    beginQuery: (target, q) => { assert.equal(target, 'TE'); log.begun++; log.open++; q.ms = gpuMs(); },
    endQuery: () => { log.open--; },
    getQueryParameter: (q, p) => (p === 'QUERY_RESULT_AVAILABLE' ? ready() : p === 'QUERY_RESULT' ? q.ms * 1e6 : null),
    getParameter: p => (p === 'GD' ? disjoint() : null),
    deleteQuery() {},
  } };
}
const rainRig = (gpu, o = {}) => { const T = timer(gpu), s = setup(o, T.extra); s.g.force({ weather: 'rain' }); s.frame(); s.frame(); return { ...s, T }; }; // 第一幀登記、換圖的 3 秒從這時起算

void test('install: 降級只看玻璃自己的 GPU 時間（中控 12/10）：中位數超過 GLASS.gpuMs 降一級、不回升；遊戲本身慢（幀間隔長）不算', () => {
  const s = rainRig({ gpuMs: () => 2 }); s.advance(GLASS.settleMs);
  for (let i = 0; i < GLASS.gpuSamples; i++) s.frame(16);
  assert.equal(s.g.level(), LEVEL.LITE);
  assert.equal(s.g.diagnostics().gpu, 2);
  for (let i = 0; i < GLASS.gpuSamples - 1; i++) s.frame(16);
  assert.equal(s.g.level(), LEVEL.LITE, 'a fresh gpuSamples window after each step (not the next frame)');
  s.frame(16);
  assert.equal(s.g.level(), LEVEL.NONE);
  assert.equal(s.g.diagnostics().active, false);
  assert.equal(s.T.log.open, 0, 'every query is ended');
  const slow = rainRig({ gpuMs: () => 0.5 }); slow.advance(GLASS.settleMs);
  for (let i = 0; i < 600; i++) slow.frame(40); // 遊戲 25 fps，玻璃自己便宜：照開
  assert.equal(slow.g.level(), LEVEL.FULL, 'a slow game does not turn the glass off');
  assert.ok(slow.T.log.begun >= 500, `measured every frame it drew (${slow.T.log.begun})`);
  const edge = rainRig({ gpuMs: () => GLASS.gpuMs }); edge.advance(GLASS.settleMs);
  for (let i = 0; i < 3 * GLASS.gpuSamples; i++) edge.frame(16);
  assert.equal(edge.g.level(), LEVEL.FULL, 'right at the limit: stays');
  let k = 0; const spikes = rainRig({ gpuMs: () => (k++ % 5 === 0 ? 6 : 0.5) }); spikes.advance(GLASS.settleMs); // 偶爾一趟很慢（20%，平均 1.6 ms）：看中位數
  for (let i = 0; i < 3 * GLASS.gpuSamples; i++) spikes.frame(16);
  assert.equal(spikes.g.level(), LEVEL.FULL, 'occasional spikes');
  const few = rainRig({ gpuMs: () => 2 }); few.advance(GLASS.settleMs);
  for (let i = 0; i < GLASS.gpuSamples - 2; i++) few.frame(16);
  assert.equal(few.g.level(), LEVEL.FULL, 'not before gpuSamples measurements');
});

void test('install: GPU 時間量不到就不降級：沒有擴充、GPU 中斷（disjoint）、別人正在量；換圖後 3 秒內的不算', () => {
  const none = setup({}, {}); none.g.force({ weather: 'rain' });
  for (let i = 0; i < 600; i++) none.frame(40);
  assert.equal(none.g.level(), LEVEL.FULL, 'no extension: never steps down');
  assert.equal(none.g.diagnostics().gpu, 'n/a');
  const dj = rainRig({ gpuMs: () => 5, disjoint: () => true }); dj.advance(GLASS.settleMs);
  for (let i = 0; i < 3 * GLASS.gpuSamples; i++) dj.frame(16);
  assert.equal(dj.g.level(), LEVEL.FULL, 'disjoint results are dropped');
  let ok = false; const wait = rainRig({ gpuMs: () => 5, ready: () => ok }); wait.advance(GLASS.settleMs);
  for (let i = 0; i < 3 * GLASS.gpuSamples; i++) wait.frame(16); // 結果一直沒好（手機 GPU 落後好幾幀）：不讀、不再開第二個
  assert.equal(wait.g.level(), LEVEL.FULL); assert.equal(wait.T.log.begun, 1, 'one query in flight at a time');
  ok = true; wait.frame(16); assert.equal(wait.T.log.begun, 2, 'read once ready, then measure again');
  const busy = rainRig({ gpuMs: () => 5, busy: () => true }); busy.advance(GLASS.settleMs);
  for (let i = 0; i < 3 * GLASS.gpuSamples; i++) busy.frame(16);
  assert.equal(busy.g.level(), LEVEL.FULL); assert.equal(busy.T.log.begun, 0, 'another query is running: do not nest');
  let cost = 5; const m = rainRig({ gpuMs: () => cost });
  for (let i = 0; i < 180; i++) m.frame(16); // 換圖後 2.9 秒（貼圖還在上傳）：很慢也不算
  cost = 0.5; for (let i = 0; i < 3 * GLASS.gpuSamples; i++) m.frame(16);
  assert.equal(m.g.level(), LEVEL.FULL);
  const d = rainRig({ gpuMs: () => 5 }, { map: () => 'prt_in' }); d.g.force({ weather: 'clear', wet: 0 }); d.advance(GLASS.settleMs);
  for (let i = 0; i < 3 * GLASS.gpuSamples; i++) d.frame(16); // 玻璃沒開＝沒畫＝沒有量測
  assert.equal(d.g.level(), LEVEL.FULL);
});

void test('install: 換圖的 3 秒從新圖第一次畫出來（重新登記）才起算：載圖比 3 秒久時，載完後玻璃剛開的慢趟也不算（odin-gfx 從 Ground.init 起算同理）', () => {
  let m = 'g8l_hub', cost = 0.5; const s = rainRig({ gpuMs: () => cost }, { map: () => m });
  for (let i = 0; i < 400; i++) s.frame(16);
  m = 'prontera'; s.frame(16); // 換圖開始：地圖名先變
  s.advance(5000); s.L.PostProcess.clean(); // 載圖 5 秒（Legacy 換圖時清空後製模組），之後新圖才開始畫
  cost = 5; for (let i = 0; i < 170; i++) s.frame(16); // 新圖剛畫出來的 2.7 秒（貼圖還在上傳）
  cost = 0.5; for (let i = 0; i < 400; i++) s.frame(16);
  assert.equal(s.g.level(), LEVEL.FULL);
});

void test('install: 換圖那一幀就用新圖的環境（不等下一次每秒更新）：進室內立刻不跑', () => {
  let m = 'prontera'; const s = setup({ map: () => m }); s.g.force({ weather: 'rain' });
  s.frame(); s.frame(); assert.equal(s.g.diagnostics().active, true);
  m = 'prt_in'; s.frame(16);
  assert.equal(s.g.diagnostics().active, false, 'indoor on the very next frame');
});

void test('install: 強度關／淡／標準 → 合成的 uK（0 不跑、0.5、1）', () => {
  for (const [k, on] of [[STRENGTH.off, false], [STRENGTH.light, true], [STRENGTH.std, true]]) {
    const s = setup({ strength: () => k }); s.g.force({ weather: 'rain' }); s.frame(); s.frame();
    assert.equal(s.g.diagnostics().active, on); if (on) assert.equal(s.g.params().k, k);
  }
});

void test('install: 走進室內＝放掉目標貼圖；強制 wet（截圖用）蓋過天氣；環境每秒才算一次', () => {
  let clockCalls = 0;
  let map = 'prontera'; const s = setup({ map: () => map, clock: () => { clockCalls++; return NIGHT; } });
  s.g.force({ weather: 'rain' }); s.frame(); s.frame();
  assert.notEqual(s.g.diagnostics().targets, null);
  map = 'prt_in'; s.g.force({ weather: 'clear', wet: 0 }); s.frame(1100); s.frame();
  assert.equal(s.g.diagnostics().targets, null);
  assert.equal(s.log.textures.size, 1, "only the dirt texture");
  map = 'prontera'; s.g.force({ weather: 'cloudy', wet: 1 }); s.frame(1100); s.frame();
  assert.equal(s.g.diagnostics().active, true, 'forced wet glass under clouds');
  s.g.force(); clockCalls = 0; s.frame(1100);
  for (let i = 0; i < 100; i++) s.frame(16);
  assert.ok(clockCalls <= 3, `environment once a second (${clockCalls})`);
});

// ---- G2：起霧、光暈＋鬼影圓、正午淡光暈／髒污／反光、夜晚散景；12/10：預設標準、斜流 ----
// 鏡頭矩陣（column-major，世界→視角）：只用到 m[0] m[8]（畫面往右在地圖上的 x、z）與 m[1] m[9]（畫面往上）。yaw＝畫面往上指向的方位角（北 0、東 90）
const camYaw = deg => { const a = deg * Math.PI / 180, up = [Math.sin(a), Math.cos(a)], right = [Math.cos(a), -Math.sin(a)];
  const m = Array.from({ length: 16 }, () => 0); m[0] = right[0]; m[8] = right[1]; m[1] = up[0] * 0.6; m[9] = up[1] * 0.6; m[5] = -0.8; m[15] = 1; return m; };
const P = (kind, h, map = 'prontera', o = {}) => glassParams(environment(map, T(h), kind), kind === 'rain' || kind === 'storm' ? 1 : 0, o);

void test('G2 預設強度＝標準（使用者 12/10）：常數是 std，安裝時沒給強度就是 uK 1', () => {
  assert.equal(DEFAULT_STRENGTH, 'std');
  assert.equal(P('clear', '07:00').k, STRENGTH.std);
  const s = setup(); s.g.force({ weather: 'rain' }); s.frame(); s.frame();
  assert.equal(s.g.params().k, 1);
});

void test('G2 鏡頭軸：右＝m[0] m[8]、上＝m[1] m[9]（單位化）；沒有鏡頭＝朝北', () => {
  assert.deepEqual(cameraAxes(null), { right: [1, 0], up: [0, 1] });
  const e = cameraAxes(camYaw(90));
  assert.ok(Math.abs(e.up[0] - 1) < 1e-9 && Math.abs(e.up[1]) < 1e-9, 'facing east');
  assert.ok(Math.abs(e.right[1] + 1) < 1e-9, 'right is south');
  assert.deepEqual(cameraAxes([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), { right: [1, 0], up: [0, 1] }, 'degenerate: north');
  assert.deepEqual(cameraAxes([]), { right: [1, 0], up: [0, 1] }, 'empty: north');
});

void test('G2 光暈（PLAN §3、中控「依太陽高度角、鏡頭前方」）：晨昏最強、正午淡但有（使用者 ②）、夜裡與陰雨霧沒有、室內沒有', () => {
  const dawn = P('clear', '06:25'), noon = P('clear', '12:00'), dusk = P('clear', '17:40'), night = P('clear', '23:00');
  assert.ok(dawn.flare > 0.5 && dusk.flare > 0.5, `dawn ${dawn.flare} dusk ${dusk.flare}`);
  assert.ok(noon.flare > 0.1 && noon.flare < dawn.flare * 0.7, `noon ${noon.flare}`);
  assert.equal(night.flare, 0); assert.equal(night.ghost, 0);
  for (const k of ['cloudy', 'rain', 'storm', 'fog']) assert.ok(P(k, '06:25').flare < 0.1, k);
  assert.equal(P('clear', '06:25', 'prt_in').flare, 0, 'indoor');
  assert.ok(P('clear', '06:00').flare < dawn.flare, 'before the sun is up: fading in');
  assert.equal(P('clear', '05:30').flare, 0, 'sun below −3°');
  // 鬼影圓（使用者 ④）跟著光暈；正午淡到 60%
  assert.ok(Math.abs(dawn.ghost - dawn.flare) < 0.05, 'dawn ghosts = flare');
  assert.ok(Math.abs(noon.ghost / noon.flare - 0.6) < 0.05, `noon ghosts ${noon.ghost / noon.flare}`);
});

void test('G2 光暈的方向：面向太陽全亮、背對留 GLASS.behind；早上在右、黃昏在左（鏡頭朝北）；晨昏太陽在畫面上緣內（使用者 12/10 方案 b）、正午在上緣外', () => {
  const az = environment('prontera', T('06:25')).sun.az;
  const facing = P('clear', '06:25', 'prontera', { cam: camYaw(az) }), behind = P('clear', '06:25', 'prontera', { cam: camYaw(az + 180) });
  assert.ok(facing.flare > 0.95, `facing the sun ${facing.flare}`);
  assert.ok(Math.abs(behind.flare / facing.flare - GLASS.behind) < 0.02, `behind ${behind.flare}`);
  assert.ok(Math.abs(facing.sun[0] - 0.5) < 0.02, 'facing: the sun is at the middle');
  const am = P('clear', '06:25').sun, pm = P('clear', '17:40').sun, noon = P('clear', '12:00').sun;
  assert.ok(am[0] > 0.75 && am[0] < 1, `morning, camera north: on the right (east), inside the picture (${am.join()})`);
  assert.ok(pm[0] < 0.25 && pm[0] > 0, `evening: on the left (west), inside (${pm.join()})`);
  assert.ok(am[1] < 1 && am[1] > 0.8 && pm[1] < 1, `dawn / dusk: just inside the top edge (${am[1]} ${pm[1]})`);
  assert.ok(noon[1] > 1.2, `noon: above the top edge (${noon[1]})`);
  const side = P('clear', '06:25', 'prontera', { cam: camYaw(az - 90) });
  assert.ok(Math.abs(side.sun[0] - 0.88) < 0.02, `sun 90° to the right: x 0.88 (${side.sun[0]})`);
  // 太陽在頭頂（仰角 88°）：不分前後
  const june = { ...environment('prontera', T('12:00'), 'clear'), sun: { elev: 88, az: 180 } };
  const a = glassParams(june, 0, { cam: camYaw(0) }).flare, b = glassParams(june, 0, { cam: camYaw(180) }).flare;
  assert.ok(june.sun.elev > 80 && a > 0 && Math.abs(a - b) < 0.02 * a, `overhead: ${a} ${b}`);
});

void test('G2 髒污、反光（使用者 ②）：白天才有、正午最明顯；陰雨天髒污沒有、反光剩一點；夜裡都沒有', () => {
  const dawn = P('clear', '06:25'), noon = P('clear', '12:00'), rain = P('rain', '12:00'), night = P('clear', '23:00');
  assert.ok(noon.dirt > dawn.dirt * 2 && dawn.dirt > 0, `dirt ${dawn.dirt} ${noon.dirt}`);
  assert.ok(noon.sheen > 0.9 && dawn.sheen < 0.5 && dawn.sheen > 0.2, `sheen ${dawn.sheen} ${noon.sheen}`);
  assert.equal(rain.dirt, 0); assert.ok(rain.sheen > 0.2 && rain.sheen < 0.4);
  assert.equal(night.dirt, 0); assert.equal(night.sheen, 0);
});

void test('G2 起霧（PLAN §3）：霧天最厚、陰雨薄、清晨一點晨霧、玻璃濕一點；冷／濕地圖夜霧、溫帶晴夜沒有；沙不算霧；室內沒有', () => {
  const fog = P('fog', '12:00').fog, rain = P('rain', '12:00').fog, cloudy = P('cloudy', '12:00').fog;
  assert.ok(fog > 0.65 && fog < 0.75, `fog weather: 0.7 of the full mist (使用者 12/10) ${fog}`); assert.ok(rain > 0.1 && rain < 0.5, `rain ${rain}`); assert.ok(cloudy > 0.1 && cloudy < fog, `cloudy ${cloudy}`);
  assert.equal(P('clear', '12:00').fog, 0, 'clear noon');
  assert.ok(P('clear', '06:25').fog > 0.2, 'dawn mist');
  assert.equal(P('clear', '17:40').fog, 0, 'no mist at dusk (only in the morning)');
  assert.ok(P('clear', '10:30').fog < 0.02, 'the morning mist is gone by mid-morning');
  assert.ok(glassParams(environment('prontera', T('12:00'), 'cloudy'), 1).fog >= 0.3, 'wet glass after rain');
  assert.equal(P('clear', '23:00').fog, 0, 'temperate clear night');
  assert.ok(P('clear', '23:00', 'lutie').fog > 0.3, 'snow map night');
  assert.ok(P('clear', '23:00', 'comodo').fog > 0.2, 'tropic map night');
  assert.ok(P('clear', '06:25', 'lutie').fog > P('clear', '06:25').fog, 'cold map: thicker');
  assert.ok(P('clear', '06:25', 'morocc').fog < P('clear', '06:25').fog, 'desert: thinner');
  assert.equal(P('sand', '12:00', 'morocc').fog, 0, 'sand is not fog on the glass (G3: sand)');
  assert.equal(P('fog', '12:00', 'prt_in').fog, 0, 'indoor');
});

void test('G2 霧色、光色：白天灰白、夜裡偏藍；光色＝第二段邊緣光色（清晨暖），黃昏更紅，正午近白', () => {
  const d = P('fog', '12:00').fogCol, n = P('fog', '23:00').fogCol;
  assert.ok(n[2] > n[0] && d[0] > n[0], `fog ${d} ${n}`);
  const dawn = P('clear', '06:25').sunCol, dusk = P('clear', '17:40').sunCol, noon = P('clear', '12:00').sunCol;
  const e = environment('prontera', T('06:25'));
  assert.ok(Math.abs(dawn[1] - e.tod.rim[1]) < 0.06, 'dawn: tod.rim');
  assert.ok(dusk[2] < dawn[2] && dusk[1] < dawn[1], `dusk redder ${dusk} ${dawn}`);
  const rim = environment('prontera', T('17:40')).tod.rim;
  assert.ok(dusk[1] < rim[1] * 0.9 && dusk[2] < rim[2] * 0.85, `dusk: redder than the rim light ${dusk} ${rim}`);
  assert.ok(noon[1] > 0.95 && noon[2] > 0.85, `noon ${noon}`);
});

void test('G2 散景：夜裡才有（tod.night）', () => {
  assert.equal(P('rain', '12:00').bokeh, 0);
  assert.equal(P('rain', '21:00').bokeh, 1);
});

void test('斜流（使用者 12/10 想改點 4）：雨中水滴跟風向斜、雷雨更斜；風往畫面右＝往右斜；鏡頭轉 180° 反過來；沒下雨不斜', () => {
  const e = environment('prontera', T('21:00'), 'rain'), d = e.weather.windDir, yaw = Math.atan2(d[0], d[1]) * 180 / Math.PI; // 風吹往的方位
  const right = camYaw(yaw - 90); // 畫面往右＝風向
  const r = glassParams(e, 1, { cam: right }), s = glassParams(environment('prontera', T('21:00'), 'storm'), 1, { cam: right });
  assert.ok(r.slant > 0.2, `rain ${r.slant}`); assert.ok(s.slant > r.slant * 1.5, `storm ${s.slant} rain ${r.slant}`);
  assert.ok(s.slant <= 0.7);
  assert.ok(Math.abs(glassParams(e, 1, { cam: camYaw(yaw + 90) }).slant + r.slant) < 1e-9, 'camera turned round: the other way');
  assert.ok(Math.abs(glassParams(e, 1, { cam: camYaw(yaw) }).slant) < 1e-9, 'wind straight up the screen: no slant');
  assert.equal(glassParams(environment('prontera', T('21:00'), 'cloudy'), 1, { cam: right }).slant, 0, 'after the rain: the still drops do not slant');
});

// 假 GL：記下每個 uniform 最後一次的值（uniform 位置＝名字，見 program()）
function recordingSetup(o = {}) {
  const u = {}, s = setup(o), gl = s.gl;
  const wrapped = new Proxy(gl, { get: (target, key) => (typeof key === 'string' && key.startsWith('uniform') ? (loc, ...v) => { u[loc] = v; } : target[key]) });
  return { ...s, u, frame: (dt = 16) => { s.advance(dt); s.L.PostProcess.prepare(); s.L.Damage.render(); s.L.PostProcess.render(wrapped); } };
}
void test('install G2：每幀把光暈、霧、斜流送進著色器；斜度慢慢跟上（1.5 秒時間常數），不會整片跳', () => {
  const e = environment('prontera', T('21:00'), 'storm'), d = e.weather.windDir, yaw = Math.atan2(d[0], d[1]) * 180 / Math.PI;
  let cam = camYaw(yaw - 90);
  const s = recordingSetup({ clock: () => T('21:00'), camera: () => cam }); s.g.force({ ms: T('21:00'), weather: 'storm' });
  s.frame(); s.frame(16);
  const target = s.g.params().slant;
  assert.ok(target > 0.3);
  assert.ok(s.u.uSlant[0] > 0 && s.u.uSlant[0] < target * 0.1, `first frames: just starting ${s.u.uSlant[0]}`);
  for (let i = 0; i < 600; i++) s.frame(16);
  assert.ok(Math.abs(s.u.uSlant[0] - target) < 0.01, `caught up ${s.u.uSlant[0]}`);
  assert.equal(s.u.uDropsOn[0], 1); assert.equal(s.u.uBokeh[0], 1); assert.ok(s.u.uFog[0] > 0.2);
  cam = camYaw(yaw + 90); s.frame(16);
  assert.ok(s.g.params().slant < 0, 'the camera turned: the target follows the same frame (not once a second)');
});
void test('install G2：清晨晴天乾玻璃＝只有光暈／霧（不畫水滴場、uDropsOn 0）；輕量級不做散景', () => {
  const s = recordingSetup({ clock: () => T('06:25') }); s.g.force({ ms: T('06:25'), weather: 'clear', wet: 0 });
  s.frame(); s.frame(); const before = s.log.draws; s.frame();
  assert.equal(s.g.diagnostics().active, true);
  assert.equal(s.u.uDropsOn[0], 0); assert.ok(s.u.uFlare[0] > 0.5); assert.ok(s.u.uGhost[0] > 0.5); assert.ok(s.u.uSun[0] > 0.75);
  assert.equal(s.log.draws - before, 1 + 4, 'blur ×4 (mist) + composite; no drop field');
  const n = recordingSetup({ clock: () => T('12:00') }); n.g.force({ ms: T('12:00'), weather: 'clear', wet: 0 });
  n.frame(); n.frame(); const b2 = n.log.draws; n.frame();
  assert.equal(n.log.draws - b2, 1, 'noon clear: composite only (no blur, no drops)');
  const r = recordingSetup({ clock: () => T('21:00') }); r.g.force({ ms: T('21:00'), weather: 'rain' }); r.g.forceLevel(LEVEL.LITE);
  r.frame(); r.frame();
  assert.equal(r.u.uBokeh[0], 0, 'lite: no bokeh');
});
