import { readFile } from 'node:fs/promises';

import {
  LIVE_POSITION_KEYS,
  OBSERVATION_POLICY,
  projectLivePosition,
} from '../ops/ro-stack/web-observation.mjs';

const fail = (message) => {
  throw new Error(message);
};
const assert = (condition, message) => {
  if (!condition) fail(message);
};

const [appSource, dashboardSource, observationSource] = await Promise.all([
  readFile('ops/ro-stack/dashboard/app.js', 'utf8'),
  readFile('ops/ro-stack/dashboard.mjs', 'utf8'),
  readFile('ops/ro-stack/web-observation.mjs', 'utf8'),
]);

// 1. Position projection only returns required fields.
const freshSnapshot = {
  available: true,
  fresh: true,
  map: 'pay_dun00',
  x: 130,
  y: 124,
  revision: 44,
  freshness: { ageMs: 120, authoritativeAt: 1789000000000, maxAgeMs: 15000 },
  statusIntervalMs: 1000,
  hp: 999,
  inventory: [{ itemId: 501 }],
  quests: [{ questId: 1 }],
  supplyItemId: 501,
};
const projected = projectLivePosition(freshSnapshot, { characterId: 150056 });
assert(
  JSON.stringify(Object.keys(projected).sort()) ===
    JSON.stringify([...LIVE_POSITION_KEYS].sort()),
  'position projection key set drifted',
);
for (const forbidden of [
  'hp',
  'inventory',
  'quests',
  'supplyItemId',
  'skills',
  'equipment',
  'monsters',
  'players',
])
  assert(!(forbidden in projected), `position projection leaked ${forbidden}`);
assert(projected.map === 'pay_dun00' && projected.x === 130 && projected.y === 124, 'position values lost');
assert(projected.characterId === 150056, 'position characterId lost');
assert(projected.updatedAt === 1789000000000, 'position updatedAt lost');

const empty = projectLivePosition(null, { characterId: 150056 });
assert(empty.available === false && empty.map === null && empty.x === null, 'unavailable projection wrong');
assert(
  JSON.stringify(Object.keys(empty).sort()) ===
    JSON.stringify([...LIVE_POSITION_KEYS].sort()),
  'unavailable projection key set drifted',
);
const stale = projectLivePosition({ available: true, fresh: false, map: 'x', x: 1, y: 1 });
assert(stale.available === false, 'stale projection must not be marked available');

// 3/4/5/6. Interest model: visible live cadence, hidden unsubscribed, background throttled, disconnected zero.
const interests = OBSERVATION_POLICY.interests;
assert(interests.COMBAT_PAGE.positionPollMs > 0, 'COMBAT_PAGE position cadence must be active');
assert(
  interests.COMBAT_PAGE.positionPollMs <= 1000,
  'COMBAT_PAGE position cadence must target the authoritative ~500ms class',
);
for (const interest of ['QUEST_PAGE', 'INVENTORY_PAGE', 'SOCIAL_PAGE', 'OTHER_GAME_PAGE', 'IDLE_PAGE'])
  assert(interests[interest].positionPollMs === 0, `${interest} must not poll position`);
assert(interests.NO_WEB.positionPollMs === 0, 'NO_WEB must not poll position');
assert(interests.HIDDEN.positionPollMs > 0, 'HIDDEN keeps a throttled heartbeat');
assert(
  interests.HIDDEN.positionPollMs >= interests.COMBAT_PAGE.positionPollMs * 2,
  'HIDDEN cadence must be materially slower than visible',
);

// 2. Unchanged revision must not trigger an unnecessary render.
assert(
  /function positionSampleUnchanged\(position\)/.test(appSource),
  'client must short-circuit unchanged position samples',
);
assert(
  /if \(positionSampleUnchanged\(position\)\) return;/.test(appSource),
  'client must skip the render when the sample is unchanged',
);

// Client wiring: interest-aware scheduling + restart on interest change.
assert(/function positionPollInterval\(/.test(appSource), 'client position interval helper missing');
assert(
  /positionTimer = setTimeout\(\(\) => void pollLivePosition\(\), interval\)/.test(appSource),
  'client position loop must reschedule on its own cadence',
);
assert(
  /function restartPositionPolling\(\)[\s\S]{0,240}positionPollInterval\(\)/.test(appSource),
  'client must unsubscribe when the interest cadence is zero',
);
assert(
  /function restartStatePolling\(\{ immediate = false \} = \{\}\) \{\s*restartPositionPolling\(\);/.test(appSource),
  'position polling must ride the existing interest restart path',
);
assert(
  /minimapPositionTimer|positionTimer/.test(appSource) && /monotonic|MONOTONIC POSITION/i.test(appSource),
  'client must carry the monotonic position guard',
);

// Server route: exactly one authoritative read, no gameplay fan-out.
assert(/url\.pathname === '\/api\/live-position'/.test(dashboardSource), 'position route missing');
const routeStart = dashboardSource.indexOf("url.pathname === '/api/live-position'");
assert(routeStart > 0, 'position route anchor missing');
const routeBody = dashboardSource.slice(routeStart, routeStart + 900);
assert(
  /readPersistentAgentLiveStatusView\(characterId\)/.test(routeBody),
  'position route must read the authoritative live-status row',
);
assert(
  !/readServerAgentReadModel|readServerAgentDialog|readNativeCombatLog|persistent_agent_live_inventory|persistent_agent_live_quest|readCharacterControllerStatus/.test(
    routeBody,
  ),
  'position route must not fan out to gameplay reads',
);
assert(!/openkore|status\.json/i.test(routeBody), 'position route must not touch OpenKore');

// 7-11. DO_NOT_TOUCH: the position projection must not import gameplay subsystems.
for (const forbidden of [
  'inventory',
  'equipment',
  'farm stats',
  'combat log',
  'quest',
  'supply',
])
  assert(
    !new RegExp(forbidden, 'i').test(
      observationSource.slice(
        observationSource.indexOf('export function projectLivePosition'),
        observationSource.indexOf('export function publicObservationPolicy'),
      ),
    ),
    `position projection must not include ${forbidden}`,
  );
const positionClientRegion = appSource.slice(
  appSource.indexOf('function positionPollInterval('),
  appSource.indexOf('function restartStatePolling('),
);
assert(positionClientRegion.length > 0, 'client position region missing');
assert(!/openkore/i.test(positionClientRegion), 'client position path must not reference OpenKore');

// 12. OpenKore must remain a non-dependency of this path.
assert(!/openkore/i.test(routeBody), 'position route must not reference OpenKore');

// LIVE PROBE (bounded): the endpoint shape and single-request latency.
const origin = process.env.RO_DEMO_ORIGIN ?? 'http://127.0.0.1:8788';
const fixturePath = process.env.RO_CREDENTIALS ?? '.local/ro-stack/multiplayer-test-v2-credentials.json';
let liveProbe = { skipped: true, reason: 'credentials unavailable' };
try {
  const fixture = JSON.parse(await readFile(fixturePath, 'utf8'));
  const login = await fetch(`${origin}/api/account`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'gate2_02', password: fixture.password, sex: 'F' }),
  });
  if (login.ok) {
    const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
    const samples = [];
    let shape = null;
    for (let index = 0; index < 10; index += 1) {
      const startedAt = performance.now();
      const response = await fetch(`${origin}/api/live-position?characterId=150022`, {
        headers: { cookie },
      });
      samples.push(Math.round(performance.now() - startedAt));
      if (response.ok) {
        const body = await response.json();
        shape = JSON.stringify(Object.keys(body).sort());
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const sorted = [...samples].sort((left, right) => left - right);
    liveProbe = {
      skipped: false,
      samples,
      p50: sorted[Math.floor(sorted.length * 0.5)],
      p95: sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)],
      shapeMatches: shape === JSON.stringify([...LIVE_POSITION_KEYS].sort()),
    };
  } else {
    liveProbe = { skipped: true, reason: `login ${login.status}` };
  }
} catch (error) {
  liveProbe = { skipped: true, reason: String(error.message ?? error) };
}
if (!liveProbe.skipped)
  assert(liveProbe.shapeMatches, 'live position endpoint shape drifted');

console.log(
  JSON.stringify(
    {
      result: 'MINIMAP_POSITION_PROJECTION_PASS',
      projectionKeys: LIVE_POSITION_KEYS,
      interestCadence: Object.fromEntries(
        Object.entries(interests).map(([interest, policy]) => [
          interest,
          policy.positionPollMs,
        ]),
      ),
      liveProbe,
    },
    null,
    2,
  ),
);
