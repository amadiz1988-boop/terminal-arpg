// G8L-211 A4 hatfx-in-rbl: the hat effects (特效時裝) Native can send are drawn by Legacy's own screen, their files in the rbl tree (PLAN D15).
// Rule: (1) the record accounts for every hat effect of the look universe (148): drawn with its files in the tree, or absent with the reason the
// client cannot draw it; (2) the rows Legacy's HatEffectInfo would hold travel in scope.json tables.hatEffects and the stage answers
// DB.getHatResource from them; (3) Legacy's own onHatEffects (Entity.js:2907, packet 0x0A3B) then puts the STR on the entity as an attachment
// (EffectManager.spamHatEffect :1575) with the offsets and the texture folder the client's row says, and takes it away again.
// CI has no client: (1) reads the committed record, (2)+(3) run Legacy in Chromium with original sample rows. Each assertion has a mutant that must turn it red.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { RECORD_PATH, payloadOf, verifyRecord } from './lib/odin-rbl-assets.mjs';
import { legacyRow } from './lib/odin-rbl-hatfx.mjs';

const repo = join(import.meta.dirname, '..');
const DASH = join(repo, 'ops/ro-stack/dashboard');
const readJson = path => JSON.parse(readFileSync(join(repo, path), 'utf8'));

function checkRecord(record, universe) {
  assert.deepEqual(verifyRecord(record), []);
  const hat = record.hatEffects, keys = new Set(record.files.map(file => file.key));
  assert.equal(hat.status.length, universe.hatfx.length, 'one row per hat effect Native can send');
  assert.deepEqual(hat.status.map(row => row.id), universe.hatfx.map(row => row.id).sort((a, b) => a - b));
  const drawn = hat.status.filter(row => row.state === 'drawn'), absent = hat.status.filter(row => row.state === 'absent');
  assert.equal(drawn.length + absent.length, 148);
  assert.equal(hat.drawn, drawn.length);
  for (const row of drawn) {
    assert.ok(row.files.length > 0 && row.files.every(key => keys.has(key)), `${row.const}: every file is in the tree`);
    assert.equal(row.origin, 'tw', `${row.const}: Legacy loads the Taiwan table`);
    assert.ok(Object.hasOwn(hat.rows, row.id), `${row.const}: its HatEffectInfo row travels`);
  }
  for (const row of absent) {
    assert.ok(row.reason && row.files.length === 0, `${row.const}: says why`);
    assert.ok(!Object.hasOwn(hat.rows, row.id), `${row.const}: no row for an id nothing draws`);
  }
  assert.deepEqual(Object.keys(hat.rows).map(Number).sort((a, b) => a - b), drawn.map(row => row.id));
  // A STR row names its file under data/texture/effect/ (spamHatEffect :1631), which the tree holds with every texture of the STR's folder.
  for (const row of drawn.filter(r => r.kind === 'str')) {
    const name = hat.rows[row.id].resourceFileName;
    assert.ok(/\.str$/i.test(name) && row.files[0] === `data/texture/effect/${name}`.replaceAll('\\', '/').toLowerCase(), `${row.const}: STR path`);
  }
  // Every hat effect item of the universe is covered: the ids come from the universe, never a hand list.
  assert.deepEqual(hat.status.map(row => row.const), universe.hatfx.sort((a, b) => a.id - b.id).map(row => row.const));
}

void test('the record accounts for every hat effect of the look universe: drawn with its files, or absent with the reason', () => {
  checkRecord(readJson(RECORD_PATH), readJson('scripts/data/look-universe.json'));
});

void test('mutants: a record that loses a file, a row, a reason or an id turns the accounting red', () => {
  const clone = () => structuredClone(readJson(RECORD_PATH));
  const universe = readJson('scripts/data/look-universe.json');
  const drawn = record => record.hatEffects.status.find(row => row.state === 'drawn' && row.kind === 'str');
  const MUTANTS = {
    'a drawn STR is not in the tree': r => { const key = drawn(r).files[0]; r.files = r.files.filter(f => f.key !== key); },
    'a drawn id loses its row': r => { delete r.hatEffects.rows[drawn(r).id]; },
    'a drawn id has no files': r => { drawn(r).files = []; },
    'an absent id loses its reason': r => { r.hatEffects.status.find(row => row.state === 'absent').reason = null; },
    'an id of the universe is missing': r => { r.hatEffects.status.pop(); },
    'a drawn id comes from the Korean table': r => { drawn(r).origin = 'kr'; },
    'the drawn count is stale': r => { r.hatEffects.drawn += 1; },
    'an absent id keeps a row': r => { const row = r.hatEffects.status.find(x => x.state === 'absent'); r.hatEffects.rows[row.id] = {}; },
    'a STR row names another file': r => { r.hatEffects.rows[drawn(r).id].resourceFileName = 'other\y.str'; },
  };
  for (const [name, mutate] of Object.entries(MUTANTS)) {
    const record = clone();
    mutate(record);
    assert.throws(() => checkRecord(record, universe), name);
  }
});

void test('scope.json carries the drawn rows as Legacy HatEffectInfo rows, nothing else of the hat effects', () => {
  const record = readJson(RECORD_PATH);
  const scope = JSON.parse(payloadOf(record).scope);
  assert.deepEqual(scope.tables.hatEffects, record.hatEffects.rows);
  assert.deepEqual(Object.keys(scope.tables.hatEffects[Object.keys(scope.tables.hatEffects)[0]]).sort(),
    ['footprint', 'hatEffectID', 'hatEffectPos', 'hatEffectPosX', 'isAdjustPositionWhenShrinkState', 'isAdjustSizeWhenShrinkState', 'isAttachedHead', 'isIgnoreRiding', 'isRenderBeforeCharacter', 'resourceFileName']);
});

void test('legacyRow is DBManager.js:6802-6819 loadHatEffectInfo on a client row', () => {
  assert.deepEqual(legacyRow({ resourceFileName: 'efst_a\\b.str', hatEffectPos: 4, hatEffectPosX: -2, isAttachedHead: true, isRenderBeforeCharacter: true }),
    { resourceFileName: 'efst_a\\b.str', hatEffectID: 0, hatEffectPos: 4, hatEffectPosX: -2, isAttachedHead: true, isIgnoreRiding: false, isRenderBeforeCharacter: true,
      isAdjustPositionWhenShrinkState: false, isAdjustSizeWhenShrinkState: false, footprint: false });
  assert.deepEqual(legacyRow({ hatEffectID: 254 }), { resourceFileName: null, hatEffectID: 254, hatEffectPos: 0, hatEffectPosX: 0, isAttachedHead: false, isIgnoreRiding: false,
    isRenderBeforeCharacter: false, isAdjustPositionWhenShrinkState: false, isAdjustSizeWhenShrinkState: false, footprint: false });
});

// Original sample rows: a STR in a folder (the folder is the texture folder), one without a folder, a numeric effect of Legacy's EffectTable.
const ROWS = {
  7: { resourceFileName: 'efst_sample\\one.str', hatEffectID: 0, hatEffectPos: 3, hatEffectPosX: 2, isAttachedHead: true, isIgnoreRiding: false, isRenderBeforeCharacter: true,
    isAdjustPositionWhenShrinkState: false, isAdjustSizeWhenShrinkState: false, footprint: false },
  8: { resourceFileName: 'flat.str', hatEffectID: 0, hatEffectPos: 0, hatEffectPosX: 0, isAttachedHead: false, isIgnoreRiding: false, isRenderBeforeCharacter: false,
    isAdjustPositionWhenShrinkState: false, isAdjustSizeWhenShrinkState: false, footprint: false },
  9: { resourceFileName: null, hatEffectID: 254, hatEffectPos: 0, hatEffectPosX: 0, isAttachedHead: false, isIgnoreRiding: false, isRenderBeforeCharacter: false,
    isAdjustPositionWhenShrinkState: false, isAdjustSizeWhenShrinkState: false, footprint: false },
};
const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
try {
  const V = '/vendor/rbl/';
  const load = async urls => { const out = []; for (const url of urls) out.push(await import(url)); return out; };
  const [{ default: EntityEngine }, { hooks }, { default: PACKET }, { default: EntityManager }, { default: EffectManager }, { default: Session }, { default: Entity },
    { default: Thread }, { default: DB }, { installLookTables }] = await load([V + 'Engine/MapEngine/Entity.js', V + '__stubs__/Network/NetworkManager.js',
    V + '__stubs__/Network/PacketStructure.js', V + 'Renderer/EntityManager.js', V + 'Renderer/EffectManager.js', V + 'Engine/SessionStorage.js', V + 'Renderer/Entity/Entity.js',
    V + 'Core/Thread.js', V + 'DB/DBManager.js', '/odin-rbl-stage.mjs']);
  (await import('/odin-rbl-sound-guard.mjs')).installSoundGuard({ prefix: '/nowhere/' });
  Thread.init();
  const effects = [];
  const spamEffect = EffectManager.spamEffect;
  EffectManager.spamEffect = function (params) { effects.push({ owner: params.Init?.ownerEntity?.GID, id: params.Init?.effectId }); return spamEffect.call(this, params); };
  EntityEngine();
  Session.AID = Session.GID = 10;
  Session.Entity = new Entity();
  Session.Entity.set({ objecttype: Entity.TYPE_PC, GID: 10, job: 0, sex: 1, PosDir: [100, 100, 2], speed: 150, clevel: 7 });
  EntityManager.add(Session.Entity);
  const hero = Session.Entity;
  const before = { resource: DB.getHatResource(7) };
  installLookTables({ hatEffects: ${JSON.stringify(ROWS)} });
  const send = pkt => hooks.get(PACKET.ZC.HAT_EFFECT)(pkt);
  const list = () => hero.attachments.list.map(a => ({ uid: a.uid, isStr: !!a.isStr, strFile: a.strFile, renderBefore: a.renderBefore, head: a.head, xOffset: a.xOffset, yOffset: a.yOffset,
    repeat: a.repeat, texturePath: a.strEffect?.texturePath, filename: a.strEffect?.filename, persistent: a.strEffect?.persistent }));
  const after = { rows: [7, 8, 9, 999].map(id => DB.getHatResource(id)?.hatEffectID ?? DB.getHatResource(id)) };
  send({ GID: 10, enabled: 1, hatEffectIDs: [7, 8, 999] });
  const added = list();
  send({ GID: 10, enabled: 1, hatEffectIDs: [7] }); // already on: not added twice (Entity.js:2939)
  const again = list().length;
  send({ GID: 10, enabled: 1, hatEffectIDs: [9] });
  const numeric = { effects: effects.slice(), tracked: Object.keys(hero._hatEffects).map(Number).sort((a, b) => a - b) };
  send({ GID: 10, enabled: 0, hatEffectIDs: [7] });
  const removed = list().map(a => a.uid);
  send({ GID: 77, enabled: 1, hatEffectIDs: [7] }); // an entity Legacy does not have: nothing
  window.__out = { before, after, added, again, numeric, removed };
} catch (error) { window.__out = { error: String(error?.stack ?? error) }; }
</script>`;

// [name, anchor in odin-rbl-stage.mjs, replacement]
const MUTANTS = [
  ['rows never installed', 'DB.getHatResource = id => Object.hasOwn(hatEffects, id) ? hatEffects[id] : null;', 'DB.getHatResource = id => null;'],
  ['rows installed by position, not id', 'Object.hasOwn(hatEffects, id) ? hatEffects[id] : null', 'Object.values(hatEffects)[0] ?? null'],
  ['an unknown id gets a row', 'Object.hasOwn(hatEffects, id) ? hatEffects[id] : null', 'hatEffects[id] ?? hatEffects[7]'],
  ['the table is not taken from the page', 'hatEffects = {} } = {}) {\n  if (tablesSet) return;', 'hatEffects = {} } = {}) {\n  hatEffects = {};\n  if (tablesSet) return;'],
];

let server, browser;
before(async () => {
  server = createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const file = join(DASH, url);
    if (!/\.m?js$/.test(file) || !file.startsWith(DASH) || !(/^\/odin-rbl-[\w-]+\.mjs$/.test(url) || url.startsWith('/vendor/rbl/'))) { res.writeHead(404); res.end(); return; }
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
      const source = readFileSync(join(DASH, 'odin-rbl-stage.mjs'), 'utf8');
      assert.equal(source.split(mutant[1]).length, 2, `${mutant[0]}: anchor appears once`);
      await page.route('**/odin-rbl-stage.mjs', route => route.fulfill({ contentType: 'text/javascript', body: source.replace(mutant[1], mutant[2]) }));
    }
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const out = await (await page.waitForFunction(() => window.__out, null, { timeout: 60000 })).jsonValue();
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(errors, [], 'no page error');
    return out;
  } finally { await page.close(); }
}

function check(out) {
  assert.equal(out.before.resource, null, 'before the tables are installed Legacy has no row (the stage runs no DB.init)');
  assert.deepEqual(out.after.rows, [0, 0, 254, null], 'getHatResource answers the installed rows by id, null for an unknown id');
  // Legacy's own onHatEffects: STR rows become attachments (EffectManager.js:1630-1640), the unknown id and the already-present id add nothing.
  assert.deepEqual(out.added, [
    { uid: 'hat-str-10-7', isStr: true, strFile: 'data/texture/effect/efst_sample/one.str', renderBefore: true, head: true, xOffset: 2, yOffset: 3, repeat: true,
      texturePath: 'efst_sample/', filename: 'data/texture/effect/efst_sample/one.str', persistent: true },
    { uid: 'hat-str-10-8', isStr: true, strFile: 'data/texture/effect/flat.str', renderBefore: false, head: false, xOffset: 0, yOffset: 0, repeat: true,
      texturePath: '', filename: 'data/texture/effect/flat.str', persistent: true },
  ]);
  assert.equal(out.again, 2, 'an effect already on the entity is not added twice');
  // A numeric row plays the EffectTable's effect on the entity (spamHatEffect :1585-1620) and is tracked for its removal.
  assert.deepEqual(out.numeric.effects.map(e => [e.owner, e.id]).filter(e => e[1] === 254).slice(0, 1), [[10, 254]], 'EffectTable row 254 plays on the hero');
  assert.deepEqual(out.numeric.tracked, [7, 8, 9]);
  assert.deepEqual(out.removed, ['hat-str-10-8'], 'enabled 0 takes that effect away and only that one');
}

test('browser: Legacy onHatEffects draws the rows the stage installs, and takes them away', { timeout: 180000 }, async () => {
  check(await run());
});

test('mutants: a stage that loses, mixes or ignores the rows turns the assertions red', { timeout: 600000 }, async () => {
  for (const mutant of MUTANTS) {
    const out = await run(mutant);
    assert.throws(() => check(out), error => error instanceof assert.AssertionError, `${mutant[0]} must be caught`);
  }
});
