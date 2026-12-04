// G8L-211 H3: floor items in the eye (display only). Native's sight sends an item on the ground as `item` (src fall: clif_dropflooritem's landing with
// its drop effect; src sight: clif_getareachar_item, already on the ground) and `itemdel` (clif_clearflooritem: pickup, expiry, out of sight); the
// eye hands them to Legacy's own ItemEngine handlers (Engine/MapEngine/Item.js:39-66) as the original client gets them: 0xadd ITEM_FALL_ENTRY3,
// 0x9d ITEM_ENTRY, 0xa1 ITEM_DISAPPEAR. The names and sprites come from the items monsters drop (mob_db), read as Legacy's DB.init reads them.
// G211_ITEM_MUTANT=<name> loads the same modules with one guard changed in memory (registerHooks, the tree is never touched); the last test runs
// every mutant in a child and each must turn this file red.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const FEED = 'ops/ro-stack/dashboard/odin-rbl-feed.mjs', STORE = 'ops/ro-stack/dashboard/odin-entities.js';
const ITEMS = 'scripts/lib/odin-rbl-items.mjs', UNIVERSE = 'scripts/build-look-universe.mjs';
// [name, file, anchor, replacement]
const MUTANTS = [
  ['feed: a landing goes in as already on the ground', FEED, "if (event.src !== 'fall') return ['ITEM_ENTRY', pkt];", "return ['ITEM_ENTRY', pkt];"],
  ['feed: the drop effect dropped', FEED, 'showdropeffect: event.eff ?? 0,', 'showdropeffect: 0,'],
  ['feed: sub-cell x and y swapped', FEED, 'subX: event.sx, subY: event.sy,', 'subX: event.sy, subY: event.sx,'],
  ['feed: identify lost', FEED, 'IsIdentified: event.idf,', 'IsIdentified: 1,'],
  ['feed: removal not sent', FEED, "itemdel: event => ['ITEM_DISAPPEAR', { ITAID: event.id }],", 'itemdel: () => null,'],
  ['feed: item cell not shifted', FEED, "cast: [['', 'x', 'y']], item: [['', 'x', 'y']],", "cast: [['', 'x', 'y']], item: [],"],
  ['store: item refused', STORE, "  item: ['id', 'nid', 'idf', 'x', 'y', 'sx', 'sy', 'n'], itemdel: ['id'],", ''],
  ['store: any src taken', STORE, "if (event.e === 'item' && (!['fall', 'sight'].includes(event.src) ||", "if (event.e === 'item' && (false ||"],
  ['items: comment lines kept', ITEMS, ".replace(/\\n(\\/\\/[^\\n]+)/g, '')", ''],
  ['items: the text after the last # read as a message', ITEMS, ".split('#').slice(0, -1)", ".split('#')"],
  ['items: csv does not override txt', ITEMS, 'if (csvBytes) msgCsv(csvBytes)', 'if (false) msgCsv(csvBytes)'],
  ['universe: alias not followed', UNIVERSE, 'const id = sent(it); if (!rows.has(id))', 'const id = it.id; if (!rows.has(id))'],
];

const mutant = process.env.G211_ITEM_MUTANT;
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
const { createRblFeed, COORDS, ROUTES } = await import(`../${FEED}`);
const { createEntityStore } = await import(`../${STORE}`);
const { ITEM_SPRITE, messages, msgCsv, msgTxt } = await import(`../${ITEMS}`);
const { dropRows } = await import(`../${UNIVERSE}`);
const { rblKey } = await import('../ops/ro-stack/dashboard/rbl-client-static.mjs');

const at = 1700000000000;
const item = (extra = {}) => ({ e: 'item', at, id: 700, nid: 909, idf: 1, x: 31, y: 41, sx: 3, sy: 9, n: 2, src: 'fall', eff: 1, mode: 2, ...extra });
const NAMES = ['ITEM_ENTRY', 'ITEM_FALL_ENTRY3', 'ITEM_DISAPPEAR'];
function feedOf(shift = () => null) {
  const got = [];
  const hooks = new Map(NAMES.map(name => [name, pkt => got.push([name, pkt])]));
  return { got, feed: createRblFeed({ hooks, PACKET: { ZC: Object.fromEntries(NAMES.map(name => [name, name])) }, shift }) };
}
const legacy = { ITAID: 700, ITID: 909, IsIdentified: 1, xPos: 31, yPos: 41, subX: 3, subY: 9, count: 2 };

test('a landing is 0xadd ITEM_FALL_ENTRY3 with its drop effect; an item already on the ground is 0x9d ITEM_ENTRY (PacketStructure field names)', () => {
  const { got, feed } = feedOf();
  assert.equal(feed.feed(item()), true);
  assert.deepEqual(got, [['ITEM_FALL_ENTRY3', { ...legacy, showdropeffect: 1, dropeffectmode: 2 }]]);
  got.length = 0;
  feed.feed(item({ eff: undefined, mode: undefined, idf: 0 }));
  assert.deepEqual(got, [['ITEM_FALL_ENTRY3', { ...legacy, IsIdentified: 0, showdropeffect: 0, dropeffectmode: 0 }]], 'a packet version without the effect: none');
  got.length = 0;
  feed.feed(item({ src: 'sight', eff: undefined, mode: undefined }));
  assert.deepEqual(got, [['ITEM_ENTRY', legacy]]);
});

test('pickup, expiry and leaving sight are 0xa1 ITEM_DISAPPEAR of that item', () => {
  const { got, feed } = feedOf();
  feed.feed({ e: 'itemdel', at, id: 700 });
  assert.deepEqual(got, [['ITEM_DISAPPEAR', { ITAID: 700 }]]);
});

test('on a borrowed map the item cell is moved into Legacy\'s map like every other cell; removal has none', () => {
  const { got, feed } = feedOf(() => ({ dx: 100, dy: 50 }));
  feed.feed(item());
  assert.deepEqual([got[0][1].xPos, got[0][1].yPos, got[0][1].subX, got[0][1].subY], [131, 91, 3, 9]);
  assert.deepEqual(COORDS.itemdel, []);
  for (const key of ['item', 'itemdel']) assert.ok(Object.hasOwn(ROUTES, key) && Object.hasOwn(COORDS, key), `ROUTES and COORDS rows for ${key}`);
});

test('the store validates items (every packet field an integer, src fall | sight, optional integer effect) and keeps none: they are Legacy\'s', () => {
  const store = createEntityStore();
  assert.equal(store.validate(item()), null);
  assert.equal(store.validate(item({ src: 'sight', eff: undefined, mode: undefined })), null);
  assert.equal(store.validate({ e: 'itemdel', at, id: 700 }), null);
  assert.equal(store.validate(item({ src: 'spawn' })), 'invalid_item');
  assert.equal(store.validate(item({ eff: 'yes' })), 'invalid_item');
  assert.equal(store.validate(item({ n: undefined })), 'invalid_fields');
  assert.deepEqual(store.apply(item()), []);
  assert.equal(store.get(700), undefined, 'no entity row: ItemObject draws the item');
});

test('msgstringtable as Legacy loadTable / loadCSV read it: # separated, comment lines out, the tail is no message; the csv rows over it', () => {
  assert.deepEqual(msgTxt('a#\n// note\nb#c#tail'), ['a', 'b', 'c']);
  const b64 = s => Buffer.from(s, 'utf8').toString('base64');
  assert.deepEqual(msgCsv(Buffer.from(`${b64('K0')},${b64('x')}\r\n// c\r\n${b64('K1')},${b64('%s : %d 個')}\r\n`)), ['x', '%s : %d 個']);
  assert.deepEqual(messages('t0#t1#t2#', Buffer.from('k0\tc0\n')), ['c0', 't1', 't2'], 'the csv, loaded after, wins');
  assert.deepEqual(msgCsv(Buffer.from('k0\tplain\nk1\tsecond\n')), ['plain', 'second'], 'a csv not ending in = is tab rows');
});

test('the items monsters drop, each at its first mob_db line, by the id the client is sent (AliasName\'s, as clif.cpp client_nameid)', () => {
  const byAegis = new Map([['Jellopy', { id: 909, aegis: 'Jellopy' }], ['Red_Potion', { id: 501, aegis: 'Red_Potion' }], ['Costume_Potion', { id: 20501, aegis: 'Costume_Potion', alias: 'Red_Potion' }]]);
  const sent = it => (it.alias && byAegis.get(it.alias)?.id) || it.id;
  const text = ['  - Id: 1002', '    Drops:', '      - Item: Jellopy', '        Rate: 7000', '      - Item: No_Such', '  - Id: 1003', '    MvpDrops:', '      - Item: Costume_Potion', '      - Item: Jellopy'].join('\n');
  assert.deepEqual(dropRows([['db/re/mob_db.yml', text]], byAegis, sent), [{ id: 501, at: 'db/re/mob_db.yml:8' }, { id: 909, at: 'db/re/mob_db.yml:3' }]);
});

test('the committed tables: look-universe items, and the record ships each one\'s iteminfo row, message 183 and sprites (or lists them absent)', () => {
  const universe = JSON.parse(readFileSync(new URL('./data/look-universe.json', import.meta.url), 'utf8'));
  assert.ok(universe.item.length > 1000 && universe.counts.item === universe.item.length);
  const record = JSON.parse(readFileSync(new URL('../docs/project-control/odin-rbl-v1-private-assets.json', import.meta.url), 'utf8'));
  const { items, msg } = record.paperdoll.tables;
  assert.match(msg[183], /%s.*%d/);
  const ids = universe.item.map(row => String(row.id));
  assert.deepEqual([...Object.keys(items), ...record.actors.itemsNoRow.map(String)].sort(), [...ids].sort(), 'each drop has a row or is listed as one iteminfo lacks');
  assert.equal(items[909][2], '傑勒比結晶', 'identified display name in the Taiwan charpage (big5)');
  // The item sprites the client lacks, by rule: 21 iteminfo.lub resource names x spr/act. The Taiwan iteminfo names 19 with '?' where the Korean name
  // was lost (?, ??, rg????, c???????...) and 2 in Big5 (捕獲的魔書, 魔鬼大益賊???); no client holds such a file (a 404 in the original too).
  const itemAbsent = record.actors.absent.filter(key => key.startsWith(ITEM_SPRITE));
  assert.equal(itemAbsent.length, 42, 'item sprites the client lacks');
  assert.ok(itemAbsent.every(key => /[?]|[\x80-\xff]{4}/.test(key.slice(ITEM_SPRITE.length))), 'only the names iteminfo lost or wrote in Big5');
  const shipped = new Set(record.files.map(file => file.key));
  for (const [id, [, unidRes, , idRes]] of Object.entries(items)) for (const res of [unidRes, idRes]) for (const ext of ['spr', 'act']) {
    const key = rblKey(`${ITEM_SPRITE}${res}.${ext}`);
    assert.ok(shipped.has(key) || itemAbsent.includes(key), `item ${id} ${ext} is in the tree or listed absent`);
  }
});

test('each item guard, changed in memory, turns this file red', { skip: Boolean(mutant) }, () => {
  const file = fileURLToPath(import.meta.url), survived = [], env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // the child is a test run of its own, not this runner's subprocess
  for (const [name] of MUTANTS) {
    const child = spawnSync(process.execPath, ['--test', '--test-reporter=dot', file], { env: { ...env, G211_ITEM_MUTANT: name }, encoding: 'utf8', timeout: 120000 });
    if (child.status === 0) survived.push(name);
    else if (/MUTANT ANCHOR/.test(child.stderr ?? '')) survived.push(`${name} (anchor)`);
  }
  assert.deepEqual(survived, [], 'every mutant is caught');
});
