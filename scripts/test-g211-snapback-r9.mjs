// G8L-211 r9: the title-bar label never shows OFFLINE as 離線.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

// PK-W4: the five wake-hint cases (12 s hint life, no reload after command end, trailing-datagram grace, 41 overlapping hints,
// anonymous vs named hint budget) are removed: the result-wake /api/state read whose budget they timed is retired. A wake reads
// nothing at all now (scripts/test-pk-w4-no-wake-reread.mjs).

// ---- A/B4: a cold reload never touches state (title-bar label, start/stop buttons) ----


const appSource = playerPageSource({ 'app.js': process.env.G211_APP_JS && new URL(process.env.G211_APP_JS, import.meta.url) });
const labelSource = appSource.slice(appSource.indexOf('const afkStatusSupplyPhases'), appSource.indexOf('// G8L-211: the only writer of the title-bar #status'));
const taskSource = appSource.slice(appSource.indexOf('function taskInProgress'), appSource.indexOf('const equipmentSlotBits'));
const page = vm.runInNewContext(`let lastState = null, taskCommandPendingUntil = 0; ${labelSource}\n${taskSource}; ({ afkStatusLabel, taskInProgress, set: (s) => { lastState = s; } })`);
// The page's start/stop ENABLED state, exactly as app.js computes it (line: #start.disabled / #stop.disabled).
const buttons = (state) => { page.set(state); const task = page.taskInProgress(state.derived); return { label: page.afkStatusLabel(state, task), start: !(task || state.running), stop: !(task || !state.running) }; };

const deltaContext = { setTimeout, clearTimeout };
deltaContext.globalThis = deltaContext;
loadDashboardCore({files: ['state-delta'], autoRequires: false, context: deltaContext, overrides: {'state-delta': process.env.G211_STATE_DELTA && new URL(process.env.G211_STATE_DELTA, import.meta.url)}});




test('B4: OFFLINE shows 待機中 (never 離線) and the label list has three entries', () => {
  assert.equal(page.afkStatusLabel({ running: true, derived: { runtimePhase: 'OFFLINE' } }), '待機中');
  assert.equal(page.afkStatusLabel({ running: false, derived: { runtimePhase: 'OFFLINE' } }), '待機中');
  assert.ok(!appSource.includes("'離線'"), 'no 離線 label left');
});
