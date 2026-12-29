// 航班顯示：狀態跟著班表走、沒有停飛通知就不會出現延誤或取消、看板順序與內容
import assert from 'node:assert/strict';
import test from 'node:test';
import { left, station, status } from '../ops/ro-stack/dashboard/odin-flight-board.mjs';
import { flight } from '../ops/ro-stack/dashboard/odin-ship-motion.mjs';
import { shutAt } from '../ops/ro-stack/dashboard/odin-ship-lines.mjs';

const E = Date.UTC(2026, 11, 29, 6, 16), S = 1000, epochs = { air: E, ship: E };
test('狀態照時刻走一遍', () => {
  for (const [kind, words] of [['air', ['準時', '開放登艇', '最後登艇', '登艇截止', '已起飛', '即將降落', '已抵達']], ['ship', ['準時', '開放登船', '最後登船', '登船截止', '已開船', '即將進港', '已抵達']]]) {
    const f = flight(kind, 0, E), seen = [];
    for (let t = f.openAt - 5 * S; t <= f.arriveAt + 5 * S; t += S) { const { text } = status(f, t); if (seen.at(-1) !== text) seen.push(text); }
    assert.deepEqual(seen, words);
    assert.equal(f.departAt - shutAt(f), 60 * S); for (const [t, key] of [[shutAt(f) - 60 * S - 1, 'open'], [shutAt(f) - 60 * S, 'last'], [shutAt(f) - 1, 'last'], [shutAt(f), 'closed'], [f.departAt - 1, 'closed'], [f.departAt, 'gone']]) assert.equal(status(f, t).key, key); // 起飛前一分鐘截止
  }
});
test('延誤、取消只聽伺服器的', () => { const f = flight('air', 0, E); assert.equal(status(f, E, { 'air-0': 'late' }).text, '延誤'); assert.equal(status(f, E, { 'air-0': 'cancel' }).text, '取消'); assert.equal(status(f, E, { 'air-4': 'late' }).text, '開放登艇'); });
test('看板只列本站：出發三班、抵達三班，照時間排，不列已經走掉的', () => {
  for (const here of ['einbroch', 'yuno', 'lighthalzen', 'izlude', 'alberta']) for (let t = 0; t < 3600; t += 7) { const now = E + t * S, L = station(here, now, epochs), times = [L.out.map(q => q.f.departAt), L.in.map(q => q.f.arriveAt)];
    assert.ok(L.out.length === 3 && L.in.length === 3 && L.out.every(q => q.f.from === here && now < q.f.departAt + 20 * S) && L.in.every(q => q.f.to === here && now < q.f.arriveAt + 120 * S)); for (const v of times) assert.deepEqual(v, [...v].sort((a, b) => a - b)); }
  const L = station('einbroch', E + 6 * S, epochs); assert.deepEqual(L.out[0].via, ['lighthalzen', 'izlude']); assert.deepEqual(L.out.map(q => q.f.code), ['G8-211', 'G8-211', 'G8-211']); assert.deepEqual(L.in.map(q => [q.f.code, status(q.f, E + 6 * S).key]), [['G8-214', 'there'], ['G8-214', 'due'], ['G8-214', 'due']]);
  assert.deepEqual(new Set(station('izlude', E, epochs).out.map(q => q.f.kind)), new Set(['air', 'ship'])); assert.deepEqual(station('alberta', E, epochs).out[0].via, []);
});
test('倒數不會變負', () => { assert.equal(left(65999), '1:05'); assert.equal(left(-5), '0:00'); });
