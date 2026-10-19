// G8L-211: 補給中 must stay on screen for at least 1.5 s whenever a resupply happens, even when the Native state
// flips back at once or the supply passes between two pushes. Real hub TCP -> relay -> broker -> SSE -> StateDelta
// client -> the title-bar label logic of app.js (afkStatusLabel) and the label hold.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { browserContext, createLatencyRig, sleep } from './g211-latency-harness.mjs';

const MIN_MS = 1500;
const source = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
// The exact label function of the page, evaluated in isolation.
const labelSource = source.slice(source.indexOf('const afkStatusSupplyPhases'), source.indexOf('// G8L-211: the only writer of the title-bar #status'));
const { afkStatusLabel } = vm.runInNewContext(`${labelSource}; ({ afkStatusLabel })`);

const allowedLabels = ['掛機中', '補給中', '待機中'];
const deathPhases = [...new Set([
  'RESPAWNING', 'DEAD', 'DEATH_STUCK', 'DEATH_RETURN_BLOCKED', 'DEATH_RETURN_IN_PROGRESS',
  ...['dashboard/app.js', 'dashboard/state-delta.js', 'dashboard/state-delta-view.js', 'dashboard.mjs',
    'persistent-agent/web-canary.mjs', 'dashboard/service-entry-messages.mjs']
    .flatMap(file => [...readFileSync(new URL(`../ops/ro-stack/${file}`, import.meta.url), 'utf8')
      .matchAll(/['"]([A-Z_]*(?:DEATH|STUCK)[A-Z_]*)['"]/g)].map(match => match[1])),
])];
const phases = [...deathPhases, 'SUPPLY', 'INVENTORY_MAINTENANCE', 'RETURN_TO_FARM',
  'AUTO_FARM', 'IDLE', 'RECOVERING', 'OFFLINE', null, undefined, '', 'UNKNOWN_PHASE'];
const expectedLabel = phase => phase === 'AUTO_FARM' ? '掛機中'
  : ['SUPPLY', 'INVENTORY_MAINTENANCE', 'RETURN_TO_FARM'].includes(phase) ? '補給中' : '待機中';

test('r14e8 title mapping: every phase has one of three labels; deaths and unknowns are standby', () => {
  for (const phase of phases) {
    const state = {running: true, derived: {runtimePhase: phase}};
    const label = afkStatusLabel(state);
    assert.ok(allowedLabels.includes(label), String(phase));
    assert.equal(label, expectedLabel(phase), String(phase));
    assert.equal(afkStatusLabel({...state, running: false}), '待機中');
    assert.equal(afkStatusLabel(state, true), '待機中');
    if (expectedLabel(phase) === '待機中' && phase !== 'IDLE') {
      assert.equal(afkStatusLabel({running: true, derived: {runtimePhase: phase,
        supplyPhase: 'SUPPLY', supplyCycle: {stage: 'buyAuto'}}}), '待機中', `stale supply: ${phase}`);
    }
  }
  for (const supplyPhase of deathPhases) {
    for (const runtimePhase of ['AUTO_FARM', 'SUPPLY', 'IDLE']) {
      assert.equal(afkStatusLabel({running: true, derived: {runtimePhase, supplyPhase,
        supplyCycle: {stage: 'buyAuto'}}}), '待機中', `supply death: ${supplyPhase}`);
    }
  }
  for (const state of [null, undefined, {}, {running: true}]) assert.equal(afkStatusLabel(state), '待機中');
});

function titlePage() {
  let now = 0, timer = null;
  const writes = [], titles = [], status = {textContent: '待機中'};
  const document = {get title() {return titles.at(-1) ?? '待機中';}, set title(value) {titles.push(value);}};
  const context = vm.createContext({document, $: () => status, StateDelta: {
    createLabelHold: options => browserContext.StateDelta.createLabelHold({...options, now: () => now,
      setTimer: (fn, ms) => {timer = {fn, at: now + ms}; return timer;}, clearTimer: () => {timer = null;}}),
  }});
  vm.runInContext(source.slice(source.indexOf('const afkStatusSupplyPhases'),
    source.indexOf('function setSupplyCycle(')) + '\nglobalThis.renderTitle = state => setAfkStatus(afkStatusLabel(state));', context);
  return {context, document, status, writes, titles,
    render(state) {context.renderTitle(state); writes.push(status.textContent);},
    tick(ms) {now += ms; if (timer && timer.at <= now) {const {fn} = timer; timer = null; fn();}},
  };
}

test('r14e8 actual title writer and StateDelta projection keep document.title and #status in the three-label set', () => {
  const html = readFileSync(new URL('../ops/ro-stack/dashboard/index.html', import.meta.url), 'utf8');
  assert.equal(html.match(/<title>(.*?)<\/title>/)[1], '待機中');
  assert.equal(html.match(/id="status">(.*?)<\/span>/)[1], '待機中');
  for (const phase of phases) {
    const p = titlePage();
    const state = {running: true, derived: {}};
    const patch = browserContext.StateDelta.project({phase}, 7, state, true);
    p.render({...state, ...patch, derived: {...state.derived, ...patch.derived}});
    const expected = patch.running === false ? '待機中' : expectedLabel(phase);
    assert.equal(p.status.textContent, expected, String(phase));
    assert.equal(p.document.title, expected, String(phase));
    assert.ok([...p.writes, ...p.titles].every(label => allowedLabels.includes(label)));
  }
});

test('r14e8 document.title shares the 1500ms supply hold before each death/unknown/idle/farm transition', () => {
  for (const phase of [...deathPhases, 'IDLE', null, undefined, '', 'UNKNOWN_PHASE', 'AUTO_FARM']) {
    const p = titlePage();
    const render = runtimePhase => p.render({running: true, derived: {runtimePhase}});
    render('SUPPLY');
    p.tick(100);
    render(phase);
    p.tick(1399);
    assert.equal(p.status.textContent, '補給中');
    assert.equal(p.document.title, '補給中');
    p.tick(1);
    assert.equal(p.status.textContent, expectedLabel(phase), String(phase));
    assert.equal(p.document.title, expectedLabel(phase), String(phase));
    assert.ok([...p.writes, ...p.titles].every(label => allowedLabels.includes(label)));
  }
});

function page() {
  const state = { running: true, derived: {} };
  const writes = [];
  const hold = browserContext.StateDelta.createLabelHold({ now: () => performance.now(), write: (label) => writes.push({ label, at: performance.now() }) });
  const callbacks = {
    apply(partial) {
      state.derived = { ...state.derived, ...partial.derived };
      if (partial.running !== undefined) state.running = partial.running;
      hold.show(afkStatusLabel(state));
    },
    flashSupply: () => hold.flash(),
  };
  // How long each 補給中 write stayed before the next label replaced it.
  const supplyShown = () => writes.flatMap((entry, i) => (entry.label === '補給中' && writes[i + 1] ? [writes[i + 1].at - entry.at] : []));
  return { callbacks, writes, supplyShown };
}

test('a SUPPLY phase that flips back to AUTO_FARM after 100 ms is shown for at least 1.5 s', async () => {
  const p = page();
  const rig = await createLatencyRig({ clientCallbacks: p.callbacks });
  try {
    rig.emitDelta({ phase: 'AUTO_FARM' });
    await sleep(50);
    rig.emitDelta({ phase: 'SUPPLY', cycles: { supply: 1 } });
    await sleep(100);
    rig.emitDelta({ phase: 'AUTO_FARM' });
    await sleep(MIN_MS + 300);
    const [shown] = p.supplyShown();
    assert.ok(shown >= MIN_MS - 1, `shown ${shown} ms`);
    assert.equal(p.writes.at(-1).label, '掛機中');
  } finally { await rig.close(); }
});

test('a resupply that the stream only reports through cycles.supply (no SUPPLY phase seen) is flashed for at least 1.5 s', async () => {
  const p = page();
  const rig = await createLatencyRig({ clientCallbacks: p.callbacks });
  try {
    rig.emitDelta({ phase: 'AUTO_FARM', cycles: { supply: 4 } });
    await sleep(50);
    assert.deepEqual(p.writes.map((w) => w.label), ['掛機中']);
    rig.emitDelta({ cycles: { supply: 5 } }); // the supply ran entirely between two pushes
    await sleep(MIN_MS + 300);
    const [shown] = p.supplyShown();
    assert.ok(shown >= MIN_MS - 1, `shown ${shown} ms`);
    assert.deepEqual(p.writes.map((w) => w.label), ['掛機中', '補給中', '掛機中']);
  } finally { await rig.close(); }
});

test('flash() before any show(): after the hold ends the label is not cleared to null/empty', () => {
  let t = 0;
  let pending = null;
  const writes = [];
  const hold = browserContext.StateDelta.createLabelHold({
    now: () => t,
    setTimer: (fn, ms) => { pending = { fn, at: t + ms }; return pending; },
    clearTimer: () => { pending = null; },
    write: (label) => writes.push(label),
  });
  hold.flash();
  assert.deepEqual(writes, ['補給中']);
  t += MIN_MS;
  pending.fn();
  assert.deepEqual(writes, ['補給中']);
  assert.ok(writes.every((label) => label != null && label !== ''));
});
