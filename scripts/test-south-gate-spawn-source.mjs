// G8L-108 South Gate spawn proof against canonical rAthena source and map data. Read-only.
// Usage: node scripts/test-south-gate-spawn-source.mjs --native-root <ghost-island-rathena> [--json]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {inflateSync} from 'node:zlib';
import {SOUTH_GATE_SPAWN, SOUTH_GATE_WARP_SOURCE, SOUTH_GATE_SAVE_POINT, SOUTH_GATE_SAVE_SOURCE, WALKABLE_GAT,
  parseMapCache, parseWarps, insideWarpTrigger}
  from '../ops/ro-stack/persistent-agent/south-gate-spawn.mjs';
const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const native = path.resolve(arg('--native-root') ?? process.env.G108_NATIVE_ROOT ?? '');
assert.ok(fs.existsSync(path.join(native, 'src/map/map.cpp')), 'canonical Native root required (--native-root)');
assert.ok(!/ghost-island-production/i.test(native), 'Production is not source authority');
const read = rel => fs.readFileSync(path.join(native, rel), 'utf8');
const {map, x, y} = SOUTH_GATE_SPAWN, evidence = {spawn: SOUTH_GATE_SPAWN, checks: []};
let n = 0; const check = (name, fn) => { fn(); n++; evidence.checks.push(name); console.log('PASS', name); };

check('South Gate warp in canonical source lands on the spawn tile', () => {
  const warps = parseWarps(read(SOUTH_GATE_WARP_SOURCE.file));
  const gate = warps.find(w => w.name === SOUTH_GATE_WARP_SOURCE.name);
  assert.deepEqual([gate.map, gate.x, gate.y], ['prontera', 156, 22]);
  assert.deepEqual([gate.dest, gate.dx, gate.dy], [map, x, y]);
  evidence.warp = {file: SOUTH_GATE_WARP_SOURCE.file, line: read(SOUTH_GATE_WARP_SOURCE.file).split(/\r?\n/).findIndex(l => l.includes('\t' + gate.name + '\t')) + 1};
});
check('Renewal loads that warp file (npc/re/scripts_main.conf -> npc/scripts_warps.conf)', () => {
  assert.match(read('npc/re/scripts_main.conf'), /^import: npc\/scripts_warps\.conf/m);
  assert.match(read('npc/scripts_warps.conf'), /^npc: npc\/warps\/cities\/prontera\.txt/m);
  assert.doesNotMatch(read('npc/re/warps/cities/prontera.txt'), new RegExp('\\t' + SOUTH_GATE_WARP_SOURCE.name + '\\t'));
});
check('map_gat2cell walkable set matches Native map.cpp', () => {
  const body = read('src/map/map.cpp').split('map_gat2cell(int32 gat)')[1].split('return cell;')[0];
  const walk = [...body.matchAll(/case (\d+): cell\.walkable = (\d)/g)].filter(m => m[2] === '1').map(m => +m[1]);
  assert.deepEqual(walk, [...WALKABLE_GAT]);
});
check('spawn tile and its eight neighbours are walkable in db/re/map_cache.dat', () => {
  const cache = parseMapCache(fs.readFileSync(path.join(native, 'db/re/map_cache.dat')));
  const field = cache.get(map); assert.ok(field, map + ' in Renewal map cache');
  const cells = inflateSync(field.compressed); assert.equal(cells.length, field.width * field.height);
  const gat = (cx, cy) => cells[cx + cy * field.width];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++)
    assert.ok(WALKABLE_GAT.has(gat(x + dx, y + dy)), `gat ${gat(x + dx, y + dy)} at ${x + dx},${y + dy}`);
  evidence.mapSize = [field.width, field.height]; evidence.gat = gat(x, y);
});
check('spawn tile is outside every warp trigger on the field (no instant return to town)', () => {
  const warps = ['npc/re/warps/fields/prontera_fild.txt', 'npc/warps/fields/prontera_fild.txt']
    .filter(f => fs.existsSync(path.join(native, f))).flatMap(f => parseWarps(read(f))).filter(w => w.map === map);
  assert.ok(warps.length > 0);
  for (const w of warps) assert.equal(insideWarpTrigger(w, x, y), false, w.name);
  evidence.nearestWarp = warps.map(w => ({name: w.name, x: w.x, y: w.y, spanX: w.spanX, spanY: w.spanY,
    distance: Math.max(Math.abs(w.x - x) - w.spanX, Math.abs(w.y - y) - w.spanY)})).sort((a, b) => a.distance - b.distance)[0];
});
check('field is not a town and has authoritative monster spawns', () => {
  for (const f of ['npc/mapflag/town.txt', 'npc/re/mapflag/town.txt'])
    if (fs.existsSync(path.join(native, f))) assert.doesNotMatch(read(f), new RegExp('^' + map + '\\tmapflag\\ttown', 'm'));
  const mobs = read('npc/re/mobs/fields/prontera.txt').split(/\r?\n/).filter(l => l.startsWith(map + ',') && /\tmonster\t/.test(l));
  assert.ok(mobs.length >= 3); evidence.monsterLines = mobs.length;
});
check('project farm registry admits the field as a player farm map', () => {
  const registry = JSON.parse(fs.readFileSync(new URL('../ops/ro-stack/persistent-agent/standard-farm-map-release-registry.json', import.meta.url)));
  const row = (registry.maps ?? registry.entries ?? []).find(r => r.map === map);
  assert.equal(row?.farmable, true); assert.equal(row?.farmSelectionAvailable, true);
  assert.equal(row?.researchStatus, 'PROVEN_STANDARD_EXECUTION'); assert.equal(row?.transportRequirement, 'PORTAL');
});
check('save point is the canonical South Gate Kafra savepoint, loaded in Renewal, in a town', () => {
  const kafras = read(SOUTH_GATE_SAVE_SOURCE.file), p = SOUTH_GATE_SAVE_POINT;
  const block = kafras.split(/\r?\n(?=\S)/).find(b => b.includes('::' + SOUTH_GATE_SAVE_SOURCE.npc + '\t'));
  assert.ok(block, SOUTH_GATE_SAVE_SOURCE.npc);
  assert.match(block, new RegExp(`savepoint "${p.map}",${p.x},${p.y}`));
  assert.match(read('npc/re/scripts_main.conf'), /^import: npc\/scripts_athena\.conf/m);
  assert.match(read('npc/scripts_athena.conf'), /^npc: npc\/kafras\/kafras\.txt/m);
  assert.match(read('npc/mapflag/town.txt'), new RegExp('^' + p.map + '\\tmapflag\\ttown', 'm'));
  evidence.savePoint = {...p, npc: SOUTH_GATE_SAVE_SOURCE.npc, file: SOUTH_GATE_SAVE_SOURCE.file};
});
if (process.argv.includes('--json')) console.log(JSON.stringify(evidence, null, 2));
console.log(`SOUTH_GATE_SPAWN PASS checks=${n} ${map} ${x},${y}`);
