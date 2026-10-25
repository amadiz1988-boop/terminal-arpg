// G8L-211 (B2 stale fixture, D31 授權): the skill point press is admitted over HTTP and settled only by the pushed command row
// (rAthena clif.cpp packet_db dispatch: the server owns the result; roBrowser NetworkManager hookPacket: the client reacts to the
// pushed packet). The fixture runs the real state-delta bus, the real CommandTracking and the real app command scope.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { runClassicAppInContext } from './lib/classic-app-fixture.mjs';

const dash = name => readFileSync(new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url), 'utf8');
const app = dash('app.js');
const fn = name => {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start > 0, name);
  return app.slice(start, app.indexOf('\n}', start) + 2);
};
const between = (from, to) => {
  const start = app.indexOf(from), end = app.indexOf(to, start);
  assert.ok(start > 0 && end > start, `${from} .. ${to}`);
  return app.slice(start, end);
};
const flush = async (n = 8) => { for (let i = 0; i < n; i += 1) await new Promise(resolve => setImmediate(resolve)); };
function fakeTimers() {
  const timers = new Map(); let next = 1;
  return { timers, setTimer: (cb, ms) => { const id = next++; timers.set(id, { cb, ms }); return id; }, clearTimer: id => timers.delete(id),
    fire(ms) { const due = [...timers].filter(([, t]) => t.ms === ms); for (const [id] of due) timers.delete(id); for (const [, t] of due) t.cb(); return due.length; } };
}
function rig() {
  const nodes = new Map(), calls = [], posted = [], waiters = new Set(), t = fakeTimers();
  const node = key => { if (!nodes.has(key)) nodes.set(key, {}); return nodes.get(key); };
  const c = vm.createContext({ console, structuredClone, crypto, pushedStateWaiters: waiters, setTimeout, clearTimeout,
    $: node, cloneDashboardState: structuredClone, characterCommandMeta: () => ({}), setCharacter() {}, refresh: async () => {},
    api: async (url, options) => {
      calls.push(url);
      assert.ok(['/api/skill-point', '/api/skill-automation'].includes(url));
      if (url !== '/api/skill-point') return {};
      const body = JSON.parse(options.body);
      posted.push(body);
      return { command: { commandId: body.commandId, charId: 150001, action: 'allocate_skill_point', status: 'QUEUED', reasonCode: null } };
    } });
  c.globalThis = c;
  vm.runInContext(dash('state-delta.js'), c);
  vm.runInContext(dash('state-delta-commands.js'), c);
  c.StateDelta.commands = c.StateDelta.createCommandBus({ setTimer: t.setTimer, clearTimer: t.clearTimer });
  runClassicAppInContext(`let lastState = { character: { charId: 150001 }, derived: {
    skillPoint: 3, skills: [{ id: 1, level: 1 }], skillAutomation: {} } };
    const pendingItemCommands = new Map(), optimisticItemActions = new Map();
    ${between('const statCommandQueue = [];', '\nfunction trackStatIntent(')}
    ${fn('awaitPushed')}
    ${between("$('#skillList').onclick =", "$('#firstJobChoices').onclick")}
    this.state = () => lastState;
    this.projections = skillCommandProjections;
    this.push = derived => { lastState = { ...lastState, derived }; for (const waiter of pushedStateWaiters) waiter(); };
  `, c, app);
  const deliver = (status, extra = {}) => c.StateDelta.commands.deliver({ command: { commandId: posted.at(-1).commandId, charId: 150001,
    action: 'allocate_skill_point', status, reasonCode: null, ...extra } });
  return { c, t, nodes, calls, posted, waiters, node, deliver };
}
const press = async h => {
  const button = { dataset: { skillId: '1' }, disabled: false };
  const done = h.node('#skillList').onclick({ target: { closest: () => button } });
  await flush();
  return { button, done };
};

test('confirmed skill receipt settles without changing values; Native fields apply the level without events API', async () => {
  const h = rig();
  const { button, done } = await press(h);
  assert.equal(h.posted.length, 1);
  assert.match(h.posted[0].commandId, /^[0-9a-f-]{36}$/);
  assert.equal(h.node('#skillNotice').textContent, '技能配點確認中', 'the admission (QUEUED) is not a result');
  assert.equal(button.disabled, true);
  assert.equal(h.c.state().derived.skills[0].level, 1, 'pending retains the original Native level');
  assert.equal(h.c.state().derived.skillPoint, 3, 'pending does not deduct Native points');
  assert.equal(h.c.projections.size, 1);
  h.deliver('CONFIRMED', { receipt: { skillId: 1, level: 2, points: 2, up: true } });
  await done;
  assert.equal(h.node('#skillNotice').textContent, '伺服器已確認技能配點');
  assert.equal(h.c.state().derived.skills[0].level, 1, 'receipt alone cannot apply the skill level');
  assert.equal(h.c.state().derived.skillPoint, 3, 'receipt alone cannot spend displayed points');
  h.c.push({ ...h.c.state().derived, skills: [{ id: 1, level: 2 }], skillPoint: 2 });
  assert.equal(h.c.state().derived.skills[0].level, 2);
  assert.equal(h.c.state().derived.skillPoint, 2);
  assert.deepEqual(h.calls, ['/api/skill-point']);
  assert.equal(button.disabled, false);
  assert.equal(h.c.projections.size, 0);
});

test('skill automation waits for pushed projection through the actual handler', async () => {
  const h = rig(), toggle = { checked: true }, controls = [toggle];
  const row = { querySelector: selector => selector.includes('checkbox') ? toggle : { value: '20' },
    querySelectorAll: () => controls };
  const control = { checked: true, dataset: { skillAuto: 'attack', autoSkillId: '1', skillHandle: 'AL_HEAL' },
    closest: () => row };
  const result = h.node('#skillList').onchange({ target: { closest: () => control } });
  await Promise.resolve(); await Promise.resolve();
  h.c.push({ skillPoint: 2, skills: [{ id: 1, level: 2 }],
    skillAutomation: { attack: { handle: 'AL_HEAL', minimumSp: 20 } } });
  await result;
  assert.match(h.node('#skillNotice').textContent, /掛機技能已生效/);
  assert.deepEqual(h.calls, ['/api/skill-automation']);
  assert.equal(h.waiters.size, 0);
});

test('rejected skill command rolls back and reports the authority reason in player words, never the code', async () => {
  const h = rig();
  const { done } = await press(h);
  h.deliver('REJECTED', { reasonCode: 'skill_max_level' });
  await done;
  assert.equal(h.node('#skillNotice').textContent, '這個技能已達等級上限');
  assert.equal(h.c.state().derived.skills[0].level, 1);
  assert.equal(h.c.state().derived.skillPoint, 3);

  const unknown = rig();
  const second = await press(unknown);
  unknown.deliver('REJECTED', { reasonCode: 'DENIED' });
  await second.done;
  assert.equal(unknown.node('#skillNotice').textContent, '伺服器拒絕了這次技能配點', 'an unknown English code is never shown');
  assert.equal(unknown.c.state().derived.skills[0].level, 1);
});

test('deadline shows CHECKING without rollback, and a later pushed CONFIRMED is not overwritten by any timer', async () => {
  const h = rig();
  const { button, done } = await press(h);
  assert.equal(h.t.fire(15_000), 1, 'one 15 s deadline timer');
  await flush();
  assert.equal(h.node('#skillNotice').textContent, '結果確認中');
  assert.equal(h.c.state().derived.skills[0].level, 1, 'deadline keeps Native values and pending feedback, not rollback');
  assert.equal(h.c.state().derived.skillPoint, 3);
  assert.equal(button.disabled, true);
  assert.equal(h.t.timers.size, 0, 'after the deadline the same command keeps one observer with no timer');
  h.deliver('CONFIRMED', { receipt: { skillId: 1, level: 2, points: 2, up: true } });
  await done;
  assert.equal(h.node('#skillNotice').textContent, '伺服器已確認技能配點');
  assert.equal(h.c.state().derived.skills[0].level, 1, 'late receipt ends checking, not the Native field state');
  assert.equal(h.c.state().derived.skillPoint, 3);
  h.c.push({ ...h.c.state().derived, skills: [{ id: 1, level: 2 }], skillPoint: 2 });
  assert.equal(h.c.state().derived.skills[0].level, 2);
  assert.equal(h.c.state().derived.skillPoint, 2);
  assert.equal(h.t.timers.size, 0);
  assert.deepEqual(h.calls, ['/api/skill-point'], 'no readback GET after the deadline');
});
