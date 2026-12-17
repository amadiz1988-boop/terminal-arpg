// J-D1 r3: real pointer events -> app -> admission -> queue -> writer; Native owns the result.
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
    const before = 'collectStatPoint(stat);';
    assert.equal(source.split(before).length, 3, 'both pointer and hold collection sites must mutate');
    source = source.replaceAll(before, 'void addStatusPoint(stat);');
  } else assert.equal(process.env.JD1_AMOUNT_MUTANT, undefined);
  return { format: 'module', shortCircuit: true, source: `export default ${JSON.stringify(source)};` };
} });
const { default: source } = await import(`${appUrl.href}?jd1-amount-source`);
hook.deregister();
const ast = ts.createSourceFile('app.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const start = ast.statements.findIndex(n => ts.isVariableStatement(n) && n.declarationList.declarations.some(d => d.name.getText(ast) === 'statHoldDelay'));
const end = ast.statements.findIndex(n => ts.isVariableStatement(n) && n.declarationList.declarations.some(d => d.name.getText(ast) === 'characterResetInfo'));
assert.ok(start >= 0 && end > start);
const classic = ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js']
  .map(name => readFileSync(new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url), 'utf8')).join('\n;\n');
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)); };

async function browser() {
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
      const reply = await server.send(path, body);
      assert.equal(reply.status, 202, JSON.stringify(reply));
      return reply.data;
    },
  });
  vm.runInContext(`${classic}\n;
    let lastState = { character: { charId: 7 }, derived: { str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, statusPoint: 100000, domainRevisions: { stat: 1 } } };
    const pendingItemCommands = new Map(), optimisticItemActions = new Map();
    function setCharacter(character, derived) { statDisplayDerived(character, derived); }
    ${ast.statements.slice(start, end).map(n => n.getText(ast)).join('\n')}
    globalThis.pending = () => statCommandQueue.length;
    globalThis.changeCharacter = () => { lastState.character = { charId: 8 }; appCommandScope(8); };
    globalThis.values = () => ({ ...statAuthoritativeState });
  `, context);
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
  return { server, requests, context, down, up, tick, click: stat => { down(stat); up(); },
    close: () => vm.runInContext('resetAppCommandScope()', context) };
}

test('J-D1 actual rapid clicks write one amount intent, capped at Native 100, and wait only for push', async () => {
  // Independent expectations: prompt r3 and Native PA amount 1..100; no Web numerical result inference.
  for (const [clicks, amount] of [[7, 7], [1000, 100]]) {
    const h = await browser();
    try {
      for (let i = 0; i < clicks; i++) h.click('str');
      await h.tick(300);
      assert.equal(h.requests.length, 1, `${clicks} clicks must make one POST`);
      assert.equal(h.server.statements.length, 1, `${clicks} clicks must make one SQL write`);
      assert.equal(h.server.rows.length, 1);
      assert.equal(h.requests[0].body.amount, amount);
      assert.deepEqual(h.server.rows[0].payload, { stat: 'str', amount });
      assert.equal(h.context.pending(), 1, '202 cannot settle an allocation');
      assert.equal(h.context.values().str, 1, 'no numerical optimism');
      const id = h.requests[0].body.commandId;
      h.context.StateDelta.commands.deliver({ command: { commandId: id, charId: 7, action: 'allocate_stat_point', status: 'CONFIRMED',
        receipt: { stat: 'str', value: 4, points: 99994, applied: 3 } } });
      await flush();
      assert.equal(h.context.pending(), 0, 'Native may partially apply the amount');
      assert.equal(h.context.values().str, 1, 'only field deltas change displayed numbers');
      assert.equal(h.requests.length, 1, 'no refresh, polling, replacement POST or readback');
    } finally { h.close(); }
  }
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
  const h = await browser();
  try {
    h.click('str'); h.click('str'); h.click('agi'); await h.tick(300);
    assert.equal(h.server.rows.length, 2);
    assert.deepEqual(h.server.rows.map(row => row.payload), [{ stat: 'str', amount: 2 }, { stat: 'agi', amount: 1 }]);
    assert.equal(new Set(h.server.rows.map(row => row.commandId)).size, 2);
  } finally { h.close(); }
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

test('J-D1 a held press collects one amount and a changed character cannot send an old batch', async () => {
  const h = await browser();
  try {
    h.down(); await h.tick(900); h.up(); await h.tick(300);
    assert.equal(h.server.rows.length, 1, 'hold must not flush its initial point separately');
    assert.equal(h.server.rows[0].payload.amount, 4);
    h.click('agi'); h.context.changeCharacter(); await h.tick(300);
    assert.equal(h.requests.length, 1, 'unsent old-character input cannot leak to a new session');
  } finally { h.close(); }
});
