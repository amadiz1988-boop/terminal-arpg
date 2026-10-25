import test from 'node:test';
import assert from 'node:assert/strict';
import {browserFixture, changeAutomation, serverFixture} from './lib/f052-fixture.mjs';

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

test('F052 definite refusal restores the authoritative toggle and thresholds locally', {timeout: 10000}, async () => {
  for (const mode of ['attack', 'selfRecovery', 'selfBuff']) {
    for (const selected of [false, true]) {
      const h = browserFixture(), slotKey = mode === 'attack' ? 'attack' : mode === 'selfRecovery' ? 'self' : 'buff';
      const active = selected ? {handle: 'AL_HEAL', minimumSp: 30, hpBelow: 50} : {handle: 'OTHER', minimumSp: 40, hpBelow: 90};
      h.context.push({skills: [{id: 1, level: 1}], skillAutomation: {[slotKey]: active}});
      const {controls, done} = changeAutomation(h, {mode, enabled: !selected, minimumSp: 10, hpBelow: 80});
      await done;
      assert.equal(controls[0].checked, selected);
      assert.equal(controls[1].value, String(selected ? 30 : 20));
      if (mode === 'selfRecovery') assert.equal(controls[2].value, String(selected ? 50 : 70));
      assert.deepEqual(h.effects, {refresh: 0, render: 0});
    }
  }
});

test('F052 transport errors also unlock only the local controls, without refresh', {timeout: 10000}, async () => {
  const h = browserFixture({failure: new Error('離線測試錯誤')}), {controls, done} = changeAutomation(h);
  await done;
  assert.equal(h.node('#skillNotice').textContent, '離線測試錯誤');
  assert.equal(h.requests.length, 1);
  assert.deepEqual(h.effects, {refresh: 0, render: 0});
  assert.equal(controls.every(control => !control.disabled), true);
  assert.equal(controls[0].checked, true, 'transport uncertainty must not roll back the input');
  assert.equal(h.waiters.size + h.timers.size, 0);
});

test('F052 diagnostic push and deadline paths keep their semantics with zero finally refresh', {timeout: 10000}, async () => {
  for (const confirmed of [true, false]) {
    const h = browserFixture({server: serverFixture({mode: 'isolated-test'})});
    const {controls, done} = changeAutomation(h);
    await h.waitStarted;
    assert.equal(controls.every(control => control.disabled), true);
    assert.equal(h.waiters.size, 1);
    if (confirmed) h.context.push({skills: [{id: 1, level: 1}], skillAutomation: {attack: {handle: 'AL_HEAL', minimumSp: 20}}});
    else {
      const entry = [...h.timers].find(([, timer]) => timer.ms === 15000);
      assert.ok(entry);
      entry[1].cb();
    }
    await done;
    assert.equal(h.node('#skillNotice').textContent, confirmed ? '掛機技能已生效，角色保持在線' : '遊戲伺服器尚未確認技能設定');
    assert.deepEqual(h.effects, {refresh: 0, render: confirmed ? 1 : 0});
    assert.equal(controls.every(control => !control.disabled), true);
    assert.equal(h.waiters.size + h.timers.size, 0);
    assert.equal(h.requests.length, 1);
  }
});
