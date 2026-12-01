import assert from 'node:assert/strict';
import test from 'node:test';
import { attackActCues } from '../ops/ro-stack/dashboard/combat-timeline.mjs';
import { attackActFacts, projectPlayerCombatEvent } from '../ops/ro-stack/dashboard/player-combat-event.mjs';
import { item } from './fixtures/g285-combat-frame.mjs';
const event = (patch = {}) => item(1, { eventType: 'ATTACK_ACT', source: patch.skl ? 'rathena.clif.skill_damage' : 'rathena.clif.damage',
  facts: { s: 2000001, t: 110000123, sk: 'pc', tk: 'mob', sc: 0, tc: 1002, amo: 500, dmo: 288, dmg: 101, dmg2: 0, div: 1, ty: 0, skl: 0, lv: 0, ...patch } });
const cues = patch => attackActCues(event(patch), 1000).cues;
const titles = patch => cues(patch).filter(c => c.kind === 'combo').map(c => [c.t, c.damage, c.final, c.blue]);
test('Lucky: target attachment now, not a hit or a delayed sound', () => {
  const got = cues({ ty: 11, dmg: 0 });
  assert.deepEqual(got.filter(c => c.kind === 'lucky').map(c => [c.t, c.entity]), [[1000, 110000123]]);
  assert.equal(got.filter(c => c.kind === 'hit').length, 0);
});
test('normal combo: RBL intermediate and final totals, without rounded-segment loss', () => {
  for (const ty of [8, 9, 13]) {
    assert.deepEqual(titles({ ty, div: 2 }), [[1500, 50, false, false], [1700, 101, true, false]]);
    assert.deepEqual(titles({ ty, dmg: 1, div: 2 }), [[1700, 1, true, false]]);
    assert.deepEqual(titles({ ty, dmg: 0, div: 2 }), []);
  }
});
test('dual wield combo: +0, +100, +350, full left total; hit cues remain separate', () => {
  assert.deepEqual(titles({ ty: 13, div: 2, dmg2: 31 }), [[1500, 50, false, false], [1600, 101, false, false], [1850, 132, true, false]]);
  assert.deepEqual(cues({ ty: 0, dmg2: 31 }).filter(c => c.kind === 'hit').map(c => [c.t, c.damage, c.hand]),
    [[1500, 101, 'right'], [1850, 31, 'left']]);
});
test('skill combo: +200 each, 3000 ms title final flag; original SkillBlueCombo list', () => {
  assert.deepEqual(titles({ skl: 19, div: 3, dmg: 100 }), [[1500, 33, false, false], [1700, 66, false, false], [1900, 100, true, false]]);
  for (const skl of [413, 415, 417, 419, 421, 2332]) {
    assert.deepEqual(titles({ skl, div: 2, dmg: 100 }), [[1500, 50, false, true], [1700, 100, true, true]]);
  }
  assert.deepEqual(titles({ skl: 19, div: 2, tk: 'pc', tc: 0 }), []);
});
test('signed skill lv: -1 / -2 survive both public validators unchanged', () => {
  for (const lv of [-1, -2, 0, 10]) {
    const e = event({ skl: 19, lv });
    assert.equal(attackActFacts(e)?.lv, lv);
    const row = projectPlayerCombatEvent({ ...e, runtimeInstanceId: e.eventId.split(':')[0], accountId: 2000001,
      charId: 150001, occurredAt: new Date(e.atMs).toISOString() }, () => '技能', { pushed: true });
    assert.equal(row?.facts.lv, lv);
    assert.equal(attackActCues(e, 0)?.cues.filter(c => c.kind === 'hit').length, 1);
  }
  for (const lv of [NaN, 1.2, '1', Infinity]) assert.equal(attackActFacts(event({ skl: 19, lv })), null);
});
