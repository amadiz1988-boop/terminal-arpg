#!/usr/bin/env node
// G8L-211 R41 R2e A：odin-rbl-worker-loads.mjs（新的一次地圖載入關掉上一次的檔案佇列）。用真的 vendor MapLoader（MapFiles 佇列、上限 6），
// 只把它唯一的 import（Core/FileManager.js）換成假的：記下每個要的檔、回呼先扣住，由測試決定何時回。
//   A→B：B 開始後，A 排隊中的檔不再抓（已在路上的照常收尾）；B 自己的檔照常抓、照常回。
//   A→B→A：第二次 A 同名的檔重新抓、拿得到（不吃第一次被丟掉的那份）。
//   打包：gen-odin-rbl-bundle 的 Worker 前置碼接在 ThreadEventHandler.js 前面，產出的 Worker 檔裡有這段。
// 附變異：不關、關到自己、不記最新那次、打包前置碼拿掉。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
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
}

const MUTANTS = [
  ['no close', 'if (current && current !== this) current.requests?.close();', ''],
  ['closes itself', 'if (current && current !== this) current.requests?.close();', 'this.requests?.close();'],
  ['latest not kept', '    current = this;\n', '    current ??= this;\n'],
];

test('a new map load stops the previous one\'s queue; the new one and a quick return load whole (real MapLoader)', { timeout: 30_000 }, async () => { await rules(); });
test('the bundled worker carries the prelude', () => { bundleRules(); });
test('mutants', { timeout: 60_000 }, async () => {
  const survived = [];
  for (const [name, from, to] of MUTANTS) { try { await rules(swap(LOADS, from, to)); survived.push(name); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push(`${name} (${error.message})`); } }
  try { bundleRules(swap(BUNDLER, 'plugins: () => [workerLoads], ', ''), WORKER); survived.push('bundler prelude dropped'); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push('bundler prelude dropped (error)'); }
  console.log(`worker-loads mutants: ${MUTANTS.length + 1}, survived ${survived.length}`);
  assert.deepEqual(survived, []);
});
