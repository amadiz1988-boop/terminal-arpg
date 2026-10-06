import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const context = vm.createContext({ setTimeout, clearTimeout, setInterval, clearInterval, URLSearchParams });
for (const file of ['rift-core.js', 'rift-sources.js'])
  vm.runInContext(await readFile('ops/ro-stack/dashboard/rift-viewer/' + file, 'utf8'), context);
const core = context.roRiftCore;
const sources = context.roRiftSources;
const plain = (value) => JSON.parse(JSON.stringify(value));

test('combat lines keep the authoritative monster entity id', () => {
  assert.deepEqual(plain(core.parseCombatLine('You are now attacking Monster 波利 (110000001)')), {
    type: 'TARGET', raw: 'You are now attacking Monster 波利 (110000001)', targetName: '波利', targetId: '110000001',
  });
  const hit = core.parseCombatLine('You attack Monster 瘋兔 (42) (Dmg: 17)');
  assert.equal(hit.type, 'HIT');
  assert.equal(hit.targetId, '42');
  assert.equal(hit.damage, 17);
  assert.equal(core.parseCombatLine('You attack Monster 瘋兔 (42)').type, 'ATTACK');
  assert.equal(core.parseCombatLine('You attack Monster 瘋兔 (42) (Dmg: 12*2)').damage, 24);
  assert.equal(core.parseCombatLine('Target Monster 波利 (7) died').targetId, '7');
  assert.equal(core.parseCombatLine('You attack Monster Unknown').targetId, null);
  assert.deepEqual(plain(core.parseCombatLine('Item added to inventory: 傑勒比結晶 (909) x 1')), {
    type: 'LOOT', raw: 'Item added to inventory: 傑勒比結晶 (909) x 1', itemName: '傑勒比結晶', itemId: 909, amount: 1,
  });
  assert.equal(core.parseCombatLine('Moving to prontera'), null);
});

test('native combat facts play on the server time axis with their original spacing', () => {
  const clock = core.createServerClock();
  const hit = (n, ms) => ({ eventId: 'r:' + n, eventType: 'COMBAT_HIT', occurredAt: new Date(ms).toISOString(),
    line: 'You attack Monster 波利 (7) (Dmg: 5)', facts: { entityId: 7, mobId: 1002, damage: 5, skillId: 0 } });
  // Three hits 500ms apart on the server arrive together in one late batch.
  const server = [10_000, 10_500, 11_000].map((ms, i) => core.parseNativeCombatEvent(hit(i + 1, ms)));
  assert.equal(server[0].type, 'HIT'); assert.equal(server[0].targetId, '7'); assert.equal(server[0].damage, 5);
  const arrivalEpoch = 11_300, perfNow = 50_000;
  for (const event of server) clock.observe(event.serverMs, arrivalEpoch);
  const local = server.map((event) => clock.toLocal(event.serverMs, perfNow, arrivalEpoch));
  assert.deepEqual(local.map((t) => t - local[0]), [0, 500, 1000]);
  const timeline = core.createTimeline();
  server.forEach((event, i) => timeline.pushEvent(event, local[i]));
  assert.equal(timeline.due(local[0]).length, 1);
  assert.equal(timeline.due(local[0] + 499).length, 0);
  assert.equal(timeline.due(local[0] + 500).length, 1);
  assert.equal(timeline.due(local[2]).length, 1);
  assert.equal(core.parseNativeCombatEvent({ eventType: 'MONSTER_KILL', occurredAt: new Date(1).toISOString(), facts: { entityId: 7, mobId: 1002 } }).type, 'KILL');
  assert.equal(core.parseNativeCombatEvent({ eventType: 'COMBAT_HIT', occurredAt: 'bad', facts: {} }), null);
});

test('RO direction index follows S, SW, W, NW, N, NE, E, SE', () => {
  const cases = [[0, -1, 0], [-1, -1, 1], [-1, 0, 2], [-1, 1, 3], [0, 1, 4], [1, 1, 5], [1, 0, 6], [1, -1, 7]];
  for (const [dx, dy, expected] of cases) assert.equal(core.roDirection(dx, dy), expected, dx + ',' + dy);
  assert.equal(core.roDirection(0, 0), null);
});

test('job bodies report whether the local sprite is exact or a lineage fallback', () => {
  assert.deepEqual(plain(core.bodyForJob(0)), { key: 'novice', exact: true });
  assert.deepEqual(plain(core.bodyForJob(7)), { key: 'swordsman', exact: false });
  assert.deepEqual(plain(core.bodyForJob(4008)), { key: 'swordsman', exact: false });
  assert.deepEqual(plain(core.bodyForJob(23)), { key: 'supernovice', exact: true });
  assert.equal(core.bodyForJob(99999).key, null);
});

test('timeline replays positions and events only after the observation delay', () => {
  const timeline = core.createTimeline();
  timeline.pushSnapshot(core.normalizeSnapshot({ map: 'prt_fild08', playerX: 10, playerY: 10, monsters: [{ id: 5, mobId: 1002, x: 12, y: 10 }] }), 1000);
  timeline.pushSnapshot(core.normalizeSnapshot({ map: 'prt_fild08', playerX: 12, playerY: 10, monsters: [] }), 1500);
  timeline.pushLines(['You attack Monster 波利 (5) (Dmg: 9)', 'Target Monster 波利 (5) died'], 1500);

  const middle = timeline.view(1250);
  assert.equal(middle.self.x, 11);
  assert.equal(middle.monsters[0].gone, false);
  assert.equal(timeline.due(1400).length, 0);
  const fired = timeline.due(1500);
  assert.deepEqual(plain(fired.map((event) => event.type)), ['HIT', 'KILL']);
  assert.equal(timeline.due(1600).length, 0);
  assert.equal(timeline.view(1600).monsters[0].gone, true);
});

test('fixture feed only names monsters that exist in its own snapshots', () => {
  const seen = new Set();
  const events = [];
  const source = sources.createFixtureSource({ manual: true });
  source.start({
    snapshot(live) { for (const monster of live.monsters) seen.add(monster.id); },
    lines(lines) { for (const line of lines) events.push(core.parseCombatLine(line)); },
    position() {},
    status() {},
  });
  for (let tick = 0; tick < 200; tick += 1) source.step();
  source.stop();
  const combat = events.filter((event) => event && event.targetId);
  assert.ok(combat.some((event) => event.type === 'HIT'));
  assert.ok(combat.some((event) => event.type === 'KILL'));
  for (const event of combat) assert.ok(seen.has(event.targetId), event.raw);
});

test('live source is read-only, skips replayed tails and reports missing login', async () => {
  const calls = [];
  const responses = {
    '/api/combat-snapshot': { cursor: 3, live: { map: 'prt_fild08', playerX: 1, playerY: 2, monsters: [] } },
    '/api/session': { account: { sex: 'F', hair: 7 }, equipment: [{ itemId: 1101, slot: 'rightHand' }] },
  };
  let eventCalls = 0;
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init?.method ?? 'GET' });
    const path = String(url).split('?')[0];
    if (path === '/api/events') {
      eventCalls += 1;
      const body = eventCalls === 1
        ? { cursor: 4, reset: true, lines: ['You attack Monster 波利 (1) (Dmg: 5)'] }
        : { cursor: 5, lines: ['You attack Monster 波利 (1) (Dmg: 6)'] };
      return { ok: true, status: 200, json: async () => body };
    }
    if (path === '/api/live-position') return { ok: false, status: 401, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => responses[path] };
  };
  const lines = [];
  const statuses = [];
  let appearance = null;
  let snapshots = 0;
  const source = sources.createLiveSource({ fetchImpl, positionMs: 5, eventsMs: 5, viewerId: 'test-viewer' });
  await source.start({
    snapshot() { snapshots += 1; },
    position() {},
    lines(batch) { lines.push(...batch); },
    appearance(value) { appearance = value; },
    status(value) { statuses.push(value); },
  });
  await new Promise((resolve) => setTimeout(resolve, 60));
  source.stop();
  assert.ok(snapshots >= 1);
  assert.ok(!lines.includes('You attack Monster 波利 (1) (Dmg: 5)'));
  assert.ok(lines.includes('You attack Monster 波利 (1) (Dmg: 6)'));
  assert.ok(statuses.includes('AUTH_REQUIRED'));
  assert.ok(calls.every((call) => call.method === 'GET'));
  assert.ok(calls.every((call) => /^\/api\/(combat-snapshot|events|live-position|session$)/.test(call.url)));
  assert.deepEqual(plain(appearance), { sex: 'F', hair: 7, equipment: [{ itemId: 1101, slot: 'rightHand' }] });
});


test('rift viewer never plays sound; the Dashboard LOG owns combat audio', async () => {
  const source = await readFile('ops/ro-stack/dashboard/rift-viewer/rift-viewer.js', 'utf8');
  assert.equal(/new Audio|\.play\(|AudioContext/.test(source), false);
});
