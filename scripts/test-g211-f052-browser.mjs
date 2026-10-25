import test from 'node:test';
import assert from 'node:assert/strict';
import {browserFixture, changeAutomation} from './lib/f052-fixture.mjs';

// PLAN package 3: catch/finally/redraw never refresh a refused, non-admitted setting.
test('F052 browser refusal unlocks controls with no refresh, redraw or pushed wait', {timeout: 10000}, async () => {
  for (const mode of ['attack', 'selfRecovery', 'selfBuff']) {
    for (const choice of [{enabled: true}, {enabled: false}, {enabled: true, setting: true}]) {
      const h = browserFixture(), before = JSON.stringify(h.context.state());
      const {controls, done} = changeAutomation(h, {mode, ...choice});
      assert.equal(controls.every(control => control.disabled), true);
      await done;
      assert.equal(h.node('#skillNotice').textContent, '自動技能設定目前停用');
      assert.deepEqual(h.requests.map(({url, method}) => ({url, method})), [{url: '/api/skill-automation', method: 'POST'}]);
      assert.equal(h.requests[0].body.mode, mode);
      assert.equal(h.requests[0].body.enabled, choice.enabled);
      assert.deepEqual(h.effects, {refresh: 0, render: 0});
      assert.equal(controls.every(control => !control.disabled), true);
      assert.equal(h.waiters.size, 0);
      assert.equal(h.timers.size, 0);
      assert.equal(JSON.stringify(h.context.state()), before);
      assert.equal(Object.values(h.server.calls).every(count => count === 0), true);
    }
  }
});
