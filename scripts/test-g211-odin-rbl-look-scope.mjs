// G8L-211 H6: the eye's tree holds every player look the whole server can show: each job of either sex, each mount, cart, falcon and wolf, a
// weapon and a shield. Rule: what Legacy itself asks for when Native's sight shows such a player (its own entry and option handlers, Engine/
// MapEngine/Entity.js:154-210 falcon / wolf / cart, Renderer/Entity/EntityState.js:390-405 mounts, EntityView.js UpdateBody / UpdateGeneric) is in
// the tree or recorded as absent from the client (原廠無); the stage's missing.counts.other (odin-rbl-stage countMissing, Core/MemoryManager.js:93-101
// fails silently) stays 0. CI has no client: the route answers every name the record holds with a well-formed stand-in sprite, so Legacy asks on.
// The closure (scripts/lib/odin-rbl-universe.mjs universeNames) must name each of those files; MAX_CARTS and the option bits come from Native
// (scripts/build-look-universe.mjs rideRows). G211_LOOK_MUTANT=<name> changes one guard in memory; the last test runs each, every one must turn red.
// The stage draws at most CROWD.people players at once (odin-crowd-gate.mjs, R114), so the scenes come in batches of that many: one batch in, its files
// asked for, out again, the next one in.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { registerHooks } from 'node:module';
import { extname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const UNIVERSE = 'scripts/lib/odin-rbl-universe.mjs', BUILD = 'scripts/build-look-universe.mjs';
// [name, file, anchor, replacement]
const MUTANTS = [
  ['universe: no mounts', UNIVERSE, 'if (RIDING.some(name => bits.has(name))) {', 'if (false) {'],
  ['universe: only the mounts Native has as jobs', UNIVERSE, 'mount !== undefined && !own.has(mount)', 'mount !== undefined && own.has(mount)'],
  ['universe: a mount carries a shield', UNIVERSE, 'dress(mount, sex, new Set(), true)', 'dress(mount, sex, new Set(), false)'],
  ['universe: the last cart left out', UNIVERSE, 'for (let cart = min; cart <= max; cart++)', 'for (let cart = min; cart < max; cart++)'],
  ['universe: the super novice cart left out', UNIVERSE, 'for (let cart = min; cart <= max; cart++)', 'for (let cart = min + 1; cart <= max; cart++)'],
  ['universe: falcons on the others', UNIVERSE, 'if (DB.isHunter(id))', 'if (!DB.isHunter(id))'],
  ['universe: no falcon bit', UNIVERSE, "if (bits.has('OPTION_FALCON'))", "if (bits.has('OPTION_FALCON_'))"],
  ['universe: no wolf bit', UNIVERSE, "if (bits.has('OPTION_WUG'))", "if (bits.has('OPTION_WUG_'))"],
  ['build: every #elif taken', BUILD, 'const ok = !top.taken && (!cond || packetver >= Number(cond[2]));', 'const ok = !cond || packetver >= Number(cond[2]);'],
  ['build: another #if has its #else live', BUILD, "else if (/^#if/.test(t)) { stack.push({ outer: live, taken: true }); }", "else if (/^#if/.test(t)) { stack.push({ outer: live, taken: false }); }"],
  ['build: a nested #if ignores its outer', BUILD, 'stack.push({ outer: live, taken: ok }); live = live && ok;', 'stack.push({ outer: live, taken: ok }); live = ok;'],
  ['build: no packets.hpp default', BUILD, ' ?? /^[ \\t]*#define[ \\t]+PACKETVER[ \\t]+(\\d+)/m.exec(packetsText)', ''],
  ['build: an option bit Native lacks passes', BUILD, "if (!m) throw Error(`status.hpp lacks ${name}`);", 'if (!m) return { id: 0, const: name, at: null };'],
];
const mutant = process.env.G211_LOOK_MUTANT;
if (mutant) {
  const [, file, anchor, replacement] = MUTANTS.find(([name]) => name === mutant) ?? assert.fail(`unknown mutant ${mutant}`);
  let hits = 0;
  registerHooks({
    load(url, context, nextLoad) {
      const loaded = nextLoad(url, context);
      if (!url.endsWith(`/${file}`)) return loaded;
      const source = String(loaded.source);
      hits = source.split(anchor).length - 1;
      return { ...loaded, source: source.replace(anchor, () => replacement) };
    },
  });
  process.on('exit', () => { if (hits !== 1) { console.error(`MUTANT ANCHOR ${mutant}: ${hits} hits`); process.exitCode = 3; } });
}
const repo = join(import.meta.dirname, '..'), DASH = join(repo, 'ops/ro-stack/dashboard');
const { packetVersion, maxCarts, rideRows, RIDE_OPTIONS } = await import(`../${BUILD}`);
const { universeNames } = await import(`../${UNIVERSE}`);
const { DB } = await import('./lib/odin-rbl-paperdoll.mjs');
const { rblKey, rblKeyOfPath } = await import('../ops/ro-stack/dashboard/rbl-client-static.mjs');
const { RECORD_PATH, payloadOf } = await import('./lib/odin-rbl-assets.mjs');
const { CROWD } = await import('../ops/ro-stack/dashboard/odin-crowd-gate.mjs');
const { actBytes, sampleSprite } = await import('./lib/odin-fx-k6a-files.mjs');
const { default: MountTable } = await import('../ops/ro-stack/dashboard/vendor/rbl/DB/Jobs/MountTable.js');
const readJson = path => JSON.parse(readFileSync(join(repo, path), 'utf8'));

// The block of rAthena src/common/mmo.hpp that sets MAX_CARTS (as at 7ebab39c, :1202-1217), with the custom #ifndef inside.
const MMO = ['#if PACKETVER >= 20120201', '\t#define NEW_CARTS', '\t#ifndef ENABLE_SC_SAVING', '\t#warning "Cart won\'t be able to be saved for relog"', '\t#endif',
  '#if PACKETVER >= 20191106', '\t#define MAX_CARTS 13', '#elif PACKETVER >= 20150826', '\t#define MAX_CARTS 12', '#else', '\t#define MAX_CARTS 9', '#endif',
  '#else', '\t#define MAX_CARTS 5', '#endif'].join('\n');
test('MAX_CARTS is the one the preprocessor keeps at the PACKETVER in force; the custom define wins over packets.hpp', () => {
  assert.deepEqual([20211103, 20191106, 20191105, 20150826, 20150825, 20120201, 20120131].map(v => maxCarts(MMO, v).max), [13, 13, 12, 12, 9, 9, 5]);
  assert.equal(maxCarts(MMO, 20211103).at, 'src/common/mmo.hpp:7');
  // An #if that is not PACKETVER keeps its first branch (rAthena builds define what it tests), its #else is dead.
  assert.equal(maxCarts('#ifdef X\n#define MAX_CARTS 7\n#else\n#define MAX_CARTS 8\n#endif', 1).max, 7);
  assert.equal(maxCarts('#define MAX_CARTS 4\n#if PACKETVER >= 30000000\n#if PACKETVER >= 1\n#define MAX_CARTS 7\n#endif\n#endif', 20211103).max, 4, 'a live #if inside a dead one is dead');
  assert.throws(() => maxCarts('#define OTHER 1', 1), /MAX_CARTS not defined/);
  const packets = '#ifndef PACKETVER\n\t#define PACKETVER 20211103\n#endif';
  assert.equal(packetVersion('// #define PACKETVER 20151104\n', packets), 20211103, 'a commented custom define is no define');
  assert.equal(packetVersion('#define PACKETVER 20151104\n', packets), 20151104);
  assert.throws(() => packetVersion('', ''), /PACKETVER not found/);
});

test('the ride rows are e_option\'s own bits with file:line, carts 0..MAX_CARTS; a bit Native lacks stops the build', () => {
  const status = `enum e_option : uint32 {\n${RIDE_OPTIONS.map((name, i) => `\t${name} = 0x${(1 << i).toString(16)},`).join('\n')}\n};`;
  const native = { status, enum: MMO, packets: '#define PACKETVER 20211103', custom: '', pc: 'x\nbool pc_setcart(map_session_data *sd,int32 type) {' };
  const ride = rideRows(native);
  assert.deepEqual(ride.option.map(row => [row.const, row.id, row.at]), RIDE_OPTIONS.map((name, i) => [name, 1 << i, `src/map/status.hpp:${i + 2}`]));
  assert.deepEqual(ride.carts, { min: 0, max: 13, at: ['src/common/mmo.hpp:7', 'src/map/pc.cpp:2'] });
  assert.throws(() => rideRows({ ...native, status: status.replace('OPTION_WUG ', 'OPTION_WOLF ') }), /status\.hpp lacks OPTION_WUG/);
  const committed = readJson('scripts/data/look-universe.json').ride;
  assert.deepEqual(committed.option.map(row => row.const), [...RIDE_OPTIONS]);
  assert.deepEqual([committed.carts.min, committed.carts.max], [0, 13], 'Native 7ebab39c: PACKETVER 20211103 >= 20191106');
});

// The scenes: one player per job and sex, per mount, per cart, per falcon and wolf, and a Knight with a sword and a guard.
const universe = readJson('scripts/data/look-universe.json'), record = readJson(RECORD_PATH);
const SEX = { female: 0, male: 1 }, OPT = Object.fromEntries(universe.ride.option.map(row => [row.const, row.id]));
const jobs = universe.jobs.map(row => [row.id, row.sexes.map(name => SEX[name])]);
const scenes = [];
let gid = 30000;
const add = (cls, sex, opt = 0, extra = {}) => scenes.push({ id: gid++, cls, sex, opt, ...extra });
for (const [cls, sexes] of jobs) for (const sex of sexes) add(cls, sex);
// A mount: the riding bit on a job MountTable mounts (body palette 1: the mount's own palette), else nothing changes in Legacy.
for (const [cls, sexes] of jobs) if (MountTable[cls] !== undefined) for (const sex of sexes) add(cls, sex, OPT.OPTION_RIDING, { pal: 1, shield: 2101 });
for (let cart = 1; cart <= universe.ride.carts.max; cart++) add(5, 1, OPT.OPTION_CART1, { cart }); // Merchant; EFST_ON_PUSH_CART val1 = the cart (SendVal1)
add(23, 1, OPT.OPTION_CART1); // a Super Novice's cart is cart 0 (Engine/MapEngine/Entity.js:208)
for (const [cls] of jobs) if (DB.isHunter(cls)) add(cls, 1, OPT.OPTION_FALCON);
for (const cls of [4056, 4257]) add(cls, 1, OPT.OPTION_WUG); // Ranger, Wind Hawk
add(7, 1, 0, { weapon: 1101, shield: 2101 }); // Knight: Sword, Guard
const EFST_ON_PUSH_CART = 673;

const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript' };
const PAGE = scope => `<!doctype html><meta charset="utf-8"><body><div id="slot"></div><script type="module">
const out = window.__out = { done: false };
try {
  const { createRblStage } = await import('/odin-rbl-stage.mjs');
  const V = '/vendor/rbl/';
  const { default: MapRenderer } = await import(V + 'Renderer/MapRenderer.js');
  const { default: EntityManager } = await import(V + 'Renderer/EntityManager.js');
  const scenes = ${JSON.stringify(scenes)};
  const stage = createRblStage({ scope: ${JSON.stringify(scope)}, volume: () => 0, selfLook: () => ({ sex: 1, hair: 1 }) });
  document.getElementById('slot').append(stage.canvas);
  stage.size(320, 240, 1);
  stage.probe(({ balance }) => balance.pin({})); // a slow machine must not lower the picture level: fewer players would be let in
  const feed = stage.open();
  feed.feed(undefined, { k: 'base', map: 'prt_fild08', self: { id: 10, kd: 'pc', cls: 0, x: 170, y: 370, dir: 0, st: 0, spd: 150, opt: 0, lv: 9 } });
  MapRenderer.onLoad(); // the map's own files are not this test's (test-g211-odin-rbl-assets): the units take their place now
  const job = suffix => s => EntityManager.get(s.id + suffix)?.job ?? null;
  Object.assign(out, { entities: [], carts: [], falcons: [], wolves: [], mounted: [], pals: [] });
  for (let at = 0; at < scenes.length; at += ${CROWD.people[0]}) {
    const batch = scenes.slice(at, at + ${CROWD.people[0]});
    for (const s of batch) {
      feed.feed({ e: 'in', at: Date.now(), id: s.id, kd: 'pc', cls: s.cls, x: 172, y: 372, dir: 4, st: 0, spd: 150, opt: s.opt, lv: 9, src: 'sight',
        look: [s.cls, 1, s.weapon ?? 0, s.shield ?? 0, 0, 0, 0, 0, s.pal ?? 0, 0, s.sex, 0] });
      if (s.cart) feed.feed({ e: 'sc', at: Date.now(), id: s.id, type: ${EFST_ON_PUSH_CART}, on: 1, ms: 9999, v1: s.cart });
    }
    out.entities.push(...batch.map(s => [s.id, EntityManager.get(s.id)?.objecttype ?? null]));
    // Every request Legacy makes is answered at once; wait until the route has seen no new name since the stage counted all its misses.
    for (let quiet = 0, last = -1; quiet < 10;) {
      await new Promise(r => setTimeout(r, 100));
      const n = Number(await (await fetch('/__asked')).text()), d = stage.diagnostics().missing, counted = Object.values(d).reduce((a, b) => a + b, 0);
      const misses = Number(await (await fetch('/__misses')).text());
      quiet = n === last && counted === misses ? quiet + 1 : 0; last = n;
    }
    out.carts.push(...batch.filter(s => s.opt & ${OPT.OPTION_CART1}).map(job('_CART')));
    out.falcons.push(...batch.filter(s => s.opt & ${OPT.OPTION_FALCON}).map(job('_FALCON')));
    out.wolves.push(...batch.filter(s => s.opt & ${OPT.OPTION_WUG}).map(job('_WUG')));
    out.mounted.push(...batch.filter(s => s.opt & ${OPT.OPTION_RIDING}).map(s => EntityManager.get(s.id)?.costume ?? null));
    out.pals.push(...batch.filter(s => s.pal).map(s => EntityManager.get(s.id)?.files.body.pal ?? null)); // the palette Legacy dyes the mount with (loaded when drawn)
    for (const s of batch) feed.feed({ e: 'out', at: Date.now(), id: s.id, why: 0 });
  }
  out.missing = stage.diagnostics().missing;
  feed.close();
} catch (error) { out.error = String(error?.stack ?? error); }
out.done = true;
</script>`;

test('browser: every job of either sex, each mount, cart, falcon and wolf, a weapon and a shield: Legacy finds each file in the tree or the record lists it absent; missing.other stays 0', { timeout: 600000 }, async () => {
  const held = new Set(Object.keys(JSON.parse(payloadOf(record).index).files)), maps = [];
  const absent = new Set([...Object.values(record.paperdoll.absent ?? {}).flat().flatMap(stem => [`${stem}.spr`, `${stem}.act`, stem]), ...record.actors.absent]);
  const asked = new Set(), misses = new Set();
  const spr = sampleSprite().spr, act = actBytes({ actions: Array.from({ length: 104 }, () => ({ animations: [[{ x: 0, y: 0, index: 0 }]] })), sounds: 0 });
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE(record.scope)); return; }
    if (url.pathname === '/__asked') { res.end(String(asked.size)); return; }
    if (url.pathname === '/__misses') { res.end(String(misses.size)); return; }
    const key = rblKeyOfPath(url.pathname);
    if (key !== null) {
      asked.add(key);
      // The map's own files are held unanswered (MapRenderer.onLoad stands in for them); a stage whose map fails would leave (odin-rbl-stage).
      if (/^data\/[^/]+\.(rsw|gnd|gat)$/.test(key)) { asked.delete(key); maps.push(res); return; }
      if (!held.has(key)) { misses.add(key); res.writeHead(404); res.end(); return; }
      const ext = extname(key);
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(ext === '.spr' ? spr : ext === '.act' ? act : ext === '.pal' ? Buffer.alloc(1024, 128) : Buffer.alloc(64));
      return;
    }
    const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
    if (!file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
    try { const body = readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true });
  let out;
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    out = await (await page.waitForFunction(() => window.__out?.done && window.__out, null, { timeout: 540000, polling: 200 })).jsonValue();
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    for (const res of maps) res.destroy();
    await new Promise(ok => server.close(ok));
  }
  assert.ok(out.entities.every(([, type]) => type === 0), 'every scene is Legacy\'s PC');
  assert.deepEqual(out.carts, [...Array.from({ length: universe.ride.carts.max }, (_, i) => `CART_${i + 1}`), 'CART_0']);
  assert.ok(out.falcons.length >= 6 && out.falcons.every(job => /_FALCON$/.test(job)), JSON.stringify(out.falcons));
  assert.deepEqual(out.wolves, ['4056_WUG', '4257_WUG']);
  assert.ok(out.mounted.length >= 20 && out.mounted.every(job => job > 0), 'each riding job wears its mount');
  // The closure: the same scenes through universeNames (one sword, one guard, hair 1, no hats or robes, a client that holds every name).
  const small = { ...universe, hair: { ...universe.hair, style: { min: 1, max: 1 }, color: { min: 0, max: 0 }, cloth: { min: 0, max: 1 } },
    weapon: [{ view: 2, items: [1101] }], shield: [{ view: 1, items: [2101] }], head: { top: [], mid: [], low: [] }, robe: [] };
  const closure = new Set(universeNames({ universe: small, manifest: { rows: { has: () => true } } }).found);
  // The tree: what Legacy asked and the tree lacks is what the record says the client lacks, or a weapon glow / trail (_발광 / _검광) Legacy only
  // probes (A1: optional layers, never absent; the client has none for these jobs); nothing of kind 'other' is missing.
  const probe = key => closure.has(key) && /^data\/sprite\/\xc0\xce\xb0\xa3\xc1\xb7\/[^/]+\/[^/]+_(\xb9\xdf\xb1\xa4|\xb0\xcb\xb1\xa4)\.(spr|act)$/.test(key);
  assert.deepEqual([...misses].filter(key => !absent.has(key) && !probe(key)), [], 'every miss is a recorded 原廠無 or an optional glow');
  assert.equal(out.missing.other, undefined, `missing.other ${JSON.stringify(out.missing)}`);
  const shadow = ['data/sprite/shadow.spr', 'data/sprite/shadow.act']; // every entity's shadow (EntityRender), not a look: the base tree's
  const outside = [...asked].filter(key => /\.(spr|act)$/.test(key) && !closure.has(key) && !shadow.includes(key));
  assert.deepEqual(outside.map(key => new TextDecoder('euc-kr').decode(Buffer.from(key, 'latin1'))), [], 'the closure names every body, mount, cart, falcon, wolf, weapon and shield sprite Legacy asked');
  const palettes = out.pals.map(path => (path ? rblKey(path) : 'none'));
  assert.deepEqual([palettes.length >= 20, palettes.filter(key => !closure.has(key) || !(held.has(key) || absent.has(key)))], [true, []],
    `the mounts' own body palettes (${palettes.length}): in the closure, and in the tree or recorded 原廠無 (Peco dragon / Mado ones)`);
  // A mount carries no shield (DBManager.js:2429 isMounted): riding adds no shield sprite.
  const shields = keys => keys.filter(key => key.startsWith('data/sprite/\xb9\xe6\xc6\xd0/'));
  const riding = { ...small, jobs: [{ id: 4332, sexes: ['male'] }] }, walking = { ...riding, ride: { ...riding.ride, option: [] } };
  assert.deepEqual(shields(universeNames({ universe: riding, manifest: { rows: { has: () => true } } }).found),
    shields(universeNames({ universe: walking, manifest: { rows: { has: () => true } } }).found));
});

test('each look-scope guard, changed in memory, turns this file red', { skip: Boolean(mutant), timeout: 7200000 }, () => {
  const file = fileURLToPath(import.meta.url), survived = [], env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  for (const [name] of MUTANTS) {
    const child = spawnSync(process.execPath, ['--test', '--test-reporter=dot', file], { env: { ...env, G211_LOOK_MUTANT: name }, encoding: 'utf8', timeout: 900000 });
    if (child.status === 0) survived.push(name);
    else if (/MUTANT ANCHOR/.test(child.stderr ?? '')) survived.push(`${name} (anchor)`);
  }
  assert.deepEqual(survived, [], 'every mutant is caught');
});
