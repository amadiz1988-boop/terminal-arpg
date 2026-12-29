// 航班顯示：狀態跟著班表走、沒有停飛通知就不會出現延誤或取消、看板順序與內容
import assert from 'node:assert/strict';
import test from 'node:test';
import { departures, left, status } from '../ops/ro-stack/dashboard/odin-flight-board.mjs';
import { flight } from '../ops/ro-stack/dashboard/odin-ship-motion.mjs';

const E = Date.UTC(2026, 11, 29, 6, 16), S = 1000, epochs = { air: E, ship: E };
test('狀態照時刻走一遍', () => {
  for (const [kind, words] of [['air', ['準時', '開放登艇', '最後召集', '停止登艇', '已起飛', '即將降落', '已抵達']], ['ship', ['準時', '開放登船', '最後召集', '停止登船', '已開船', '即將進港', '已抵達']]]) {
    const f = flight(kind, 0, E), seen = [];
    for (let t = f.openAt - 5 * S; t <= f.arriveAt + 5 * S; t += S) { const { text } = status(f, t); if (seen.at(-1) !== text) seen.push(text); }
    assert.deepEqual(seen, words);
    assert.equal(status(f, f.departAt - 1).key, 'last'); assert.equal(status(f, f.departAt).key, 'closed'); // 伺服器在起飛那一刻起拒絕登船
  }
});
test('延誤、取消只聽伺服器的', () => { const f = flight('air', 0, E); assert.equal(status(f, E, { 'air-0': 'late' }).text, '延誤'); assert.equal(status(f, E, { 'air-0': 'cancel' }).text, '取消'); assert.equal(status(f, E, { 'air-4': 'late' }).text, '開放登艇'); });
test('看板：照時間排、不列已經走掉的、同一分鐘本站先', () => {
  for (let t = 0; t < 3600; t += 7) { const L = departures(E + t * S, epochs); assert.equal(L.length, 6); assert.equal(new Set(L.map(f => f.id)).size, 6); L.forEach((f, i) => { assert.ok(E + t * S < f.departAt + 20 * S); if (i) assert.ok(Math.floor(f.departAt / 6e4) >= Math.floor(L[i - 1].departAt / 6e4)); }); }
  assert.deepEqual(departures(E + 6 * S, epochs, { here: 'einbroch' }).map(f => f.code), ['G8-211', 'GS-801', 'G8-212', 'GS-802', 'G8-213', 'GS-801']);
  assert.equal(departures(E, epochs, { here: 'alberta' })[0].code, 'GS-801');
});
test('倒數不會變負', () => { assert.equal(left(65999), '1:05'); assert.equal(left(-5), '0:00'); });
