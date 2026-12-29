// Source/index and loopback fixture checks only. Private images stay in place.
import assert from 'node:assert/strict';
import {readFileSync, statSync} from 'node:fs';
import {createHash, randomUUID} from 'node:crypto';
import {execFileSync, spawn} from 'node:child_process';
import {resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {skipMissing} from './lib/native-root.mjs';
import {resolveItemAsset} from '../ops/ro-stack/ro-asset-resolver.mjs';
import {parsePools, cardSynthesisPayload} from '../ops/ro-stack/dashboard/card-synthesis-contract.mjs';

// Target only the changed loader, without replaying retained index/pixel/transaction checks.
if (process.env.CARD_ART_LOADING_ONLY === '1') {
  const saved = {fetch: globalThis.fetch, Image: globalThis.Image, FileReader: globalThis.FileReader, document: globalThis.document, window: globalThis.window};
  const starts = [], pending = [], sources = [];
  let active = 0, peak = 0, checks = 0;
  const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)); };
  const finish = async (ok = true) => { const p = pending.shift(); assert(p); active--; p.resolve({ok, blob: async () => new Blob(['original bytes'])}); await flush(); };
  try {
    globalThis.fetch = url => new Promise(resolve => { starts.push(url); pending.push({resolve, url}); peak = Math.max(peak, ++active); });
    globalThis.Image = class { decode() { return Promise.resolve(); } set src(value) { sources.push(value); queueMicrotask(() => this.onload()); } };
    globalThis.FileReader = class { readAsDataURL(blob) { void blob.arrayBuffer().then(b => { this.result = 'data:image/png;base64,' + Buffer.from(b).toString('base64'); this.onload(); }); } };
    globalThis.document = {createElement: tag => ({tag, children: [], dataset: {}, append(n) { this.children.push(n); }, remove() { this.removed = true; }})};
    globalThis.window = {roAssetResolver: {resolveItemAsset: ({itemId}) => ({name: 'Card ' + itemId,
      asset: {assetRole: itemId === 99 ? 'item-icon' : 'card-art', verified: true,
        webPath: itemId === 99 ? '/real-icon.png' : '/card-art/' + itemId}})}};
    const {warmArt, cardIcon} = await import('../ops/ro-stack/dashboard/card-synthesis-reveal.mjs');
    warmArt(Array.from({length: 12}, (_, i) => i + 1), {urgent: true});
    assert.equal(starts.length, 4); assert.equal(peak, 4); checks++; console.log('PASS existing queue limits all illustration downloads to4');
    const waiting = cardIcon({itemId: 1}); assert.equal(waiting.children[0].src, undefined);
    const generic = cardIcon({itemId: 99}); assert.equal(generic.children[0].src, '/real-icon.png'); assert.equal(starts.length, 4);
    checks++; console.log('PASS repeated illustrated fallback is queued; real item icon stays direct');
    warmArt([20], {urgent: true}); warmArt([20]);
    await finish(); assert.equal(starts[4], '/card-art/20');
    checks++; console.log('PASS confirmed result takes next free slot ahead of warmup and is not demoted');
    // Resolve the result with an HTTP failure, then drain only the finite warmup queue.
    while (pending[0]?.url !== '/card-art/20') await finish();
    await finish(false);
    while (pending.length) await finish();
    const failed = cardIcon({itemId: 20}); assert.equal(failed.children[0].removed, true);
    assert.equal(starts.filter(x => x === '/card-art/20').length, 1); assert.equal(peak, 4);
    checks++; console.log('PASS failed illustration does not retry or consume another slot');
    const downloaded = starts.length;
    for (let i = 0; i < 10; i++) assert.match(cardIcon({itemId: 1}).children[0].src, /^data:image\/png;base64,/);
    assert.match(waiting.children[0].src, /^data:image\/png;base64,/); assert.equal(starts.length, downloaded);
    assert(sources.every(x => x.startsWith('data:image/png;base64,')));
    checks++; console.log('PASS delayed fallback swaps decoded bytes; repeated displays make no HTTP downloads');
    console.log(JSON.stringify({scope: 'CARD_ART_LOADING_ONLY', checks, peak, starts, actualBrowserRequired: true}));
  } finally { Object.assign(globalThis, saved); }
  process.exit(0);
}

const root = fileURLToPath(new URL('../', import.meta.url));
const baselineSha = '78c84b3fdabe1bd0390b5a79ba3f6f86b1840f98';
const read = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const baseline = JSON.parse(execFileSync('git', ['show', baselineSha + ':docs/ro-asset-index/items.json'],
  {cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024}));
const index = read(resolve(root, 'docs/ro-asset-index/items.json'));
const provenance = read(resolve(root, 'docs/ro-asset-index/item-art-provenance.json'));
// Current release metadata reconciliation only; retained image/transaction suites stay separate.
if (process.env.CARD_ART_PROVENANCE_ONLY === '1') {
  const beforeBytes = readFileSync(process.env.CARD_ART_PREVIOUS_PROVENANCE);
  assert.equal(sha(beforeBytes), 'd9f2ca9319f2715684f6d622dc9275719178e17295771277b18ac3f7ca44797a');
  const previous = JSON.parse(beforeBytes);
  const accepted = JSON.parse(execFileSync('git', ['show', 'ed57c4afa095e65ab288b79a2b4782ffbbd18a65:docs/ro-asset-index/item-art-provenance.json'], {cwd: root, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024}));
  const original = new Map(previous.items.map(e => [e.itemId, e]));
  const acceptedById = new Map(accepted.items.map(e => [e.itemId, e]));
  const current = new Map(provenance.items.map(e => [e.itemId, e]));
  const indexById = new Map(index.entries.map(e => [e.itemId, e]));
  assert.equal(current.size, 1077); assert.equal(provenance.items.length, current.size);
  let preserved = 0, shared = 0;
  for (const [id, before] of original) {
    const actual = current.get(id); assert(actual);
    const card = acceptedById.get(id);
    if (!card) { assert.deepEqual(actual, before); preserved++; continue; }
    shared++; assert.equal(actual.aegisName, before.aegisName);
    for (const key of Object.keys(before)) {
      if (key === 'iconSource' && card.iconSource) {
        for (const k of Object.keys(before.iconSource)) assert.deepEqual(actual.iconSource[k], before.iconSource[k]);
        for (const k of Object.keys(card.iconSource)) assert.deepEqual(actual.iconSource[k], card.iconSource[k]);
        assert.deepEqual(card.iconSource, indexById.get(id).icon);
      } else assert.deepEqual(actual[key], before[key]);
    }
    if (card.resourceName !== undefined && card.resourceName !== before.resourceName) assert.equal(actual.cardArtResourceName, card.resourceName);
  }
  assert.equal(preserved, 379); assert.equal(shared, 77);
  for (const [id, card] of acceptedById) {
    const actual = current.get(id); assert.deepEqual(actual.cardArt, card.cardArt);
    assert.deepEqual(actual.cardArt, indexById.get(id).cardArt ?? indexById.get(id).icon);
    if (!original.has(id)) assert.deepEqual(actual, card);
  }
  assert.equal(acceptedById.size, 698);
  assert.equal(provenance.clientDir, previous.clientDir); assert.deepEqual(provenance.archives, previous.archives);
  assert.deepEqual(provenance.cardArtSource, {clientDir: accepted.clientDir, archives: accepted.archives});
  assert.deepEqual(provenance.heldConflictItemIds, accepted.heldConflictItemIds);
  console.log('CARD_ART_PROVENANCE_PASS preserved=379 shared=77 added=621 cards=698 total=1077');
  process.exit(0);
}
const catalog = parsePools(read(resolve(root, 'ops/ro-stack/dashboard/card-synthesis-pools.json')));
const manifestPath = process.env.CARD_ART_PRIVATE_MANIFEST;
if (!manifestPath) skipMissing('卡圖私有候選清單', '設 CARD_ART_PRIVATE_MANIFEST、CARD_ART_PRIVATE_MANIFEST_SHA256、CARD_ART_ACCEPTED_IMAGE_MANIFEST');
assert(manifestPath && process.env.CARD_ART_PRIVATE_MANIFEST_SHA256, 'Explicit private candidate manifest/hash required');
const manifestBytes = readFileSync(manifestPath), manifest = JSON.parse(manifestBytes);
const acceptedPath = process.env.CARD_ART_ACCEPTED_IMAGE_MANIFEST;
assert(acceptedPath, 'Explicit accepted image manifest required; pixel tests are retained, not rerun');
const acceptedBytes = readFileSync(acceptedPath), accepted = JSON.parse(acceptedBytes);
const before = new Map(baseline.entries.map(e => [e.itemId, e]));
const after = new Map(index.entries.map(e => [e.itemId, e]));
const newRows = accepted.rows.filter(r => r.result.operation === 'new');
const newIds = new Set(newRows.map(r => r.itemId));
const hold = Array.from({length: 11}, (_, i) => 27170 + i);
let checks = 0;
const check = async (name, fn) => { await fn(); checks++; console.log('PASS', name); };

await check('explicit hash-bound private candidate, no adoption or image copies', () => {
  assert.equal(sha(manifestBytes), process.env.CARD_ART_PRIVATE_MANIFEST_SHA256);
  assert.equal(sha(acceptedBytes), '170bfafddad9a046a6ea70f413b59c209e5a267317a1f3f5117cf95d777949ea');
  assert.equal(manifest.acceptedImageManifestSha256, sha(acceptedBytes));
  assert.equal(manifest.schema, 'g106-card-art-private-admission-candidate/1');
  assert.equal(manifest.candidateOnly, true); assert.equal(manifest.productionAdmitted, false);
  assert.equal(manifest.copiesRequired, false); assert.equal(manifest.archiveLoadPriority, 'UNKNOWN');
});
await check('632 unique illustrations = 621 new items plus 11 existing generic-icon items', () => {
  assert.equal(newRows.length, 632); assert.equal(newIds.size, 632);
  assert.equal(after.size, 927); assert.equal(index.entries.length, after.size);
  assert.equal(index.entries.filter(e => !before.has(e.itemId)).length, 621);
  assert.equal([...newIds].filter(id => before.has(id)).length, 11);
});
await check('original 66 and every unrelated item remain byte-equivalent JSON values', () => {
  assert.equal(baseline.entries.filter(e => e.icon?.assetRole === 'card-art').length, 66);
  for (const [id, entry] of before) if (!newIds.has(id)) assert.deepEqual(after.get(id), entry);
});
await check('11 generic icons and all original fields are preserved', () => {
  for (const id of newIds) if (before.has(id)) {
    const {cardArt, ...entry} = after.get(id);
    assert.deepEqual(entry, before.get(id)); assert(cardArt);
    assert.equal(entry.icon.assetRole, 'item-icon');
  }
});
await check('all 11 conflict IDs stay unchanged, without candidate art or binding', () => {
  assert.deepEqual(index.cardArtCandidate.heldConflictItemIds, hold);
  assert.deepEqual(manifest.heldConflictItemIds, hold); assert.deepEqual(provenance.heldConflictItemIds, hold);
  for (const id of hold) {
    assert.deepEqual(after.get(id), before.get(id)); assert(!after.get(id)?.cardArt);
    assert(!manifest.entries.some(e => e.itemId === id));
  }
});
await check('698 distinct art IDs and accurate aggregate coverage', () => {
  const illustrated = index.entries.filter(e => e.cardArt?.verified || e.icon?.assetRole === 'card-art');
  assert.equal(illustrated.length, 698); assert.equal(new Set(illustrated.map(e => e.itemId)).size, 698);
  assert.deepEqual(index.coverage, {entries: 927, originalIcons: 927, zhHantNames: 922,
    collectionArt: 214, cardArt: 698, itemIcons: 239});
  assert.equal(index.cardArtCandidate.archiveLoadPriority, 'UNKNOWN');
  assert.equal(index.cardArtCandidate.eligible, 709);
});
await check('632 source hashes, table identity, dimensions and output hashes match accepted evidence', () => {
  for (const row of newRows) {
    const art = after.get(row.itemId).cardArt;
    assert.equal(art.assetRole, 'card-art'); assert.equal(art.verified, true); assert.equal(art.candidateOnly, true);
    assert.equal(art.container, 'data.grf'); assert.equal(art.archiveLoadPriority, 'UNKNOWN');
    assert.equal(art.sourcePathHex, row.entryIdentity.rawPathHex);
    assert.equal(art.sourceSha256, row.result.sourceSha256); assert.equal(art.webSha256, row.result.outputSha256);
    assert.deepEqual([art.sourceWidth, art.sourceHeight, art.webWidth, art.webHeight], [300, 400, 300, 400]);
    assert.equal(art.sourceTable.sha256, row.tableSha256.toLowerCase());
    assert.deepEqual(art.sourceTable.rows.map(r => r.rowSha256), row.tableRecords.map(r => r.rawLineSha256));
    assert.equal(row.result.pixelEquality, true); assert.equal(row.result.status, 'PASS');
  }
});
await check('698 provenance records close over the actual shared index', () => {
  assert.equal(provenance.schemaVersion, 1); assert.equal(provenance.items.length, 1077);
  assert.equal(provenance.items.filter(e => e.cardArt).length, 698);
  assert.equal(new Set(provenance.items.map(e => e.itemId)).size, 1077);
  for (const e of provenance.items.filter(e => e.cardArt)) {
    const item = after.get(e.itemId);
    assert.equal(e.aegisName, item.aegisName);
    assert.deepEqual(e.cardArt, item.cardArt ?? item.icon);
  }
});
await check('central resolver returns every new illustration with confirmed ID and name', () => {
  for (const id of newIds) {
    const entry = after.get(id), resolved = resolveItemAsset({itemId: id});
    assert.equal(resolved.itemId, id); assert.equal(resolved.name, entry.zhHantName);
    assert.deepEqual(resolved.cardArt, entry.cardArt); assert.deepEqual(resolved.asset, entry.icon);
    assert.equal(catalog.poolOf.get(id), newRows.find(r => r.itemId === id).pool);
  }
});
await check('709 finite private bindings, existing files reused and no path escape', () => {
  assert.equal(manifest.entries.length, 709);
  assert.equal(new Set(manifest.entries.map(e => e.webPath)).size, 709);
  assert.equal(manifest.entries.filter(e => e.root === 'new632').length, 632);
  for (const binding of manifest.entries) {
    const base = resolve(manifest.roots[binding.root]), file = resolve(base, binding.relativePath);
    assert(file.startsWith(base + sep)); assert.equal(statSync(file).size, binding.bytes);
    const item = after.get(binding.itemId);
    assert([item.icon, item.cardArt].some(a => a?.webPath === binding.webPath && a.webSha256 === binding.sha256));
  }
});
await check('combined gameplay and non-card source remain at exact base78 blobs', () => {
  const paths = ['ops/ro-stack/dashboard/card-synthesis-contract.mjs', 'ops/ro-stack/dashboard/card-synthesis-session.mjs',
    'ops/ro-stack/dashboard/card-synthesis-pools.json', 'ops/ro-stack/dashboard/service-entry.mjs', 'ops/ro-stack/dashboard/app.js'];
  for (const path of paths) assert.equal(
    execFileSync('git', ['hash-object', '--path=' + path, path], {cwd: root, encoding: 'utf8'}).trim(),
    execFileSync('git', ['rev-parse', baselineSha + ':' + path], {cwd: root, encoding: 'utf8'}).trim());
  const markup = readFileSync(resolve(root, 'ops/ro-stack/dashboard/index.html'), 'utf8');
  const old = execFileSync('git', ['show', baselineSha + ':ops/ro-stack/dashboard/index.html'], {cwd: root, encoding: 'utf8'});
  const normalize = text => text.replace(/\r\n/g, '\n').replace(/card-synthesis-ui\.(css|mjs)\?v=[^"\s]+/g, 'card-synthesis-ui.$1?v=CACHE');
  assert.equal(normalize(markup), normalize(old));
});

// One owned ephemeral loopback child; no game services, and no art copies.
const targets = {NORMAL: 4008, BOSS: 4163, MVP: 4121};
const child = spawn(process.execPath, [resolve(root, 'scripts/card-synthesis-browser-fixture.mjs')], {
  cwd: root, env: {...process.env, CARD_SYNTHESIS_FIXTURE_PORT: '0',
    CARD_SYNTHESIS_FIXTURE_ART_RESULTS: JSON.stringify(targets)}, stdio: ['ignore', 'pipe', 'pipe']});
let childOutput = '', childError = '';
child.stderr.on('data', b => childError += b);
try {
  const baseUrl = await new Promise((resolveUrl, reject) => {
    const timer = setTimeout(() => reject(Error('Fixture startup timeout: ' + childError)), 8000);
    child.once('error', e => { clearTimeout(timer); reject(e); });
    child.once('exit', code => { clearTimeout(timer); reject(Error('Fixture exited ' + code + ': ' + childError)); });
    child.stdout.on('data', b => {
      childOutput += b; const m = childOutput.match(/card_synthesis_fixture=(http:\/\/127\.0\.0\.1:\d+\/)/);
      if (m) { clearTimeout(timer); resolveUrl(m[1]); }
    });
  });
  const json = async (route, options) => {
    const res = await fetch(baseUrl + route, {...options, signal: AbortSignal.timeout(8000)});
    assert(res.ok, route + ' HTTP ' + res.status); return res.json();
  };
  await check('fixture startup reads metadata only, requests zero illustrations', async () => {
    const m = await json('metrics'); assert.equal(m.admittedImages, 709); assert.equal(m.artRequests, 0);
  });
  for (const [pool, itemId] of Object.entries(targets)) {
    await check(pool + ' new art served as original 300x400 PNG with exact admitted hash', async () => {
      const art = resolveItemAsset({itemId}).cardArt;
      assert(newIds.has(itemId));
      const res = await fetch(baseUrl + art.webPath.slice(1)); assert.equal(res.status, 200);
      const b = Buffer.from(await res.arrayBuffer()); assert.equal(sha(b), art.webSha256);
      assert.equal(b.subarray(1, 4).toString(), 'PNG');
      assert.deepEqual([b.readUInt32BE(16), b.readUInt32BE(20)], [300, 400]);
    });
    await check(pool + ' ART fixture reaches confirmed receipt/readback without reroll on retry', async () => {
      await json('fixture/ART', {method: 'POST'});
      const snap = await json('api/card_synthesis'), p = snap.pools.find(p => p.name === pool);
      let left = p.inputCount;
      const inputs = [];
      for (const h of snap.holdings.filter(h => h.pool === pool && h.synthesisEligible)) {
        const quantity = Math.min(h.amount, left);
        if (quantity) inputs.push({inventoryIndex: h.inventoryIndex, itemId: h.itemId, quantity});
        left -= quantity; if (!left) break;
      }
      assert.equal(left, 0);
      const intent = cardSynthesisPayload(snap, pool, inputs, snap.services[0], randomUUID());
      const options = {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(intent)};
      await json('api/ro/agents/7/ownership/commands', options);
      let command;
      for (let i = 0; i < 3; i++) command = (await json('api/ro/agents/7/ownership/commands/' + intent.commandId)).command;
      assert.equal(command.status, 'CONFIRMED');
      assert.deepEqual(command.receipt.results, [{itemId, pool, upgraded: false}]);
      const readback = await json('api/card_synthesis');
      assert.equal(readback.zeny, snap.zeny);
      await json('api/ro/agents/7/ownership/commands', options);
      const retry = (await json('api/ro/agents/7/ownership/commands/' + intent.commandId)).command;
      assert.deepEqual(retry.receipt, command.receipt); assert.equal((await json('metrics')).postCount, 1);
    });
  }
  await check('unadmitted item art is rejected, without arbitrary filesystem serving', async () => {
    const res = await fetch(baseUrl + 'ro/client/items/card-art/unknown.png'); assert.equal(res.status, 404);
  });
  await check('exactly three selected images requested, never the entire catalog', async () => {
    const m = await json('metrics'); assert.equal(m.distinctArtRequests, 3); assert.equal(m.artRequests, 3);
  });
} finally {
  if (child.exitCode === null) {
    await new Promise((resolveExit, reject) => {
      const timer = setTimeout(() => reject(Error('Owned fixture cleanup timed out')), 5000);
      child.once('exit', () => {clearTimeout(timer); resolveExit();}); child.kill();
    });
  }
}
console.log('CARD_ART_INDEX_CANDIDATE_PASS checks=' + checks + ' evidence=SOURCE_AND_LOOPBACK_FIXTURE_ONLY');
