import assert from 'node:assert/strict';
import test from 'node:test';
import { createRblFeed } from '../ops/ro-stack/dashboard/odin-rbl-feed.mjs';

// Expected parsed fields from Legacy PacketStructure (20211103) and Native clif_sight.inc.
const at = 1700000000000;
const walk = { e: 'mv', fx: 170, fy: 370, tx: 172, ty: 371, t0: at - 50, at };
const motion = { moveStartTime: at - 50, MoveData: [170, 370, 172, 371] };
const rows = [
  [{ ...walk, id: 10 }, 'NOTIFY_PLAYERMOVE', motion],
  [{ ...walk, id: 20, spd: 180 }, 'NOTIFY_MOVE', { GID: 20, speed: 180, ...motion }],
  [{ ...walk, id: 20 }, 'NOTIFY_MOVE', { GID: 20, ...motion }],
  [{ e: 'stop', id: 20, x: 172, y: 371 }, 'STOPMOVE', { AID: 20, xPos: 172, yPos: 371 }],
  [{ e: 'slide', id: 20, x: 175, y: 372 }, 'HIGHJUMP', { AID: 20, xPos: 175, yPos: 372 }],
  [{ e: 'hp', id: 20, hp: 0, mhp: 60 }, 'NOTIFY_MONSTER_HP', { AID: 20, hp: 0, maxhp: 60 }],
  [{ e: 'unit', id: 30, src: 10, x: 172, y: 371, kind: 126, range: 0, lv: 2 }, 'SKILL_ENTRY5',
    { AID: 30, creatorAID: 10, xPos: 172, yPos: 371, job: 126, range: 0, level: 2 }],
  [{ e: 'unit', id: 31, src: 10, x: 172, y: 371, kind: 134 }, 'SKILL_ENTRY5',
    { AID: 31, creatorAID: 10, xPos: 172, yPos: 371, job: 134, range: undefined, level: undefined }],
  [{ e: 'unitdel', id: 30 }, 'SKILL_DISAPPEAR', { AID: 30 }],
  [{ e: 'out', id: 20, why: 1 }, 'NOTIFY_VANISH', { GID: 20, type: 1 }],
  [{ e: 'skl', s: 10, t: 20, sk: 5, lv: 2, amo: 400, dmo: 300, dmg: 30, div: 1, ty: 6 }, 'NOTIFY_SKILL2',
    { AID: 10, targetID: 20, SKID: 5, level: 2, startTime: at, attackMT: 400, attackedMT: 300, damage: 30, count: 1, action: 6 }],
  [{ e: 'gnd', s: 10, sk: 89, lv: 2, x: 172, y: 371 }, 'NOTIFY_GROUNDSKILL',
    { AID: 10, SKID: 89, level: 2, xPos: 172, yPos: 371, startTime: at }],
  [{ e: 'use', s: 10, t: 20, sk: 28, val: 70000, ok: 1 }, 'USE_SKILL2',
    { SKID: 28, srcAID: 10, targetAID: 20, level: 70000, result: 1 }],
  [{ e: 'opt', id: 20, body: 1, health: 2, effect: 65536 }, 'STATE_CHANGE3',
    { AID: 20, bodyState: 1, healthState: 2, effectState: 65536 }],
  [{ e: 'fx', id: 20, ef: 0 }, 'NOTIFY_EFFECT2', { AID: 20, effectID: 0 }],
  [{ e: 'emo', id: 20, emo: 2 }, 'EMOTION', { GID: 20, type: 2 }],
  [{ e: 'cast', s: 10, t: 0, x: 172, y: 371, sk: 19, ms: 1500, el: 3 }, 'USESKILL_ACK3',
    { AID: 10, targetID: 0, xPos: 172, yPos: 371, SKID: 19, property: 3, delayTime: 1500 }],
  [{ e: 'cancel', id: 10 }, 'DISPEL', { AID: 10 }],
  [{ e: 'sc', id: 20, type: 10, on: 1 }, 'MSG_STATE_CHANGE', { index: 10, AID: 20, state: 1 }],
  [{ e: 'sc', id: 20, type: 10, on: 0, ms: 9999 }, 'MSG_STATE_CHANGE2', { index: 10, AID: 20, state: 0, RemainMS: 9999, val: [0, 0, 0] }],
];

for (const [event, packet, expected] of rows) test(`${event.e} (${event.id ?? event.sk ?? ''}) dispatches ${packet}`, () => {
  const received = [];
  const hooks = new Map([[packet, pkt => received.push(pkt)]]);
  const feed = createRblFeed({ hooks, PACKET: { ZC: { [packet]: packet } }, selfId: () => 10, hasEntity: id => id === 20 });
  assert.equal(feed.feed({ at, ...event }), true);
  assert.deepEqual(received, [expected]);
});

test('force（天氣推人）不是原廠封包：認得、不送給原廠，也不算漏接', () => {
  const feed = createRblFeed({ hooks: new Map(), PACKET: { ZC: {} }, selfId: () => 10, hasEntity: () => true });
  assert.equal(feed.feed({ e: 'force', at, id: 20, act: 'gust', fall: true, ms: 1500, x: 1, y: 1, ev: 'w1-0' }), false);
  assert.equal(feed.diagnostics().unrouted, 0);
});

test('move-only rows cannot spawn an entity missing its entry', () => {
  const hooks = new Map([['NOTIFY_MOVE', () => assert.fail('unexpected entity entry')]]);
  const feed = createRblFeed({ hooks, PACKET: { ZC: { NOTIFY_MOVE: 'NOTIFY_MOVE' } }, selfId: () => 10, hasEntity: () => false });
  assert.equal(feed.feed({ ...walk, id: 21 }), false);
  assert.equal(feed.diagnostics().unrouted, 0, 'this is a known route with no current entity');
});

test('look: only the fields that differ go out, the weapon with its shield; an entity entered without a look gets nothing', () => {
  const got = [];
  const hooks = new Map([['SPRITE_CHANGE2', pkt => got.push(pkt)], ['NOTIFY_STANDENTRY11', pkt => got.push(['entry', pkt])]]);
  const feed = createRblFeed({ hooks, PACKET: { ZC: { SPRITE_CHANGE2: 'SPRITE_CHANGE2', NOTIFY_STANDENTRY11: 'NOTIFY_STANDENTRY11' } } });
  const look = [0, 3, 1201, 2101, 0, 2208, 0, 0, 0, 0, 1, 4];
  const entry = { e: 'in', at, id: 20, kd: 'pc', cls: 0, x: 1, y: 2, dir: 2, st: 0, spd: 150, opt: 0, lv: 7, look };
  const noLook = { ...entry, id: 21, look: undefined };
  assert.equal(feed.feed(noLook), true);
  assert.equal(feed.feed({ e: 'look', at, id: 21, look }), false);
  got.length = 0;
  assert.equal(feed.feed(entry), true);
  assert.equal(got.length, 2, 'the spawn: the entry, then the body (set() has no key for it) as a view change');
  assert.equal(got[0][0], 'entry');
  assert.deepEqual(got[0][1], { ...got[0][1], sex: 1, head: 3, weapon: 1201, shield: 2101, accessory2: 2208, robe: 0 });
  assert.deepEqual(got[1], { GID: 20, type: 13, value: 4 });
  got.length = 0;
  assert.equal(feed.feed({ e: 'look', at, id: 20, look }), false, 'the same tuple again');
  assert.equal(feed.feed({ e: 'look', at, id: 20, look: [0, 3, 1201, 2101, 0, 2208, 0, 0, 0, 7, 1, 4] }), true);
  assert.deepEqual(got, [{ GID: 20, type: 12, value: 7 }]);
  got.length = 0;
  assert.equal(feed.feed({ e: 'look', at, id: 20, look: [0, 3, 1202, 2101, 0, 2208, 0, 0, 0, 7, 1, 4] }), true);
  assert.deepEqual(got, [{ GID: 20, type: 2, value: 1202, value2: 2101 }]);
  feed.feed({ e: 'out', at, id: 20, why: 0 });
  assert.equal(feed.feed({ e: 'look', at, id: 20, look }), false, 'gone from sight: no baseline left');
});

// Legacy MapEngine/Entity.js:909-943 (cases 1-3) act on the source; rAthena clif_sitting / clif_takeitem send a target of 0 or an item.
for (const [ty, label] of [[1, 'pickup'], [2, 'sit'], [3, 'stand']]) test(`act ${label} (ty ${ty}) with no target entity still reaches Legacy`, () => {
  const received = [];
  const hooks = new Map([['NOTIFY_ACT3', pkt => received.push(pkt)]]);
  const feed = createRblFeed({ hooks, PACKET: { ZC: { NOTIFY_ACT3: 'NOTIFY_ACT3' } }, selfId: () => 10, hasEntity: id => id === 20 });
  assert.equal(feed.feed({ e: 'act', at, s: 20, t: 0, amo: 0, dmo: 0, dmg: 0, dmg2: 0, div: 0, ty }), true);
  assert.equal(received[0].GID, 20);
  assert.equal(received[0].action, ty);
  assert.equal(feed.diagnostics().unseen, 0);
});

test('act hit (ty 0) still needs both ends; a sit of an unseen source is dropped', () => {
  const hooks = new Map([['NOTIFY_ACT3', () => assert.fail('must stay unseen')]]);
  const feed = createRblFeed({ hooks, PACKET: { ZC: { NOTIFY_ACT3: 'NOTIFY_ACT3' } }, selfId: () => 10, hasEntity: id => id === 20 });
  assert.equal(feed.feed({ e: 'act', at, s: 20, t: 99, amo: 400, dmo: 300, dmg: 5, dmg2: 0, div: 1, ty: 0 }), false);
  assert.equal(feed.feed({ e: 'act', at, s: 99, t: 0, amo: 0, dmo: 0, dmg: 0, dmg2: 0, div: 0, ty: 2 }), false);
  assert.equal(feed.diagnostics().unseen, 2);
});

// Native clif_sight.inc:287-304: ZC_RESURRECTION is published as the PC's entry again with its live state. Legacy's set() (Entity.js:315-321)
// turns state 0 into IDLE, so a corpse that stayed in the scene (remove(DEAD) of a PC, Entity.js:503-509) stands up with no packet of its own.
test('a revived PC is its entry again: state 0 after the corpse out(1)', () => {
  const got = [];
  const hooks = new Map([['NOTIFY_VANISH', pkt => got.push(['out', pkt.type])], ['NOTIFY_STANDENTRY11', pkt => got.push(['entry', pkt.state])]]);
  const feed = createRblFeed({ hooks, PACKET: { ZC: { NOTIFY_VANISH: 'NOTIFY_VANISH', NOTIFY_STANDENTRY11: 'NOTIFY_STANDENTRY11' } } });
  const entry = state => ({ e: 'in', at, id: 20, kd: 'pc', cls: 0, x: 1, y: 2, dir: 2, st: state, spd: 150, opt: 0, lv: 7 });
  feed.feed(entry(0));
  feed.feed({ e: 'out', at, id: 20, why: 1 });
  feed.feed(entry(0));
  assert.deepEqual(got, [['entry', 0], ['out', 1], ['entry', 0]]);
});
