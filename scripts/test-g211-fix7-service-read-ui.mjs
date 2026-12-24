// G8L-211 fix7: pre-POST read deadlines are read failures, not Native rejections.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {RefineController} from '../ops/ro-stack/dashboard/refine-session.mjs';
import {CardSynthesisController} from '../ops/ro-stack/dashboard/card-synthesis-session.mjs';
import {WorldTreeServiceController} from '../ops/ro-stack/dashboard/world-tree/core.mjs';
import {refineSnapshot} from '../ops/ro-stack/dashboard/refine-contract.mjs';
import {input} from './fixtures/refine.mjs';
const text = '讀取逾時，請手動重新讀取';
const flush = async () => {for (let i = 0; i < 15; i++) await new Promise(resolve => setImmediate(resolve));};
const id = '12345678-1234-4234-8234-123456789abc';
for (const [name, Ctor] of [['refine',RefineController], ['card',CardSynthesisController], ['world',WorldTreeServiceController]]) {
  test(`${name} pre-POST default read timeout releases loading without pending or POST; manual read remains possible`, async () => {
    const saved = {fetch: globalThis.fetch, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout};
    const tasks = new Map(), requests = [], events = [], stored = new Map(); let serial = 0;
    globalThis.setTimeout = (fn, ms) => {tasks.set(++serial, {fn, ms}); return serial;}; globalThis.clearTimeout = i => tasks.delete(i);
    globalThis.fetch = (url, options) => {requests.push({url, options}); return requests.length === 1 ? new Promise(() => {}) : Promise.resolve({ok: true, status: 200, json: async () => snapshot});};
    const snapshot = name === 'refine' ? refineSnapshot(input()) : {charId: 7, accountId: 8, expiresInMs: 60000, consistent: true};
    try {
      const c = new Ctor({storage: {getItem: k => stored.get(k), setItem: (k,v) => stored.set(k,v), removeItem: k => stored.delete(k)},
        service: {kind: 'TEST', serviceId: 'test'}, handler: {}, results: null, newId: () => id, update: (...args) => events.push(args)});
      c.snapshot = snapshot; c.loadedAt = c.now();
      if (name === 'refine') c.select(snapshot.items[0], snapshot.items[0].options[0], false, snapshot.services[0]);
      else c.selection = {commandId: id};
      const state = {done: false}; c.submit({riskConfirmed: true}).then(value => Object.assign(state, {done: true, value})); await flush();
      assert.equal(tasks.size, 1); for (const [key, task] of [...tasks]) {tasks.delete(key); task.fn();} await flush();
      assert.equal(state.done, true); assert.equal(state.value, false); assert.equal(c.busy, false);
      assert.equal(c.state, 'REJECTED', 'retain existing local read-failure cleanup state, not a Native outcome');
      assert.equal(c.detail, text); assert.equal(c.pending, null); assert.equal(c.selection, null); assert.equal(stored.size, 0);
      assert.equal(requests.length, 1); assert.equal(requests[0].options.method, 'GET'); assert.equal(tasks.size, 0);
      if (name === 'card') assert.ok(events.some(event => event[0] === 'VALIDATING'), 'card starts loading before its preflight read');
      await c.read(); assert.equal(requests.length, 2); assert.equal(c.snapshot, snapshot); assert.equal(tasks.size, 0);
    } finally {Object.assign(globalThis, saved);}
  });
}
function render(name) {
  const file = name === 'refine' ? 'refine-frozen-ui.mjs' : name === 'world' ? 'world-tree/ui.mjs' : 'card-synthesis-ui.mjs';
  const source = readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8');
  const start = source.indexOf(name === 'refine' ? '  scene.render=(state,snapshot,detail)=>{' : '  scene.render = (state, snapshot, detail) => {');
  const end = source.indexOf(name === 'refine' ? '  const press=' : '  const check =', start);
  assert.ok(start >= 0 && end > start, 'execute the actual existing render callback');
  const scene = {dataset: {}}, notice = {textContent: ''}; let phase = null, loading = true, paints = 0;
  const controller = new CardSynthesisController({storage: {}, results: null});
  const context = {active: true, scene, notice, controller, materialGeneration: undefined, chosen: new Map([[1, 5]]), animationUntil: 0, selectionProblem: '', identity: {charId: 7},
    currentCharacter: () => true, closeLoading: () => {loading = false;}, reveal: null, paintLoading: () => {}, started: null, clearShow: () => {}, showResult: () => {}, said: detail => detail, // refine page 12/24
    setPhase: value => {phase = value;}, selected: () => ({}), paint: () => {paints++;}, reasonText: detail => detail};
  runInNewContext(source.slice(start, end), context);
  return {scene, notice, state: () => ({phase, loading, paints, chosenSize: context.chosen.size})};
}
for (const name of ['refine','world','card']) test(`${name} actual render describes preflight timeout without claiming Native rejection`, () => {
  const h = render(name); h.scene.render('REJECTED', {consistent: true}, text);
  assert.ok(h.notice.textContent.includes(text)); assert.doesNotMatch(h.notice.textContent, /遭拒絕|被拒絕|READ_TIMEOUT/);
  assert.equal(h.state().paints, 1);
  if (name === 'card') {
    assert.equal(h.state().loading, false, 'existing card loading closes');
    assert.equal(h.state().chosenSize, 0, 'rejected card selection is cleared by the real render callback');
  }
  h.scene.render('REJECTED', {consistent: true}, '原有拒絕原因');
  // The refine page (12/24) says the reason itself, without a prefix, for every rejection.
  if (name === 'refine') assert.equal(h.notice.textContent, '原有拒絕原因');
  if (name === 'world') assert.match(h.notice.textContent, /遭拒絕/, 'keep the existing Native rejection wording for every other reason');
});
