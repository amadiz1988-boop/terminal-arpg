// G8L-211 記憶體第三批 1：戰鬥音效解碼快取有上限。按 length×channels×4 記帳；超過上限只放掉 30 秒沒用、沒在播的（最久沒用先放），
// 照 RBL：SoundManager.stop 按場景放掉解碼（MapRenderer.js:171/290），MemoryManager 30 秒沒用才放（MemoryManager.js:27）。
// 播放中、30 秒內用過的、404 空結果都留著；常用的不會被放掉，所以不會因此重抓重解碼而遲播。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as audioModule from '../ops/ro-stack/dashboard/combat-audio.mjs';

const flush = () => new Promise(resolve => setImmediate(resolve));
const PCM = { length: 0.8 * 48000, numberOfChannels: 2 }; // 0.8 秒雙聲道 48 kHz：307200 B
const PCM_BYTES = PCM.length * PCM.numberOfChannels * 4;

function rig({ createSoundOutput }, failure = {}) {
  const started = [], clock = { now: 1000 }, loads = [], ctx = { state: 'running', currentTime: 5, destination: {} };
  ctx.createGain = () => ({ gain: { value: 1 }, connect() {}, disconnect() {} });
  ctx.createBufferSource = () => {
    const source = { buffer: null, onended: null, connect() {}, start() { started.push({ file: source.buffer.file, source }); } };
    return source;
  };
  const output = createSoundOutput({ context: () => ctx, now: () => clock.now, volume: () => 1,
    loadBuffer: file => { loads.push(file); return failure[file] ? Promise.reject(failure[file]) : Promise.resolve({ file, ...PCM }); } });
  return { output, clock, loads, started };
}
const playEnded = async (r, file) => { r.output.playAt(file, r.clock.now); await flush(); r.started.at(-1)?.source.onended?.(); };
const live = r => r.output.diagnostics?.() ?? null;

async function exercise(mod, log = () => {}) {
  const { bufferBytes, coldMs } = mod.COMBAT_AUDIO;
  // 一百個不同音效，每秒一個、播完；最後 30 秒內的 30 個是「常用」。
  const r = rig(mod);
  for (let i = 0; i < 100; i += 1) { r.clock.now = 1000 + i * 1000; await playEnded(r, `s${i}.wav`); }
  const after = live(r);
  log(`一百個 0.8 秒音效後：存活 ${after?.files} 檔 ${after?.bytes} B（上限 ${bufferBytes} B；改前全留 ${100 * PCM_BYTES} B）`);
  assert.ok(after.bytes <= bufferBytes, '存活位元組不超過上限');
  assert.equal(after.bytes, after.files * PCM_BYTES, '按 length×channels×4 記帳');
  const loads = r.loads.length;
  for (let i = 70; i < 100; i += 1) { r.clock.now += 100; await playEnded(r, `s${i}.wav`); }
  assert.equal(r.loads.length, loads, '30 秒內用過的不放：重播不重抓');
  r.clock.now += 200; await playEnded(r, 's0.wav');
  assert.equal(r.loads.length, loads + 1, '冷的放掉了：再播才重抓');

  // 早就載入、一直在用（每 10 秒播一次）的不放：用到就算新。
  const h = rig(mod);
  await playEnded(h, 'hot.wav');
  for (let i = 0; i < 100; i += 1) { h.clock.now += 1000; await playEnded(h, `h${i}.wav`); if (i % 10 === 9) await playEnded(h, 'hot.wav'); }
  assert.equal(h.loads.filter(f => f === 'hot.wav').length, 1, '常用的（早載入）不放');

  // 播放中的不放：hold 開始播、不結束，之後 100 秒塞滿別的。
  const p = rig(mod);
  p.output.playAt('hold.wav', p.clock.now); await flush();
  for (let i = 0; i < 100; i += 1) { p.clock.now += 1000; await playEnded(p, `f${i}.wav`); }
  const held = p.loads.length;
  p.clock.now += 200; p.output.playAt('hold.wav', p.clock.now); await flush();
  assert.equal(p.loads.length, held, '播放中的不放');

  // 全部都是 30 秒內用過的：超過上限也不放（寧可多留，不重解碼）。
  const w = rig(mod), many = Math.ceil(bufferBytes / PCM_BYTES) + 5;
  for (let i = 0; i < many; i += 1) { w.clock.now += Math.floor(coldMs / many / 2); await playEnded(w, `w${i}.wav`); }
  assert.equal(live(w).files, many, '常用的不放');
  for (let i = 0; i < many; i += 1) { w.clock.now += 1; await playEnded(w, `w${i}.wav`); }
  assert.equal(w.loads.length, many, '常用的重播不重抓');

  // 404 空結果照舊留著，淘汰不會把它放掉。
  const g = rig(mod, { 'gone.wav': { status: 404 } });
  g.output.playAt('gone.wav', g.clock.now); await flush();
  for (let i = 0; i < 100; i += 1) { g.clock.now += 1000; await playEnded(g, `g${i}.wav`); }
  g.output.playAt('gone.wav', g.clock.now); await flush();
  assert.equal(g.loads.filter(f => f === 'gone.wav').length, 1, '404 一頁只問一次');
}

test('戰鬥音效解碼快取：有上限、冷的才放、播放中／常用／404 保留', () => exercise(audioModule, console.log));

for (const [id, before, after, failure] of [
  ['不淘汰', 'kept.delete(cold); buffers.delete(cold);', 'kept.delete(cold);', /存活位元組不超過上限|冷的放掉了/],
  ['不看冷熱', ' || now() - entry.usedAt < COMBAT_AUDIO.coldMs) break;', ') break;', /常用的/],
  ['不看播放中', 'if (playing.get(cold)?.instances.length) continue;', '', /播放中的不放/],
  ['只算長度', 'buffer.length * buffer.numberOfChannels * 4', 'buffer.length * 4', /按 length×channels×4 記帳|上限/],
  ['用到不更新', 'if (used) { kept.delete(file); used.usedAt = now(); kept.set(file, used); }', '', /30 秒內用過的不放|常用的/],
  ['404 也放', 'if (!buffer && !absent && buffers.get(file) === loading)', 'if (!buffer && buffers.get(file) === loading)', /404 一頁只問一次/],
]) {
  test(`變異：${id}會轉紅`, async () => {
    const code = readFileSync(new URL('../ops/ro-stack/dashboard/combat-audio.mjs', import.meta.url), 'utf8');
    assert.equal(code.split(before).length, 2, '變異錨點');
    const tables = new URL('../ops/ro-stack/dashboard/combat-sound-tables.mjs', import.meta.url).href;
    const mutated = await import(`data:text/javascript;base64,${Buffer.from(code.replace(before, after).replace("'./combat-sound-tables.mjs'", `'${tables}'`)).toString('base64')}`);
    await assert.rejects(exercise(mutated), failure);
  });
}
