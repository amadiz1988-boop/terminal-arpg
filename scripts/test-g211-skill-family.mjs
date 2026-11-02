// Native skill facts through the public consumer interfaces. PLAN §2/§5, RA clif_skillinfo.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../ops/ro-stack/dashboard/state-delta.js';
import {createLiveProjection} from '../ops/ro-stack/pa-live-projection.mjs';
import '../ops/ro-stack/dashboard/state-apply.js';
import {createPushReadModel} from '../ops/ro-stack/dashboard-push-read-model.mjs';
import {harness as appHarness, accept, flush} from './test-g211-fix6-app.mjs';
const SD = globalThis.StateDelta;
const sk = (rows, reset = false, more = false, removed = []) => ({reset, rows, removed, more});
function consumers() {
  let state = {character: {charId: 7}, derived: {}}, position;
  const repairs = [], applied = [];
  const relay = {onEvent() {}, position: () => position};
  const server = createLiveProjection({relay});
  const client = SD.createDeltaClient({getState: () => state, reconnect: id => repairs.push(id), fullState() {},
    apply(p) { state = {...state, ...p, character: {...state.character, ...p.character}, derived: {...state.derived, ...p.derived}};
      SD.removePaths(state, p.removed); applied.push(p); }});
  return {client, repairs, applied, state: () => state, mirror: () => server.mirror(7),
    send(type, f = {}, seq = 1, epoch = 'a', cid = 7) {
      const event = {type, f, seq, epoch, cid}; position = {seq, epoch}; server.accept(event); return client.handle(type, event);
    }};
}
test('unknown numeric id and level zero are Native rows, not catalog lookup or deletion', {timeout: 10000}, () => {
  const h = consumers(); h.send('full', {sk: sk([[65000, 0, true]], true)});
  assert.deepEqual(h.state().derived.skills, [{id: 65000, level: 0, up: true}]);
  assert.equal(h.state().derived.skillsReady, true);
  assert.deepEqual(h.mirror().skills, [{id: 65000, level: 0, up: true}]);
});
test('fragments stay private until closing and atomically replace all 1641 rows', {timeout: 10000}, () => {
  const h = consumers(); h.send('full', {sk: sk([[2, 7, false]], true)});
  h.send('delta', {sk: sk([], true, true)}, 2);
  assert.equal(h.state().derived.skillsReady, false);
  let seq = 2;
  for (let first = 1; first <= 1641; first += 30) {
    const rows = Array.from({length: Math.min(30, 1642 - first)}, (_, i) => [first + i, 0, true]);
    const more = first + rows.length <= 1641;
    h.send('delta', {sk: sk(rows, false, more)}, ++seq);
    assert.equal(h.state().derived.skillsReady, !more);
    assert.equal(h.mirror().skillsReady, !more);
    if (more) {
      assert.deepEqual(h.state().derived.skills, [{id: 2, level: 7, up: false}]);
      assert.deepEqual(h.mirror().skills, [{id: 2, level: 7, up: false}]);
    }
  }
  assert.equal(h.state().derived.skills.length, 1641);
  assert.equal(h.mirror().skills.length, 1641);
  assert.deepEqual(h.state().derived.skills[1640], {id: 1641, level: 0, up: true});
});
test('malformed skill envelopes fail closed atomically and request repair, never coerce or truncate', {timeout: 10000}, () => {
  const invalid = [null, [], sk([[1, 1, 1]]), sk([[1, 256, true]]), sk([[0, 0, true]]), sk([[65536, 0, true]]),
    sk([[1, 1.5, true]]), sk([[1, 1, true, 9]]), sk([[1, 1, true], [1, 2, true]]), sk([[1, 1, true]], false, false, [1]),
    sk([], false, false, [1, 1]), {reset: false, rows: [], more: false}, {...sk([]), more: 0},
    sk(Array.from({length: 100}, (_, i) => [100 + i, 255, false]))];
  for (const value of invalid) {
    const h = consumers(); h.send('full', {sk: sk([[1, 5, true]], true)});
    h.send('delta', {sk: value}, 2);
    assert.equal(h.state().derived.skillsReady, false, JSON.stringify(value));
    assert.equal(h.mirror().skillsReady, false);
    assert.deepEqual(h.state().derived.skills, [{id: 1, level: 5, up: true}]);
    assert.equal(h.repairs.length, 1);
  }
  const h = consumers(); h.send('full', {sk: sk([[1, 0, true]], true, true)});
  h.send('delta', {sk: sk([[1, 1, true]])}, 2);
  assert.equal(h.state().derived.skillsReady, false, 'duplicate across baseline fragments');
  const overflow = consumers(); overflow.send('full', {sk: sk([], true, true)});
  for (let i = 0; i < 55; i++) overflow.send('delta', {sk: sk(Array.from({length: 30}, (_, j) => [i * 30 + j + 1, 0, true]), false, i < 54)}, i + 2);
  assert.equal(overflow.state().derived.skillsReady, false, 'capacity is rejected, not sliced to 1641');
});
test('consecutive ordinary full preserves committed authority and in-progress baseline across BACKPRESSURE', {timeout: 10000}, () => {
  for (const staging of [false, true]) {
    const h = consumers(); h.send('full', {skp: 3, sk: sk([[1, 3, true]], true)});
    if (staging) h.send('delta', {sk: sk([[2, 0, true]], true, true)}, 2);
    const seq = staging ? 3 : 2;
    h.send('full', {hp: [10, 20]}, seq);
    const cold = h.client.authoritative({character: {charId: 7}, derived: {skills: [{id: 1, level: 99, up: false}]}});
    assert.deepEqual(cold.derived.skills, [{id: 1, level: 3, up: true}]);
    assert.equal(cold.derived.skillsReady, !staging);
    assert.equal(h.mirror().skillsReady, !staging);
    if (staging) {
      h.send('delta', {sk: sk([[3, 0, false]])}, seq + 1);
      assert.deepEqual(h.state().derived.skills.map(row => row.id), [2, 3]);
      assert.deepEqual(h.mirror().skills.map(row => row.id), [2, 3]);
    }
    assert.equal(h.repairs.length, 0, 'ordinary full is not a reconnect/reset signal');
  }
});
test('scope and sequence fences revoke readiness while equal-seq full is a no-op', {timeout: 10000}, () => {
  const equal = consumers(); equal.send('full', {sk: sk([[1, 1, true]], true)});
  assert.equal(equal.send('full', {sk: sk([], true, true)}), 'dup');
  assert.equal(equal.state().derived.skillsReady, true);
  assert.equal(equal.mirror().skillsReady, true);
  for (const path of ['gap-full', 'gap-delta', 'new-epoch', 'gone', 'resync']) {
    const h = consumers(); h.send('full', {sk: sk([[1, 1, true]], true)});
    h.send('delta', {sk: sk([[2, 0, true]], true, true)}, 2);
    if (path === 'gap-full') h.send('full', {}, 4);
    if (path === 'gap-delta') h.send('delta', {}, 4);
    if (path === 'new-epoch') h.send('full', {}, 1, 'b');
    if (path === 'gone') h.send('gone', {}, 3);
    if (path === 'resync') h.send('resync', {}, 3);
    assert.equal(h.state().derived.skillsReady, false, path);
    assert.equal(h.client.authoritative({character: {charId: 7}, derived: {skillsReady: true}}).derived.skillsReady, false, path);
    if (h.mirror()) assert.equal(h.mirror().skillsReady, false, path);
    h.send('delta', {sk: sk([[3, 1, true]])}, path === 'new-epoch' ? 2 : path === 'gap-full' ? 5 : 3, path === 'new-epoch' ? 'b' : 'a');
    assert.equal(h.state().derived.skillsReady, false, `${path} discarded stage cannot finish`);
  }
  const fresh = consumers(); fresh.send('full', {});
  assert.equal(fresh.state().derived.skillsReady, false, 'old Native is unavailable, not a cold baseline');
});
test('committed Basic aliases dirty job change and explicit removal clears aliases without null', {timeout: 10000}, () => {
  const h = consumers(); h.send('full', {});
  const before = structuredClone(h.state());
  h.send('delta', {sk: sk([[1, 0, true]], true)}, 2);
  assert.equal(h.state().derived.basicSkillLevel, 0);
  assert.equal(h.state().derived.basicSkillUpgradable, true);
  assert.deepEqual([...globalThis.StateApply.dirtyCells(h.applied.at(-1), before, h.state())].sort(), ['jobChange', 'skills']);
  const previous = structuredClone(h.state());
  h.send('delta', {sk: sk([], false, false, [1])}, 3);
  assert.equal(Object.hasOwn(h.state().derived, 'basicSkillLevel'), false);
  assert.equal(Object.hasOwn(h.state().derived, 'basicSkillUpgradable'), false);
  assert.ok(h.applied.at(-1).removed.some(path => path.join('.') === 'derived.basicSkillLevel'));
  assert.deepEqual([...globalThis.StateApply.dirtyCells(h.applied.at(-1), previous, h.state())].sort(), ['jobChange', 'skills']);
});
test('late cold response and patch cannot overwrite Native skills Basic or points even while untrusted', {timeout: 10000}, async () => {
  for (const trust of ['trusted', 'suspended', 'gap', 'fresh-missing']) {
    const h = consumers(); let resolve;
    const cold = new Promise(done => {resolve = done;});
    const pending = cold.then(body => h.client.authoritative(body, h.client.version()));
    h.send('full', {skp: 3, sk: sk([[1, 0, true]], true)});
    if (trust === 'suspended') h.client.suspend();
    if (trust === 'gap') h.send('delta', {}, 3);
    if (trust === 'fresh-missing') h.send('full', {}, 1, 'b');
    resolve({character: {charId: 7, skillPoint: 99, hp: 77}, derived: {skills: [{id: 1, level: 99, up: false}], skillsReady: true, basicSkillLevel: 99, basicSkillUpgradable: false, skillPoint: 99}});
    const body = await pending;
    assert.equal(body.character.skillPoint, trust === 'fresh-missing' ? undefined : 3, trust);
    assert.equal(body.derived.skillPoint, trust === 'fresh-missing' ? undefined : 3, trust);
    assert.equal(body.derived.skillsReady, !['gap', 'fresh-missing'].includes(trust), trust);
    assert.equal(body.derived.basicSkillLevel, ['gap', 'fresh-missing'].includes(trust) ? undefined : 0, trust);
    assert.notEqual(body.derived.skills[0]?.level, 99, trust);
  }
  const h = consumers(); h.send('full', {sk: sk([[2, 0, true]], true), skp: 0});
  h.client.handle('patch', {cid: 7, s: {derived: {basicSkillLevel: 99, skillPoint: 99, hp: 77}}, del: [['derived', 'skillsReady']]});
  assert.equal(h.state().derived.basicSkillLevel, undefined);
  assert.equal(h.state().derived.skillPoint, 0);
  assert.equal(h.state().derived.skillsReady, true);
  assert.equal(h.state().derived.hp, 77, 'only Native-owned paths are fenced');
});
test('server read model strips service skill echo and publishes only committed Native table and points', {timeout: 10000}, () => {
  const h = consumers(), read = createPushReadModel({mirror: h.mirror}), account = {characterId: 7};
  h.send('full', {skp: 0, sk: sk([[1, 0, true]], true, true)});
  read.accept({type: 'full', cid: 7, epoch: 'a', f: {}});
  read.accept({type: 'service', cid: 7, epoch: 'a', state: {derived: {skills: [{id: 1, level: 99}], basicSkillLevel: 99, basicSkillUpgradable: 1, skillsReady: true, skillPoint: 99, hp: 70}}});
  const staging = read.snapshot(account);
  assert.equal(staging.skillsReady, false);
  assert.deepEqual(staging.skills, []);
  assert.equal(staging.basicSkillLevel, undefined);
  assert.equal(staging.skillPoint, 0);
  h.send('delta', {sk: sk([[2, 3, false]])}, 2);
  const ready = read.snapshot(account);
  assert.deepEqual(ready.skills, [{id: 1, level: 0, up: true}, {id: 2, level: 3, up: false}]);
  assert.equal(ready.basicSkillLevel, 0);
  assert.equal(ready.basicSkillUpgradable, true);
  assert.equal(ready.skillPoint, 0);
});
test('real skill click receipt refusal and deadline never write level or points without Native fields', {timeout: 10000}, async () => {
  for (const order of ['receipt-first', 'field-first', 'late-refusal', 'deadline']) {
    const h = appHarness(), skill = h.skill(), id = accept(h); await flush();
    assert.equal(h.c.state().derived.skills[0].level, 1, order);
    assert.equal(h.c.state().derived.skillPoint, 3, order);
    if (order === 'deadline') { assert.equal(h.fire(15000), 1); await flush(); assert.match(h.node('#skillNotice').textContent, /結果確認中/); }
    if (order === 'field-first' || order === 'late-refusal') h.c.push({skills: [{id: 1, level: 7, up: false}], skillPoint: 2});
    h.deliver(id, order === 'late-refusal' ? 'REJECTED' : 'CONFIRMED', {reasonCode: 'DENIED', receipt: {skillId: 1, level: 99, points: 99, up: true}});
    await skill.done;
    assert.equal(h.c.state().derived.skills[0].level, ['field-first', 'late-refusal'].includes(order) ? 7 : 1, order);
    assert.equal(h.c.state().derived.skillPoint, ['field-first', 'late-refusal'].includes(order) ? 2 : 3, order);
    assert.equal(h.requests.length, 1); assert.equal(h.refreshes.length, 0); assert.equal(h.bus.pending().length, 0);
  }
});
test('real rendered skill buttons join numeric ids and require ready strict Native up points and scope, not catalog caps', {timeout: 60000}, async () => {
  const {createRequire} = await import('node:module');
  const {startServer, openPage, DESKTOP} = await import('./lib/top-bar-browser-checks.mjs');
  const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const server = await startServer(), browser = await chromium.launch();
  try {
    const page = await openPage(browser, server, DESKTOP);
    const render = async ({rows = [[1, 9, true]], ready = true, points = 3, cid = 7} = {}) => page.evaluate(({rows, ready, points, cid}) => {
      skillTreeData = {jobs: {'0': {name: '初心者', skills: [{id: 1, handle: 'NV_BASIC', name: '基本技能', maxLevel: 9, requires: []}]}}};
      skillTreeLayouts = {jobs: {} }; skillUiAssets = {emptySlot: {dataUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw='}};
      const client = StateDelta.createDeltaClient({getState: () => lastState, reconnect() {}, fullState() {}, apply(p) {
        lastState = {character: {...lastState?.character, ...p.character}, derived: {...lastState?.derived, ...p.derived}};
        StateDelta.removePaths(lastState, p.removed);
      }});
      lastState = {character: {charId: cid, classId: 0}, derived: {}};
      client.handle('full', {cid, epoch: 'ui', seq: 1, f: {skp: points, sk: {reset: true, rows, removed: [], more: false}}});
      if (!ready) client.handle('delta', {cid, epoch: 'ui', seq: 2, f: {sk: {reset: true, rows: [], removed: [], more: true}}});
      lastSkillTreeSignature = ''; renderSkillTree(lastState.character, lastState.derived);
      const tile = document.querySelector('#skillList .skill-tree-node');
      return {disabled: tile.querySelector('[data-skill-id]').disabled, level: tile.querySelector('.skill-tree-level').textContent};
    }, {rows, ready, points, cid});
    assert.deepEqual(await render(), {disabled: false, level: '9'}, 'Native up is authoritative even at the catalog maximum');
    for (const fixture of [{rows: []}, {rows: [[1, 0, false]]}, {rows: [[1, 0, 1]]}, {ready: false}, {points: 0}, {cid: 0}])
      assert.equal((await render(fixture)).disabled, true, JSON.stringify(fixture));
    await page.close();
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});
test('explicit removed deletes exactly that id and delta replaces the entire row', {timeout: 10000}, () => {
  const h = consumers(); h.send('full', {sk: sk([[1, 0, true], [65000, 5, false]], true)});
  h.send('delta', {sk: sk([[65000, 0, true]], false, false, [1])}, 2);
  assert.deepEqual(h.state().derived.skills, [{id: 65000, level: 0, up: true}]);
  assert.deepEqual(h.mirror().skills, [{id: 65000, level: 0, up: true}]);
});
