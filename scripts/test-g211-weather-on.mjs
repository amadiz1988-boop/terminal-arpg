// G8L-211 天氣上線名單：玩家看得到哪幾種（使用者 12/30「能上線的先上線」）。改 odin-weather-spots.mjs KINDS 的 unseen 就要改這裡的名單。
// 關著的：不排、不播報、大地圖沒有標示、伺服器不認它的觀賞點、不推人。純函式，不開瀏覽器。
import assert from 'node:assert/strict';
import test from 'node:test';
import * as E from '../ops/ro-stack/dashboard/odin-weather-events.mjs';
import { marksAt } from '../ops/ro-stack/dashboard/odin-weather-marks.mjs';
import { KINDS } from '../ops/ro-stack/dashboard/odin-weather-spots.mjs';

const ON = ['aurora', 'bloodmoon', 'dustdevil', 'eclipse', 'fog', 'leaves', 'meteors', 'noctiluca', 'petals', 'rainbow', 'tornado', 'waterspout'], MIN = 60e3, DAY = 1440 * MIN;
void test('九十天：名單內的每一種都排得到，名單外一件都沒有（排程、播報、標示）', () => {
  assert.deepEqual(Object.keys(KINDS).filter(k => !KINDS[k].unseen).sort(), ON);
  for (const k of Object.keys(KINDS)) if (KINDS[k].unseen !== undefined) assert.ok(KINDS[k].unseen.length > 3, `${k} 要寫為什麼關`);
  const from = Date.UTC(2026, 11, 29), count = {};
  for (let c = E.cycleAt(from); c <= E.cycleAt(from + 90 * DAY); c++) {
    const list = E.cycleEvents(c), notices = E.cycleNotices(c); assert.ok(list.length >= 1 && list.length <= 3, `第 ${c} 輪 ${list.length} 件`); assert.equal(new Set(list.map(e => e.kind)).size, list.length, '同一輪不重複');
    for (const e of list) { count[e.kind] = (count[e.kind] ?? 0) + 1; assert.ok(marksAt(e.phases.peak).some(m => m.id === e.id)); }
    assert.equal(notices.length, list.length * 2, '每件事預告、正在發生各一則'); assert.ok(notices.every(n => ON.includes(n.event.kind)));
  }
  assert.deepEqual(Object.keys(count).sort(), ON); assert.ok(Object.values(count).every(n => n > 30), JSON.stringify(count));
});
