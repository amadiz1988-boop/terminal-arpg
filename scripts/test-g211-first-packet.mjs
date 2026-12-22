// G8L-211 hotfix: partial pushes never blank shown values, and every field of a Native full reaches a screen field.
// Fixture: scripts/fixtures/g211-native-full-frames.json (idle = real 3c492a7d wire full; farming = same with farm fields).
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createPushReadModel } from '../ops/ro-stack/dashboard-push-read-model.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const frames = JSON.parse(read('scripts/fixtures/g211-native-full-frames.json'));
const appSource = playerPageSource();

function extract(name) {
  const start = appSource.search(new RegExp(`^function ${name}\\(`, 'm'));
  if (start < 0) return '';
  let depth = 0, i = appSource.indexOf('{', appSource.indexOf(')', start));
  for (; i < appSource.length; i += 1) {
    if (appSource[i] === '{') depth += 1;
    else if (appSource[i] === '}' && (depth -= 1) === 0) break;
  }
  return appSource.slice(start, i + 1);
}
function constant(name) {
  const match = appSource.match(new RegExp(`^const ${name} = .*;$`, 'm'));
  return match ? match[0] : '';
}
const stateDelta = (() => {
  const sandbox = vm.createContext({ setTimeout, clearTimeout, console });
  loadDashboardCore({files: ['state-delta', 'state-delta-view'], autoRequires: false, context: sandbox});
  return sandbox.StateDelta;
})();
// The merge as shipped in app.js + state-delta.js (helpers absent on 095a75d5 are not there; that build must fail).
const context = vm.createContext({ console: { warn() {}, error() {} },
  pushedValueOmitted: stateDelta.pushedValueOmitted ?? (() => false) });
vm.runInContext([
  'const stateDomainForLiveField = new Map();',
  "const characterBaseStatKeys = ['str','agi','vit','int','dex','luk'];",
  'function finiteNumber(value) { return value !== null && value !== "" && Number.isFinite(Number(value)); }',
  'function stateDomainIsFresh() { return true; }',
  'function mergeDomainRevisions(a, b) { return { ...a, ...b }; }',
  ...['mergeProjectedDerived', 'mergePartialCharacter'].map(extract),
  'this.mergeProjectedDerived = mergeProjectedDerived; this.mergePartialCharacter = mergePartialCharacter;',
].join('\n'), context);
context.withoutOmittedFields = stateDelta.withoutOmittedFields ?? ((p, i) => i);
context.logPositionLabel = stateDelta.logPositionLabel ?? null;
// mergeDashboardState's character/derived core (inventory handling is not part of this hotfix).
function merge(previous, incoming) {
  const derived = context.mergeProjectedDerived(previous.derived, incoming.derived, 'push');
  return { ...previous, ...context.withoutOmittedFields(previous, incoming), derived,
    character: context.mergePartialCharacter(previous.character, context.withoutOmittedFields(previous.character, incoming.character), derived) };
}

const shown = () => ({
  kills: 42, baseExpGained: 12345,
  character: { charId: 150151, name: 'G', map: 'prt_fild08', x: 171, y: 233, hp: 900, maxHp: 1000 },
  derived: { map: 'prt_fild08', playerX: 171, playerY: 233, hp: 900, maxHp: 1000, runtimePhase: 'AUTO_FARM' },
});

test('a partial push keeps shown values for omitted/null fields (red on 095a75d5)', () => {
  assert.match(extract('mergeDashboardState'), /withoutOmittedFields\(previous, incoming\)/, 'mergeDashboardState uses the omitted-field guard');
  // The prod entry body before the mirror existed: map null, coordinates 0, counters absent.
  const next = merge(shown(), { partial: true, kills: undefined,
    character: { charId: 150151, map: null, x: 0, y: 0, hp: 880 },
    derived: { map: null, playerX: 0, playerY: 0, hp: 880, baseExpGained: undefined } });
  assert.equal(next.derived.map, 'prt_fild08');
  assert.equal(next.derived.playerX, 171);
  assert.equal(next.derived.playerY, 233);
  assert.equal(next.character.map, 'prt_fild08');
  assert.equal(next.character.x, 171);
  assert.equal(next.kills, 42);
  assert.equal(next.derived.hp, 880, 'a real value still applies');
  assert.equal(next.character.hp, 880);
});

test('a real position change still applies', () => {
  const next = merge(shown(), { character: { charId: 150151, map: 'prt_fild07', x: 5, y: 6 }, derived: { map: 'prt_fild07', playerX: 5, playerY: 6 } });
  assert.deepEqual([next.derived.map, next.derived.playerX, next.derived.playerY], ['prt_fild07', 5, 6]);
});

test('LOG title shows — until a position arrives, never "null (0, 0)"', () => {
  assert.equal(typeof context.logPositionLabel, 'function', 'logPositionLabel exists');
  for (const live of [{}, { map: null, playerX: 0, playerY: 0 }, { map: undefined }, { map: '' }, { map: 'izlude' }, { map: 'izlude', playerX: null, playerY: null }])
    assert.equal(context.logPositionLabel(live, ''), '\u2014');
  assert.equal(context.logPositionLabel({ map: 'prt_fild08', playerX: 171, playerY: 233 }, ''), 'prt_fild08 (171, 233)');
  assert.doesNotMatch(context.logPositionLabel({ map: null, playerX: 0, playerY: 0 }, ''), /null/);
});

// Screen fields read by setCharacter / the counters / the LOG title, and the Native key that feeds each.
const screenFields = (frame) => {
  const f = frame.f;
  return {
    'character.name': f.name, 'derived.jobId': f.job, 'derived.baseLevel': f.lv[0], 'derived.jobLevel': f.lv[1],
    'derived.baseExp': f.exp[0], 'derived.jobExp': f.exp[1], 'derived.baseExpMax': f.nxt[0], 'derived.jobExpMax': f.nxt[1],
    'derived.hp': f.hp[0], 'derived.maxHp': f.hp[1], 'derived.sp': f.sp[0], 'derived.maxSp': f.sp[1],
    'derived.weight': f.weight[0], 'derived.maxWeight': f.weight[1], 'derived.zeny': f.zeny,
    'derived.map': f.map, 'derived.playerX': f.x, 'derived.playerY': f.y, 'derived.runtimePhase': f.phase,
    'derived.str': f.stats.str, 'derived.agi': f.stats.agi, 'derived.vit': f.stats.vit, 'derived.int': f.stats.int,
    'derived.dex': f.stats.dex, 'derived.luk': f.stats.luk, 'derived.statusPoint': f.stats.points, 'derived.skillPoint': f.skp,
    'kills': f.farm ? f.farm.kills : f.kills,
    ...(f.farm ? { 'baseExpGained': f.farm.gainB, 'jobExpGained': f.farm.gainJ } : {}),
  };
};
const at = (object, path) => path.split('.').reduce((value, key) => value?.[key], object);



for (const kind of ['idle', 'farming']) {
  test(`first packet complete (client projection, ${kind} full): every Native field reaches its screen field`, () => {
    const frame = frames[kind];
    const projected = stateDelta.project(frame.f, frame.cid, null, true);
    // Apply on top of the lean entry body the browser holds before the mirror existed.
    const entry = { character: { charId: frame.cid, name: 'x' }, derived: {} };
    const screen = merge(entry, projected);
    const missing = Object.entries(screenFields(frame)).filter(([path, value]) => at(screen, path) !== value).map(([path]) => path);
    assert.deepEqual(missing, [], `fields missing or wrong on screen: ${missing.join(', ')}`);
    assert.equal(context.logPositionLabel(screen.derived, ''), `${frame.f.map} (${frame.f.x}, ${frame.f.y})`);
  });

  test(`first packet complete (server read model /api/state, ${kind} full)`, () => {
    const frame = frames[kind];
    const model = createPushReadModel({ mirror: () => ({ epoch: frame.epoch, seq: frame.seq, f: frame.f, updatedAt: 1, sentAt: {} }) });
    const snapshot = model.snapshot({ characterId: frame.cid, characterName: 'fallback' });
    const derivedPaths = Object.entries(screenFields(frame)).map(([path, value]) => [path.replace(/^(derived|character)\./, ''), value]);
    const missing = derivedPaths.filter(([key, value]) => snapshot[key] !== value).map(([key]) => key);
    assert.deepEqual(missing, [], `snapshot() fields missing: ${missing.join(', ')}`);
  });
}

test('an idle full (farm=null) does not crash and does not blank shown counters', () => {
  const projected = stateDelta.project(frames.idle.f, frames.idle.cid, null, true);
  const next = merge({ ...shown(), jobExpGained: 5 }, projected);
  assert.equal(next.baseExpGained, 12345);
  assert.equal(next.jobExpGained, 5);
  assert.equal(next.kills, frames.idle.f.kills);
});

test('a pushed body without world/items does not throw in the render tail (prod 150151, 19:52)', () => {
  const tail = extract('applyStateBody');
  assert.match(tail, /if \(state\.world\) setServices\(state\.world\);/);
  assert.match(tail, /if \(Array\.isArray\(state\.items\)\) setLoot\(state\.items\);/);
});

test('both /api/state body branches (projection and full) carry the Native frame counters last', () => {
  const dashboard = read('ops/ro-stack/state-route.mjs');
  const spreads = dashboard.match(/\.\.\.projectNativeFarmStats\(parsed, nativeFarm, derived\),\s*\.\.\.liveFrameCounters\((rawDerived|derived)\),/g) ?? [];
  assert.equal(spreads.length, 2, 'projection and full branches');
  const model = createPushReadModel({ mirror: () => ({ epoch: 'e', seq: 1, f: frames.farming.f, updatedAt: 1, sentAt: {} }) });
  const snapshot = model.snapshot({ characterId: frames.farming.cid });
  assert.deepEqual([snapshot.kills, snapshot.baseExpGained, snapshot.jobExpGained], [42, 12345, 6789]);
});
