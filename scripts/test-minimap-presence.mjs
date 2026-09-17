import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  OBSERVATION_POLICY,
  liveStateFreshness,
  projectLiveSnapshot,
  withLiveFreshness,
} from '../ops/ro-stack/web-observation.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

await import(
  new URL('../ops/ro-stack/dashboard/minimap-presence.js', import.meta.url)
);
const presence = globalThis.minimapPresence;
assert.ok(presence, 'minimap-presence helpers must load onto globalThis');

// --- Task A: authoritative state freshness ---------------------------------
const now = 1_700_000_000_000;
const fresh = liveStateFreshness({ updatedAt: now - 132 }, now);
assert.deepEqual(fresh, {
  authoritativeAt: now - 132,
  serverNow: now,
  ageMs: 132,
});
assert.equal(liveStateFreshness({ updatedAt: 0 }, now), null);
assert.equal(liveStateFreshness({}, now), null);
assert.equal(liveStateFreshness(null, now), null);

const projected = withLiveFreshness({ map: 'prontera', players: [] }, { updatedAt: now - 40 }, now);
assert.equal(projected.map, 'prontera');
assert.equal(projected.freshness.ageMs, 40);
assert.equal(withLiveFreshness(null, { updatedAt: now }, now), null);

// Nearby players are the client-visible actor list: name/x/y survive projection,
// actor id stays a key and is never rendered by the minimap.
const projectedCombat = projectLiveSnapshot(
  {
    updatedAt: now,
    statusIntervalMs: 300,
    map: 'prontera',
    mapWidth: 100,
    mapHeight: 100,
    playerX: 10,
    playerY: 20,
    monsters: [],
    players: [
      { id: 'deadbeef', name: '蕭美琴', x: 12, y: 24, engaged: false },
    ],
    domainRevisions: { combat: 1, map: 1, vitals: 1 },
  },
  'COMBAT_PAGE',
);
assert.deepEqual(projectedCombat.players, [
  { id: 'deadbeef', name: '蕭美琴', x: 12, y: 24, engaged: false },
]);
assert.equal(projectedCombat.statusIntervalMs, 300);

const dashboardSource = await readFile(
  resolve(root, 'ops/ro-stack/dashboard.mjs'),
  'utf8',
);
assert.equal(
  (dashboardSource.match(/withLiveFreshness\(/g) ?? []).length >= 5,
  true,
  'every live read-model response must carry authoritative freshness',
);

// freshness is STATE age, never a fabricated constant
assert.equal(presence.formatFreshnessMs(132), '132ms');
assert.equal(presence.formatFreshnessMs(1200), '1.2s');
assert.equal(presence.formatFreshnessMs(3800), '3.8s');
assert.equal(presence.freshnessStaleThresholdMs(300), 1500);
assert.equal(presence.freshnessStaleThresholdMs(0), 1500);
assert.equal(presence.freshnessState(200, 300), 'live');
assert.equal(presence.freshnessState(1200, 300), 'slow');
assert.equal(presence.freshnessState(1600, 300), 'stale');
assert.equal(presence.freshnessState(2000, 5000), 'slow');
assert.equal(presence.freshnessAgeMs({ ageMs: 200, atPerf: 1000 }, 5400), 4600);
assert.equal(presence.freshnessAgeMs(null, 1000), null);

// --- Task B: bounded label placement ---------------------------------------
assert.equal(presence.maxPlayerLabels(390), 3);
assert.equal(presence.maxPlayerLabels(1280), 8);
assert.equal(presence.playerStaleThresholdMs(300), 2000);
assert.equal(presence.playerStaleThresholdMs(5000), 15500);
assert.equal(presence.playerStaleThresholdMs(0), 2000);

const canvas = { width: 720, height: 420, fontSize: 11, margin: 2 };
const spread = [
  { key: 'p1', x: 120, y: 120, text: '蕭美琴', distance: 30, markerSize: 6 },
  { key: 'p2', x: 400, y: 240, text: '阿明', distance: 90, markerSize: 6 },
  { key: 'p3', x: 600, y: 320, text: 'PlayerTwo', distance: 140, markerSize: 6 },
];
const spreadPlaced = presence.placePlayerLabels(spread, {
  width: canvas.width,
  height: canvas.height,
  fontSize: canvas.fontSize,
  maxLabels: presence.maxPlayerLabels(1280),
  margin: canvas.margin,
});
assert.equal(spreadPlaced.length, 3);
for (const placement of spreadPlaced) {
  assert.ok(placement.x >= canvas.margin);
  assert.ok(placement.y >= canvas.margin);
  assert.ok(placement.x + placement.w <= canvas.width - canvas.margin);
  assert.ok(placement.y + placement.h <= canvas.height - canvas.margin);
}
for (let left = 0; left < spreadPlaced.length; left += 1)
  for (let right = left + 1; right < spreadPlaced.length; right += 1)
    assert.equal(
      presence.overlaps(spreadPlaced[left], spreadPlaced[right]),
      false,
      'placed labels must not overlap',
    );

// Nearer players win when the label budget is exceeded.
const dense = Array.from({ length: 6 }, (_, index) => ({
  key: `d${index}`,
  x: 300 + index,
  y: 200 + index,
  text: `玩家${index}`,
  distance: index,
  markerSize: 6,
}));
const densePlaced = presence.placePlayerLabels(dense, {
  width: 390,
  height: 240,
  fontSize: 10,
  maxLabels: presence.maxPlayerLabels(390),
  margin: 2,
});
assert.equal(densePlaced.length, 3);
assert.deepEqual(
  densePlaced.map((entry) => entry.key),
  ['d0', 'd1', 'd2'],
  'closest players keep their names in high density',
);

// Impossible placements never escape the canvas and are dropped instead.
const cornered = [
  { key: 'c1', x: 1, y: 1, text: 'AAAAAA', distance: 1, markerSize: 6 },
  { key: 'c2', x: 1, y: 1, text: 'BBBBBB', distance: 2, markerSize: 6 },
];
const cornerPlaced = presence.placePlayerLabels(cornered, {
  width: 40,
  height: 20,
  fontSize: 12,
  maxLabels: 8,
  margin: 2,
});
for (const placement of cornerPlaced) {
  assert.ok(placement.x >= 2 && placement.y >= 2);
  assert.ok(placement.x + placement.w <= 38);
  assert.ok(placement.y + placement.h <= 18);
}

// --- Task C: refresh cadence from the single observation authority ----------
const combatInterval = OBSERVATION_POLICY.interests.COMBAT_PAGE;
assert.equal(combatInterval.statusExportMs, 300);
assert.equal(combatInterval.eventPollMs, 300);
assert.equal(combatInterval.statePollMs, 5000);
// Controller export -> event poll -> 30ms paint throttle, worst-case budget.
const endToEndDisplayDelayMs =
  combatInterval.statusExportMs + combatInterval.eventPollMs + 30;

// --- Static wiring: privacy and no fake freshness ---------------------------
const app = await readFile(
  resolve(root, 'ops/ro-stack/dashboard/app.js'),
  'utf8',
);
const html = await readFile(
  resolve(root, 'ops/ro-stack/dashboard/index.html'),
  'utf8',
);
assert.match(html, /id="mapFreshness"/);
assert.match(html, /minimap-presence\.js/);
assert.match(app, /noteMinimapFreshness/);
assert.match(app, /renderMinimapFreshness/);
assert.match(app, /presence\.placePlayerLabels/);
assert.match(app, /player\.name/);
assert.doesNotMatch(app, /fillText\(\s*(?:player|actor)\.(?:id|aid|cid|account)/i);
assert.doesNotMatch(app, /player\.account/);
assert.match(app, /combatObserved/);
assert.match(app, /playerStaleThresholdMs/);

console.log(
  JSON.stringify(
    {
      result: 'MINIMAP_REALTIME_PRESENCE_UNIT_PASS',
      cases: {
        freshnessAgeFromAuthoritativeTimestamp: true,
        freshnessFormattingMsAndSeconds: true,
        freshnessStaleClassification: true,
        playerStaleThresholdByStatusInterval: true,
        boundedLabelPlacement: true,
        densityKeepsClosestNames: true,
        labelBoundsEnforced: true,
        privacyNoInternalIds: true,
        cadenceBudgetWired: true,
      },
      currentRefreshInterval: {
        statusExportMs: combatInterval.statusExportMs,
        eventPollMs: combatInterval.eventPollMs,
        statePollMs: combatInterval.statePollMs,
      },
      pipelineDisplayBudgetMs: endToEndDisplayDelayMs,
      liveTwoPlayerAcceptance: 'REQUIRES_LIVE_SESSION',
    },
    null,
    2,
  ),
);
