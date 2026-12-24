// G8L-211 雨聲（g211-gfx-rain R2）：照抄原廠 Legacy 雨聲的 Web Audio 接法成我們的模組（不改原廠檔），音量跟著我們的雨量走。
// 借鏡來源（vendor/rbl/Renderer/Effects/RainWeather.js）：
//   - initRainSound（:507-588）：4 秒粉紅噪音循環（Paul Kellet 濾波係數）、頭尾 0.1 秒交叉淡化、2.8 kHz 峰值（雨打金屬）、2.2 kHz 低通、0.18 Hz LFO 推低通頻率（風聲起伏）、
//     音量 RAIN_VOLUME 0.03 × 玩家音量、0.5 秒淡入。→ 同一個圖、同一組數字。
//   - triggerRainDropSound（:590-635）：20 ms 白噪音、1.2～1.8 kHz 帶通、18 ms 衰減的滴答。原廠在每次落地濺水 25% 機率播（畫面裡每秒約 1 聲）；
//     我們的落地全在 GPU（CPU 不知道哪一滴落地），改成每秒 4 × 雨量 聲，平均節奏同樣是「看得到的落地裡偶爾一聲」。
//   - free（:1166-1185）：停 LFO 與噪音、關 AudioContext。→ 雨停（雨量回 0）或換成原廠雨時同樣收掉。
// 原廠雨（伺服器送 EF_RAIN）在跑時原廠自己有雨聲，呼叫端（odin-gfx.mjs）傳雨量 0，這裡就淡出關掉，不會兩套雨聲疊在一起。
export const RAIN_VOLUME = 0.03; // 原廠 :49
// 雷聲（R3，原廠 triggerThunderSound :641-689）：延遲＝距離×35 ms（夾 50～4000）、低通 max(80, 350 − 3×距離) Hz（越遠越悶）、
// 音量 0.9 × max(0.15, 1 − 距離/70) × 玩家音量、2.5 秒指數退到 0.005 × 玩家音量；聲音本身是 3 秒、時間常數 0.8 秒衰減的白噪音。
export function thunderSound(dist) {
  const d = Math.max(0, Number(dist) || 0);
  return { delayMs: Math.min(4000, Math.max(50, d * 35)), lowpass: Math.max(80, 350 - d * 3), gain: 0.9 * Math.max(0.15, 1 - d / 70) };
}

// 兩段噪音（g211-fps-covered）：原廠的式子與亂數順序一個字沒改，只是算一次就留著，每場雨、每聲雷、每個 AudioContext 共用（AudioBuffer 不屬於哪一個 context）。
// 切片算（run(n) 接著算 n 點）：iPhone Safari 沒有閒置回呼，一次算完 19 萬點會卡一格。常駐 48 kHz 時 4＋3 秒單聲道 32 位元＝1.34 MB。
export const NOISES = {
  rain(rate, random) { // 原廠 initRainSound（:507-546）：4 秒粉紅噪音、頭尾 0.1 秒交叉淡化
    const size = 4 * rate, out = new Float32Array(size); let i = 0, b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    return { rate, out, run(n) {
      if (i === size) return true;
      for (const end = Math.min(size, i + n); i < end; i++) {
        const white = random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179; b1 = 0.99332 * b1 + white * 0.0750759; b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856; b4 = 0.55 * b4 + white * 0.5329522; b5 = -0.7616 * b5 - white * 0.016898;
        out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11; b6 = white * 0.115926;
      }
      if (i < size) return false;
      const fade = Math.floor(rate * 0.1);
      for (let k = 0; k < fade; k++) { const r = k / fade; out[k] = out[k] * r + out[size - fade + k] * (1 - r); }
      return true;
    } };
  },
  rumble(rate, random) { // 原廠 triggerThunderSound（:641-660）：3 秒、時間常數 0.8 秒衰減的白噪音
    const size = rate * 3, out = new Float32Array(size); let i = 0;
    return { rate, out, run(n) { for (const end = Math.min(size, i + n); i < end; i++) out[i] = (random() * 2 - 1) * Math.exp(-i / (rate * 0.8)); return i === size; } };
  },
};
const LIKELY_RATE = 48000, SLICE = 9600, SLICE_GAP_MS = 50; // 猜 48 kHz（iPhone 的喇叭）；猜錯就在第一場雨照實際的重算一次，和以前一樣
const nextSlice = run => { setTimeout(() => run(), SLICE_GAP_MS); };

// sound：Legacy Preferences/Audio.js 的 Sound（{ play, volume }）；AudioCtx：建構子（測試傳假的）；random：亂數（測試固定）；later：排下一片（測試自己走）。
export function createRainAudio({ sound, AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext, random = Math.random, later = nextSlice } = {}) {
  let ctx = null, gain = null, nodes = [], acc = 0, level = 0, rate = LIKELY_RATE;
  const kept = {};
  function bufferOf(kind) {
    let noise = kept[kind];
    if (noise?.rate !== ctx.sampleRate) noise = kept[kind] = NOISES[kind](ctx.sampleRate, random);
    if (!noise.buffer) { noise.run(Infinity); noise.buffer = ctx.createBuffer(1, noise.out.length, ctx.sampleRate); noise.buffer.getChannelData(0).set(noise.out); noise.out = null; } // 還沒算完就下雨：剩下的現在補完
    return noise.buffer;
  }
  function ahead(kinds) { // 閒的時候一片一片先算好；中途下雨的那一段由 bufferOf 補完，這裡就跳過
    if (!kinds.length) return;
    const noise = kept[kinds[0]] ??= NOISES[kinds[0]](rate, random);
    later(() => ahead(noise.buffer || noise.run(SLICE) ? kinds.slice(1) : kinds));
  }
  if (AudioCtx) ahead(Object.keys(NOISES));
  const volume = () => RAIN_VOLUME * (Number(sound?.volume) || 0);
  function start() { // 原廠 initRainSound（:507-588）
    try { ctx = new AudioCtx(); } catch { ctx = null; return; }
    rate = ctx.sampleRate;
    if (ctx.state === 'suspended') ctx.resume?.().catch(() => {});
    const src = ctx.createBufferSource(); src.buffer = bufferOf('rain'); src.loop = true;
    const metal = ctx.createBiquadFilter(); metal.type = 'peaking'; metal.frequency.value = 2800; metal.Q.value = 1.2; metal.gain.value = 6;
    const low = ctx.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = 2200; low.Q.value = 1.0;
    gain = ctx.createGain();
    const lfo = ctx.createOscillator(), lfoGain = ctx.createGain(); lfo.frequency.value = 0.18; lfoGain.gain.value = 350; lfo.connect(lfoGain); lfoGain.connect(low.frequency);
    gain.gain.setValueAtTime(0, ctx.currentTime);
    src.connect(metal); metal.connect(low); low.connect(gain); gain.connect(ctx.destination);
    src.start(0); lfo.start(0);
    nodes = [lfo, src]; level = 0;
  }
  function stop() { // 原廠 free（:1166-1185）
    try { for (const n of nodes) { n.stop(); n.disconnect(); } ctx?.close(); } catch { /* ignore（同原廠） */ }
    ctx = null; gain = null; nodes = []; acc = 0; level = 0;
  }
  function drop() { // 原廠 triggerRainDropSound（:590-635）
    const now = ctx.currentTime, n = Math.floor(ctx.sampleRate * 0.02), buffer = ctx.createBuffer(1, n, ctx.sampleRate), data = buffer.getChannelData(0);
    for (let i = 0; i < n; i++) data[i] = random() * 2 - 1;
    const src = ctx.createBufferSource(); src.buffer = buffer;
    const band = ctx.createBiquadFilter(); band.type = 'bandpass'; band.frequency.value = 1200 + random() * 600; band.Q.value = 6.0;
    const g = ctx.createGain(); g.gain.setValueAtTime(Math.min(0.15, RAIN_VOLUME * 2.5) * (Number(sound?.volume) || 0) * Math.min(1, level), now); g.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);
    src.connect(band); band.connect(g); g.connect(ctx.destination); src.start(now);
    src.onended = () => { try { src.disconnect(); band.disconnect(); g.disconnect(); } catch { /* ignore */ } };
  }
  // 原廠 :641-689。原廠用 setTimeout 延遲；這裡直接排在音訊時間軸上（start(現在＋延遲)），同樣的延遲、不用計時器。
  // 原廠每次打雷重算 3 秒衰減噪音（48 kHz 14 萬次 Math.exp，手機 CPU 4× 約 15 ms 卡一幀）；這裡同一個式子只算一次、之後每次重用（NOISES）。
  function thunder(dist) {
    if (!ctx || !sound?.play) return false;
    const S = thunderSound(dist), vol = Number(sound.volume) || 0, at = ctx.currentTime + S.delayMs / 1000;
    const src = ctx.createBufferSource(); src.buffer = bufferOf('rumble');
    const low = ctx.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = S.lowpass;
    const g = ctx.createGain(); g.gain.setValueAtTime(S.gain * vol, at); g.gain.exponentialRampToValueAtTime(Math.max(1e-4, 0.005 * vol), at + 2.5);
    src.connect(low); low.connect(g); g.connect(ctx.destination); src.start(at);
    src.onended = () => { try { src.disconnect(); low.disconnect(); g.disconnect(); } catch { /* ignore */ } };
    return true;
  }
  return {
    thunder,
    // 每幀：amount＝畫出來的雨量（0～1.6），dt 秒。玩家關音效、雨量回 0 → 關掉。
    update(amount, dt) {
      const want = sound?.play && amount > 0.01 && Boolean(AudioCtx);
      if (want && !ctx) start();
      if (!ctx) return;
      if (!want) { stop(); return; } // 雨量 0 時音量已經跟著降到幾乎聽不到（下面 level 跟雨量走），直接收掉
      const target = Math.min(1, amount);
      if (Math.abs(target - level) > 0.02) { level = target; gain.gain.setTargetAtTime(volume() * level, ctx.currentTime, 0.5); } // 原廠 0.5 秒淡入
      acc += Math.max(0, dt) * 4 * level;
      while (acc >= 1) { acc -= 1; drop(); }
    },
    active: () => Boolean(ctx),
    stop,
  };
}
