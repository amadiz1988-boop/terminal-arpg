#!/usr/bin/env node
// G8L-211 R41 R2e A：odin-rbl-worker-loads.mjs（新的一次地圖載入關掉上一次的檔案佇列）。用真的 vendor MapLoader（MapFiles 佇列、上限 6），
// 只把它唯一的 import（Core/FileManager.js）換成假的：記下每個要的檔、回呼先扣住，由測試決定何時回。
//   A→B：B 開始後，A 排隊中的檔不再抓（已在路上的照常收尾）；B 自己的檔照常抓、照常回。
//   A→B→A：第二次 A 同名的檔重新抓、拿得到（不吃第一次被丟掉的那份）。
//   打包：gen-odin-rbl-bundle 的 Worker 前置碼接在 ThreadEventHandler.js 前面，產出的 Worker 檔裡有這段。
// 附變異：不關、關到自己、不記最新那次、打包前置碼拿掉。
// camera-polish 1（刀光）：softTrail／softTrails——近戰武器的刀光圖越暗越透明（下半）。用真的 vendor Sprite.js 編出來的幀。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const repo = resolve(import.meta.dirname, '..'), DASH = join(repo, 'ops/ro-stack/dashboard');
const LOADS = readFileSync(join(DASH, 'odin-rbl-worker-loads.mjs'), 'utf8');
const MAPLOADER = readFileSync(join(DASH, 'vendor/rbl/Loaders/MapLoader.js'), 'utf8');
const BUNDLER = readFileSync(join(repo, 'scripts/gen-odin-rbl-bundle.mjs'), 'utf8');
const WORKER = readFileSync(join(DASH, 'odin-rbl-bundle/ThreadEventHandler.js'), 'utf8');
const swap = (source, from, to) => { assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return source.replace(from, () => to); };
const dataUrl = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;

let seq = 0;
async function world(loads = LOADS) {
  const asked = [], held = [];
  globalThis.__g8lFakeFiles = { filesAlias: {}, load(name, done) { asked.push(name); held.push({ name, done }); } };
  const source = swap(MAPLOADER, "import FileManager from '../Core/FileManager.js';", 'const FileManager = globalThis.__g8lFakeFiles;') + `\n// ${seq++}`;
  const { default: MapLoader } = await import(dataUrl(source));
  const { oneLoadAtATime } = await import(dataUrl(`${loads}\n// ${seq++}`));
  oneLoadAtATime(MapLoader);
  const answer = name => { const i = held.findIndex(h => h.name === name); assert.notEqual(i, -1, `no request for ${name}`); const [h] = held.splice(i, 1); h.done(`blob:${name}#${seq++}`); };
  const open = name => { const map = new MapLoader(); // 同 ThreadEventHandler.js LOAD_MAP：new MapLoader() 再 load
    map.onprogress = () => {}; map.onload = () => {}; map.ondata = () => {}; map.load(name); return map; };
  return { asked, held, answer, open };
}
const tex = i => `data\\texture\\t${i}.bmp`;

async function rules(loads = LOADS) {
  const w = await world(loads);
  const a = w.open('a.rsw');
  assert.deepEqual(w.asked, ['data\\a.rsw'], 'A asks its world first');
  for (let i = 0; i < 20; i++) a.requests.request(tex(i)); // A 的貼圖排隊：上限 6，同時在路上 6 個，其餘 14 個排隊
  assert.equal(w.asked.filter(n => n.includes('texture')).length, 6);
  const b = w.open('b.rsw'); // 傳送：B 開始
  assert.equal(w.asked.at(-1), 'data\\b.rsw', 'B asks its world');
  for (let i = 0; i < 6; i++) w.answer(tex(i)); // A 在路上的 6 個照常回來
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(w.asked.filter(n => n.includes('texture')).length, 6, 'A→B: A asks nothing more once B has started');
  const got = b.requests.request(tex(30)); // B 自己的檔照常抓、照常回
  assert.equal(w.asked.at(-1), tex(30), 'B asks its own files');
  w.answer(tex(30)); assert.match(await got, /^blob:/, 'B gets its file');
  const again = w.open('a.rsw'); // 很快又回 A
  const back = again.requests.request(tex(10)); // 第一次 A 被丟掉的檔
  assert.equal(w.asked.at(-1), tex(10), 'A→B→A: the file is asked again');
  w.answer(tex(10)); assert.match(await back, /^blob:/, 'A→B→A: the map gets its file');
  const late = b.requests.request(tex(40)); // B 已被第二次 A 取代：不再抓
  assert.equal(w.asked.includes(tex(40)), false, 'B stops once A is back');
  assert.equal(await Promise.race([late, new Promise(resolve => setTimeout(() => resolve('pending'), 20))]), null, 'a stopped load gets nothing');
}

function bundleRules(bundler = BUNDLER, worker = WORKER) {
  assert.match(bundler, /worker: \{ format: 'es', plugins: \(\) => \[workerLoads\]/, 'the worker build has the prelude');
  assert.match(bundler, /oneLoadAtATime\(G8lMapLoader\)/);
  assert.match(worker, /\.requests\?\.close\(\)/, 'the built worker carries it (regenerate: node scripts/gen-odin-rbl-bundle.mjs --write)');
  assert.match(bundler, /trimLooks\(G8lFileManager\);\\nsoftTrails\(G8lFileManager\);/, 'the worker entry installs softTrails'); assert.match(worker, /\.rgba_index=0/, 'the built worker carries the soft trails');
}

// ---- 刀光：合成一張索引圖（版本 2.1），調色盤是 8 階灰紫色（最亮的亮度 top），畫面由亮到暗，0 號透明；另帶一幀 RGBA。
globalThis.self ??= globalThis;
const { default: SPR } = await import(pathToFileURL(join(DASH, 'vendor/rbl/Loaders/Sprite.js')).href);
function trail(top) {
  const pal = new Uint8Array(1024), w = 9, h = 5, raw = [];
  for (let i = 1; i <= 8; i++) pal.set([top * i / 8, top * i / 8, top * i / 8, 0], i * 4);
  pal.set([255, 255, 255, 0], 200 * 4); // 沒有用到的顏色：不准拿來當「最亮」
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = x === 0 ? 0 : 9 - x; if (v) raw.push(v); else raw.push(0, 1); } // RLE：0 後面跟長度
  const u16 = (...n) => new Uint8Array(new Uint16Array(n).buffer);
  return new SPR(new Uint8Array(Buffer.concat([Uint8Array.from([0x53, 0x50, 1, 2]), u16(1, 1), u16(w, h, raw.length), Uint8Array.from(raw), u16(2, 1), Uint8Array.from([255, 10, 20, 30, 255, 40, 50, 60]), pal])).buffer).compile();
}
const NAME = { 검: '\xb0\xcb', 도끼: '\xb5\xb5\xb3\xa2', 단검: '\xb4\xdc\xb0\xcb', 너클: '\xb3\xca\xc5\xac', 클럽: '\xc5\xac\xb7\xb4', 권총: '\xb1\xc7\xc3\xd1', 기관총: '\xb1\xe2\xb0\xfc\xc3\xd1' }, fileOf = (w, sep = '/') => ['data', 'sprite', '\xc0\xce\xb0\xa3\xc1\xb7', 'x', `x_\xb3\xb2_${NAME[w]}_\xb0\xcb\xb1\xa4.spr`].join(sep);
async function trailRules(loads = LOADS) {
  const { softTrail, softTrails } = await import(dataUrl(`${loads}\n// ${seq++}`));
  for (const top of [255, 206, 143]) { // 劍、槌、拳套最亮的顏色（tools 盤點 464 檔）：都以自己最亮的為準
    const was = trail(top), spr = softTrail(trail(top)), f = spr.frames[0], a0 = was.frames[0];
    assert.deepEqual([f.type, f.width, f.height, f.originalWidth, f.originalHeight, spr.frames.length, spr.rgba_index, spr.old_rgba_index], [1, a0.width, a0.height, a0.originalWidth, a0.originalHeight, 2, 0, 1], '形狀、幀數不變，改成 RGBA 幀');
    assert.equal(f.data.length, f.width * f.height * 4); assert.equal(f.data.byteOffset, 0, 'fillImageData 從 buffer 開頭讀');
    assert.deepEqual([...spr.frames[1].data], [...was.frames[1].data], '本來就是 RGBA 的幀不動');
    const row = []; for (let k = 0; k < a0.data.length; k++) { const i = a0.data[k], px = f.data.subarray(k * 4, k * 4 + 4); if (!i) assert.equal(px[3], 0, '透明的還是透明'); else row[i] = [...px]; }
    assert.ok(row[8][3] >= 214 && row[8][3] <= 216, `top ${top}：最亮的地方幾乎不透明（${row[8][3]}）`);
    for (let i = 2; i <= 8; i++) assert.ok(row[i][3] >= row[i - 1][3] && row[i][0] > row[i - 1][0], '越暗越透明'); assert.ok(row[4][3] > 40 && row[4][3] < 90 && row[1][3] === 0, `一半亮的 ${row[4][3]}、最暗的 ${row[1][3]}`);
    for (const px of row.filter(Boolean)) assert.ok(px[0] >= 128 && Math.abs(px[0] - px[1]) <= 1, '顏色往白靠一半'); assert.equal(row[8][0], 255);
  }
  const asked = [], FM = { load(name, cb, args) { asked.push(args); cb(name.includes('gone') ? null : trail(255), name.includes('gone') ? 'err' : undefined); } }; softTrails(FM);
  const soft = name => { let type = null; FM.load(name, r => { type = r.frames[0].type; }, { keep: 1 }); return type === 1; };
  for (const w of ['검', '도끼', '단검', '너클', '클럽']) for (const sep of ['/', '\\']) assert.equal(soft(fileOf(w, sep)), true, `${w}：近戰武器同一條規則`);
  for (const name of [fileOf('권총'), fileOf('기관총'), fileOf('검').replace('_\xb0\xcb\xb1\xa4', ''), 'data/sprite/npc/x.spr']) assert.equal(soft(name), false, '槍口火光、武器本身、別的圖照原圖');
  assert.deepEqual(asked.at(-1), { keep: 1 }, '參數照傳');
  let got = null; FM.load(`gone${fileOf('검')}`, (r, e) => { got = [r, e]; }); assert.deepEqual(got, [null, 'err'], '讀不到：錯誤照傳');
  for (const odd of [null, undefined, {}, { frames: [] }, { frames: [{ type: 0, data: new Uint8Array(1) }] }]) assert.equal(softTrail(odd), odd);
}

const TRAIL_MUTANTS = [
  ['不以自己最亮的為準', 'const lut = new Uint8Array(1024), k = 255 / top;', 'const lut = new Uint8Array(1024), k = 1;'],
  ['沒用到的顏色也算最亮', 'if (used[i]) top = Math.max(top, lum(i));', 'top = Math.max(top, lum(i));'],
  ['不靠白', '128 + Math.min(255, pal[i * 4 + c] * k) / 2', 'Math.min(255, pal[i * 4 + c] * k)'],
  ['整張一樣透明', '** 1.4], i * 4);', '** 0], i * 4);'],
  ['還當索引圖用調色盤', 'spr.rgba_index = 0;', ''],
  ['沒標成 RGBA 幀', 'f.type = 1; }', '}'],
  ['RGBA 幀也換', '.filter(f => f.type === 0) : [];', ' : [];'],
  ['槍口火光也洗白', ' && !MUZZLE.test(filename);', ';'],
  ['只認正斜線的劍', "TRAIL_PATH = /_\\xb0\\xcb\\xb1\\xa4\\.spr\\s*$/i", "TRAIL_PATH = /\\/x_\\xb3\\xb2_\\xb0\\xcb_\\xb0\\xcb\\xb1\\xa4\\.spr\\s*$/i"],
  ['錯誤吃掉', 'callback(softTrail(result), error)', 'callback(softTrail(result))'],
];

const MUTANTS = [
  ['no close', 'if (current && current !== this) current.requests?.close();', ''],
  ['closes itself', 'if (current && current !== this) current.requests?.close();', 'this.requests?.close();'],
  ['latest not kept', '    current = this;\n', '    current ??= this;\n'],
];

test('a new map load stops the previous one\'s queue; the new one and a quick return load whole (real MapLoader)', { timeout: 30_000 }, async () => { await rules(); });
test('the bundled worker carries the prelude', () => { bundleRules(); });
test('刀光：近戰武器的刀光圖越暗越透明，槍口火光不動（真的 Sprite.compile）', { timeout: 30_000 }, async () => { await trailRules(); });
test('mutants', { timeout: 60_000 }, async () => {
  const survived = [];
  for (const [name, from, to] of TRAIL_MUTANTS) { try { await trailRules(swap(LOADS, from, to)); survived.push(name); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push(`${name} (${error.message})`); } }
  try { bundleRules(swap(BUNDLER, '\\nsoftTrails(G8lFileManager);', '')); survived.push('soft trails not wired'); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push('soft trails not wired (error)'); }
  for (const [name, from, to] of MUTANTS) { try { await rules(swap(LOADS, from, to)); survived.push(name); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push(`${name} (${error.message})`); } }
  try { bundleRules(swap(BUNDLER, 'plugins: () => [workerLoads], ', ''), WORKER); survived.push('bundler prelude dropped'); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push('bundler prelude dropped (error)'); }
  console.log(`worker-loads mutants: ${MUTANTS.length + TRAIL_MUTANTS.length + 2}, survived ${survived.length}`);
  assert.deepEqual(survived, []);
});
