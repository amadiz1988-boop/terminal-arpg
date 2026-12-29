// J-D1 r3: real pointer events -> plan -> 套用 -> admission -> queue -> writer; Native owns the result.
// 12/24 (user approved 先排好再套用): ＋／− change only the page's plan; 套用 sends one command per stat, one after another.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { randomUUID } from 'node:crypto';
import vm from 'node:vm';
import ts from 'typescript';
import { fixture } from './test-jd1-allocation-boundary.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const appUrl = new URL('../ops/ro-stack/dashboard/app.js', import.meta.url);
const hook = registerHooks({ load(url, context, next) {
  if (url !== `${appUrl.href}?jd1-amount-source`) return next(url, context);
  let source = playerPageSource();
  if (process.env.JD1_AMOUNT_MUTANT === 'unmerged') {
    const before = 'else statPlan.presses.push(stat);';
    assert.equal(source.split(before).length, 2, 'the one place a press is collected must mutate');
    source = source.replaceAll(before, 'else void addStatusPoint(stat);');
  } else assert.equal(process.env.JD1_AMOUNT_MUTANT, undefined);
  return { format: 'module', shortCircuit: true, source: `export default ${JSON.stringify(source)};` };
} });
const { default: source } = await import(`${appUrl.href}?jd1-amount-source`);
hook.deregister();
const ast = ts.createSourceFile('app.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const start = ast.statements.findIndex(n => ts.isVariableStatement(n) && n.declarationList.declarations.some(d => d.name.getText(ast) === 'statHoldDelay'));
const end = ast.statements.findIndex(n => n.getText(ast).startsWith("$('#statPlanApply').onclick =")) + 1; // the plan's last line: what follows lives in player-account.js
assert.ok(start >= 0 && end > start);
const classic = ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js']
  .map(name => readFileSync(new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url), 'utf8')).join('\n;\n');
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)); };

async function browser({ points = 100000, api = null } = {}) {
  const server = await fixture(), requests = [], timers = new Map(), nodes = new Map(), listeners = new Map();
  let now = 0, timerId = 0;
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, { textContent: '', addEventListener: (type, fn) => listeners.set(`${id}:${type}`, fn) });
    return nodes.get(id);
  };
  const context = vm.createContext({ console, AbortController, crypto: { randomUUID },
    performance: { now: () => now }, Date,
    setTimeout: (fn, ms) => { timers.set(++timerId, { fn, at: now + ms }); return timerId; },
    clearTimeout: id => timers.delete(id),
    $: node, window: { addEventListener: (type, fn) => listeners.set(type, fn) },
    stateStreamSession: { isTaken: () => false, generation: () => 1 },
    statCost: value => 2 + Math.floor((value - 1) / 10),
    beginExperienceTrace: () => null, markExperienceRequest() {}, markExperienceResponse() {},
    markExperienceAuthoritative() {}, settleExperienceTrace() {},
    api: async (path, options) => {
      const body = JSON.parse(options.body); requests.push({ path, body });
      if (api) return api(body, requests.length);
      const reply = await server.send(path, body);
      assert.equal(reply.status, 202, JSON.stringify(reply));
      return reply.data;
    },
  });
  vm.runInContext(`${classic}\n;
    let lastState = { character: { charId: 7 }, derived: { str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, statusPoint: ${points}, domainRevisions: { stat: 1 } } };
    const pendingItemCommands = new Map(), optimisticItemActions = new Map();
    function setCharacter(character, derived) { globalThis.plan = statPlanFor(statDisplayDerived(character, derived)); }
    ${ast.statements.slice(start, end).map(n => n.getText(ast)).join('\n')}
    globalThis.push = values => { Object.assign(lastState.derived, values); lastState.derived.domainRevisions = { stat: lastState.derived.domainRevisions.stat + 1 }; setCharacter(lastState.character, lastState.derived); };
    globalThis.leave = dropStatPlan;
    globalThis.pending = () => statCommandQueue.length;
    globalThis.changeCharacter = () => { lastState.character = { charId: 8 }; appCommandScope(8); };
    globalThis.values = () => ({ ...statAuthoritativeState });
  `, context);
  // Native's own frame: the receipt row, then the new values
  const settle = async (row, values = {}) => {
    const { commandId } = requests.at(-1).body;
    context.StateDelta.commands.deliver({ command: { commandId, charId: 7, action: 'allocate_stat_point', ...row } });
    context.push(values); await flush();
  };
  const button = stat => ({ dataset: { stat }, setPointerCapture() {}, hasPointerCapture: () => false });
  const down = (stat = 'str') => listeners.get('#stats:pointerdown')({ target: { closest: () => button(stat) }, pointerId: 1, button: 0, preventDefault() {} });
  const up = () => listeners.get('pointerup')({ pointerId: 1 });
  const tick = async ms => {
    const until = now + ms;
    while (true) {
      const due = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]); now = due[1].at; due[1].fn(); await flush();
    }
    now = until; await flush();
  };
  const less = stat => { listeners.get('#stats:pointerdown')({ target: { closest: () => ({ ...button(), dataset: { statLess: stat } }) }, pointerId: 1, button: 0, preventDefault() {} }); up(); };
  return { server, requests, context, down, up, tick, settle, less, click: stat => { down(stat); up(); }, apply: async () => { node('#statPlanApply').onclick(); await flush(); },
    notice: () => node('#statNotice').textContent, count: () => ({ ...context.plan.count }), left: () => context.plan.left,
    close: () => vm.runInContext('resetAppCommandScope()', context) };
}

const confirmed = (stat, value, points, applied) => ({ status: 'CONFIRMED', receipt: { stat, value, points, applied } });

test('J-D1 presses only plan; 套用 writes one amount intent, and only Native settles it', async () => {
  const h = await browser();
  try {
    for (let i = 0; i < 7; i++) h.click('str');
    await h.tick(2000);
    assert.equal(h.requests.length, 0, 'a press sends nothing');
    assert.deepEqual([h.count(), h.left()], [{ str: 7 }, 100000 - 14]);
    await h.apply();
    assert.equal(h.requests.length, 1, 'seven presses make one POST'); assert.equal(h.server.statements.length, 1, 'and one SQL write');
    assert.deepEqual(h.server.rows[0].payload, { stat: 'str', amount: 7 });
    assert.equal(h.context.pending(), 1, '202 cannot settle an allocation');
    assert.equal(h.context.values().str, 1, 'no numerical optimism');
    h.click('agi'); assert.deepEqual(h.count(), { str: 7 }, 'the plan is closed while it is being sent');
    await h.settle(confirmed('str', 4, 99994, 3));
    assert.equal(h.context.pending(), 0, 'Native may partially apply the amount');
    assert.equal(h.context.values().str, 1, 'only field deltas change displayed numbers');
    assert.deepEqual(h.count(), { str: 7 }, 'until the new value arrives the shown sum stays');
    h.context.push({ str: 4, statusPoint: 99994 });
    assert.deepEqual(h.count(), { str: 4 }, 'what was added leaves the plan, what was not stays');
    assert.equal(h.notice(), '已加：力量 +3。沒加：力量 +4（能力點數不足，無法完成這次配點）。剩 99994 點。');
    assert.equal(h.requests.length, 1, 'no refresh, polling, replacement POST or readback');
  } finally { h.close(); }
});

test('J-D1 a stat over 100 goes in two commands and never past 130', async () => {
  const h = await browser();
  try {
    for (let i = 0; i < 1000; i++) h.click('str');
    assert.deepEqual(h.count(), { str: 129 });
    await h.apply(); assert.equal(h.requests.length, 1);
    await h.settle(confirmed('str', 101, 90000, 100), { str: 101, statusPoint: 90000 });
    assert.equal(h.requests.length, 2); assert.deepEqual(h.server.rows.map(row => row.payload.amount), [100, 29]);
    await h.settle(confirmed('str', 130, 80000, 29), { str: 130, statusPoint: 80000 });
    assert.deepEqual(h.count(), {}); assert.equal(h.notice(), '已加：力量 +129。剩 80000 點。');
  } finally { h.close(); }
});

test('J-D1 several stats go one after another; a refusal stops the rest and says which', async () => {
  const h = await browser();
  try {
    for (const stat of ['str', 'luk', 'str', 'agi']) h.click(stat);
    await h.apply();
    assert.deepEqual(h.requests.map(r => [r.body.stat, r.body.amount]), [['str', 2]], 'the second waits for the first');
    await h.settle(confirmed('str', 3, 96, 2), { str: 3, statusPoint: 96 });
    assert.deepEqual(h.requests.map(r => r.body.stat), ['str', 'luk']);
    await h.settle({ status: 'REJECTED', reasonCode: 'stat_cap_reached' });
    assert.equal(h.requests.length, 2, 'nothing after a refusal');
    assert.equal(h.notice(), '已加：力量 +2。沒加：幸運 +1、敏捷 +1（這項能力值已達目前上限，無法繼續配點）。剩 96 點。');
    assert.deepEqual(h.count(), { luk: 1, agi: 1 }, 'the player may change or apply it again');
  } finally { h.close(); }
});

test('J-D1 a connection lost half way: the unknown one is never sent again, the rest is not claimed', async () => {
  const h = await browser({ api: (body, n) => { if (n === 1) return { accepted: true, commandId: body.commandId }; throw Object.assign(new Error('offline'), { acceptanceUnknown: true }); } });
  try {
    for (const stat of ['str', 'vit', 'dex']) h.click(stat);
    await h.apply();
    await h.settle(confirmed('str', 2, 50, 1), { str: 2, statusPoint: 50 });
    assert.equal(h.requests.length, 2); await h.tick(14000); assert.equal(h.notice(), '結果確認中'); await h.tick(1500);
    assert.equal(h.notice(), '已加：力量 +1。體質 +1 的結果還在確認，請以上面的數字為準，先不要重複加。還沒送出：靈巧 +1。剩 50 點。');
    assert.deepEqual(h.count(), { dex: 1 }); await h.tick(60000); assert.equal(h.requests.length, 2);
  } finally { h.close(); }
});

test('J-D1 leaving the page gives the plan up, and half way sends nothing more', async () => {
  const h = await browser();
  try {
    h.click('str'); h.context.leave(); assert.deepEqual(h.count(), {}); await h.apply(); assert.equal(h.requests.length, 0);
    h.click('str'); h.click('agi'); await h.apply(); h.context.leave();
    await h.settle(confirmed('str', 2, 90, 1), { str: 2, statusPoint: 90 });
    assert.deepEqual(h.requests.map(r => r.body.stat), ['str']); assert.deepEqual(h.count(), {});
  } finally { h.close(); }
});

test('J-D1 the plan never costs more than the points there are, also when the server takes some away', async () => {
  const h = await browser({ points: 7 });
  try {
    for (const stat of ['str', 'agi', 'luk', 'dex']) h.click(stat);
    assert.deepEqual([h.count(), h.left()], [{ str: 1, agi: 1, luk: 1 }, 1], 'the fourth does not fit');
    h.less('agi'); h.less('agi'); assert.deepEqual([h.count(), h.left()], [{ str: 1, luk: 1 }, 3]);
    h.context.push({ statusPoint: 3 }); assert.deepEqual([h.count(), h.left()], [{ str: 1 }, 1], 'the last press goes first');
  } finally { h.close(); }
});

test('J-D1 amount intent keeps the legacy default, rejects malformed counts, and separates stat batches', async () => {
  const server = await fixture();
  for (const amount of [0, 101, -1, 1.5, '7', null]) {
    const reply = await server.send('/api/status-point', { commandId: randomUUID(), stat: 'str', amount });
    assert.equal(reply.status, 400);
    assert.equal(server.statements.length, 0);
  }
  const reply = await server.send('/api/status-point', { commandId: randomUUID(), stat: 'str' });
  assert.equal(reply.status, 202);
  assert.deepEqual(server.rows[0].payload, { stat: 'str' }, 'omitted amount preserves legacy identity');
});

test('J-D1 switching character during a held gesture cannot recreate the old input for the new character', async () => {
  const h = await browser();
  try {
    h.down(); await h.tick(400); h.context.changeCharacter();
    await h.tick(900); h.up(); await h.tick(300);
    assert.equal(h.requests.length, 0, 'hold repeats cannot create commands for a newly selected character');
    assert.equal(h.server.statements.length, 0);
  } finally { h.close(); }
});

test('J-D1 a held press goes on by itself and a changed character starts without a plan', async () => {
  const h = await browser();
  try {
    h.down(); await h.tick(900); h.up(); await h.tick(300);
    assert.deepEqual(h.count(), { str: 4 });
    h.context.changeCharacter(); await h.apply();
    assert.equal(h.requests.length, 0, 'the old character\'s plan cannot leak to a new session');
  } finally { h.close(); }
});
