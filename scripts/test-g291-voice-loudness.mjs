// G8L-291 所有人聲一樣大（使用者 2026-12-30：有些人大聲、有些人小聲，音量拉一半還是很小聲）。每一種人聲都走 voice-loudness.mjs 的 level()，這裡餵很不一樣的聲音，出來要一樣大。
// 量法用自己寫的（照 ITU-R BS.1770 的係數，48 kHz），不拿程式自己的量法驗自己；最後把規則改壞，都要紅。真的錄音前後數字在交件說明。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), RATE = 48000, read = f => readFileSync(join(DASH, f), 'utf8').replaceAll('\r\n', '\n');
const load = source => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
// 像人聲的東西：基頻和泛音、一個字一個字、中間停頓；low 越大低頻越重
function voice({ pitch, low, amp, seconds = 4, pause = 0.3, burst = 0 }) {
  const x = new Float32Array(RATE * seconds); let seed = 7; const rnd = () => ((seed = seed * 16807 % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < x.length; i++) { const t = i / RATE, word = t % 0.32 / 0.32, open = t % 2 > 2 - pause * 2 ? 0 : Math.sin(Math.PI * word) ** 0.6; let v = 0.02 * rnd(); for (let k = 1; k * pitch < 5000; k++) v += Math.sin(2 * Math.PI * k * pitch * t + k * k) / k ** low; x[i] = v * open + 0.004 * rnd(); }
  let peak = 0; for (const v of x) peak = Math.max(peak, Math.abs(v)); for (let i = 0; i < x.length; i++) x[i] *= amp / peak; if (burst) for (let i = 0; i < 480; i++) x[RATE + i] = burst * Math.sin(i / 5);
  return x;
}
const filter = (x, b, a) => { const y = new Float32Array(x.length); for (let i = 0; i < x.length; i++) y[i] = b[0] * x[i] + b[1] * (x[i - 1] ?? 0) + b[2] * (x[i - 2] ?? 0) - a[0] * (y[i - 1] ?? 0) - a[1] * (y[i - 2] ?? 0); return y; };
function measure(x, phone) { // 標準裡列的 48 kHz 係數；phone：300 Hz 二階高通（手機喇叭放不出低音）
  let y = filter(filter(x, [1.53512485958697, -2.69169618940638, 1.19839281085285], [-1.69065929318241, 0.73248077421585]), [1, -2, 1], [-1.99004745483398, 0.99007225036621]);
  if (phone) y = filter(y, [0.97261390, -1.94522780, 0.97261390], [-1.94447766, 0.94597794]);
  const B = []; for (let i = 0; i + 19200 <= y.length; i += 4800) { let s = 0; for (let k = i; k < i + 19200; k++) s += y[k] ** 2; B.push(s / 19200); }
  const lufs = v => -0.691 + 10 * Math.log10(v), mean = L => L.reduce((a, b) => a + b, 0) / L.length, on = B.filter(v => v > 0 && lufs(v) > -70), gate = lufs(mean(on)) - 10; return lufs(mean(on.filter(v => lufs(v) > gate)));
}
const CAST = { 高而大聲: { pitch: 240, low: 0.9, amp: 0.95 }, 高而小聲: { pitch: 240, low: 0.9, amp: 0.13 }, 低沉: { pitch: 115, low: 1.5, amp: 0.8 }, 很低沉又小聲: { pitch: 110, low: 1.55, amp: 0.35 }, 停頓多: { pitch: 180, low: 1.2, amp: 0.4, pause: 0.85, seconds: 6 }, 一個爆點: { pitch: 180, low: 1.2, amp: 0.3, burst: 0.8 }, 只有半秒: { pitch: 200, low: 1.1, amp: 0.3, seconds: 0.6, pause: 0 } };
function same(mod) {
  const rows = Object.entries(CAST).map(([who, how]) => { const x = voice(how), before = measure(x, true); assert.ok(Math.abs(mod.loudness(x, RATE).phone - before) < 0.5, `量得和標準一樣 ${who}`); mod.level(x, RATE); let peak = 0; for (const v of x) { assert.ok(Number.isFinite(v)); peak = Math.max(peak, Math.abs(v)); } return { who, before, phone: measure(x, true), all: measure(x, false), peak }; }), say = JSON.stringify(rows, (k, v) => (typeof v === 'number' ? +v.toFixed(2) : v));
  assert.ok(Math.max(...rows.map(r => r.before)) - Math.min(...rows.map(r => r.before)) > 12, '餵進去的本來差很多'); for (const r of rows) { assert.ok(r.phone > -14.6 && r.phone < -11.4, `手機 ${say}`); assert.ok(r.all > -13.5 && r.all < -9, `整句 ${say}`); assert.ok(r.peak <= 0.951, `爆音 ${say}`); }
}
test('★大聲、小聲、低沉、停頓多、有爆點、只有半秒：出來一樣大（手機聽到的目標 -12 LUFS；尖峰多的收完會差一點），不爆音', async () => same(await load(read('voice-loudness.mjs'))));
test('沒有聲音的不動；很輕的氣音不拉成雜訊（最多 22 dB）', async () => {
  const { level } = await load(read('voice-loudness.mjs')), none = new Float32Array(RATE); level(none, RATE); assert.ok(none.every(v => v === 0)); level(new Float32Array(0), RATE);
  const breath = voice({ pitch: 200, low: 1, amp: 0.003 }), was = breath.slice(); level(breath, RATE); const power = x => Math.sqrt(x.reduce((a, v) => a + v * v, 0)), more = power(breath) / power(was); assert.ok(more > 4 && more < 10 ** (22.1 / 20), `${more}`);
});
test('★拉桿：0 沒聲音、50 比原樣小 3 dB、100 原樣；總音量一起算；每一種人聲的播放都用這一個，沒有自己的底數', async () => {
  const { applyVoiceVolume } = await load(read('audio-prefs.mjs')), at = prefs => { globalThis.window = { roAudio: { get: () => prefs } }; const e = {}; applyVoiceVolume(e); return [e.muted, +e.volume.toFixed(3)]; };
  try { assert.deepEqual([at({ soundVolume: 0 }), at({ soundVolume: 50 }), at({ soundVolume: 100 }), at({ soundVolume: 100, masterVolume: 50 }), at({ soundVolume: 50, muted: true })[0], at({ soundVolume: 50, soundEnabled: false })[0]], [[true, 0], [false, 0.707], [false, 1], [false, 0.5], true, true]); } finally { delete globalThis.window; }
  for (const file of ['odin-npc-voice.mjs', 'odin-npc-chat.mjs', 'odin-story-talk.mjs', 'odin-story-replay.mjs', 'odin-weather-news.mjs']) { const s = read(file); assert.ok(s.includes('applyVoiceVolume(') && !s.includes('applySoundVolume') && !/new (win\.)?Audio\(/.test(s), file); }
});
test('★講話時音樂和戰鬥音效讓開：拉桿都在 50，人聲至少大 6 dB（地圖音樂 210 首中位 -11.7 LUFS；每秒五下的打鬥在拉桿 50 是 -16.2；都是 12/30 量的）', () => {
  const to = Number(/DUCK = Object\.freeze\(\{ to: ([\d.]+)/.exec(read('npc-voice-player.mjs'))[1]), db = v => 20 * Math.log10(v), speech = -10.5 + db(Math.sqrt(0.5)); assert.ok(speech - (-11.7 + db(0.5) + db(to)) > 6 && speech - (-16.2 + db(to)) > 6);
  const app = read('app.js'), audio = read('player-audio.js'), bgm = { volume: -1 }, run = win => new Function('window', '$', 'audioPrefs', 'masterGain', 'odinStrike', `${/function levelBgm\(\) \{[^]*?\n\}/.exec(audio)[0]}\nlevelBgm();`)(win, () => bgm, { musicVolume: 50 }, () => 1, { hush: () => 0.5 });
  run({}); assert.equal(bgm.volume, 0.25); run({ roVoiceDuck: 0.4 }); assert.ok(Math.abs(bgm.volume - 0.1) < 1e-9, '大招和說話一起算');
  assert.ok(audio.includes("addEventListener('ro-voice-duck', levelBgm)")); assert.equal(app.split('* (window.roVoiceDuck ?? 1)').length - 1, 3, '眼睛的音樂、眼睛的音效、小視窗的音效'); assert.ok(app.includes('() => window.roVoiceDuck,'), '舞台當格就重設');
});
test('★用元素播的人聲也放大：海姆達爾影片、商人、語音訊息；拉桿和別的人聲同一條', () => {
  for (const [file, says] of [['heimdall-media.mjs', 'liftVoice(video, LIFT.film)'], ['service-entry-heimdall.mjs', 'liftVoice(video, LIFT.film)'], ['krm-frozen-shared.mjs', 'liftVoice(voice, LIFT.merchant)'], ['media-volume.js', 'voice.liftVoice(target, voice.LIFT.message)'], ['npc-voice-player.mjs', 'liftVoice(media, LIFT.spare, win)']]) assert.equal(read(file).split(says).length, 2, file);
  assert.equal(read('app.js').split('Math.sqrt(audioPrefs.soundVolume / 100) * masterGain()').length, 3, '兩個影片入口');
});
test('把規則改壞都要紅', async () => {
  const source = read('voice-loudness.mjs');
  for (const [name, from, to] of [['不照手機聽到的補', 'LOUD.target - LOUD.gap - phone', '0'], ['不限幅', 'was = hold[b] = Math.min(LOUD.ceiling / (peak * gain), was + (1 - was) * back)', 'was = hold[b] = 1'], ['低頻不收', 'const low = bass(loud);', 'const low = 1;'], ['停頓也算', 'lufs(mean(loud)) - 10', '-Infinity']]) {
    assert.ok(source.includes(from), name); await assert.rejects(async () => same(await load(source.replace(from, to))), undefined, name);
  }
});
