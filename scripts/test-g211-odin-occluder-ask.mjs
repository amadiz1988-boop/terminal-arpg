// FPS-4 a：遮擋少問（odin-occluder-ask.mjs）。原廠的真檔 Renderer/Map/OccluderFade.js（只把它載入的相機、設定、畫精靈換成假的），步進時鐘、假顯示卡（問了幾格之後才有答案）。
// 期望值：工作單 FPS-4 a（沒動 2 秒一次、有動約每秒 8～10 次、隔 3 格才看答案、淡化最多晚 0.12 秒、問的那格不要兩份一起重）；iPhone 以前每格都問、下一格就有答案（真機 12/23：每格房子樹木 220 筆＝畫兩遍）；淡入 150／淡出 300 毫秒是原廠 OccluderFade.js:63-64。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const code = file => readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n'), asUrl = (text, n) => `data:text/javascript;base64,${Buffer.from(`${text}\n// ${n}`).toString('base64')}`;
let copies = 0;
async function vendor() { // 每次一份新的（它的狀態在模組裡）
  const key = `__occ${++copies}`, box = globalThis[key] = { Camera: { focus: [0, 0, 0], state: 1, states: { first_person: 2 } }, Graphics: { occluderFade: 'dither', occluderFadeRadius: 2, occluderFadeOpacity: 0.2 }, Sprite: { runWithDepth: (a, b, c, draw) => draw() } };
  const { mat4, vec3 } = (await import('../ops/ro-stack/dashboard/vendor/rbl/Utils/gl-matrix.js')).default; box.glMatrix = { mat4, vec3 };
  const names = { _shaderSource: "''", Camera: `globalThis.${key}.Camera`, GraphicsSettings: `globalThis.${key}.Graphics`, SpriteRenderer: `globalThis.${key}.Sprite`, glMatrix: `globalThis.${key}.glMatrix` };
  const text = code('vendor/rbl/Renderer/Map/OccluderFade.js').replace(/^import (\w+) from '[^']+';$/gm, (_, name) => { assert.ok(names[name], `原廠多載了 ${name}`); return `const ${name} = ${names[name]};`; });
  return { ...box, OccluderFade: (await import(asUrl(text, key))).default };
}
const load = async (mutate = t => t) => (await import(asUrl(mutate(code('odin-occluder-ask.mjs')), `ask${++copies}`))).installOccluderAsk;

// 一段：每格照原廠的順序 beginFrame → 靜態模型 renderQuery → 會動的模型 renderQuery（MapRenderer.js:376-378）。eye(t)、hero(t)＝那一刻在哪；blocked(t)＝那一刻問會問到什麼；lag＝問了幾格之後才有答案
async function play({ ask, held = null, ms = 10000, fps = 60, eye = () => [0, -40, 40], hero = () => [0, 0, 0], blocked = () => false, lag = 2, animated = false, loading = () => false, waits = false, at = {}, start = 1e6 }) {
  const { OccluderFade, Camera } = await vendor(), reads = [], draws = [], log = []; let frame = 0, t = 0, open = null;
  const handle = ask?.({ OccluderFade, Camera, loading: () => loading(t), waits });
  const gl = { QUERY_RESULT: 'result', QUERY_RESULT_AVAILABLE: 'ready', ANY_SAMPLES_PASSED_CONSERVATIVE: 'any', createQuery: () => ({}), deleteQuery() {}, colorMask() {}, uniform1i() {}, uniform1f() {}, uniform3fv() {},
    beginQuery: (_, q) => { open = q; }, endQuery: () => { open.frame = frame; open.hit = blocked(t); open = null; },
    getQueryParameter(q, what) { reads.push(t); const ready = frame - q.frame >= lag; if (what === 'ready') return ready; if (waits && !ready) this.stalls = (this.stalls ?? 0) + 1; return waits || ready ? q.hit : false; } }; // Chrome：還沒好就回 false；WebKit：等到好
  for (; t <= ms; t = Math.round(++frame * 1000 / fps)) {
    at[Math.round(t / (1000 / fps))]?.(OccluderFade, gl);
    const e = eye(t), h = hero(t); Camera.focus = h; if (held) handle.hold(t >= held[0] && t < held[1]);
    OccluderFade.beginFrame(gl, Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -e[0], -e[1], -e[2], 1), start + t);
    for (const slot of animated ? [0, 1] : [0]) OccluderFade.renderQuery(gl, {}, () => draws.push([t, slot]), slot);
    log.push([t, OccluderFade.getStrength()]);
  }
  return { reads, draws, log, stalls: gl.stalls ?? 0, fade: OccluderFade.getStrength() };
}
const walk = t => [t / 150, 0, 0], follow = t => [t / 150, -40, 40]; // 走路 150 毫秒一格，鏡頭跟著
const since = (log, from, ok) => log.find(([t, s]) => t >= from && ok(s))?.[0] - from; // from 之後多久才變成那樣

const CHECKS = {
  '鏡頭和主角都沒動：2 秒問一次；iPhone 每次只讀一回（以前每格都讀）': async ask => {
    const was = await play({}), now = await play({ ask }), phone = await play({ ask, waits: true });
    assert.ok(was.reads.length > 550 && was.draws.length > 150, `以前：讀 ${was.reads.length}、重畫 ${was.draws.length}`);
    assert.equal(now.draws.length, 6); assert.ok(now.reads.length <= 12); assert.equal(phone.reads.length, 5); assert.equal(phone.stalls, 0, '看答案時一定算好了，主程式不等');
  },
  '走路：0.1 秒一次，iPhone 每次只讀一回；以前 iPhone 每格都多畫一遍、讀兩回': async ask => {
    const was = await play({ lag: 1, eye: follow, hero: walk }); assert.ok(was.draws.length >= 600 && was.reads.length >= 1190, `以前：重畫 ${was.draws.length}、讀 ${was.reads.length}`);
    const now = await play({ ask, eye: follow, hero: walk }), phone = await play({ ask, eye: follow, hero: walk, waits: true }), gaps = now.draws.slice(1).map(([t], i) => t - now.draws[i][0]);
    assert.ok(Math.min(...gaps) >= 99 && Math.max(...gaps) <= 101, `間隔 ${Math.min(...gaps)}～${Math.max(...gaps)}`);
    assert.ok(phone.reads.length >= 95 && phone.reads.length <= 101, `10 秒讀 ${phone.reads.length} 回`); assert.ok(now.reads.length <= 2 * now.draws.length);
  },
  '停下來以後（原廠鏡頭慢慢滑到定位，每格不到 0.05 格）不再一直問': async ask => {
    const slide = t => [0, -40, 40 + Math.exp(-t / 200)], now = await play({ ask, eye: slide }); assert.ok(now.draws.filter(([t]) => t > 1500).length <= 5, JSON.stringify(now.draws.map(([t]) => t)));
    const creep = await play({ ask, eye: t => [0, -40, 40 + t * 0.0002] }); assert.ok(creep.draws.length >= 12, '每格一點點、但一直在動（導演的推近）：累積到 0.05 格就算動');
  },
  '走進樹後、走出來：淡化開始的時間和原廠差不到 0.12 秒；淡入 150、淡出 300 毫秒照原廠': async ask => {
    const late = {}; for (const [fps, lag, waits] of [[60, 1, true], [60, 2, true], [60, 3, true], [60, 2, false], [60, 3, false], [30, 1, true], [30, 2, true], [30, 2, false], [120, 1, true], [120, 4, true], [120, 3, false]]) for (let k = 0; k < 12; k++) {
      const on = 3000 + k * 13, off = 6000 + k * 13, o = { fps, lag, waits, eye: follow, hero: walk, blocked: t => t >= on && t < off }, was = await play(o), now = await play({ ...o, ask }); assert.equal(now.stalls, 0, '看答案時早就算好了，主程式不等');
      for (const [from, ok, what] of [[on, s => s > 0, '開始淡'], [off, s => s < 1, '開始還原']]) { const a = since(was.log, from, ok), b = since(now.log, from, ok); assert.ok(b - a <= 120, `${fps} 格 ${what}：原廠 ${a}、現在 ${b} 毫秒`); const n = Math.round((b - a) * fps / 1000); late[fps] = Math.max(late[fps] ?? 0, n); }
      assert.equal(now.log.filter(([t, s]) => t > on + 600 && t < off && s < 1).length, 0, '擋著的時候一直是淡的，不閃');
    }
    console.log('最多比以前晚幾格', JSON.stringify(late)); assert.ok(late[60] <= 7, JSON.stringify(late));
  },
  '顯示卡很慢（10 格才有答案）：不把「還沒算完」當成沒擋': async ask => {
    const now = await play({ ask, lag: 10, eye: follow, hero: walk, blocked: t => t > 1000 }); assert.equal(now.log.filter(([t, s]) => t > 2000 && s < 1).length, 0, '不閃'); assert.equal(now.fade, 1);
  },
  '會動的模型另外問，兩份不排在同一格': async ask => {
    const now = await play({ ask, animated: true, eye: follow, hero: walk }), by = new Map(); for (const [t, slot] of now.draws) by.set(t, [...(by.get(t) ?? []), slot]);
    assert.ok([...by.values()].every(s => s.length === 1), '一格最多一份'); assert.ok(now.draws.filter(d => d[1] === 1).length > 60);
    const was = await play({ animated: true, eye: follow, hero: walk }); assert.ok(was.draws.some(([t], i) => i && was.draws[i - 1][0] === t), '（原廠會排在同一格）');
  },
  '貼圖還在載：問到的不算數，載完馬上再問一次；換圖、換環境也馬上問': async ask => {
    const now = await play({ ask, ms: 4000, loading: t => t < 1500, blocked: t => t >= 1500 }); assert.ok(since(now.log, 1500, s => s > 0) <= 240, '載完 0.24 秒內就開始淡，不等 2 秒');
    const again = await play({ ask, ms: 4000, blocked: t => t > 1000, at: { 61: (O, gl) => O.free(gl) } }); assert.ok(since(again.log, 1017, s => s > 0) <= 120, '清掉之後站著不動也馬上重問');
  },
  '實測比較時凍住：不問、不看，淡化停在那一刻的答案；放開馬上照常': async ask => {
    const o = { eye: follow, hero: walk, blocked: t => t > 1500 && t < 4000 }, next = (await play({ ...o, ask })).draws.find(([t]) => t > 3000)[0];
    for (const from of [next + 1, next - 1]) { // 剛問完、答案還沒看；上一題看完了、正要問下一題
    const now = await play({ ...o, ask, held: [from, 6000] }), at = list => list.filter(t => t >= from && t < 6000).length;
    assert.deepEqual([at(now.draws.map(d => d[0])), at(now.reads)], [0, 0]); assert.ok(now.log.filter(([t]) => t > from && t < 6000).every(([, s]) => s === 1), '答案沒變'); assert.ok(since(now.log, 6000, s => s < 1) <= 240, '放開後照常');
    }
  },
  '關掉淡化（空拍機、實測）：照原廠不問、強度 0；子畫面那一次不算一格': async ask => {
    const { OccluderFade } = await vendor(), G = globalThis[`__occ${copies}`].Graphics; ask({ OccluderFade, Camera: globalThis[`__occ${copies}`].Camera, waits: false }); G.occluderFade = 'off'; let asked = 0;
    const m = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1), gl = { uniform1i() {}, colorMask() {}, createQuery: () => ({}), beginQuery() { asked++; }, endQuery() {}, uniform3fv() {}, uniform1f() {}, getQueryParameter: () => true };
    for (let i = 0; i < 30; i++) { OccluderFade.beginFrame(gl, m, 1000 + i * 17); OccluderFade.renderQuery(gl, {}, () => {}, 0); } assert.equal(asked, 0); assert.equal(OccluderFade.getStrength(), 0);
  },
};
for (const [name, check] of Object.entries(CHECKS)) void test(`遮擋少問：${name}`, async () => check(await load()));

const MUTANTS = [
  ['沒動也一直問', 'still ? ASK.stillMs : ASK.movingMs', 'ASK.movingMs', '鏡頭和主角都沒動'],
  ['有動也 2 秒才問', 'still ? ASK.stillMs : ASK.movingMs', 'ASK.stillMs', '走路：'], ['0.12 秒才問一次（iPhone 會晚到 9 格）', 'movingMs: 90', 'movingMs: 120', '走進樹後'], ['下一格就看（顯示卡還沒算完，主程式要等）', 'frame - s.frame < 2 || now - s.at < ASK.waitMs', 'frame - s.frame < 1', '走進樹後'],
  ['每格都看答案', 'held || frame - s.frame < 2 || now - s.at < ASK.waitMs', 'held', '鏡頭和主角都沒動'],
  ['還沒算完當成沒擋', 'waits ? once : gl, k);', 'Object.assign(once, { gl }), k);', '顯示卡很慢'],
  ['一點點動就算動', '<= ASK.moved', '<= 0', '停下來以後'],
  ['只比上一格、慢慢動永遠不算', 's.here.set(here); draw();', 'draw();', '停下來以後', 's.here.every((v, i) => Math.abs(v - here[i]) <= ASK.moved)', 's.here.every((v, i) => { const d = Math.abs(v - here[i]); s.here[i] = here[i]; return d <= ASK.moved; })'],
  ['兩份排在同一格', 'busy === frame || ', '', '會動的模型另外問'],
  ['載圖時問到的算數', 's.loose = loading();', 's.loose = false;', '貼圖還在載'],
  ['換圖不重問', 'slots = []; return free', 'return free', '貼圖還在載'],
  ['凍住了照問', 'if (held || busy === frame', 'if (busy === frame', '實測比較時凍住'], ['凍住了照看答案', 'if (held || frame - s.frame', 'if (frame - s.frame', '實測比較時凍住'],
];
for (const [name, from, to, hit, from2, to2] of MUTANTS) void test(`改壞也抓得到：${name}`, async () => {
  const swap = (text, a, b) => { assert.equal(text.split(a).length, 2, `變異錨點 ${a}`); return text.replace(a, () => b); }, ask = await load(text => (from2 ? swap(swap(text, from, to), from2, to2) : swap(text, from, to)));
  const [, check] = Object.entries(CHECKS).find(([k]) => k.startsWith(hit)); await assert.rejects(async () => check(ask), assert.AssertionError);
});

void test('舞台有裝，而且和貼圖載入接上；裝在原廠檔之外（原廠檔一個字都沒改由 rbl-vendor 測試守）', () => {
  const stage = code('odin-rbl-stage.mjs'); assert.match(stage, /occluderAsk = installOccluderAsk\(\{ OccluderFade, Camera, loading: texturesLoading \}\)[\s\S]*camera: Camera, ask: occluderAsk \}/);
});
