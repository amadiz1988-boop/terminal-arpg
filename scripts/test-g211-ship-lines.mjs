// G8L-211 船班表：送給遊戲伺服器的那一份它一定收、時刻和畫面同一支算式、每一站的登船口和下船點都走得到。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { GAME_EPOCH } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { TYPE, readBlock, readPack } from '../ops/ro-stack/dashboard/odin-map-cells.mjs';
import { BOARD_CLOSE, GATES, inGate, lineOf, shipWarpId } from '../ops/ro-stack/dashboard/odin-ship-lines.mjs';
import { flight, flightAt } from '../ops/ro-stack/dashboard/odin-ship-motion.mjs';
import { DECK, deckKind } from '../ops/ro-stack/dashboard/odin-ship-now.mjs';
import { shipMessage } from '../ops/ro-stack/ship-lines.mjs';
import { DECKS, sceneOf, viewRow } from '../ops/ro-stack/view-spots.mjs';

const read = f => readFileSync(new URL(`../ops/ro-stack/${f}`, import.meta.url), 'utf8');
function walkable(map) {
  const bytes = readFileSync(new URL(`../public/ro/data/odin-map-cells/${map}.bin`, import.meta.url)), pack = readPack(new Uint8Array(bytes)), blocks = new Map();
  return (x, y) => { const k = `${x >> 6},${y >> 6}`; if (!blocks.has(k)) blocks.set(k, readBlock(pack, x >> 6, y >> 6)); const b = blocks.get(k); return Boolean(b.types[(y & 63) * b.width + (x & 63)] & TYPE.WALKABLE); };
}

test('一份班次表：伺服器的每一條規則都過（persistent_agent_ship.hpp parse）', () => {
  const int = (v, a, b) => assert.ok(Number.isInteger(v) && v >= a && v <= b, `${v}`), m = JSON.parse(JSON.stringify(shipMessage(true)));
  assert.equal(m.type, 'ship'); assert.ok(m.lines.length >= 1 && m.lines.length <= 4); assert.ok(Buffer.byteLength(JSON.stringify(m)) < 16384 - 8, '一行放得下');
  for (const l of m.lines) {
    int(l.id, 1, 99); assert.equal(l.on, true); int(l.epoch, 0, Date.now()); int(l.dockSec, 10, 3600); int(l.closeSec, 0, l.dockSec - 1); assert.equal(l.closeSec, BOARD_CLOSE); int(l.travelSec, 10, 3600); int(l.stops.length, 2, 16);
    for (const { gate, exit } of l.stops) { assert.equal(gate.length, 4); assert.equal(exit.length, 2); for (const v of [...gate, ...exit]) int(v, 1, 1023); assert.ok(gate[0] <= gate[2] && gate[1] <= gate[3]); }
  }
  assert.deepEqual(m.lines.map(l => [l.id, l.deck]), [[1, 'g8lv_air'], [2, 'g8lv_sea']]); assert.deepEqual([shipWarpId('air'), shipWarpId('ship')], [900001, 900002]);
  assert.deepEqual(shipMessage(false).lines.map(l => l.on), [false, false], '沒營運也要說，甲板上的人才會被送下船');
});
test('伺服器照表算出來的站，和畫面 flightAt() 是同一站、同一刻', () => {
  for (const kind of Object.keys(GATES)) {
    const l = lineOf(kind, GAME_EPOCH), every = (l.dockSec + l.travelSec) * 1000; assert.equal(l.stops.length, Object.keys(GATES[kind]).length);
    for (let i = 0; i < 500; i++) {
      const ms = GAME_EPOCH + i * 7_919_311 + 5, n = Math.floor((ms - l.epoch) / every), f = flightAt(kind, ms, GAME_EPOCH);
      assert.equal(l.stops[n % l.stops.length].map, f.from); assert.equal(l.epoch + n * every, f.openAt); assert.equal(f.openAt + l.dockSec * 1000, f.departAt);
      assert.equal(flight(kind, n + 1, GAME_EPOCH).from, f.to);
    }
  }
});
test('登船口走得到、下船點走得到，下船的人就在登船口裡或旁邊', () => {
  for (const kind of Object.keys(GATES)) for (const [map, { gate: [x0, y0, x1, y1], exit: [x, y] }] of Object.entries(GATES[kind])) {
    const ok = walkable(map); assert.ok(ok(x, y), `${map} 下船點`); assert.ok(inGate(kind, map, x, y), `${map} 下船後再上船不用找路`);
    let cells = 0; for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) cells += ok(i, j) ? 1 : 0; assert.ok(cells >= 20, `${map} 登船口只有 ${cells} 格能站`);
    for (const [a, b] of [[x0 - 1, y], [x1 + 1, y], [x, y0 - 1], [x, y1 + 1]]) assert.equal(inGate(kind, map, a, b), false);
  }
  assert.equal(inGate('air', 'prontera', 150, 150), false);
});
test('甲板代號不外露，也不能從世界地圖過去', () => {
  for (const { targetMap, scene } of Object.values(DECKS)) { assert.equal(sceneOf(targetMap), scene); assert.equal(viewRow(scene), null); assert.equal(viewRow(targetMap), null); }
  for (const { scene } of Object.values(DECKS)) { assert.match(read('dashboard/player-tables.js'), new RegExp(`\\n  ${scene}: '[\\u4e00-\\u9fff]+'`), '甲板有中文名'); assert.ok(walkable(scene)(...DECK[deckKind(scene)].from), '頁面有甲板的走路格子'); }
  for (const f of ['odin-ship-lines.mjs', 'odin-ship-motion.mjs']) assert.doesNotMatch(read(`dashboard/${f}`), /g8lv_/);
});
test('接線：連上就送、改設定就送、沒寫 ships 就是不營運', () => {
  const src = read('dashboard.mjs'); assert.match(src, /sendForce\(shipMessage\(Boolean\(stateSseBroker\.settings\.ships\)\)\)/); assert.match(src, /onForce\(tellShips\)/); assert.match(src, /weatherForce\.refresh\(\); tellShips\(\);/);
  for (const f of ['state-sse.mjs', 'state-sse-rollout.mjs']) assert.match(read(f), /\.\.\.shipsSetting\(\w+\??\.ships\)/);
});
