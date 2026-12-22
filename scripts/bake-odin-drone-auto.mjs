#!/usr/bin/env node
// G8L-211 空拍機自動探索（g211-drone-auto PLAN r3 §3、§8.3）：每城一張小表的烘焙入口。只烘主體（正面）與可穿的門洞，
// 不存任何鏡頭或路線；鏡頭在手機上每次當場生成（odin-drone-auto.mjs）。地圖沒改就不重算（輸入指紋 src 相同＝unchanged，照原廠 rAthena
// src/tool/mapcache.cpp:277 已在快取就跳過、:198 -rebuild 強制；這裡比內容指紋，不只比地圖名）。
// 讀圖照畫面增強烘焙（bake-odin-gfx-light.mjs:36-48 的無頭 Chromium＋本 repo 的 Legacy）；柱高圖用手動空拍機同一個 buildTop（odin-drone.mjs），
// 輸入是舞台送給空拍機 Worker 的同一份合併頂點（攔 Worker.postMessage，不改 vendor、不改舞台）。
// 用法：node scripts/bake-odin-drone-auto.mjs --client <ro-client-full 目錄> [--out dir] [--report dir] [--force] <地圖> ...
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { readClientManifest, clientFile, payloadOf } from './lib/odin-rbl-assets.mjs';
import { ALGO, bakeMap, darkTiles, encodeTable } from './lib/odin-drone-auto-bake.mjs';

const repo = resolve(import.meta.dirname, '..'), DASH = join(repo, 'ops/ro-stack/dashboard');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(k); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const flag = k => { const i = args.indexOf(k); if (i < 0) return false; args.splice(i, 1); return true; };
const CLIENT = opt('--client', null), OUT = resolve(opt('--out', join(repo, 'public/ro/client/drone-bake'))), REPORT = resolve(opt('--report', join(repo, 'tmp/drone-bake-report')));
const FORCE = flag('--force'), RAW = flag('--raw-cache'); // --raw-cache：抽出的原始資料（柱高圖、模型）留在報告目錄，下次分析不重開瀏覽器（只給調常數用）
if (!CLIENT || !args.length) { console.error('usage: node scripts/bake-odin-drone-auto.mjs --client <dir> [--out dir] [--report dir] [--force] <map> ...'); process.exit(2); }
const START = { prontera: [156, 120], payon: [162, 233] }; // 載圖用的人物位置（只為了讓舞台載圖；不影響烘焙結果）
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json' };

const manifestFile = join(OUT, 'manifest.json');
const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : { schema: 'odin-drone-auto-bake/1', maps: {} };
mkdirSync(OUT, { recursive: true }); mkdirSync(REPORT, { recursive: true });
const overrides = JSON.parse(readFileSync(join(repo, 'scripts/odin-drone-auto-overrides.json'), 'utf8'));
const scope = JSON.parse(payloadOf(JSON.parse(readFileSync(join(repo, 'docs/project-control/odin-rbl-v1-private-assets.json'), 'utf8'))).scope);
const client = readClientManifest(CLIENT);
const bytesOf = name => { const key = rblKeyOfPath(`/ro/client/rbl/${name.split('/').map(encodeURIComponent).join('/')}`); const row = key === null ? null : client.rows.get(key); try { return row ? readFileSync(clientFile(CLIENT, row)) : null; } catch { return null; } };
// 輸入指紋（PLAN §3.1）：ALGO＋該城 .rsw／.gat／.gnd 原始位元組＋覆蓋表那一段。RSM 由合併頂點代表：抽出後再把柱高圖雜湊算進去（見下）。
function srcOf(map) {
  const h = createHash('sha256').update(ALGO);
  for (const ext of ['rsw', 'gat', 'gnd']) { const b = bytesOf(`data/${(scope.mapAlias ?? {})[`${map}.${ext}`] ?? `${map}.${ext}`}`); h.update(ext).update(b ?? Buffer.alloc(0)); }
  return h.update(JSON.stringify(overrides[map] ?? null)).digest('hex').slice(0, 16);
}

const PAGE = map => `<!doctype html><meta charset="utf-8"><body style="margin:0"><main id="game"><section id="win" style="position:relative;width:100vw;height:100vh"></section></main><script type="module">
const out = window.__out = { ready: false };
try {
  const Real = window.Worker; // 攔空拍機 Worker 的輸入（合併頂點＋地面），和手機建碰撞用的是同一份
  window.Worker = class extends Real { constructor(u, o) { super(u, o); this.drone = String(u).includes('odin-drone-worker'); }
    postMessage(m, t) { if (this.drone && m?.buffer) window.__job = { buffer: m.buffer.slice(), W: m.W, H: m.H, ground: m.ground.slice() }; return super.postMessage(m, t); } };
  const { createRblStage } = await import('/odin-rbl-bundle/odin-rbl-stage.js');
  const scope = await (await fetch('/scope.json')).json();
  const stage = window.stage = createRblStage({ scope: scope.scope, tables: scope.tables, mapAlias: scope.mapAlias, mapShift: scope.mapShift, selfLook: () => ({ sex: 1, hair: 2 }), exploring: () => true });
  document.getElementById('win').append(stage.canvas); stage.size(320, 320, 1);
  stage.open().feed(undefined, { k: 'base', map: ${JSON.stringify(map)}, self: { id: 10, kd: 'pc', cls: 0, x: ${START[map]?.[0] ?? 150}, y: ${START[map]?.[1] ?? 150}, dir: 0, st: 0, spd: 150, opt: 0, lv: 50, nm: 'bake', look: [0, 2, 2, 0, 0, 0, 0, 0, 0, 0, 1, 0] } });
  out.ready = true;
} catch (error) { out.error = String(error?.stack ?? error); out.ready = true; }
</script>`;

// 在瀏覽器裡跑（page.evaluate 序列化）：柱高圖（同一個 buildTop）、GAT 格子類型、RSW 水位與模型實例（Legacy World／Model 讀法，同 bake-odin-gfx-scene.mjs sceneInPage）。
async function extractInPage({ map, aliases }) {
  const drone = await import('/odin-drone.mjs');
  const { default: FileManager } = await import('/vendor/rbl/Core/FileManager.js');
  const { default: World } = await import('/vendor/rbl/Loaders/World.js');
  const { default: Model } = await import('/vendor/rbl/Loaders/Model.js');
  const { default: Ground } = await import('/vendor/rbl/Loaders/Ground.js');
  const { default: GAT } = await import('/vendor/rbl/Loaders/Altitude.js');
  FileManager.remoteClient = '/ro/client/rbl/'; FileManager.filesAlias = aliases;
  const BS = String.fromCharCode(92), get = name => new Promise((ok, no) => FileManager.get(name, (d, e) => (d ? ok(d) : no(new Error(name + ' ' + e)))));
  const b64 = a => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
  const job = window.__job, top = drone.buildTop(job.buffer, job.W, job.H, job.ground);
  // 屋頂下方（找得到穿的門洞用）：只留最高點高出地面 1 格以上的三角形（丟掉鋪面），高度取負再用同一個 buildTop，「最高」就變成「最低」
  const B = job.buffer, low = new Float32Array(B.length); let n = 0;
  for (let i = 0; i + 26 < B.length; i += 27) {
    const gx = Math.min(job.W - 1, Math.max(0, Math.floor(B[i]))), gy = Math.min(job.H - 1, Math.max(0, Math.floor(B[i + 2])));
    if (-Math.min(B[i + 1], B[i + 10], B[i + 19]) <= job.ground[gy * job.W + gx] + 1) continue;
    for (let k = 0; k < 27; k++) low[n + k] = k % 9 === 1 ? -B[i + k] : B[i + k];
    n += 27;
  }
  const under = drone.buildTop(low.subarray(0, n), job.W, job.H, null);
  const w = new World(await get('data' + BS + (aliases[map + '.rsw'] ?? map + '.rsw')));
  const gnd = new Ground(await get('data' + BS + w.files.gnd)), gat = new GAT(await get('data' + BS + w.files.gat));
  const types = new Uint8Array(gat.width * gat.height); for (let i = 0; i < types.length; i++) types[i] = gat.cells[i * 5 + 4];
  const models = {}, inst = [];
  for (const m of w.models) {
    if (!(m.filename in models)) { try { models[m.filename] = new Model(await get('data' + BS + 'model' + BS + m.filename)); } catch { models[m.filename] = null; } }
    const mo = models[m.filename]; if (!mo) continue;
    mo.instances.length = 0; mo.createInstance(m, gnd.width, gnd.height);
    const M = mo.instances[0], b = mo.box; let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, h0 = Infinity, h1 = -Infinity;
    for (let c = 0; c < 8; c++) { const p = [c & 1 ? b.max[0] : b.min[0], c & 2 ? b.max[1] : b.min[1], c & 4 ? b.max[2] : b.min[2]];
      const gx = M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12], gy = M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13], gz = M[2] * p[0] + M[6] * p[1] + M[10] * p[2] + M[14];
      x0 = Math.min(x0, gx - 0.5); x1 = Math.max(x1, gx - 0.5); y0 = Math.min(y0, gz - 0.5); y1 = Math.max(y1, gz - 0.5); h0 = Math.min(h0, -gy); h1 = Math.max(h1, -gy); }
    if ([x0, x1, y0, y1, h0, h1].every(Number.isFinite)) inst.push({ f: m.filename, box: [x0, y0, x1, y1, h0, h1], rot: m.rotation[1], a: mo.hasAnimation?.() ? 1 : 0 }); // a：會動的模型，不在合併頂點裡（MapLoader.js:501）
  }
  const d = window.stage.diagnostics().drone;
  return { W: job.W, H: job.H, ground: b64(job.ground), top: b64(top), under: b64(under), types: b64(types), water: w.water?.level ? -w.water.level : null, inst, box: d.box, gMax: d.gMax, topMax: d.topMax };
}

async function extract(map) {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE(map)); return; }
    if (url.pathname === '/scope.json') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(scope)); return; }
    const key = rblKeyOfPath(url.pathname);
    if (key !== null) { let body = null; try { body = readFileSync(clientFile(CLIENT, client.rows.get(key))); } catch { /* 沒有這個檔 */ } res.writeHead(body ? 200 : 404, { 'content-type': 'application/octet-stream' }); res.end(body ?? undefined); return; }
    const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
    if (!file.startsWith(resolve(DASH)) || !TYPES[extname(file)] || !existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(readFileSync(file));
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage();
    page.on('pageerror', e => console.log('[page]', e.message.slice(0, 200)));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const ready = await (await page.waitForFunction(() => window.__out?.ready && window.__out, null, { timeout: 120000 })).jsonValue();
    if (ready.error) throw new Error(ready.error);
    await page.waitForFunction(() => window.stage.diagnostics().drone.ready && window.__job, null, { timeout: 300000 });
    return await page.evaluate(extractInPage, { map, aliases: scope.mapAlias ?? {} });
  } finally { await browser.close(); await new Promise(ok => server.close(ok)); }
}

const ko = s => new TextDecoder('euc-kr').decode(Buffer.from(String(s), 'latin1')); // RSW／RSM 檔名是 CP949，Legacy 讀成 latin1
for (const map of args) {
  const src = srcOf(map), row = manifest.maps[map];
  if (!FORCE && row?.src === src && row.algo === ALGO && existsSync(join(OUT, row.file))) { console.log(map, 'unchanged'); continue; }
  const t0 = performance.now(), rawFile = join(REPORT, `${map}-raw.json`);
  let raw = RAW && existsSync(rawFile) ? JSON.parse(readFileSync(rawFile, 'utf8')) : null;
  if (!raw) { raw = await extract(map); if (RAW) writeFileSync(rawFile, JSON.stringify(raw)); }
  if (!raw.dark) { const g = darkTiles(bytesOf(`data/${(scope.mapAlias ?? {})[`${map}.gnd`] ?? `${map}.gnd`}`), bytesOf); raw.dark = { w: g.w, h: g.h, dark: Buffer.from(g.dark).toString('base64') }; if (RAW) writeFileSync(rawFile, JSON.stringify(raw)); }
  for (const i of raw.inst) i.name = ko(i.f).split('\\').pop().replace(/\.rsm$/i, '');
  const t1 = performance.now(), baked = bakeMap(map, raw, overrides[map] ?? {});
  const table = encodeTable(map, baked, src), json = JSON.stringify(table), sha = createHash('sha256').update(json).digest('hex');
  writeFileSync(join(OUT, `${map}.json`), json);
  manifest.maps[map] = { file: `${map}.json`, sha256: sha, bytes: Buffer.byteLength(json), src, algo: ALGO };
  writeFileSync(join(REPORT, `${map}-report.json`), JSON.stringify({ map, src, extractMs: Math.round(t1 - t0), analyzeMs: Math.round(performance.now() - t1), bytes: Buffer.byteLength(json), ...baked.report }, null, 1));
  console.log(map, JSON.stringify({ bytes: Buffer.byteLength(json), extractMs: Math.round(t1 - t0), analyzeMs: Math.round(performance.now() - t1), ...baked.report.summary }));
}
manifest.maps = Object.fromEntries(Object.entries(manifest.maps).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(manifestFile, JSON.stringify(manifest, null, 1) + '\n');
