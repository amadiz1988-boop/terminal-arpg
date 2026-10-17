import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const fn = name => {
  const start = app.indexOf(`function ${name}(`);
  return app.slice(start, app.indexOf('\n}', start) + 2);
};
function rig(status = 'CONFIRMED') {
  const nodes = new Map(), calls = [], waiters = new Set();
  const node = key => { if (!nodes.has(key)) nodes.set(key, {}); return nodes.get(key); };
  const c = vm.createContext({ $, console, setTimeout, clearTimeout, pushedStateWaiters: waiters,
    cloneDashboardState: structuredClone, characterCommandMeta: () => ({}),
    setCharacter() {}, refresh: async () => {},
    StateDelta: { commands: { wait: async () => ({ status, reasonCode: 'DENIED' }) } },
    api: async (url) => {
      calls.push(url);
      assert.ok(['/api/skill-point', '/api/skill-automation'].includes(url));
      return { commandId: 7 };
    },
  });
  function $(key) { return node(key); }
  const start = app.indexOf("$('#skillList').onclick =");
  vm.runInContext(`let lastState = { character: { charId: 150001 }, derived: {
    skillPoint: 3, skills: [{ id: 1, level: 1 }], skillAutomation: {} } };
    ${fn('awaitPushed')}
    ${app.includes('function confirmLiveOnce(') ? 'async ' + fn('confirmLiveOnce') : ''}
    ${app.slice(start, app.indexOf("$('#firstJobChoices').onclick", start))}
    this.state = () => lastState;
    this.push = derived => { lastState = { ...lastState, derived }; for (const waiter of pushedStateWaiters) waiter(); };
  `, c);
  return { c, nodes, calls, waiters, node };
}

test('confirmed skill command succeeds without events API or rolling back the applied level', async () => {
  const h = rig(), button = { dataset: { skillId: '1' }, disabled: false };
  await h.node('#skillList').onclick({ target: { closest: () => button } });
  assert.match(h.node('#skillNotice').textContent, /伺服器已確認技能配點/);
  assert.equal(h.c.state().derived.skills[0].level, 2);
  assert.deepEqual(h.calls, ['/api/skill-point']);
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

test('rejected skill command still rolls back and reports its authority reason', async () => {
  const h = rig('REJECTED');
  await h.node('#skillList').onclick({ target: { closest: () => ({ dataset: { skillId: '1' } }) } });
  assert.equal(h.node('#skillNotice').textContent, 'DENIED');
  assert.equal(h.c.state().derived.skills[0].level, 1);
});
