import assert from 'node:assert/strict';
import fs from 'node:fs';
import {runInNewContext} from 'node:vm';
import { playerPageSource } from './lib/player-page-source.mjs';

const app = playerPageSource();
const css = fs.readFileSync('ops/ro-stack/dashboard/styles.css', 'utf8');
const mapInfo = JSON.parse(fs.readFileSync('public/ro/data/map-info.json', 'utf8'));
const registry = JSON.parse(
  fs.readFileSync(
    'ops/ro-stack/persistent-agent/standard-farm-map-release-registry.json',
    'utf8',
  ),
);

assert.match(app, /const farmSelectionAvailable = farmMapSelectionAvailable\(mapId, summary\)/);
const renderStart = app.indexOf('function renderWorldMapNodes(');
const renderEnd = app.indexOf('\nfunction setSelectedWorldMap(', renderStart);
assert.ok(renderStart > 0 && renderEnd > renderStart);
const renderer = app.slice(renderStart, renderEnd);
assert.match(renderer, /const view = farmMapAvailabilityData\?\.worldMap/);
assert.match(renderer, /\$\('#worldMapCanvas'\)\.onclick = null/);
assert.match(renderer, /RainbowWorldMap\.mount\(\{view, config: RainbowWorldMapConfig/);
assert.match(renderer, /select: id => view\.maps\[id\]\?\.category === 'TOWN'\s+\? selectTownWorldMap\(id\) : selectWorldMap\(id\)/);
// Execute the shipped grid: absent/hidden maps cannot become selectable cells.
const grid = runInNewContext(fs.readFileSync('ops/ro-stack/dashboard/world-map-grid.js', 'utf8')
  + '; RainbowWorldMap.grid');
const model = grid({maps: {prt_fild07: {}, prontera: {}, jor_back1: {}}, regions: [
  {regionId: 'field', mapId: 'prt_fild07', name: 'Field', mapIds: ['prt_fild07', 'missing', 'jor_back1']},
  {regionId: 'town', mapId: 'prontera', name: 'Town', mapIds: ['prontera']},
]}, {placements: {west: {col: 0, row: 0}}, rootByRegion: {},
  membership: {prt_fild07: 'west', prontera: 'west'}, parents: {}});
assert.deepEqual(Array.from(model.cells[0].mapIds), ['prt_fild07', 'prontera']);
assert.equal(model.cells.length, 1);
assert.equal(model.unmapped.length, 0);
assert.doesNotMatch(app, /PRODUCT RULE: every known map is visible and selectable/);
assert.match(css, /\.world-map-region\.fogged[\s\S]*filter: grayscale\(1\) brightness\(0\.42\)/);

const farmableIds = Object.entries(mapInfo.maps)
  .filter(([, summary]) => summary.farmSelectionAvailable === true)
  .map(([mapId]) => mapId);
// The historical release count is a regression baseline, not an M1 allowlist.
assert.ok(farmableIds.length > 136);
assert.equal(
  registry.maps.filter((row) => row.farmSelectionAvailable).length,
  136,
);
assert.ok(farmableIds.includes('mjolnir_07'));
assert.ok(farmableIds.includes('moc_fild01'));
assert.ok(farmableIds.includes('prt_fild07'));
assert.ok(farmableIds.includes('mjo_dun01'));
assert.ok(!farmableIds.includes('prontera'));
assert.ok(!farmableIds.includes('moc_fild20'));
assert.ok(farmableIds.includes('iz_dun02'));
assert.ok(mapInfo.worldMap.regions.some((region) => region.mapId === 'prontera'));
assert.equal(mapInfo.worldMap.regions.filter((region) => region.labelKind === 'red').length, 29);
assert.equal(mapInfo.worldMap.regions.flatMap((region) => region.mapIds)
  .every((mapId) => Boolean(mapInfo.maps[mapId])), true);

console.log('WORLD_MAP_INSPECTION_AND_FARM_ELIGIBILITY_PASS');
