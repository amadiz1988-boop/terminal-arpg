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
