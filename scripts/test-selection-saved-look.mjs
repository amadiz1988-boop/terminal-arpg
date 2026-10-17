// G8L-211 W-LOOK (DESIGN g211-costume-paperdoll v5 §3.2.5; the character select part of W5): character select has no push
// model, so it draws the saved look read once at login (queryCharacter -> entry character.savedLook) from its own input
// object selectionShowcase = {generation, charId, character, equipment}; hydrate only fills equipment, a late answer of
// an older generation is dropped, and only a successful game entry clears it. savedLook never reaches the bootstrap.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { costumeRoutes, plain, read, settle, showcaseManifest, worn } from './lib/look-fixtures.mjs';
import { createPaperdollApp } from './lib/paperdoll-app-rig.mjs';

const CATALOG = { 2234: 17, 5001: 30, 20516: 900 };
const MANIFEST = showcaseManifest({ headTop: { 2234: true }, headMid: { 5001: true } });
const SESSION = {
  account: { characterId: 7, characterName: 'T', username: 'u', classId: 0, sex: 'M', hair: 1, hairColor: 0 },
  character: { charId: 7, name: 'T', classId: 0, sex: 'M', hair: 1, hairColor: 0, baseLevel: 1, jobLevel: 1, baseExp: 0, jobExp: 0,
    zeny: 0, str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, hp: 10, maxHp: 10, sp: 5, maxSp: 5, map: 'prontera', x: 1, y: 2,
    savedLook: [900, 30, 0, 0] },
  equipment: [],
};
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

async function rig() {
  const assets = deferred(), hydrate = deferred();
  const r = createPaperdollApp({ routes: costumeRoutes({ head: { 900: null } }), manifest: MANIFEST, catalog: CATALOG });
  await r.ready();
  r.c.loadCharacterSelectionAssets = () => assets.promise;
  r.c.__api = (path) => (String(path).includes('view=equipment') ? hydrate.promise : Promise.resolve({}));
  return { r, assets, hydrate };
}
// The entry the real enter() builds (buildCharacterEntry), then the two selection paths it starts.
function begin(r, session = SESSION) {
  const entry = r.c.buildCharacterEntry(structuredClone(session));
  r.c.selectionShowcase = entry.showcase;
  r.c.gameEntryBootstrap = entry.bootstrap;
  const core = r.c.prepareCharacterSelectionCore(entry.character).catch(() => false);
  const hydrating = r.c.hydrateCharacterSelectionEquipment(entry.character.charId, entry.showcase.generation);
  return { entry, core, hydrating };
}
const card = (r, layer) => r.dom.$('#selectPaperdoll').querySelector(`.ranking-${layer}-layer`).style.backgroundImage;
const hydrateAnswer = { account: { characterId: 7, classId: 0, sex: 'M', hair: 2, hairColor: 4 }, equipment: [worn(5001, 512)] };

test('selection input: savedLook -> selectionShowcase.character.look; savedLook is out of character, bootstrap and derived', async () => {
  const { r } = await rig();
  assert.equal(typeof r.c.buildCharacterEntry, 'function', 'ANCHOR:buildCharacterEntry');
  const entry = r.c.buildCharacterEntry(structuredClone(SESSION));
  assert.deepEqual(plain(entry.showcase.character), { classId: 0, sex: 'M', hair: 1, hairColor: 0, look: { top: 900, mid: 30, low: 0, robe: 0 } });
  assert.deepEqual(plain(entry.showcase.equipment), []);
  assert.equal(entry.showcase.charId, 7);
  for (const [name, value] of [['character', entry.character], ['bootstrap.character', entry.bootstrap.character], ['bootstrap.derived', entry.bootstrap.derived]])
    assert.ok(!Object.hasOwn(value, 'savedLook'), `${name}.savedLook`);
  const second = r.c.buildCharacterEntry(structuredClone(SESSION));
  assert.equal(second.showcase.generation, entry.showcase.generation + 1, 'every enter() is a new generation');
  const noLook = r.c.buildCharacterEntry({ ...structuredClone(SESSION), character: { ...SESSION.character, savedLook: undefined } });
  assert.equal(noLook.showcase.character.look, null, 'no saved look: state A');
});

for (const [order, steps] of [['(i) prepare first, hydrate second', ['assets', 'hydrate']], ['(ii) hydrate first, prepare second', ['hydrate', 'assets']]])
  test(`selection ${order}: the last paint has the saved costume View and the hydrated equipment`, async () => {
    const { r, assets, hydrate } = await rig();
    const { core, hydrating } = begin(r);
    for (const step of steps) {
      if (step === 'assets') { assets.resolve(); await core; } else { hydrate.resolve(structuredClone(hydrateAnswer)); await hydrating; }
      await settle(10);
    }
    await settle(16);
    assert.match(card(r, 'head-front'), /head-900-male-stand/, 'saved costume View');
    assert.match(card(r, 'head-mid-front'), /mid-5001-male-stand/, 'hydrated head mid (same View as the saved look)');
    assert.match(card(r, 'hair-front'), /hair-male-1-stand/, 'the hydrate answer\'s account (hair 2) is not adopted');
    assert.deepEqual(plain(r.c.selectionShowcase.equipment.map((item) => item.itemId)), [5001]);
  });

test('selection (iii) a hydrate answer after a new enter() is dropped: 0 paints, selectionShowcase unchanged', async () => {
  const { r, assets, hydrate } = await rig();
  const first = begin(r);
  assets.resolve();
  await first.core;
  await settle(16);
  r.c.selectionShowcase = r.c.buildCharacterEntry(structuredClone(SESSION)).showcase; // enter() again (new generation)
  const kept = JSON.stringify(plain(r.c.selectionShowcase));
  const writes = r.dom.writes.background;
  hydrate.resolve(structuredClone(hydrateAnswer));
  await first.hydrating;
  await settle(4);
  assert.equal(JSON.stringify(plain(r.c.selectionShowcase)), kept);
  assert.equal(r.dom.writes.background, writes, 'no paint from the stale answer');
});

test('selection (iv) enterGame fails: selectionShowcase, generation and pin stay; later hydrate/load repaint; success clears', async () => {
  const { r, assets, hydrate } = await rig();
  const { entry, core, hydrating } = begin(r);
  assets.resolve();
  await core;
  const releases = [];
  const sprites = r.c.CostumeSprites;
  r.c.CostumeSprites = { ...sprites, release: (consumer) => { releases.push(consumer); return sprites.release(consumer); } };
  r.c.enterGameUnguarded = async () => { throw Object.assign(new Error('timeout'), { name: 'AbortError' }); };
  await assert.rejects(r.c.enterGame());
  assert.equal(r.c.selectionShowcase?.generation, entry.showcase.generation, 'kept after a failed entry');
  assert.deepEqual(releases, [], 'pin kept');
  hydrate.resolve(structuredClone(hydrateAnswer));
  await hydrating;
  await settle(16);
  assert.match(card(r, 'head-mid-front'), /mid-5001-male-stand/, 'hydrate after the failure still paints');
  assert.match(card(r, 'head-front'), /head-900-male-stand/, 'the costume load notification still paints');
  r.c.enterGameUnguarded = async () => {};
  await r.c.enterGame();
  assert.equal(r.c.selectionShowcase, null, 'cleared after a successful entry');
  assert.deepEqual(releases, ['selection']);
});

test('selection static: paintSelectionPaperdoll reads selectionShowcase only; enter() builds the entry before the bootstrap', () => {
  const app = read('ops/ro-stack/dashboard/app.js');
  const body = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))?.[0] ?? assert.fail(`ANCHOR:${name}`);
  for (const word of ['lastState', 'session.account', 'characterShowcase.equipment']) assert.ok(!body('paintSelectionPaperdoll').includes(word), word);
  assert.ok(!body('hydrateCharacterSelectionEquipment').includes('appearance: session.account'), 'hydrate does not paint the account');
  const enter = body('enter');
  assert.ok(enter.includes('buildCharacterEntry(session)'), 'enter() uses buildCharacterEntry');
  assert.ok(!/savedLook/.test(enter), 'enter() never touches savedLook itself');
  const build = body('buildCharacterEntry');
  assert.ok(build.indexOf('savedLook') < build.indexOf('bootstrap'), 'savedLook is taken out before the bootstrap is built');
});

test('queryCharacter reads the 4 saved look columns in the same single statement -> savedLook', async () => {
  const source = read('ops/ro-stack/dashboard.mjs');
  const query = source.match(/^async function queryCharacter\([^]*?^}/m)?.[0] ?? assert.fail('ANCHOR:queryCharacter');
  const statements = [];
  const c = vm.createContext({
    sql: async (statement) => { statements.push(statement); return '7\tT\t0\tM\t1\t0\t1\t1\t0\t0\t0\t1\t1\t1\t1\t1\t1\t10\t10\t5\t5\t0\t0\tprontera\t1\t2\t1\tNULL\t20516\t0\t5\t23'; },
    readCharacterMeta: async () => ({ characterOrigin: 'PLAYER', characterRole: 'MAIN' }),
  });
  vm.runInContext(`${query}\nglobalThis.queryCharacter = queryCharacter;`, c);
  const character = await c.queryCharacter(2000001);
  assert.equal(statements.length, 1, 'one statement');
  assert.match(statements[0], /c\.head_top,c\.head_mid,c\.head_bottom,c\.robe/);
  assert.deepEqual(plain(character.savedLook), [20516, 0, 5, 23]);
  assert.equal(character.targetJob, null, 'the columns before it keep their place');
  assert.equal(character.online, true);
});
