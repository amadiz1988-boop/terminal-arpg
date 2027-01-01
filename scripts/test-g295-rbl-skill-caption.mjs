import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createRblFeed } from '../ops/ro-stack/dashboard/odin-rbl-feed.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard/vendor/rbl/Engine/MapEngine/Entity.js', import.meta.url), 'utf8');
const ZC = { NOTIFY_SKILL2: 1, USE_SKILL2: 2, USESKILL_ACK3: 3 };

for (const [e, key, fn, sk, original, expected] of [
  ['skl', 1, 'onEntityUseSkillToAttack', 253, 'Holy Cross', '聖十字攻擊'],
  ['cast', 3, 'onEntityCastSkill', 19, 'Fire Bolt', '火箭術'],
  ['use', 2, 'onEntityUseSkill', 28, 'Heal', '治癒術'],
  ['skl', 1, 'onEntityUseSkillToAttack', 99999, 'Untranslated', 'Untranslated'],
  ['use', 2, 'onEntityUseSkill', 99998, undefined, 'Unknown Skill'],
]) {
  test(`${e} ${sk} → ${expected} !!`, () => {
    // Run the real synchronous caption call without starting the renderer.
    const body = source.split(`function ${fn}(pkt) {`)[1].split('\n}')[0];
    const call = body.match(/srcEntity\.dialog\.set\([^;]+;/)[0];
    const calls = [];
    const dialog = Object.create({ set(...args) { calls.push(args); } });
    const hooks = new Map([[key, pkt => {
      assert.equal(pkt.SKID, sk);
      const SkillInfo = original ? { [sk]: { SkillName: original } } : {};
      runInNewContext(call, { pkt, srcEntity: { dialog }, SkillInfo });
    }]]);
    const feed = createRblFeed({ hooks, PACKET: { ZC }, playerDialog: id => id === 42 ? dialog : null });
    assert.equal(feed.feed({ e, sk, s: 42, t: 7 }), true);
    assert.deepEqual(calls, [key === 1 ? [expected + ' !!'] : [expected + ' !!', 'white']]);
    assert.equal(Object.hasOwn(dialog, 'set'), false);
  });
}

test('non-player, unrelated text and throwing handler', () => {
  const calls = [];
  const set = text => calls.push(text);
  const dialog = { set };
  const hooks = new Map([[1, pkt => {
    dialog.set('plain');
    dialog.set('Holy Cross !!');
    if (pkt.AID === 42) throw new Error('handler');
  }]]);
  const feed = createRblFeed({ hooks, PACKET: { ZC }, playerDialog: id => id === 42 ? dialog : null });
  feed.feed({ e: 'skl', s: 7, sk: 253 });
  assert.throws(() => feed.feed({ e: 'skl', s: 42, sk: 253 }), /handler/);
  assert.equal(dialog.set, set);
  assert.deepEqual(calls, ['plain', 'Holy Cross !!', 'plain', '聖十字攻擊 !!']);
});
