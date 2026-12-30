// G8L-211 自然力的接點：一件事只送一次、準時、不輪詢；重連再送同一個 id；開關關掉就取消。純函式、假時鐘。
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import './lib/weather-all-on.mjs';
import { eventsAt } from '../ops/ro-stack/dashboard/odin-weather-events.mjs';
import { CARRY_TO, CELL, FORCES, OFF, WALL, dirOf, natureOf } from '../ops/ro-stack/dashboard/odin-nature-force.mjs';
import { readBlock, readPack } from '../ops/ro-stack/dashboard/odin-map-cells.mjs';
import { PLACES } from '../ops/ro-stack/dashboard/odin-weather-spots.mjs';
import { viewRow } from '../ops/ro-stack/view-spots.mjs';
import { TcpHubTransport } from '../ops/ro-stack/pa-notify-relay.mjs';
import { EventEmitter } from 'node:events';

const MIN = 60e3, FROM = Date.UTC(2026, 11, 29), DAY = 24 * 60 * MIN, FILE = new URL('../ops/ro-stack/weather-force.mjs', import.meta.url);
function rig({ createWeatherForce }) {
  const r = { ms: FROM, on: true, up: true, out: [], wakes: 0, at: null }; let fn = null;
  r.force = createWeatherForce({ now: () => r.ms, on: () => r.on, send: m => { if (r.up) r.out.push({ at: r.ms, ...m }); return r.up; }, setTimer: (f, wait) => { assert.ok(fn === null, '同時只有一個鬧鐘'); fn = f; r.at = r.ms + wait; return 1; }, clearTimer: () => { fn = null; r.at = null; } });
  r.run = until => { while (r.at !== null && r.at <= until) { r.ms = r.at; const f = fn; fn = null; r.at = null; r.wakes++; f(); } r.ms = until; };
  return r;
}
function rules(M) {
  const want = new Map(); for (let t = FROM; t < FROM + 3 * DAY; t += MIN) for (const e of eventsAt(t, 0).current) if (M.forceOf(e) && t >= e.phases.warn && t < e.phases.clear) want.set(e.id, e);
  const a = rig(M); a.force.refresh(); a.run(FROM + 3 * DAY - MIN); assert.ok(want.size > 5);
  assert.deepEqual(a.out.map(m => m.id).sort(), [...want.keys()].sort(), '每件剛好送一次、不該送的不送');
  for (const m of a.out) { const e = want.get(m.id); assert.equal(m.type, 'start'); assert.ok(m.at - Math.max(FROM, e.phases.warn) < 1000, '準時'); const n = natureOf(e); assert.deepEqual([m.from, m.until, m.force], [e.phases.warn, e.phases.clear, n.force]); assert.equal(m.map, viewRow(e.map)?.targetMap ?? e.map); }
  assert.ok(a.wakes <= a.out.length + 3 * 12 + 2, `三天只醒 ${a.wakes} 次`);
  // 斷線：沒寫出去的不算送過；重連只補還在進行的，同一個 id
  const e = [...want.values()].find(x => x.phases.warn > FROM + MIN), b = rig(M); b.ms = e.phases.warn + MIN; b.up = false; b.force.refresh(); assert.deepEqual(b.out, []); b.up = true; b.force.resend(); b.force.refresh(); assert.equal(b.out.filter(m => m.id === e.id).length, 1); b.force.resend(); assert.equal(b.out.filter(m => m.id === e.id).length, 2);
  // 開關關掉：取消正在進行的、不再醒；再開會重送
  b.on = false; b.force.refresh(); assert.deepEqual(b.out.at(-1).type, 'cancel'); assert.equal(b.at, null); const n = b.out.length; b.on = true; b.force.refresh(); assert.ok(b.out.length > n && b.out.at(-1).type === 'start');
  // 斷線時關掉：連上才收得到取消，只取消一次
  b.up = false; b.on = false; b.force.refresh(); b.up = true; const k = b.out.length; b.force.resend(); b.force.refresh(); assert.deepEqual(b.out.slice(k).map(m => m.type), ['cancel']);
  // 野外：換成觀賞圖代號；沒有觀賞圖的狩獵圖不送；被航班讓開的不送
  const wild = map => M.forceOf({ ...e, kind: 'sandstorm', map }); assert.equal(wild('prt_fild08').map, 'g8lv_prt08'); assert.equal(wild('moc_fild11'), null); assert.equal(wild('morocc').map, 'morocc'); assert.equal(M.forceOf({ ...e, kind: 'sandstorm', map: 'morocc', held: true }), null); assert.equal(M.forceOf({ ...e, kind: 'rainbow' }), null);
  // 結束後重連不補送
  const c = rig(M); c.ms = e.phases.clear + 1; c.force.resend(); assert.ok(!c.out.some(m => m.id === e.id));
}
test('一件一次、準時、一個鬧鐘；斷線補送；關掉就取消', async () => rules(await import(FILE.href)));
test('變異：每一條都抓得到', async () => {
  const src = readFileSync(FILE, 'utf8').replaceAll('\r\n', '\n');
  for (const [from, to] of [[' && !sent.has(m.id)', ''], ['&& send({ type:', '&& (send({ type: 0 }), true) && send({ type:'], ["send({ type: 'cancel', id })", 'true'], ["if (send({ type: 'cancel', id })) sent.delete(id);", "{ send({ type: 'cancel', id }); sent.delete(id); }"], ['if (on()) sent.clear();', 'sent.clear();'], ["/_(fild|dun)\\d/.test(event.map) ? null : event.map", 'event.map'], ['viewRow(event.map)?.targetMap', 'undefined'], ['event.held ? null : ', ''], ['if (on()) sent.clear(); wake();', 'wake();'], ['filter(at => at > ms)', 'filter(at => at > ms + 72e5)']]) {
    assert.equal(src.split(from).length, 2, from); const f = new URL(`../ops/ro-stack/weather-force.mut-${process.pid}-${Math.random().toString(36).slice(2)}.mjs`, import.meta.url); writeFileSync(f, src.replace(from, to));
    try { const m = await import(f.href); assert.throws(() => rules(m), undefined, `沒抓到：${from}`); } finally { rmSync(f, { force: true }); }
  }
});

// 遊戲伺服器收資料的範圍（伺服器 persistent_agent_nature.hpp parse）：一筆不合就整件不收，所以每一件都要先過這一關
export function accepted(m) {
  const int = (v, a, b, what) => assert.ok(Number.isInteger(v) && v >= a && v <= b, `${what} ${v}`), at = (x, y) => { int(x, -200, 1000, 'x'); int(y, -200, 1000, 'y'); };
  assert.match(m.id, /^[A-Za-z0-9-]{1,24}$/); assert.ok(m.map.length <= 11); at(m.x, m.y); int(m.until - m.from, 1, 3600e3, '長度'); if ('most' in m) int(m.most, 1, 100, 'most'); assert.equal('to' in m, m.force.some(f => f.act === 'carry')); if (m.to) { int(m.to.x, 1, 1000, 'to'); int(m.to.y, 1, 1000, 'to'); }
  int(m.force.length, 1, 96, '筆數'); assert.ok(Buffer.byteLength(JSON.stringify({ type: 'start', ...m })) < 16384 - 8, '一行放得下');
  for (const f of m.force) {
    assert.ok(['pull', 'gust', 'carry'].includes(f.act)); if ('x' in f) at(f.x, f.y); const carry = f.act === 'carry';
    if (f.path) { assert.ok(f.act !== 'gust' && f.path.length >= 1 && f.path.length <= 120); f.path.forEach(([t, x, y, r], i) => { assert.ok(!i || t > f.path[i - 1][0]); assert.ok([x, y].every(v => v >= -200 && v <= 1000) && r >= 0 && r <= (carry ? 4 : 40)); }); }
    else if (f.box) assert.ok(!carry && f.box.length === 4 && f.box.every(Number.isInteger) && f.box[0] <= f.box[2] && f.box[1] <= f.box[3]); else int(f.r, 1, carry ? 4 : 40, 'r');
    if (!carry && !['in', 'out'].includes(f.dir)) int(f.dir, 0, 7, 'dir');
    if (f.act === 'gust') { int(f.cells, 1, 5, 'cells'); assert.ok(f.at >= m.from && f.at < m.until, 'at'); if ('speed' in f) int(f.speed, 1, 200, 'speed'); } else if (!carry) for (const [key, low, high] of [['walk', 300, 1000], ['fight', 100, 200]]) if (key in f || key === 'walk') { assert.equal(f[key]?.length, 2, key); f[key].forEach(v => int(v, low, high, key)); }
    if ('rest' in f) int(f.rest, 1000, 120000, 'rest'); for (const way of f.safe ?? []) assert.ok(['sit', 'lee', 'crowd'].includes(way));
  }
}
test('表：排到的每一件伺服器都收、每次算都一樣、沙牆高峰那一刻到觀賞點', () => {
  const list = new Map(); for (let t = FROM; t < FROM + 30 * DAY; t += 30 * MIN) for (const e of eventsAt(t, 0).current) list.set(e.id, e);
  const kinds = new Set(); for (const e of list.values()) { const n = natureOf(e); assert.deepEqual(natureOf(structuredClone(e)), n); if (n) { kinds.add(e.kind); accepted(n); } }
  assert.deepEqual([...kinds].sort(), Object.keys(FORCES).filter(k => !OFF.has(k) && [...list.values()].some(e => e.kind === k)).sort()); assert.ok(kinds.size >= 1);
  for (const e of [...list.values()].filter(x => x.kind === 'sandstorm')) {
    const wall = natureOf(e).force[0], [cx, cy] = CELL[wall.dir], far = ((e.view.x - wall.x) * cx + (e.view.y - wall.y) * cy) / Math.hypot(cx, cy);
    assert.ok(Math.abs(wall.at + far / wall.speed * 1000 - e.phases.peak) < 1000, '撞到觀賞點的時刻'); assert.ok(Math.abs(far - WALL.far) < 1.5);
  }
  const [e] = list.values(); FORCES.probe = () => [{ act: 'carry', r: 3 }]; const probe = natureOf({ ...e, kind: 'probe' }); delete FORCES.probe; accepted(probe); assert.deepEqual({ ...probe.to, text: CARRY_TO.text }, CARRY_TO, '落點只有一個地方寫');
  assert.deepEqual([dirOf(0, 5), dirOf(-3, 3), dirOf(9, 1), dirOf(-1, -9), dirOf(4, -3), dirOf(0, 0)], [0, 1, 6, 4, 5, -1]);
});
test('水龍捲：先關著不送；打開後只有慢慢走過去、沒有捲走，中心一直在海上、最近時離碼頭 5～7 格、水霧離停著的船至少 3 格', () => {
  const S = FROM, sea = (id, { at, view, pier, lane }) => ({ pier, lane, id, kind: 'waterspout', map: 'alberta', x: at[0], y: at[1], view: { x: view[0], y: view[1] }, phases: { warn: S - 5 * MIN, peak: S, fade: S + 10 * MIN, clear: S + 15 * MIN } });
  const p = readPack(new Uint8Array(readFileSync(new URL('../public/ro/data/odin-map-cells/alberta.bin', import.meta.url)))), dry = [];
  for (let by = 0; by < p.blocksY; by++) for (let bx = 0; bx < p.blocksX; bx++) { const b = readBlock(p, bx, by); b.types.forEach((t, i) => { if (t & 2) dry.push([bx * 64 + i % b.width, by * 64 + Math.floor(i / b.width)]); }); }
  const SHIPS = [[166, 153, 224, 182], [224, 167, 252, 171], [166, 207, 224, 232], [224, 217, 252, 221], [247, 30, 274, 114]]; // 停著的三艘帆船水面以上佔哪些格（船身、前兩艘的船頭斜桅）：由 alberta.rsw 的模型三角形投到地面量的；水霧半徑 4.7 格
  assert.ok(OFF.has('waterspout')); assert.equal(natureOf(sea('w0', PLACES.艾爾貝塔[0])), null); OFF.delete('waterspout');
  try {
    for (const s of PLACES.艾爾貝塔.filter(s => !s.not?.includes('waterspout'))) for (let i = 0; i < 20; i++) {
      const n = natureOf(sea(`w${i}`, s)); accepted(n); assert.ok(n.force.every(f => f.act === 'pull')); assert.equal(n.to, undefined);
      for (const f of n.force) { const live = f.path.filter(q => q[3] > 0), gap = q => Math.min(...dry.map(c => Math.hypot(c[0] - q[1], c[1] - q[2]))), d = Math.min(...live.map(gap)); assert.ok(d > 5 && d < 8, `離碼頭 ${d}`); assert.ok(live.every(q => q[1] < 268), '離地圖邊至少 12 格'); for (const q of live) for (const [x0, y0, x1, y1] of SHIPS) { const far = Math.hypot(Math.max(x0 - q[1], 0, q[1] - x1), Math.max(y0 - q[2], 0, q[2] - y1)); assert.ok(far > 4.7 + 3, `離船 ${far}`); } }
    }
  } finally { OFF.add('waterspout'); }
});
function hub() {
  const sockets = [], t = new TcpHubTransport({ port: 1, setTimer: fn => ({ fn }), clearTimer() {}, setTicker: () => ({}), clearTicker() {}, connect: () => { const s = Object.assign(new EventEmitter(), { ok: true, lines: [], setEncoding() {}, setNoDelay() {}, write(c) { this.lines.push(...String(c).split('\n').filter(Boolean)); return this.ok; }, destroy() {} }); sockets.push(s); return s; } });
  return { t, sockets };
}
test('連線：先問支不支援，舊伺服器一筆都不送；斷線後重新問；塞住時排隊不丟', () => {
  const { t, sockets } = hub(); let asked = 0; t.onForce(() => { asked++; t.sendForce({ type: 'start', id: 'w1-0' }); }); t.start();
  assert.equal(t.sendForce({ id: 'w1-0' }), false, '沒有連線'); t.subscribe(7, 'page.a'); const a = sockets[0]; a.emit('connect');
  assert.ok(a.lines.includes('FORCE')); assert.equal(t.sendForce({ id: 'w1-0' }), false, '還沒說支援'); assert.ok(!a.lines.some(l => l.startsWith('FORCE '))); assert.equal(asked, 0);
  a.ok = false; a.emit('data', 'CAPS SVC\nFORCE\n'); assert.equal(asked, 1); assert.equal(t.metrics.badLines, 0); assert.ok(a.lines.includes('FORCE {"type":"start","id":"w1-0"}'));
  assert.equal(t.sendForce({ type: 'start', id: 'w2-0' }), true); assert.equal(t.sendForce({ type: 'start', id: 'w2-1' }), true); t.requestSnapshot(7); a.ok = true; a.emit('drain'); assert.ok(a.lines.includes('FORCE {"type":"start","id":"w2-0"}') && a.lines.includes('FORCE {"type":"start","id":"w2-1"}'));
  a.emit('close'); assert.equal(t.sendForce({ id: 'w1-0' }), false, '斷線'); t.timer.fn(); const b = sockets.at(-1); assert.notEqual(a, b); b.emit('connect'); assert.equal(t.sendForce({ id: 'w1-0' }), false, '新連線要重新問'); b.emit('data', 'FORCE\n'); assert.equal(asked, 2);
  const quiet = hub(); quiet.t.start(); quiet.t.subscribe(7, 'page.a'); quiet.sockets[0].emit('connect'); assert.ok(!quiet.sockets[0].lines.includes('FORCE'), '沒有人要送就不問');
  let on = false; const off = hub(); off.t.onForce(() => {}, () => on); off.t.start(); off.t.subscribe(7, 'page.a'); const s = off.sockets[0]; s.emit('connect'); assert.equal(off.t.sendForce({ id: 'w1-0' }), false); assert.ok(!s.lines.some(l => l.startsWith('FORCE')), '開關關著：一個字都不多');
  on = true; off.t.sendForce({ id: 'w1-0' }); off.t.sendForce({ id: 'w1-0' }); assert.equal(s.lines.filter(l => l === 'FORCE').length, 1, '連著的時候打開：馬上問，只問一次'); assert.ok(!s.lines.some(l => l.startsWith('FORCE ')), '舊伺服器不回答＝一筆都不送');
});
test('接線：總開關要兩個都開、伺服器說支援就補送、改設定立刻生效', () => {
  const src = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  assert.match(src, /settings\.weatherArt === true && stateSseBroker\.settings\.weatherForce === true/); assert.match(src, /relay\?\.onForce\(\(\) => weatherForce\.resend\(\), \(\) => \{ const s = weatherForce\.state\(\); return s\.on \|\| s\.sent\.length > 0; \}\)/); assert.match(src, /applySettings\(stateSse\); weatherForce\.refresh\(\);/);
  for (const f of ['state-sse.mjs', 'state-sse-rollout.mjs']) assert.match(readFileSync(new URL(`../ops/ro-stack/${f}`, import.meta.url), 'utf8'), /weatherForce === true \? \{ weatherForce: true \}/);
});
