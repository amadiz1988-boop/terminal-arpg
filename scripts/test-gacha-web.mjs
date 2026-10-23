// Bounded checks for the World Tree gacha entry (Web only; no Native, no Production).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { dashboardAssetUrl, dashboardModuleScriptUrl, readDashboardTestFile } from './lib/dashboard-asset-version-test.mjs';
import { serveGachaMedia, readGachaEntry, mediaRange } from '../ops/ro-stack/gacha-media.mjs';

const read = (p) => readDashboardTestFile(new URL('../' + p, import.meta.url), 'utf8');
let passed = 0; const ok = (name) => { passed++; console.log('PASS ' + name); };

// 1. World Tree menu: exactly one 轉蛋 button, outside the [data-tab] panel router, with its shell script.
const html = read('ops/ro-stack/dashboard/index.html');
const buttons = html.match(/<button[^>]*data-world-tree-service="gacha"[^>]*>/g) || [];
assert.equal(buttons.length, 1); assert.ok(!/data-tab=/.test(buttons[0]));
assert.ok(html.includes('<b>轉蛋</b>'));
assert.ok(html.indexOf('data-world-tree-service="gacha"') < html.indexOf('<!-- world-tree:tabs:begin'));
assert.equal(dashboardModuleScriptUrl(html, 'gacha-shell.mjs'), dashboardAssetUrl('gacha-shell.mjs'));
ok('menu button and shell script');

// 2. Shell only navigates when the server says the character is on g8l_hub.
const shell = read('ops/ro-stack/dashboard/gacha-shell.mjs');
assert.ok(/if \(entry\?\.onHub\) \{ location\.assign\('\/poc\/gacha-v1\/live\.html'\)/.test(shell));
ok('shell navigation gate');

// 3. Live page: controls require LIVE + Native admission; preview balances never decide LIVE.
const app = read('ops/ro-stack/dashboard/poc/gacha-v1/app.js');
for (const guard of ["LIVE && liveEntry?.available === true", "!canTransact('draw')", "canTransact('redeem')", "if (LIVE) return liveTransaction('draw'", "LIVE ? quote?.prices", "if (LIVE) {"])
  assert.ok(app.includes(guard), guard);
const dash = read('ops/ro-stack/dashboard/app.js');
const um = Object.fromEntries([...dash.matchAll(/(\w+): '([^']+)'/g)].map((m) => [m[1], m[2]]));
const refs = dash.match(/g8l_hub: \[([^\]]+)\],/)[1].split(',').map((ref) => ref.trim());
const expected = refs.map((ref) => { assert.ok(ref.startsWith('userMapMusic.')); return um[ref.slice('userMapMusic.'.length)]; });
assert.ok(expected.length > 0 && expected.every((url) => typeof url === 'string'));
const list = JSON.parse(app.match(/export const WORLD_TREE_BGM = (\[[^\]]+\]);/)[1].replaceAll("'", '"'));
assert.deepEqual(list, expected);
assert.ok(!/<script>/.test(read('ops/ro-stack/dashboard/poc/gacha-v1/live.html')), 'CSP: no inline script');
ok('live page fail-closed and shared World Tree playlist');

// 4. Entry projection: only a fresh g8l_hub live row counts; it never opens transactions.
const acc = { characterId: 150001 };
let e = await readGachaEntry(acc, async () => ({ fresh: true, map: 'g8l_hub' }));
assert.equal(e.onHub, true); assert.equal(e.available, false); assert.equal(e.reason, 'GACHA_DISABLED');
e = await readGachaEntry(acc, async () => ({ fresh: false, map: 'g8l_hub' })); assert.equal(e.onHub, false);
e = await readGachaEntry(acc, async () => ({ fresh: true, map: 'prt_fild08' })); assert.equal(e.reason, 'GACHA_WORLD_TREE_REQUIRED');
e = await readGachaEntry(acc, async () => { throw Error('down'); }); assert.equal(e.onHub, false);
e = await readGachaEntry({}, async () => ({})); assert.equal(e.reason, 'GACHA_CHARACTER_UNAVAILABLE');
ok('entry projection');

// 5. Media: only recorded files, exact bytes, byte ranges.
const record = JSON.parse(read('docs/project-control/world-tree-gacha-v1-private-assets.json'));
const sample = record.files.find((f) => f.path.endsWith('manifest.json'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gacha-media-'));
try {
  const write = (rel, bytes) => { const t = path.join(tmp, rel); fs.mkdirSync(path.dirname(t), { recursive: true }); fs.writeFileSync(t, bytes); };
  const res = () => { const r = { status: 0, headers: null, body: null, writeHead(s, h) { this.status = s; this.headers = h; }, end(b) { this.body = b; } }; return r; };
  const req = (range) => ({ method: 'GET', headers: range ? { range } : {} });
  const real = fs.readFileSync(path.join(process.env.GACHA_PRIVATE_ASSET_ROOT || 'ops/ro-stack/gacha-private-assets', sample.path));
  assert.equal(createHash('sha256').update(real).digest('hex'), sample.sha256);
  write(sample.path, real);
  let r = res(); await serveGachaMedia(req(), r, sample.path, tmp); assert.equal(r.status, 200); assert.equal(r.body.length, sample.bytes);
  r = res(); await serveGachaMedia(req('bytes=0-9'), r, sample.path, tmp); assert.equal(r.status, 206); assert.equal(r.body.length, 10);
  await assert.rejects(serveGachaMedia(req(), res(), 'gods/../../secret.txt', tmp), (x) => x.status === 404);
  await assert.rejects(serveGachaMedia(req(), res(), 'gods/not-recorded.png', tmp), (x) => x.status === 404);
  write(sample.path, Buffer.concat([real, Buffer.from(' ')]));
  await assert.rejects(serveGachaMedia(req(), res(), sample.path, tmp), (x) => x.status === 503 && x.message === 'GACHA_PRIVATE_ASSET_DRIFT');
  assert.equal(mediaRange('bytes=99-1', 10), null);
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
ok('hash-verified private media');

// 6. Authenticated transaction routes reuse Native queue, admission and idempotent readback.
const server = read('ops/ro-stack/dashboard.mjs');
assert.ok(server.includes('await handleGachaRequest(request, response, account, url,'));
const contract = read('ops/ro-stack/gacha-transaction.mjs');
assert.ok(contract.includes("['/api/gacha/draw', '/api/gacha/redeem']"));
const route = contract.slice(contract.indexOf("if (['/api/gacha/draw'"), contract.indexOf("if (url.pathname === '/api/gacha'"));
assert.ok(route.includes("if (!account) throw new HttpError(401, 'login_required')"));
assert.ok(route.includes('submitGachaRoute')); assert.ok(route.includes('queueOwnershipCommand'));
assert.ok(server.includes('await admitGachaIntent'));
assert.ok(server.includes('existingHash !== payloadHash')); assert.ok(server.includes('return getOwnershipCommand(account, charId, commandId)'));
assert.ok(contract.includes("process.env.GACHA_TRANSACTIONS_ENABLED === 'true'"));
assert.ok(contract.includes("fail(503, 'GACHA_DISABLED')"));
assert.ok(contract.includes("if (!account) fail(401, 'login_required')"));
ok('dashboard routes');
console.log(JSON.stringify({ result: 'PASS', passed }));
