// G8L-211 hat-sight: Native's sight event `hat {id,on,ids[]}` (clif_sight.inc, ZC_HAT_EFFECT 0x0A3B) reaches Legacy's own onHatEffects.
// Rule: one hat event is one HAT_EFFECT packet with Legacy's field names (PacketStructure.js:14007-14020 GID, enabled, hatEffectIDs); the store accepts
// a well-formed event and rejects a malformed one without touching the scene; Legacy (Chromium, original sample rows through the stage's own
// installLookTables) then adds the effects on the entity, skips the ones already on, and removes the ones a disabled packet names.
// Each assertion has a mutant that must turn it red: store mutants run this file's `store:` tests in a child with the source changed in memory
// (module.registerHooks, nothing written), feed mutants swap odin-rbl-feed.mjs in the page.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { freemem } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createEntityStore } from '../ops/ro-stack/dashboard/odin-entities.js';
import { ROUTES } from '../ops/ro-stack/dashboard/odin-rbl-feed.mjs';

const CHILD = process.env.HAT_SIGHT_STORE_CHILD === '1';
const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard');

// ---- store: the sight event is validated, and an unseen entity is not an error --------------------------------------------------------------
const unit = (id, kd = 'mob') => ({ e: 'in', at: 1000, id, kd, cls: kd === 'mob' ? 1002 : 0, x: 0, y: 0, dir: 0, st: 0, spd: 100, opt: 0, lv: 7, src: 'sight' });
const hat = (extra = {}) => ({ e: 'hat', at: 1000, id: 2, on: 1, ids: [14, 81], ...extra });
function stored() {
  const store = createEntityStore();
  store.base({ v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a', k: 'base', ss: 0, ts: 1000, map: 'prontera', self: unit(1, 'pc'), why: 'OPEN' });
  store.apply(unit(2));
  return store;
}
test('store: a well-formed hat event is accepted (on 1 and 0, 1 and 128 ids), for a seen and an unseen entity', () => {
  const store = stored();
  for (const event of [hat(), hat({ on: 0 }), hat({ ids: [65535] }), hat({ ids: Array.from({ length: 128 }, (_, i) => i + 1) }), hat({ id: 77 })]) {
    assert.deepEqual(store.apply(event), []);
  }
  assert.deepEqual(store.diagnostics, { rejected: 0, lastReason: null });
});
test('store: a malformed hat event is rejected whole, for every field', () => {
  const bad = [
    ['on 2', hat({ on: 2 })], ['on true', hat({ on: true })], ['on missing', hat({ on: undefined })], ['on string', hat({ on: '1' })],
    ['ids missing', hat({ ids: undefined })], ['ids not array', hat({ ids: '14' })], ['ids object', hat({ ids: { length: 1, 0: 14 } })], ['ids empty', hat({ ids: [] })],
    ['129 ids', hat({ ids: Array.from({ length: 129 }, (_, i) => i + 1) })], ['id 0', hat({ ids: [0] })], ['id negative', hat({ ids: [-1] })],
    ['id 65536', hat({ ids: [65536] })], ['id fraction', hat({ ids: [1.5] })], ['id string', hat({ ids: ['14'] })], ['id null', hat({ ids: [null] })],
    ['one bad of two', hat({ ids: [14, 0] })], ['entity id missing', hat({ id: undefined })], ['entity id 0', hat({ id: 0 })],
  ];
  for (const [name, event] of bad) {
    const store = stored();
    assert.deepEqual(store.apply(event), [], name);
    assert.equal(store.diagnostics.rejected, 1, `${name}: rejected`);
  }
  const store = stored();
  store.apply(hat({ ids: [] }));
  assert.equal(store.diagnostics.lastReason, 'invalid_hat');
});

// ---- feed row: Legacy's parsed field names -----------------------------------------------------------------------------------------------
test('feed row: hat is Legacy ZC.HAT_EFFECT GID / enabled / hatEffectIDs', () => {
  assert.deepEqual(ROUTES.hat(hat({ id: 10, on: 1, ids: [14, 81] })), ['HAT_EFFECT', { GID: 10, enabled: 1, hatEffectIDs: [14, 81] }]);
  assert.deepEqual(ROUTES.hat(hat({ id: 10, on: 0, ids: [14] })), ['HAT_EFFECT', { GID: 10, enabled: 0, hatEffectIDs: [14] }]);
});

// ---- browser: Legacy's own handler ---------------------------------------------------------------------------------------------------------
const row = (resourceFileName, extra = {}) => ({ resourceFileName, hatEffectID: 0, hatEffectPos: 0, hatEffectPosX: 0, isAttachedHead: false, isIgnoreRiding: false,
  isRenderBeforeCharacter: false, isAdjustPositionWhenShrinkState: false, isAdjustSizeWhenShrinkState: false, footprint: false, ...extra });
const ROWS = { 7: row('efst_sample\\one.str', { hatEffectPos: 3, hatEffectPosX: 2, isAttachedHead: true, isRenderBeforeCharacter: true }), 8: row('flat.str') };
const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
try {
  const V = '/vendor/rbl/';
  const load = async urls => { const out = []; for (const url of urls) out.push(await import(url)); return out; };
  const [{ default: EntityEngine }, { hooks }, { default: PACKET }, { default: EntityManager }, { default: Session }, { default: Entity }, { default: Thread },
    { installLookTables }, { createRblFeed }] = await load([V + 'Engine/MapEngine/Entity.js', V + '__stubs__/Network/NetworkManager.js',
    V + '__stubs__/Network/PacketStructure.js', V + 'Renderer/EntityManager.js', V + 'Engine/SessionStorage.js', V + 'Renderer/Entity/Entity.js', V + 'Core/Thread.js',
    '/odin-rbl-stage.mjs', '/odin-rbl-feed.mjs']);
  (await import('/odin-rbl-sound-guard.mjs')).installSoundGuard({ prefix: '/nowhere/' });
  Thread.init();
  EntityEngine();
  Session.AID = Session.GID = 10;
  Session.Entity = new Entity();
  Session.Entity.set({ objecttype: Entity.TYPE_PC, GID: 10, job: 0, sex: 1, PosDir: [100, 100, 2], speed: 150, clevel: 7 });
  EntityManager.add(Session.Entity);
  const hero = Session.Entity;
  installLookTables({ hatEffects: ${JSON.stringify(ROWS)} });
  const feed = createRblFeed({ hooks, PACKET, hasEntity: id => Boolean(EntityManager.get(id)) });
  const ev = rest => feed.feed({ e: 'hat', at: 1, ...rest });
  const list = () => hero.attachments.list.map(a => a.uid);
  const steps = {};
  steps.start = list();
  steps.on = { fed: ev({ id: 10, on: 1, ids: [7, 8, 999] }), list: list() };
  steps.again = { fed: ev({ id: 10, on: 1, ids: [7] }), list: list() };
  steps.off = { fed: ev({ id: 10, on: 0, ids: [7] }), list: list() };
  steps.unseen = { fed: ev({ id: 77, on: 1, ids: [7] }), list: list() };
  steps.diagnostics = feed.diagnostics();
  window.__out = steps;
} catch (error) { window.__out = { error: String(error?.stack ?? error) }; }
</script>`;

// [name, anchor in odin-rbl-feed.mjs, replacement]
const FEED_MUTANTS = [
  ['hat route dropped', 'hat: event => [', 'hat: event => null && ['],
  ['enabled always 1', 'enabled: event.on ? 1 : 0', 'enabled: 1'],
  ['enabled always 0', 'enabled: event.on ? 1 : 0', 'enabled: 0'],
  ['ids lost', 'hatEffectIDs: event.ids', 'hatEffectIDs: []'],
  ['only the first id', 'hatEffectIDs: event.ids', 'hatEffectIDs: event.ids.slice(0, 1)'],
  ['wrong entity', "{ GID: event.id, enabled", '{ GID: 0, enabled'],
];

let server, browser;
before(async () => {
  if (CHILD) return;
  server = createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const file = join(DASH, url);
    if (!/\.m?js$/.test(file) || !file.startsWith(DASH)) { res.writeHead(404); res.end(); return; } // the stage imports other dashboard modules (odin-gfx-stage, odin-hub-npcs...)
    try { const body = readFileSync(file); res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  browser = await chromium.launch({ headless: true });
}, { timeout: 120000 });
after(async () => { await browser?.close(); await new Promise(resolve => server?.close(resolve)); });

async function run(mutant = null) {
  const page = await browser.newPage();
  try {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    if (mutant) {
      const source = readFileSync(join(DASH, 'odin-rbl-feed.mjs'), 'utf8').replaceAll('\r\n', '\n');
      assert.equal(source.split(mutant[1]).length, 2, `${mutant[0]}: anchor appears once`);
      await page.route('**/odin-rbl-feed.mjs', route => route.fulfill({ contentType: 'text/javascript', body: source.replace(mutant[1], () => mutant[2]) }));
    }
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const out = await (await page.waitForFunction(() => window.__out, null, { timeout: 60000 })).jsonValue();
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(errors, [], 'no page error');
    return out;
  } finally { await page.close(); }
}

function check(out) {
  assert.deepEqual(out.start, [], 'the hero starts without hat effects');
  // Legacy's onHatEffects adds a STR attachment per known id (EffectManager.js:1630-1640); 999 has no row and adds nothing.
  assert.deepEqual(out.on, { fed: true, list: ['hat-str-10-7', 'hat-str-10-8'] });
  assert.deepEqual(out.again.list, ['hat-str-10-7', 'hat-str-10-8'], 'an effect already on is not added twice (Entity.js:2939)');
  assert.deepEqual(out.off, { fed: true, list: ['hat-str-10-8'] }, 'on 0 takes that effect away and only that one');
  assert.deepEqual(out.unseen.list, ['hat-str-10-8'], 'an entity Legacy does not have: nothing changes');
  assert.equal(out.diagnostics.fed, 4);
  assert.equal(out.diagnostics.unhooked, 0);
  assert.equal(out.diagnostics.unrouted, 0);
}

test('browser: a hat event puts Legacy\'s hat effect on the entity, once, and takes it away', { skip: CHILD, timeout: 180000 }, async () => {
  check(await run());
});

test('mutants: a feed that drops, flips or truncates the hat packet turns the browser assertions red', { skip: CHILD, timeout: 600000 }, async () => {
  for (const mutant of FEED_MUTANTS) {
    const out = await run(mutant);
    assert.throws(() => check(out), error => error instanceof assert.AssertionError, `${mutant[0]} must be caught`);
  }
});

// ---- store mutants: this file's `store:` tests in a child, odin-entities.js changed in memory -----------------------------------------------
// [name, anchor in odin-entities.js, replacement]
const STORE_MUTANTS = [
  ['hat is not a known event', "mvp: ['id'], hat: ['id', 'on'],", "mvp: ['id'],"],
  ['on is not checked', "![0, 1].includes(event.on) || !Array.isArray(event.ids)", '!Array.isArray(event.ids)'],
  ['empty ids pass', 'event.ids.length < 1 || event.ids.length > 128', 'event.ids.length > 128'],
  ['129 ids pass', 'event.ids.length < 1 || event.ids.length > 128', 'event.ids.length < 1'],
  ['id 0 passes', 'Number.isSafeInteger(id) && id > 0 && id < 65536', 'Number.isSafeInteger(id) && id < 65536'],
  ['id 65536 passes', 'Number.isSafeInteger(id) && id > 0 && id < 65536', 'Number.isSafeInteger(id) && id > 0'],
  ['ids are not integers', 'Number.isSafeInteger(id) && id > 0 && id < 65536', 'id > 0 && id < 65536'],
  ['ids are not all checked', 'event.ids.every(id =>', 'event.ids.some(id =>'],
];
function storeChild(mutation) {
  assert.ok(freemem() >= 4 * 2 ** 30, 'at least 4 GiB free before child');
  const env = { ...process.env, HAT_SIGHT_STORE_CHILD: '1' };
  delete env.NODE_TEST_CONTEXT;
  const preload = mutation ? `import {registerHooks} from 'node:module';
    registerHooks({load(url, context, next) {
      const result = next(url, context);
      if (!url.endsWith('/odin-entities.js')) return result;
      let source = String(result.source).replaceAll('\\r\\n', '\\n');
      const [from, to] = ${JSON.stringify([mutation[1], mutation[2]])};
      if (source.split(from).length !== 2) throw Error('mutation anchor drift');
      return {...result, source: source.replace(from, () => to)};
    }});` : '';
  return spawnSync(process.execPath, ['--max-old-space-size=1024',
    ...(preload ? ['--import', 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64')] : []),
    '--test', '--test-timeout=30000', '--test-name-pattern=^store:', fileURLToPath(import.meta.url)],
  { cwd: join(import.meta.dirname, '..'), env, windowsHide: true, encoding: 'utf8', timeout: 60000, maxBuffer: 2 ** 21 });
}
test('store mutants: baseline is green', { skip: CHILD, timeout: 60000 }, () => {
  const r = storeChild(null);
  assert.ifError(r.error);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
for (const mutation of STORE_MUTANTS) {
  test(`store mutant killed: ${mutation[0]}`, { skip: CHILD, timeout: 60000 }, () => {
    const r = storeChild(mutation), output = r.stdout + r.stderr;
    assert.ifError(r.error);
    assert.equal(r.signal, null);
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|TypeError|RangeError|mutation anchor|timed out|out of memory/);
    assert.notEqual(r.status, 0, `survived: ${mutation[0]}`);
    assert.match(output, /ERR_ASSERTION/);
  });
}
