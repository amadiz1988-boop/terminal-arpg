// G8L-211 火山爆發的聲音。全部是 RO 與天翼的原版音效，不合成：只排時間、調大小、左右、變悶（隔得遠）。
// 時間都從起爆那一刻算（和畫面同一個時鐘）：先看到、聲音照距離晚到——山腳與城裡 12.9／13 秒，隔海 45 秒（和畫面上的壓力波同一刻）。地震走地下，先到。
// 風聲、鳥叫、海浪地圖自己就有，這裡不重複放。平常（沒有火山）一個檔都不載。原廠沒有這種場面，沒有對照。
import { HIT, HITS, PANE, PRE } from './odin-gfx-burst.mjs';
import { LAVA } from './odin-gfx-volcano-near.mjs';
import { FALL, fallLook } from './odin-gfx-volcano-ash.mjs';
import { WAVE } from './odin-sea-volcano.mjs';

const BOOM = '/ro/client/weather/volcano-boom.4337381c2c1f98a2.wav', AFTER = '/ro/client/weather/volcano-after.25d740a560dcea86.wav'; // 天翼 map 1300、1301（轉單聲道）；其他是 data/wav 底下的 RO 原檔
// 檔名 → [原檔最大聲是幾成, 最響那一下在第幾秒]：每支先拉到一樣大再乘下面的音量；「撞」的聲音從最響那一下切進去，巨響之前不會先漏出聲
export const CLIPS = Object.freeze({ '_stone_explosion.wav': [0.68, 0.449], 'bomb_die.wav': [1.00, 0.385], 'chimera_lava_attack.wav': [1.00, 0.151], 'chimera_lava_die.wav': [0.85, 0.577], 'chimera_lava_stand.wav': [0.75, 0.321], 'earth_quake.wav': [1.00, 0.662], 'effect/_stone.wav': [0.99, 0.342], 'effect/ag_rock_down.wav': [1.00, 1.067], 'effect/ag_tornado_storm.wav': [1.00, 0.342], 'effect/bo_acidified_zone_fire.wav': [0.81, 0.598], 'effect/bo_throwrock.wav': [1.00, 0.087], 'effect/ef_firewall.wav': [0.91, 0.342], 'effect/ef_magnumbreak.wav': [1.00, 0.108], 'effect/ef_thunderstorm.wav': [1.00, 0.342], 'effect/em_activity_burn.wav': [0.92, 0.854], 'effect/hyper_novice/hn_meteor_storm_buster.wav': [1.00, 1.238], 'effect/iq_second_flame.wav': [0.58, 0.236], 'effect/lg_earthdrive.wav': [1.00, 0.236], 'effect/mt_rush_quake.wav': [0.82, 0.705], 'effect/npc_blazing_eruption.wav': [1.00, 0.556], 'effect/sr_earthshaker.wav': [1.00, 0.023], 'effect/storm.wav': [1.00, 0.278], 'effect/wh_galestorm.wav': [1.00, 1.003], 'effect/wizard_fire_pillar_a.wav': [0.90, 0.087], 'effect/wizard_fire_pillar_b.wav': [1.00, 0.023], 'explosion_die.wav': [1.00, 0.001], 'hardrock_mommoth_die.wav': [0.82, 0.065], 'hardrock_titan_attack.wav': [0.99, 0.023], 'harpy_stand.wav': [0.43, 0.129], 'lava_golem_attack.wav': [0.85, 0.683], 'lava_golem_move.wav': [0.79, 0.129], 'lava_toad_stand.wav': [0.41, 0.065], 'magma_eruption.wav': [0.99, 1.152], 'peco_egg_crash.wav': [1.00, 0.000], 'se_crow1.wav': [0.57, 0.044], 'se_des_wind2.wav': [1.00, 6.822], 'se_gas_pushhh.wav': [0.67, 0.087], 'se_pyramid_sandfall_01.wav': [0.49, 0.492], 'se_pyramid_sandfall_02.wav': [0.51, 0.129], 'se_train_2.wav': [0.62, 0.683], [BOOM]: [1.00, 0.236], [AFTER]: [0.96, 0.790] });
const clamp = x => Math.min(1, Math.max(0, x)), lerp = (env, t) => { if (t <= env[0][0]) return env[0][1]; for (let i = 1; i < env.length; i++) if (t < env[i][0]) { const [a, u] = env[i - 1], [b, v] = env[i]; return u + (v - u) * (t - a) / (b - a); } return env.at(-1)[1]; };
const rnd = (n, k) => { const s = Math.sin(n * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); }; // 每台裝置聽到同一段

// 一直響的：[檔名, 音量, 左右, 只留幾赫以下（0＝原樣）, 起爆後幾秒 → 幾成]。fire＝乘熔岩還燒幾成；ash＝乘灰下多大
export const BEDS = Object.freeze({
  near: [
    ['earth_quake.wav', 0.13, 0, 700, [[1.4, 0], [2.6, 1], [9.8, 1], [11, 0]]], ['se_train_2.wav', 0.10, 0, 500, [[1.4, 0], [2.6, 1], [9.8, 1], [11, 0]]], // 起爆後不停的低沉隆隆
    ['earth_quake.wav', 0.42, 0, 0, [[10.3, 0], [11.5, 0.15], [12.85, 1], [13.2, 0]]], ['se_des_wind2.wav', 0.36, 0, 0, [[5.6, 0], [9.2, 0.12], [11.4, 0.35], [12.9, 1], [14.6, 0.7], [17, 0]]], // 塵牆逼近
    ['se_pyramid_sandfall_01.wav', 0.20, 0, 0, [[12.95, 0], [13.1, 1], [14.5, 0.6], [18.5, 0]]], // 細沙打在身上
    ['earth_quake.wav', 0.34, 0, 0, [[13.5, 0], [14.5, 1], [18, 0.6], [20, 0.3], [22.5, 0]]], ['se_train_2.wav', 0.20, 0, 500, [[13.5, 0], [14.5, 1], [18, 0.7], [20, 0.35], [22.5, 0]]],
    ['effect/em_activity_burn.wav', 0.30, 0, 0, [[17, 0], [20.5, 0.75], [25, 0.85], [30, 1]], 'fire'], ['se_train_2.wav', 0.12, 0.1, 400, [[17, 0], [30, 1]], 'fire'], // 噴泉持續的吼聲
  ],
  far: [['earth_quake.wav', 0.17, 0, 260, [[13.8, 0], [15.3, 1], [17, 0.7], [24, 0.55], [60, 0.5]], 'fire'], ['se_train_2.wav', 0.09, 0, 300, [[13.8, 0], [15.3, 1], [60, 0.6]], 'fire'], ['se_des_wind2.wav', 0.13, 0, 0, [[23.6, 0], [24, 0.6], [29, 1], [34, 0.5], [60, 0.3], [130, 0]]]],
  sea: [['earth_quake.wav', 0.13, -0.2, 260, [[WAVE.shore - 5, 0], [WAVE.shore, 1.2], [WAVE.shore + 8, 0.9]], 'fire'], ['se_train_2.wav', 0.12, -0.2, 400, [[WAVE.shore, 0], [WAVE.shore + 2, 1], [WAVE.shore + 8, 0.7]], 'fire'], ['effect/em_activity_burn.wav', 0.13, -0.3, 900, [[60, 0], [100, 1]], 'fire']],
  ash: [['se_pyramid_sandfall_01.wav', 0.16, -0.3, 5200, [[100, 0], [120, 1]], 'ash'], ['se_pyramid_sandfall_02.wav', 0.12, 0.4, 4200, [[100, 0], [120, 1]], 'ash'], ['se_des_wind2.wav', 0.13, 0, 900, [[100, 0], [120, 1]], 'ash'], ['earth_quake.wav', 0.12, 0, 220, [[100, 0], [120, 1]], 'ash']],
});
// 響一下的：[起爆後幾秒, 檔名, 音量, 左右, 只留幾赫以下, 從哪裡切（1＝最響那一下、0＝檔頭）, 幾秒收掉（0＝放完）]
const quake = (t, k) => [[t, 'earth_quake.wav', 0.42 * k, 0, 0, 1, 2.6], [t, 'se_train_2.wav', 0.25 * k, 0, 500, 0, 2.6], [t + 0.3, t % 2 ? 'effect/_stone.wav' : 'effect/bo_throwrock.wav', 0.08, t % 2 ? 0.4 : -0.3, 0, 0, 0]];
const TAPS = [[12.55, 0.21, 0.022], [12.557, -0.75, 0.027], [12.605, 0.51, 0.023], [12.622, 0.77, 0.059], [12.646, -0.03, 0.029], [12.719, -0.8, 0.045], [12.848, 0.21, 0.032], [12.871, -0.41, 0.022], [12.928, -0.84, 0.048], [12.936, -0.24, 0.048], [13.062, 0.77, 0.025], [13.077, 0.58, 0.048], [13.277, -0.34, 0.04], [13.38, -0.38, 0.022], [13.472, -0.33, 0.025], [13.626, -0.01, 0.066]]; // 碎石打在擋風玻璃上：[幾秒, 左右, 多大]，和畫面的印子同一刻（odin-gfx-burst.mjs）
export const SHOTS = Object.freeze({
  near: [
    ...PRE.quakes.flatMap((t, i) => quake(t, 0.55 + 0.45 * i / PRE.quakes.length)), ...PRE.puffs.map(t => [t + HIT, 'se_gas_pushhh.wav', 0.10, 0, 900, 0, 0]), // 前兆：地鳴；小噴的聲音也晚 12.9 秒
    [0.28, 'earth_quake.wav', 0.40, 0, 0, 1, 5], [0.28, 'effect/mt_rush_quake.wav', 0.34, 0, 500, 1, 2.6], [0.55, 'effect/bo_throwrock.wav', 0.07, -0.3, 0, 0, 0], [0.85, 'effect/_stone.wav', 0.08, 0.4, 0, 0, 0], // 起爆：腳下先震，空氣裡還沒有聲音
    [10.7, 'se_crow1.wav', 0.16, 0.4, 0, 0, 0], [11.2, 'se_crow1.wav', 0.10, -0.3, 0, 0, 0], ...TAPS.map(([t, x, z], i) => [t, i % 3 === 2 ? 'hardrock_titan_attack.wav' : 'peco_egg_crash.wav', 0.16 + 3.24 * z, x * 0.8, 0, 1, 0]),
    // 巨響：十支疊在同一瞬間，低中高都有，手機喇叭才聽得到
    ...[['bomb_die.wav', 0.75, 0], ['magma_eruption.wav', 0.75, 0], ['effect/hyper_novice/hn_meteor_storm_buster.wav', 0.6, 0], [BOOM, 0.8, 0], ['effect/ef_magnumbreak.wav', 0.6, 0], ['_stone_explosion.wav', 0.45, 0], ['explosion_die.wav', 0.5, 0.01], ['hardrock_mommoth_die.wav', 0.5, 0.03], ['effect/sr_earthshaker.wav', 0.5, 0.02], ['effect/ef_thunderstorm.wav', 0.4, 0.04], ['effect/mt_rush_quake.wav', 0.85, 0]].map(([f, g, d]) => [HIT + d, f, g, 0, 0, 1, 0]), [HIT, 'earth_quake.wav', 0.6, 0, 0, 1, 3.5],
    [HIT + 0.75, 'effect/npc_blazing_eruption.wav', 0.38, 0, 0, 1, 0], [HIT + 1.5, AFTER, 0.28, -0.3, 900, 1, 0], [HIT + 2.3, 'effect/lg_earthdrive.wav', 0.26, 0.3, 700, 1, 0],
    [HIT + 0.38, 'harpy_stand.wav', 0.22, -0.35, 0, 0, 0], [HIT + 0.52, 'harpy_stand.wav', 0.20, 0.5, 0, 0, 0], [HIT, 'effect/ag_tornado_storm.wav', 0.42, 0, 0, 0, 3.2], [HIT + 0.05, 'effect/storm.wav', 0.34, 0, 0, 0, 4], [HIT + 1.45, 'effect/wh_galestorm.wav', 0.30, 0.2, 1400, 0, 2.4],
    [HIT + 1.1, 'effect/bo_throwrock.wav', 0.20, 0.6, 0, 0, 0], [HIT + 1.9, 'effect/ag_rock_down.wav', 0.22, -0.6, 0, 0, 0], [HIT + 2.9, 'effect/_stone.wav', 0.13, 0.4, 0, 0, 0], [HIT + 3.9, 'effect/bo_throwrock.wav', 0.10, -0.4, 0, 0, 0],
  ],
  far: [...[['bomb_die.wav', 0.42, 0], ['magma_eruption.wav', 0.42, 0], [BOOM, 0.45, 0], ['effect/ef_magnumbreak.wav', 0.3, 0], ['effect/sr_earthshaker.wav', 0.3, 0.02], ['hardrock_mommoth_die.wav', 0.28, 0.03]].map(([f, g, d]) => [13 + d, f, g * 0.55, 0, 420, 1, 0]), [14.6, AFTER, 0.20, -0.4, 320, 1, 0], [15.5, 'effect/lg_earthdrive.wav', 0.15, 0.4, 280, 1, 0], [13.45, 'harpy_stand.wav', 0.14, -0.35, 0, 0, 0], [13.7, 'se_crow1.wav', 0.12, 0.5, 0, 0, 0], [14.3, 'se_crow1.wav', 0.08, -0.4, 0, 0, 0]],
  sea: [['magma_eruption.wav', 0.6, 0, 3500], ['effect/mt_rush_quake.wav', 0.8, 0, 0], ['effect/sr_earthshaker.wav', 0.45, 0.02, 3000], [BOOM, 0.55, 0, 2500], ['effect/ef_thunderstorm.wav', 0.22, 0.03, 2500]].map(([f, g, d, fc]) => [WAVE.shore + d, f, g, -0.1, fc, 1, 0]).concat([[WAVE.shore, 'effect/ag_tornado_storm.wav', 0.34, 0.1, 0, 0, 2.4], [WAVE.shore + 0.8, AFTER, 0.22, -0.3, 900, 1, 0]]),
  ash: [],
});
// 之後每 32 秒一次的大噴發：畫面 22 秒那次、聲音 34.9 秒到。[晚多少, …同上]
const AGAIN = Object.freeze({
  near: [[0, 'magma_eruption.wav', 0.55, 0, 0, 1, 0], [0, BOOM, 0.42, 0, 0, 1, 0], [0.03, 'effect/npc_blazing_eruption.wav', 0.42, 0, 0, 1, 0], [0.01, 'effect/ef_magnumbreak.wav', 0.32, 0, 0, 1, 0], [0.05, 'chimera_lava_die.wav', 0.30, 0, 0, 1, 0], [0.3, 'earth_quake.wav', 0.22, 0, 0, 0, 2.6], [0.9, AFTER, 0.20, -0.2, 900, 1, 0]],
  far: [[0, 'bomb_die.wav', 0.126, 0, 360, 1, 0], [0, BOOM, 0.135, 0, 360, 1, 0], [0.02, 'effect/sr_earthshaker.wav', 0.09, 0, 360, 1, 0]], sea: [], ash: [],
});
const SPIT = [['effect/wizard_fire_pillar_b.wav', 0.20, 1500], ['effect/wizard_fire_pillar_a.wav', 0.20, 1500], ['effect/ef_firewall.wav', 0.17, 1800], ['effect/iq_second_flame.wav', 0.17, 1500], ['chimera_lava_attack.wav', 0.15, 1400], ['effect/bo_acidified_zone_fire.wav', 0.16, 1800]], BUBBLE = ['lava_toad_stand.wav', 'lava_golem_move.wav', 'chimera_lava_stand.wav', 'lava_golem_attack.wav'], EACH = 1.45;
// 這張圖聽哪幾套（近處山腳、城裡遠遠聽、隔海、落灰）
export const setsOf = map => [map === PANE.map ? 'near' : map === 'yuno' ? 'far' : map === 'odin_tem01' ? 'sea' : null, FALL.maps.includes(map) ? 'ash' : null].filter(Boolean);
// [from, to) 之間要響哪幾下（起爆後幾秒）。left：到解除還有幾秒（從 from 算）——熔岩熄了就不噴
export function shotsIn(set, from, to, left = Infinity) {
  const out = SHOTS[set].filter(s => s[0] >= from && s[0] < to), lit = t => left - (t - from) > 60;
  for (let n = Math.max(0, Math.floor((from - LAVA.first - HIT) / LAVA.every)); LAVA.first + HIT + n * LAVA.every < to; n++) for (const [d, ...s] of AGAIN[set]) { const t = LAVA.first + HIT + n * LAVA.every + d; if (t >= from && t < to && lit(t)) out.push([t, ...s]); }
  if (set === 'near') for (let n = Math.max(0, Math.floor((from - 18) / EACH) - 1); 18 + n * EACH < to; n++) { // 噴泉一陣一陣噴濺、熔岩冒泡
    const t = 18 + (n + 0.6 * rnd(n, 1)) * EACH, [f, g, fc] = SPIT[n % SPIT.length], b = t + 0.7; if (t >= from && t < to && lit(t)) out.push([t, f, g * (0.75 + 0.4 * rnd(n, 2)), 0.7 * rnd(n, 3) - 0.35, fc, 0, 0]);
    if (n % 2 && b >= from && b < to && lit(b)) out.push([b, BUBBLE[(n >> 1) % BUBBLE.length], 0.13, 0.6 * rnd(n, 4) - 0.3, 1600, 0, 0]);
  }
  return out;
}
export const bedsAt = (sets, event, now, map) => { const q = (now - event.blast) / 1000, left = (event.phases.clear - now) / 1000, fire = clamp((left - 60) / 180), ash = sets.includes('ash') ? fallLook(event, now, map)?.am ?? 0 : 0; return sets.flatMap(set => BEDS[set].map(([, g, , , env, by]) => g * lerp(env, q) * (by === 'fire' ? fire : by === 'ash' ? ash : 1))); };
// 接下來 40 秒內用得到哪些檔：只有這些放在記憶體裡，用完就還
export const SOON = 40;
export function filesAt(sets, q, left = Infinity) {
  const beds = sets.flatMap(s => BEDS[s]).filter(b => lerp(b[4], q) > 0 || lerp(b[4], q + SOON) > 0 || b[4].some(([t, v]) => v > 0 && t >= q && t < q + SOON)); return [...new Set([...beds.map(b => b[0]), ...sets.flatMap(s => shotsIn(s, q - 1, q + SOON, left)).map(x => x[1])])];
}
export const VOLCANO_FILES = Object.freeze(Object.keys(CLIPS).filter(f => !f.startsWith('/'))); // 給 scripts/generate-odin-rbl-assets.mjs 收進正式機：漏一支就 404、那一聲不響

export const AHEAD = 1.2, LATE = 0.35, WAV = '/ro/client/rbl/data/wav/'; // 提早幾秒排進音訊時鐘；晚到多久還補響
const seam = (m, sr) => { const k = Math.min(Math.round(0.35 * sr), m.length >> 2), out = m.slice(0, m.length - k); for (let i = 0; i < k; i++) out[i] = m[i] * Math.sqrt(i / k) + m[m.length - k + i] * Math.sqrt(1 - i / k); return out; }; // 頭尾交疊：接起來沒有斷點

// context()：頁面已解鎖的 AudioContext；volume()：遊戲音效音量（關掉＝0）
export function installVolcanoSound({ context, volume, get = async file => (await fetch(file.startsWith('/') ? file : WAV + file.split('/').map(encodeURIComponent).join('/'))).arrayBuffer() }) {
  let key = '', sets = [], clips = new Map(), beds = [], bus = null, upto = null, checked = -Infinity, failed = 0, played = 0, small = null; const loops = new Map();
  const ready = file => clips.get(file)?.buffer ?? null;
  // 原檔都是 22 kHz：照原本的細度解開，記憶體是照喇叭 48 kHz 解的一半，聽起來一樣
  const decode = async bytes => { try { small ??= new OfflineAudioContext(1, 1, 22050); return await small.decodeAudioData(bytes.slice(0)); } catch { return context().decodeAudioData(bytes); } };
  function load(files) { for (const file of files) if (!clips.has(file)) { const slot = { buffer: null }; clips.set(file, slot); (async () => { const b = await decode(await get(file)); if (clips.get(file) === slot) slot.buffer = b; })().catch(error => { failed++; console.warn('[odin-volcano] sound', file, error); }); } }
  function out() { const c = context(); if (bus?.c === c) return bus; const press = c.createDynamicsCompressor(), gain = c.createGain(); for (const [k, v] of Object.entries({ threshold: -4, knee: 3, ratio: 20, attack: 0.002, release: 0.12 })) press[k].value = v; gain.gain.value = 0; press.connect(gain).connect(c.destination); return (bus = { c, press, gain }); } // 十幾支疊在一起也不破音
  function chain(c, source, pan, low) { let head = source; const g = c.createGain(); if (low) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = low; head.connect(f); head = f; } head.connect(g); let tail = g; if (pan && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = pan; g.connect(p); tail = p; } tail.connect(out().press); return g; }
  function shoot([, file, gain, pan, low, peak, len], wait) {
    const buffer = ready(file), late = Math.max(0, -wait); if (!buffer || late > LATE) return false; const c = context(), [top, at] = CLIPS[file], s = c.createBufferSource(), g = chain(c, s, pan, low), t = c.currentTime + Math.max(0, wait), k = gain / top; s.buffer = buffer;
    g.gain.setValueAtTime(peak ? 0 : k, t); if (peak) g.gain.linearRampToValueAtTime(k, t + 0.004); if (len) { g.gain.setValueAtTime(k, t + len * 0.45); g.gain.linearRampToValueAtTime(0.0001, t + len); s.stop(t + len + 0.05); }
    s.start(t, (peak ? at : 0) + late); s.onended = () => g.disconnect(); played++; return true;
  }
  function bed(i, spec, level) { // 一直響的：有聲才開，靜了就停
    const [file, , pan, low] = spec, c = context(), on = beds[i]; if (!(level > 0.001)) { if (on) { on.g.gain.setTargetAtTime(0, c.currentTime, 0.15); on.s.stop(c.currentTime + 1); beds[i] = null; } return; }
    const buffer = ready(file); if (!buffer) return; const k = level / CLIPS[file][0]; if (on) { if (Math.abs(on.k - k) > 0.002) { on.k = k; on.g.gain.setTargetAtTime(k, c.currentTime, 0.12); } return; }
    let loop = loops.get(file); if (!loop) { const m = seam(buffer.getChannelData(0), buffer.sampleRate); loop = c.createBuffer(1, m.length, buffer.sampleRate); loop.copyToChannel(m, 0); loops.set(file, loop); }
    const s = c.createBufferSource(), g = chain(c, s, pan, low); s.buffer = loop; s.loop = true; g.gain.value = 0; g.gain.setTargetAtTime(k, c.currentTime, 0.12); s.start(c.currentTime, loop.duration * rnd(i, 9)); s.onended = () => g.disconnect(); beds[i] = { s, g, k };
  }
  function hush() { for (const b of beds) if (b) { try { b.s.stop(); } catch { /* 已經停了 */ } b.g.disconnect(); } beds = []; if (bus) { bus.press.disconnect(); bus.gain.disconnect(); bus = null; } upto = null; }
  return {
    // 每格叫一次。event：volcanoOn 回來的那一場（沒有＝全部收掉）
    update(event, now, map) {
      const next = event && Number.isFinite(event.blast) && now < event.phases.clear ? setsOf(map) : [], id = next.length ? `${event.id} ${map}` : ''; if (id !== key) { hush(); clips.clear(); loops.clear(); checked = -Infinity; key = id; sets = next; } if (!id) return;
      const q = (now - event.blast) / 1000, loud = Math.min(1, Number(volume()) || 0); if (!(loud > 0) || !context()) { hush(); return; }
      const left = (event.phases.clear - now) / 1000; if (Math.abs(q - checked) > 5) { checked = q; const keep = filesAt(sets, q, left); for (const f of clips.keys()) if (!keep.includes(f)) { clips.delete(f); loops.delete(f); } load(keep); } if (!clips.size) return;
      const { c, gain: { gain } } = out(); gain.cancelScheduledValues(c.currentTime); gain.setValueAtTime(loud * 0.9, c.currentTime); gain.setTargetAtTime(0, c.currentTime + 1, 0.2); // 一秒沒畫（關眼、切到別的分頁）聲音就自己淡掉，不用計時器
      if (upto === null || q > upto || q < upto - AHEAD - 1) upto = q; // 中途進場、切回分頁：以前的不補
      const to = q + AHEAD; for (const set of sets) for (const s of shotsIn(set, upto, to, left - (upto - q))) shoot(s, s[0] - q); upto = to;
      const specs = sets.flatMap(set => BEDS[set]); bedsAt(sets, event, now, map).forEach((level, i) => bed(i, specs[i], level));
    },
    stop() { hush(); clips.clear(); loops.clear(); key = ''; }, diagnostics: () => ({ key, sets, loaded: [...clips.values()].filter(c => c.buffer).length, wanted: clips.size, failed, played, beds: beds.filter(Boolean).length }),
  };
}
