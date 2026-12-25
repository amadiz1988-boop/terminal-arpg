import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {createPushReadModel} from '../ops/ro-stack/dashboard-push-read-model.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const app = playerPageSource();
const ast = ts.createSourceFile('app.js', app, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
function declaration(name) {
  const node = ast.statements.find(node => node.name?.text === name ||
    (ts.isVariableStatement(node) && node.declarationList.declarations.some(d => d.name.getText(ast) === name)));
  assert.ok(node, 'missing declaration: ' + name);
  return node.getText(ast);
}
function screen() {
  const nodes = new Map();
  const element = () => ({textContent: '', children: [], append(...nodes) {this.children.push(...nodes);},
    replaceChildren(...nodes) {this.children = nodes;}});
  const $ = selector => {if (!nodes.has(selector)) nodes.set(selector, element()); return nodes.get(selector);};
  let clock;
  const context = vm.createContext({setTimeout, clearTimeout, $, document: {createElement: element, activeElement: null},
    localizedItemDisplayName: item => item.name, console: {warn() {}, error() {}}, window: {dispatchEvent() {}}, Event,
    statCommandQueue: [], optimisticItemActions: new Map(), taskInProgress: () => false,
    fetch: () => assert.fail('displaying a pushed counter must not fetch'),
    setInterval: callback => {clock = callback;}, performance: {now: () => 0}, nativeLogSyncedAt: 0, lastEventAt: 0, gameEntryBootstrap: null, bindItemName: (node, item) => { node.textContent = item.name; }});
  for (const name of ['resetAppCommandScope', 'mountCharacterConfigEditor', 'syncAdminSurfaceLink', 'renderAfkStatus',
    'syncAutomationControls', 'setCharacter', 'renderMinimap', 'setMusicContext', 'setInventory', 'setEquipment',
    'setServices', 'setSupplyCycle', 'syncGrindTargetSummary']) context[name] = () => {};
  loadDashboardCore({files: ['state-delta', 'state-delta-view', 'state-apply'], autoRequires: false, context: context});
  vm.runInContext('let lastState = null, sessionStartedAt, sessionEndedAt, currentRunning, lastQuestFullRevision;' +
    ['duration', 'lootEmptyPlaceholder', 'setLoot', 'characterBaseStatKeys', 'liveFieldsByStateDomain',
      'stateDomainForLiveField', 'lastInvalidCharacterStatSignature', 'finiteNumber', 'reportInvalidCharacterStatPayload',
      'mergeDomainRevisions', 'stateDomainIsFresh', 'pushedValueOmitted', 'withoutOmittedFields', 'mergeProjectedDerived',
      'mergePartialCharacter', 'mergeDashboardState', 'applyStateBody'].map(declaration).join('\n') +
    '\nthis.duration = duration; this.state = () => lastState;', context);
  const callsDuration = node => (ts.isCallExpression(node) && node.expression.getText(ast) === 'duration') ||
    Boolean(ts.forEachChild(node, callsDuration));
  const interval = ast.statements.find(node => ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) &&
    node.expression.expression.getText(ast) === 'setInterval' && callsDuration(node));
  assert.ok(interval, 'missing duration UI clock');
  $('#game').classList = {contains: () => false};
  vm.runInContext(interval.getText(ast), context);
  return {context, $, project: context.StateDelta.project, clock: () => clock()};
}

// Independent fixture: farm_json upMs is milliseconds; pickups increments once per successful floor pickup,
// not by the floor amount (Native 7c524557 persistent_agent_notify.hpp:153–161 / persistent_agent_farm.cpp:3816–3835).
test('Native farm counters reach both projection paths and render elapsed time / pickup count, not item quantities', () => {
  const {context, $, project} = screen();
  const f = {farm: {upMs: 3723987, pickups: 7}};
  const pushed = project(f, 42, null, true);
  assert.equal(pushed.derived.farmUpMs, 3723987);
  assert.equal(pushed.derived.pickups, 7);
  const model = createPushReadModel({mirror: () => ({epoch: 'e', seq: 1, f})});
  const snapshot = model.snapshot({characterId: 42});
  assert.equal(snapshot.farmUpMs, 3723987);
  assert.equal(snapshot.pickups, 7);
  assert.equal(context.duration(null, null, pushed.derived.farmUpMs), '01:02:03');
  context.setLoot(pushed.derived.pickups);
  assert.equal($('#lootTotal').textContent, '7 次');
  assert.equal($('#lootSummary').children[0].children[0].textContent, '已撿取 7 次');
});

for (const [upMs, pickups, elapsed] of [[0, 0, '00:00:00'], [999, 1, '00:00:00'], [1000, 2, '00:00:01'],
  [3723987, 7, '01:02:03'], [360000000, 10, '100:00:00']]) {
  test(`real pushed render and existing UI clock keep Native values ${upMs}/${pickups}`, () => {
    const {context, $, project, clock} = screen();
    context.applyStateBody(project({farm: {upMs, pickups}}, 42, null, true));
    assert.equal($('#duration').textContent, elapsed);
    assert.equal($('#lootTotal').textContent, `${pickups} 次`);
    // A wall-clock change is not a new Native fact; both render entry points must remain fixed.
    vm.runInContext('Date.now = () => 9999999999999;', context);
    clock();
    assert.equal($('#duration').textContent, elapsed);
    for (const farm of [undefined, null, {}, {upMs: null, pickups: null}, {upMs: '1000', pickups: '9'}]) {
      const incoming = project({farm}, 42, context.state());
      assert.equal(Object.hasOwn(incoming.derived, 'farmUpMs'), false);
      assert.equal(Object.hasOwn(incoming.derived, 'pickups'), false);
      context.applyStateBody(incoming);
      assert.equal($('#duration').textContent, elapsed);
      assert.equal($('#lootTotal').textContent, `${pickups} 次`);
    }
    context.applyStateBody(project({farm: {upMs: 0, pickups: 0}}, 42, context.state()));
    assert.equal($('#duration').textContent, '00:00:00');
    assert.equal($('#lootTotal').textContent, '0 次');
  });
}

test('deaths come from the pushed farm session count and keep the screen when a frame has none', () => {
  const {context, $, project} = screen();
  context.applyStateBody(project({cycles: {supply: 0, death: 3}}, 42, null, true));
  assert.equal(String($('#deaths').textContent), '3');
  context.applyStateBody(project({farm: {upMs: 1000}}, 42, context.state()));
  assert.equal(String($('#deaths').textContent), '3');
  context.applyStateBody(project({cycles: {supply: 0, death: 0}}, 42, context.state()));
  assert.equal(String($('#deaths').textContent), '0', 'a new farm session starts from zero');
});

test('legacy start/end and item-list rendering remain unchanged without Native counters', () => {
  const {context, $, project} = screen();
  context.applyStateBody({...project({}, 42, null, true), startedAt: 1000, endedAt: 61000,
    items: [{name: '蘋果', amount: 10}, {name: '香蕉', amount: 2}]});
  assert.equal($('#duration').textContent, '00:01:00');
  assert.equal($('#lootTotal').textContent, '12 件');
  assert.equal($('#lootSummary').children[0].children[0].textContent, '蘋果');
  assert.equal(context.duration(null, null), '—'); // G8L-211 R2（12/01）：第一個 farm 幀之前顯示「—」，不是 00:00:00
});

test('farm fields independently update only their registered screen cells and share the read-model projection', () => {
  const {context, project} = screen();
  for (const [farm, key, value] of [[{upMs: 2000}, 'farmUpMs', 2000], [{pickups: 4}, 'pickups', 4]]) {
    const body = project({farm}, 42);
    assert.deepEqual(Object.keys(body.derived), [key]);
    const snapshot = createPushReadModel({mirror: () => ({f: {farm}, epoch: 'e', seq: 1})}).snapshot({characterId: 42});
    assert.equal(snapshot[key], value);
    const previous = {character: {charId: 42}, derived: {}};
    const next = {...previous, derived: body.derived};
    const dirty = context.StateApply.dirtyCells({partial: true, derived: body.derived}, previous, next);
    assert.deepEqual([...dirty], [key === 'farmUpMs' ? 'counters' : 'loot']);
  }
  const fields = context.StateApply.NATIVE_FIELDS.farm;
  assert.ok(fields.includes('derived.farmUpMs'));
  assert.ok(fields.includes('derived.pickups'));
});
