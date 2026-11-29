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
  [{ e: 'opt', id: 20, body: 1, health: 2, effect: 65536 }, 'STATE_CHANGE3',
    { AID: 20, bodyState: 1, healthState: 2, effectState: 65536 }],
  [{ e: 'fx', id: 20, ef: 0 }, 'NOTIFY_EFFECT2', { AID: 20, effectID: 0 }],
  [{ e: 'emo', id: 20, emo: 2 }, 'EMOTION', { GID: 20, type: 2 }],
];

for (const [event, packet, expected] of rows) test(`${event.e} (${event.id ?? event.sk ?? ''}) dispatches ${packet}`, () => {
  const received = [];
  const hooks = new Map([[packet, pkt => received.push(pkt)]]);
  const feed = createRblFeed({ hooks, PACKET: { ZC: { [packet]: packet } }, selfId: () => 10, hasEntity: id => id === 20 });
  assert.equal(feed.feed({ at, ...event }), true);
  assert.deepEqual(received, [expected]);
});

test('move-only rows cannot spawn an entity missing its entry', () => {
  const hooks = new Map([['NOTIFY_MOVE', () => assert.fail('unexpected entity entry')]]);
  const feed = createRblFeed({ hooks, PACKET: { ZC: { NOTIFY_MOVE: 'NOTIFY_MOVE' } }, selfId: () => 10, hasEntity: () => false });
  assert.equal(feed.feed({ ...walk, id: 21 }), false);
  assert.equal(feed.diagnostics().unrouted, 0, 'this is a known route with no current entity');
});
