// G8L-258 South Gate random spawn contract against canonical rAthena source and map data. Read-only.
// Source evidence only; live landing coordinates and Auto Farm require postdeploy Browser acceptance.
// Usage: node scripts/test-south-gate-spawn-source.mjs --native-root <ghost-island-rathena> [--json]
import { expandNativeSource } from './lib/pa-source.mjs';
import { readNativePaSources, nativeFunctionSource, normalizePaSources } from './lib/pa-source.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {inflateSync} from 'node:zlib';
import {SOUTH_GATE_SPAWN, SOUTH_GATE_SAVE_POINT, SOUTH_GATE_SAVE_SOURCE, WALKABLE_GAT, parseMapCache}
  from '../ops/ro-stack/persistent-agent/south-gate-spawn.mjs';
const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const native = path.resolve(arg('--native-root') ?? process.env.G108_NATIVE_ROOT ?? '');
assert.ok(fs.existsSync(path.join(native, 'src/map/map.cpp')), 'canonical Native root required (--native-root)');
assert.ok(!/ghost-island-production/i.test(native), 'Production is not source authority');
const read = rel => fs.readFileSync(path.join(native, rel), 'utf8');
const {map, x, y} = SOUTH_GATE_SPAWN, evidence = {scope: 'SOURCE_CONTRACT_ONLY', liveAcceptance: 'NOT_RUN',
  spawn: SOUTH_GATE_SPAWN, checks: [], nativeSources: []};
let n = 0; const check = (name, fn) => { fn(); n++; evidence.checks.push(name); console.log('PASS', name); };
const functionSource = (file, signature, root = native) => {
  let text = fs.readFileSync(path.join(root, file), 'utf8'), anchor = signature;
  if (/^src\/map\/persistent_agent[^/]*\.(?:cpp|inc|hpp)$/.test(file)) {
    const sources = readNativePaSources(root);
    const definition = nativeFunctionSource([...sources.values()].join('\n'), signature);
    [file, text] = [...sources].find(([, source]) => source.includes(definition));
    anchor = definition.replace(/\r\n/g, '\n');
  }
  const source = expandNativeSource(text, root, file).replace(/\r\n/g, '\n'), start = source.indexOf(anchor);
  const end = source.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start, `${file}: ${signature} not found`);
  evidence.nativeSources.push({file, line: source.slice(0, start).split('\n').length, signature});
  return source.slice(start, end + 2);
};

check('new character coordinates delegate South Gate cell selection to Native', () => {
  assert.deepEqual(SOUTH_GATE_SPAWN, {map: 'prt_fild08', x: 0, y: 0});
});
check('PA loads the character through server-owned chrif authentication', () => {
  const load = functionSource('src/map/persistent_agent.cpp', 'bool request_load(');
  assert.match(load, /pc_setnewpc\(sd, record\.account_id, record\.char_id,[\s\S]*?chrif_authreq_server_owned\(sd\)/);
  const auth = functionSource('src/map/chrif.cpp', 'bool chrif_authreq_server_owned(');
  assert.match(auth, /WFIFOB\(char_fd,19\) = SERVER_OWNED_AUTH_FLAG/);
  assert.match(auth, /return chrif_sd_to_auth\(sd, ST_LOGIN\)/);
});
check('chrif passes authoritative character status to pc_authok before PA completion', () => {
  const auth = functionSource('src/map/chrif.cpp', 'void chrif_authok(');
  assert.match(auth, /status = \(struct mmo_charstatus\*\)RFIFOP\(fd,25\)/);
  assert.match(auth, /if \(pc_authok\(sd, login_id2, expiration_time, group_id, status, changing_mapservers\)\)\s*\{\s*persistent_agent_on_auth_complete\(sd\)/);
});
check('pc_authok restores last_point through pc_setpos', () => {
  const auth = functionSource('src/map/pc.cpp', 'bool pc_authok(');
  assert.match(auth, /memcpy\(&sd->status, st, sizeof\(\*st\)\)/);
  assert.match(auth, /pc_setpos\(\s*sd,\s*mapindex_name2id\(\s*sd->status\.last_point\.map\s*\),\s*sd->status\.last_point\.x,\s*sd->status\.last_point\.y,\s*CLR_OUTSIGHT\s*\)/);
});
check('pc_setpos handles 0,0 with Native random walkability and conditional portal checks', () => {
  const setpos = functionSource('src/map/pc.cpp', 'enum e_setpos pc_setpos(');
  assert.match(setpos, /if\( x == 0 && y == 0 \)\s*\{[^\n]*\n\s*int32 c=0;\s*do\s*\{\s*x = rnd\(\)%\(mapdata->xs-2\)\+1;\s*y = rnd\(\)%\(mapdata->ys-2\)\+1;[\s\S]*?\} while\(map_getcell\(m,x,y,CELL_CHKNOPASS\) \|\| \(!battle_config\.teleport_on_portal && npc_check_areanpc\(1,m,x,y,1\)\)\);/);
  assert.match(setpos, /sd->x = sd->ud\.to_x = x;\s*sd->y = sd->ud\.to_y = y;/);
});
check('map_gat2cell walkable set matches Native map.cpp', () => {
  const body = read('src/map/map.cpp').split('map_gat2cell(int32 gat)')[1].split('return cell;')[0];
  const walk = [...body.matchAll(/case (\d+): cell\.walkable = (\d)/g)].filter(m => m[2] === '1').map(m => +m[1]);
  assert.deepEqual(walk, [...WALKABLE_GAT]);
});
check('South Gate has multiple walkable interior cells in db/re/map_cache.dat', () => {
  const cache = parseMapCache(fs.readFileSync(path.join(native, 'db/re/map_cache.dat')));
  const field = cache.get(map); assert.ok(field, map + ' in Renewal map cache');
  const cells = inflateSync(field.compressed); assert.equal(cells.length, field.width * field.height);
  let walkableCells = 0;
  for (let cy = 1; cy < field.height - 1; cy++) for (let cx = 1; cx < field.width - 1; cx++)
    if (WALKABLE_GAT.has(cells[cx + cy * field.width])) walkableCells++;
  assert.ok(walkableCells > 1, 'South Gate needs multiple walkable cells');
  evidence.mapSize = [field.width, field.height]; evidence.walkableInteriorCells = walkableCells;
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
check('save point matches the fixed Native Hub endpoint', () => {
  const hub = read(SOUTH_GATE_SAVE_SOURCE.file), p = SOUTH_GATE_SAVE_POINT;
  assert.deepEqual(p, {map: 'g8l_hub', x: 200, y: 170});
  assert.match(hub, /map_name = "g8l_hub"/);
  assert.match(hub, /arrival_x = 200, arrival_y = 170/);
  evidence.savePoint = {...p, file: SOUTH_GATE_SAVE_SOURCE.file};
});
const withPaFixture = fn => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'south-gate-source-'));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
    fs.writeFileSync(path.join(root, file), text);
  };
  try { fn(root, write); } finally { fs.rmSync(root, {recursive: true, force: true}); }
};
check('PA definition selection survives an earlier same-signature prototype', () => {
  for (const newline of ['\n', '\r\n']) withPaFixture((root, write) => {
    const main = 'src/map/persistent_agent.cpp', owner = 'src/map/persistent_agent_fixture.cpp';
    const definition = 'bool request_load(int id) {\n  return id > 0;\n}';
    write(main, '// main\n');
    write(owner, ('bool request_load(int id);\nvoid unrelated() {\n}\n' + definition + '\n').replace(/\n/g, newline));
    assert.equal(functionSource(main, 'bool request_load(', root), definition);
    assert.deepEqual(evidence.nativeSources.pop(), {file: owner, line: 4, signature: 'bool request_load('});
  });
});
check('PA reader retains parts not consumed by the logical main', () => withPaFixture((root, write) => {
  const main = 'src/map/persistent_agent.cpp', owner = 'src/map/persistent_agent_fixture.cpp';
  const direct = 'src/map/persistent_agent_part_direct.inc', other = 'src/map/persistent_agent_part_other.inc';
  const nested = 'src/map/persistent_agent_part_nested.inc', orphan = 'src/map/persistent_agent_part_orphan.inc';
  const definition = 'bool request_load(int id) {\n  return id > 0;\n}';
  write(main, '#include "persistent_agent_part_direct.inc"\n');
  write(direct, '#include "persistent_agent_part_nested.inc"\nvoid direct_part() {}\n');
  write(owner, '#include "persistent_agent_part_other.inc"\n');
  write(other, definition + '\n'); write(nested, 'void nested_part() {}\n'); write(orphan, 'void orphan_part() {}\n');
  const git = (...args) => execFileSync('git', ['-C', root, ...args], {encoding: 'utf8', timeout: 30000, windowsHide: true});
  git('init', '-q'); git('config', 'core.autocrlf', 'false'); git('add', 'src');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@invalid', 'commit', '-qm', 'other owner part');
  for (const ref of [null, 'HEAD']) {
    const sources = readNativePaSources(root, ref);
    assert.equal(sources.has(direct), false);
    assert.match(sources.get(main), /void direct_part/);
    for (const file of [other, nested, orphan]) assert.equal(sources.has(file), true, file);
    assert.equal(nativeFunctionSource([...sources.values()].join('\n'), 'bool request_load('), definition);
    if (ref === null) {
      assert.equal(functionSource(main, 'bool request_load(', root), definition);
      assert.deepEqual(evidence.nativeSources.pop(), {file: other, line: 1, signature: 'bool request_load('});
      write(other, 'void worktree_only() {}\n');
    }
  }
  const withoutMain = new Map([[other, definition]]);
  normalizePaSources(withoutMain);
  assert.equal(withoutMain.get(other), definition);
}));
if (process.argv.includes('--json')) console.log(JSON.stringify(evidence, null, 2));
console.log(`SOUTH_GATE_SPAWN PASS checks=${n} ${map} ${x},${y}`);
