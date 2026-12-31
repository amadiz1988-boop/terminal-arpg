// G8L-294 大招「神王天威指滅」遊戲版（odin-finger-strike.mjs）的時刻、玻璃、聲音與收尾。用假的繪圖環境、假影片、假裂痕。
// 期望的出處＝12/29 定案的直式影片「完整版3」（659 格、21.97 秒：341 格戳穿大氣、475 觸地、493 震波、535 總傷害、589 光環、628 收完）與中控裁定：玻璃 14.8 秒初裂、裂到最後一刻才補、跳過照樣補玻璃、復原從外往中心。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AT, fallAt, FINGER, FINGER_FS, SOUND, createFinger, createFingerTurn, createTrack, fits, horizonAt, liftAt, lightAt, ringAt } from '../ops/ro-stack/dashboard/odin-finger-strike.mjs';
import { fingerChoice } from '../ops/ro-stack/dashboard/odin-strike-link.mjs';
import { wearCrack } from '../ops/ro-stack/dashboard/odin-glass-crack.mjs';

const near = (a, b, e, why) => assert.ok(Math.abs(a - b) <= e, `${why ?? ''} ${a} ≠ ${b}`), sum = (...k) => k.reduce((s, n) => s + FINGER[n], 0), settle = () => new Promise(r => setTimeout(r, 0));
test('接進斷界的時間表：觸地 15.833 秒扣血、17.833 秒總傷害、21.967 秒演完；世界在光環開始收之前就動起來', () => {
  const seal = sum('still', 'word', 'hold', 'cut', 'shatter', 'join'); near(seal, 475 / 30 * 1000, 1); near(seal + FINGER.roll, 535 / 30 * 1000, 1); near(seal + FINGER.roll + FINGER.sum + FINGER.heal, 659 / 30 * 1000, 2);
  assert.ok(FINGER.open < AT.ring * 1000 && FINGER.open > seal + FINGER.roll); assert.ok(FINGER.stun + FINGER.pops < FINGER.roll, '小數字都跳完才砸總傷害');
});
test('光環從外往中心收：還沒收＝蓋滿，之後一路變小，收完＝沒有', () => {
  assert.equal(ringAt(AT.ring), 0.8); let was = 0.81; for (let q = AT.ring; q < AT.shut; q += 1 / 30) { const r = ringAt(q); assert.ok(r < was && r > 0); was = r; } assert.equal(ringAt(AT.shut), -1);
});
test('三張表：頭尾停在頭尾、中間連續', () => {
  assert.deepEqual(fallAt(381).map(v => +v.toFixed(9)), [0.5, 0.5, 1], '掉到定位就不再動'); assert.ok(fallAt(372)[2] < 0.75);
  assert.deepEqual(liftAt(0), [0, 0]); assert.deepEqual(liftAt(99), [4.142, 12.04]); assert.deepEqual(lightAt(470), [0, 0, 0, 0, 0, 0, 0]); near(horizonAt(383)[1], 0.13, 1e-9); for (let n = 381; n < 461; n++) near(horizonAt(n)[1], horizonAt(n + 1)[1], 0.006, '地平線不跳');
});
test('各種畫布尺寸都能演；開關預設開、記在這支裝置', () => {
  for (const [w, h] of [[390, 844], [390, 520], [390, 390], [844, 390]]) assert.equal(fits(w, h), true);
  for (const [w, h] of [[0, 390], [844, 0], [844, -390], [Infinity, 390]]) assert.equal(fits(w, h), false); const kept = {}, store = { getItem: k => kept[k] ?? null, setItem(k, v) { kept[k] = v; } };
  assert.equal(fingerChoice('', store), true); assert.equal(fingerChoice('?finger=off', store), false); assert.equal(fingerChoice('', store), false); assert.equal(fingerChoice('?finger=on', store), true); assert.equal(fingerChoice('', store), true);
});
test('輪替從指滅開始，斷界補位保留順位，換角色重新開始', () => {
  let character = 1; const turn = createFingerTurn(() => character);
  assert.equal(turn.wantsFinger(), true);
  turn.complete(false); assert.equal(turn.wantsFinger(), true);
  turn.complete(true); assert.equal(turn.wantsFinger(), false);
  turn.complete(false); assert.equal(turn.wantsFinger(), true);
  turn.complete(true); assert.equal(turn.wantsFinger(), false);
  character = 2; turn.complete(false); assert.equal(turn.wantsFinger(), true);
  turn.complete(true); assert.equal(turn.wantsFinger(), false);
  character = 1; assert.equal(turn.wantsFinger(), true);
});
test('著色器給手機看得懂：每一行真的換行、每個宣告的數字都有人給', () => { assert.ok(FINGER_FS.startsWith('#version 300 es\n')); assert.ok(!FINGER_FS.includes('\\n')); });

function rig({ calm = false, W = 390, H = 845, man = { x: 195, y: 444, h: 70 } } = {}) {
  const calls = [], gone = [], gl = new Proxy({ drawingBufferWidth: 720, drawingBufferHeight: 1560, deleteTexture: t => gone.push(t) }, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && /^[A-Z_0-9]+$/.test(k) ? k : (...a) => { calls.push([k, ...a]); return {}; }) });
  const glass = { set: null, on: false, log: [] }, raw = { step() {}, live: () => glass.on, draw: (_, o) => glass.log.push(['draw', o.input]) }, crack = { start(...a) { glass.set = 'tall-2'; glass.log.push(['start', ...a]); return true; }, shock() { glass.on = true; glass.log.push('shock'); }, heal() { glass.log.push('heal'); }, stop() { glass.set = null; glass.on = false; glass.log.push('stop'); }, lend(on) { glass.log.push(['lend', on]); return on ? raw : null; }, diagnostics: () => ({ set: glass.set }) };
  const film = { ready: true, at: 0, texture: 'film', log: [], load() {}, sync(q) { film.at = Math.round(q * 30) / 30 - 1e-6; }, upload: () => true, pause() { film.log.push('pause'); }, rest() { film.log.push('rest'); }, stop() { film.log.push('stop'); film.ready = false; }, diagnostics: () => ({ state: 'ready' }) };
  const shaded = [], F = createFinger({ gl, crack, canvas: {}, make: () => film, context: () => null, volume: () => 1, host: { shade: (_, v) => shaded.push(v), prog: () => ({}), blit() {}, grab() {}, own: () => ({ tex: 'own', fb: 'fb', w: 10, h: 20 }) } });
  F.load(); F.start({ map: 'map', W, H, man, seed: 5, calm }); return { F, glass, film, shaded, gone, calls, last: () => shaded.at(-1) };
}
test('頭兩格是原來的畫面，接著負片，影片沒出現以前一直有負片；地面段用乾淨的地圖，之後只剩影片', () => {
  const { F, last, gone } = rig(); F.paint(0.02, () => {}); assert.equal(last().uRaw, 1); assert.equal(F.bare(), true); F.ground('plain', 'back'); assert.equal(F.bare(), false); F.paint(0.3, () => {}); assert.deepEqual([last().uRaw, last().uPart, last().uHas], [0, 0, 0]); F.paint(1.2, () => {}); assert.equal(last().uHas, 1);
  F.paint(5, () => {}); assert.equal(last().uPart, 1); assert.deepEqual(gone, ['map'], '開頭那一張用完就放'); F.paint(372 / 30, () => {}); assert.equal(last().uPart, 2, '地面段第一格就要蓋掉影片裡示意用的草地'); F.paint(13, () => {}); assert.equal(last().uPart, 2); assert.equal(last().uMap.tex, 'plain'); F.paint(15.6, () => {}); assert.equal(last().uPart, 1); assert.deepEqual(gone, ['map', 'plain', 'back']); assert.equal(F.bare(), false, '地面段演完不再要乾淨的地圖：再要，全暗那半秒會隔格閃出地圖');
});
test('影片沒有新的一格、也沒在震：不重畫；震動中每格都畫', () => {
  const { F } = rig(); F.ground('p', 'b'); assert.equal(F.paint(5, () => {}), true); assert.equal(F.paint(5.004, () => {}), false); assert.equal(F.paint(5.04, () => {}), true); assert.equal(F.paint(5.05, () => {}, true), true); F.paint(16.45, () => {}); assert.equal(F.paint(16.452, () => {}), true);
});
test('影片晚開播：拉高的畫面照走，不停在那裡', () => {
  const { F, film, last } = rig(); film.upload = () => false; F.paint(0.76, () => {}); const [a] = last().uLift; assert.equal(F.paint(0.85, () => {}), true); assert.ok(last().uLift[0] > a); film.upload = () => true; film.sync = () => { film.at = 0.8; }; F.paint(0.95, () => {}); const [b] = last().uLift; assert.ok(b > 0.4, '影片落後也不倒退');
});
test('玻璃：14.8 秒初裂、觸地與震波各重擊一次、光環收完才補一次；借出時自己畫在最後', () => {
  const { F, glass } = rig(); assert.deepEqual(glass.log.slice(0, 2), [['start', 'tall', 5, 14800], ['lend', true]]); for (let q = 0.1; q < AT.open; q += 1 / 60) F.paint(q, () => {}); assert.equal(glass.log.filter(x => x === 'shock').length, 2); assert.ok(glass.log.some(x => x[0] === 'draw' && x[1] === 'own')); assert.ok(!glass.log.includes('heal'));
  for (let q = AT.open; q < AT.shut - 0.02; q += 1 / 60) F.ring(q, () => {}); assert.ok(!glass.log.includes('heal'), '光環還沒收完不補'); for (let q = AT.shut; q < AT.end; q += 1 / 60) F.ring(q, () => {}); assert.equal(glass.log.filter(x => x === 'heal').length, 1); F.stop(); assert.ok(!glass.log.includes('stop'), '正常演完：讓它補完'); assert.deepEqual(glass.log.at(-1), ['lend', false]);
});
test('主角：白光之後才疊上去；光環快收完就換成場景裡的他', () => { const { F } = rig(); let n = 0; const over = () => { n++; }; F.paint(15.9, over); assert.equal(n, 0); F.paint(17, over); assert.equal(n, 1); F.ring(AT.ring + 0.2, over); assert.equal(n, 2); F.ring(AT.shut + 0.1, over); assert.equal(n, 2); });
test('中途取消：玻璃馬上收、貼圖都還；跳過：玻璃還給遊戲去補', () => {
  const a = rig(); a.F.ground('plain', 'back'); a.F.paint(3, () => {}); a.F.stop(); assert.ok(a.glass.log.includes('stop')); assert.deepEqual(new Set(a.gone), new Set(['map', 'plain', 'back'])); assert.equal(a.F.live(), false); a.F.stop();
  const b = rig(); b.F.paint(3, () => {}); b.F.skip(); assert.deepEqual(b.glass.log.slice(-2), [['lend', false], 'heal']); assert.equal(b.F.healed(), false); b.glass.set = null; assert.equal(b.F.healed(), true);
});
test('主角不在正中：爆炸搬到他腳邊、影片放大到不露邊', () => { const { F, last } = rig(); F.paint(17, () => {}); const [x, y, z] = last().uMove; for (const at of [0, 1]) { assert.ok((at - x) / z >= -1e-9 && (at - x) / z <= 1 + 1e-9); assert.ok((at - y) / z >= -1e-9 && (at - y) / z <= 1 + 1e-9); } });
test('直向與方形：沿用裁切、角色位置與震動', () => {
  for (const [W, H] of [[390, 844], [390, 520], [584, 686], [390, 390]]) {
    const man = { x: W * 0.6, y: H * 0.6, h: 50 }, { F, last, calls } = rig({ W, H, man });
    F.paint(16.45, pose => assert.deepEqual(pose, { k: 1 }));
    const { uCrop: [cx, cy], uMove: [x, y, z] } = last();
    assert.equal(cx, 1);
    near(cy, (720 / 1560) / (W / H), 1e-9);
    near(x + z * 530 / 1080, man.x / W, 1e-9);
    near(y + z * 1230 / 2340, 0.5 + (man.y / H + 0.02 - 0.5) * cy, 1e-9);
    assert.ok(calls.some(([name, , , w]) => name === 'viewport' && w > 720));
    F.ring(AT.ring + 0.2, pose => assert.deepEqual(pose, { k: 1 }));
    assert.deepEqual(last().uCrop, [cx, cy]);
    assert.deepEqual(last().uMove, [x, y, z]);
  }
});
test('橫向：底片四邊完整保留，收束與爆炸沿用相同的角色位置', () => {
  for (const [W, H] of [[844, 390]]) {
    const man = { x: W * 0.6, y: H * 0.65, h: 50 }, { F, last } = rig({ W, H, man });
    const width = H * 720 / 1560, left = (W - width) / 2;
    let pose;
    F.paint(17, p => { pose = p; });
    const { uCrop: [scale, y], uMove } = last();
    near(0.5 + (left / W - 0.5) * scale, 0, 1e-9);
    near(0.5 + ((left + width) / W - 0.5) * scale, 1, 1e-9);
    assert.equal(y, 1);
    assert.deepEqual(uMove, [0, 0, 1]);
    near(man.x + pose.x, left + width * 530 / 1080, 1e-9);
    near(man.y + pose.y + 0.02 * H, H * 1230 / 2340, 1e-9);
    F.ring(AT.ring + 0.2, p => assert.deepEqual(p, pose));
    assert.deepEqual(last().uCrop, [scale, y]);
    assert.deepEqual(last().uMove, uMove);
  }
});
test('整支聲音：發動那一刻放、跟著遊戲音量、跳過時淡掉；音效未備妥時無聲播放', async () => {
  const log = [], gain = { gain: { value: 0 }, connect: x => x, disconnect: () => log.push('off') }, ctx = { state: 'running', destination: {}, decodeAudioData: async () => 'pcm', createGain: () => gain, createBufferSource: () => ({ connect: x => x, start: () => log.push('start'), stop: () => log.push('stop') }) }, t = createTrack({ context: () => ctx, volume: () => 0.5, get: async () => new ArrayBuffer(1) });
  t.load(); assert.equal(t.ready, false); await settle(); assert.equal(t.ready, true); assert.equal(t.start(), true); assert.equal(gain.gain.value, 0.5); t.level(0.4); assert.equal(gain.gain.value, 0.2); t.stop(); assert.deepEqual(log, ['start', 'stop', 'off']); assert.match(SOUND.url, /^\/ro\/client\/sky\/finger-sound-([0-9a-f]{12})\.m4a\?v=\1$/);
  const none = createTrack({ context: () => null, volume: () => 1 }); none.load(); assert.equal(none.ready, false); assert.equal(none.start(), false);
  ctx.state = 'suspended'; assert.equal(t.ready, false); assert.equal(t.start(), false);
  ctx.state = 'running'; ctx.createBufferSource = () => ({ connect: x => x, start() { throw Error('start'); }, stop() {} });
  assert.equal(t.start(), false); assert.equal(log.at(-1), 'off');
});
test('玻璃借出去的時候，玻璃那一層不畫也不走；還回來才接著', () => {
  let layer = null; const gl = { drawingBufferWidth: 1, drawingBufferHeight: 2 }, glass = wearCrack({ gl, glass: { over: l => { layer = l; } }, on: () => true, now: () => 0, get: () => new Promise(() => {}) }); glass.crack.start('tall', 0); glass.crack.shock(); const raw = glass.crack.lend(true); assert.ok(raw.step && raw.draw && raw.live);
  layer.step(0, {}); layer.clear(false); assert.equal(glass.crack.diagnostics().set, 'tall-2'); assert.equal(layer.live(), false); assert.equal(glass.crack.lend(false), null);
});

test('指滅暫時失敗可恢復，永久拒播不重抓，沒有音效也不會卡住畫面', async () => {
  for (const why of ['TypeError', 'http-503', 'AbortError', 'http-404', 'NotAllowedError', 'no-frame-callback', 'decode']) {
    let made = 0, stopped = 0, now = 0;
    const make = () => {
      const ready = ++made > 1;
      return { ready, diagnostics: () => ({ state: ready ? 'ready' : 'failed', why }), load() {}, stop() { stopped++; } };
    };
    const F = createFinger({ gl: {}, make, clock: () => now });
    F.load(); F.load(); now = 2900; F.load();
    assert.equal(made, 1);
    now = 3100; F.load();
    const recover = ['TypeError', 'http-503', 'AbortError'].includes(why);
    assert.equal(F.ready(), recover); assert.equal(stopped, Number(recover));
    F.free();
  }
  const original = globalThis.fetch;
  try {
    globalThis.fetch = () => new Promise(() => {});
    const F = createFinger({ gl: {}, make: () => ({ ready: true, load() {}, stop() {} }), context: () => ({}) });
    F.load(); await settle();
    assert.equal(F.ready(), true);
    F.free();
  } finally { globalThis.fetch = original; }
});
