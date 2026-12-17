// I-22: a pushed Native snapshot at max level shows MAX, not an experience percent.
// The sentinel is Native's own: pc_nextbaseexp / pc_nextjobexp return MAX_LEVEL_BASE_EXP
// 99999999 / MAX_LEVEL_JOB_EXP 999999999 exactly when pc_is_maxbaselv / pc_is_maxjoblv
// (src/map/pc.cpp, src/config/const.hpp). The frame carries that pair as nxt
// (persistent_agent_notify_glue.inc). No SQL flag and no timer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { projectLiveSnapshot } from '../ops/ro-stack/web-observation.mjs';
import { createPushReadModel } from '../ops/ro-stack/dashboard-push-read-model.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const MAX_LEVEL_BASE_EXP = 99999999;
const MAX_LEVEL_JOB_EXP = 999999999;
const app = playerPageSource();

function actual(source, name) {
  const match = source.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'));
  assert.ok(match, `missing function ${name}`);
  return match[0];
}

function screen() {
  const nodes = new Map();
  const context = vm.createContext({
    $: (selector) => {
      if (!nodes.has(selector)) nodes.set(selector, { style: {} });
      return nodes.get(selector);
    },
    window: {}, nativeLogCharacterId: 2, updateNativeLogMap: () => {}, jobNames: {}, mapNames: {},
    pct: (value, max) => `${max > 0 ? Math.min(100, value / max * 100) : 0}%`,
  });
  vm.runInContext(['finiteNumber', 'expProgressText', 'expProgressDetail', 'setCharacterHeader']
    .map((name) => actual(app, name)).join('\n'), context);
  return {
    nodes,
    show(snapshot) {
      context.snapshot = snapshot;
      vm.runInContext('setCharacterHeader({charId:2,name:"fixture",classId:1}, snapshot)', context);
    },
  };
}

function pushed(nxt, exp = [250, 1000]) {
  const frame = { f: { nxt, exp, lv: [30, 20], job: 1, name: 'fixture' }, epoch: 'e1', seq: 1, updatedAt: 1000, sentAt: {} };
  return projectLiveSnapshot(
    createPushReadModel({ mirror: () => frame }).snapshot({ characterId: 2, characterName: 'fixture' }),
    'COMBAT_PAGE',
  );
}

test('a pushed max-level sentinel shows MAX and fills the bar, with no experience percent', () => {
  const view = screen();
  view.show(pushed([MAX_LEVEL_BASE_EXP, MAX_LEVEL_JOB_EXP], [0, 0]));
  assert.equal(view.nodes.get('#baseExp').textContent, 'MAX');
  assert.equal(view.nodes.get('#jobExp').textContent, 'MAX');
  assert.equal(view.nodes.get('#baseExp').title, '已達最高等級');
  assert.equal(view.nodes.get('#jobExp').title, '已達最高等級');
  assert.equal(view.nodes.get('#baseExp').textContent.includes('%'), false);
  assert.equal(view.nodes.get('#jobExp').textContent.includes('%'), false);
  assert.equal(view.nodes.get('#baseBar').style.width, '100%');
  assert.equal(view.nodes.get('#jobBar').style.width, '100%');
});

test('base and job max flags follow their own Native sentinel', () => {
  const baseOnly = screen();
  baseOnly.show(pushed([MAX_LEVEL_BASE_EXP, 2000], [0, 1000]));
  assert.equal(baseOnly.nodes.get('#baseExp').textContent, 'MAX');
  assert.match(baseOnly.nodes.get('#jobExp').textContent, /50\.0%/);
  assert.equal(baseOnly.nodes.get('#baseBar').style.width, '100%');
  assert.equal(baseOnly.nodes.get('#jobBar').style.width, '50%');

  const jobOnly = screen();
  jobOnly.show(pushed([1000, MAX_LEVEL_JOB_EXP], [250, 0]));
  assert.match(jobOnly.nodes.get('#baseExp').textContent, /25\.0%/);
  assert.equal(jobOnly.nodes.get('#jobExp').textContent, 'MAX');
  assert.equal(jobOnly.nodes.get('#baseBar').style.width, '25%');
  assert.equal(jobOnly.nodes.get('#jobBar').style.width, '100%');
});

test('a pushed requirement below the sentinel still shows the experience percent', () => {
  const view = screen();
  view.show(pushed([1000, 2000]));
  assert.match(view.nodes.get('#baseExp').textContent, /250 \/ 1,000 EXP · 25\.0%/);
  assert.match(view.nodes.get('#jobExp').textContent, /1,000 \/ 2,000 EXP · 50\.0%/);
  assert.equal(view.nodes.get('#baseExp').textContent === 'MAX', false);
  assert.equal(view.nodes.get('#jobExp').textContent === 'MAX', false);
  assert.equal(view.nodes.get('#baseBar').style.width, '25%');
  assert.equal(view.nodes.get('#jobBar').style.width, '50%');
});

test('a pushed frame without nxt never shows MAX', () => {
  const frame = { f: { exp: [250, 1000], lv: [30, 20], job: 1, name: 'fixture' }, epoch: 'e1', seq: 1, updatedAt: 1000, sentAt: {} };
  const snapshot = createPushReadModel({ mirror: () => frame }).snapshot({ characterId: 2, characterName: 'fixture' });
  assert.equal('baseLevelMaxed' in snapshot, false);
  assert.equal('jobLevelMaxed' in snapshot, false);
  const view = screen();
  view.show(projectLiveSnapshot(snapshot, 'COMBAT_PAGE'));
  assert.match(view.nodes.get('#baseExp').textContent, /同步中/);
  assert.match(view.nodes.get('#jobExp').textContent, /同步中/);
  assert.equal(view.nodes.get('#baseExp').textContent === 'MAX', false);
  assert.equal(view.nodes.get('#jobExp').textContent === 'MAX', false);
});

test('a number one below either sentinel is not max level', () => {
  const view = screen();
  view.show(pushed([MAX_LEVEL_BASE_EXP - 1, MAX_LEVEL_JOB_EXP - 1], [0, 0]));
  assert.match(view.nodes.get('#baseExp').textContent, /0\.0%/);
  assert.match(view.nodes.get('#jobExp').textContent, /0\.0%/);
  assert.equal(view.nodes.get('#baseExp').textContent === 'MAX', false);
  assert.equal(view.nodes.get('#jobExp').textContent === 'MAX', false);
});
