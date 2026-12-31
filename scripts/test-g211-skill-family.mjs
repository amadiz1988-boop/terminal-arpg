// Native skill facts through the public consumer interfaces. PLAN §2/§5, RA clif_skillinfo.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import '../ops/ro-stack/dashboard/skill-family.js';
import '../ops/ro-stack/dashboard/state-delta.js';
import {createLiveProjection} from '../ops/ro-stack/pa-live-projection.mjs';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {StateSseBroker} from '../ops/ro-stack/state-sse.mjs';
import '../ops/ro-stack/dashboard/state-apply.js';
import {createPushReadModel} from '../ops/ro-stack/dashboard-push-read-model.mjs';
import {harness as appHarness, accept, flush} from './test-g211-fix6-app.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
const SD = globalThis.StateDelta;
const sk = (rows, reset = false, more = false, removed = []) => ({reset, rows, removed, more});
test('core without skill-family loads and handles ordinary frames, but skill use explicitly throws', {timeout: 10000}, () => {
  const ctx = vm.createContext({setTimeout, clearTimeout});
  assert.doesNotThrow(() => vm.runInContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), ctx));
  const applied = [];
  let client;
  assert.doesNotThrow(() => {
    client = ctx.StateDelta.createDeltaClient({apply: p => applied.push(p), fullState() {}, reconnect() {}});
    client.handle('full', {cid: 7, epoch: 'e', seq: 1, f: {hp: [10, 20]}});
    client.handle('delta', {cid: 7, epoch: 'e', seq: 2, f: {hp: [11, 20]}});
  });
  assert.equal(applied.at(-1).character.hp, 11);
  assert.throws(() => client.handle('delta', {cid: 7, epoch: 'e', seq: 3, f: {sk: sk([[1, 0, true]], true)}}), /missing skill-family\.js/);
  assert.throws(() => client.authoritative({derived: {skills: [{id: 1, level: 9, up: true}]}}), /missing skill-family\.js/);
});
// R13/R14: the server stream chain takes only the skill reducer and leaves the server global as main does (no StateDelta):
// a browser command channel there makes world-tree-return's commandResults() follow a channel nothing ever pushes (R13),
// and even a skill-only StateDelta turns the app's `StateDelta?.createLabelHold(...)` probes into TypeErrors (R14).
// Fresh process: this file itself loads state-delta.js; the parent's --import hooks (mutation harness) are passed on.
// Under `node --test` this file runs with NODE_TEST_CONTEXT=child-v8; a child inheriting it speaks the binary test
// protocol on stdout (R14 CI), so the child gets the env without it and its answer is the one marked line.
test('server state-sse import keeps the browser command channel out of the server global', {timeout: 30000}, () => {
  const hooks = process.execArgv.flatMap((arg, index, all) => arg === '--import' ? [arg, all[index + 1]] : arg.startsWith('--import=') ? [arg] : []);
  const sse = new URL('../ops/ro-stack/state-sse.mjs', import.meta.url).href;
  const {NODE_TEST_CONTEXT, ...env} = process.env;
  const child = spawnSync(process.execPath, [...hooks, '--input-type=module', '-e', `await import(${JSON.stringify(sse)});
    const {createLiveProjection} = await import(${JSON.stringify(new URL('../ops/ro-stack/pa-live-projection.mjs', import.meta.url).href)});
    const live = createLiveProjection({relay: {onEvent() {}, position: () => ({epoch: 'a', seq: 1})}});
    live.accept({type: 'full', cid: 7, epoch: 'a', seq: 1, f: {sk: {reset: true, rows: [[1, 2, true]], removed: [], more: false}}});
    console.log('SERVER_GLOBAL ' + JSON.stringify({StateDelta: typeof globalThis.StateDelta, skills: live.mirror(7)?.skills}));`],
    {encoding: 'utf8', timeout: 20000, env});
  assert.ifError(child.error); assert.equal(child.status, 0, child.stderr);
  const answer = child.stdout.split(/\r?\n/).filter(line => line.startsWith('SERVER_GLOBAL '));
  assert.equal(answer.length, 1, `one marked answer line, stdout ${JSON.stringify(child.stdout.slice(0, 200))}`);
  assert.deepEqual(JSON.parse(answer[0].slice('SERVER_GLOBAL '.length)), {StateDelta: 'undefined', skills: [{id: 1, level: 2, up: true}]});
});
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
// G8L-211 PK-W4: the equal-seq resume full is now only Native's (StateSseBroker.hotFull: f from the mirror, no Web cold body).
test('equal-seq mirror resume full restores trust without changing skill ready or stage', {timeout: 10000}, () => {
  for (const mode of ['ordinary', 'ready', 'staging']) {
    const ctx = vm.createContext({setTimeout, clearTimeout});
    if (mode !== 'ordinary') loadDashboardCore({files: ['skill-family'], context: ctx});
    vm.runInContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), ctx);
    let state = {character: {charId: 7}, derived: {}}, clock = 1700000000000;
    const fulls = [], applied = [], repairs = [];
    const merge = p => {
      state = {...state, ...p, character: {...state.character, ...p.character}, derived: {...state.derived, ...p.derived}};
      ctx.StateDelta.removePaths(state, p.removed);
    };
    const client = ctx.StateDelta.createDeltaClient({getState: () => state,
      fullState(body) {fulls.push(body); merge(body);},
      apply(p) {applied.push(p); merge(p);}, reconnect: id => repairs.push(id)});
    const transport = {onEvent() {}, onTaken() {}, onReject() {}, subscribe() {}, unsubscribe() {}, requestSnapshot: () => true, onState() {}, drop() {}};
    const relay = new PaNotifyRelay({transport, clock: () => ++clock});
    const live = createLiveProjection({relay, clock: () => clock});
    relay.listeners.add(e => client.handle(e.type, {cid: e.cid, epoch: e.epoch, seq: e.seq, f: e.f, pt: e.pt}));
    relay.subscribe(7, 'resume-test');
    const native = (t, seq, f) => relay.handle({v: 1, t, cid: 7, epoch: 'E1', seq, ts: clock, f});
    native('full', 1, {map: 'prontera', x: 19, y: 16, hp: [10, 20],
      ...(mode !== 'ordinary' ? {skp: 3, sk: sk([[1, 1, true]], true)} : {})});
    native('delta', 2, {x: 40, ...(mode === 'staging' ? {sk: sk([[2, 0, true]], true, true)} : {})});
    const beforeSkills = JSON.stringify(state.derived.skills), beforeReady = state.derived.skillsReady;
    const beforeVersion = client.version(), beforeApplied = applied.length;
    client.suspend();
    const frames = [];
    const broker = new StateSseBroker({relay, live, clock: () => clock, log() {}});
    broker.write = (_viewer, frame) => { frames.push(frame); return true; };
    broker.hotFull({characterId: 7, wantFull: 'resume'}, {...live.mirror(7), cid: 7}, 'resume');
    assert.equal(frames.length, 1);
    const full = JSON.parse(/^data: (.*)$/m.exec(frames[0])[1]);
    assert.equal(full.seq, 2, 'resume mirror retains the browser last seq');
    assert.equal(client.handle('full', full), 'full');
    assert.equal(state.character.x, 40, 'the resume full keeps Native position');
    assert.equal(applied.length, beforeApplied + 1, 'ordinary full still applies projected fields');
    assert.ok(client.version() > beforeVersion, 'ordinary full still remembers projected fields');
    assert.equal(client.authoritative({character: {charId: 7, hp: 1}, derived: {}}).character.hp, 10, 'equal-seq full restores Native trust');
    assert.equal(JSON.stringify(state.derived.skills), beforeSkills, `${mode}: committed skills unchanged`);
    assert.equal(state.derived.skillsReady, beforeReady, `${mode}: readiness unchanged`);
    if (mode !== 'ordinary') assert.equal(state.derived.skillPoint, 3);
    if (mode === 'staging') {
      native('delta', 3, {sk: sk([[3, 0, false]])});
      assert.deepEqual(JSON.parse(JSON.stringify(state.derived.skills)), [{id: 2, level: 0, up: true}, {id: 3, level: 0, up: false}]);
      assert.equal(state.derived.skillsReady, true, 'original stage can still close');
    }
    assert.equal(repairs.length, 0, 'duplicate skill full is not a repair or new transfer');
    relay.unsubscribe(7, 'resume-test');
  }
});
test('scope and sequence fences revoke readiness while equal-seq full is a no-op', {timeout: 10000}, () => {
  const equal = consumers(); equal.send('full', {sk: sk([[1, 1, true]], true)});
  assert.equal(equal.send('full', {sk: sk([], true, true)}), 'full'); // Existing transport acknowledgement; no field or stage changes.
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
test('server mirror exposes normalized skill facts and never shallow-merges fragment envelopes', {timeout: 10000}, () => {
  const h = consumers(); h.send('full', {sk: sk([[1, 0, true]], true)});
  assert.equal(Object.hasOwn(h.mirror().f, 'sk'), false, 'fragment envelopes are not generic mirrored fields');
  h.send('delta', {sk: sk([[2, 3, false]])}, 2);
  assert.equal(Object.hasOwn(h.mirror().f, 'sk'), false, 'delta envelopes are consumed, not shallow-merged');
  assert.deepEqual(h.mirror().skills, [{id: 1, level: 0, up: true}, {id: 2, level: 3, up: false}]);
});
test('ordinary full retains Native points but fresh scope without points explicitly removes the old model values', {timeout: 10000}, () => {
  const h = consumers(); h.send('full', {skp: 3, sk: sk([[1, 1, true]], true)});
  h.send('full', {hp: [2, 3]}, 2);
  assert.equal(h.client.authoritative({character: {charId: 7}, derived: {skillPoint: 99}}).derived.skillPoint, 3);
  h.send('full', {}, 1, 'b');
  assert.equal(Object.hasOwn(h.state().character, 'skillPoint'), false);
  assert.equal(Object.hasOwn(h.state().derived, 'skillPoint'), false);
  assert.equal(h.state().derived.skillsReady, false);
});
test('fixed Native producer transcript crosses relay server and real page reducer with atomic BACKPRESSURE continuity', {timeout: 10000}, async () => {
  const {readFileSync} = await import('node:fs');
  const {createHash} = await import('node:crypto');
  const {PaNotifyRelay} = await import('../ops/ro-stack/pa-notify-relay.mjs');
  const {FakeTransport} = await import('./g211-notify-fixtures.mjs');
  const {createRealPage} = await import('./lib/g211-tt/page.mjs');
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/g211-skill-native-transcript.json', import.meta.url)));
  const pin = JSON.parse(readFileSync(new URL('../docs/g211/native-contract/manifest.json', import.meta.url)));
  assert.equal(fixture.nativeSha, pin.nativeSha);
  assert.equal(fixture.emitterSha256, createHash('sha256').update(readFileSync(new URL('./fixtures/g211-skill-transcript.cpp', import.meta.url))).digest('hex'));
  for (const mode of ['baseline', 'delta']) {
    const transport = new FakeTransport(), timers = [];
    const relay = new PaNotifyRelay({transport, setTimer: fn => {timers.push(fn); return fn;}, clearTimer() {}});
    const server = createLiveProjection({relay}), page = createRealPage();
    let ordinaryFull = 0, closingDirty;
    relay.onEvent(event => {
      if (!['full', 'delta'].includes(event.type)) return;
      const {dirty} = page.applyDelta(event.f, {event});
      if (event.f.sk?.reset) assert.equal(page.state.derived.skillsReady, false, 'real Native header revokes readiness');
      if (event.type === 'full' && event.reason === 'BACKPRESSURE') { ordinaryFull++; assert.equal(page.state.derived.skillsReady, mode === 'delta'); }
      if (event.f.sk && !event.f.sk.more) closingDirty = dirty;
    });
    relay.subscribe(7, 'native-transcript');
    for (const frame of fixture.frames[mode]) {
      assert.ok(Buffer.byteLength(JSON.stringify(frame)) <= 1200);
      if (frame.f?.sk) assert.ok(Buffer.byteLength(JSON.stringify(frame.f.sk)) <= 700);
      transport.emit(frame);
    }
    assert.equal(ordinaryFull, 1); assert.equal(page.state.derived.skillsReady, true);
    assert.equal(page.state.derived.skills.length, mode === 'delta' ? 1640 : 1641);
    assert.deepEqual(JSON.parse(JSON.stringify(page.state.derived.skills)), server.mirror(7).skills);
    assert.deepEqual(JSON.parse(JSON.stringify(page.state.derived.skills.find(row => row.id === 65000))), {id: 65000, level: 0, up: true});
    assert.equal(page.state.derived.basicSkillLevel, mode === 'delta' ? undefined : 0);
    assert.ok(closingDirty.has('skills')); if (mode === 'baseline') assert.ok(closingDirty.has('jobChange'));
    assert.equal(transport.snapshots.length, 0, 'ordinary full does not request a replacement Native baseline');
    assert.equal(page.fetchLog.length, 0); relay.unsubscribe(7);
  }
});
test('TT skill B2 exercises baseline continuation delta and rejects missing required dirty cells', {timeout: 10000}, async () => {
  const {createRealEnv, checkB2} = await import('./lib/g211-tt/runner.mjs');
  const env = createRealEnv(), makeRelay = env.makeRelay, samples = [];
  env.makeRelay = () => { const h = makeRelay(); const next = h.nextDelta; h.nextDelta = f => {samples.push(f.sk); return next(f);}; return h; };
  assert.deepEqual(await checkB2([{key: 'sk', shape: null}], env), []);
  assert.ok(samples.length >= 3, 'B2 must not measure a single empty fallback object as skill support');
  assert.equal(samples[0].reset, true); assert.equal(samples[0].more, true);
  assert.equal(samples[1].reset, false); assert.equal(samples[1].more, false);
  const makePage = env.makePage;
  env.makePage = () => {const page = makePage(), apply = page.applyDelta; page.applyDelta = (...args) => ({...apply(...args), dirty: new Set()}); return page;};
  assert.ok((await checkB2([{key: 'sk', shape: null}], env)).some(line => line.startsWith('B2_REQUIRED_CELL:sk')));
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
    const earlyRender = await page.evaluate(() => {
      try { renderSkillTree({classId: 0}, {skills: [{id: 65000, level: 0, up: true}], skillsReady: true, skillPoint: 3}); return document.querySelector('#skillList [data-skill-id="65000"]') ? 'drew a nameless 技能 #65000' : null; }
      catch (error) { return error.message; }
    });
    assert.equal(earlyRender, null, 'Native rows arriving before lazy UI assets must not interrupt character rendering');
    const render = async ({rows = [[1, 9, true]], ready = true, points = 3, cid = 7} = {}) => page.evaluate(({rows, ready, points, cid}) => {
      skillTreeData = {jobs: {'0': {name: '初心者', skills: [{id: 1, handle: 'NV_BASIC', name: '基本技能', maxLevel: 9, requires: []}]}}};
      skillTreeLayouts = {jobs: {} };
      const client = StateDelta.createDeltaClient({getState: () => lastState, reconnect() {}, fullState() {}, apply(p) {
        lastState = {character: {...lastState?.character, ...p.character}, derived: {...lastState?.derived, ...p.derived}};
        StateDelta.removePaths(lastState, p.removed);
      }});
      lastState = {character: {charId: cid, classId: 0}, derived: {}};
      client.handle('full', {cid, epoch: 'ui', seq: 1, f: {skp: points, sk: {reset: true, rows, removed: [], more: false}}});
      if (!ready) client.handle('delta', {cid, epoch: 'ui', seq: 2, f: {sk: {reset: true, rows: [], removed: [], more: true}}});
      lastSkillTreeSignature = ''; renderSkillTree(lastState.character, lastState.derived);
      const tile = document.querySelector('#skillList .skill-tree-node');
      return {disabled: tile.querySelector('[data-skill-id]').disabled, level: tile.querySelector('.skill-tree-level')?.textContent ?? null};
    }, {rows, ready, points, cid});
    assert.deepEqual(await render({rows: [[1, 4, true]]}), {disabled: false, level: '4'}, 'the level on the tile is the Native one');
    assert.deepEqual(await render(), {disabled: false, level: null}, 'Native up is authoritative even at the catalog maximum; a skill at its top shows no level (12/24)');
    for (const fixture of [{rows: []}, {rows: [[1, 0, false]]}, {rows: [[1, 0, 1]]}, {ready: false}, {points: 0}, {cid: 0}])
      assert.equal((await render(fixture)).disabled, true, JSON.stringify(fixture));
    const {readFileSync} = await import('node:fs');
    const transcript = JSON.parse(readFileSync(new URL('./fixtures/g211-skill-native-transcript.json', import.meta.url)));
    const actual = await page.evaluate(frames => {
      lastState = {character: {charId: 7, classId: 0}, derived: {}};
      for (const frame of frames) stateDeltaClient.handle(frame.t, frame);
      lastSkillTreeSignature = ''; renderSkillTree(lastState.character, lastState.derived);
      const unknown = document.querySelector('#skillList [data-skill-id="65000"]');
      return {ready: lastState.derived.skillsReady, basicEnabled: !document.querySelector('#skillList .skill-tree-node [data-skill-id="1"]').disabled,
        unknown: unknown?.closest('.skill-tree-node')?.textContent ?? null};
    }, transcript.frames.baseline);
    assert.equal(actual.ready, true); assert.equal(actual.basicEnabled, true, 'fixed Native producer reaches real browser controls');
    assert.match(actual.unknown ?? '', /65000/, 'unknown Native numeric id has a safe UI fallback without being discarded');
    await page.close();
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});
test('real auxiliary service and game entry merges cannot replace Native-owned skill paths', {timeout: 60000}, async () => {
  const {createRequire} = await import('node:module');
  const {startServer, openPage, DESKTOP} = await import('./lib/top-bar-browser-checks.mjs');
  const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const server = await startServer(), browser = await chromium.launch();
  try {
    const page = await openPage(browser, server, DESKTOP);
    const result = await page.evaluate(() => {
      authenticated = true; lastState = {character: {charId: 7, classId: 0}, derived: {}};
      StateDelta.StateEventSource = class {constructor() {this.handlers = {}; this.readyState = 1; globalThis.testStream = this;} addEventListener(type, fn) {this.handlers[type] = fn;} close() {}};
      openStateStream();
      const frame = {cid: 7, epoch: 'service', seq: 1, f: {skp: 3, sk: {reset: true, rows: [[1, 0, true]], removed: [], more: false}}};
      testStream.handlers.full({data: JSON.stringify(frame)});
      const fake = {character: {charId: 7, classId: 0, skillPoint: 99}, derived: {skills: [{id: 1, level: 99, up: false}], skillsReady: true, skillPoint: 99, basicSkillLevel: 99}};
      testStream.handlers.service({data: JSON.stringify({cid: 7, state: fake})});
      const service = {level: lastState.derived.skills[0].level, points: lastState.derived.skillPoint};
      applyGameEntryLeanState({...fake, contract: 'GAME_ENTRY_LEAN_STATE', uiReady: true, hydratedDomains: []});
      return {service, entry: {level: lastState.derived.skills[0].level, points: lastState.derived.skillPoint}};
    });
    assert.deepEqual(result.service, {level: 0, points: 3}); assert.deepEqual(result.entry, {level: 0, points: 3});
    await page.close();
  } finally {await browser.close(); await new Promise(resolve => server.close(resolve));}
});
// R14 (I-43 / r14e2): the skill fence on service and game-entry bodies is only the skill fence. On an untrusted stream
// (dropped, not yet resumed) their own position still applies as on main; only Native-owned skill paths stay.
test('auxiliary service and game entry bodies keep their own position on an untrusted stream; only skill paths are fenced', {timeout: 60000}, async () => {
  const {createRequire} = await import('node:module');
  const {startServer, openPage, DESKTOP} = await import('./lib/top-bar-browser-checks.mjs');
  const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const server = await startServer(), browser = await chromium.launch();
  try {
    const page = await openPage(browser, server, DESKTOP);
    const result = await page.evaluate(() => {
      authenticated = true; lastState = {character: {charId: 7, classId: 0}, derived: {}};
      StateDelta.StateEventSource = class {constructor() {this.handlers = {}; this.readyState = 1; globalThis.testStream = this;} addEventListener(type, fn) {this.handlers[type] = fn;} close() {}};
      openStateStream();
      const frame = {cid: 7, epoch: 'e', seq: 1, f: {map: 'prt_fild06', x: 105, y: 100, skp: 3, sk: {reset: true, rows: [[1, 0, true]], removed: [], more: false}}};
      testStream.handlers.full({data: JSON.stringify(frame)});
      stateDeltaClient.suspend(); // the stream dropped: hot position is no longer trusted
      const skills = {skills: [{id: 1, level: 99, up: false}], skillsReady: true, skillPoint: 99};
      testStream.handlers.service({data: JSON.stringify({cid: 7, state: {partial: true, character: {charId: 7}, derived: {map: 'prt_fild06', playerX: 112, playerY: 100, ...skills}}})});
      const service = {x: lastState.derived.playerX, level: lastState.derived.skills[0].level, points: lastState.derived.skillPoint};
      applyGameEntryLeanState({contract: 'GAME_ENTRY_LEAN_STATE', uiReady: true, hydratedDomains: [], partial: true,
        character: {charId: 7, classId: 0}, derived: {map: 'prt_fild06', playerX: 120, playerY: 100, ...skills}});
      return {service, entry: {x: lastState.derived.playerX, level: lastState.derived.skills[0].level, points: lastState.derived.skillPoint}};
    });
    assert.deepEqual(result.service, {x: 112, level: 0, points: 3}, 'service position applies; skill paths stay Native');
    assert.deepEqual(result.entry, {x: 120, level: 0, points: 3}, 'game entry position applies; skill paths stay Native');
    await page.close();
  } finally {await browser.close(); await new Promise(resolve => server.close(resolve));}
});
test('ending a real stream scope discards its stage and ignores late same-cid packets from the old generation', {timeout: 60000}, async () => {
  const {createRequire} = await import('node:module');
  const {startServer, openPage, DESKTOP} = await import('./lib/top-bar-browser-checks.mjs');
  const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const server = await startServer(), browser = await chromium.launch();
  try {
    const page = await openPage(browser, server, DESKTOP);
    const result = await page.evaluate(() => {
      authenticated = true; lastState = {character: {charId: 7, classId: 0}, derived: {}};
      StateDelta.StateEventSource = class {constructor() {this.handlers = {}; this.readyState = 1; globalThis.testStream = this;} addEventListener(type, fn) {this.handlers[type] = fn;} close() {}};
      const send = (stream, type, seq, sk) => stream.handlers[type]({data: JSON.stringify({cid: 7, epoch: 'same', seq, f: {sk}})});
      openStateStream(); const old = testStream;
      send(old, 'full', 1, {reset: true, rows: [[1, 0, true]], removed: [], more: true});
      closeStateStream(); stateStreamSession.takeOver(); openStateStream();
      send(old, 'delta', 2, {reset: false, rows: [[2, 1, true]], removed: [], more: false});
      send(testStream, 'delta', 2, {reset: false, rows: [[3, 1, true]], removed: [], more: false});
      return {ready: lastState.derived.skillsReady, ids: lastState.derived.skills.map(row => row.id)};
    });
    assert.deepEqual(result, {ready: false, ids: []}); await page.close();
  } finally {await browser.close(); await new Promise(resolve => server.close(resolve));}
});
test('fresh and forceFull viewers mid-baseline require their own Native SNAP while same-instance replay keeps its stage', {timeout: 10000}, async () => {
  const {PaNotifyRelay} = await import('../ops/ro-stack/pa-notify-relay.mjs');
  const {StateSseBroker} = await import('../ops/ro-stack/state-sse.mjs');
  const {FakeTransport, full, delta} = await import('./g211-notify-fixtures.mjs');
  for (const mode of ['fresh', 'forceFull', 'continuous']) {
    const transport = new FakeTransport(), relay = new PaNotifyRelay({transport, setTimer: () => ({}), clearTimer() {}});
    transport.up(true); relay.subscribe(7, 'page.a');
    const initial = full(1, {sk: sk([[1, 0, true]], true, true)});
    transport.emit(initial); transport.emit(delta(2, {sk: sk([[2, 1, false]], false, true)}));
    const h = consumers(), frames = [];
    if (mode === 'continuous') h.client.handle('full', {...initial, cid: 7});
    const response = {writeHead() {}, once() {}, end() {}, write(chunk) {
      frames.push(String(chunk));
      const type = /^event: (.+)$/m.exec(chunk)?.[1], data = /^data: (.+)$/m.exec(chunk)?.[1];
      if (type && data) h.client.handle(type, JSON.parse(data)); return true;
    }};
    const broker = new StateSseBroker({relay, heartbeatMs: 600000, changeCheckMs: 600000,
      loadState: async () => {throw new Error('a skill baseline must not read SQL');}, log() {}});
    broker.applySettings({delta: true});
    try {
      assert.equal(broker.subscribe({response, accountId: 1, characterId: 7, optIn: true, token: 'page.a',
        resume: mode !== 'fresh', forceFull: mode === 'forceFull', lastEventId: 'e1:1', lastCid: 7}), true);
      assert.equal(transport.snapshots.length, mode === 'continuous' ? 0 : 1, `${mode} Native SNAP budget`);
      assert.equal(frames.some(frame => frame.includes('event: full')), false, 'no synthetic full/checkpoint for a late viewer');
      if (mode === 'continuous') {
        assert.ok(frames.some(frame => frame.includes('event: delta')), 'covered replay reaches the same client');
        transport.emit(delta(3, {sk: sk([[3, 0, true]])}));
        assert.deepEqual(h.state().derived.skills.map(row => row.id), [1, 2, 3]);
      } else {
        assert.equal(h.client.hasFull(), false, `${mode} cannot inherit another consumer baseline`);
        transport.emit(full(3, {sk: sk([[65000, 0, true]], true, true)}));
        assert.equal(h.state().derived.skillsReady, false);
        transport.emit(delta(4, {sk: sk([[1, 0, true]])}));
        assert.deepEqual(h.state().derived.skills.map(row => row.id), [1, 65000]);
      }
      assert.equal(h.state().derived.skillsReady, true);
    } finally {for (const viewer of [...broker.viewers]) broker.close(viewer); relay.unsubscribe(7);}
  }
});
test('revoked skill stages stay unavailable after matching heartbeat and ready-delta capacity overflow is atomic', {timeout: 10000}, () => {
  const h = consumers(); h.send('full', {sk: sk([[1, 0, true]], true)});
  h.send('delta', {sk: sk([[2, 0, true]], true, true)}, 2); h.send('resync', {}, 2);
  h.client.handle('heartbeat', {epoch: 'a', seq: 2});
  assert.equal(h.state().derived.skillsReady, false);
  assert.equal(h.client.authoritative({character: {charId: 7}, derived: {skillsReady: true}}).derived.skillsReady, false);
  const fullTable = consumers(); fullTable.send('full', {sk: sk([], true, true)}); let seq = 1;
  for (let first = 1; first <= 1641; first += 30) {
    const rows = Array.from({length: Math.min(30, 1642 - first)}, (_, i) => [first + i, 0, true]);
    fullTable.send('delta', {sk: sk(rows, false, first + rows.length <= 1641)}, ++seq);
  }
  assert.equal(fullTable.state().derived.skillsReady, true);
  fullTable.send('delta', {sk: sk([[65000, 255, false]])}, ++seq);
  assert.equal(fullTable.state().derived.skillsReady, false);
  assert.equal(fullTable.mirror().skillsReady, false);
  assert.equal(fullTable.state().derived.skills.length, 1641);
  assert.equal(fullTable.state().derived.skills.some(row => row.id === 65000), false);
});
test('a later Native point field survives authority merges after an earlier explicit removal', {timeout: 10000}, () => {
  const h = consumers(); h.send('full', {sk: sk([[1, 0, true]], true)});
  assert.equal(h.state().derived.skillPoint, undefined);
  h.send('delta', {skp: 4}, 2);
  const body = h.client.authoritative({character: {charId: 7, skillPoint: 99}, derived: {skillPoint: 99}});
  SD.removePaths(body, body.removed);
  assert.equal(body.character.skillPoint, 4);
  assert.equal(body.derived.skillPoint, 4);
});
test('numeric Native rows preserve learned hunt pickers and passive log presentation', {timeout: 60000}, async () => {
  const {createRequire} = await import('node:module');
  const {startServer, openPage, DESKTOP} = await import('./lib/top-bar-browser-checks.mjs');
  const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const server = await startServer(), browser = await chromium.launch();
  try {
    const page = await openPage(browser, server, DESKTOP);
    const catalog = {jobs: {'0': {skills: [
      {id: 5, handle: 'SM_BASH', name: '狂擊', maxLevel: 10, automationMode: 'attack'},
      {id: 28, handle: 'AL_HEAL', name: '治癒術', maxLevel: 10, automationMode: 'selfRecovery'},
      {id: 8, handle: 'SM_ENDURE', name: '霸體', automationMode: 'selfBuff', automationStatus: 'EFST_ENDURE'},
      {id: 33, handle: 'AL_ANGELUS', name: '天使之護', automationMode: 'selfBuff', automationStatus: 'EFST_ANGELUS'},
      {id: 48, handle: 'TF_DOUBLE', name: '二刀連擊', maxLevel: 10},
    ]}, '1': {skills: [
      {id: 19, handle: 'MG_FIREBOLT', name: '火箭術', maxLevel: 10, automationMode: 'attack'},
    ]}}, huntAttacks: [
      {id: 5, handle: 'SM_BASH', name: '狂擊', automationMode: 'attack'},
      {id: 19, handle: 'MG_FIREBOLT', name: '火箭術', automationMode: 'attack'},
      {id: 2005, handle: 'RK_WINDCUTTER', name: '風壓飛刃', automationMode: 'attackSelf', area: true},
    ]};
    await page.route('**/ro/data/skill-trees.json*', route => route.fulfill({json: catalog}));
    await page.evaluate(async catalog => {
      const {defaultCanonicalConfig} = await import('/config-schema.mjs');
      await import('/hunt-settings.js'); skillTreeData = catalog;
      lastState = {character: {charId: 7, classId: 0}, derived: {}};
      stateDeltaClient.handle('full', {cid: 7, epoch: 'hunt', seq: 1, f: {sk: {reset: true, rows: [[5, 3, false], [8, 2, false], [28, 2, false], [33, 3, false], [48, 4, false]], removed: [], more: false}}});
      await GhostIslandHuntSettings.mount(document.querySelector('#configEditor'), {getContext: huntSettingsContext,
        adapter: {
          getConfig: async () => ({config: defaultCanonicalConfig(0), execution: {editable: true, capabilities: {'supply.weightTriggerPercent': 'SUPPORTED'}}}),
          putConfig: async ({config}) => { window.savedLearnedHuntConfig = config; return {config}; },
        }});
      document.querySelector('#configEditor [data-adv="combat"]').open = true;
      renderEventDelta(['攻擊 波利 (1002) 造成 10*2 傷害'], true);
    }, catalog);
    assert.equal(await page.locator('#configEditor [data-sheet="attack"]').count(), 1, 'learned Native attack skill remains selectable');
    assert.equal(await page.locator('#configEditor [data-sheet="recovery"]').count(), 1, 'learned Native recovery skill remains selectable');
    await page.locator('#configEditor [data-sheet="attack"]').evaluate(node => node.click());
    assert.equal(await page.locator('[data-pick="attack"][data-id="5"]').getAttribute('data-level'), '3');
    assert.equal(await page.locator('[data-pick="attack"][data-id="19"]').count(), 0);
    await page.evaluate(() => {
      lastState.derived.skills.push({id: 19, level: 1, up: false});
      lastState.derived.skills.push({id: 2005, level: 4, up: false});
      GhostIslandHuntSettings.skills(document.querySelector('#configEditor'));
    });
    assert.equal(await page.locator('[data-pick="attack"][data-id="19"]').getAttribute('data-level'), '1');
    assert.equal(await page.locator('[data-pick="attack"][data-id="2005"]').getAttribute('data-level'), '4');
    await page.locator('[data-pick="attack"][data-id="2005"]').evaluate(node => node.click());
    await page.locator('[data-k="combat.attackSkills.0.mobs"][data-v="3"]').evaluate(node => node.click());
    await page.locator('[data-save]').evaluate(node => node.click());
    await page.waitForFunction(() => !!window.savedLearnedHuntConfig);
    const savedAttack = await page.evaluate(() => window.savedLearnedHuntConfig.combat);
    assert.equal(savedAttack.profile, 'HYBRID_DAMAGE');
    assert.equal(savedAttack.skills.attackSlots[0].skill, '2005');
    assert.equal(Number(savedAttack.skills.attackSlots[0].level), 4);
    assert.equal(savedAttack.skills.attackSlots[0].conditions.monstersCount, '>= 3');
    const {resolveFarmExecutionProfile} = await import('../ops/ro-stack/dashboard/farm-execution-profile.mjs');
    const config = await page.evaluate(() => window.savedLearnedHuntConfig);
    const start = resolveFarmExecutionProfile(config, {skillEnabled: true, survivalEnabled: true});
    assert.equal(start.ok, true);
    assert.deepEqual(start.payload.attackSkillSlots.map(({skillId, level, minMonsters}) => [skillId, level, minMonsters]), [[2005, 4, 3]]);
    await page.evaluate(() => {
      lastState.derived.skills.pop();
      lastState.derived.skills.pop();
      GhostIslandHuntSettings.skills(document.querySelector('#configEditor'));
    });
    await page.locator('#configEditor [data-sheet="recovery"]').evaluate(node => node.click());
    assert.equal(await page.locator('[data-pick="recovery"][data-id="28"]').getAttribute('data-level'), '2');
    assert.equal(await page.locator('[data-pick="recovery"][data-id="33"]').count(), 1);
    await page.locator('[data-close-sheet]').evaluate(node => node.click());
    const effects = page.locator('[data-passive-buffs]');
    await page.evaluate(() => {
      lastState.derived.skills.push({id: 475, level: 1, up: false});
      GhostIslandHuntSettings.skills(document.querySelector('#configEditor'));
    });
    assert.match(await effects.textContent(), /等候伺服器確認/);
    await page.evaluate(() => {
      stateDeltaClient.handle('delta', {cid: 7, epoch: 'hunt', seq: 2, f: {pb: [[33, 8, 99], [383, 8, 99], [475, 1, 7]]}});
      GhostIslandHuntSettings.skills(document.querySelector('#configEditor'));
    });
    assert.match(await effects.textContent(), /風之步 Lv 8.*他人提供/);
    assert.match(await effects.textContent(), /自由保護 Lv 1.*自身提供/);
    await page.evaluate(() => {
      stateDeltaClient.handle('delta', {cid: 7, epoch: 'hunt', seq: 3, f: {pb: []}});
      GhostIslandHuntSettings.skills(document.querySelector('#configEditor'));
    });
    assert.match(await effects.textContent(), /自由保護 Lv 1.*未生效/);
    assert.doesNotMatch(await effects.textContent(), /風之步|天使之護|他人提供|自身提供/);
    assert.match(await page.locator('#log').textContent(), /二刀連擊觸發/);
    assert.equal(await page.locator('#log .passive-proc').count(), 1);
    assert.deepEqual(await page.evaluate(() => lastState.derived.skills), [
      {id: 5, level: 3, up: false}, {id: 8, level: 2, up: false}, {id: 28, level: 2, up: false}, {id: 33, level: 3, up: false}, {id: 48, level: 4, up: false}, {id: 475, level: 1, up: false},
    ], 'catalog presentation never alters the authoritative rows');
    await page.close();
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});
test('original passive buff icons only show beside the hunt during field combat', {timeout: 60000}, async () => {
  const {createRequire} = await import('node:module');
  const {startServer, openPage, PHONE, DESKTOP} = await import('./lib/top-bar-browser-checks.mjs');
  const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const server = await startServer(), browser = await chromium.launch();
  try {
    for (const viewport of [PHONE, DESKTOP]) {
      const page = await openPage(browser, server, viewport);
      await page.locator('[data-tab="hunt"]').first().evaluate(node => node.click());
      const show = (patch = {}) => page.evaluate(patch => paintHuntBuffIcons({
        derived: {runtimePhase: 'AUTO_FARM', map: 'prt_fild08', grindMap: 'prt_fild08', passiveBuffs: [[33, 8, 99], [383, 8, 99]], ...patch},
      }), patch);
      const rail = page.locator('#huntPassiveBuffs');
      await show();
      assert.equal(await rail.isVisible(), true);
      assert.equal(await rail.locator('img').getAttribute('src'), '/ro/client/status/windwalk.png');
      assert.equal(await rail.locator('img').getAttribute('alt'), '風之步 Lv 8');
      const iconBox = await rail.locator('img').boundingBox();
      const combatBox = await page.locator('#hunt .combat-window').boundingBox();
      assert.ok(iconBox.x >= combatBox.x && iconBox.x < combatBox.x + 40);
      await rail.evaluate(node => node.parentElement.setAttribute('data-odin-capture', ''));
      assert.equal(await rail.isVisible(), false);
      await rail.evaluate(node => node.parentElement.removeAttribute('data-odin-capture'));
      assert.equal(await rail.isVisible(), true);
      await page.evaluate(() => document.body.append(Object.assign(document.createElement('div'), {className: 'odin-fs-sheet'})));
      assert.equal(await rail.isVisible(), false);
      await page.locator('.odin-fs-sheet').evaluate(node => node.remove());
      await show({map: 'g8l_hub'});
      assert.equal(await rail.isVisible(), false);
      await show({runtimePhase: 'IDLE'});
      assert.equal(await rail.isVisible(), false);
      await show({supplyPhase: 'SUPPLY'});
      assert.equal(await rail.isVisible(), false);
      await show({passiveBuffs: []});
      assert.equal(await rail.isVisible(), false);
      await page.close();
    }
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});
test('missing Native points render unavailable without inventing a point fact', {timeout: 60000}, async () => {
  const {createRequire} = await import('node:module');
  const {startServer, openPage, DESKTOP} = await import('./lib/top-bar-browser-checks.mjs');
  const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const server = await startServer(), browser = await chromium.launch();
  try {
    const page = await openPage(browser, server, DESKTOP);
    const render = points => page.evaluate(points => {
      lastState = {character: {charId: 7, classId: 0}, derived: {}};
      if (points !== null) lastState.derived.skillPoint = points;
      setCharacter(lastState.character, lastState.derived);
      return {text: document.querySelector('#skillPoints').textContent, hasPoints: Object.hasOwn(lastState.derived, 'skillPoint')};
    }, points);
    assert.deepEqual(await render(null), {text: '剩餘技能點 —', hasPoints: false});
    assert.deepEqual(await render(0), {text: '剩餘技能點 0', hasPoints: true});
    assert.deepEqual(await render(4), {text: '剩餘技能點 4', hasPoints: true});
    await page.close();
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});
test('old Native without skills preserves cold body shape and has no redundant gap render', {timeout: 10000}, () => {
  const fulls = [], applied = [];
  const client = SD.createDeltaClient({getState: () => null, fullState: body => fulls.push(body), apply: body => applied.push(body), reconnect() {}});
  client.handle('full', {cid: 7, epoch: 'old', seq: 1, f: {}, state: {character: {charId: 7}, n: 1}});
  assert.deepEqual(fulls, [{character: {charId: 7}, n: 1}]);
  client.handle('delta', {cid: 7, epoch: 'old', seq: 2, f: {}});
  client.handle('delta', {cid: 7, epoch: 'old', seq: 4, f: {}});
  assert.equal(applied.length, 2, 'already unready empty skills do not cause an extra model write');
});
test('cold authority is pure for frozen bodies without skill keys and tolerates absent parts', {timeout: 10000}, () => {
  const h = consumers(); h.send('full', {skp: 3, sk: sk([[1, 4, true]], true)});
  const body = Object.freeze({character: Object.freeze({charId: 7}), derived: Object.freeze({hp: 10})});
  let out;
  assert.doesNotThrow(() => { out = h.client.authoritative(body); });
  assert.deepEqual(body, {character: {charId: 7}, derived: {hp: 10}});
  assert.equal(out.derived.skillPoint, 3); assert.equal(out.derived.skills[0].level, 4);
  assert.doesNotThrow(() => h.client.authoritative({character: null, derived: null}));
});
test('explicit removed deletes exactly that id and delta replaces the entire row', {timeout: 10000}, () => {
  const h = consumers(); h.send('full', {sk: sk([[1, 0, true], [65000, 5, false]], true)});
  h.send('delta', {sk: sk([[65000, 0, true]], false, false, [1])}, 2);
  assert.deepEqual(h.state().derived.skills, [{id: 65000, level: 0, up: true}]);
  assert.deepEqual(h.mirror().skills, [{id: 65000, level: 0, up: true}]);
});
