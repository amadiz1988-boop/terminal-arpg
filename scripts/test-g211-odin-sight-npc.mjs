// G8L-211 H4: an NPC in the eye (display only). Native's sight sends a shown NPC as in kd 'npc' (+ sz, nd->size); the eye hands it to Legacy's
// own entry handlers as NPC_TYPE 6 with the size effect the original client gets (rAthena clif_getareachar_unit / clif_spawn: EF_BABYBODY2 421,
// EF_GIANTBODY2 423), and the NPC sprites come from the NPCs Native loads (npc_parsesrcfile / npc_parseview), named as Legacy's DB.getBodyPath does.
// G211_NPC_MUTANT=<name> loads the same modules with one guard changed in memory (registerHooks, the tree is never touched); the last test runs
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
  // G8L-211 M1: anchors follow the companion kinds (TYPE, KINDS, objecttype table); intent unchanged.
  ['feed: an NPC goes in as a monster', FEED, 'const TYPE = Object.freeze({ pc: 0, mob: 5, npc: 6,', 'const TYPE = Object.freeze({ pc: 0, mob: 5, npc: 5,'],
  ['feed: the size effect for every kind', FEED, "if (event.kd !== 'npc' || !Object.hasOwn(SIZE_EFFECT, event.sz)) return out;", 'if (!Object.hasOwn(SIZE_EFFECT, event.sz)) return out;'],
  ['feed: small and big swapped', FEED, 'const SIZE_EFFECT = Object.freeze({ 1: 421, 2: 423 });', 'const SIZE_EFFECT = Object.freeze({ 1: 423, 2: 421 });'],
  ['feed: a standing NPC gets no size', FEED, "return sized(withLook([event.src === 'spawn' ? NEW_ENTRY : 'NOTIFY_STANDENTRY11', pkt]));", "return withLook([event.src === 'spawn' ? NEW_ENTRY : 'NOTIFY_STANDENTRY11', pkt]);"],
  ['feed: a walking NPC gets no size', FEED, "return sized(withLook(['NOTIFY_MOVEENTRY11', pkt]));", "return withLook(['NOTIFY_MOVEENTRY11', pkt]);"],
  ['store: npc refused', STORE, "const KINDS = ['pc', 'mob', 'npc',", "const KINDS = ['pc', 'mob',"],
  ['store: an NPC made a monster', STORE, 'npc: OdinEntity.TYPE_NPC,', 'npc: OdinEntity.TYPE_MOB,'],
  ['closure: the warp gets a body', CLOSURE, 'const NO_BODY = new Set([45, 111, 139, 2337]);', 'const NO_BODY = new Set([111, 139, 2337]);'],
  ['closure: an unknown NPC class gets no default', CLOSURE, '(MonsterTable[id] || MonsterTable[46])', '(MonsterTable[id] || MonsterTable[id])'],
  ['universe: duplicate() NPCs skipped', UNIVERSE, '|marketshop|duplicate\\([^)\\t]*\\))', '|marketshop)'],
  ['universe: the warp class sent', UNIVERSE, "Object.freeze(['JT_WARPNPC', 'JT_HIDDEN_WARP_NPC',", "Object.freeze(['JT_HIDDEN_WARP_NPC',"],
  ['universe: hex view read as a name', UNIVERSE, "if (/^0x[0-9a-f]+$/i.test(digits)) return sign * Number.parseInt(digits.slice(2), 16);", ''],
  ['universe: comment blocks parsed', UNIVERSE, "text.replace(/\\/\\*[\\s\\S]*?\\*\\//g, block => block.replace(/[^\\n]/g, '')).split('\\n')", "text.split('\\n')"],
];

const mutant = process.env.G211_NPC_MUTANT;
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
const { npcBodyPath, bodyPath } = await import(`../${CLOSURE}`);
const { npcClassIds, npcRows, npcView, NPC_UNSENT } = await import(`../${UNIVERSE}`);

const at = 1700000000000;
const npc = (extra = {}) => ({ e: 'in', at, id: 600, kd: 'npc', cls: 86, x: 31, y: 41, dir: 6, st: 0, spd: 200, opt: 0, lv: 0, nm: '卡普拉', src: 'sight', sz: 0, ...extra });
function feedOf() {
  const got = [];
  const names = ['NOTIFY_STANDENTRY11', 'NOTIFY_NEWENTRY11', 'NOTIFY_MOVEENTRY11', 'NOTIFY_EFFECT2', 'SPRITE_CHANGE2'];
  const hooks = new Map(names.map(name => [name, pkt => got.push([name, pkt])]));
  return { got, feed: createRblFeed({ hooks, PACKET: { ZC: Object.fromEntries(names.map(name => [name, name])) } }) };
}

test('an NPC enters Legacy as NPC_TYPE 6 with its class, cell and direction, standing, spawning or walking', () => {
  const { got, feed } = feedOf();
  assert.equal(feed.feed(npc()), true);
  assert.equal(got.length, 1, 'a medium NPC (sz 0) is the entry alone');
  assert.equal(got[0][0], 'NOTIFY_STANDENTRY11');
  assert.deepEqual([got[0][1].objecttype, got[0][1].GID, got[0][1].job, got[0][1].PosDir], [6, 600, 86, [31, 41, 6]]);
  got.length = 0;
  feed.feed(npc({ id: 601, src: 'spawn' }));
  assert.deepEqual(got.map(([name, pkt]) => [name, pkt.objecttype]), [['NOTIFY_NEWENTRY11', 6]]);
  got.length = 0;
  feed.feed(npc({ id: 602, w: { tx: 35, ty: 45, t0: at - 50 } }));
  assert.deepEqual(got.map(([name, pkt]) => [name, pkt.objecttype, pkt.MoveData]), [['NOTIFY_MOVEENTRY11', 6, [31, 41, 35, 45]]]);
});

test('an NPC size follows its entry as the original sends it: small EF_BABYBODY2 421, big EF_GIANTBODY2 423; no other kind gets one', () => {
  for (const [extra, effect] of [[{ sz: 1 }, 421], [{ sz: 2 }, 423], [{ sz: 2, src: 'spawn' }, 423], [{ sz: 1, w: { tx: 35, ty: 45, t0: at } }, 421]]) {
    const { got, feed } = feedOf();
    feed.feed(npc(extra));
    assert.equal(got.length, 2, JSON.stringify(extra));
    assert.deepEqual(got[1], ['NOTIFY_EFFECT2', { AID: 600, effectID: effect }], JSON.stringify(extra));
  }
  for (const extra of [{ sz: 0 }, { sz: undefined }, { sz: 3 }, { kd: 'mob', cls: 1002, sz: 2 }, { kd: 'pc', cls: 0, sz: 1 }]) {
    const { got, feed } = feedOf();
    feed.feed(npc(extra));
    assert.deepEqual(got.map(([name]) => name).filter(name => name === 'NOTIFY_EFFECT2'), [], JSON.stringify(extra));
  }
});

test('the store takes an NPC as Legacy\'s own TYPE_NPC entity; an unknown kind is still refused', () => {
  const store = createEntityStore();
  const self = { ...npc({ id: 1, kd: 'pc', cls: 0, lv: 1 }), at: undefined, sz: undefined };
  store.base({ v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a', k: 'base', ss: 0, ts: at, map: 'prontera', self, why: 'OPEN' });
  assert.equal(store.validate(npc()), null);
  store.apply(npc());
  const entity = store.get(600);
  assert.ok(entity, 'the NPC is drawn');
  assert.deepEqual([entity.kd, entity.cls, entity.objecttype], ['npc', 86, OdinEntity.TYPE_NPC]);
  assert.equal(OdinEntity.TYPE_NPC, 6);
  assert.equal(store.validate(npc({ id: 601, kd: 'warp' })), 'invalid_in');
});

test('an NPC body is where Legacy DB.getBodyPath looks: data/sprite/npc/ by MonsterTable, 46 by default; warps and hidden classes none', () => {
  assert.equal(npcBodyPath(86), 'data/sprite/npc/4_m_04');
  assert.equal(npcBodyPath(126), 'data/sprite/npc/1_etc_01', 'an NPC class with no MonsterTable row wears 46');
  for (const id of [45, 111, 139, 2337, 0, 4001]) assert.equal(npcBodyPath(id), null, `class ${id}`);
  assert.equal(npcBodyPath(1002), bodyPath(1002, 0), 'a monster class an NPC wears is the monster body');
});

const NPC_HPP = `enum e_job_types {\n\tJT_WARPNPC = 45,\n\tJT_1_ETC_01,\n\tJT_4_M_04 = 86,\n\tJT_HIDDEN_NPC = 111, // hidden\n\tJT_HIDDEN_WARP_NPC = 139,\n\t/* gap */ JT_4_F_KAFRA1 = 0x72,\n\tJT_GUILD_FLAG = 722,\n\tJT_INVISIBLE = 32767,\n\tJT_FAKENPC = -1,\n};`;
const CLASS_IDS = npcClassIds(NPC_HPP.replace('0x72', '114'));
test('npc.hpp e_job_types counts as C does', () => {
  assert.deepEqual([...CLASS_IDS], [['JT_WARPNPC', 45], ['JT_1_ETC_01', 46], ['JT_4_M_04', 86], ['JT_HIDDEN_NPC', 111], ['JT_HIDDEN_WARP_NPC', 139],
    ['JT_4_F_KAFRA1', 114], ['JT_GUILD_FLAG', 722], ['JT_INVISIBLE', 32767], ['JT_FAKENPC', -1]]);
  for (const name of NPC_UNSENT) assert.ok(CLASS_IDS.has(name), name);
});

test('npc_parseview: number (strtol base 0), script constant, monster AegisName, else JT_INVISIBLE', () => {
  const aegis = new Map([['PORING', 1002]]);
  assert.deepEqual(['86', '0x56', '0126', '4_M_04', 'PORING', 'NO_SUCH', 'GUILD_FLAG'].map(view => npcView(view, CLASS_IDS, aegis)), [86, 86, 86, 86, 1002, 32767, 722]);
});

test('the NPCs Native loads, less the classes sight never sends (warps, invisible, fake), each at its first file:line', () => {
  const files = {
    'npc/re/scripts_main.conf': 'npc: npc/a.txt\nimport: npc/more.conf\nnpc: npc/gone.txt\n',
    'npc/more.conf': 'npc: npc/b.txt\ndelnpc: npc/gone.txt\n',
    'npc/a.txt': ['prontera,150,150,4\tscript\tKafra\t4_M_04,{', 'prontera,10,10,0\twarp\tw1\t1,1,izlude,1,1', 'prontera,1,1,0\tscript\tW\tWARPNPC,{',
      '/*', 'prontera,1,2,0\tscript\tCommented\t0x72,{', '*/', 'prontera,1,3,0\tduplicate(Kafra)\tKafra#2\tPORING', '-\tscript\tFloating\t4_M_04,{',
      'prontera,1,4,0\tshop\tShop\t0x72,501:-1', 'prontera,1,5,0\tscript\tHidden\tHIDDEN_WARP_NPC //3', 'prontera,1,6,0\tscript\tFake\t-1,{',
      'prontera,1,7,0\tscript\tNoSprite\tNO_SUCH_THING,{'].join('\n'),
    'npc/b.txt': 'prontera,1,8,0\tScript\tFlag\tGUILD_FLAG,{\nprontera,1,9,0\tscript\tKafra2\t86,{',
    'npc/gone.txt': 'prontera,1,1,0\tscript\tGone\t46,{',
  };
  const rows = npcRows(path => files[path] ?? null, CLASS_IDS, new Map([['PORING', 1002]]));
  assert.deepEqual(rows, [{ id: 86, at: 'npc/a.txt:1' }, { id: 114, at: 'npc/a.txt:9' }, { id: 722, at: 'npc/b.txt:1' }, { id: 1002, at: 'npc/a.txt:7' }]);
});

test('each NPC guard, changed in memory, turns this file red', { skip: Boolean(mutant) }, () => {
  const file = fileURLToPath(import.meta.url), survived = [], env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // the child is a test run of its own, not this runner's subprocess
  for (const [name] of MUTANTS) {
    const child = spawnSync(process.execPath, ['--test', '--test-reporter=dot', file], { env: { ...env, G211_NPC_MUTANT: name }, encoding: 'utf8', timeout: 120000 });
    if (child.status === 0) survived.push(name);
    else if (/MUTANT ANCHOR/.test(child.stderr ?? '')) survived.push(`${name} (anchor)`);
  }
  assert.deepEqual(survived, [], 'every mutant is caught');
});
