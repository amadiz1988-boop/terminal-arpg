// G8L-211 H2: the eye's 3D monsters (Granny .gr2: the castles' guardians, Emperium, the guild flag, the treasure chests). Legacy draws them with its
// own GR2ModelRenderer (Renderer/Entity/EntityView.js:357-384 UpdateBody, Renderer/GR2/GR2ModelRenderer.js) over the npm package granny-ro-js
// (Legacy package.json:68 "~1.5.0"); the eye ships 1.5.0 as published (scripts/fixtures/granny-ro-js-1.5.0/) behind a hand shell that loads it on
// the first 3D monster (odin-rbl-env/granny-ro-js-wasm.js). The tree holds each rostered model and its action banks (look-universe model3d: every
// mob_db id with a .gr2 body; scripts/lib/odin-rbl-closure.mjs modelNames).
// Browser half: the vendored tree under the dashboard's own CSP, no client (CI has none): a model file answers with bytes that are no .gr2, so the
// decoder's own rejection drives Legacy's fallback to the Poring (GR2ModelRenderer.js:446-452 -> isMissing -> EntityView GR2_FALLBACK_JOB 1002).
// G211_GR2_MUTANT=<name> runs the same checks with one guard changed in memory (node: registerHooks; the shell: as the test server serves it);
// the last test runs every mutant in a child and each must turn this file red.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const repo = join(import.meta.dirname, '..');
const VENDOR = join(repo, 'ops/ro-stack/dashboard/vendor/rbl'), BUNDLE = join(repo, 'ops/ro-stack/dashboard/odin-rbl-bundle');
const SHELL = '__stubs__/npm/granny-ro-js/wasm.js', PACKAGE = '__stubs__/npm/granny-ro-js/granny-ro.wasm.esm.js';
const CLOSURE = 'scripts/lib/odin-rbl-closure.mjs', UNIVERSE = 'scripts/build-look-universe.mjs';
// [name, file, anchor, replacement]
const MUTANTS = [
  ['shell: the loaded package is not kept', SHELL, 'granny = module;', ''],
  ['shell: a refused wasm is not taken', SHELL, ".catch(error => console.warn('[granny-ro-js] wasm refused, the pure-JS decode is used', error))", ''],
  ['shell: a package that cannot load is not taken', SHELL, ", error => console.error('[granny-ro-js] the decoder could not be loaded; 3D monsters fall back to the Poring', error)", ''],
  ['shell: the package loaded with the stage', SHELL, 'export function ready() {', "import('./granny-ro.wasm.esm.js');\nexport function ready() {"],
  ['closure: a .gr2 body named as a sprite', CLOSURE, 'if (/\\.gr2$/.test(path)) for', 'if (false) for'],
  ['closure: a model the roster lacks named', CLOSURE, "if (!GR2_ROSTER.includes(file.slice(0, -'.gr2'.length))) return [];", ''],
  ['closure: the action banks left out', CLOSURE, '...bankPathsFor(model).map(bank => bank.path)', ''],
  ['universe: every mob_db id taken', UNIVERSE, "/\\.gr2$/i.test(body ?? '')", 'true'],
  ['universe: an import row replaces the db row', UNIVERSE, 'if (!rows.has(id) && /', 'if (/'],
];

const mutant = process.env.G211_GR2_MUTANT;
const chosen = mutant && (MUTANTS.find(([name]) => name === mutant) ?? assert.fail(`unknown mutant ${mutant}`));
let hits = chosen ? 0 : 1;
const mutate = (file, source) => {
  if (!chosen || chosen[1] !== file) return source;
  hits = source.split(chosen[2]).length - 1;
  return source.replace(chosen[2], () => chosen[3]);
};
if (chosen) {
  registerHooks({ load(url, context, nextLoad) {
    const loaded = nextLoad(url, context), file = [CLOSURE, UNIVERSE].find(f => url.endsWith(`/${f}`));
    return file ? { ...loaded, source: mutate(file, String(loaded.source)) } : loaded;
  } });
  process.on('exit', () => { if (hits !== 1) { console.error(`MUTANT ANCHOR ${mutant}: ${hits} hits`); process.exitCode = 3; } });
}
const { GR2_ROSTER, actorNames, modelNames, npcBodyPath, bodyPath } = await import(`../${CLOSURE}`);
const { model3dRows } = await import(`../${UNIVERSE}`);
const { rblKey } = await import('./lib/asset-coverage.mjs');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const universe = JSON.parse(readFileSync(join(repo, 'scripts/data/look-universe.json'), 'utf8'));
const record = JSON.parse(readFileSync(join(repo, 'docs/project-control/odin-rbl-v1-private-assets.json'), 'utf8'));

test('model3d: every mob_db id whose Legacy body is a .gr2, the db row first (db/re, then db/import)', () => {
  const mobFiles = [['db/re/mob_db.yml', '  - Id: 1002\n    AegisName: PORING\n  - Id: 1286\n    AegisName: KNIGHT_GUARDIAN\n'],
    ['db/import/mob_db.yml', '  - Id: 1286\n    AegisName: KNIGHT_GUARDIAN\n  - Id: 1288\n    AegisName: EMPELIUM\n']];
  const table = { 1002: 'PORING', 1286: 'Kguardian90_7.gr2', 1288: 'Empelium90_0.gr2' };
  assert.deepEqual(model3dRows(mobFiles, table), [{ id: 1286, model: 'kguardian90_7', at: 'db/re/mob_db.yml:3' }, { id: 1288, model: 'empelium90_0', at: 'db/import/mob_db.yml:3' }]);
  // The committed universe holds the castles' 3D monsters a script spawns by a variable id (npc/guild/), which the spawn scan cannot see.
  const models = new Map(universe.model3d.map(row => [row.id, row.model]));
  for (const [id, model] of [[1285, 'aguardian90_8'], [1286, 'kguardian90_7'], [1287, 'sguardian90_9'], [1288, 'empelium90_0'], [1324, 'treasurebox_2'], [1938, 'treasurebox_2']]) assert.equal(models.get(id), model, `mob ${id}`);
  assert.equal(universe.counts.model3d, universe.model3d.length);
});

test('closure: a rostered .gr2 body is its model and banks, an unrostered one nothing (the Poring is drawn), a sprite body its .spr/.act', () => {
  assert.deepEqual([...GR2_ROSTER].sort(), ['aguardian90_8', 'empelium90_0', 'guildflag90_1', 'kguardian90_7', 'sguardian90_9', 'treasurebox_2']);
  assert.deepEqual(modelNames(bodyPath(1286, 0)), ['data/model/3dmob/kguardian90_7.gr2', ...['attack', 'damage', 'dead', 'move'].map(n => `data/model/3dmob_bone/7_${n}.gr2`)]);
  assert.deepEqual(modelNames(bodyPath(1324, 0)), ['data/model/3dmob/treasurebox_2.gr2', 'data/model/3dmob_bone/2_dead.gr2', 'data/model/3dmob_bone/2_damage.gr2']);
  assert.deepEqual(modelNames(npcBodyPath(722)), ['data/model/3dmob/guildflag90_1.gr2']); // the guild flag is an NPC class
  assert.deepEqual(modelNames(bodyPath(1181, 0)), []); // dragon_5.gr2: not rostered, EntityView draws the Poring
  const { absent } = actorNames({ mobs: [1002, 1181, 1286], jobs: [], npcs: [722], manifest: { rows: new Map() } });
  assert.ok(absent.includes('data/model/3dmob/kguardian90_7.gr2') && absent.includes('data/model/3dmob/guildflag90_1.gr2'));
  assert.ok(absent.includes(rblKey(`${bodyPath(1002, 0)}.spr`)), 'a sprite monster keeps its sprite');
  assert.deepEqual(absent.filter(key => key.includes('.gr2.') || key.includes('dragon_5')), []);
});

test('the record: every 3D monster is in scope and none is a stand-in; each rostered model and bank is in the tree', () => {
  const mobs = new Set(record.scope.mobs), stand = new Set(record.scope.mobsAbsent);
  for (const { id } of universe.model3d) { assert.ok(mobs.has(id), `mob ${id} in scope`); assert.ok(!stand.has(id), `mob ${id} not a Poring stand-in`); }
  const files = new Set(record.files.map(file => file.key));
  const want = [...new Set(universe.model3d.flatMap(row => modelNames(`x/${row.model}.gr2`)).concat(modelNames(npcBodyPath(722))))].sort();
  assert.equal(want.length, 20);
  assert.deepEqual(want.filter(key => !files.has(key)), []);
});

test('the package is 1.5.0 as pinned, beside its shell in the vendor tree and beside the bundle, which does not hold it', () => {
  const fixture = join(repo, 'scripts/fixtures/granny-ro-js-1.5.0'), meta = JSON.parse(readFileSync(join(fixture, 'SOURCE.json'), 'utf8'));
  assert.equal(JSON.parse(readFileSync(join(fixture, 'package.json'), 'utf8')).version, '1.5.0');
  assert.match(readFileSync(join(fixture, 'LICENSE'), 'utf8'), /^MIT License/);
  for (const [file, sha] of Object.entries(meta.files)) assert.equal(sha256(readFileSync(join(fixture, file))), sha, file);
  const pinned = readFileSync(join(fixture, 'dist/granny-ro.wasm.esm.js'));
  assert.ok(readFileSync(join(VENDOR, PACKAGE)).equals(pinned));
  assert.ok(readFileSync(join(BUNDLE, 'granny-ro.wasm.esm.js')).equals(pinned));
  const stage = readFileSync(join(BUNDLE, 'odin-rbl-stage.js'), 'utf8');
  assert.ok(stage.includes('import(`./granny-ro.wasm.esm.js`)') && !stage.includes('igc arith alphabet'), 'the bundle imports the decoder at run time and holds none of it');
});

// The dashboard's own CSP (ops/ro-stack/dashboard.mjs securityHeaders): no 'wasm-unsafe-eval', so the package's wasm is refused and its JS decode runs.
const CSP = /'content-security-policy':\s*\n?\s*"([^"]+)"/.exec(readFileSync(join(repo, 'ops/ro-stack/dashboard.mjs'), 'utf8'))[1];
const SCRIPT = `const out = {};
try {
  await import('/Renderer/MapRenderer.js'); // Legacy's entry order (the stage's too): the entity modules import each other in a cycle
  const { default: Entity } = await import('/Renderer/Entity/Entity.js');
  const { default: GR2 } = await import('/Renderer/GR2/GR2ModelRenderer.js');
  const { default: Client } = await import('/Core/Client.js');
  const loads = [];
  Client.loadFile = name => { loads.push(name); }; // which sprite Legacy asks for (no asset worker here, no client in CI)
  Client.getFile = (name, onload) => setTimeout(() => onload(new Uint8Array(256).fill(7).buffer)); // no client: bytes that are no .gr2
  const granny = async () => (await fetch('/__granny')).json(); // how often the server was asked for the package
  const body = job => { const e = new Entity(); e.objecttype = Entity.TYPE_MOB; loads.length = 0; e.job = job; return { e, gr2: e.gr2, loads: [...loads] }; };
  const guardian = body(1286), poring = body(1002), dragon = body(1181);
  Object.assign(out, { guardian: { gr2: guardian.gr2, loads: guardian.loads }, poring: { gr2: poring.gr2, loads: poring.loads }, dragon: { gr2: dragon.gr2, loads: dragon.loads }, grannyBefore: await granny() });
  GR2.attach(guardian.e); // EntityRender.js:102-104, the first frame of a 3D body
  const end = performance.now() + 30000;
  while (!GR2.isMissing(guardian.gr2) && performance.now() < end) await new Promise(ok => setTimeout(ok, 20));
  out.missing = GR2.isMissing(guardian.gr2);
  await new Promise(ok => setTimeout(ok, 200));
  out.grannyAfter = await granny();
  loads.length = 0;
  guardian.e.job = guardian.e._job; // EntityRender.js:108-114: a flagged model re-resolves the body
  out.fallback = { gr2: guardian.e.gr2, loads: [...loads] };
} catch (error) { out.error = String(error?.stack ?? error); }
window.__gr2 = out;
`;

async function inBrowser({ withPackage }) {
  let asked = 0;
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/__granny') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(String(asked)); return; }
    if (path === `/${PACKAGE}`) asked++;
    if (path === '/') { res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': CSP }); res.end('<!doctype html><meta charset="utf-8"><script type="module" src="/__gr2.js"></script>'); return; }
    if (path === '/__gr2.js') { res.writeHead(200, { 'content-type': 'text/javascript', 'content-security-policy': CSP }); res.end(SCRIPT); return; }
    const rel = path.slice(1), file = join(VENDOR, rel);
    if (!file.startsWith(VENDOR) || !rel.endsWith('.js') || (!withPackage && rel === PACKAGE)) { res.writeHead(404); res.end(); return; }
    try { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(rel === SHELL ? mutate(SHELL, readFileSync(file, 'utf8')) : readFileSync(file)); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage(), errors = [], consoleLines = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => consoleLines.push(`${message.type()}: ${message.text()}`));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const out = await (await page.waitForFunction(() => window.__gr2, null, { timeout: 90000 })).jsonValue();
    return { out, errors, consoleLines };
  } finally {
    await browser.close();
    await new Promise(ok => server.close(ok));
  }
}

const poringSpr = loads => loads.some(name => name.endsWith('/poring.spr'));
for (const withPackage of [true, false]) {
  test(`browser, ${withPackage ? 'package served' : 'package missing'}: a rostered model takes the 3D path, others the sprite path; a model that cannot decode falls back to the Poring`, { timeout: 120000 }, async () => {
    const { out, errors, consoleLines } = await inBrowser({ withPackage });
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(errors, [], 'no page error');
    assert.equal(out.guardian.gr2, 'data/model/3dmob/kguardian90_7.gr2', 'the knight guardian is a 3D body');
    assert.ok(!out.guardian.loads.some(name => name.endsWith('.spr')), 'and loads no body sprite');
    assert.ok(out.poring.gr2 === null && poringSpr(out.poring.loads), 'a sprite monster keeps the sprite path');
    assert.ok(out.dragon.gr2 === null && poringSpr(out.dragon.loads), 'a .gr2 the roster lacks (dragon_5) is the Poring at once');
    assert.equal(out.grannyBefore, 0, 'the decoder is not fetched before a 3D monster is drawn');
    assert.equal(out.missing, true, 'a model that cannot decode is flagged missing');
    assert.ok(out.fallback.gr2 === null && poringSpr(out.fallback.loads), 'and the guardian is drawn as the Poring');
    const failed = consoleLines.filter(line => line.includes('[GR2ModelRenderer] decode failed'));
    assert.equal(failed.length, 1, consoleLines.join('\n'));
    if (withPackage) {
      assert.equal(out.grannyAfter, 1, 'the decoder is fetched once, on the first 3D monster');
      assert.ok(!failed[0].includes('not loaded'), `the package's own decoder rejected the bytes: ${failed[0]}`);
    } else {
      assert.ok(consoleLines.some(line => line.includes('[granny-ro-js] the decoder could not be loaded')), consoleLines.join('\n'));
      assert.ok(failed[0].includes('granny-ro-js is not loaded'), failed[0]);
    }
  });
}

test('each 3D guard, changed in memory, turns this file red', { skip: Boolean(mutant), timeout: 1800000 }, () => {
  const file = fileURLToPath(import.meta.url), survived = [], env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // the child is a test run of its own, not this runner's subprocess
  for (const [name] of MUTANTS) {
    const child = spawnSync(process.execPath, ['--test', '--test-reporter=dot', file], { env: { ...env, G211_GR2_MUTANT: name }, encoding: 'utf8', timeout: 300000 });
    if (child.status === 0) survived.push(name);
    else if (/MUTANT ANCHOR/.test(`${child.stdout}${child.stderr}`)) survived.push(`${name} (anchor)`);
  }
  assert.deepEqual(survived, [], 'every mutant is caught');
});
