// G8L-211 M1: pets, homunculi, mercenaries and elementals in the eye (display only). Native's sight sends them as in kd 'pet' / 'hom' / 'mer' /
// 'elem' (clif_sight.inc body_kind), plus a pet's ZC_PET_ACT (petact) and its drawn ZC_CHANGESTATE_PET rows (petstate: 3 accessory, 4 performance);
// the eye hands them to Legacy's own handlers as Entity.TYPE_PET 7 / HOM 8 / MERC 9 / ELEM 10 (Renderer/Entity/Entity.js:116-120, rAthena clif_bl_type)
// and Legacy's PetEngine (Engine/MapEngine/Pet.js onPetAction :284, onPetInformationUpdate :209). Their sprites come from the companion dbs Native
// loads, named as Legacy's DB.getBodyPath / DB.getPetEquipPath do.
// G211_PET_MUTANT=<name> loads the same modules with one guard changed in memory (registerHooks, the tree is never touched); the last test runs
// every mutant in a child and each must turn this file red.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const FEED = 'ops/ro-stack/dashboard/odin-rbl-feed.mjs', STORE = 'ops/ro-stack/dashboard/odin-entities.js';
const CLOSURE = 'scripts/lib/odin-rbl-closure.mjs', UNIVERSE = 'scripts/build-look-universe.mjs';
// [name, file, anchor, replacement]
const MUTANTS = [
  ['feed: a pet goes in as a monster', FEED, 'npc: 6, pet: 7,', 'npc: 6, pet: 5,'],
  ['feed: a homunculus goes in as a mercenary', FEED, 'hom: 8, mer: 9,', 'hom: 9, mer: 9,'],
  ['feed: a pet talk reaches the emotion handler', FEED, '(event.v < PET_TALK ? ', '(true ? '],
  ['feed: every pet state taken as the accessory', FEED, "['CHANGESTATE_PET', { type: event.ty,", "['CHANGESTATE_PET', { type: 3,"],
  ['store: the companions refused', STORE, "'npc', 'pet', 'hom', 'mer', 'elem'];", "'npc'];"],
  ['store: a homunculus made a monster', STORE, 'hom: OdinEntity.TYPE_HOM,', 'hom: OdinEntity.TYPE_MOB,'],
  ['store: any pet state taken', STORE, "if (event.e === 'petstate' && ![3, 4].includes(event.ty))", 'if (false)'],
  ['closure: a mercenary wears a monster body', CLOSURE, 'if (isMercenary(id)) return', 'if (false) return'],
  ['closure: a homunculus wears a monster body', CLOSURE, 'if (isHomunculus(id)) return', 'if (false) return'],
  ['closure: an unknown pet accessory named', CLOSURE, 'id !== 0 && Object.hasOwn(PetAction, id)', 'id !== 0'],
  ['universe: the evolved homunculus skipped', UNIVERSE, '(?: {2}- | {4}Evolution)Class:', ' {2}- Class:'],
  ['universe: a pre-renewal import read', UNIVERSE, "if (!m[2] || m[2] === 'Renewal')", 'if (true)'],
  ['universe: a pet accessory by its own id, not its view', UNIVERSE, "add('petEquip', sent(it),", "add('petEquip', it.id,"],
];

const mutant = process.env.G211_PET_MUTANT;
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
const { createRblFeed } = await import(`../${FEED}`);
const { createEntityStore, OdinEntity } = await import(`../${STORE}`);
const { npcBodyPath, bodyPath, petEquipPath, actorNames } = await import(`../${CLOSURE}`);
const { companionRows, dbChain } = await import(`../${UNIVERSE}`);
const { rblKey } = await import('./lib/asset-coverage.mjs');
// Legacy's own table strings (latin1 bytes of the EUC-KR names; a node test does not import the vendor tree, test-g211-rbl-vendor browser-only).
const latin1 = hex => Buffer.from(hex, 'hex').toString('latin1');
const MERC = { 6017: latin1('bfa95cc8b0bfebbab4'), 6046: latin1('b3b25cb0cbbfebbab4') }; // MonsterTable.js 6017 / 6046
const PET_ACTION_10001 = latin1('b8f3bdbac5cd2f424150484f4d45545fbbc1b4d9b1b8b8f0c0da2e616374'); // PetAction.js 10001

const at = 1700000000000;
const ONE = { pet: [1002, 7], hom: [6001, 8], mer: [6017, 9], elem: [2114, 10] };
const buddy = (kd, extra = {}) => ({ e: 'in', at, id: 700, kd, cls: ONE[kd][0], x: 31, y: 41, dir: 2, st: 0, spd: 150, opt: 0, lv: 0, nm: kd, src: 'sight', ...extra });
function feedOf() {
  const got = [];
  const names = ['NOTIFY_STANDENTRY11', 'NOTIFY_NEWENTRY11', 'NOTIFY_MOVEENTRY11', 'NOTIFY_EFFECT2', 'SPRITE_CHANGE2', 'PET_ACT', 'CHANGESTATE_PET'];
  const hooks = new Map(names.map(name => [name, pkt => got.push([name, pkt])]));
  return { got, feed: createRblFeed({ hooks, PACKET: { ZC: Object.fromEntries(names.map(name => [name, name])) } }) };
}

test('a pet, homunculus, mercenary and elemental enter Legacy as TYPE 7 / 8 / 9 / 10 with class, cell and direction, standing, spawning or walking', () => {
  for (const [kd, [cls, type]] of Object.entries(ONE)) {
    const { got, feed } = feedOf();
    assert.equal(feed.feed(buddy(kd)), true, kd);
    feed.feed(buddy(kd, { id: 701, src: 'spawn' }));
    feed.feed(buddy(kd, { id: 702, w: { tx: 33, ty: 43, t0: at - 50 } }));
    assert.deepEqual(got.map(([name, pkt]) => [name, pkt.objecttype, pkt.GID, pkt.job]),
      [['NOTIFY_STANDENTRY11', type, 700, cls], ['NOTIFY_NEWENTRY11', type, 701, cls], ['NOTIFY_MOVEENTRY11', type, 702, cls]], kd);
    assert.deepEqual(got[0][1].PosDir, [31, 41, 2], kd);
    assert.deepEqual(got[2][1].MoveData, [31, 41, 33, 43], kd);
    assert.equal(got.some(([name]) => name === 'NOTIFY_EFFECT2'), false, `${kd}: no NPC size effect`);
  }
});

test('ZC_PET_ACT reaches Legacy onPetAction as an emotion; a talk id (5000 up) is the M3 bubble and is not drawn here', () => {
  const { got, feed } = feedOf();
  feed.feed({ e: 'petact', at, id: 700, v: 30 });
  feed.feed({ e: 'petact', at, id: 700, v: 4999 });
  feed.feed({ e: 'petact', at, id: 700, v: 5000 });
  feed.feed({ e: 'petact', at, id: 700, v: 1002011 });
  assert.deepEqual(got, [['PET_ACT', { GID: 700, data: 30 }], ['PET_ACT', { GID: 700, data: 4999 }]]);
});

test('ZC_CHANGESTATE_PET reaches Legacy onPetInformationUpdate as sent: 3 the worn accessory, 4 a performance', () => {
  const { got, feed } = feedOf();
  feed.feed({ e: 'petstate', at, id: 700, ty: 3, v: 10013 });
  feed.feed({ e: 'petstate', at, id: 700, ty: 4, v: 1 });
  assert.deepEqual(got, [['CHANGESTATE_PET', { type: 3, GID: 700, data: 10013 }], ['CHANGESTATE_PET', { type: 4, GID: 700, data: 1 }]]);
});

test('the store takes each companion as Legacy\'s own TYPE; only the drawn pet states pass; an unknown kind is still refused', () => {
  const store = createEntityStore();
  const self = { ...buddy('pet', { id: 1, kd: 'pc', cls: 0, lv: 1 }), at: undefined };
  store.base({ v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a', k: 'base', ss: 0, ts: at, map: 'prontera', self, why: 'OPEN' });
  const types = { pet: OdinEntity.TYPE_PET, hom: OdinEntity.TYPE_HOM, mer: OdinEntity.TYPE_MERC, elem: OdinEntity.TYPE_ELEM };
  assert.deepEqual(Object.values(types), [7, 8, 9, 10]);
  let id = 700;
  for (const kd of Object.keys(ONE)) {
    const event = buddy(kd, { id: ++id });
    assert.equal(store.validate(event), null, kd);
    store.apply(event);
    const entity = store.get(id);
    assert.ok(entity, `${kd} drawn`);
    assert.deepEqual([entity.kd, entity.cls, entity.objecttype], [kd, ONE[kd][0], types[kd]], kd);
  }
  assert.equal(store.validate({ e: 'petact', at, id: 701, v: 30 }), null);
  for (const ty of [3, 4]) assert.equal(store.validate({ e: 'petstate', at, id: 701, ty, v: 1 }), null, `ty ${ty}`);
  for (const ty of [0, 1, 2, 5, 6]) assert.equal(store.validate({ e: 'petstate', at, id: 701, ty, v: 1 }), 'invalid_petstate', `ty ${ty}`);
  assert.equal(store.validate(buddy('pet', { id: 801, kd: 'egg' })), 'invalid_in');
});

const HUMAN_BODY = latin1('c0ceb0a3c1b72fb8f6c5eb'); // 인간족/몸통 as Legacy's latin1 key
test('a companion body is where Legacy DB.getBodyPath looks: mercenary the human body folder, homunculus data/sprite/homun/, pet and elemental a monster', () => {
  for (const id of [6017, 6046]) assert.equal(npcBodyPath(id), `data/sprite/${HUMAN_BODY}/${MERC[id]}`, `mercenary ${id}`);
  assert.equal(npcBodyPath(6001), 'data/sprite/homun/lif');
  assert.equal(npcBodyPath(6016), 'data/sprite/homun/vanilmirth_h2');
  assert.equal(npcBodyPath(6048), 'data/sprite/homun/mer_eira');
  assert.equal(npcBodyPath(6002), 'data/sprite/homun/amistr', 'an NPC wearing a homunculus class is drawn as the homunculus Legacy draws');
  for (const id of [1002, 2114, 2200]) assert.equal(npcBodyPath(id), bodyPath(id, 0), `monster body ${id}`);
});

test('a pet accessory is the .act DB.getPetEquipPath names; an id PetAction lacks keeps the body', () => {
  assert.equal(petEquipPath(10001), `data/sprite/${PET_ACTION_10001}`);
  for (const id of [0, 501, 1002]) assert.equal(petEquipPath(id), null, `id ${id}`);
  const { absent } = actorNames({ mobs: [], jobs: [], companions: [6001], petEquips: [10001, 501], manifest: { rows: new Set() } });
  for (const key of ['data/sprite/homun/lif.spr', 'data/sprite/homun/lif.act', rblKey(petEquipPath(10001))]) assert.ok(absent.includes(key), key);
  assert.equal(absent.filter(key => !key.startsWith('data/wav/')).length, 3, 'the body pair and the one accessory .act PetAction names');
});

const HOMUN_HPP = 'enum e_homun_classid : uint16 {\n\tMER_LIF = 6001,\n\tMER_AMISTR,\n\n\t// Homunculus S\n\tMER_EIRA = 6048,\n\tMER_BAYERI,\n};';
const ITEMS = [{ aegis: 'Backpack', id: 10013 }, { aegis: 'Old_Hat', id: 10020, alias: 'Backpack' }, { aegis: 'Apple', id: 512 }];
const BY_AEGIS = new Map(ITEMS.map(it => [it.aegis, it]));
const SENT = it => (it.alias && BY_AEGIS.get(it.alias)?.id) || it.id;
test('the companions Native loads, from each db through its renewal load chain, each at its first file:line', () => {
  const files = {
    'db/pet_db.yml': 'Header:\n  Type: PET_DB\nFooter:\n  Imports:\n  - Path: db/pre-re/pet_db.yml\n    Mode: Prerenewal\n  - Path: db/re/pet_db.yml\n    Mode: Renewal\n  - Path: db/import/pet_db.yml\n',
    'db/pre-re/pet_db.yml': 'Body:\n  - Mob: DROPS\n    EquipItem: Apple\n',
    'db/re/pet_db.yml': 'Body:\n  - Mob: PORING\n    TameItem: Apple\n    EquipItem: Backpack\n  - Mob: NO_SUCH_MOB\n    EquipItem: Backpack\n  - Mob: LUNATIC\n    EquipItem: Old_Hat\n    Evolution:\n      - Target: PORING\n  - Mob: PORING\n',
    'db/homunculus_db.yml': 'Body:\n  - Class: Lif\n    EvolutionClass: Eira\n  - Class: Amistr\n    EvolutionClass: Bayeri\n',
    'db/mercenary_db.yml': 'Body:\n  - Id: 6017\n    AegisName: MER_ARCHER01\n  - Id: 6046\n',
    'db/elemental_db.yml': 'Body:\n  - Id: 2114\n',
  };
  const read = path => files[path] ?? null;
  assert.deepEqual(dbChain(read, 'db/pet_db.yml').map(([path]) => path), ['db/pet_db.yml', 'db/re/pet_db.yml'], 'pre-renewal skipped, a missing import skipped');
  assert.throws(() => dbChain(read, 'db/none.yml'), /Native file missing/);
  const native = {
    homun: HOMUN_HPP, mobAegis: new Map([['PORING', 1002], ['LUNATIC', 1063], ['DROPS', 1113]]),
    companionFiles: Object.fromEntries(['pet', 'hom', 'mer', 'elem'].map(kind => [kind, dbChain(read, `db/${{ pet: 'pet', hom: 'homunculus', mer: 'mercenary', elem: 'elemental' }[kind]}_db.yml`)])),
  };
  assert.deepEqual(companionRows(native, BY_AEGIS, SENT), {
    pet: [{ id: 1002, at: 'db/re/pet_db.yml:2' }, { id: 1063, at: 'db/re/pet_db.yml:7' }],
    petEquip: [{ id: 10013, at: 'db/re/pet_db.yml:2' }],
    hom: [{ id: 6001, at: 'db/homunculus_db.yml:2' }, { id: 6002, at: 'db/homunculus_db.yml:4' }, { id: 6048, at: 'db/homunculus_db.yml:3' }, { id: 6049, at: 'db/homunculus_db.yml:5' }],
    mer: [{ id: 6017, at: 'db/mercenary_db.yml:2' }, { id: 6046, at: 'db/mercenary_db.yml:4' }],
    elem: [{ id: 2114, at: 'db/elemental_db.yml:2' }],
  });
});

test('each companion guard, changed in memory, turns this file red', { skip: Boolean(mutant) }, () => {
  const file = fileURLToPath(import.meta.url), survived = [], env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // the child is a test run of its own, not this runner's subprocess
  for (const [name] of MUTANTS) {
    const child = spawnSync(process.execPath, ['--test', '--test-reporter=dot', file], { env: { ...env, G211_PET_MUTANT: name }, encoding: 'utf8', timeout: 120000 });
    if (child.status === 0) survived.push(name);
    else if (/MUTANT ANCHOR/.test(child.stderr ?? '')) survived.push(`${name} (anchor)`);
  }
  assert.deepEqual(survived, [], 'every mutant is caught');
});
