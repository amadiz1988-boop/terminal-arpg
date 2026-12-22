// G8L-211 奧丁之擊的聲音：全部是 RO 客戶端原音效（使用者 12/22 從挑音頁選定；參數 g211-odin-strike sfx/movie_audio.py）。只有邏輯，Legacy 的東西由 odin-strike-stage.mjs 傳進來（node 可測）。
// 規則：聲音由畫面的那一刻觸發（R9）；每一拍的聲音在那一拍結束時收掉、不拖到下一拍（R13）；「靜」「停」「癒合」完全無聲（R8、R15、R21）；傷害數字跳一個響一下，用角色目前武器的打擊聲（R14、R15），爆擊再疊 RO 的爆擊命中聲，總傷害用阿修羅命中（R16）。
// file：data/wav 底下；rate 播放速度；from 從第幾秒取；take 取幾秒（0＝到底）；reverse 倒放；gain 音量；decay 每秒衰減（撞擊那一下 0.07 秒後開始收，約 0.4 秒收乾淨）
export const STRIKE_SOUNDS = Object.freeze({
  draw: { file: 'attack_twohand_sword.wav', rate: 0.9, from: 0, take: 0, reverse: false, gain: 1, decay: 0 },
  cut: { file: 'attack_twohand_sword.wav', rate: 0.62, from: 0.08, take: 0, reverse: false, gain: 1, decay: 0 },
  shatter: { file: '_frozen_explosion.wav', rate: 0.7, from: 0, take: 0, reverse: false, gain: 1, decay: 0 },
  second: { file: '_frozen_explosion.wav', rate: 0.62, from: 0, take: 0, reverse: false, gain: 0.5, decay: 0 }, // 第二波大塊衝過鏡頭：同一支、低一點小一點
  join: { file: 'effect/wizard_icewall.wav', rate: 1.6, from: 0, take: 0.7, reverse: true, gain: 0.6, decay: 0 },
  seal: { file: 'ice_titan_die.wav', rate: 1, from: 0.88, take: 1.2, reverse: false, gain: 1, decay: 9.5 },
  total: { file: 'effect/mon_\xbe\xc6\xbc\xf6\xb6\xf3 \xc6\xd0\xc8\xb2\xb1\xc7.wav', rate: 1, from: 0, take: 1.3, reverse: false, gain: 0.9, decay: 0 }, // 總傷害砸下：阿修羅命中（EffectTable.js 266）；韓文檔名用原始位元組，同 Legacy
});
export const HIT = Object.freeze({ voices: 4, lead: 0.02, decay: 17, take: Object.freeze([0.15, 0.22]), gain: Object.freeze([0.42, 0.95]), rate: Object.freeze([1, 0.86]), rise: 0.12, crit: 'effect/ef_hit2.wav', critGain: 0.62, critTake: 0.32 }); // [一般, 爆擊]；一般的音高隨進度微升 rise；爆擊再疊原版爆擊命中聲 crit（R16；天翼怪在正式版也沒有自己的爆擊聲，同一支，R17）

// 砸字：六下都是同一顆鼓（R22；sfx/movie_audio7.py 參數「鼓」）：兩支疊在一起、只留低頻的悶響。low：低通幾 Hz；gain：第幾個字的音量倍率（「斷」「界」大聲一點）
export const DRUM = Object.freeze({ low: 1700, gain: Object.freeze([1, 1, 1, 1, 1.15, 1.3]), layers: Object.freeze([{ file: 'golem_attack2.wav', rate: 1.05, take: 0.33, decay: 4.5, gain: 0.40 }, { file: '_attack_mace.wav', rate: 1.2, take: 0.12, decay: 16, gain: 0.14 }]) });
// 中文總傷害（R30；ref/中文數字/snd.py）：每個字一聲輕短的同一顆鼓、音高一點點往上；最後的「萬」重鼓（和 total 阿修羅命中一起響）
export const DIGIT_DRUM = Object.freeze({ low: 1900, rise: 0.02, layers: Object.freeze([{ file: 'golem_attack2.wav', rate: 1.12, take: 0.16, decay: 9, gain: 0.52 }, { file: '_attack_mace.wav', rate: 1.25, take: 0.09, decay: 18, gain: 0.22 }]) }), BIG_DRUM = Object.freeze({ low: 1700, layers: Object.freeze([{ file: 'golem_attack2.wav', rate: 1, take: 0.36, decay: 4.5, gain: 0.55 }]) });
// 就緒時的呼吸（R33；ref/creepsnd.py）：每口氣湧到最裡面一下很低的悶鼓，一次比一次重；第 4、5 口像心跳，0.36 秒後多一下
export const BREATH_DRUM = Object.freeze({ low: 420, gain: Object.freeze([0.16, 0.24, 0.34, 0.44, 0.54]), layers: Object.freeze([{ file: 'golem_attack2.wav', rate: 0.80, take: 0.45, decay: 5, gain: 1 }]) }), HEART_DRUM = Object.freeze({ low: 360, wait: 0.36, gain: Object.freeze([0, 0, 0, 0.264, 0.324]), layers: Object.freeze([{ file: 'golem_attack2.wav', rate: 0.74, take: 0.40, decay: 6, gain: 1 }]) });

// 取一段、倒放、頭 5 ms 淡入、尾 34 ms 淡出、音量拉到同一個高度、衰減。samples：Float32Array（單聲道）；回傳新的一份
export function soundClip(samples, rate, { from, take, reverse, gain, decay = 0 }) {
  const a = Math.max(0, Math.floor(from * rate)), out = samples.slice(a, take ? a + Math.floor(take * rate) : undefined); if (reverse) out.reverse();
  let peak = 1e-6; for (const v of out) peak = Math.max(peak, Math.abs(v)); const k = 0.92 * gain / peak, head = Math.max(1, Math.floor(0.005 * rate)), tail = Math.max(1, Math.floor(0.034 * rate)), n = out.length;
  for (let i = 0; i < n; i++) out[i] *= k * Math.min(1, i / head, (n - 1 - i) / tail) * (decay ? Math.exp(-Math.max(i / rate - 0.07, 0) * decay) : 1); return out;
}
// 晚幾秒開始、從檔案第幾秒開始：倒放的那支要剛好在這一拍結束時停（比這一拍長＝掐頭，短＝晚點開始），其他一律馬上播。span：這一拍幾毫秒
export function soundCue(duration, { rate, reverse }, span) { const room = span / 1000; return reverse && span ? { wait: Math.max(0, room - duration / rate), skip: Math.max(0, duration - room * rate) } : { wait: 0, skip: 0 }; }
// 打擊聲最響的那一點（10 ms 平均能量）：從它前面一點點開始取，短短一聲才有力
export function loudest(samples, rate) { const w = Math.max(1, Math.floor(0.01 * rate)); let sum = 0, best = 0, at = 0; for (let i = 0; i < samples.length; i++) { sum += samples[i] ** 2 - (i >= w ? samples[i - w] ** 2 : 0); if (sum > best) { best = sum; at = i - w / 2; } } return Math.max(0, at) / rate; }

// 擊點：最響那一點往前找到聲音剛起來的地方（最多往前 50 ms）
export function onset(samples, rate) { const w = Math.max(1, Math.floor(0.01 * rate)), peak = Math.floor(loudest(samples, rate) * rate), e = i => { let s = 0; for (let k = Math.max(0, i - (w >> 1)); k < Math.min(samples.length, i + (w >> 1) + 1); k++) s += samples[k] ** 2; return s; }, floor = e(peak) * 0.02; let i = peak; while (i > 0 && peak - i < 0.05 * rate && e(i) > floor) i--; return i / rate; }

// 壓峰：好幾聲疊在一起時才收，0.6 以下完全不動（力道不變）、最高不超過 0.86（−1.3 dB）→ 不破音
export const LIMIT = Object.freeze({ threshold: -3, knee: 0, ratio: 20, attack: 0.002, release: 0.09 }), CEILING = 0.86, soften = x => { const a = Math.abs(x); return Math.sign(x) * (a <= 0.6 ? a : 0.6 + (CEILING - 0.6) * Math.tanh((a - 0.6) / (CEILING - 0.6))); };

// load(file) → Promise<音檔位址>（Legacy Client.loadFile）；context()：頁面已解鎖的 AudioContext；volume()：遊戲音效音量（關掉＝0）；hitFile()：角色目前武器的打擊聲檔名
export function strikeSound({ load, context, volume, hitFile, now = () => performance.now(), get = url => fetch(url).then(r => r.arrayBuffer()) }) {
  const clips = new Map(), voices = []; let made = null, live = null, out = null; const ctx = () => context?.() ?? (made ??= new (globalThis.AudioContext ?? globalThis.webkitAudioContext)());
  const atOnce = () => Promise.resolve(); let wait = atOnce; // wait：輪到了才做（備料時一格一件，preload(turn)）；平常馬上做
  const decode = file => load(file).then(get).then(b => ctx().decodeAudioData(b)).then(b => { const m = new Float32Array(b.length); for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) m[i] += d[i] / b.numberOfChannels; } return [m, b.sampleRate]; });
  const keep = (key, file, shape) => { if (!clips.has(key)) { const turn = wait; clips.set(key, turn().then(() => decode(file)).then(async ([m, sr]) => { await turn(); const s = shape(m, sr), out = ctx().createBuffer(1, Math.max(1, s.length), sr); out.copyToChannel(s, 0); return out; }).catch(error => { console.warn('[odin-strike] sound', file, error); return null; })); } return clips.get(key); };
  const beat = name => keep(name, STRIKE_SOUNDS[name].file, (m, sr) => soundClip(m, sr, STRIKE_SOUNDS[name]));
  const blow = (file, crit) => keep(`${file}|${crit}`, file, (m, sr) => soundClip(m, sr, { from: loudest(m, sr) - HIT.lead, take: HIT.take[crit], reverse: false, gain: HIT.gain[crit] }).map((v, i) => v * Math.exp(-i / sr * HIT.decay)));
  const bang = () => keep(HIT.crit, HIT.crit, (m, sr) => soundClip(m, sr, { from: 0, take: HIT.critTake, reverse: false, gain: HIT.critGain }).map((v, i) => v * Math.exp(-i / sr * HIT.decay)));
  const drums = (kind = DRUM) => kind.layers.map(l => keep(`drum|${l.file}|${l.take}|${l.gain}`, l.file, (m, sr) => soundClip(m, sr, { from: onset(m, sr), take: l.take, reverse: false, gain: l.gain }).map((v, i) => v * Math.exp(-i / sr * l.decay))));
  const bus = () => { // 所有聲音先匯在一起：原生壓縮器只管 −3 dB 以上（很快收、很快放），沒收住的尖峰由整形器保底。單獨一聲（鼓、撞擊）的力道不變
    const c = ctx(); if (out?.c === c) return out.input; const input = c.createDynamicsCompressor(), trim = c.createGain(), shaper = c.createWaveShaper(); for (const [k, v] of Object.entries(LIMIT)) input[k].value = v; trim.gain.value = 0.82 / 4; // 原生壓縮器會自動加約 1.7 dB，扣回來；再縮成四分之一給整形器（它只收 ±1）
    shaper.curve = Float32Array.from({ length: 4097 }, (_, i) => soften((i / 2048 - 1) * 4)); input.connect(trim).connect(shaper).connect(c.destination); out = { c, input }; return input;
  };
  function start(buffer, rate, wait, skip, k = 1, low = 0) { const c = ctx(), s = c.createBufferSource(), g = c.createGain(), v = { s, g }; s.buffer = buffer; s.playbackRate.value = rate; g.gain.value = Math.min(1, volume()) * k; let head = s; if (low) { head = c.createBiquadFilter(); head.type = 'lowpass'; head.frequency.value = low; s.connect(head); } head.connect(g).connect(bus()); s.start(c.currentTime + wait, skip); return v; }
  const fade = tau => { if (!live) return; const { s, g } = live, t = ctx().currentTime; live = null; g.gain.setTargetAtTime(0, t, tau); try { s.stop(t + tau * 6); } catch { /* 已經播完 */ } };
  return {
    preload(turn = wait) { wait = turn; for (const name of Object.keys(STRIKE_SOUNDS)) void beat(name); void drums(); void drums(DIGIT_DRUM); void drums(BIG_DRUM); void drums(BREATH_DRUM); void drums(HEART_DRUM); const f = hitFile(); if (f) for (const c of [0, 1]) void blow(f, c); void bang(); wait = atOnce; }, unload() { clips.clear(); },
    play(name, span = 0) { // 新的一拍一開始就把上一拍淡掉；沒有聲音的拍（靜、癒合）也一樣
      fade(name === 'still' ? 0.004 : name === 'heal' ? 0.2 : 0.03); // 總傷害的數字還在淡出：聲音跟著它收，不硬切
      const p = STRIKE_SOUNDS[name]; if (!p || !(volume() > 0)) return Promise.resolve(false); if (name === 'total') void this.drum(0, 'total'); const at = now();
      return beat(name).then(buffer => { const late = (now() - at) / 1000; if (!buffer || ctx().state !== 'running' || late > 0.12) return false; const { wait, skip } = soundCue(buffer.duration, p, span), v = live = start(buffer, p.rate, Math.max(0, wait - late), skip); v.s.onended = () => { v.g.disconnect(); if (live === v) live = null; }; return true; });
    },
    // 第 i 個字砸下：同一顆鼓，不打斷彼此。name：drum 招式名稱、digit 總傷害的數字、total「萬」、breath 就緒時的呼吸
    drum(i, name = 'drum') { const kind = name === 'digit' ? DIGIT_DRUM : name === 'breath' ? BREATH_DRUM : name === 'heart' ? HEART_DRUM : name === 'total' ? BIG_DRUM : DRUM; if (!(volume() > 0)) return Promise.resolve(false); if (name === 'breath' && HEART_DRUM.gain[i]) void this.drum(i, 'heart'); const at = now(); return Promise.all(drums(kind)).then(list => { if (ctx().state !== 'running' || now() - at > 120) return false; list.forEach((b, k) => { if (!b) return; const v = start(b, kind.layers[k].rate + (kind.rise ?? 0) * i, kind.wait ?? 0, 0, kind.gain?.[i] ?? 1, kind.low); v.s.onended = () => v.g.disconnect(); }); return true; }); },
    // 傷害數字跳一個響一下：同時最多 voices 聲，滿了就跳過一般的、爆擊照響（武器聲＋爆擊命中聲一起，算一聲）。progress 0～1（第幾個／總數）
    hit(crit = false, progress = 0) {
      if (!(volume() > 0) || (!crit && voices.length >= HIT.voices)) return Promise.resolve(false); const f = hitFile(); if (!f) return Promise.resolve(false); const c = crit ? 1 : 0, slot = {}; voices.push(slot); const done = () => { const i = voices.indexOf(slot); if (i >= 0) voices.splice(i, 1); }, at = now();
      return Promise.all([blow(f, c), crit ? bang() : null]).then(([buffer, extra]) => { if (!buffer || ctx().state !== 'running' || now() - at > 120) { done(); return false; } if (extra) { const e = start(extra, 1 + (Math.random() - 0.5) * 0.1, 0, 0); e.s.onended = () => e.g.disconnect(); } const v = start(buffer, HIT.rate[c] + (crit ? 0 : HIT.rise * progress) + (Math.random() - 0.5) * 0.08, 0, 0); v.s.onended = () => { v.g.disconnect(); done(); }; return true; });
    },
  };
}
