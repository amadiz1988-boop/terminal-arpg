import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { CombatSseBroker, encodeSseEvent } from '../ops/ro-stack/combat-sse.mjs';
import { projectMapDelta } from '../ops/ro-stack/web-observation.mjs';

class FakeResponse extends EventEmitter {
  constructor({ blockAfter = Infinity } = {}) {
    super();
    this.statusCode = 0;
    this.headers = {};
    this.chunks = [];
    this.writes = 0;
    this.blockAfter = blockAfter;
    this.ended = false;
  }

  writeHead(status, headers) {
    this.statusCode = status;
    this.headers = headers;
  }

  write(chunk) {
    this.chunks.push(String(chunk));
    this.writes += 1;
    return this.writes < this.blockAfter;
  }

  end(chunk = '') {
    if (chunk) this.chunks.push(String(chunk));
    this.ended = true;
    this.emit('finish');
  }

  text() {
    return this.chunks.join('');
  }
}

const request = () => new EventEmitter();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function clearHubTimer(broker, characterId) {
  const hub = broker.hubs.get(characterId);
  if (hub?.timer) clearTimeout(hub.timer);
  if (hub) hub.timer = null;
  return hub;
}

async function subscribe(broker, response, {
  characterId = 1001,
  viewerId = `viewer-${characterId}`,
  cursor = 10,
  combatRevision = 7,
  mapRevision = 1,
  lastEventId = '',
} = {}) {
  await broker.subscribe({
    request: request(),
    response,
    accountId: 1,
    characterId,
    instanceId: `player-${characterId}`,
    viewerId,
    cursor,
    combatRevision,
    mapRevision,
    lastEventId,
  });
  return clearHubTimer(broker, characterId);
}

function frameData(response, eventName) {
  return response
    .text()
    .split('\n\n')
    .filter((block) => block.includes(`event: ${eventName}`))
    .map((block) => JSON.parse(block.match(/^data: (.+)$/m)?.[1] ?? 'null'));
}

function frame({ event, id, data }) {
  const encoded = encodeSseEvent({ event, id, data });
  return {
    event,
    id,
    sequence: Number(id.split(':').at(-1)),
    data,
    encoded,
    bytes: Buffer.byteLength(encoded),
  };
}

const mapSnapshot = {
  map: 'pay_dun00',
  mapWidth: 200,
  mapHeight: 180,
  playerX: 12,
  playerY: 34,
  updatedAt: 1234567890,
  domainRevisions: { map: 8 },
  hp: 100,
};
const mapDelta = projectMapDelta(mapSnapshot);
assert.deepEqual(mapDelta, {
  map: 'pay_dun00',
  mapWidth: 200,
  mapHeight: 180,
  playerX: 12,
  playerY: 34,
  updatedAt: 1234567890,
  mapId: 'pay_dun00',
  mapRevision: 8,
  domainRevisions: { map: 8 },
});

let movementRevision = 1;
const movementResponse = new FakeResponse();
const movementBroker = new CombatSseBroker({
  tickMs: 60_000,
  loadFrame: async () => ({
    cursor: 10,
    combatRevision: 7,
    mapRevision: ++movementRevision,
    mapDelta: {
      map: 'pay_dun00',
      mapId: 'pay_dun00',
      playerX: movementRevision,
      playerY: 34,
      mapRevision: movementRevision,
      domainRevisions: { map: movementRevision },
    },
  }),
});
const movementHub = await subscribe(movementBroker, movementResponse);
await movementBroker.tick(movementHub);
await movementBroker.tick(movementHub);
assert.equal(frameData(movementResponse, 'map_delta').length, 2);
assert.equal(frameData(movementResponse, 'combat_delta').length, 0);
const movementDelta = frameData(movementResponse, 'map_delta')[0];
assert.equal(movementDelta.mapDelta.map, 'pay_dun00');
assert.equal(movementDelta.mapDelta.mapId, 'pay_dun00');
assert.equal(movementDelta.mapDelta.playerX, 2);
assert.equal(movementDelta.mapDelta.playerY, 34);
assert.equal('live' in movementDelta, false);
assert.equal('lines' in movementDelta, false);
assert.equal('combatDelta' in movementDelta, false);
assert.equal(movementBroker.summary().eventsProduced, 2);
movementResponse.emit('close');

let stationaryLoads = 0;
const stationaryResponse = new FakeResponse();
const stationaryBroker = new CombatSseBroker({
  tickMs: 60_000,
  loadFrame: async () => {
    stationaryLoads += 1;
    return { cursor: 10, combatRevision: 7, mapRevision: 1 };
  },
});
const stationaryHub = await subscribe(stationaryBroker, stationaryResponse);
await stationaryBroker.tick(stationaryHub);
await stationaryBroker.tick(stationaryHub);
assert.equal(stationaryLoads, 2);
assert.equal(stationaryBroker.summary().eventsProduced, 0);
stationaryResponse.emit('close');

const mixedResponse = new FakeResponse();
const mixedBroker = new CombatSseBroker({
  tickMs: 60_000,
  loadFrame: async () => ({
    cursor: 11,
    combatRevision: 8,
    mapRevision: 2,
    lines: ['You attack Poring (Dmg: 10)'],
    combatDelta: { damageTotal: 10, hitCount: 1 },
    live: { hp: 90 },
  }),
});
const mixedHub = await subscribe(mixedBroker, mixedResponse);
await mixedBroker.tick(mixedHub);
assert.equal(frameData(mixedResponse, 'combat_delta').length, 1);
assert.equal(frameData(mixedResponse, 'combat_delta')[0].mapRevision, 2);
assert.equal(frameData(mixedResponse, 'combat_delta')[0].live.hp, 90);
assert.equal(frameData(mixedResponse, 'map_delta').length, 0);
mixedResponse.emit('close');

const transitionResponse = new FakeResponse();
const transitionBroker = new CombatSseBroker({
  tickMs: 60_000,
  loadFrame: async () => ({
    cursor: 10,
    combatRevision: 7,
    mapRevision: 2,
    mapDelta: {
      map: 'pay_dun01',
      mapId: 'pay_dun01',
      playerX: 9,
      playerY: 8,
      mapRevision: 2,
      domainRevisions: { map: 2 },
    },
  }),
});
const transitionHub = await subscribe(transitionBroker, transitionResponse);
await transitionBroker.tick(transitionHub);
assert.equal(frameData(transitionResponse, 'map_delta')[0].mapDelta.map, 'pay_dun01');
transitionResponse.emit('close');

let resumeStep = 0;
const resumeResponseA = new FakeResponse();
const resumeBroker = new CombatSseBroker({
  tickMs: 60_000,
  loadFrame: async () => ({
    cursor: 10,
    combatRevision: 7,
    mapRevision: ++resumeStep + 1,
    mapDelta: { map: 'pay_dun00', mapId: 'pay_dun00', playerX: resumeStep, playerY: 1 },
  }),
});
const resumeHub = await subscribe(resumeBroker, resumeResponseA);
await resumeBroker.tick(resumeHub);
await resumeBroker.tick(resumeHub);
const resumed = frameData(resumeResponseA, 'map_delta');
assert.equal(resumed.length, 2);
const firstEventId = resumed[0].eventId;
resumeResponseA.emit('close');
const resumeResponseB = new FakeResponse();
await subscribe(resumeBroker, resumeResponseB, {
  viewerId: 'viewer-resume',
  lastEventId: firstEventId,
});
assert.equal(frameData(resumeResponseB, 'map_delta').length, 1);
assert.equal(frameData(resumeResponseB, 'map_delta')[0].eventId, resumed[1].eventId);
resumeResponseB.emit('close');

const slowResponse = new FakeResponse({ blockAfter: 2 });
const slowBroker = new CombatSseBroker({
  tickMs: 60_000,
  maximumQueueEvents: 2,
  maximumQueueBytes: 2048,
  loadFrame: async () => ({ cursor: 10, combatRevision: 7, mapRevision: 1 }),
});
const slowHub = await subscribe(slowBroker, slowResponse, { characterId: 1002 });
const slowViewer = slowHub.viewers.get('viewer-1002');
for (let revision = 2; revision <= 20; revision += 1) {
  slowBroker.deliverFrame(
    slowHub,
    slowViewer,
    frame({
      event: 'map_delta',
      id: `1002:${revision}`,
      data: {
        characterId: 1002,
        combatRevision: 7,
        mapRevision: revision,
        fromCombatRevision: 7,
        fromMapRevision: revision - 1,
        eventId: `1002:${revision}`,
        timestamp: Date.now(),
        eventType: 'map_delta',
        fromCursor: 10,
        cursor: 10,
        mapDelta: { map: 'pay_dun00', playerX: revision, playerY: 1 },
      },
    }),
  );
}
assert.equal(slowBroker.summary().slowViewerDisconnects, 0);
assert.equal(slowViewer.queue.length, 1);
assert.equal(slowViewer.queue[0].data.mapRevision, 20);
slowResponse.emit('close');

const browser = await readFile('ops/ro-stack/dashboard/app.js', 'utf8');
assert.match(browser, /addEventListener\('map_delta'/);
assert.match(browser, /restartEventPolling\(\)/);
assert.match(browser, /api\/events/);
assert.match(browser, /minimapMapLoadToken/);
assert.match(browser, /loadToken !== minimapMapLoadToken/);

console.log(JSON.stringify({
  result: 'MINIMAP_MAP_REVISION_SSE_PASS',
  cases: {
    movementMapOnly: true,
    stationaryNoFlood: true,
    movementCombat: true,
    mapTransition: true,
    reconnectResume: true,
    slowViewerCoalescing: true,
    fallbackPollingPresent: true,
  },
  mapOnlyFullProjection: false,
  productionReloaded: false,
}, null, 2));

await wait(0);
