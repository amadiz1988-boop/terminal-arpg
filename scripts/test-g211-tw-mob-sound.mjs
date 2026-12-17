// G8L-211 R5 天翼怪受擊音效進場就備好（ops/ro-stack/dashboard/odin-tw-mob-sound.mjs）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installTwMobSound, TW_HIT_WAVS, TW_SOUND_TOUCH_MS } from '../ops/ro-stack/dashboard/odin-tw-mob-sound.mjs';

function scene() {
  const list = [], asked = [];
  const EntityManager = { add(entity) { list.push(entity); return entity; } };
  const Client = { loadFile(path, ...rest) { asked.push(path); assert.equal(rest.length, 0); } };
  const sound = installTwMobSound({ EntityManager, Client, each: cb => list.forEach(cb), isTw: entity => entity.tw === true });
  return { list, asked, EntityManager, sound };
}

test('沒有天翼怪的地圖：什麼都不載', () => {
  const s = scene();
  s.EntityManager.add({ tw: false });
  for (let t = 0; t <= 60000; t += 16) s.sound.frame(t);
  assert.deepEqual(s.asked, []);
});

test('第一隻天翼怪進場的下一格就載 11 個命中音（不等第一次被打）', () => {
  const s = scene();
  s.sound.frame(0);
  s.EntityManager.add({ tw: true });
  s.EntityManager.add({ tw: true });
  s.sound.frame(16);
  assert.deepEqual(s.asked, TW_HIT_WAVS.map(name => `data/wav/${name}`));
  assert.equal(new Set(TW_HIT_WAVS).size, 11);
  s.sound.frame(32);
  assert.equal(s.asked.length, 11, '同一批不重複要');
});

test('場上還有天翼怪：每 10 秒碰一次，不被 MemoryManager 的 30 秒回收；都離開後就不碰', () => {
  const s = scene();
  s.EntityManager.add({ tw: true });
  s.sound.frame(1000);
  assert.equal(s.asked.length, 11);
  s.sound.frame(1000 + TW_SOUND_TOUCH_MS - 1);
  assert.equal(s.asked.length, 11);
  s.sound.frame(1000 + TW_SOUND_TOUCH_MS);
  assert.equal(s.asked.length, 22);
  assert.ok(TW_SOUND_TOUCH_MS < 30000);
  s.list.length = 0;
  for (let t = 1000 + TW_SOUND_TOUCH_MS; t <= 200000; t += 500) s.sound.frame(t);
  assert.equal(s.asked.length, 22);
  assert.equal(s.sound.stats().loads, 2);
});

test('uninstall 還原 EntityManager.add；舞台每格呼叫 frame', () => {
  const s = scene();
  const wrapped = s.EntityManager.add;
  s.sound.uninstall();
  assert.notEqual(s.EntityManager.add, wrapped);
  const stage = readFileSync(new URL('../ops/ro-stack/dashboard/odin-rbl-stage.mjs', import.meta.url), 'utf8');
  assert.match(stage, /import \{ installTwMobSound \} from '\.\/odin-tw-mob-sound\.mjs'/);
  assert.match(stage, /twSound = installTwMobSound\(\{ EntityManager, Client, each: cb => EntityManager\.forEach\(cb\), isTw:/);
  assert.match(stage, /function minimapFrame\(tick\) \{[^}]*twSound\.frame\(tick\)/);
});
