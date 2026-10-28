import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {createPushReadModel} from '../ops/ro-stack/dashboard-push-read-model.mjs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const app = read('ops/ro-stack/dashboard/app.js');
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
  const context = vm.createContext({setTimeout, clearTimeout, $, document: {createElement: element}, localizedItemDisplayName: item => item.name});
  vm.runInContext(read('ops/ro-stack/dashboard/state-delta.js'), context);
  vm.runInContext(['duration', 'lootEmptyPlaceholder', 'setLoot'].map(declaration).join('\n') +
    '\nthis.duration = duration;', context);
  return {context, $, project: context.StateDelta.project};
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
  assert.equal($('#itemKinds').textContent, '—', 'a pickup counter cannot certify distinct item kinds');
  assert.equal($('#lootTotal').textContent, '7 次');
  assert.equal($('#lootSummary').children[0].children[0].textContent, '已撿取 7 次');
});
