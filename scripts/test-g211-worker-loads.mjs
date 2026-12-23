#!/usr/bin/env node
// G8L-211 R41 R2e A：odin-rbl-worker-loads.mjs（新的一次地圖載入關掉上一次的檔案佇列）。用真的 vendor MapLoader（MapFiles 佇列、上限 6），
// 只把它唯一的 import（Core/FileManager.js）換成假的：記下每個要的檔、回呼先扣住，由測試決定何時回。
//   A→B：B 開始後，A 排隊中的檔不再抓（已在路上的照常收尾）；B 自己的檔照常抓、照常回。
//   A→B→A：第二次 A 同名的檔重新抓、拿得到（不吃第一次被丟掉的那份）。
//   打包：gen-odin-rbl-bundle 的 Worker 前置碼接在 ThreadEventHandler.js 前面，產出的 Worker 檔裡有這段。
// 附變異：不關、關到自己、不記最新那次、打包前置碼拿掉。
// g211-fps-main（12/24）：舞台和背景檔要同一份（pairWorker）——真的 vendor Core/Thread.js（打包會換上的那一份）＋假的背景執行緒：配到舊檔重抓一次就開得起來，重抓還是舊的就回載圖失敗，都不會卡死。
// camera-polish 1（刀光）：softTrail／softTrails——近戰武器的刀光圖越暗越透明（下半）。用真的 vendor Sprite.js 編出來的幀。
// camera-polish 2（地圖的邊）：markVoid 記下純黑地磚是第幾張、voidCells（odin-gfx-glsl）算出它在地面圖集的哪一塊——圖集的排法用真的打包進去的 Loaders/Ground.js（groundFill 換過長寬的那一份）parseTiles 核對。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { voidCells } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import { groundFill, pinWorkers, threadFill } from './gen-odin-rbl-bundle.mjs';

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
  assert.match(bundler, /softTrails\(G8lFileManager\);\\nmarkVoid\(G8lMapLoader\);/, 'the worker entry installs markVoid'); assert.match(worker, /\.g211Void=/, 'the built worker marks the void tiles');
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

// ---- 純黑地磚（原廠 BACKSIDE.BMP／BLACK.BMP＝這裡沒有地）
const { default: GND } = await import(dataUrl(groundFill(readFileSync(join(DASH, 'vendor/rbl/Loaders/Ground.js'), 'utf8')).replaceAll("from '../../../", `from '${pathToFileURL(DASH).href}/`).replaceAll("from '../", `from '${pathToFileURL(join(DASH, 'vendor/rbl')).href}/`)));
const next = list => { let k = 0; return () => list[k++]; }, tileUv = (i, n) => { // 原廠算出來的：第 i 張貼圖（共 n 張）的地磚四角在圖集的哪裡
  const t = GND.prototype.parseTiles.call({ fp: { readULong: () => 1, readFloat: next([0, 1, 0, 1, 0, 0, 1, 1]), readUShort: next([i, 0]), readUByte: () => 255 }, textures: { length: n }, textureIndexes: Array.from({ length: n }, (_, k) => k) })[0]; return [1, 2, 3, 4].map(k => [t[`u${k}`], t[`v${k}`]]); };
async function voidRules(loads = LOADS, cells = voidCells) {
  const { markVoid } = await import(dataUrl(`${loads}\n// ${seq++}`)), calls = [], cb = () => {}; class MapLoader { loadGroundTextures(...a) { calls.push([this, ...a]); return 'r'; } } markVoid(MapLoader);
  const m = new MapLoader(), seen = textures => { const ground = { textures }; assert.equal(m.loadGroundTextures('w', ground, cb), 'r'); assert.deepEqual(calls.at(-1), [m, 'w', ground, cb], '原廠照跑、參數照傳'); return ground.g211Void; };
  assert.deepEqual(seen(['\xc7\xca\xb5\xe5\\grass01.bmp', 'BACKSIDE.BMP', '\xb1\xe2\xc5\xb8\\black.bmp', 'backside.bmp ']), [1, 2], '兩種檔名、大小寫、在子資料夾裡都認得，最多記兩張'); assert.deepEqual(seen(['notblack.bmp', 'black01.bmp', 'backside.bmp.jpg', 'x\\grass.bmp']), [], '別的貼圖不算');
  const inside = (r, [u, v]) => u >= r[0] && v >= r[1] && u < r[2] && v < r[3];
  for (const n of [1, 2, 3, 5, 7, 12, 13, 21, 40, 90]) for (const i of new Set([0, 1, n >> 1, n - 1].filter(k => k < n))) { const r = cells([i, n - 1], n); assert.equal(r.length, 8); for (let j = 0; j < n; j++) for (const at of tileUv(j, n)) { assert.equal(inside(r.slice(0, 4), at), j === i, `共 ${n} 張、第 ${j} 張地磚落在第 ${i} 張的框裡？`); assert.equal(inside(r.slice(4), at), j === n - 1, `第二張：共 ${n} 張、第 ${j} 張`); } }
  for (const none of [null, undefined, []]) assert.ok(cells(none, 12).every(v => v === 2), '沒有純黑地磚的圖：框在圖集外，誰都不算');
}
const VOID_MUTANTS = [['只認 backside', '(backside|black)', '(backside)'], ['大寫就漏', '\\.bmp\\s*$/i.test(name) ? [i]', '\\.bmp\\s*$/.test(name) ? [i]'], ['名字裡有就算', '/(^|[\\\\/])(backside', '/(backside'], ['不限兩張', '.slice(0, 2);', ';'], ['沒叫原廠的', 'return load.call(this, world, ground, callback);\n  };\n}\n\n// G8L-211 camera-polish 1', 'return undefined;\n  };\n}\n\n// G8L-211 camera-polish 1']];
const CELL_MUTANTS = [['行列反了', c => (list, n) => { const cols = Math.round(Math.sqrt(n)); return c(list?.map(i => (i % cols) * cols + Math.floor(i / cols)), n); }], ['大一格', c => (list, n) => c(list, n).map((v, k) => (k % 4 > 1 ? v * 1.5 : v))], ['差一張', c => (list, n) => c(list?.map(i => i + 1), n)], ['圖集當成補到 2 的次方', c => (list, n) => { const size = k => (k * 258) / 2 ** Math.ceil(Math.log2(k * 258)), by = [size(Math.round(Math.sqrt(n))), size(Math.ceil(Math.sqrt(n)))]; return c(list, n).map((v, k) => v * by[k % 2]); }]];

// ---- 舞台和背景檔要同一份
const THREAD = threadFill(readFileSync(join(DASH, 'vendor/rbl/Core/Thread.js'), 'utf8')), HERE = 'https://x.test/odin-rbl-bundle/odin-rbl-stage.js?v=1', BUILD = 'g8l-worker-build', later = () => new Promise(resolve => setImmediate(resolve));
async function pairRules(loads = LOADS) {
  const { pairWorker } = await import(dataUrl(`${loads}\n// ${seq++}`)), was = globalThis.Worker;
  class Worker { // 關掉之後，排隊中的訊息也不再送來（HTML 規格 terminate）
    static made = [];
    constructor(url) { Object.assign(this, { url: String(url), got: [], on: {}, dead: false }); Worker.made.push(this); }
    postMessage(msg) { this.got.push(msg); }
    addEventListener(type, fn) { (this.on[type] ??= []).push(fn); }
    terminate() { this.dead = true; }
    say(data) { if (!this.dead) for (const fn of this.on.message) fn({ data }); }
    fail() { for (const fn of this.on.error ?? []) fn({}); }
  }
  const open = async () => { // 舞台開機＋馬上載一張圖（odin-rbl-stage boot、MapRenderer.setMap）
    Worker.made = []; globalThis.Worker = Worker; globalThis.__g8lPair = pairWorker;
    const { default: Thread } = await import(dataUrl(`${swap(THREAD, "import { pairWorker as g8lPairWorker } from '../../../odin-rbl-worker-loads.mjs';", 'const g8lPairWorker = globalThis.__g8lPair;').replaceAll('import.meta.url', JSON.stringify(HERE))}\n// ${seq++}`));
    const ground = [], done = []; Thread.init(); Thread.hook('MAP_GROUND', data => ground.push(data)); Thread.send('SET_HOST', '/ro/'); const uid = Thread.send('LOAD_MAP', 'a.rsw', (...r) => done.push(r));
    return { made: Worker.made, Thread, ground, done, uid };
  };
  const ready = { type: 'THREAD_READY', data: BUILD };
  try {
    { const w = await open(), [a] = w.made; assert.deepEqual(a.got.map(m => m.type), ['SET_HOST', 'LOAD_MAP'], '不等報到就先送，載圖不會變慢');
      a.say(ready); a.say({ type: 'MAP_GROUND', data: 1 }); a.say({ uid: w.uid, arguments: [true] }); w.Thread.send('GET_FILE', 1);
      a.fail(); assert.deepEqual([w.made.length, a.dead, w.ground, w.done, a.got.length], [1, false, [1], [[true]], 3], '同一份：照舊；之後背景檔自己出錯也照舊，不重抓'); }
    for (const old of [{ type: 'THREAD_READY' }, { type: 'THREAD_READY', data: 'deadbeefdeadbeef' }, null]) { // 這次以前的版本（沒有號碼）、別版、根本載不起來
      const w = await open(), [a] = w.made; if (old) a.say(old); else a.fail();
      const b = w.made[1]; assert.ok(a.dead && w.made.length === 2, '舊的關掉、重抓一次'); assert.equal(b.url, `https://x.test/odin-rbl-bundle/ThreadEventHandler.js?v=${BUILD}&again=1`, '換一個沒被快取過的網址');
      assert.deepEqual(b.got, a.got, '之前送過去的照順序再送，編號不變'); a.say({ type: 'MAP_GROUND', data: '舊格式' });
      b.say(ready); b.say({ type: 'MAP_GROUND', data: 1 }); b.say({ uid: w.uid, arguments: [true] }); w.Thread.send('GET_FILE', 1);
      assert.deepEqual([w.ground, w.done, a.got.length, b.got.length], [[1], [[true]], 2, 3], '地圖由新的那一個載完，舊格式的資料沒有進畫面');
    }
    { const w = await open(); w.made[0].say({ type: 'THREAD_READY' }); w.made[1].say({ type: 'THREAD_READY' }); await later();
      assert.ok(w.made[1].dead && w.made.length === 2, '只重抓一次'); assert.deepEqual(w.done, [[false, 'worker build']], '還是舊的：這次載圖回失敗（舞台走地圖準備中）');
      w.Thread.send('LOAD_MAP', 'b.rsw', (...r) => w.done.push(r)); await later(); assert.equal(w.done.length, 2, '之後再載也馬上回失敗，不會一直等'); assert.deepEqual(w.ground, []); }
  } finally { globalThis.Worker = was; }
}
const PAIR_MUTANTS = [
  ['不看號碼', '      if (event.data.data !== build) return wrong();\n', ''],
  ['不重抓', 'if (!again) { again = true;', 'if (again) { again = true;'],
  ['一直重抓', 'if (!again) { again = true;', 'if (!again) {'],
  ['舊的沒關', ' w.terminate();', ''],
  ['還是同一個網址', '&again=1', ''],
  ['送過的沒再送', ' for (const args of held) next.postMessage(...args);', ''],
  ['不回失敗', "if (type === 'LOAD_MAP') queueMicrotask", "if (type === '') queueMicrotask"],
  ['載不起來不管', '() => { if (sent !== null) wrong(); }', '() => {}'],
  ['對上之後還在記', '      sent = null; w.postMessage = direct;\n', '      w.postMessage = direct;\n'],
];
// 打包出來的那幾個檔：號碼＝背景檔自己的內容雜湊，舞台的網址、舞台拿來比的、背景檔報的是同一個
const STAGE = readFileSync(join(DASH, 'odin-rbl-bundle/odin-rbl-stage.js'), 'utf8'), DRONE = readFileSync(join(DASH, 'odin-rbl-bundle/odin-drone-worker.js'), 'utf8'), hash = text => createHash('sha256').update(text).digest('hex').slice(0, 16);
function pinRules(stage = STAGE, worker = WORKER, drone = DRONE) {
  const again = '重產：node scripts/gen-odin-rbl-bundle.mjs --write', v = /new URL\(`ThreadEventHandler\.js\?v=([0-9a-f]{16})`,import\.meta\.url\)/.exec(stage)?.[1];
  assert.ok(v, `背景檔的網址帶版本（${again}）`); assert.equal(worker.split(v).length, 2, again); assert.equal(hash(worker.replace(v, BUILD)), v, `內容一變網址就變（${again}）`);
  assert.ok(stage.includes(`build:\`${v}\``), again); assert.ok(stage.includes(`new URL(\`odin-drone-worker.js?v=${hash(drone)}\`,import.meta.url)`), again); assert.equal((stage + worker).includes(BUILD), false);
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
test('地圖的邊：純黑地磚記得是第幾張；它在圖集的框和原廠算出來的 uv 對得上（真的 Loaders/Ground.js）', async () => { await voidRules(); });
test('舞台配到舊的背景檔：重抓一次就開得起來；還是舊的就回載圖失敗，不會卡死（真的 Core/Thread.js）', async () => { await pairRules(); });
test('打包出來的背景檔網址帶自己的內容雜湊，兩邊號碼一致', () => {
  pinRules(); assert.throws(() => pinRules(STAGE, `${WORKER} `), assert.AssertionError, '背景檔改了、舞台沒重產就紅');
  const files = { 'ThreadEventHandler.js': `a ${BUILD}`, 'odin-drone-worker.js': 'd', 'odin-rbl-stage.js': `x(\`${BUILD}\`),new URL(\`ThreadEventHandler.js\`,import.meta.url),new URL(\`odin-drone-worker.js\`,import.meta.url)` }, out = pinWorkers(files), v = hash(files['ThreadEventHandler.js']);
  assert.deepEqual(out, { 'ThreadEventHandler.js': `a ${v}`, 'odin-rbl-stage.js': `x(\`${v}\`),new URL(\`ThreadEventHandler.js?v=${v}\`,import.meta.url),new URL(\`odin-drone-worker.js?v=${hash('d')}\`,import.meta.url)` });
  for (const name of ['ThreadEventHandler.js', 'odin-rbl-stage.js']) assert.throws(() => pinWorkers({ ...files, [name]: 'x' }), /anchor moved/, '錨點不見就打包失敗');
});
test('mutants', { timeout: 60_000 }, async () => {
  const survived = [];
  for (const [name, from, to] of PAIR_MUTANTS) { try { await pairRules(swap(LOADS, from, to)); survived.push(name); } catch (error) { if (!(error instanceof assert.AssertionError || error instanceof TypeError)) survived.push(`${name} (${error.message})`); } }
  for (const [name, from, to] of VOID_MUTANTS) { try { await voidRules(swap(LOADS, from, to)); survived.push(name); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push(`${name} (${error.message})`); } }
  for (const [name, wrap] of CELL_MUTANTS) { try { await voidRules(LOADS, wrap(voidCells)); survived.push(name); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push(`${name} (${error.message})`); } }
  for (const [name, from, to] of TRAIL_MUTANTS) { try { await trailRules(swap(LOADS, from, to)); survived.push(name); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push(`${name} (${error.message})`); } }
  try { bundleRules(swap(BUNDLER, '\\nsoftTrails(G8lFileManager);', '')); survived.push('soft trails not wired'); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push('soft trails not wired (error)'); }
  for (const [name, from, to] of MUTANTS) { try { await rules(swap(LOADS, from, to)); survived.push(name); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push(`${name} (${error.message})`); } }
  try { bundleRules(swap(BUNDLER, 'plugins: () => [workerLoads], ', ''), WORKER); survived.push('bundler prelude dropped'); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push('bundler prelude dropped (error)'); }
  console.log(`worker-loads mutants: ${MUTANTS.length + TRAIL_MUTANTS.length + VOID_MUTANTS.length + CELL_MUTANTS.length + PAIR_MUTANTS.length + 2}, survived ${survived.length}`);
  assert.deepEqual(survived, []);
});
