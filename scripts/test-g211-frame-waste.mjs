// G8L-211 每格白工（g211-vendor-waste/REPORT.md，併進 FPS-L1 第二階段 B）：打包時替換原廠的幾行，vendor 檔不動（scripts/gen-odin-rbl-bundle.mjs）。
//  第 11 條 damageBox：傷害數字與訊息圖的畫布不再乘 devicePixelRatio（手機 3 倍＝9 倍面積的透明邊），四邊至少留 1 點透明。字在畫面上的大小、位置不變。
//  R-trim（12/24，總表 C17）：也不再補到 2 的次方，每邊留幾點和怪物圖同一條算式（odin-rbl-worker-loads.mjs tightSide）。
//  （第 12 條試過不做，理由寫在 gen-odin-rbl-bundle.mjs damageBox 下面那段註解。）
// 拿原廠真的原始碼切出算框的那一段來跑（改前、改後各一份），不是照抄算式。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DAMAGE_BOX_SWAPS, damageBox, damageBoxFill, quadHorn, quadHornFill } from './gen-odin-rbl-bundle.mjs';
import { tightSide, trimFrame } from '../ops/ro-stack/dashboard/odin-rbl-worker-loads.mjs';

const DASH = new URL('../ops/ro-stack/dashboard/', import.meta.url), read = file => readFileSync(new URL(file, DASH), 'utf8');
const DAMAGE = read('vendor/rbl/Renderer/Effects/Damage.js');
const pot = n => { let p = 1; while (p < n) p *= 2; return p; }, WebGL = { toPowerOfTwo: pot }; // Utils/WebGL.js toPowerOfTwo
const cut = (code, from, to) => { const a = code.indexOf(from), b = code.indexOf(to, a); assert.ok(a >= 0 && b > a, `切不到這一段：${from}`); return code.slice(a, b); };

// ---- 第 11 條 ----
// 預設那一套（Damage.js:36-41 的第 0 套；E:/codex-task-data/ro-client-full 的原檔表頭，g211-fps-layers/tools-b/sprsize.mjs 讀的）：
const DIGITS = [[8, 11], [6, 11], [8, 11], [10, 13], [10, 13], [10, 13], [10, 13], [10, 13], [10, 13], [10, 13]]; // 숫자.spr 第 0～9 張
const MSG = [[49, 16], [67, 16], [112, 18], [70, 60], [27, 24], [38, 8]]; // msg.spr／bluemsg.spr 六張；高 16、16、8 剛好是 2 的次方
// 數字那一張：原廠算框與起點的那一段（Damage.js「Calculate canvas width and height」到建貼圖之前），照原文跑
const numberBox = (code, dpr, frames, PADDING = 2, tight = tightSide) => {
  const body = `${cut(code, '// Calculate canvas width and height', 'if (procCanvas.width !== finalWidth')}${cut(code, '// find where to start to get the image at the center', '// build texture')}`;
  return new Function('g8lTight', 'WebGL', 'dpr', 'numbers', 'numbersData', 'PADDING', `let i, count, frame, width = 0, height = 0;\n${body}\nreturn { box: [finalWidth, finalHeight], at: [start_x, start_y], ink: [width, height] };`)(tight, WebGL, dpr, frames.map((_, k) => k), frames.map(([w, h]) => ({ width: w, height: h })), PADDING);
};
// 訊息圖那一張：框與貼的位置（Damage.js:199-207）
const msgBox = (code, dpr, [w, h], tight = tightSide) => {
  const body = cut(code, 'canvas.width = ', 'skinData.msg[_msgNames[i]] = {').replace('ctx.drawImage(', 'at = [').replace(/\);\s*$/, '];');
  return new Function('g8lTight', 'WebGL', 'dpr', 'source', `const canvas = {}; let at = null;\n${body}\nreturn { box: [canvas.width, canvas.height], at: [at[1], at[2]], ink: [at[3], at[4]] };`)(tight, WebGL, dpr, { width: w, height: h });
};
// 畫的時候整個框當大小、框的正中央對準位置（SpriteRenderer.vs:56-58），所以「字離框中央幾點」相同＝畫面上位置相同；字本身的點數沒變＝大小相同
const offset = r => [r.at[0] + r.ink[0] / 2 - r.box[0] / 2, r.at[1] + r.ink[1] / 2 - r.box[1] / 2];
const margins = r => [r.at[0], r.box[0] - r.at[0] - r.ink[0], r.at[1], r.box[1] - r.at[1] - r.ink[1]];

function numberRules(tight = tightSide) {
  const NEW = damageBoxFill(DAMAGE), numbers = [[1], [4], [1, 1], [3, 4], [9, 9, 9], [1, 0, 0, 0], [8, 8, 8, 8, 8, 8], [1, 2, 3, 4, 5, 6, 7], [1, 1, 1, 1], [0, 2, 0, 2, 0, 2, 0, 2]];
  for (const n of numbers) {
    const frames = n.map(d => DIGITS[d]), now = numberBox(NEW, 3, frames, 2, tight);
    assert.deepEqual(now, numberBox(NEW, 1, frames, 2, tight), `${n.join('')}：和螢幕倍數無關`); asTrimmed(now, n.join(''));
    for (const dpr of [1, 2, 3]) { const was = numberBox(DAMAGE, dpr, frames); assert.deepEqual(offset(now), offset(was), `${n.join('')} 對 ${dpr} 倍：位置`); assert.deepEqual(now.ink, was.ink); }
    const m = margins(now); assert.ok(m[0] >= 1 && m[2] >= 1 && m[3] >= 1, `${n.join('')} 左、上、下至少 1 點：${m}`); assert.ok(m[1] + 2 >= 1, '右邊另有 2 點字距');
    const old3 = numberBox(DAMAGE, 3, frames); assert.ok(now.box[0] * now.box[1] * 4 <= old3.box[0] * old3.box[1], `${n.join('')}：面積至少少四分之三（${old3.box} → ${now.box}）`);
  }
  // 剛好等於 2 的次方的寬與高（別套數字、以後換圖）：改前 1 倍時字貼到框邊，改後一定留邊
  for (const frames of [[[6, 16]], [[14, 16], [14, 16]], [[30, 32]], [[6, 8]], [[62, 64]]]) {
    const now = numberBox(NEW, 3, frames, 2, tight), m = margins(now); assert.ok(m[0] >= 1 && m[2] >= 1 && m[3] >= 1, `${JSON.stringify(frames)}：${m}`); asTrimmed(now, JSON.stringify(frames));
    assert.deepEqual(offset(now), offset(numberBox(DAMAGE, 3, frames)));
  }
  assert.equal(margins(numberBox(DAMAGE, 1, [[6, 16]]))[2], 0, '對照：原文不乘的話，高 16 的字上緣貼邊（所以不能只把倍數改成 1）');
  // 打怪常見的 3、4 位數：比補到 2 的次方小多少（跑過的點少這麼多）
  const small = [[3, 1, 7], [1, 9, 0, 4]].map(n => { const now = numberBox(NEW, 3, n.map(d => DIGITS[d]), 2, tight), [w, h] = now.ink; return now.box[0] * now.box[1] / (pot(w + 2) * pot(h + 2)); }); assert.ok(small[0] < 0.62 && small[1] < 0.8, `3、4 位數的框剩 ${small.map(v => v.toFixed(2))}`);
}
// 和怪物圖的裁邊真的跑出來的一樣大（同一條算式，不是各寫各的）
const asTrimmed = (r, name) => { const [w, h] = r.ink, W = pot(w + 2), H = pot(h + 2), f = trimFrame({ data: new Uint8Array(W * H), width: W, height: H, originalWidth: w, originalHeight: h }); assert.deepEqual(r.box, [f.width, f.height], `${name}：和怪物圖同一套裁法`); };
test('第 11 條 傷害數字：框不再乘螢幕倍數、不補 2 的次方；字離框中央的位置和 3 倍、2 倍、1 倍時都一樣；四邊至少 1 點透明', () => numberRules());
function msgRules(tight = tightSide) {
  const NEW = damageBoxFill(DAMAGE);
  for (const src of [...MSG, [64, 64], [32, 16], [31, 15], [1, 1]]) {
    const now = msgBox(NEW, 3, src, tight), was = msgBox(DAMAGE, 3, src), m = margins(now);
    assert.deepEqual(now, msgBox(NEW, 1, src, tight)); asTrimmed(now, `${src}`); assert.deepEqual(offset(now), offset(was), `${src}`); assert.deepEqual(now.ink, src);
    assert.ok(m.every(v => v >= 1), `${src} 四邊：${m}`);
    if (MSG.includes(src)) assert.ok(now.box[0] * now.box[1] * 2 <= was.box[0] * was.box[1], `${src}：面積至少少一半（${was.box} → ${now.box}）`); // 真的那六張；1×1 這種極端尺寸留邊後反而大一點，不比
  }
  assert.deepEqual(margins(msgBox(DAMAGE, 1, [49, 16])).slice(2), [0, 0], '對照：原文不乘的話，高 16 的那張上下貼邊');
}
test('第 11 條 訊息圖（MISS、爆擊底…）：位置不變、四邊至少 1 點透明（原圖高 16、8 的那幾張也是）', () => msgRules());
for (const [name, tight] of [['沒留透明邊', (w, W) => w + ((W - w) & 1)], ['奇數沒補回來（字會偏半點）', w => w + 2], ['照舊補到 2 的次方', (w, W) => W], ['只留一邊', w => w + 1 + (w & 1)]]) test(`改壞會紅：${name}`, () => { assert.throws(() => { numberRules(tight); msgRules(tight); }, { code: 'ERR_ASSERTION' }); });
test('第 11 條 替換的地方：六處都換到、別的檔不動、錨點對不上就丟錯', () => {
  const out = damageBox.transform(DAMAGE, 'E:/x/ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Damage.js');
  assert.doesNotMatch(out, /toPowerOfTwo\([^)]*\) \* dpr/); assert.equal(out.match(/g8lTight\((source\.width|source\.height|width|height), WebGL\.toPowerOfTwo\(\1 \+ 2\)\)/g)?.length, 6); assert.match(out, /^import \{ tightSide as g8lTight \} from '[./]+\/odin-rbl-worker-loads\.mjs';\n/);
  assert.equal(DAMAGE.match(/\* dpr/g)?.length, 6, '原文乘倍數的就這六處（多了一處要跟著處理）');
  assert.equal(damageBox.transform(DAMAGE, 'E:/x/vendor/rbl/Renderer/EffectManager.js'), null);
  for (const [anchor] of DAMAGE_BOX_SWAPS) assert.throws(() => damageBoxFill(DAMAGE.replace(new RegExp(anchor.source), 'X')), /anchor moved/, String(anchor));
});

test('打包有接上這一條', () => {
  assert.match(readFileSync(new URL('./gen-odin-rbl-bundle.mjs', import.meta.url), 'utf8'), /plugins: \[[^\]]*\bdamageBox\b/);
});

test('角錐特效不再每畫一根就強制送出：只少那一行，接點搬走就丟錯，打包檔裡真的沒有', () => {
  const at = f => new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), raw = readFileSync(at('vendor/rbl/Renderer/Effects/QuadHorn.js'), 'utf8').replaceAll('\r\n', '\n'), out = quadHorn.transform(raw, 'E:/x/vendor/rbl/Renderer/Effects/QuadHorn.js');
  assert.equal(raw.split('gl.flush()').length, 2); assert.equal(out, raw.replace('\t\tgl.flush();\n', '')); assert.throws(() => quadHornFill(out));
  const packed = readFileSync(at('odin-rbl-bundle/odin-rbl-stage.js'), 'utf8'); assert.match(packed, /drawArrays\(\w+\.TRIANGLES,0,12\)/); assert.doesNotMatch(packed, /TRIANGLES,0,12\)[,;]\w+\.flush\(\)/);
});
