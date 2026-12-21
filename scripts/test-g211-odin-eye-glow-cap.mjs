// G8L-211 M20（g211-mem-idle R4-1）：奧丁之眼盧恩發光小圖的「上一階備用圖」（odin-eye-glow.js prev）有上限、丟最久沒用的。
// 出處：g211-resume-freeze/REPORT.md:89（prev 只在 dpr 變時清，切 10 次 146→232 張）；工作單 R4-1「設上限並淘汰最久沒用，畫面不變」。
// 真檔在 vm 裡載入（假畫布，只記建立與 drawImage）；存活張數用 WeakRef＋gc 量（建立減回收）。變異：同一份情境改原始碼字串，必須紅。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import v8 from 'node:v8';

v8.setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc');
const SRC = readFileSync(join(import.meta.dirname, '../ops/ro-stack/dashboard/odin-eye-glow.js'), 'utf8').replaceAll('\r\n', '\n');
const RUNES = 'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛊᛏᛒᛖᛗᛚᛜᛞᛟ'; // odin-eye.js:16

function load(src) {
  const root = {};
  vm.runInNewContext(src, { globalThis: root, window: root });
  const made = [];
  const makeCanvas = (w, h) => { const c = { w, h, getContext: () => ({ setTransform() {}, fillText() {} }) }; made.push(new WeakRef(c)); return c; };
  const ctx = { font: '', drawn: 0, measureText: t => ({ width: t.length * 10 }), drawImage() { this.drawn++; } };
  return { glow: root.roOdinEyeGlow.create(makeCanvas, 'serif'), made, ctx, api: root.roOdinEyeGlow };
}
const live = async made => { await new Promise(setImmediate); gc(); return made.filter(r => r.deref()).length; }; // WeakRef 在建立的那個同步工作內會保住目標：先讓出一次
const th = step => ({ step, rune: '255,200,120' });

// 情境一：照 odin-eye.js 的實際字級（12～18、11～18 → 整數 11～18）與 24 個字，主題每 10 幀換一階，每幀畫 30 個隨機字；跑 400 階。
async function longRun({ glow, made, ctx }) {
  let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const peaks = [];
  for (let step = 0; step < 400; step++) {
    for (let f = 0; f < 10; f++) { glow.frame(th(step), 3); for (let i = 0; i < 30; i++) glow.rune(ctx, { g: RUNES[Math.floor(rnd() * 24)], size: 11 + rnd() * 7 }, 50, 50, th(step), 0.8); }
    if (step % 50 === 49) peaks.push(await live(made));
  }
  return peaks;
}
// 情境二：某個字每階一開始都還在預算內重畫（進本階），結束那一階預算先被別的字用完——它要靠「上一階」的圖；每階另有 2 個新字經過備用區。
// 結束的那一階從 40 掃到 80（擠出的時點每種都碰到）；上一階最後畫的那個新字也要拿得到（丟的是最久沒用的，不是最新的）。
function keptWhenRedrawn(src) {
  const K = { g: 'ᚠ', size: 14 };
  for (let end = 40; end <= 80; end++) {
    const { glow, ctx } = load(src);
    for (let step = 0; step < end; step++) { glow.frame(th(step), 3); glow.rune(ctx, K, 0, 0, th(step), 1); glow.rune(ctx, { g: 'ᚢ', size: 30 + step * 2 }, 0, 0, th(step), 1); glow.rune(ctx, { g: 'ᚢ', size: 31 + step * 2 }, 0, 0, th(step), 1); }
    glow.frame(th(end), 3); for (let i = 0; i < 3; i++) glow.rune(ctx, { g: 'ᚦ', size: 300 + i }, 0, 0, th(end), 1);
    if (!glow.rune(ctx, K, 0, 0, th(end), 1)) return `第 ${end} 階：每階都重畫的字被擠出`;
    if (!glow.rune(ctx, { g: 'ᚢ', size: 31 + (end - 1) * 2 }, 0, 0, th(end), 1)) return `第 ${end} 階：上一階剛畫的字被丟`;
  }
  return true;
}
// 情境三：某個字每幀都靠「上一階」的圖（預算總是先被新字用完），其他字一直經過備用區——一直在用的不能被丟。
function keptWhenUsed({ glow, ctx }) {
  const K = { g: 'ᚠ', size: 14 };
  glow.frame(th(0), 3); glow.rune(ctx, K, 0, 0, th(0), 1);
  let ok = true;
  for (let step = 1; step < 80; step++) { glow.frame(th(step), 3); for (let i = 0; i < 3; i++) glow.rune(ctx, { g: 'ᚢ', size: 30 + step * 3 + i }, 0, 0, th(step), 1); ok = glow.rune(ctx, K, 0, 0, th(step), 1) && ok; }
  return ok;
}
// 情境四（畫面不變）：備用圖命中時畫出來的位置與大小和原本一樣——這幀的圖等於上一階那張（不重畫）。
function sameDraw({ glow, ctx }) {
  const K = { g: 'ᚠ', size: 14.4 }, calls = [];
  ctx.drawImage = (c, x, y, w, h) => calls.push([c, x, y, w, h]);
  glow.frame(th(0), 3); glow.rune(ctx, K, 10, 20, th(0), 1);
  glow.frame(th(1), 3); for (let i = 0; i < 3; i++) glow.rune(ctx, { g: 'ᚢ', size: 40 + i }, 0, 0, th(1), 1); glow.rune(ctx, K, 10, 20, th(1), 1);
  return [calls[0], calls.at(-1)];
}

const checks = {
  async bounded(src) {
    const env = load(src), peaks = await longRun(env), cap = env.api.PREV_MAX; console.log(`存活小圖（每 50 階）${peaks.join('→')}`);
    // 本階最多新畫 BUDGET×10 幀＝30 張＋上一階備用 PREV_MAX 張；24 字×8 字級＝192 種，沒上限時會累到接近 192＋30
    assert.ok(peaks.every(n => n <= cap + 30), `存活小圖 ${peaks.join('→')}（上限 ${cap}＋30）`);
    assert.ok(peaks.at(-1) <= Math.max(...peaks.slice(0, 3)), `第 150 階後仍在增加 ${peaks.join('→')}`);
    assert.ok(cap >= 30 && cap <= 64, `上限 ${cap} 要蓋過一階新畫的量（30）且遠小於 192`);
  },
  keptWhenRedrawn(src) { assert.equal(keptWhenRedrawn(src), true); },
  keptWhenUsed(src) { assert.equal(keptWhenUsed(load(src)), true, '一直在用的備用圖被丟掉了'); },
  sameDraw(src) { const [a, b] = sameDraw(load(src)); assert.ok(a && b && a[0] === b[0], '備用圖沒命中'); assert.deepEqual(b.slice(1), a.slice(1), '同一個字的位置大小變了'); },
};
const MUTANTS = [
  ['不設上限', 'const PREV_MAX = 48;', 'const PREV_MAX = 48; const NO_CAP = 1e9;', 'while (prev.size > PREV_MAX)', 'while (prev.size > NO_CAP)', 'bounded'],
  ['上限 48 → 500', 'const PREV_MAX = 48;', 'const PREV_MAX = 500;', null, null, 'bounded'],
  ['換階不排到最新', 'runes.forEach((v, k) => { prev.delete(k); prev.set(k, v); })', 'runes.forEach((v, k) => { prev.set(k, v); })', null, null, 'keptWhenRedrawn'],
  ['命中不排到最新', '(s = prev.get(key)) !== undefined) { prev.delete(key); prev.set(key, s); }', '(s = prev.get(key)) !== undefined) { }', null, null, 'keptWhenUsed'],
  ['丟最新的', 'prev.delete(prev.keys().next().value)', 'prev.delete([...prev.keys()].at(-1))', null, null, 'keptWhenRedrawn'],
  ['預算用完不用備用圖', '&& (s = prev.get(key)) !== undefined)', '&& (s = undefined) !== undefined)', null, null, 'sameDraw'],
];

test('M20 發光小圖：上一階備用圖有上限、丟最久沒用的；備用圖命中時畫法不變', { timeout: 120000 }, async () => {
  for (const [name, fn] of Object.entries(checks)) { await fn(SRC); console.log(`ok ${name}`); }
});
test('M20 變異必須紅', { timeout: 120000 }, async () => {
  const alive = [];
  for (const [name, a, b, c, d, check] of MUTANTS) {
    assert.equal(SRC.split(a).length, 2, `錨點不是恰一次：${name}`);
    let src = SRC.replace(a, b);
    if (c) { assert.equal(src.split(c).length, 2, `錨點不是恰一次：${name}`); src = src.replace(c, d); }
    let red = false; try { await checks[check](src); } catch (error) { red = error instanceof assert.AssertionError; console.log(`KILLED ${name} ← ${error.message.split('\n')[0]}`); }
    if (!red) alive.push(name);
  }
  assert.deepEqual(alive, [], '存活的變異');
});
