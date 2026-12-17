#!/usr/bin/env node
// G8L-211 M44：odin-rbl-worker-loads.mjs trimFrame／potView／trimLooks＋gen-odin-rbl-bundle 的 EntityRender 錨點（entityPotFill）。
//   裁切：真的 vendor Sprite.js compile 出來的幀（合成 .spr：寬高奇偶都有、剛好 2 的次方、1×1；索引與 RGBA），裁後
//     - 每個非透明 texel 在四邊形裡的位置和原本一樣：原本的內容中心偏移 (L-R)/2 不變（L、R＝左右空白），上下同理；
//     - 原本有空白的一側留 1 px 透明，原本沒有的不加；寬高＝原尺寸＋留下的邊；
//     - potView(裁後) 逐位元組＝原本那幀（合成畫布、2D 路徑拿到的和原本一樣）；再裁一次不變。
//   trimLooks：只裁怪物、NPC 資料夾（同 B 的 SMOOTH_PATH）；玩家、特效（傷害數字用幀寬排字距）不動。
//   打包：EntityRender 四處錨點換成原本尺寸算（光暈比例、bodyHeight 的值和原本相同）；Worker 前置碼接 trimLooks。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const repo = resolve(import.meta.dirname, '..'), DASH = join(repo, 'ops/ro-stack/dashboard');
const LOADS = readFileSync(join(DASH, 'odin-rbl-worker-loads.mjs'), 'utf8');
const BUNDLER = readFileSync(join(repo, 'scripts/gen-odin-rbl-bundle.mjs'), 'utf8');
const ENTITY = readFileSync(join(DASH, 'vendor/rbl/Renderer/Entity/EntityRender.js'), 'utf8');
const WORKER = readFileSync(join(DASH, 'odin-rbl-bundle/ThreadEventHandler.js'), 'utf8');
const STAGE = readFileSync(join(DASH, 'odin-rbl-bundle/odin-rbl-stage.js'), 'utf8');
globalThis.self ??= globalThis;
const { default: SPR } = await import(pathToFileURL(join(DASH, 'vendor/rbl/Loaders/Sprite.js')).href);
const swap = (source, from, to) => { assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return source.replace(from, () => to); };
let seq = 0;
const loadsModule = (src = LOADS) => import(`data:text/javascript;base64,${Buffer.from(`${src}\n// ${seq++}`).toString('base64')}`);

// 合成 .spr（版本 2.1：索引幀＋RGBA 幀＋調色盤）；索引值 1..9，RGBA 為 ABGR、全不透明
const SIZES = [[1, 1], [2, 2], [3, 5], [7, 4], [8, 8], [9, 17], [16, 3], [33, 31], [64, 64], [65, 2]];
function makeSpr() {
  const pal = new Uint8Array(1024); for (let i = 0; i < 256; i++) pal.set([i, 255 - i, (i * 7) & 255, 0], i * 4);
  const parts = [Uint8Array.from([0x53, 0x50, 1, 2]), new Uint8Array(new Uint16Array([SIZES.length, SIZES.length]).buffer)];
  for (const [w, h] of SIZES) { // 索引幀以 RLE 存（2.1）：無 0 值，直接寫
    const raw = Uint8Array.from({ length: w * h }, (_, i) => 1 + (i % 9));
    parts.push(new Uint8Array(new Uint16Array([w, h, raw.length]).buffer), raw);
  }
  for (const [w, h] of SIZES) parts.push(new Uint8Array(new Uint16Array([w, h]).buffer), Uint8Array.from({ length: w * h * 4 }, (_, i) => (i % 4 === 0 ? 255 : (i * 13) & 255)));
  parts.push(pal);
  return Buffer.concat(parts);
}
const compiled = () => new SPR(new Uint8Array(makeSpr()).buffer).compile();

// 幀內容在「四邊形中心為原點」的座標裡：非 0 texel 的 (x - W/2, y - H/2) → 值
function placed(f) {
  const px = f.data.length / (f.width * f.height), m = new Map();
  for (let y = 0; y < f.height; y++) for (let x = 0; x < f.width; x++) {
    const v = Array.from(f.data.subarray((y * f.width + x) * px, (y * f.width + x + 1) * px));
    if (v.some(Boolean)) m.set(`${x - f.width / 2},${y - f.height / 2}`, v.join('.'));
  }
  return m;
}

async function trimRules(src = LOADS) {
  const { trimFrame, potView } = await loadsModule(src);
  const pot = compiled(), mine = compiled();
  mine.frames.forEach(trimFrame);
  assert.equal(pot.frames.length, SIZES.length * 2);
  let saved = 0;
  for (let i = 0; i < pot.frames.length; i++) {
    const a = pot.frames[i], b = mine.frames[i], [w, h] = [a.originalWidth, a.originalHeight], px = a.type ? 4 : 1;
    const L = (a.width - w) >> 1, R = a.width - w - L, T = (a.height - h) >> 1, B = a.height - h - T;
    assert.equal(b.width, w + Math.min(L, 1) + Math.min(L, 1) + (R - L), `${w}x${h}: width keeps 1 px where there was a margin, and the odd pixel on its side`);
    assert.equal(b.height, h + Math.min(T, 1) + Math.min(T, 1) + (B - T), `${w}x${h}: height`);
    assert.equal(b.data.length, b.width * b.height * px);
    assert.deepEqual(placed(b), placed(a), `${w}x${h} (${a.type ? 'RGBA' : 'index'}): every texel at the same place from the quad's centre`);
    assert.equal(b.g211PotWidth, a.width); assert.equal(b.g211PotHeight, a.height);
    const v = potView(b, true);
    assert.equal(v.width, a.width); assert.equal(v.height, a.height);
    assert.ok(Buffer.from(v.data.buffer, v.data.byteOffset, v.data.byteLength).equals(Buffer.from(a.data.buffer, a.data.byteOffset, a.data.byteLength)), `${w}x${h}: potView gives back the frame as it was`);
    assert.equal(potView(b, true), v, 'one view per frame'); assert.equal(potView(b, false), b, 'not needed: the trimmed frame');
    const again = { ...b }; trimFrame(again); assert.equal(again.data, b.data, 'trimmed once only');
    saved += a.data.length - b.data.length;
  }
  assert.ok(saved > 0);
  for (const odd of [null, undefined, 0, '', false, {}, { width: 4, height: 4, originalWidth: 0, originalHeight: 0, data: new Uint8Array(16) }]) assert.equal(trimFrame(odd), odd);
}

async function lookRules(src = LOADS) {
  const { trimLooks, SMOOTH_PATH } = await loadsModule(src);
  const asked = [], FM = { load(name, cb) { asked.push(name); cb(compiled()); } };
  trimLooks(FM);
  const got = {};
  for (const name of ['data\\sprite\\\xb8\xf3\xbd\xba\xc5\xcd\\poring.spr', 'data\\sprite\\npc\\4_f_kafra1.spr', 'data\\sprite\\\xc0\xce\xb0\xa3\xc1\xb7\\body.spr', 'data\\sprite\\\xc0\xcc\xc6\xd1\xc6\xae\\NewNumber.spr', 'data\\sprite\\\xb8\xf3\xbd\xba\xc5\xcd\\poring.act'])
    FM.load(name, r => { got[name] = r; });
  const trimmed = name => got[name].frames.some(f => f.g211PotWidth);
  assert.ok(SMOOTH_PATH.test('data\\sprite\\npc\\x.spr'));
  assert.equal(trimmed('data\\sprite\\\xb8\xf3\xbd\xba\xc5\xcd\\poring.spr'), true, 'monster sprites are trimmed');
  assert.equal(trimmed('data\\sprite\\npc\\4_f_kafra1.spr'), true, 'npc sprites are trimmed');
  assert.equal(trimmed('data\\sprite\\\xc0\xce\xb0\xa3\xc1\xb7\\body.spr'), false, 'player bodies are not (they go through EntityComposer)');
  assert.equal(trimmed('data\\sprite\\\xc0\xcc\xc6\xd1\xc6\xae\\NewNumber.spr'), false, 'effects are not (Damage lays digits out by frame width)');
  assert.equal(trimmed('data\\sprite\\\xb8\xf3\xbd\xba\xc5\xcd\\poring.act'), false, 'only .spr');
}

function bundleRules(bundler = BUNDLER, worker = WORKER, stage = STAGE) {
  assert.match(bundler, /indexedLooks\(G8lFileManager\);\\ntrimLooks\(G8lFileManager\);/, 'the worker entry installs trimLooks after indexedLooks');
  assert.match(bundler, /plugins: \[composerCanvas, damageMsgCanvas, spriteRestore, entityPot\]/);
  assert.match(worker, /\.g211PotWidth=/, 'regenerate: node scripts/gen-odin-rbl-bundle.mjs --write');
  assert.match(stage, /bodyHeight=\w+\.g211PotHeight\?\w+\.g211PotHeight\*\(\w+\.scale\[1\]\*\w+\):\w+/);
}

// 光暈、bodyHeight：轉換後的式子用原本尺寸，值與原本完全相同（同一個運算順序）
async function entityRules(bundler = BUNDLER) {
  const { entityPotFill } = await import(`data:text/javascript;base64,${Buffer.from(`${bundler.slice(bundler.indexOf('export const ENTITY_POT_SWAPS'), bundler.indexOf('export const entityPot ='))}\n// ${seq++}`).toString('base64')}`);
  const out = entityPotFill(ENTITY);
  assert.match(out, /^import \{ potView as g8lPotView \} from '\.\.\/\.\.\/\.\.\/\.\.\/odin-rbl-worker-loads\.mjs';/);
  assert.match(out, /const frame = g8lPotView\(spr\.frames\[index\], EntityComposer\.active \|\| SpriteRenderer\.is2D\);\s*let width = frame\.width;/);
  const glowW = /layer\.scale\[0\] = oldX \* \(1 \+ \(2 \* pad\) \/ Math\.abs\(\(frame\.g211PotWidth \?\? frame\.width\) \* oldX \* files\.size \|\| 1\)\);/;
  const glowH = /layer\.scale\[1\] = oldY \* \(1 \+ \(2 \* pad\) \/ Math\.abs\(\(frame\.g211PotHeight \?\? frame\.height\) \* oldY \* files\.size \|\| 1\)\);/;
  assert.match(out, glowW); assert.match(out, glowH);
  assert.match(out, /this\.bodyHeight = frame\.g211PotHeight \? frame\.g211PotHeight \* \(layer\.scale\[1\] \* size\) : height;/);
  for (const [H, scale, size] of [[64, 1, 1], [128, 1.3, 0.75], [32, -1, 2.6], [256, 0.1, 1 / 3]]) {
    let height = H; height *= scale * size; // 原本：EntityRender.js:1097、:1101
    assert.equal(H * (scale * size), height, 'bodyHeight from the original size is the same value');
  }
  assert.throws(() => entityPotFill(ENTITY.replace('this.bodyHeight = height;', '')), /anchor moved/);
}

const MUTANTS = [
  ['keeps no margin', 'l = Math.min(L, 1), t = Math.min(T, 1)', 'l = 0, t = 0'],
  ['odd pixel dropped', 'const nw = w + l + l + (W - w - L - L), nh = h + t + t + (H - h - T - T)', 'const nw = w + l + l, nh = h + t + t'],
  ['not marked', 'f.g211PotWidth = W; f.g211PotHeight = H;', ''],
  ['view not cached', '    potViews.set(f, v);\n', ''],
  ['view ignores need', 'if (!need || !f?.g211PotWidth', 'if (!f?.g211PotWidth'],
  ['every sprite trimmed', "if (typeof filename !== 'string' || !/\\.spr\\s*$/i.test(filename) || !SMOOTH_PATH.test(filename.trim())) return load.call(this, filename, callback, args);\n    return load.call(this, filename, (result, error) => { result?.frames?.forEach(trimFrame);", "if (typeof filename !== 'string') return load.call(this, filename, callback, args);\n    return load.call(this, filename, (result, error) => { result?.frames?.forEach(trimFrame);"],
];

test('M44 trimmed frames: same texels at the same place, 1 px margin kept, potView gives the frame back (real Sprite.compile)', { timeout: 30_000 }, async () => { await trimRules(); });
test('M44 only monster and NPC sprites are trimmed', { timeout: 30_000 }, async () => { await lookRules(); });
test('M44 EntityRender uses the original size for glow and bodyHeight; composer/2D get potView', { timeout: 30_000 }, async () => { await entityRules(); });
test('M44 the bundles carry it', () => { bundleRules(); });
test('mutants', { timeout: 60_000 }, async () => {
  const survived = [];
  for (const [name, from, to] of MUTANTS) {
    const src = swap(LOADS, from, to);
    try { await trimRules(src); await lookRules(src); survived.push(name); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push(`${name} (${error.message})`); }
  }
  for (const [name, b] of [['glow width anchor', swap(BUNDLER, "'Math.abs((frame.g211PotWidth ?? frame.width) * oldX * files.size || 1)'", "'Math.abs(frame.width * oldX * files.size || 1)'")],
    ['bodyHeight anchor', swap(BUNDLER, "'this.bodyHeight = frame.g211PotHeight ? frame.g211PotHeight * (layer.scale[1] * size) : height;'", "'this.bodyHeight = height;'")]]) {
    try { await entityRules(b); survived.push(name); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push(`${name} (${error.message})`); }
  }
  try { bundleRules(swap(BUNDLER, '\\ntrimLooks(G8lFileManager);', '')); survived.push('worker prelude'); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push('worker prelude (error)'); }
  console.log(`sprite-trim mutants: ${MUTANTS.length + 3}, survived ${survived.length}: ${survived.join('; ')}`);
  assert.deepEqual(survived, []);
});
