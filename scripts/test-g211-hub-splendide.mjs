// G8L-211 hub-splendide (user 12/06): the World Tree hub g8l_hub is the original splendide under its own name.
// Native: tools/shared-service-hub/hub.json geometry original_map_copy (build.py copies rAthena's splendide cells, the mapcache tool's
// "add a map under a new name", rAthena doc/map_cache.txt). Client: a copy map reads the original's files by resnametable.txt rows
// (Legacy MapLoader.js:292-296, DBManager.js:591-597), so g8l_hub.rsw/gnd/gat and the minimap bmp are splendide's and no offset exists.
// Usage: node scripts/test-g211-hub-splendide.mjs [--native-root <ghost-island-rathena>]  (or G108_NATIVE_ROOT)
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BORROWED_MAPS, borrowedAliases, packWalkable } from './lib/odin-rbl-closure.mjs';
import { NATIVE_HOW, nativeRoot, skipMissing } from './lib/native-root.mjs';
import { parseMapCacheFile, rawCells } from './gen-odin-map-cells.mjs';
import { SOUTH_GATE_SAVE_POINT } from '../ops/ro-stack/persistent-agent/south-gate-spawn.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const repo = resolve(import.meta.dirname, '..');
if (!nativeRoot()) skipMissing('Native 原始碼', NATIVE_HOW);
const native = resolve(nativeRoot());
assert.ok(existsSync(join(native, 'tools/shared-service-hub/hub.json')), 'canonical Native root required (--native-root or G108_NATIVE_ROOT)');
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const hubCache = join(native, 'db/import/map_cache.dat');
if (!existsSync(hubCache) || !parseMapCacheFile(readFileSync(hubCache)).some(entry => entry.name === 'g8l_hub'))
  skipMissing('Native 的 db/import/map_cache.dat 沒有 g8l_hub', '用 tools/shared-service-hub/build.py 產生');
let n = 0;
const check = (name, fn) => { fn(); n++; console.log('PASS', name); };

const hub = json(join(native, 'tools/shared-service-hub/hub.json'));
// rAthena map_gat2cell: 1 and 5 are walls; every other gat value is walkable (path.cpp / map.cpp).
const walkableGat = value => value !== 1 && value !== 5;
const cacheEntry = (rel, name) => parseMapCacheFile(readFileSync(join(native, rel))).find(entry => entry.name === name);

check('g8l_hub borrows splendide whole: aliases name splendide, no shift', () => {
  assert.deepEqual(BORROWED_MAPS, { g8l_hub: { as: 'splendide' } });
  assert.deepEqual(borrowedAliases(['g8l_hub', 'prontera']), { 'g8l_hub.rsw': 'splendide.rsw', 'g8l_hub.gnd': 'splendide.gnd', 'g8l_hub.gat': 'splendide.gat' });
  assert.equal(hub.geometry.kind, 'original_map_copy');
  assert.equal(hub.geometry.source, BORROWED_MAPS.g8l_hub.as);
  const record = json(join(repo, 'docs/project-control/odin-rbl-v1-private-assets.json'));
  assert.equal(record.world.aliases['g8l_hub.gat'], 'splendide.gat');
  assert.equal(record.world.shifts, undefined, 'the hub-jawaii window shift is retired');
  for (const file of ['ops/ro-stack/dashboard/odin-rbl-stage.mjs', 'ops/ro-stack/dashboard/odin-rbl-feed.mjs', 'ops/ro-stack/dashboard/app.js', 'scripts/lib/odin-rbl-assets.mjs']) {
    assert.doesNotMatch(readFileSync(join(repo, file), 'latin1'), /mapShift|shiftEvent/, file);
  }
});

check('g8l_hub cell pack is splendide cell for cell (Native cache)', () => {
  const hubEntry = cacheEntry('db/import/map_cache.dat', 'g8l_hub');
  const source = cacheEntry('db/re/map_cache.dat', 'splendide') ?? cacheEntry('db/map_cache.dat', 'splendide');
  assert.ok(hubEntry && source, 'g8l_hub in db/import and splendide in db/re or db/map_cache');
  assert.deepEqual([hubEntry.width, hubEntry.height], [400, 400]);
  assert.ok(rawCells(hubEntry).equals(rawCells(source)), 'g8l_hub gat == splendide gat');
  const pack = packWalkable(readFileSync(join(repo, 'public/ro/data/odin-map-cells/g8l_hub.bin')));
  const raw = rawCells(source);
  assert.deepEqual([pack.width, pack.height], [400, 400]);
  let walkable = 0, differ = 0;
  for (let y = 0; y < 400; y++) for (let x = 0; x < 400; x++) {
    const expected = walkableGat(raw[x + y * 400]);
    walkable += expected ? 1 : 0;
    if (pack.walkable(x, y) !== expected) differ++;
  }
  assert.equal(walkable, 61722);
  assert.equal(differ, 0);
});

check('the minimap is the client splendide.bmp; the World Tree drawn minimap is retired', () => {
  const entries = json(join(repo, 'public/ro/client/minimaps/manifest.json')).entries;
  const row = entries.find(entry => entry.map === 'g8l_hub');
  assert.equal(row.sourceAsset, 'data/texture/유저인터페이스/map/splendide.bmp');
  assert.equal(row.availability, 'AVAILABLE');
  const dashboard = join(repo, 'ops/ro-stack/dashboard');
  assert.deepEqual(readdirSync(dashboard).filter(name => /^world-tree-(minimap|frame|v3b)/.test(name)), []);
  assert.doesNotMatch(readFileSync(join(dashboard, 'index.html'), 'utf8'), /world-tree-minimap|world-tree-frame/);
  assert.doesNotMatch(playerPageSource(), /roWorldTreeMinimap/);
});

check('Web hub constants are Native hub.json (arrival, services, save point)', () => {
  const { x, y } = hub.arrival;
  assert.deepEqual([x, y], [200, 170]);
  assert.deepEqual(SOUTH_GATE_SAVE_POINT, { map: 'g8l_hub', x, y });
  const services = join(repo, 'ops/ro-stack/world-tree-services/services');
  const byNpc = new Map(hub.services.map(service => [service.npc, service]));
  const files = readdirSync(services).filter(name => name.endsWith('.json'));
  assert.equal(files.length, hub.services.length);
  for (const name of files) {
    const service = json(join(services, name)), want = byNpc.get(service.npcId);
    assert.ok(want, name);
    assert.deepEqual(service.position, { x: want.x, y: want.y, approachX: want.approachX, approachY: want.approachY }, name);
  }
  const projection = readFileSync(join(repo, 'ops/ro-stack/persistent-agent/player-world-map-projection.mjs'), 'utf8');
  assert.match(projection, new RegExp(`landing: \\{ x: ${x}, y: ${y}, source: 'world-tree:g8l_hub' \\}`));
  const dashboard = readFileSync(join(repo, 'ops/ro-stack/dashboard.mjs'), 'utf8');
  assert.match(projection, new RegExp(`savedMap === 'g8l_hub' && Number\\(savedX\\) === ${x} && Number\\(savedY\\) === ${y}`));
  // dashboard.mjs death-hub legs (Native persistent_agent_journey.cpp death_hub_services)
  for (const npc of ['MERCHANT', 'KAFRA']) {
    const { approachX, approachY } = hub.services.find(service => service.kind === npc);
    assert.match(dashboard, new RegExp(`buildTerminalRoute\\(graph, 'g8l_hub', 'g8l_hub', ${approachX}, ${approachY}\\)`), npc);
  }
});

console.log(`HUB_SPLENDIDE_WEB_TEST_PASS checks=${n}`);
