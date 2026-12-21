// G8L-211 M12-W2: the three constants Web hand-copied from Native (combat-frame.mjs, pa-notify-relay.mjs, odin-entities.js) must equal
// the PINNED notify-events.json, and every table event has a registry row (flow-registry.json nativeEvents). One table, three
// alignments, each with a "change one value -> red" mutant. Prior art: roBrowser packet table + hookPacket (NetworkManager.js:302-326).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { alignCombat, alignGacha, alignSight, checkNativeEvents } from './native-events-pairing.mjs';

const repo = join(fileURLToPath(import.meta.url), '..', '..');
const read = (rel) => readFileSync(join(repo, rel), 'utf8');
const table = JSON.parse(read('docs/g211/native-contract/notify-events.json'));
const registry = JSON.parse(read('docs/g211/flow-registry.json'));
const COMBAT = 'ops/ro-stack/dashboard/combat-frame.mjs';
const RELAY = 'ops/ro-stack/pa-notify-relay.mjs';
const ENTITIES = 'ops/ro-stack/dashboard/odin-entities.js';
const text = { [COMBAT]: read(COMBAT), [RELAY]: read(RELAY), [ENTITIES]: read(ENTITIES) };
const swap = (rel, from, to) => { assert.ok(text[rel].includes(from), `mutant anchor missing in ${rel}: ${from}`); return text[rel].replace(from, to); };

test('the real hand copies equal the pinned table', () => {
  assert.deepEqual(alignSight(text[ENTITIES], table), []);
  assert.deepEqual(alignCombat(text[COMBAT], table), []);
  assert.deepEqual(alignGacha(text[RELAY], table), []);
});

test('sight: a changed event set or field list is red (odin-entities.js const fields)', () => {
  const red = (src) => alignSight(src, table).map((p) => p.code);
  assert.deepEqual(red(swap(ENTITIES, '  cancel: [', '  cancelX: [')), ['SIGHT_EVENT_SET'], 'renamed event');
  assert.deepEqual(red(swap(ENTITIES, "out: ['id', 'why']", "out: ['id', 'why', 'zzz']")), ['SIGHT_FIELD_NOT_IN_TABLE'], 'a field Native never sends');
  assert.deepEqual(red(swap(ENTITIES, "petact: ['id', 'v'], ", '')), ['SIGHT_EVENT_SET'], 'a dropped event');
  assert.deepEqual(red('const nothing = 1;'), ['SIGHT_FIELDS_UNREADABLE']);
  assert.deepEqual(alignSight(swap(ENTITIES, "out: ['id', 'why']", "out: ['id']"), table), [], 'a subset of the table fields is allowed');
});

test('combat: changed limits or event types are red (combat-frame.mjs)', () => {
  const red = (src) => alignCombat(src, table).map((p) => `${p.code}:${p.key}`);
  assert.deepEqual(red(swap(COMBAT, 'events: 8', 'events: 9')), ['COMBAT_LIMIT:events']);
  assert.deepEqual(red(swap(COMBAT, 'bytes: 4096', 'bytes: 4097')), ['COMBAT_LIMIT:bytes']);
  assert.deepEqual(red(swap(COMBAT, 'replay: 64', 'replay: 63')), ['COMBAT_LIMIT:replay']);
  assert.deepEqual(red(swap(COMBAT, "'ATTACK_ACT'", "'ATTACK_ACT2'")), ['COMBAT_EVENT_TYPES:eventTypes']);
  assert.deepEqual(red(swap(COMBAT, ", 'ATTACK_ACT'", '')), ['COMBAT_EVENT_TYPES:eventTypes']);
  assert.deepEqual(red('const nothing = 1;'), ['COMBAT_UNREADABLE:limits', 'COMBAT_UNREADABLE:eventTypes']);
});

test('service: GACHA_HINT_KEYS differ from the table envelope -> red (pa-notify-relay.mjs)', () => {
  const red = (src) => alignGacha(src, table).map((p) => p.code);
  assert.deepEqual(red(swap(RELAY, "'serviceKind', ", '')), ['GACHA_KEYS']);
  assert.deepEqual(red(swap(RELAY, "'lost']", "'lost', 'extra']")), ['GACHA_KEYS']);
  assert.deepEqual(red(swap(RELAY, "'rev'", "'rex'")), ['GACHA_KEYS']);
  assert.deepEqual(red('const nothing = 1;'), ['GACHA_UNREADABLE']);
});

test('registry: every table event has a nativeEvents row, a consumer that names it, or an ignored reason', () => {
  assert.deepEqual(checkNativeEvents({ table, registry, root: repo }), []);
  const ids = Object.keys(registry.nativeEvents);
  assert.equal(ids.length, 45, 'Native pins 45 events (7 combat, 1 mail, 1 service, 27 sight, 8 social, 1 svcsnap)');
  const rows = (edit) => { const copy = structuredClone(registry); edit(copy.nativeEvents); return checkNativeEvents({ table, registry: copy, root: repo }).map((p) => `${p.code}:${p.key}`); };
  assert.deepEqual(rows((r) => { delete r['sight.e.petstate']; }), ['NATIVE_EVENT_UNREGISTERED:sight.e.petstate'], 'new event, no row');
  assert.deepEqual(rows((r) => { r['sight.e.nope'] = { flow: 'F001', ignored: 'x' }; }), ['NATIVE_EVENT_STALE:sight.e.nope'], 'row the table no longer has');
  assert.deepEqual(rows((r) => { r['sight.e.petstate'].consumer = ['ops/ro-stack/dashboard/combat-frame.mjs']; }), ['NATIVE_EVENT_CONSUMER:sight.e.petstate'], 'consumer never names it');
  assert.deepEqual(rows((r) => { r['sight.e.petstate'].consumer = ['ops/ro-stack/dashboard/missing-file.mjs']; }), ['NATIVE_EVENT_CONSUMER:sight.e.petstate'], 'consumer file missing');
  assert.deepEqual(rows((r) => { delete r['sight.e.petstate'].consumer; }), ['NATIVE_EVENT_CONSUMER:sight.e.petstate'], 'neither consumer nor ignored');
  assert.deepEqual(rows((r) => { r['sight.e.petstate'] = { flow: 'F001', ignored: '  ' }; }), ['NATIVE_EVENT_CONSUMER:sight.e.petstate'], 'a blank ignored reason is not a reason');
  assert.deepEqual(rows((r) => { r['sight.e.petstate'] = { flow: 'F001', ignored: 'reason' }; }), [], 'ignored with a reason passes');
  assert.deepEqual(rows((r) => { r['sight.e.petstate'].flow = 'F999'; }), ['NATIVE_EVENT_FLOW:sight.e.petstate'], 'flow must exist');
});

test('the Web-made social frame is marked source:web, Native social events stay under social.*', () => {
  const rows = registry.entries.filter((e) => e.file === 'ops/ro-stack/state-sse.mjs' && e.key === 'send:social');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source, 'web');
  assert.ok(Object.keys(registry.nativeEvents).filter((id) => id.startsWith('social.')).length === 8);
});
