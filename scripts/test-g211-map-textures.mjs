#!/usr/bin/env node
// G8L-211 場景貼圖包（odin-map-textures.mjs；?tex=new，預設關）的規則，不開瀏覽器。用真的原廠 MapLoader、真的打包替換後的 Map/Ground.js、Map/Models.js，只把抓檔、顯示卡換成假的。
//   背景：有包就不抓原本的圖；沒開、沒有這張圖的包、少一個檔、壞檔、版本不對、名單對不上、包裡少一張、貼圖太大、中途換圖：都照舊抓原本的圖，每張地面與模型貼圖一定拿得到一份能畫的。
//   主執行緒：每一疊、每一層、每個縮小版上傳的正是包裡那一段；放不下的疊各自一張；離圖全部還；上傳完不留資料；沒有包的時候和以前一樣。
//   預載：開著才換清單，不會新舊各抓一次。變異：每個判斷各改壞一次都要紅。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { inspect, isDeepStrictEqual } from 'node:util';
import { Worker } from 'node:worker_threads';
import { gunzipSync, gzipSync } from 'node:zlib';
import { BAKE_ROOT, covers, TEX_PACK, texLimit, texOn, worldUrl } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import { WATERS, texOf, waterFile } from '../ops/ro-stack/dashboard/odin-map-textures.mjs';
import { openingPreloadList, texMedia, waterMedia } from '../ops/ro-stack/dashboard/opening-preload.mjs';
import { CHUNK_SWAPS, groundUploadFill, modelFill } from './gen-odin-rbl-bundle.mjs';
import { animated } from './lib/map-chunks-town.mjs';
import { sheetsOf, writePack } from './lib/odin-map-textures-pack.mjs';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard'), read = f => readFileSync(join(DASH, f), 'utf8'), home = pathToFileURL(DASH).href, T = 'data\\texture\\';
const SRC = { late: read('odin-map-textures-late.mjs'), tex: read('odin-map-textures.mjs'), stacks: read('odin-map-stacks.mjs'), loads: read('odin-rbl-worker-loads.mjs'), preload: read('opening-preload.mjs') };
// 不用 assert.deepEqual：比不過時它會逐個元素畫差異表，記憶體隨長度平方長（8 KB 的 Uint8Array 就 560 MB；12/24 這支因此吃到 31 GB，拖倒整台機器）。這裡只說對不對、印一小段
const same = (got, want, why = '不一樣') => assert.ok(isDeepStrictEqual(got, want), `${why}：拿到 ${inspect(got, { depth: 3, maxArrayLength: 12, maxStringLength: 80, breakLength: Infinity }).slice(0, 500)}`);
// 保險：整支超過 2 GB 就自己結束。另開一條執行緒看，主執行緒卡在同步運算時也攔得到（--max-old-space-size 管不到 Buffer）
new Worker("const { writeSync } = require('node:fs'); setInterval(() => { const mb = process.memoryUsage().rss / 1048576; if (mb > 2048) { writeSync(2, `記憶體 ${Math.round(mb)} MB，超過 2 GB，結束\\n`); process.kill(process.pid, 'SIGKILL'); } }, 100);", { eval: true }).unref();
let seq = 0; const dataUrl = code => `data:text/javascript;base64,${Buffer.from(`${code}\n// ${seq++}`).toString('base64')}`, tick = () => new Promise(ok => setTimeout(ok, 0));

// ---- 樣品包：一個縮小版的一塊 16 bytes 全填同一個號碼，號碼＝(第幾張, 第幾個縮小版)，上傳時看得出是哪一段。大小自己手算：8×8 一塊
const blocks = (w, h, l, b) => Math.ceil(Math.max(1, w >> l) / b) * Math.ceil(Math.max(1, h >> l) / b);
const layer = (name, id, w, h, levels, solid = true, b = 8) => ({ name, solid, w, h, levels, data: Array.from({ length: levels }, (_, l) => Buffer.alloc(blocks(w, h, l, b) * 16, id * 8 + l)) });
const GROUND = ['g\\a.bmp', 'g\\b.bmp', 'g\\c.bmp'], MOVING = ['w\\mill.bmp', 'w\\flag.bmp'].map((n, i) => layer(n, i + 20, 32 << i, 64, 2, i === 0)), MODELS = [...Array.from({ length: 5 }, (_, i) => layer(`m\\big${i}.bmp`, i + 1, 64, 64, 4, i !== 2)), ...Array.from({ length: 2 }, (_, i) => layer(`m\\tall${i}.bmp`, i + 6, 32, 128, 3, false))];
const sheets = list => sheetsOf(list).map(s => ({ ...s, levels: s.layers[0].levels }));
const groundPack = (names = GROUND, w = 1032) => writePack(8, [{ w, h: 516, levels: 3, names, layers: [layer(null, 9, w, 516, 3)] }]), modelPack = (list = MODELS) => writePack(8, sheets(list)), animPack = (list = MOVING) => writePack(8, list.map(l => ({ ...l, layers: [l] })));
const entry = { tex: { v: 1, ground: { file: 'm.g.bin', sha256: 'a'.repeat(64), bytes: 10 }, models: { file: 'm.m.bin', sha256: 'b'.repeat(64), bytes: 20 }, anim: { file: 'm.a.bin', sha256: 'c'.repeat(64), bytes: 5 } } }, MANIFEST = { maps: { m: entry, other: { file: 'x.webp' } } };

// ---- 背景執行緒：真的 MapLoader，跑完一張圖
async function worker(src = SRC, o = {}) {
  const { files, on = 4096, maps } = o, sheet = () => ('manifest' in o ? o.manifest : MANIFEST);
  const asked = [], fetched = [], signals = [], said = [], lows = [], scope = { listeners: [], addEventListener(_, f) { this.listeners.push(f); }, postMessage(msg, moved = []) { said.push({ msg, moved }); } };
  globalThis.__g8lTexFiles = { filesAlias: {}, load(name, done) { asked.push(name); queueMicrotask(() => done(answer(name))); } };
  const answer = name => (name.endsWith('.rsw') ? { files: { gnd: 'm.gnd', gat: 'm.gat' }, models: [], water: { type: o.type ?? 0, level: 0, waveHeight: 0 }, compile() { return { water: this.water }; } } : name.endsWith('.gat') ? { compile: () => ({}) }
    : name.endsWith('.gnd') ? { version: 1.7, textures: [...GROUND], compile: () => ({ textures: [...GROUND], waterVertCount: o.dry ? 0 : 6 }) } : `blob:${name}`);
  const { default: MapLoader } = await import(dataUrl(read('vendor/rbl/Loaders/MapLoader.js').replace("import FileManager from '../Core/FileManager.js';", 'const FileManager = globalThis.__g8lTexFiles;')));
  const { markVoid, oneLoadAtATime, ownedBuffers } = await import(dataUrl(src.loads)), tex = await import(dataUrl(src.tex));
  const fetch = async (url, { signal, cache, priority } = {}) => { if (cache === 'only-if-cached') { await tick(); if (!o.cached?.some(c => url.includes(c))) return new Response('', { status: 504 }); } else { fetched.push(url); if (priority) lows.push(url); } signals.push(signal); await tick(); signal?.throwIfAborted(); if (url === 'index') return sheet() ? Response.json({ maps: Object.fromEntries(Object.keys(sheet().maps).map(m => [m, `${m}.1`])), now: Object.keys(sheet().maps).filter(m => sheet().maps[m].tex?.v !== 2) }) : new Response('', { status: 500 }); if (url.startsWith(`${BAKE_ROOT}m/`)) { if (o.lost) return new Response('', { status: 404 }); return Response.json(sheet().maps[/m\/(.+)\.1\.json$/.exec(url)[1]]); } const b = files[url.split('/').pop().split('?')[0]]; if (b instanceof Error) throw b; return b ? new Response(b) : new Response('', { status: 404 }); };
  oneLoadAtATime(MapLoader); if (o.water) tex.packedWater(scope, MapLoader, fetch); tex.packedTextures(scope, MapLoader, fetch); markVoid(MapLoader); // 同 Worker 入口的先後
  if (on) for (const f of scope.listeners) f({ data: { type: 'G8L_TEX', data: { limit: on, maps, index: 'index', root: BAKE_ROOT } } });
  const open = (name, want = MODELS.map(m => m.name)) => { const map = new MapLoader(), got = {}; map.onprogress = () => {}; map.ondata = (type, d) => { if (type === 'MAP_ANIMATED_MODEL') (got.moving ??= []).push(d); else got[type] = d; }; map._animatedModels = (o.moving ?? []).map(textures => ({ filename: 'a.rsm', textures, instances: [], nodes: [], box: { center: [], max: [], min: [], offset: [], range: [] } })); map.loadModels = () => map.mergeMeshes(want.map(n => ({ texture: T + n, mesh: new Float32Array(27) })), want.length * 27);
    const end = new Promise(ok => { map.onload = done => ok({ done, ...got }); }); map.load(name); return { map, end }; };
  const tell = data => { for (const f of scope.listeners) f({ data: { type: 'G8L_TEX_LATE', data } }); }; return { said, lows, tell, tex, asked, fetched, signals, open, ownedBuffers, textures: () => asked.filter(n => n.startsWith(T) && !/water\d+\.jpg$/.test(n)).map(n => n.slice(T.length)) };
}
const good = () => ({ 'm.g.bin': groundPack(), 'm.m.bin': modelPack(), 'm.a.bin': animPack() });

async function workerRules(src = SRC) {
  const warn = console.warn; console.warn = () => {}; try {
    let w = await worker(src, { files: good() }), r = await w.open('m.rsw').end; assert.ok(r.done, '載完'); same(w.textures(), [], '包裡有的一張都不抓'); assert.equal(w.asked.filter(n => /water\d+\.jpg$/.test(n)).length, 32, '水面照舊');
    same(w.fetched, ['index', '/ro/client/gfx-bake/m/m.1.json', '/ro/client/gfx-bake/m.g.bin?v=aaaaaaaaaaaa', '/ro/client/gfx-bake/m.a.bin?v=cccccccccccc', '/ro/client/gfx-bake/m.m.bin?v=bbbbbbbbbbbb'].toSorted((a, b) => w.fetched.indexOf(a) - w.fetched.indexOf(b)), '索引、自己那一筆、三個檔各一次');
    const G = r.MAP_GROUND, M = r.MAP_MODELS; same(G.textures, GROUND, '幾張地面貼圖照舊（純黑地磚照張數算位置）'); assert.ok(Array.isArray(G.g211Void)); same([G.g8lAtlas.sheets[0].w, G.g8lAtlas.sheets[0].h, G.g8lAtlas.sheets[0].n], [1032, 516, 1]);
    assert.ok(M.infos.every(i => i.texture.g8lTex === M.infos[0].texture.g8lTex), '同一包只送一份'); for (const i of M.infos) { const s = i.texture.g8lTex.sheets[i.texture.sheet], want = MODELS.find(m => T + m.name === i.filename); same([s.w, s.h, s.solid[i.texture.layer]], [want.w, want.h, want.solid ? 1 : 0], i.filename); }
    for (const [type, d] of [['MAP_GROUND', G], ['MAP_MODELS', M]]) assert.ok(w.ownedBuffers({ type, data: d }).includes((d.g8lAtlas ?? d.infos[0].texture.g8lTex).bytes.buffer), `${type}：移轉不複製`); assert.ok(!JSON.stringify([G.g8lAtlas, M.infos[0].texture.g8lTex]).includes('bmp'), '名單不送');
    await w.open('m.rsw').end; assert.equal(w.fetched.filter(u => u === 'index').length, 1, '索引整頁只問一次');
    // 會動的模型：每座各拿自己那幾張、各自一整塊（送出時移轉）；同一張兩座都要就各一份；包裡沒有的、整個檔沒有的：照舊由主執行緒抓
    const [mill, flag] = MOVING.map(m => m.name), two = { moving: [[flag, 'w\\old.bmp'], [mill, flag]] }; w = await worker(src, { files: good(), ...two }); r = await w.open('m.rsw').end;
    same(r.moving.map(d => d.g8lTex.map(p => p && [p.sheets[0].w, p.sheets[0].n, p.sheets[0].at, p.sheets[0].solid, p.bytes[0], p.bytes.at(-1), p.bytes.length === [0, 1].reduce((n, l) => n + blocks(p.sheets[0].w, 64, l, 8) * 16, 0)])), [[[64, 1, 0, [0], 168, 169, true], null], [[32, 1, 0, [1], 160, 161, true], [64, 1, 0, [0], 168, 169, true]]]);
    for (const d of r.moving) assert.equal(w.ownedBuffers({ type: 'MAP_ANIMATED_MODEL', data: d }).length, d.g8lTex.filter(Boolean).length, '移轉不複製'); assert.ok(!w.asked.some(n => n.includes('w\\')), '背景不去抓會動模型的圖'); same(w.ownedBuffers({ type: 'MAP_ANIMATED_MODEL', data: {} }), []);
    w = await worker(src, { files: { ...good(), 'm.a.bin': undefined }, ...two }); r = await w.open('m.rsw').end; assert.ok(r.moving.length === 2 && r.moving.every(d => !d.g8lTex) && r.MAP_GROUND.g8lAtlas && r.MAP_MODELS.infos.every(i => i.texture.g8lTex), '少這個檔：其他照用'); w = await worker(src, { files: good(), on: 0, ...two }); r = await w.open('m.rsw').end; assert.ok(r.moving.every(d => !('g8lTex' in d)), '沒開：和原廠一樣');
    // 任何一種缺：缺的那一半照舊抓原本的圖，另一半照用
    const whole = gunzipSync(good()['m.m.bin']), bad = { 少檔: undefined, 斷線: new Error('net'), 壞檔: Buffer.concat([good()['m.m.bin'].subarray(0, 60), Buffer.from('zz'), good()['m.m.bin'].subarray(62)]), 短一截: gzipSync(whole.subarray(0, -16)), 版本不對: gzipSync(Buffer.from(whole.toString('latin1').replace('"v":1', '"v":2'), 'latin1')), 壓法不認得: writePack(5, sheets(MODELS.map((m, i) => layer(m.name, i + 1, m.w, m.h, m.levels, m.solid, 5)))) };
    for (const [why, file] of Object.entries(bad)) {
      w = await worker(src, { files: { ...good(), 'm.m.bin': file } }); r = await w.open('m.rsw').end; same(w.textures().toSorted(), MODELS.map(m => m.name).toSorted(), `模型${why}：每張各抓一次原本的`); assert.ok(r.MAP_MODELS.infos.every(i => i.texture === `blob:${i.filename}`) && r.MAP_GROUND.g8lAtlas, why);
    }
    w = await worker(src, { files: { ...good(), 'm.g.bin': undefined } }); r = await w.open('m.rsw').end; same(w.textures(), GROUND, '地面少檔：抓原本的'); same([r.MAP_GROUND.textures, !r.MAP_GROUND.g8lAtlas], [GROUND.map(n => `blob:${T}${n}`), true]); assert.ok(r.MAP_MODELS.infos.every(i => i.texture.g8lTex));
    for (const names of [GROUND.toReversed(), GROUND.slice(1), [...GROUND, 'x.bmp']]) { w = await worker(src, { files: { ...good(), 'm.g.bin': groundPack(names) } }); r = await w.open('m.rsw').end; same([w.textures(), !r.MAP_GROUND.g8lAtlas], [GROUND, true], '地面名單對不上（換過客戶端檔）：不用'); }
    w = await worker(src, { files: good(), on: 512 }); r = await w.open('m.rsw').end; same([w.textures(), !r.MAP_GROUND.g8lAtlas], [GROUND, true], '這張顯示卡放不下那麼大的圖集'); assert.ok(r.MAP_MODELS.infos.every(i => i.texture.g8lTex), '模型放得下就照用');
    // 包裡少一張、同名的地面也有：各自拿得到
    w = await worker(src, { files: { ...good(), 'm.m.bin': modelPack([...MODELS.slice(1), layer(GROUND[0], 11, 64, 64, 4)]), 'm.g.bin': undefined } }); r = await w.open('m.rsw', [...MODELS.map(m => m.name), GROUND[0]]).end;
    same(w.textures(), [...GROUND, MODELS[0].name], '只抓包裡沒有的'); same(r.MAP_GROUND.textures, GROUND.map(n => `blob:${T}${n}`), '地面要的是原本的圖，不是模型包的'); same(r.MAP_MODELS.infos.filter(i => !i.texture.g8lTex).map(i => i.texture), [`blob:${T}${MODELS[0].name}`]);
    // 沒開、沒有這張圖的包、清單抓不到：和以前一樣（先要的也照樣先抓）
    for (const [why, o, name] of [['沒開', { on: 0 }, 'm.rsw'], ['這張圖沒有包', {}, 'other.rsw'], ['清單抓不到', { manifest: null }, 'm.rsw'], ['自己那一筆抓不到', { lost: true }, 'm.rsw']]) {
      w = await worker(src, { files: good(), ...o }); r = await w.open(name).end; same(w.textures().toSorted(), [...GROUND, ...MODELS.map(m => m.name)].toSorted(), why); assert.ok(w.asked.indexOf(T + GROUND[0]) < w.asked.findIndex(n => /water\d+\.jpg$/.test(n)), `${why}：地面貼圖照樣先抓`); assert.equal(w.fetched.length, { 沒開: 0, 清單抓不到: 1 }[why] ?? 2); assert.ok(!r.MAP_GROUND.g8lAtlas && r.MAP_MODELS.infos.every(i => typeof i.texture === 'string'));
    }
    // 只給幾張圖用（城鎮質感）：名單上的照用，別的圖連清單都不抓
    w = await worker(src, { files: good(), maps: ['m'] }); r = await w.open('m.rsw').end; assert.ok(r.MAP_GROUND.g8lAtlas, '名單上的'); w = await worker(src, { files: good(), maps: ['other'] }); r = await w.open('m.rsw').end; assert.ok(!r.MAP_GROUND.g8lAtlas, '不在名單上'); assert.equal(w.fetched.length, 0);
    // 清單這次抓不到，下一張圖再問；包抓到一半換圖：前一張停掉（不補抓原本的圖、不送），後一張完整
    const o = { files: good(), manifest: null }; w = await worker(src, o); await w.open('m.rsw').end; o.manifest = MANIFEST; r = await w.open('m.rsw').end; assert.ok(r.MAP_GROUND.g8lAtlas, '清單補問到了');
    const said = []; console.warn = (...a) => said.push(a); w = await worker(src, { files: good() }); const a = w.open('m.rsw'); let first = null; void a.end.then(x => { first = x; }); for (let i = 0; i < 50 && !w.fetched.some(u => u.includes('m.g.bin')); i++) await tick(); r = await w.open('m.rsw').end; await tick(); same(w.signals.filter(Boolean).map(x => x.aborted), [true, true, true, true, false, false, false, false], '前一張抓到一半的停掉（自己那一筆＋三個檔）');
    assert.ok(r.done && r.MAP_GROUND.g8lAtlas && r.MAP_MODELS.infos.every(i => i.texture.g8lTex)); same([first, w.textures(), said], [null, [], []], '前一張不再送、不報錯');
  } finally { console.warn = warn; }
}

// ---- 第二段（tex.v 2）：進圖照舊載原本的圖；要的時候一次抓一種；下次包都在快取裡才直接用
async function lateWorkerRules(src = SRC) {
  const manifest = { maps: { m: { tex: { ...entry.tex, v: 2 } }, h: { tex: { ...entry.tex, v: 2, hold: true } } } }, all = [...GROUND, ...MODELS.map(m => m.name)].toSorted(), old = r => !r.MAP_GROUND.g8lAtlas && r.MAP_MODELS.infos.every(i => typeof i.texture === 'string'), late = async (w, want) => { const n = w.said.length; w.tell(want); for (let i = 0; i < 200 && w.said.length === n; i++) await tick(); return w.said[n]; };
  for (const cached of [undefined, ['m/m.1'], ['m/m.1', 'm.g.bin', 'm.m.bin']]) { const w = await worker(src, { files: good(), manifest, cached }), r = await w.open('m.rsw').end; assert.ok(old(r), '沒來過、快取少一個檔：照舊'); same(w.textures().toSorted(), all); same(w.fetched, ['index'], '進圖時除了索引，一個包都不上網抓'); }
  let w = await worker(src, { files: good(), manifest, cached: ['m/m.1', '.bin'] }), r = await w.open('m.rsw').end; assert.ok(r.MAP_GROUND.g8lAtlas && r.MAP_MODELS.infos.every(i => i.texture.g8lTex), '包都在快取裡：直接用'); same([w.textures(), w.fetched], [[], ['index']], '不抓原本的圖、不上網');
  w = await worker(src, { files: good(), manifest }); await w.open('m.rsw').end; w.said.length = 0; const g = await late(w, { map: 'm', kind: 'ground' }); same([g.msg.type, g.msg.data.map, g.msg.data.kind, g.msg.data.pack.sheets[0].w, g.msg.data.names, g.moved[0] === g.msg.data.pack.bytes.buffer], ['G8L_TEX_LATE', 'm', 'ground', 1032, [GROUND], true]);
  const m = await late(w, { map: 'm', kind: 'models' }); same(m.msg.data.names.flat().toSorted(), MODELS.map(x => x.name).toSorted()); assert.equal(w.lows.length, w.fetched.length - 1, '清單那一筆和包都是低優先序'); assert.ok(!w.fetched.some(u => u.includes('m.a.bin')), '一次只抓要的那一種');
  w = await worker(src, { files: { ...good(), 'm.g.bin': groundPack(GROUND.toReversed()), 'm.m.bin': undefined }, manifest }); await w.open('m.rsw').end; w.said.length = 0; console.warn = () => {}; for (const kind of ['ground', 'models']) same((await late(w, { map: 'm', kind })).msg.data, { map: 'm', kind }, `${kind} 名單對不上、少檔：說沒有`);
  w = await worker(src, { files: good(), manifest }); await w.open('h.rsw').end; w.said.length = 0; same((await late(w, { map: 'h', kind: 'ground' })).msg.data, { map: 'h', kind: 'ground', hold: true }); assert.equal(w.fetched.filter(u => u.includes('.bin')).length, 3, '只抓進快取'); assert.equal(w.lows.length, 4, '也是低優先序');
  w = await worker(src, { files: good(), manifest }); await w.open('m.rsw').end; w.said.length = 0; w.tell({ map: 'm', kind: 'models' }); for (let i = 0; i < 50 && !w.fetched.some(u => u.includes('.bin')); i++) await tick(); w.tell(null); for (let i = 0; i < 20; i++) await tick(); same([w.said, w.signals.at(-1).aborted], [[], true], '離圖：停、不送');
}

// ---- 原廠的水面：一種水一個檔，抓得到就不抓那 32 張小圖
const WATER = Array.from({ length: 32 }, (_, i) => layer(`water0${i}`, i, 128, 128, 1, true, 6)), waterPack = () => writePack(6, sheets(WATER)), jpgs = w => w.asked.filter(n => /water\d+\.jpg$/.test(n));
async function waterRules(src = SRC) {
  const warn = console.warn; console.warn = () => {}; try {
    const files = () => ({ ...good(), 'water-v0.bin': waterPack() }), images = r => r.MAP_WORLD.water.images; let w = await worker(src, { files: files(), water: 1 }), r = await w.open('m.rsw').end;
    same(jpgs(w), [], '包拿到了：小圖一張都不抓'); same([images(r).block, images(r).sheets.map(s => [s.w, s.h, s.levels, s.n])], [6, [[128, 128, 1, 32]]]); assert.ok(r.MAP_GROUND.g8lAtlas && r.MAP_MODELS.infos.every(i => i.texture.g8lTex), '這張圖自己的貼圖包照用'); same([r.MAP_GROUND.textures, r.MAP_GROUND.waterVertCount], [GROUND, 6], '地面名單、水面頂點數照舊');
    same(w.fetched.filter(u => u.includes('water')), [waterFile(0, BAKE_ROOT).url], '一個檔抓一次，網址和預載問的一樣');
    w = await worker(src, { files: files(), water: 1 }); r = await w.open('other.rsw').end; same([jpgs(w), w.textures().toSorted(), images(r).sheets.length], [[], [...GROUND, ...MODELS.map(m => m.name)].toSorted(), 1], '沒有貼圖包的地圖也用'); same(r.MAP_GROUND.textures, GROUND.map(n => `blob:${T}${n}`), '地面照舊抓原本的');
    // 抓不到、壞檔：那 32 張照舊，地面貼圖不重抓；沒做過的水種、沒開、沒有水：什麼都不問
    for (const [why, file] of [['少檔', undefined], ['斷線', new Error('net')], ['壞檔', waterPack().subarray(0, 200)]]) for (const name of ['m.rsw', 'other.rsw']) { w = await worker(src, { files: { ...good(), 'water-v0.bin': file }, water: 1 }); r = await w.open(name).end; same(images(r), jpgs(w).map(n => `blob:${n}`), `${why}：照舊`); assert.equal(new Set(jpgs(w)).size, 32); assert.equal(jpgs(w).length, 32); same(w.textures().filter(n => GROUND.includes(n)), name === 'm.rsw' ? [] : GROUND, `${why}：地面只抓一次`); if (name !== 'm.rsw') same(r.MAP_GROUND.textures, GROUND.map(n => `blob:${T}${n}`), `${why}：地面那一份照傳`); assert.ok(r.MAP_MODELS.infos.every(i => Boolean(i.texture)), why); }
    for (const [why, o, n] of [['沒做過的水種', { type: 9 }, 32], ['沒開', { on: 0 }, 32], ['沒有水', { dry: 1 }, 0]]) { w = await worker(src, { files: files(), water: 1, ...o }); r = await w.open('other.rsw').end; same([jpgs(w).length, images(r).length, w.fetched.filter(u => u.includes('water'))], [n, n, []], why); assert.ok(r.done); }
    // 主執行緒：打包替換後的 Water.js，每一張拿到自己那一層，離圖全還；沒有包就照舊
    const { readPack } = await import(dataUrl(src.tex)), u = gunzipSync(waterPack()), F = 'Renderer/Map/Water.js', [head, swaps] = CHUNK_SWAPS[F]; assert.ok(head.includes('putSheet')); globalThis.__g8lTexGl = { program: { uniform: {}, attribute: {} }, loaded: [] };
    const code = (head + swaps.reduce((c, [a, b]) => { assert.match(c, a); return c.replace(a, () => b); }, read(`vendor/rbl/${F}`))).replace(/^import .*$/gm, l => (l.includes('odin-map-textures') ? l.replace(/'[^']+'/, `'${dataUrl(src.tex)}'`) : '')).replace('const _textures =', "const T = globalThis.__g8lTexGl, WebGL = { createShaderProgram: () => T.program, texture(g, url, done, i) { T.loaded.push(url); done(Object.assign(g.createTexture(), { url }), i); } }, g8lCreateChunks = () => null, SpriteRenderer = { runWithDepth: (a, b, c, f) => f() }, _vertexShader = '', _fragmentShader = '';\nconst _textures =");
    const Water = (await import(dataUrl(code))).default, gl = fakeGl(), data = images => ({ vertCount: 6, waveHeight: 0, waveSpeed: 1, level: 0, animSpeed: 1, wavePitch: 50, type: 0, mesh: new Float32Array(30), images }), draw = i => { Water.render(gl, null, null, { color: [] }, null, i * 1000 / 60 + 1); return gl.bound['0TEXTURE_2D']; };
    const one = data(readPack(u.buffer.slice(u.byteOffset, u.byteOffset + u.length)).pack); Water.init(gl, one); same([globalThis.__g8lTexGl.loaded, one.images], [[], null], '不抓小圖、傳完不留');
    for (let i = 0; i < 32; i++) { const t = draw(i); same(t.ups[0].a, [1, 0x93b4, 128, 128]); same(puts(t).map(p => [p.a, p.data.length, new Set(p.data).size, p.data[0]]), [[[0, 0, 0, 128, 128, 0x93b4], 22 * 22 * 16, 1, i * 8]], `第 ${i} 張拿到自己那一層`); }
    Water.free(gl); assert.equal(gl.live.size, 0, '離圖：全部還'); Water.init(gl, data(Array.from({ length: 32 }, (_, i) => `u${i}`))); same([globalThis.__g8lTexGl.loaded.length, draw(5).url], [32, 'u5'], '沒有包：照舊'); Water.free(gl);
  } finally { console.warn = warn; }
}

// ---- 主執行緒：真的打包替換後的 Ground.js、Models.js
function fakeGl() {
  const g = { live: new Set(), calls: [], unit: 0, bound: {} }, C = { TEXTURE0: 1000 }, make = () => { const o = {}; g.live.add(o); return o; }, drop = o => { if (o) g.live.delete(o); };
  Object.assign(g, { createBuffer: make, deleteBuffer: drop, createTexture: make, deleteTexture: drop, createFramebuffer: make, deleteFramebuffer: drop, createVertexArray: make, deleteVertexArray: drop, deleteProgram() {}, activeTexture: u => { g.unit = u - 1000; }, bindTexture(t, x) { g.bound[`${g.unit}${t}`] = x; }, isContextLost: () => false, getExtension: n => { g.calls.push(['getExtension', n]); return {}; }, getParameter: () => null });
  const up = (kind, dims) => (t, ...a) => { const x = g.bound[`${g.unit}${t}`]; assert.ok(x, `${kind}：沒有綁貼圖`); (x.ups ??= []).push({ kind, a: a.slice(0, dims), data: kind === 'image' ? a.at(-1)?.slice?.() : a.at(-1) }); }; Object.assign(g, { texStorage3D: up('store', 5), texStorage2D: up('store', 4), compressedTexSubImage3D: up('put', 8), compressedTexSubImage2D: up('put', 6), texImage2D: up('image', 5), texParameteri(t, k, v) { (g.bound[`${g.unit}${t}`].set ??= {})[k] = v; } });
  return new Proxy(g, { get: (o, k) => (k in o ? o[k] : k in C ? C[k] : /^[A-Z0-9_]+$/.test(String(k)) ? String(k) : (...a) => { g.calls.push([k, ...a]); }) });
}
async function renderer(kind, src = SRC) { // 把 vendor 的 import 換成假的，只留貼圖那條路
  const files = { 'odin-map-textures.mjs': src.texUrl ?? dataUrl(src.tex), 'odin-map-stacks.mjs': dataUrl(src.stacks), 'odin-map-chunks.mjs': dataUrl('export const createChunks = cut => cut && { rank(l) { globalThis.__g8lRank = l; }, free() {} }, plainOf = () => null;') };
  globalThis.__g8lTexGl = { program: { uniform: { uG8lTable: 1, 'uG8lStack[0]': 2, uG8lCut: 3 }, attribute: {} }, loaded: [] }; globalThis.document ??= { createElement: () => ({ getContext: () => ({ clearRect() {}, drawImage() {}, createImageData: () => ({ data: [] }) }) }) };
  const stub = { WebGL: "{ createShaderProgram: () => globalThis.__g8lTexGl.program, texture(gl, url, done, i) { globalThis.__g8lTexGl.loaded.push(url); done(Object.assign(gl.createTexture(), { url }), i); }, toPowerOfTwo: n => n, isWebGL2: () => true }", Texture: '{ load(url, done, i) { globalThis.__g8lTexGl.loaded.push(url); done.call({}, true, i); } }', Preferences: '{}', OccluderFade: '{ injectShader: s => s }', Configs: '{ get: () => false }', _vertexShader: "''", _fragmentShader: "''", G8lCamera: '{}' };
  const code = (kind === 'Ground' ? groundUploadFill : modelFill)(read(`vendor/rbl/Renderer/Map/${kind}.js`)).replace(/^import (\w+) from '[^']+';$/gm, (_, n) => { assert.ok(stub[n], n); return `const ${n} = ${stub[n]};`; }).replace(/'\.\.\/\.\.\/\.\.\/\.\.\/(odin-[\w-]+\.mjs)'/g, (_, f) => `'${files[f]}'`);
  return (await import(dataUrl(code))).default;
}
const puts = t => t.ups.filter(u => u.kind === 'put');
async function uploadRules(src = SRC) {
  const { readPack } = await import(dataUrl(src.tex)), raw = b => { const u = gunzipSync(b); return u.buffer.slice(u.byteOffset, u.byteOffset + u.length); };
  // 地面
  const gl = fakeGl(), Ground = await renderer('Ground', src), seen = globalThis.__g8lTexGl, G = () => ({ quads: 1, index: 1, uv: [], lightmap: new Uint8Array(4), lightmapSize: 1, tileColor: new Uint8Array(4), width: 1, height: 1, textures: ['u1', 'u2'] });
  const data = { ...G(), g8lAtlas: readPack(raw(groundPack())).pack }; Ground.init(gl, data); const atlas = [...gl.live].find(o => o.ups?.some(u => u.kind === 'store')); same(seen.loaded, [], '圖集有了就不抓'); same(data.g8lAtlas, null, '傳完不留');
  same(atlas.ups[0].a, [3, 0x93b7, 1032, 516], '縮小版幾個、格式、長寬'); same(puts(atlas).map(u => [u.a, u.data.length, new Set(u.data).size, u.data[0]]), [[[0, 0, 0, 1032, 516, 0x93b7], 129 * 65 * 16, 1, 72], [[1, 0, 0, 516, 258, 0x93b7], 65 * 33 * 16, 1, 73], [[2, 0, 0, 258, 129, 0x93b7], 33 * 17 * 16, 1, 74]]);
  same(atlas.set, { TEXTURE_MIN_FILTER: 'LINEAR_MIPMAP_LINEAR', TEXTURE_MAG_FILTER: 'LINEAR', TEXTURE_WRAP_S: 'CLAMP_TO_EDGE', TEXTURE_WRAP_T: 'CLAMP_TO_EDGE' }); assert.ok(gl.calls.some(c => c[0] === 'getExtension' && c[1] === 'WEBGL_compressed_texture_astc'), '沒說要用，瀏覽器不收');
  Ground.free(gl); assert.equal(gl.live.size, 0, '離圖：全部還'); Ground.init(gl, G()); same(seen.loaded, ['u1', 'u2'], '沒有包：照舊抓、照舊拼'); assert.ok(![...gl.live].some(o => o.ups?.some(u => u.kind !== 'image'))); Ground.free(gl);
  // 模型：一疊一次、每一層、每個縮小版都是自己那一段；包裡沒有的照舊載圖
  const infosOf = (list, extra = []) => { const got = readPack(raw(modelPack(list))), at = new Map(got.names.flatMap((n, sheet) => n.map((name, i) => [name, { g8lTex: got.pack, sheet, layer: i }]))); return { pack: got.pack, infos: [...list.map(m => ({ filename: T + m.name, vertCount: 3, vertOffset: 0, texture: at.get(m.name) })), ...extra.map(texture => ({ filename: texture, vertCount: 3, vertOffset: 0, texture }))] }; };
  const Models = await renderer('Models', src), shuffled = [5, 0, 3, 6, 1, 2, 4].map(i => MODELS[i]), one = infosOf(shuffled, ['old']), g2 = fakeGl(), was = one.pack.bytes; Models.init(g2, { vertices: 1, index: 1, chunks: {}, infos: one.infos });
  same(globalThis.__g8lTexGl.loaded, ['old'], '只載包裡沒有的'); const cut = g => g.calls.filter(c => c[0] === 'uniform1f').map(c => c.slice(1)); same(cut(g2), [[3, 1]], '用包：去背一刀切'); same([one.pack.bytes, one.infos.slice(0, 7).map(i => i.texture)], [null, Array(7).fill(null)], '傳完不留（名單還有人留著）'); assert.equal(g2.unit, 0, '貼圖格還回第 0 格');
  const table = [...g2.live].find(o => o.ups?.some(u => u.a[1] === 'RG8')).ups.at(-1).data; shuffled.forEach((m, b) => { const t = g2.bound[`${18 + table[b * 2] - 1}TEXTURE_2D_ARRAY`], i = table[b * 2 + 1], id = MODELS.indexOf(m) + 1, n = m.w === 64 ? 5 : 2; same(t.ups[0].a, [m.levels, 0x93b7, m.w, m.h, n], m.name); assert.equal(puts(t).length, m.levels);
    puts(t).forEach((u, l) => { const size = blocks(m.w, m.h, l, 8) * 16; same(u.a, [l, 0, 0, 0, m.w >> l, m.h >> l, n, 0x93b7]); assert.equal(u.data.length, size * n); assert.ok(u.data.subarray(i * size, (i + 1) * size).every(x => x === id * 8 + l), `${m.name} 縮小版 ${l} 拿到別張的`); }); assert.equal(t.set.TEXTURE_MIN_FILTER, 'LINEAR_MIPMAP_LINEAR'); });
  assert.equal(table[14], 0, '包裡沒有的不在疊裡'); same(globalThis.__g8lRank, [...shuffled.map(m => Number(m.solid)), 0], '哪幾張完全沒洞'); assert.equal(was.length, was.buffer.byteLength); Models.free(g2); assert.equal(g2.live.size, 0, '離圖：全部還');
  // 真的半透明的（solid 2）：照樣疊，小表記 +128；疊不下、自己一張的也要記
  const glassy = MODELS.map((m, i) => ({ ...m, solid: i === 1 ? 2 : m.solid })), soft = infosOf(glassy), g6 = fakeGl(); Models.init(g6, { vertices: 1, index: 1, chunks: {}, infos: soft.infos }); const marks = [...g6.live].find(o => o.ups?.some(u => u.a[1] === 'RG8')).ups.at(-1).data;
  same(MODELS.map((_, i) => marks[i * 2] >> 7), MODELS.map((_, i) => Number(i === 1))); assert.ok((marks[2] & 127) > 0, '還是在疊裡'); assert.equal(globalThis.__g8lRank[1], 0, '半透明的不能當沒洞的先畫'); Models.free(g6);
  // 十二種大小：前 10 疊整疊上，剩兩種各自一張，一張都不少
  const many = Array.from({ length: 12 }, (_, k) => Array.from({ length: 13 - k }, (_, i) => layer(`k${k}_${i}`, k < 10 ? k + 1 : k * 4 + i - 30, 8 * (k + 1), 8, 1, i === 0 || (k === 11 && 2)))).flat(), big = infosOf(many), g3 = fakeGl(); Models.init(g3, { vertices: 1, index: 1, chunks: {}, infos: big.infos });
  const kinds = [...g3.live].filter(o => o.ups?.[0].kind === 'store'); same([kinds.filter(o => o.ups[0].a.length === 5).length, kinds.filter(o => o.ups[0].a.length === 4).length], [10, 2 + 3 - 0], '10 疊＋放不下的 3＋2 張'); const singles = kinds.filter(o => o.ups[0].a.length === 4); same(singles.map(t => puts(t)[0].data[0]).toSorted((a, b) => a - b), [80, 88, 96, 112, 120]); assert.ok(singles.every(t => puts(t)[0].data.length === blocks(t.ups[0].a[2], 8, 0, 8) * 16));
  assert.equal(globalThis.__g8lRank.filter(Boolean).length, 12, '自己一張的也知道有沒有洞'); assert.equal([...g3.live].find(o => o.ups?.some(u => u.a[1] === 'RG8')).ups.at(-1).data.at(-2), 128, '自己一張的半透明也不切'); Models.free(g3); assert.equal(g3.live.size, 0);
  const g5 = fakeGl(); Models.init(g5, { vertices: 1, index: 1, chunks: {}, infos: infosOf([], ['old']).infos }); same(cut(g5), [[3, 0]], '下一張圖沒有包：和原廠一樣，不切'); Models.free(g5);
  // 切塊或著色器沒換過（沒有疊）：全部各自一張
  const g4 = fakeGl(), four = infosOf(MODELS); Models.init(g4, { vertices: 1, index: 1, chunks: null, infos: four.infos }); assert.equal([...g4.live].filter(o => o.ups?.[0].kind === 'store' && o.ups[0].a.length === 4).length, 7); Models.free(g4); assert.equal(g4.live.size, 0);
}

// 第二段的主執行緒：等站穩、一格一小塊、鏡頭動才整種換上、舊的馬上還、離圖全還
async function lateRules(src = SRC) {
  const raw = b => { const u = gunzipSync(b); return u.buffer.slice(u.byteOffset, u.byteOffset + u.length); }, texUrl = dataUrl(src.tex), { readPack, texNow } = await import(texUrl), { createLate, uploadPack, LATE } = await import(dataUrl(src.late.replace("'./odin-map-stacks.mjs'", `'${dataUrl(src.stacks)}'`).replace("'./odin-map-textures.mjs'", `'${texUrl}'`)));
  // 切成小塊傳，拼回來和整塊一樣
  for (const each of [false, true]) { const gl = fakeGl(), { pack } = readPack(raw(modelPack())); pack.bytes.forEach((_, i) => { pack.bytes[i] = (i * 7919) >> 5; }); const job = uploadPack(gl, pack, each, 512); let n = 1, r; const sizes = []; let had = 0; const total = () => [...gl.live].flatMap(puts).reduce((k, u) => k + u.data.length, 0); while (!(r = job.next()).done) { n++; sizes.push(total() - had); had = total(); } sizes.push(total() - had); assert.ok(n > 3 && sizes.every(x => x <= 512), `一格最多這麼多：${sizes}`);
    r.value.forEach((list, k) => list.forEach((t, i) => { const s = pack.sheets[k], blocksOf = l => blocks(s.w, s.h, l, 8) * 16; for (let l = 0; l < s.levels; l++) for (const layerAt of each ? [i] : Array.from({ length: s.n }, (_, x) => x)) { const mine = puts(t).filter(u => u.a[0] === l && (each || u.a[3] === layerAt)), at = s.at + Array.from({ length: l }, (_, x) => blocksOf(x) * s.n).reduce((a, b) => a + b, 0) + blocksOf(l) * layerAt; same(Buffer.concat(mine.map(u => u.data)).equals(Buffer.from(pack.bytes.subarray(at, at + blocksOf(l)))), true, `第 ${k} 疊 ${layerAt} 層縮小版 ${l}`); same(mine.reduce((y, u) => (assert.equal(u.a[2], y), y + u.a[each ? 4 : 5]), 0), Math.max(1, s.h >> l), '從上到下接得起來'); } })); }
  { const gl = fakeGl(), job = uploadPack(gl, readPack(raw(modelPack())).pack, false, 2048); job.next(); job.next(); assert.ok(gl.live.size > 0); job.return(); assert.equal(gl.live.size, 0, '傳到一半離圖：還掉'); }
  // 真的 Ground、Models 換上
  const gl = fakeGl(), Ground = await renderer('Ground', { ...src, texUrl }), Models = await renderer('Models', { ...src, texUrl }); globalThis.__g8lTexGl.loaded = [];
  Ground.init(gl, { quads: 1, index: 1, uv: [], lightmap: new Uint8Array(4), lightmapSize: 1, tileColor: new Uint8Array(4), width: 1, height: 1, textures: ['u1', 'u2'] }); Models.init(gl, { vertices: 1, index: 1, chunks: {}, infos: MODELS.map(m => ({ filename: T + m.name, vertCount: 3, vertOffset: 0, texture: `old:${m.name}` })) });
  const olds = [...gl.live].filter(o => o.url?.startsWith('old:')), oldAtlas = Ground.g8lAtlas.tex; assert.equal(olds.length, 7); let at = 0, still = true, calm = true, spin = 0; const asked = [], packs = { ground: readPack(raw(groundPack())), models: readPack(raw(modelPack())), anim: readPack(raw(animPack())) }, moving = [];
  const make = (o = {}) => createLate({ gl, send: x => asked.push(x), map: () => 'm', view: () => new Float32Array(16).fill(still ? spin : ++spin), quiet: () => calm, clear: () => false, saves: () => false, now: () => at, swap: { ground: Ground.g8lSwap, models: Models.g8lSwap, anim: (...a) => moving.push(a) }, ...o }), run = (l, n) => { for (let i = 0; i < n; i++) { at += 16; l.frame(); } };
  for (const o of [{ saves: () => true }, { clear: () => true }]) { const l = make(o); run(l, 1000); same(asked, [], '省流量、已經是清晰的：不抓'); }
  at = 0; const l = make(); run(l, 300); same(asked, [], '站穩之前不抓'); run(l, 20); same(asked, [{ map: 'm', kind: 'ground' }]); l.got({ map: 'x', kind: 'ground', ...packs.ground }); l.got({ map: 'm', kind: 'models', ...packs.models }); run(l, 5); assert.ok(Ground.g8lAtlas.tex === oldAtlas, '別張圖、不是要的那一種：不理');
  l.got({ map: 'm', kind: 'ground', ...packs.ground }); run(l, 100); assert.ok(Ground.g8lAtlas.tex === oldAtlas, '鏡頭沒動：等'); still = false; calm = false; run(l, 100); assert.ok(Ground.g8lAtlas.tex === oldAtlas, '斷界、過場：不換'); calm = true; run(l, 1); assert.ok(Ground.g8lAtlas.tex !== oldAtlas); same([Ground.g8lAtlas.w, Ground.g8lAtlas.cell, gl.live.has(oldAtlas), packs.ground.pack.bytes], [1032, 516, false, null], '換上，舊的馬上還');
  same(asked.at(-1), { map: 'm', kind: 'models' }, '換好才要下一種'); texNow.on = 0; l.got({ map: 'm', kind: 'models', ...packs.models }); run(l, 5); assert.ok(olds.every(o => !gl.live.has(o)), '原本的全還'); same([texNow.on, gl.calls.findLast(c => c[0] === 'uniform1f').slice(1), globalThis.__g8lRank], [1, [3, 1], MODELS.map(m => Number(m.solid))]);
  const table = [...gl.live].findLast(o => o.ups?.some(u => u.a[1] === 'RG8')).ups.at(-1).data; MODELS.forEach((m, b) => { const t = gl.bound[`${18 + table[b * 2] - 1}TEXTURE_2D_ARRAY`], id = b + 1; assert.ok(gl.live.has(t)); assert.ok(puts(t).filter(u => u.a[3] === table[b * 2 + 1]).every(u => u.data.every(x => x === id * 8 + u.a[0])), `${m.name} 拿到別張的`); });
  same(asked.at(-1), { map: 'm', kind: 'anim' }); still = true; l.got({ map: 'm', kind: 'anim', ...packs.anim }); run(l, 100); assert.equal(moving.length, 0); at += LATE.still; run(l, 1); assert.equal(moving.length, 1, '一直不動：等夠久也換'); same([l.note.state, asked.length], ['換好', 3]); for (const [t] of moving[0][2]) gl.deleteTexture(t); Ground.free(gl); Models.free(gl); assert.equal(gl.live.size, 0, '離圖：全部還');
  // 這張圖有一張包裡沒有：模型不換，傳好的還掉；離圖：叫停、還掉；沒有的那種跳過；hold 的不換
  Models.init(gl, { vertices: 1, index: 1, chunks: {}, infos: [{ filename: `${T}none.bmp`, vertCount: 3, vertOffset: 0, texture: 'old:none' }] }); const size = gl.live.size; still = false; asked.length = 0; at = 0; const l2 = make(); run(l2, 400); l2.got({ map: 'm', kind: 'ground' }); l2.got({ map: 'm', kind: 'models', ...readPack(raw(modelPack())) }); run(l2, 3); same([gl.live.size, asked.at(-1).kind], [size, 'anim'], '少一張：整種不換'); l2.got({ map: 'm', kind: 'anim', ...readPack(raw(animPack())) }); still = true; calm = false; run(l2, 2); assert.ok(gl.live.size > size); l2.reset(); same([gl.live.size, asked.at(-1)], [size, null], '離圖：停、還');
  asked.length = 0; run(l2, 400); l2.got({ map: 'm', kind: 'ground', hold: true }); run(l2, 1000); same([asked.length, l2.note.state], [1, '下次才用']); Models.free(gl);
  // 會動的模型
  const { swapMoving } = await import(texUrl), g2 = fakeGl(), [a, b, c, x, y] = Array.from({ length: 5 }, () => g2.createTexture()), models = [{ g8lNames: ['w', 'q'], textureObjects: { 0: a, 1: b }, g8lCut: 0 }, { g8lNames: ['w'], textureObjects: { 0: c }, g8lCut: 0 }, { g8lNames: ['q'], textureObjects: { 0: b }, g8lCut: 0 }]; swapMoving(g2, [[x], [y]], [['w'], ['沒人用']], models, [{ solid: [0] }, { solid: [2] }]);
  same([models[0].textureObjects[0] === x, models[1].textureObjects[0] === x, models[0].textureObjects[1] === b, models.map(m => m.g8lCut)], [true, true, true, [1, 1, 0]]); same([a, b, c, x, y].map(t => g2.live.has(t)), [false, true, false, true, false]);
  const glass = g2.createTexture(), lamp = [{ g8lNames: ['w', '玻璃'], textureObjects: { 0: x, 1: b }, g8lCut: 1 }]; swapMoving(g2, [[glass]], [['玻璃']], lamp, [{ solid: [2] }]); assert.equal(lamp[0].g8lCut, 0, '有半透明貼圖的那座不切');
}

// 會動的模型：真的打包替換後的 AnimatedModels.js。包裡有的直接上傳、沒有的照舊抓，用包的那座才一刀切，離圖全還
async function movingRules(src = SRC) {
  const { readPack } = await import(dataUrl(src.tex)), glm = (await import('../ops/ro-stack/dashboard/vendor/rbl/Utils/gl-matrix.js')).default, F = 'Renderer/Map/AnimatedModels.js', [head, swaps] = CHUNK_SWAPS[F]; assert.ok(head.includes('takeMoving')); globalThis.__g8lTexGl = { program: {}, loaded: [] };
  const code = (head + swaps.reduce((s, [a, b]) => { assert.match(s, a); return s.replace(a, () => b); }, read(`vendor/rbl/${F}`))).replace(/^import .*$/gm, l => (l.includes('odin-map-textures') ? l.replace(/'[^']+'/, `'${dataUrl(src.tex)}'`) : ''))
    .replace('const mat3 = glMatrix.mat3;', "const glMatrix = globalThis.__g8lGlm, T = globalThis.__g8lTexGl, Client = { loadFile(p, done) { T.loaded.push(p); done(p); } }, WebGL = { createShaderProgram: () => T.program, texture: (gl, p, done) => done(Object.assign(gl.createTexture(), { p })) }, GraphicsSettings = {}, _vertexShader = '', _fragmentShader = '', G8lCamera = {}, g8lCreateChunks = () => null, g8lCutAnimated = () => null, OccluderFade = { injectShader: s => s, QUERY: {}, renderOpaque: (g, u, f) => f(), renderQuery() {} };\nconst mat3 = glMatrix.mat3;");
  globalThis.__g8lGlm = glm; const A = (await import(dataUrl(code))).default, gl = fakeGl(), take = gl.getParameter; gl.getParameter = () => 8192; gl.getUniformLocation = (_, n) => n; const raw = gunzipSync(animPack()), got = readPack(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)), one = i => ({ block: 8, bytes: got.pack.bytes.slice(got.pack.sheets[i].at, got.pack.sheets[i + 1]?.at), sheets: [{ ...got.pack.sheets[i], at: 0 }] });
  const [a, b] = animated(glm); a.g8lTex = [null, one(1)]; A.add(gl, a); A.add(gl, b); same(globalThis.__g8lTexGl.loaded, ['a.bmp', 'a.bmp', 'b.bmp'].map(n => T + n), '包裡有的不抓'); assert.equal(a.g8lTex, null, '傳完不留');
  const own = [...gl.live].filter(o => o.ups?.[0].kind === 'store'); assert.equal(own.length, 1); same(own[0].ups.map(u => u.a), [[2, 0x93b7, 64, 64], [0, 0, 0, 64, 64, 0x93b7], [1, 0, 0, 32, 32, 0x93b7]]); same(puts(own[0]).map(u => [u.data[0], u.data.at(-1)]), [[168, 168], [169, 169]]);
  gl.calls.length = 0; gl.unit = 0; const seen = []; gl.drawArrays = () => seen.push(gl.bound['0TEXTURE_2D']); A.render(gl, glm.mat4.create(), glm.mat4.create(), null, {}, { direction: [0, 1, 0] }, 0); same(gl.calls.filter(c => c[0] === 'uniform1f' && c[1] === 'uG8lCut').map(c => c[2]), [1, 0], '用包的那座才切'); assert.ok(seen.includes(own[0]) && seen.some(t => t.p === `${T}a.bmp`), '畫的時候用的就是包裡那張');
  const [z] = animated(glm), glass = one(1); glass.sheets[0].solid = [2]; z.g8lTex = [null, glass]; A.add(gl, z); gl.calls.length = 0; A.render(gl, glm.mat4.create(), glm.mat4.create(), null, {}, { direction: [0, 1, 0] }, 0); same(gl.calls.filter(c => c[0] === 'uniform1f' && c[1] === 'uG8lCut').map(c => c[2]), [1, 0, 0], '有半透明貼圖的那座不切');
  A.free(gl); assert.equal(gl.live.size, 0, '離圖：全部還'); gl.getParameter = take;
}

// ---- 開關與預載
function switchRules() {
  const box = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; }, s = box();
  s.setItem('g8l-tex', 'old'); assert.equal(TEX_PACK.on, true, '預設開'); same([texOn('', s), texOn('?tex=1', s), texOn('?tex=old', s), texOn('', s), texOn('?tex=new', s), texOn('', s)], [true, true, false, false, true, true], '以前記的 old 不算；關掉會記得、打開也會記得'); assert.equal(texOn('?tex=old', { getItem() { throw new Error('無痕'); }, setItem() { throw new Error('無痕'); } }), false);
  assert.equal(texLimit({ getExtension: () => null, getParameter: () => 4096 }), 0, '不收 ASTC'); assert.equal(texLimit({ getExtension: n => n === 'WEBGL_compressed_texture_astc' && {}, getParameter: k => k, MAX_TEXTURE_SIZE: 8192 }), 8192); assert.equal(texLimit(null), 0);
  assert.equal(texOf(entry), entry.tex); for (const x of [undefined, {}, { tex: { ...entry.tex, v: 2 } }, { tex: { v: 1, ground: entry.tex.ground } }, { tex: { ...entry.tex, models: { file: 'a' } } }]) assert.equal(texOf(x), null);
}
async function preloadRules(src = SRC) {
  const m = src === SRC ? { openingPreloadList, texMedia, waterMedia } : await import(dataUrl(src.preload.replaceAll(/(from |import\()'\.\//g, `$1'${home}/`))), rows = [['data/texture/%C2%BF%C3%B6/water300.jpg', 5], ['data/texture/a.bmp', 7], ['data/m.gnd', 3], ['data/m.rsw', 2]], asked = [];
  const fetch = async url => { asked.push(url); return url.includes('/prefetch/') ? Response.json({ schema: 'odin-rbl-prefetch/2', files: rows }) : Response.json(url === 'index' ? { maps: { m: 'm', other: 'other' } } : MANIFEST.maps[url]); }, glsl = on => async () => ({ BAKE_INDEX: 'index', bakeEntryUrl: (index, map) => index?.maps?.[map] ?? null, covers, texLimit, texOn: () => on, worldUrl, BAKE_ROOT });
  const list = async (map, on, able) => (await m.openingPreloadList({ map, lobby: null, services: null, bake: null, fetch, tex: (name, o) => m.texMedia(name, { ...o, module: glsl(on), able: () => able }) })).map(i => [i.url.split('/').pop().split('?')[0], i.bytes]);
  const old = [['m.rsw', 2], ['m.gnd', 3], ['water300.jpg', 5], ['a.bmp', 7]]; same(await list('m', false, true), old, '沒開'); assert.ok(!asked.includes('index'), '沒開就什麼都不問'); same(await list('m', true, false), old, '不收 ASTC'); same(await list('other', true, true), old, '這張圖沒有包');
  same(await list('m', true, true), [['m.rsw', 2], ['m.gnd', 3], ['water300.jpg', 5], ['m.g.bin', 10], ['m.m.bin', 20], ['m.a.bin', 5]], '地面貼圖換成包，水面照舊');
  // 水面：32 張小圖換成那一個檔，別的照舊；不收 ASTC、沒開、沒做過的水種、沒有水：清單不變
  const wet = async (type, on, able) => { rows.length = 0; rows.push(...(type === null ? [] : [0, 1].map(i => [`data/texture/%C2%BF%C3%B6/water${type}0${i}.jpg`, 5])), ['data/texture/a.bmp', 7], ['data/m.rsw', 2]); return (await m.openingPreloadList({ map: 'other', lobby: null, services: null, bake: null, fetch, tex: async () => [], water: files => m.waterMedia(files, { module: glsl(on), able: () => able }) })).map(i => [i.url, i.bytes]); }, rbl = (...l) => l.map(([f, n]) => [`/ro/client/rbl/data/${f}`, n]), jpg = t => [0, 1].map(i => [`texture/%C2%BF%C3%B6/water${t}0${i}.jpg`, 5]), pack = waterFile(3, BAKE_ROOT);
  same(await wet(3, true, true), [...rbl(['m.rsw', 2], ['texture/a.bmp', 7]), [pack.url, pack.bytes]], '水面換成一個檔'); for (const [why, a] of [['不收 ASTC', [3, true, false]], ['沒開', [3, false, true]], ['沒做過的水種', [10, true, true]]]) same(await wet(...a), rbl(['m.rsw', 2], ...jpg(a[0]), ['texture/a.bmp', 7]), why); same(await wet(null, true, true), rbl(['m.rsw', 2], ['texture/a.bmp', 7]), '沒有水');
}

const MUTANTS = [ // [哪個檔, 原本, 改壞]
  ['tex', 'head.v !== TEX.v || ', ''], ['tex', ' || !TEX.formats[head.block]', ''], ['tex', 'if (at !== buffer.byteLength)', 'if (false)'], ['tex', 's.w <= limit && s.h <= limit', 'true'], ['tex', "map texture pack:', error); return null; }", "map texture pack:', error); throw error; }"],
  ['tex', 'if (!limit || !(maps === true || maps.includes(map))) return r;', ''], ['tex', ' || !(maps === true || maps.includes(map))', ''], ['tex', 'stop?.abort(); stop = null; later', 'later'], ['tex', 'entry.then(e => (e ? null : request.call(q, file)))', 'request.call(q, file)'], ['tex', 'entry.then(e => (e ? null : request.call(q, file)))', 'Promise.resolve(null)'], ['tex', 'at.get(file) ?? take.call(q, file)', 'at.get(file) ?? null'],
  ['tex', "got?.names[0].join('|') === ground.textures.join('|')", 'Boolean(got)'], ['tex', 'textures: []', 'textures: ground.textures'], ['tex', 'own ? ground.textures : textures', 'textures'], ['tex', 'tex.models(); callback', 'callback'], ['tex', 'ground: open(entry', "ground: (queueMicrotask(() => this.g8lTex.models()), 0) || open(entry"],
  ['tex', 'list ??= fetch(home.index)', 'list = fetch(home.index)'], ['tex', 'at += one * s.n;', 'at += one;'], ['tex', 'at + one * layer, at + one * (layer + 1)', 'at, at + one'], ['tex', "gl.getExtension('WEBGL_compressed_texture_astc');", ''], ['tex', 'gl.LINEAR_MIPMAP_LINEAR', 'gl.LINEAR'], ['tex', 'info.texture = null;', ''], ['tex', 'pack ? 1 : 0', '0'], ['tex', 'pack ? 1 : 0', '1'], ['tex', 'pack.bytes = null; return own;', 'return own;'], ['tex', 't.g8lSolid = pack.sheets[at.sheet]', 't.g8lOther = pack.sheets[at.sheet]'], ['tex', 'if (!stacks?.has(b))', 'if (!stacks)'],
  ['stacks', 'a.sheet >= STACK.most', 'false'], ['stacks', 'kind === 2 ? STACK.soft : 0', '0'], ['stacks', 'table[b * 2] % STACK.soft > 0', 'false'], ['tex', '&& !list.some(t => t?.g8lSoft)', ''], ['stacks', 'a.sheet + 1)', 'a.sheet)'], ['stacks', '= a.layer;', '= 0;'], ['stacks', 'solid[a.layer], own', 'solid[0], own'], ['stacks', 'stacks.push(put())', 'put()'], ['stacks', 'send(); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.activeTexture(gl.TEXTURE0);\n    },\n    map', 'gl.activeTexture(gl.TEXTURE0);\n    },\n    map'],
  ['loads', 'd.g8lAtlas?.bytes, ', 'undefined, '], ['loads', ", d.infos?.find(i => i.texture?.g8lTex)?.texture.g8lTex.bytes", ''], ['preload', '!PACKED.test(path)', 'true'], ['preload', 'pack.length && listed', 'listed'], ['preload', '(?!.*\\/water\\d+\\.jpg$)', ''], ['preload', '!covers(texOn(), map) || ', ''], ['preload', ' || !able(texLimit)', ''], ['preload', ', tex.anim]', ']'],
  ['tex', "root && ground.waterVertCount ? waterFile", 'ground.waterVertCount ? waterFile'], ['tex', "root && ground.waterVertCount ? waterFile", 'root ? waterFile'], ['tex', 'if (!file) return loadGroundTextures.call(this, world, ground, callback);', ''], ['tex', "catch (error) { console.warn('[odin] water pack:', error); return null; }", 'finally {}'],
  ['tex', '{ ...ground, waterVertCount: 0 }', 'ground'], ['tex', 'pack ? callback(pack, textures) : ', 'false ? 0 : '], ['tex', '{ ...ground, textures: NONE }, images', 'ground, images'], ['tex', 'callback(images, textures)', 'callback(images, [])'], ['preload', '!WATER_JPG.test(path)', 'true'], ['preload', '!able(texLimit) || !texOn()', '!texOn()'], ['preload', '!able(texLimit) || !texOn()', '!able(texLimit)'], ['preload', 'wet ? [...pack, wet] : pack', 'pack'],
  ['tex', 'Promise.all([tex.ground, tex.anim])', 'Promise.all([tex.ground, null])'], ['tex', 'at.has(name) ? ', ''], ['tex', 'pack.bytes.slice(s.at, s.at + n)', 'pack.bytes.subarray(s.at, s.at + n)'], ['tex', '{ ...s, at: 0 }', 's'], ['tex', 'data.g8lTex = null; own.g8lCut', 'own.g8lCut'], ['loads', 'pack => pack?.bytes', '() => null'],
];
const LATER = [ // 第二段的：只跑第二段的規則
  ['tex', "cache: 'only-if-cached', ", ''], ['tex', 'all.every(Boolean)', 'all.some(Boolean)'], ['tex', 'm.now?.includes(map)', 'true'], ['tex', 'if (t.hold)', 'if (false)'], ['tex', 'later?.abort(); later = null; if', 'if'], ['tex', "kind !== 'ground' || ", "kind === 'ground' || "], ['tex', "names: got.names }, [got.pack.bytes.buffer]", 'names: got.names }, []'], ['tex', ', low)).body', ')).body'], ['tex', 'signal, low), fits', 'signal), fits'],
  ['tex', 'at.some(a => !a)', 'false'], ['tex', 'old.free(); ', ''], ['tex', 'for (const t of was) if (t) gl.deleteTexture(t);', ''], ['tex', 'uG8lCut ?? null, 1); texNow.on = 1;', 'uG8lCut ?? null, 0); texNow.on = 1;'], ['tex', 'filter(x => !used.has(x))', 'filter(() => false)'], ['tex', 'if (hit) m.g8lCut = cuts(Object.values(m.textureObjects));', ''], ['tex', 'made[i][0].g8lSoft = sheets[i].solid[0] === 2;', ''],
  ['late', 'own ? from + 1 : s.n', 's.n'], ['late', '(y / b) * row', '0'], ['late', 'sent + part.length > most', 'false'], ['late', 'if (!done) for', 'if (false) for'], ['late', 'at - since < LATE.wait', 'false'], ['late', 'clear() || saves()', 'saves()'], ['late', 'clear() || saves()', 'clear()'], ['late', 'quiet() && (', '('], ['late', 'moved > 0.02 || ', 'true || '], ['late', ' || at - ready > LATE.still', ''], ['late', 'data?.map !== name || ', ''], ['late', 'data.kind !== LATE.kinds[step]', 'false'], ['late', '!== false) made = null', '!== 1) made = null'], ['late', 'if (step >= 0) send(null);', ''], ['late', 'if (data.hold)', 'if (false)'],
];
test('背景：有包就用、缺什麼都照舊抓原本的圖', () => workerRules());
void test('原廠的水面：有包就不抓 32 張小圖，每一張各拿自己那一層；缺什麼都照舊', () => waterRules());
void test('水面包的登記：玩家去得到的七種水都有，內容碼 12 碼', () => { same(Object.keys(WATERS), ['0', '1', '2', '3', '4', '5', '8']); for (const [sha, bytes] of Object.values(WATERS)) assert.ok(/^[0-9a-f]{12}$/.test(sha) && bytes > 1e5 && bytes < 1e6); assert.equal(waterFile(9, BAKE_ROOT), null); });
test('主執行緒：上傳的是自己那一段、離圖全還', () => uploadRules());
test('會動的模型：包裡有的直接上傳，其他照舊', () => movingRules());
test('第二段：背景', () => lateWorkerRules());
test('第二段：分塊傳、換上、離圖', () => lateRules());
test('開關與預載', async () => { switchRules(); await preloadRules(); });
test('變異 0 存活', async () => {
  for (const rule of [workerRules, waterRules, uploadRules, movingRules, preloadRules, lateWorkerRules, lateRules]) await rule(); // 沒改壞時是綠的，紅的才算數
  const kept = process.listeners('unhandledRejection'); process.removeAllListeners('unhandledRejection'); process.on('unhandledRejection', () => {}); // 改壞的那一份丟在半路的錯不算這裡的
  const alive = []; for (const [file, from, to, rules = [workerRules, waterRules, uploadRules, movingRules, preloadRules]] of [...MUTANTS, ...LATER.map(m => [...m, [lateRules, lateWorkerRules]])]) { assert.equal(SRC[file].split(from).length, 2, `變異的錨點：${from}`); const src = { ...SRC, [file]: SRC[file].replace(from, () => to) }; let red = false; for (const rule of rules) { try { await Promise.race([rule(src), new Promise((_, no) => setTimeout(() => no(new Error('卡住')), 4000))]); } catch { red = true; break; } } if (!red) alive.push(`${file}「${from}」→「${to}」`); }
  await tick(); process.removeAllListeners('unhandledRejection'); for (const f of kept) process.on('unhandledRejection', f);
  same(alive, [], '活下來的');
});
