// G8L-211 雨聲雷聲的噪音算一次留著（g211-fps-covered 第 3 項，odin-rain-audio.mjs）：聲音樣本和以前逐點相同，閒的時候切片先算好，之後每場雨、每聲雷共用。
// 對照用的式子是以前那一版原封抄下來的（原廠 RainWeather.js initRainSound、triggerThunderSound 的同一個式子），亂數用同一顆種子。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRainAudio as shipped } from '../ops/ro-stack/dashboard/odin-rain-audio.mjs';

const SOURCE = readFileSync(new URL('../ops/ro-stack/dashboard/odin-rain-audio.mjs', import.meta.url), 'utf8');
const seeded = () => { let s = 12345; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; };
function oldRain(rate, random) {
  const size = 4 * rate, out = new Float32Array(size);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < size; i++) {
    const white = random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179; b1 = 0.99332 * b1 + white * 0.0750759; b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856; b4 = 0.55 * b4 + white * 0.5329522; b5 = -0.7616 * b5 - white * 0.016898;
    out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11; b6 = white * 0.115926;
  }
  const fade = Math.floor(rate * 0.1);
  for (let i = 0; i < fade; i++) { const r = i / fade; out[i] = out[i] * r + out[size - fade + i] * (1 - r); }
  return out;
}
function oldRumble(rate, random) { const n = rate * 3, data = new Float32Array(n); for (let i = 0; i < n; i++) data[i] = (random() * 2 - 1) * Math.exp(-i / (rate * 0.8)); return data; }

function rig(create, { rate = 48000 } = {}) {
  const queue = [], made = [], node = () => ({ connect() {}, disconnect() {}, start() {}, stop() {}, frequency: { value: 0 }, Q: { value: 0 }, gain: { value: 0, setValueAtTime() {}, setTargetAtTime() {}, exponentialRampToValueAtTime() {} } });
  class Ctx {
    constructor() { Object.assign(this, { sampleRate: rate, currentTime: 0, state: 'running', destination: {}, sources: [], buffers: 0 }); made.push(this); }
    createBuffer(_, n) { if (n > rate) this.buffers++; const d = new Float32Array(n); return { getChannelData: () => d }; } // 只數長的：滴答聲 20 毫秒那種不算
    createBufferSource() { const n = node(); this.sources.push(n); return n; }
    createBiquadFilter() { return node(); } createGain() { return node(); } createOscillator() { return node(); } close() {}
  }
  let random = seeded(), asked = 0; const audio = create({ sound: { play: true, volume: 0.5 }, AudioCtx: Ctx, random: () => { asked++; return random(); }, later: run => { queue.push(run); } });
  return { audio, queue, made, asked: () => asked, idle() { let n = 0; while (queue.length) { queue.shift()(); n++; assert.ok(n < 1000, '停不下來'); } return n; }, heard: (c, i = 0) => made[c].sources[i].buffer.getChannelData(0) };
}
const same = (a, b, what) => { assert.equal(a.length, b.length, what); for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) assert.fail(`${what}：第 ${i} 點 ${a[i]} ≠ ${b[i]}`); };

function check(create) {
  // 閒的時候先算好：雨、雷依序各用一段亂數；算完就停；真的下雨時一個亂數都不用再要
  const r = rig(create), random = seeded(), rain = oldRain(48000, random), rumble = oldRumble(48000, random);
  assert.equal(r.asked(), 0, '建的當下不算'); const slices = r.idle(); assert.equal(slices, 35, '20＋15 片'); assert.equal(r.asked(), 192000 + 144000); const before = r.asked();
  r.audio.update(1, 0); same(r.heard(0), rain, '雨聲'); assert.equal(r.audio.thunder(30), true); same(r.heard(0, 1), rumble, '雷聲'); assert.equal(r.asked(), before, '下雨、打雷的那一格不再算噪音');
  // 雨停再下、再打雷：同一份
  const first = [r.made[0].sources[0].buffer, r.made[0].sources[1].buffer]; r.audio.update(0, 0); assert.equal(r.audio.active(), false); r.audio.update(1, 0); r.audio.thunder(5); assert.equal(r.made.length, 2);
  assert.ok(r.made[1].sources[0].buffer === first[0] && r.made[1].sources[1].buffer === first[1], '共用同一份'); assert.deepEqual([r.asked(), r.made[1].buffers, r.queue.length], [before, 0, 0], '沒有重算、沒有多一份、沒有留著計時');
  // 才算到第三片就下雨：剩下的當場補完，樣本還是同一串
  const early = rig(create); for (let i = 0; i < 3; i++) early.queue.shift()(); early.audio.update(1, 0); same(early.heard(0), oldRain(48000, seeded()), '算到一半就下雨'); early.idle(); early.audio.thunder(0); assert.equal(early.asked(), 192000 + 144000, '每一點只算一次');
  // 取樣率猜錯（44.1 kHz）：照實際的重算，之後留著
  const other = rig(create, { rate: 44100 }); other.audio.update(1, 0); same(other.heard(0), oldRain(44100, seeded()), '44.1 kHz'); other.idle(); const n = other.asked(); other.audio.update(0, 0); other.audio.update(1, 0); other.audio.thunder(1); assert.equal(other.asked(), n); assert.equal(other.heard(1, 1).length, 44100 * 3);
}
test('雨聲雷聲：樣本和以前逐點相同，先算好、只算一次、共用', () => check(shipped));
for (const [what, from, to] of [
  ['每場雨重算', "if (noise?.rate !== ctx.sampleRate)", 'if (true)'], ['沒看取樣率', "if (noise?.rate !== ctx.sampleRate)", 'if (!noise)'], ['沒先算', 'if (AudioCtx) ahead(Object.keys(NOISES));', ''], ['半套就播', 'noise.run(Infinity); ', ''],
  ['每片都重來', 'kept[kinds[0]] ??=', 'kept[kinds[0]] ='], ['少了頭尾淡化', 'out[k] = out[k] * r + out[size - fade + k] * (1 - r);', ''], ['係數改了一位', 'b3 = 0.8665 * b3', 'b3 = 0.8666 * b3'], ['雷聲退得慢', '(rate * 0.8)', '(rate * 0.9)'],
]) test(`故意改壞必須紅：${what}`, async () => {
  assert.equal(SOURCE.split(from).length, 2, `錨點要剛好一處：${from}`);
  const { createRainAudio } = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(SOURCE.replace(from, () => to))}`); assert.throws(() => check(createRainAudio), { code: 'ERR_ASSERTION' });
});
