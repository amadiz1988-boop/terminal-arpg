// G8L-211 畫面增強 第三段「鏡頭玻璃層」G1＋G2（g211-gfx-glass PLAN.md §0 進場表、§3、§5、§7、§8；使用者 12/09 五點、12/10 決定）：純規則＋安裝在假 GL 上的接法。
// 期望值的出處：
// - 玻璃濕度：使用者 12/09 更正「雨停後玻璃保持濕（陰天也不乾），直到天氣轉晴才開始變乾」；轉晴後 3 分鐘乾（使用者 12/09 ③原「3 分鐘」）；
//   R7（12/23）：天氣換手要 4 分鐘，太陽露臉（GLASS.clearMs 2 分半）才算轉晴，之後照樣 3 分鐘——不然太陽還沒出來就乾了，看不到樣片第 2 格「雨停，太陽出來」；
//   天氣段由第二段 odin-gfx-sky weatherOfSegment 決定（同一張圖、同一時刻大家相同）。
// - 成本 0：PLAN §0「玻璃上沒有東西時，成本一律是 0」＝ isActive false、不留任何目標貼圖。
// - 擦／轉：使用者 12/09 ①「手指起點落在有霧／水的地方＝只擦不轉鏡頭」；G1 擦痕還沒上線＝一律不搶（拖曳照原廠轉鏡頭，Mobile.js:349）。
// - 忙的時候畫幾成：畫質平衡器（odin-balance.mjs；使用者 12/22「自動去適應…平衡這個效能跟畫質」）給 amount／fine，玻璃自己不量快慢（取代中控 12/10「只看玻璃自身成本」）。
// - 傷害數字不被玻璃折射：PLAN §5「UI 文字不受影響」；Legacy 的 Damage.render 在後製之前（MapRenderer.js:406 < :427）。
// - 零卡頓：12/09 使用者「loading 完之後就不要再產生任何卡頓」＝程式在安裝（logo 期間的 boot）時建立並各畫一次，換圖重新登記不再編譯。
// - G2（使用者 12/09 ②④：正午也要一點光暈＋淡髒污＋反光、鬼影圓；12/10：預設標準、雨中水滴跟風向 windDir 斜流、雷雨更斜）；
//   PLAN §3 天氣 × 時段表（晨昏光暈最強、夜裡沒有光暈、霧天霧最厚、室內全無；清晨晨霧、冷／濕地圖夜霧只在不是晴天的時候：使用者 12/25「大晴天，結果擋風玻璃四周感覺有霧氣」）；中控規格「光暈強度依太陽高度角、
//   太陽在鏡頭前方」。成本 0 的情況改成：室內、強度關、晴朗夜晚的溫帶／沙漠。
// - R5／R7（中控轉使用者 12/22、12/23）：太陽、月亮用真的方向經過目前鏡頭投影到畫面；在背後不畫假太陽，只剩靠它那一側的斜光（GLASS.behind）；綠紫鬼影圓整段拿掉；
//   水珠是一顆顆真的（odin-glass-water*.mjs），不再有 Heartfelt 的格子水滴場；霧天沒下雨也會凝結出細水珠。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DEFAULT_STRENGTH, GLASS, STRENGTH, cameraAxes, claims, glassParams, glassSettings, glassWet, installGlass, lightOnGlass, cameraFrame, onScreen } from '../ops/ro-stack/dashboard/odin-glass.mjs';
import { KNOBS } from '../ops/ro-stack/dashboard/odin-balance.mjs';
import { GAME_DAY, GAME_EPOCH, WEATHER, WEATHER_WEIGHTS, boundary, environment, sunVector, weatherOfSegment } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { COMP_FS, DIRT_FS } from '../ops/ro-stack/dashboard/odin-glass-glsl.mjs';
import { BEAD_VS } from '../ops/ro-stack/dashboard/odin-glass-water-gl.mjs';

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

void test('glass wet: 雨→陰→晴：陰天保持 1，晴天那一段太陽露臉才往 0 走，3 分鐘乾', () => {
  const map = 'prontera', k = find(map, j => rainy(W(map, j - 2)) && HOLD(W(map, j - 1)) && !rainy(W(map, j)) && !HOLD(W(map, j)));
  const s = boundary(k);
  assert.equal(glassWet(map, s - 1000), 1, 'the overcast segment before: still wet');
  assert.equal(glassWet(map, s), 1); assert.equal(glassWet(map, s + GLASS.clearMs), 1, 'the clouds are still parting: wet');
  assert.equal(glassWet(map, s + GLASS.clearMs + GLASS.dryMs / 2), 0.5);
  assert.equal(glassWet(map, s + GLASS.clearMs + GLASS.dryMs), 0); assert.equal(GLASS.dryMs, 3 * 60e3, '使用者 12/09：3 分鐘乾');
  const sun = environment(map, s + GLASS.clearMs).weather.sunDim, before = environment(map, s).weather.sunDim; assert.ok(sun - before > 0.5 * (1 - before), `the sun is out when it starts to dry (${before.toFixed(2)} → ${sun.toFixed(2)})`);
});

void test('glass wet: 雨直接轉晴：太陽露臉那刻開始乾', () => {
  const map = 'comodo', k = find(map, j => rainy(W(map, j - 1)) && !rainy(W(map, j)) && !HOLD(W(map, j)));
  const s = boundary(k);
  assert.equal(glassWet(map, s + GLASS.clearMs + GLASS.dryMs / 4), 0.75);
  assert.equal(glassWet(map, s + GLASS.clearMs + GLASS.dryMs + 1), 0);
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

void test('shader 字串：RainEffect 署名在檔頭；霧、髒污都是先烘好的（全解析度不逐點算雜訊）；沒有鬼影圓', () => {
  const read = f => readFileSync(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8'), src = read('odin-glass-glsl.mjs');
  assert.match(src, /RainEffect.*Lucas Bebber.*Codrops/);
  for (const u of ['uK', 'uFog', 'uFilm', 'uMist', 'uHaze', 'uTrail', 'uGlow', 'uFlare', 'uDirtK', 'uSheen', 'uDirt']) assert.ok(COMP_FS.includes(u), u);
  assert.match(DIRT_FS, /fbm/, 'the dirt texture is baked from noise once (no per-pixel noise in the composite)');
  assert.doesNotMatch(COMP_FS, /fbm|vn\(/, 'no per-pixel noise at full resolution');
  assert.doesNotMatch(src + read('odin-glass.mjs'), /ghost/i, 'R5: the green and purple discs are a camera lens, not a windscreen: gone, no dead code');
});

// ---- 安裝在假 GL 上 ----
function fakeGl(extra = {}) {
  const log = { draws: 0, instanced: 0, textures: new Set(), deleted: 0, programs: 0 };
  let id = 0;
  const gl = new Proxy({ drawingBufferWidth: 390, drawingBufferHeight: 844, canvas: { width: 390, height: 844 } }, {
    get(target, key) {
      if (key in target) return target[key];
      if (key in extra) return extra[key];
      if (key === 'getExtension') return () => null; // 預設：沒有 GPU 計時擴充
      if (typeof key === 'string' && /^[A-Z0-9_]+$/.test(key)) return key; // 常數
      if (key === 'drawArrays') return () => { log.draws++; };
      if (key === 'drawArraysInstanced') return () => { log.instanced++; };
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

void test('install: 十三支程式（原本八支＋省力玻璃五支：小圖、精簡合成三支、浮塵；12/24 FPS-L1）在安裝時建立並各畫一次（logo 期間），暖機的暫存貼圖都放掉、只留髒污貼圖；換圖重新登記不再編譯', () => {
  const s = setup();
  assert.equal(s.made(), 13);
  assert.ok(s.log.draws >= 6, `warm draws ${s.log.draws}`); // 髒污＋縮圖＋霧色＋光暈＋合成＋細水珠
  assert.equal(s.log.instanced, 2, 'the drops and their shadows are drawn in the warm too (the first rain does not compile)');
  assert.equal(s.log.textures.size, 1, 'only the dirt texture is kept after the warm');
  s.g.force({ weather: 'rain' });
  s.frame(); s.frame();
  s.L.PostProcess.clean(); s.frame(); s.frame();
  assert.equal(s.made(), 13, 'not compiled again');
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

void test('install R7：畫質平衡器（使用者 12/22 一個平衡器；取代中控 12/10「只看玻璃自己的顯示卡時間」）：細水珠一顆顆少、色散淡掉；不再問顯示卡時間', () => {
  let fine = 1, asked = 0; const counts = [];
  const s = recordingSetup({ clock: () => T('21:00'), fine: () => fine }, { getExtension: n => { asked += /timer/.test(n); return null; }, createQuery: () => { asked++; }, drawArrays: (_m, _f, k) => counts.push(k / 3) }), beads = () => { counts.length = 0; s.frame(); return Math.max(0, ...counts); };
  s.g.force({ ms: T('21:00'), weather: 'storm' }); s.frame(); s.frame(); const full = beads(); assert.ok(Math.abs(full - GLASS.beads * GLASS.water) < 80); assert.deepEqual([s.u.uK[0], s.u.uFine[0]], [1, 1]);
  fine = 0.5; const half = beads(); assert.ok(half < full && half > full * GLASS.save); assert.equal(s.u.uFine[0], 0.5); fine = 0; assert.ok(Math.abs(beads() / full - GLASS.save) < 0.01); assert.equal(asked, 0);
});

// 使用者 12/23：iPhone 抬高視角後玻璃上的水珠整片不見（平衡器第 3 級把整片玻璃收到 0）。照平衡器真的那張表，一級一級看
const LEVELS = KNOBS.glassFine.map((fine, level) => ({ level, fine, air: KNOBS.glassAir[level] }));
void test('install R7：平衡器任何一級，玻璃上的水珠、大水滴都在、都不透明；霧天、沙天、乾玻璃也照樣畫得到玻璃；整片玻璃不准再是平衡器的一項', () => {
  assert.equal(KNOBS.glass, undefined); assert.equal(LEVELS.length, 5); assert.deepEqual([LEVELS[0].air, LEVELS[4].air], [1, 0], '真的有收');
  const kinds = [['21:00', { weather: 'rain' }], ['21:00', { weather: 'storm' }], ['17:20', { weather: 'clear', wet: 1 }], ['12:00', { weather: 'cloudy', wet: 1 }]], seen = [];
  for (const [at, force] of kinds) for (const { level, fine, air } of LEVELS) { const counts = [], s = recordingSetup({ clock: () => T(at), fine: () => fine, air: () => air }, { drawArrays: (_m, _f, k) => counts.push(k / 3) }); s.g.force({ ms: T(at), ...force });
    for (let i = 0; i < 90; i++) s.frame(33); counts.length = 0; const big = s.log.instanced; s.frame(); const beads = Math.max(...counts), n = s.g.diagnostics().water.n, what = `${at} ${JSON.stringify(force)} 第 ${level} 級：細水珠 ${beads}、大水滴 ${n}`;
    assert.ok(s.g.diagnostics().active && s.g.diagnostics().drawn && s.log.instanced > big && beads > 600 && n > 70 && s.u.uK[0] === 1, what); seen.push([level, beads]); }
  for (const l of [1, 2, 3, 4]) assert.ok(seen.filter(x => x[0] === l).every(([, b], i) => b <= seen.filter(x => x[0] === l - 1)[i][1]), '越低級只會更少');
  for (const [at, force, key, least] of [['12:00', { weather: 'fog' }, 'uMist', 0.3], ['12:00', { weather: 'fog' }, 'uFog', 0.3], ['12:00', { weather: 'sand' }, 'uSand', 0.2], ['12:00', { weather: 'clear', wet: 0 }, 'uPane', 0.5]]) { const s = recordingSetup({ clock: () => T(at), map: () => (force.weather === 'sand' ? 'moc_fild01' : 'prontera'), fine: () => 0, air: () => 0 }); s.g.force({ ms: T(at), ...force }); s.frame(); s.frame(40); assert.ok(s.g.diagnostics().active && s.u[key][0] > least, `最低一級 ${force.weather}：${key} ${s.u[key][0]}`); }
});
void test('install R7：平衡器收掉薄霧那兩級真的省：雨天不畫霧那張小圖、合成不讀它，縮圖隔一格；太陽在前面時光暈、影子也不畫；乾玻璃轉鏡頭時倒影圖 0.1 秒一張；收放十次貼圖不增不減、同一批水珠', () => {
  for (const lean of [false, true]) { // 舊玻璃（退回開關）、省力玻璃（12/24 FPS-L1，預設）各驗一次
  const more = s => (lean ? 1 + (s.g.diagnostics().motes > 0 ? 1 : 0) : 0); // 省力玻璃每格多一筆 1/4 小圖；有浮塵時浮塵另一筆（舊玻璃和合成同一筆）
  // 每格平均幾筆：舊玻璃剛好 old 筆；省力玻璃（12/24 第二刀）的縮圖與霧隔一格才畫、鏡頭沒動時約 0.1 秒一次，所以落在 [lo, hi]＋more
  const draws = (got, s, old, [lo, hi], inst, msg) => { if (!lean) return assert.deepEqual(got, [old, inst], msg); const m = more(s); assert.equal(got[1], inst, msg); assert.ok(got[0] >= lo + m - 1e-9 && got[0] <= hi + m + 1e-9, `${msg ?? ''}（省力玻璃 ${got[0]}，要在 ${lo + m}～${hi + m}）`); };
  let air = 1; const fills = (at, force, o = {}) => { const s = recordingSetup({ clock: () => T(at), air: () => air, lean: () => lean, ...o }); s.g.force({ ms: T(at), ...force }); for (let i = 0; i < 40; i++) s.frame(33); return s; };
  const per = (s, n = 20, ms = 16) => { const a = s.log.draws, b = s.log.instanced; for (let i = 0; i < n; i++) s.frame(ms); return [(s.log.draws - a) / n, (s.log.instanced - b) / n]; };
  const wet = fills('21:00', { weather: 'rain' }); draws(per(wet), wet, 4, [2.2, 3], 1, '縮圖＋霧＋合成＋細水珠；大水滴一次'); const kept = wet.log.textures.size, n = wet.g.diagnostics().water.n; air = 0; wet.frame(); draws(per(wet), wet, 2.5, [2.1, 2.5], 1, '收掉薄霧：不畫霧、縮圖隔一格'); assert.deepEqual([wet.u.uFilm[0], wet.u.uFog[0]], [0, 0]);
  for (let i = 0; i < 10; i++) { air = i % 2; wet.frame(); wet.frame(); assert.equal(wet.log.textures.size, kept, '回來不重配'); } assert.ok(Math.abs(wet.g.diagnostics().water.n - n) < 40, '同一批水珠');
  air = 1; const west = camLevel(environment('prontera', T('17:20')).sun.az), sunny = fills('17:20', { weather: 'clear', wet: 1 }, { camera: () => west, projection: () => PROJ }); assert.ok(sunny.g.params().key.front > 0.5, '太陽在前面'); draws(per(sunny), sunny, 5, [3.2, 4], 2, '再加光暈一張、影子一次'); air = 0; sunny.frame(); draws(per(sunny), sunny, 2.5, [2.1, 2.5], 1, '收掉薄霧：光暈、影子也不畫');
  let turn = 0; air = 1; const dry = fills('23:00', { weather: 'clear', wet: 0 }, { camera: () => camYaw(turn += 2) }); assert.deepEqual(per(dry), [2 + more(dry), 0], '倒影圖＋合成，每格'); air = 0; dry.frame(); const [all] = per(dry, 60), slow = all - more(dry); assert.ok(slow > 1.1 && slow < 1.25, `60 格約 10 張：${slow}`);
  }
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
  const at = (h, yaw) => P('clear', h, 'prontera', { cam: camYaw(yaw) }), dawn = at('06:25', 93), noon = P('clear', '12:00', 'prontera', { cam: camLevel(180, -20) }), dusk = at('17:40', 267), night = P('clear', '23:00'); // 鏡頭面向太陽
  assert.ok(dawn.flare > 0.5 && dusk.flare > 0.5, `dawn ${dawn.flare} dusk ${dusk.flare}`);
  assert.ok(noon.flare > 0.1 && noon.flare < dawn.flare * 0.7, `noon ${noon.flare}`);
  assert.equal(night.flare, 0);
  for (const k of ['cloudy', 'rain', 'storm', 'fog']) assert.ok(P(k, '06:25', 'prontera', { cam: camYaw(93) }).flare < 0.1, k);
  assert.equal(P('clear', '06:25', 'prt_in').flare, 0, 'indoor');
  assert.ok(at('06:00', 90).flare < dawn.flare, 'before the sun is up: fading in');
  assert.equal(P('clear', '05:30').flare, 0, 'sun below −3°');
});

// 平視鏡頭（沉浸、空拍）：yaw 同 camYaw，pitch 往下看幾度；eye 0
const camLevel = (deg, pitch = 0) => { const a = deg * Math.PI / 180, p = pitch * Math.PI / 180, right = [Math.cos(a), 0, -Math.sin(a)], fwd = [Math.sin(a) * Math.cos(p), Math.sin(p), Math.cos(a) * Math.cos(p)], up = [Math.sin(a) * Math.sin(p), -Math.cos(p), Math.cos(a) * Math.sin(p)];
  return [right[0], up[0], -fwd[0], 0, right[1], up[1], -fwd[1], 0, right[2], up[2], -fwd[2], 0, 0, 0, 0, 1]; };
const PROJ = [5.24, 0, 0, 0, 0, 2.414, 0, 0, 0, 0, -1.002, -1, 0, 0, -2, 0]; // 直式、45° 鏡片
void test('R5 光的位置＝真的方向投影到畫面：和「很遠的那一點」用 Legacy 的矩陣投影同一個位置；轉鏡頭跟著反方向走；轉到背後＝不在畫面裡，放在靠它那一側的畫面外', () => {
  for (const [yaw, pitch, az, elev] of [[93, 0, 93, 5], [90, 10, 98, 8], [260, -4, 267, 12], [180, 20, 170, 25]]) {
    const view = camLevel(yaw, pitch), dir = sunVector(elev, az), far = onScreen(view, PROJ, dir.map(v => v * 1e6)), L = lightOnGlass(cameraFrame(view), dir, PROJ);
    assert.ok(L.front > 0.99 && Math.hypot(L.at[0] - far[0], L.at[1] - far[1]) < 1e-3, `yaw ${yaw}: ${L.at} vs the matrices ${far}`); }
  const at = yaw => lightOnGlass(cameraFrame(camLevel(yaw)), sunVector(8, 93), PROJ).at[0];
  assert.ok(at(93) < at(90) && at(96) < at(93), 'the camera turns right: the sun goes left on the picture');
  const back = yaw => lightOnGlass(cameraFrame(camYaw(yaw)), sunVector(8, 93), PROJ);
  assert.equal(back(0).front, 0, 'default camera (north, looking down) at dawn: the sun is not in front');
  assert.ok(back(0).at[0] > 1.1, `the light comes in from the right edge (${back(0).at})`); assert.ok(back(180).at[0] < -0.1, 'camera south: from the left');
  let was = null; for (let y = 0; y <= 360; y += 1) { const p = lightOnGlass(cameraFrame(camLevel(y)), sunVector(8, 93), PROJ).at; if (was && Math.abs(y - 93) < 80) assert.ok(Math.hypot(p[0] - was[0], p[1] - was[1]) < 0.75, `turning the camera 1° at ${y}: the light jumps ${was} → ${p}`); was = p; }
});
void test('R5 光暈的強弱：面向太陽全亮、在背後沒有（晴天，使用者 12/24「像雲的霧氣」）、沙天只剩 GLASS.behind；早上從右邊、黃昏從左邊（鏡頭朝北）；太陽越低整片玻璃越發霧、光越紅', () => {
  const az = environment('prontera', T('06:25')).sun.az, facing = P('clear', '06:25', 'prontera', { cam: camLevel(az), proj: PROJ }), behind = P('clear', '06:25', 'prontera', { cam: camLevel(az + 180), proj: PROJ });
  assert.ok(facing.flare > 0.95 && facing.key.front === 1, `facing the sun ${facing.flare}`); assert.ok(Math.abs(facing.sun[0] - 0.5) < 0.02, 'facing: the sun is at the middle');
  assert.ok(behind.flare === 0 && behind.dirt === 0 && behind.halo[1] === 0 && behind.key.front === 0, `behind on a clear day: clean glass ${behind.flare}`); const sand = yaw => P('sand', '06:25', 'morocc', { cam: camLevel(az + yaw), proj: PROJ }).flare; assert.ok(sand(0) > 0.1 && Math.abs(sand(180) / sand(0) - GLASS.behind) < 0.02, `sand, as before: behind ${sand(180)}, facing ${sand(0)}`); assert.ok(GLASS.behind <= 0.3, 'behind: a faint slanting light only');
  assert.ok(P('clear', '06:25').sun[0] > 1, `morning, camera north: from the right (${P('clear', '06:25').sun})`); assert.ok(P('clear', '17:40').sun[0] < 0, `evening: from the left (${P('clear', '17:40').sun})`);
  const noon = P('clear', '12:00', 'prontera', { cam: camLevel(180), proj: PROJ }); assert.ok(noon.sun[1] > 1.2, `noon: above the top edge (${noon.sun})`);
  assert.ok(facing.low > noon.low + 0.3 && noon.low === 1, `a low sun fogs the whole glass (${facing.low}, noon ${noon.low})`);
  const red = c => c[0] / Math.max(1e-6, c[2]), low = P('clear', '17:55').beam, mid = P('clear', '16:30').beam; assert.ok(red(low) > red(mid) * 1.5 && red(mid) > red(noon.beam) && red(noon.beam) < 1.25, `the light through the drops: red at the horizon, white at noon (${low} / ${mid} / ${noon.beam})`);
});
void test('R7 穿過水滴的光：雲雨霧遮住＝沒有；晴天夜裡是月亮（冷白、比太陽暗得多）；室內沒有', () => {
  const sum = c => c[0] + c[1] + c[2];
  for (const k of ['cloudy', 'rain', 'storm', 'fog']) assert.equal(sum(P(k, '12:00').beam), 0, k);
  const moon = P('clear', '23:00').beam, sun = P('clear', '12:00').beam; assert.ok(sum(moon) > 0.2 && sum(moon) < sum(sun) * 0.25 && moon[2] > moon[0], `moon ${moon} sun ${sun}`); assert.equal(sum(P('clear', '23:00', 'prt_in').beam), 0, 'indoor');
  assert.ok(sum(P('rain', '12:00').sky) > 5 * sum(P('rain', '23:00').sky), 'the sky seen in the drops is dark at night');
});
void test('R7 雨量與凝結：中雨 1、暴雨 1.6（打上來比較多）、毛毛雨少；霧天沒下雨也有細水珠、偶爾滑一道；晴天乾玻璃沒有', () => {
  assert.equal(P('rain', '12:00').fall, 1); assert.equal(P('storm', '12:00').fall, 1.6); assert.ok(P('drizzle', '12:00').fall < 0.5);
  const fog = P('fog', '12:00'); assert.ok(fog.wet === 0 && fog.dew > 0.7 && fog.fall > 0 && fog.fall < 0.1, `fog: ${fog.dew} ${fog.fall}`);
  const dry = P('clear', '12:00'); assert.equal(dry.dew + dry.fall, 0); assert.equal(glassParams(environment('prontera', T('12:00'), 'clear'), 0.4).dew, 0.4, 'after the rain: as wet as the glass');
});

void test('晴天的玻璃（使用者 12/24「有一層像雲的霧氣，沒看到光暈」）：沒有雲影樹影；光暈中心對準天空照片裡的太陽、跟著雲飄、換照片時先淡掉；水珠的光照舊用真的太陽；其他天氣、夜裡全部照舊', () => {
  const o = { cam: camLevel(180, -40), proj: PROJ }, seen = { up: 48.5, turn: 3, k: 1 }, az = environment('prontera', T('12:00')).sun.az, real = P('clear', '12:00', 'prontera', o), noon = P('clear', '12:00', 'prontera', { ...o, seen });
  const at = lightOnGlass(cameraFrame(o.cam), sunVector(48.5, az + 3), PROJ).at; assert.ok(Math.hypot(noon.sun[0] - at[0], noon.sun[1] - at[1]) < 1e-9 && Math.abs(noon.sun[1] - real.sun[1]) > 0.1, `the halo is on the sun of the picture (${noon.sun}), not where the clock puts it (${real.sun})`);
  assert.deepEqual([noon.key.at, noon.beam], [real.key.at, real.beam], 'the light in the drops: as before'); assert.equal(noon.key.pane, 0, 'no clouds on the glass'); assert.equal(noon.pane, GLASS.pane.day, 'the bent rim stays');
  assert.ok(noon.flare > 0.5 && noon.halo[0] > 3 && Math.abs(noon.halo[1] - noon.flare * GLASS.halo.top) < 1e-9, `one round halo ${noon.halo}`);
  const half = P('clear', '12:00', 'prontera', { ...o, seen: { ...seen, k: 0.5 } }), swap = P('clear', '12:00', 'prontera', { ...o, seen: { ...seen, k: 0 } }); assert.ok(Math.abs(half.flare - noon.flare / 2) < 1e-9 && swap.flare === 0, 'one picture gives way to the other: the halo fades, it does not jump');
  for (const [k, h, map] of [['sand', '12:00', 'morocc'], ['cloudy', '12:00'], ['rain', '12:00'], ['fog', '10:00'], ['snow', '12:00'], ['clear', '23:00']]) { const a = P(k, h, map, o); assert.deepEqual(P(k, h, map, { ...o, seen }), a, `${k} ${h}: the picture's sun changes nothing`); assert.ok(a.key.pane === a.pane && a.halo[0] === 2.2 && Math.abs(a.halo[1] - 0.55 * a.flare) < 1e-12, `${k} ${h}: the glass as before`); }
});

void test('G2 髒污、反光（使用者 ②）：白天才有；晴天的髒污只跟著光暈（12/24）；陰雨天髒污沒有、反光剩一點；夜裡都沒有', () => {
  const dawn = P('clear', '06:25'), noon = P('clear', '12:00'), sand = P('sand', '12:00', 'morocc'), rain = P('rain', '12:00'), night = P('clear', '23:00');
  assert.ok(noon.dirt === 0 && dawn.dirt === 0 && sand.dirt > 0, `dirt ${dawn.dirt} ${noon.dirt} ${sand.dirt}`);
  assert.ok(noon.sheen > 0.9 && dawn.sheen < 0.5 && dawn.sheen > 0.2, `sheen ${dawn.sheen} ${noon.sheen}`);
  assert.equal(rain.dirt, 0); assert.ok(rain.sheen > 0.2 && rain.sheen < 0.4);
  assert.equal(night.dirt, 0); assert.equal(night.sheen, 0);
});

void test('G2 起霧（PLAN §3）：霧天最厚、陰雨薄、玻璃濕一點；陰天清晨一點晨霧、冷／濕地圖夜霧；沙不算霧；室內沒有', () => {
  const fog = P('fog', '12:00').fog, rain = P('rain', '12:00').fog, cloudy = P('cloudy', '12:00').fog;
  assert.ok(fog > 0.65 && fog < 0.75, `fog weather: 0.7 of the full mist (使用者 12/10) ${fog}`); assert.ok(rain > 0.1 && rain < 0.5, `rain ${rain}`); assert.ok(cloudy > 0.1 && cloudy < fog, `cloudy ${cloudy}`);
  assert.ok(P('cloudy', '06:25').fog > cloudy + 0.05, 'overcast dawn: mist');
  assert.equal(P('cloudy', '17:40').fog, cloudy, 'no mist at dusk (only in the morning)');
  assert.equal(P('cloudy', '10:30').fog, cloudy, 'the morning mist is gone by mid-morning');
  assert.ok(glassParams(environment('prontera', T('12:00'), 'cloudy'), 1).fog >= 0.3, 'wet glass after rain');
  assert.ok(P('cloudy', '23:00', 'lutie').fog > 0.3, 'snow map night');
  assert.ok(P('cloudy', '23:00', 'comodo').fog > P('cloudy', '12:00', 'comodo').fog, 'tropic map night');
  assert.ok(P('cloudy', '06:25', 'lutie').fog > P('cloudy', '06:25').fog, 'cold map: thicker');
  assert.ok(P('cloudy', '06:25', 'morocc').fog < P('cloudy', '06:25').fog, 'desert: thinner');
  assert.equal(P('sand', '06:25', 'morocc').fog, P('cloudy', '06:25', 'morocc').fog, 'sandstorm dawn: all of it, like an overcast one');
  assert.equal(P('sand', '12:00', 'morocc').fog, 0, 'sand is not fog on the glass (G3: sand)');
  assert.equal(P('fog', '12:00', 'prt_in').fog, 0, 'indoor');
});
// 使用者 12/25 00:41 正式機（普隆德拉野外、晴）：「現在看起來是大晴天，結果擋風玻璃四周感覺有霧氣」；12/24 也說過晴天玻璃不要像蒙一層霧
const CLEAR_MAPS = { temperate: 'prontera', tropic: 'comodo', desert: 'morocc', snow: 'lutie', polar: 'xmas', blossom: 'gonryun', autumn: 'payon', industrial: 'einbroch', misty: 'niflheim' };
void test('晴天玻璃乾的時候四周沒有霧：一整天每 10 分鐘、每一種氣候都是 0；雨剛停還濕著的薄霧照舊', () => {
  assert.deepEqual(Object.keys(CLEAR_MAPS).sort(), Object.keys(WEATHER_WEIGHTS).filter(c => c !== 'indoor').sort(), 'every climate');
  for (const [climate, map] of Object.entries(CLEAR_MAPS)) for (let m = 0; m < 1440; m += 10) {
    const e = environment(map, T(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`), 'clear'); assert.equal(e.climate, climate);
    assert.equal(glassParams(e, 0).fog, 0, `${climate} ${m / 60}h`); assert.ok(glassParams(e, 1).fog >= 0.15, `${climate} ${m / 60}h, still wet`);
  }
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
function recordingSetup(o = {}, extra = {}) {
  const u = {}, s = setup(o, extra), gl = s.gl;
  const wrapped = new Proxy(gl, { get: (target, key) => (typeof key === 'string' && key.startsWith('uniform') ? (loc, ...v) => { u[loc] = v; } : target[key]) });
  return { ...s, u, frame: (dt = 16, late = () => {}) => { s.advance(dt); s.L.PostProcess.prepare(); late(); s.L.Damage.render(); s.L.PostProcess.render(wrapped); } }; // late：Legacy 的 Camera.update 在 prepare 之後（MapRenderer.js:312、:326）
}
void test('install G2：每幀把光暈、霧、斜流送進著色器；斜度慢慢跟上（1.5 秒時間常數），不會整片跳', () => {
  const e = environment('prontera', T('21:00'), 'storm'), d = e.weather.windDir, yaw = Math.atan2(d[0], d[1]) * 180 / Math.PI;
  let cam = camYaw(yaw - 90);
  const s = recordingSetup({ clock: () => T('21:00'), camera: () => cam }); s.g.force({ ms: T('21:00'), weather: 'storm' });
  s.frame(); s.frame(16);
  const target = s.g.params().slant;
  assert.ok(target > 0.3);
  assert.ok(s.g.params().slantNow > 0 && s.g.params().slantNow < target * 0.1, `first frames: just starting ${s.g.params().slantNow}`);
  for (let i = 0; i < 600; i++) s.frame(16);
  assert.ok(Math.abs(s.g.params().slantNow - target) < 0.01, `caught up ${s.g.params().slantNow}`);
  assert.ok(s.g.diagnostics().water.n > 70 && s.g.diagnostics().water.sliding > 0, `the drops ${JSON.stringify(s.g.diagnostics().water)}`); assert.ok(s.u.uLampC[0] > 0, 'night: the lamps shine through'); assert.ok(s.u.uFog[0] > 0.2);
  cam = camYaw(yaw + 90); s.frame(16);
  assert.ok(s.g.params().slant < 0, 'the camera turned: the target follows the same frame (not once a second)');
});
void test('install G2：清晨、正午的晴天乾玻璃＝只有光暈（沒有水珠、沒有霧，連縮圖都不做）；太陽在背後＝光圖不畫（12/24），只剩合成', () => {
  for (const [lean, noon, back] of [[false, 2, 1], [true, 4, 2]]) { // 舊玻璃（退回開關）；省力玻璃（12/24 FPS-L1，預設）每格多「1/4 小圖」一筆、浮塵另一筆
  const sun = (h, d, p) => () => camLevel(environment('prontera', T(h)).sun.az + d, p), s = recordingSetup({ clock: () => T('06:25'), lean: () => lean, camera: sun('06:25', -14), projection: () => PROJ }); s.g.force({ ms: T('06:25'), weather: 'clear', wet: 0 }); // 太陽在畫面右邊緣外一點
  s.frame(); s.frame(); const before = s.log.draws, wet = s.log.instanced; s.frame(40);
  assert.equal(s.g.diagnostics().active, true); assert.equal(s.g.diagnostics().water, null);
  assert.equal(s.log.instanced, wet, 'no drops'); assert.ok(s.u.uFlare[0] > 0.2); assert.ok(s.u.uSun[0] > 1, 'the light comes from the right');
  assert.equal(s.log.draws - before, noon, 'clear dawn, facing the sun: no mist (使用者 12/25), the same as noon'); assert.equal(s.u.uFog[0], 0);
  const n = recordingSetup({ clock: () => T('12:00'), lean: () => lean, camera: sun('12:00', 0, -50), projection: () => PROJ }); n.g.force({ ms: T('12:00'), weather: 'clear', wet: 0 });
  n.frame(); n.frame(40); const b2 = n.log.draws; n.frame(40);
  assert.equal(n.log.draws - b2, noon, 'noon clear, the sun in the picture: light map + composite only');
  const b = recordingSetup({ clock: () => T('12:00'), lean: () => lean, camera: sun('12:00', 180), projection: () => PROJ }); b.g.force({ ms: T('12:00'), weather: 'clear', wet: 0 }); b.frame(); b.frame(40); const b3 = b.log.draws; b.frame(40);
  assert.equal(b.log.draws - b3, back, 'noon clear, the sun behind: nothing on the glass but its rim'); assert.equal(b.u.uSheen[0], 0, 'and no stale light map is read');
  }
});
// 工作單 R7「要有省電與標準兩級；做不到就減水珠數，不減每顆的質感」；淡（使用者 12/09 ⑤ 關／淡／標準）＝水少一點，不是把水滴變半透明
void test('install R7：省電＝細水珠少一半多、不做色散，大水滴一樣多；淡＝水滴與細水珠都少一點、每顆照樣不透明；調到快關才淡掉', () => {
  const set = (gfx, glass) => glassSettings(() => gfx, () => glass), run = (o = {}, sec = 20) => { const counts = [], r = recordingSetup({ clock: () => T('21:00'), ...o }, { drawArrays: (_m, _f, k) => counts.push(k / 3) }); r.g.force({ ms: T('21:00'), weather: 'rain' }); for (let i = 0; i < sec * 30; i++) r.frame(33); counts.length = 0; r.frame(); return { beads: Math.max(...counts), drops: r.g.diagnostics().water.n, fine: r.u.uFine[0], k: r.u.uK[0] }; };
  assert.deepEqual([set('save', 'std').fine(), set('std', 'std').fine(), set(true, 'std').fine()], [0, 1, 1]); assert.equal(set('off', 'std').enabled(), false);
  const std = run(set('std', 'std')), save = run(set('save', 'std')), light = run(set('std', 'light')), last = run({ strength: () => 0.1 });
  assert.ok(Math.abs(std.beads - GLASS.beads * GLASS.water) < 80 && std.fine === 1 && std.k === 1, `standard: ${JSON.stringify(std)}`); assert.ok(Math.abs(save.beads / std.beads - GLASS.save) < 0.01 && save.fine === 0 && Math.abs(save.drops - std.drops) < 25 && save.k === 1, `save: ${JSON.stringify(save)}`);
  assert.ok(light.beads < std.beads * 0.75 && light.drops < std.drops * 0.78 && light.drops > std.drops * 0.5 && light.k === 1, `light: ${JSON.stringify(light)}`); assert.ok(last.k < 0.35, `almost off: fading (${last.k})`);
});
void test('R7 細水珠放哪一格是打散的：每格剛好一顆（各種畫面比例都一樣），所以少畫幾顆＝到處都稀一點、留下的不換位置', () => {
  const step = Number(/uint\(nth\) \* (\d+)U % \(col \* uint\(uGrid\.y\)\)/.exec(BEAD_VS)?.[1]); assert.ok(step > 1, 'the cell comes from the number of the bead');
  for (const asp of [0.42, 0.461, 0.5625, 0.75, 1, 1.34, 1.78, 2.17]) { const size = asp > 1 ? [1, 1 / asp] : [asp, 1], cols = Math.round(Math.sqrt(GLASS.beads * size[0] / size[1])), rows = Math.ceil(GLASS.beads / cols), n = cols * rows, seen = new Set(), top = [0, 0];
    for (let i = 0; i < n; i++) { const at = i * step % n; seen.add(at); if (i < n * GLASS.save) top[Math.floor(at / cols) >= rows / 2 ? 1 : 0]++; } assert.equal(seen.size, n, `aspect ${asp}: ${n - seen.size} cells empty`); assert.ok(i32(n * step), 'fits 32 bits'); assert.ok(Math.abs(top[0] / top[1] - 1) < 0.1, `aspect ${asp}: thinned unevenly (${top})`); }
});
const i32 = v => v < 2 ** 32;
// 12/23 錄影抓到：太陽的光暈一直往上飄、飄出畫面。後製在 Camera.update 之前就問要不要畫（MapRenderer.js:312 < :326），那時鏡頭是上一幀的、投影可能是別的導演留下的
void test('install R7：太陽的光暈用這一幀真的鏡頭（畫的當下才取），不是 prepare 那一刻的', () => {
  const az = environment('prontera', T('17:20')).sun.az, elev = environment('prontera', T('17:20')).sun.elev, wide = [...PROJ], tele = [...PROJ]; tele[0] *= 3; tele[5] *= 3; let proj = tele, cam = camLevel(az - 20);
  const s = recordingSetup({ clock: () => T('17:20'), camera: () => cam, projection: () => proj }); s.g.force({ ms: T('17:20'), weather: 'clear', wet: 1 });
  for (let i = 0; i < 4; i++) { proj = tele; cam = camLevel(az - 20); s.frame(16, () => { proj = wide; cam = camLevel(az - 3); }); }
  const want = lightOnGlass(cameraFrame(camLevel(az - 3)), sunVector(elev, az), wide).at; assert.ok(s.u.uL && Math.hypot(s.u.uL[0] - want[0], s.u.uL[1] - want[1]) < 0.01, `the halo is at ${s.u.uL}, the sun at ${want}`);
});
void test('install R7：雨停、轉晴、乾了＝水珠的貼圖全部還回去；回到下雨重新長；讓開時不畫、回來還是同一批水珠', () => {
  let w = 'rain'; const s = setup(); s.g.force({ weather: 'rain' }); for (let i = 0; i < 60; i++) s.frame(33);
  assert.ok(s.g.diagnostics().water.n > 70); assert.ok(s.log.textures.size > 3, `rain: ${s.log.textures.size} textures`);
  s.g.force({ weather: 'clear', wet: 0 }); s.frame(1100); s.frame(); assert.equal(s.g.diagnostics().water, null); assert.ok(s.log.textures.size <= 6, `dry: ${s.log.textures.size} textures (the dirt, the light map and the four small maps of the lean pane)`); // 12/24 FPS-L1：省力玻璃的四張 1/4 小圖玻璃開著就留著（讓開、進室內才還）
  // 用不到的暫存圖馬上還：乾玻璃的光圖在下雨後、怪貼玻璃的厚度圖在怪掉下去後
  { let live = false; const m = setup(); m.g.over({ live: () => live, step() {}, draw() {}, at: () => false, rub() {}, clear() {}, lost() {} }); m.g.force({ weather: 'rain' }); m.frame(); m.frame(33); const wetOnly = m.log.textures.size; m.g.force({ weather: 'clear', wet: 0 }); m.frame(1100); m.frame(33); m.g.force({ weather: 'rain' }); m.frame(1100); m.frame(33); assert.equal(m.log.textures.size, wetOnly, 'rain after dry glass: the light map is given back'); live = true; m.frame(33); assert.equal(m.log.textures.size, wetOnly + 1, 'something on the glass: the drops it needs'); live = false; m.frame(33); assert.equal(m.log.textures.size, wetOnly, 'it fell off: given back'); }
  // 一大片水把整片玻璃蓋住（海浪，odin-sea-wash.mjs）：那幾格玻璃自己一筆都不畫，只叫那一層；水滴的鐘照走，掀開後照舊；傷害數字照畫
  { let shut = false, got = 0; const m = setup(); m.g.over({ live: () => true, plain: () => true, shut: () => shut, step() {}, draw(g, o) { got++; assert.ok(o.k > 0 && 'small' in o); }, at: () => false, rub() {}, clear() {}, lost() {} }); m.g.force({ weather: 'rain' }); for (let i = 0; i < 5; i++) m.frame(33); const draws = () => { const was = m.log.draws, seen = got; m.frame(33); assert.equal(got, seen + 1); return m.log.draws - was; }, full = draws(), size = m.log.textures.size; shut = true; assert.equal(draws(), 0, 'nothing behind the sheet of water is drawn'); assert.deepEqual(m.L.calls.slice(-2), ['post', 'damage']); draws(); shut = false; assert.ok(full > 1 && draws() > 1, `${full}`); assert.equal(m.log.textures.size, size); }
  let away = false; const c = setup({ covered: () => away }); c.g.force({ weather: 'rain' }); for (let i = 0; i < 60; i++) c.frame(33); const n = c.g.diagnostics().water.n; away = true; for (let i = 0; i < 60; i++) c.frame(33);
  assert.equal(c.log.textures.size, 1, 'stood aside: only the dirt texture'); away = false; c.frame(33); assert.ok(Math.abs(c.g.diagnostics().water.n - n) < 60, `the same drops are back (${n} → ${c.g.diagnostics().water.n})`);
});

// R7 這幾條規則的變異：在暫存副本上改一行、只跑名字裡有 R7 的測試，一定要有一條變紅
const MUTANTS = {
  cameraBefore: ['odin-glass.mjs', 'drawn = frames; params = look();', 'drawn = frames;'], saveIgnored: ['odin-glass.mjs', "gfxMode(gfx()) === 'save' ? 0 : 1", '1'],
  lightSame: ['odin-glass.mjs', 'share = (0.35 + 0.65 * p.k) * GLASS.water;', 'share = GLASS.water;'], lightFill: ['odin-glass.mjs', '{ rain: p.fall, slant, share, wind', '{ rain: p.fall, slant, wind'], popsOff: ['odin-glass.mjs', '* Math.min(1, 3 * p.k),', ','],
  keepsLightMap: ['odin-glass.mjs', ": giveBack('d') ?? null,", ': null,'], keepsField: ['odin-glass.mjs', ": giveBack('f') ?? null;", ': null;'],
  fineIgnored: ['odin-glass.mjs', 'rich = fine(),', 'rich = 1,'],
  airTakesWater: ['odin-glass.mjs', 'strength: Number(strength()), cam: camera(), proj:', 'strength: Number(strength()) * air(), cam: camera(), proj:'], airThinsAll: ['odin-glass.mjs', '* mix(GLASS.thin, 1, soft)', '* mix(0.1, 1, soft)'], airTakesFog: ['odin-glass.mjs', 'fog = p.mist > 0.02 ? p.fog : p.fog * soft', 'fog = p.fog * soft'],
  airNoSaving: ['odin-glass.mjs', 'soft = air(),', 'soft = 1,'], hazeAlways: ['odin-glass.mjs', 'small && fog + film + p.mist > 0.001 ?', 'small ?'], shrinkAlways: ['odin-glass.mjs', '!(soft > 0) && frames % 2 === 1', 'false'], haloAlways: ['odin-glass.mjs', 'small && lit && soft > 0 ?', 'small && lit ?'], shadeAlways: ['odin-glass.mjs', 'lit ? 2.2 * soft : 0', 'lit ? 2.2 : 0'], lightAlways: ['odin-glass.mjs', '(moved && soft > 0)', 'moved'],
  tableTakesAll: ['odin-balance.mjs', '  glassAir: [1, 1, 1, 0, 0],', '  glass: [1, 1, 1, 0, 0], glassAir: [1, 1, 1, 0, 0],'],
  notShuffled: ['odin-glass-water-gl.mjs', 'uint(nth) * 7919U %', 'uint(nth) %'], cellsShared: ['odin-glass-water-gl.mjs', 'uint(nth) * 7919U %', 'uint(nth) * 3300U %'],
};
void test('變異：每一個都讓某一條變紅', { timeout: 300000, skip: process.env.GLASS_MUTANT === '1' }, () => {
  const root = join(import.meta.dirname, '..'), D = 'ops/ro-stack/dashboard', tmp = mkdtempSync(join(tmpdir(), 'glass-mut-')), own = 'scripts/test-g211-odin-glass.mjs';
  try {
    mkdirSync(join(tmp, D), { recursive: true }); mkdirSync(join(tmp, 'scripts')); for (const f of readdirSync(join(root, D))) if (/^odin-(glass|gfx|dof|balance).*\.mjs$/.test(f)) cpSync(join(root, D, f), join(tmp, D, f)); cpSync(join(root, own), join(tmp, own));
    const run = () => spawnSync(process.execPath, ['--test', '--test-name-pattern=R7', join(tmp, own)], { encoding: 'utf8', env: { ...process.env, GLASS_MUTANT: '1', NODE_TEST_CONTEXT: undefined } }), clean = run(); assert.equal(clean.status, 0, `the copy itself passes: ${clean.stdout.slice(-600)}`); assert.match(clean.stdout, /pass [5-9]/, 'and the R7 tests did run');
    const survived = []; for (const [name, [file, from, to]] of Object.entries(MUTANTS)) { const p = join(tmp, D, file), src = readFileSync(p, 'utf8'); assert.equal(src.split(from).length - 1, 1, `${name}: its text is in the file once`); writeFileSync(p, src.replace(from, () => to)); if (run().status === 0) survived.push(name); writeFileSync(p, src); }
    assert.deepEqual(survived, [], 'survived');
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

// 使用者看到的樣子（中控 12/30 看圖）：日蝕時天上一圈圈短弧、白斑、月面上的白點＝玻璃的刮痕、指紋、浮塵，太陽被遮住了還照正午的亮度畫
void test('glass eclipse: 太陽被遮多少，光暈、髒污、倒影、穿過水滴的光就少多少；沒有日蝕照舊', () => {
  const e = environment('prontera', T('12:00'), 'clear'), d = sunVector(e.sun.elev, e.sun.az), n = Math.hypot(d[0], d[2]), r = [d[2] / n, 0, -d[0] / n], u = [d[1] * r[2], d[2] * r[0] - d[0] * r[2], -d[1] * r[0]], up = u[1] < 0 ? u : u.map(v => -v), right = u[1] < 0 ? r.map(v => -v) : r;
  const cam = [[right[0], up[0]], [right[1], up[1]], [right[2], up[2]]].flatMap(v => [...v, 0, 0]), full = glassParams(e, 0, { cam }), at = k => glassParams({ ...e, sunShown: k }, 0, { cam }), // 鏡頭正對太陽
    glare = p => [p.flare, p.dirt, p.sheen, p.halo[1], p.key.gain, ...p.beam];
  assert.ok(full.flare > 0.1 && full.key.gain > 0); assert.deepEqual(at(1), full, '沒有日蝕：一個數字都不變');
  assert.ok(glare(at(0)).every(v => v === 0), `全食：${glare(at(0))}`); assert.ok(Math.abs(at(0.1).flare - full.flare * 0.1) < 1e-9, '剩一彎：剩一成');
});
