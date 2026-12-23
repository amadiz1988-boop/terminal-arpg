// G8L-211 奧丁之擊的聲音：全部是 RO 客戶端原音效（使用者 12/22 從挑音頁選定；參數 g211-odin-strike sfx/movie_audio.py）。只有邏輯，Legacy 的東西由 odin-strike-stage.mjs 傳進來（node 可測）。
// 規則：聲音由畫面的那一刻觸發（R9）；每一拍的聲音在那一拍結束時收掉、不拖到下一拍（R13）；「靜」「停」「癒合」完全無聲（R8、R15、R21）；傷害數字跳一個響一下，用角色目前武器的打擊聲（R14、R15），爆擊再疊 RO 的爆擊命中聲，總傷害用阿修羅命中（R16）。
// 載入不看畫面的節拍（R43-A）：以前每一支都要「輪到這一格」才解碼、才放進來，手指一按下畫面就不再叫號，還沒好的整招都不會響。現在自己載、自己好；晚到的只要那一拍還沒過就補響（R42-3）。
// file：data/wav 底下；rate 播放速度；from 從第幾秒取；take 取幾秒（0＝到底）；reverse 倒放；gain 音量；decay 每秒衰減（撞擊那一下 0.07 秒後開始收，約 0.4 秒收乾淨）
export const STRIKE_SOUNDS = Object.freeze({
  draw: { file: 'attack_twohand_sword.wav', rate: 0.9, from: 0, take: 0, reverse: false, gain: 1, decay: 0 },
  cut: { file: 'attack_twohand_sword.wav', rate: 0.62, from: 0.08, take: 0, reverse: false, gain: 1, decay: 0 },
  shatter: { file: '_frozen_explosion.wav', rate: 0.7, from: 0, take: 0, reverse: false, gain: 1, decay: 0 },
  second: { file: '_frozen_explosion.wav', rate: 0.62, from: 0, take: 0, reverse: false, gain: 0.5, decay: 0 }, // 第二波大塊衝過鏡頭：同一支、低一點小一點
  join: { file: 'effect/wizard_icewall.wav', rate: 1.6, from: 0, take: 0.7, reverse: true, gain: 0.9, decay: 0 },
  seal: { file: 'ice_titan_die.wav', rate: 1, from: 0.88, take: 1.2, reverse: false, gain: 1, decay: 9.5 },
  total: { file: 'effect/mon_\xbe\xc6\xbc\xf6\xb6\xf3 \xc6\xd0\xc8\xb2\xb1\xc7.wav', rate: 1, from: 0, take: 1.3, reverse: false, gain: 0.9, decay: 0 }, // 總傷害砸下：阿修羅命中（EffectTable.js 266）；韓文檔名用原始位元組，同 Legacy
});
export const HIT = Object.freeze({ voices: 4, lead: 0.02, decay: 17, take: Object.freeze([0.15, 0.22]), gain: Object.freeze([0.42, 0.95]), rate: Object.freeze([1, 0.86]), rise: 0.12, crit: 'effect/ef_hit2.wav', critGain: 0.62, critTake: 0.32 }); // [一般, 爆擊]；一般的音高隨進度微升 rise；爆擊再疊原版爆擊命中聲 crit（R16；天翼怪在正式版也沒有自己的爆擊聲，同一支，R17）
// 晚到還補響：那一拍（還沒換下一拍）之外，鼓最多晚幾毫秒、數字的打擊聲最多晚幾毫秒；過了才不響
export const LATE = Object.freeze({ drum: 400, hit: 250 });

// 鼓（R22、R30、R33）：同一顆鼓 golem_attack2，手機喇叭放不出 300 Hz 以下（R42-2），所以疊一層夢魘的蹄聲（能量集中在 300～1000 Hz、只有 0.1 秒，像鼓皮被敲的那一下）、低通放寬、音量提高。
// 音量用 demo/loud.mjs 量過（手機頻段 300 Hz～4 kHz，和普攻打中一聲比）。low 低通幾 Hz；gain 第幾下的倍率；wait 晚幾秒響；rise 每一下音高升多少；layers 疊哪幾支
const drum = (rate, take, decay, gain) => Object.freeze({ file: 'golem_attack2.wav', rate, take, decay, gain }), snap = (rate, take, decay, gain) => Object.freeze({ file: '_attack_mace.wav', rate, take, decay, gain }), skin = (rate, take, decay, gain) => Object.freeze({ file: 'nightmare_step2.wav', rate, take, decay, gain });
const kit = (low, layers, extra) => Object.freeze({ low, layers: Object.freeze(layers), ...extra });
export const DRUM = kit(2600, [drum(1.05, 0.33, 4.5, 1.2), snap(1.2, 0.12, 16, 0.5), skin(0.8, 0.14, 6, 1.4)], { gain: Object.freeze([1, 1, 1, 1, 1.12, 1.25]) }); // 招式名稱：六下同一顆，「斷」「界」大聲一點
export const DIGIT_DRUM = kit(2800, [drum(1.12, 0.16, 9, 0.9), snap(1.25, 0.09, 18, 0.5), skin(0.92, 0.12, 8, 1.1)], { rise: 0.02 }), BIG_DRUM = kit(2400, [drum(1, 0.36, 4.5, 1.25), skin(0.72, 0.15, 6, 1.5)]); // 中文總傷害：每個字一聲輕短的、音高一點點往上；最後的「萬」重鼓（和 total 一起響）
// 累積的小跳（輕、一次比一次重；擴開一下、收回再輕輕一下）與可以斬了的心跳（第一下最低最重、第二下短一點高一點；剛可以斬的那一次再重一點）
export const STEP_DRUM = kit(1900, [drum(0.86, 0.33, 6, 1.1), skin(0.70, 0.15, 7, 1.5)], { gain: Object.freeze([0.22, 0.27, 0.33, 0.40]) }), STEP_BACK = kit(1700, [drum(0.98, 0.20, 10, 1.1), skin(0.80, 0.12, 9, 1.5)], { gain: Object.freeze([0.12, 0.15, 0.18, 0.22]) });
export const LUB_DRUM = kit(2200, [drum(0.84, 0.36, 4, 1.35), skin(0.66, 0.16, 5, 1.6)], { gain: Object.freeze([1.15, 1, 1, 1, 1, 1]) }), DUB_DRUM = kit(2400, [drum(1, 0.26, 7, 1.15), skin(0.80, 0.14, 7, 1.4)], { gain: Object.freeze([0.85, 0.8, 0.8, 0.8, 0.8, 0.8]) });
// 抓節奏（樣片）：三下預告輕、一下比一下高一點重一點，第四下是心跳第一下那顆重鼓（lub）。按中的那一聲：Perfect＝騎士「自動反擊」（knight_autocounter，RO 裡本來就是時機抓準的那一聲）＋一層護盾擋下的亮音；Great、Good 用同一支護盾音，越來越輕；MISS＝波利彈一下，輕而可愛
const tone = (file, rate, take, decay, gain) => Object.freeze({ file, rate, take, decay, gain });
export const COUNT_DRUM = kit(2300, [drum(0.94, 0.20, 9, 1.15), skin(0.80, 0.12, 9, 1.5)], { rise: 0.05, gain: Object.freeze([0.50, 0.60, 0.74]) });
export const RHYTHM_KITS = Object.freeze({ count: COUNT_DRUM, perfect: kit(11000, [tone('effect/knight_autocounter.wav', 1, 0.72, 2.4, 0.85), tone('effect/kyrie_guard.wav', 1.12, 0.6, 4, 0.5)]), great: kit(9000, [tone('effect/kyrie_guard.wav', 1, 0.5, 5, 0.62)]), good: kit(6000, [tone('effect/kyrie_guard.wav', 0.84, 0.4, 7, 0.42)]), miss: kit(7000, [tone('poring_damage.wav', 1.1, 0.3, 6, 0.36)]), token: kit(10000, [tone('effect/ef_coin2.wav', 1, 0.13, 6, 0.5)], { rise: 0.07 }) }); // token：代幣一枚枚落袋，越落越高
const KITS = Object.freeze({ drum: DRUM, digit: DIGIT_DRUM, total: BIG_DRUM, step: STEP_DRUM, step2: STEP_BACK, lub: LUB_DRUM, dub: DUB_DRUM });
// 斷界自己指名要的音檔（武器與職業的打擊聲另外由 Legacy 的表決定）：素材樹的產生器照這份收（scripts/generate-odin-rbl-assets.mjs），漏一支正式機就 404
export const STRIKE_FILES = Object.freeze([...new Set([...Object.values(STRIKE_SOUNDS).map(v => v.file), HIT.crit, ...Object.values(KITS).flatMap(kind => kind.layers.map(l => l.file))])]);

// 取一段、倒放、頭 5 ms 淡入、尾 34 ms 淡出、音量拉到同一個高度、衰減。samples：Float32Array（單聲道）；回傳新的一份
export function soundClip(samples, rate, { from, take, reverse, gain, decay = 0 }) {
  const a = Math.max(0, Math.floor(from * rate)), out = samples.slice(a, take ? a + Math.floor(take * rate) : undefined); if (reverse) out.reverse();
  let peak = 1e-6; for (const v of out) peak = Math.max(peak, Math.abs(v)); const k = 0.92 * gain / peak, head = Math.max(1, Math.floor(0.005 * rate)), tail = Math.max(1, Math.floor(0.034 * rate)), n = out.length;
  for (let i = 0; i < n; i++) out[i] *= k * Math.min(1, i / head, (n - 1 - i) / tail) * (decay ? Math.exp(-Math.max(i / rate - 0.07, 0) * decay) : 1); return out;
}
// 晚幾秒開始、從檔案第幾秒開始：倒放的那支要剛好在這一拍結束時停（比這一拍長＝掐頭，短＝晚點開始），其他一律馬上播。span：這一拍幾毫秒；late：已經晚了幾毫秒（晚到的倒放再掐頭，還是停在同一刻）
export function soundCue(duration, { rate, reverse }, span, late = 0) {
  if (!reverse || !span) return { wait: 0, skip: 0 };
  const room = (span - late) / 1000; return { wait: Math.max(0, room - duration / rate), skip: Math.max(0, duration - room * rate) };
}
// 打擊聲最響的那一點（10 ms 平均能量）：從它前面一點點開始取，短短一聲才有力
export function loudest(samples, rate) { const w = Math.max(1, Math.floor(0.01 * rate)); let sum = 0, best = 0, at = 0; for (let i = 0; i < samples.length; i++) { sum += samples[i] ** 2 - (i >= w ? samples[i - w] ** 2 : 0); if (sum > best) { best = sum; at = i - w / 2; } } return Math.max(0, at) / rate; }

// 擊點：最響那一點往前找到聲音剛起來的地方（最多往前 50 ms）
export function onset(samples, rate) { const w = Math.max(1, Math.floor(0.01 * rate)), peak = Math.floor(loudest(samples, rate) * rate), e = i => { let s = 0; for (let k = Math.max(0, i - (w >> 1)); k < Math.min(samples.length, i + (w >> 1) + 1); k++) s += samples[k] ** 2; return s; }, floor = e(peak) * 0.02; let i = peak; while (i > 0 && peak - i < 0.05 * rate && e(i) > floor) i--; return i / rate; }

// 壓峰：好幾聲疊在一起時才收，0.6 以下完全不動（力道不變）、最高不超過 0.86（−1.3 dB）→ 不破音
export const LIMIT = Object.freeze({ threshold: -3, knee: 0, ratio: 20, attack: 0.002, release: 0.09 }), CEILING = 0.86, soften = x => { const a = Math.abs(x); return Math.sign(x) * (a <= 0.6 ? a : 0.6 + (CEILING - 0.6) * Math.tanh((a - 0.6) / (CEILING - 0.6))); };

const timer = (fn, ms) => globalThis.setTimeout(() => { fn(); }, ms);
// load(file) → Promise<音檔位址>；context()：頁面已解鎖的 AudioContext；volume()：遊戲音效音量（關掉＝0）；hitFile()：角色目前武器的打擊聲檔名；later：計時器
// rhythm：抓節奏（樣片）開著才多備那幾聲
export function strikeSound({ load, context, volume, hitFile, rhythm = false, now = () => performance.now(), get = url => fetch(url).then(r => r.arrayBuffer()), later = timer }) {
  const kits = rhythm ? { ...KITS, ...RHYTHM_KITS } : KITS, clips = new Map(), raw = new Map(), voices = [], tally = new Map(); let made = null, live = null, out = null, current = '', deaf = false; // raw：載入中的原始檔（同一支只載一次，備完就放）；current：現在這一拍；deaf：量到匯流排沒有聲音出去
  const ctx = () => context?.() ?? (made ??= new (globalThis.AudioContext ?? globalThis.webkitAudioContext)());
  const again = (url, left = 2) => get(url).catch(async error => { // 最多再要兩次
    if (error?.name !== 'TypeError' || !left) throw error; await new Promise(ok => { later(ok, 500); }); return again(url, left - 1); }); // 網路斷一下（手機換基地台、剛從背景回來）＝TypeError：半秒後再要，最多兩次；404 不再要
  const decode = file => { if (!raw.has(file)) raw.set(file, load(file).then(url => again(url)).then(b => ctx().decodeAudioData(b)).then(b => { const m = new Float32Array(b.length); for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) m[i] += d[i] / b.numberOfChannels; } return [m, b.sampleRate]; })); return raw.get(file); };
  const keep = (key, file, shape) => { if (!clips.has(key)) clips.set(key, decode(file).then(([m, sr]) => { const s = shape(m, sr), buffer = ctx().createBuffer(1, Math.max(1, s.length), sr); buffer.copyToChannel(s, 0); return buffer; }).catch(error => { console.warn('[odin-strike] sound', file, error); return null; })); return clips.get(key); };
  const beat = name => keep(name, STRIKE_SOUNDS[name].file, (m, sr) => soundClip(m, sr, STRIKE_SOUNDS[name]));
  const blow = (file, crit) => keep(`${file}|${crit}`, file, (m, sr) => soundClip(m, sr, { from: loudest(m, sr) - HIT.lead, take: HIT.take[crit], reverse: false, gain: HIT.gain[crit] }).map((v, i) => v * Math.exp(-i / sr * HIT.decay)));
  const bang = () => keep(HIT.crit, HIT.crit, (m, sr) => soundClip(m, sr, { from: 0, take: HIT.critTake, reverse: false, gain: HIT.critGain }).map((v, i) => v * Math.exp(-i / sr * HIT.decay)));
  const drums = kind => kind.layers.map(l => keep(`drum|${l.file}|${l.take}|${l.gain}|${l.decay}`, l.file, (m, sr) => soundClip(m, sr, { from: onset(m, sr), take: l.take, reverse: false, gain: l.gain }).map((v, i) => v * Math.exp(-i / sr * l.decay))));
  const bus = () => { // 所有聲音先匯在一起：原生壓縮器只管 −3 dB 以上（很快收、很快放），沒收住的尖峰由整形器保底。單獨一聲（鼓、撞擊）的力道不變。tap：量真的有沒有聲音出去
    const c = ctx(); if (deaf) return c.destination; if (out?.c === c) return out.input; const input = c.createDynamicsCompressor(), trim = c.createGain(), shaper = c.createWaveShaper(), tap = c.createAnalyser(); for (const [k, v] of Object.entries(LIMIT)) input[k].value = v; trim.gain.value = 0.82 / 4; // 原生壓縮器會自動加約 1.7 dB，扣回來；再縮成四分之一給整形器（它只收 ±1）
    shaper.curve = Float32Array.from({ length: 4097 }, (_, i) => soften((i / 2048 - 1) * 4)); input.connect(trim).connect(shaper).connect(c.destination); shaper.connect(tap); out = { c, input, trim, shaper, tap }; return input;
  };
  function start(buffer, rate, wait, skip, k = 1, low = 0) { const c = ctx(), s = c.createBufferSource(), g = c.createGain(), v = { s, g }; s.buffer = buffer; s.playbackRate.value = rate; g.gain.value = Math.min(1, volume()) * k; let head = s; if (low) { head = c.createBiquadFilter(); head.type = 'lowpass'; head.frequency.value = low; s.connect(head); } head.connect(g).connect(bus()); s.start(c.currentTime + wait, skip); return v; }
  const fade = tau => { if (!live) return; const { s, g } = live, t = ctx().currentTime; live = null; g.gain.setTargetAtTime(0, t, tau); try { s.stop(t + tau * 6); } catch { /* 已經播完 */ } };

  // ---- 每一聲的紀錄（真機日記用，R42-3）：叫了幾次、響了幾次、最晚幾毫秒、沒響的原因、量到的輸出 ----
  const ask = name => { const t = tally.get(name) ?? { asked: 0, ok: 0, late: 0, why: {}, peak: null }; tally.set(name, t); t.asked++; return t; };
  const no = (t, why) => { t.why[why] = (t.why[why] ?? 0) + 1; return false; };
  const yes = (t, late, wait = 0) => { // 響了。每種聲音每一刀量一次輸出：起播 60 毫秒後匯流排一片死寂＝這台裝置的匯流排不通，之後直接接喇叭
    t.ok++; t.late = Math.max(t.late, Math.round(late)); if (t.peak !== null || !out || deaf) return true; const { tap, c } = out, from = c.currentTime + wait; t.peak = -1;
    later(() => { const past = c.currentTime - from; if (past < 0.03 || past > 0.12) { t.peak = null; return; } const wave = new Float32Array(tap.fftSize); tap.getFloatTimeDomainData(wave); let top = 0; for (const v of wave) top = Math.max(top, Math.abs(v)); t.peak = top; if (top === 0 && t !== tally.get('join')) deaf = true; }, wait * 1000 + 60); return true; // 倒放的那支開頭本來就幾乎沒聲音，不拿它判斷
  };
  // 載好了、輪到它了：還能不能響。limit：最多晚幾毫秒（拍子用 current 判斷，不看毫秒）
  const barred = (t, ready, late, limit) => (!ready ? no(t, 'miss') : ctx().state !== 'running' ? no(t, ctx().state) : late > limit ? no(t, 'gone') : null);

  return {
    preload(only) { if (only) return Promise.all(['step', 'step2'].flatMap(name => drums(kits[name]))); const f = hitFile(), all = [...Object.keys(STRIKE_SOUNDS).map(beat), ...Object.values(kits).flatMap(drums), ...(f ? [blow(f, 0), blow(f, 1)] : []), bang()]; return Promise.all(all).then(() => { raw.clear(); }); }, // 全部載好（載不到也算）才算數
    unload() { clips.clear(); raw.clear(); },
    play(name, span = 0, ahead = 0) { // 新的一拍一開始就把上一拍淡掉；沒有聲音的拍（靜、癒合）也一樣。鼓（KITS）不算一拍：span 是第幾下
      if (name !== 'total' && Object.hasOwn(kits, name)) return this.drum(span, name, ahead);
      fade(name === 'still' ? 0.004 : name === 'heal' ? 0.2 : 0.03); current = name; const p = STRIKE_SOUNDS[name]; if (!p) return Promise.resolve(false); // 總傷害的數字還在淡出：聲音跟著它收，不硬切
      const t = ask(name), at = now(); if (!(volume() > 0)) return Promise.resolve(no(t, 'mute')); if (name === 'total') void this.drum(0, 'total');
      return beat(name).then(buffer => {
        const late = now() - at, bar = barred(t, buffer, current === name ? 0 : Infinity, 0); if (bar !== null) return bar; // 晚到：這一拍還沒過就照樣響
        const { wait, skip } = soundCue(buffer.duration, p, span, late), v = live = start(buffer, p.rate, wait, skip); v.s.onended = () => { v.g.disconnect(); if (live === v) live = null; }; return yes(t, late, wait); });
    },
    // 第 i 個字砸下：同一顆鼓，不打斷彼此。name：drum 招式名稱、digit 總傷害的數字、total「萬」、step／step2 累積的小跳、lub／dub 心跳
    // ahead：還要等幾毫秒（抓節奏的鼓提早排）；扣掉喇叭自己的延遲，聽到的那一刻才在拍子上
    drum(i, name = 'drum', ahead = 0) {
      const kind = kits[name] ?? DRUM, t = ask(name === 'total' ? 'big' : name), at = now(); if (!(volume() > 0)) return Promise.resolve(no(t, 'mute'));
      return Promise.all(drums(kind)).then(list => {
        const late = now() - at, bar = barred(t, list.some(Boolean), late, LATE.drum), wait = (kind.wait ?? 0) + (ahead > 0 ? Math.max(0, (ahead - late) / 1000 - (ctx().outputLatency || ctx().baseLatency || 0)) : 0); if (bar !== null) return bar;
        list.forEach((b, k) => { if (!b) return; const v = start(b, kind.layers[k].rate + (kind.rise ?? 0) * i, wait, 0, kind.gain?.[i] ?? 1, kind.low); v.s.onended = () => v.g.disconnect(); }); return yes(t, late, wait); });
    },
    // 傷害數字跳一個響一下：同時最多 voices 聲，滿了就跳過一般的、爆擊照響（武器聲＋爆擊命中聲一起，算一聲）。progress 0～1（第幾個／總數）
    hit(crit = false, progress = 0) {
      const f = hitFile(), t = ask(crit ? 'crit' : 'hit'), c = crit ? 1 : 0, slot = {}, at = now(); if (!f || !(volume() > 0)) return Promise.resolve(no(t, f ? 'mute' : 'miss')); if (!crit && voices.length >= HIT.voices) return Promise.resolve(no(t, 'full'));
      voices.push(slot); const done = () => { const i = voices.indexOf(slot); if (i >= 0) voices.splice(i, 1); };
      return Promise.all([blow(f, c), crit ? bang() : null]).then(([buffer, extra]) => {
        const late = now() - at, bar = barred(t, buffer, late, LATE.hit); if (bar !== null) { done(); return bar; }
        if (extra) { const e = start(extra, 1 + (Math.random() - 0.5) * 0.1, 0, 0); e.s.onended = () => e.g.disconnect(); }
        const v = start(buffer, HIT.rate[c] + (crit ? 0 : HIT.rise * progress) + (Math.random() - 0.5) * 0.08, 0, 0); v.s.onended = () => { v.g.disconnect(); done(); }; return yes(t, late); });
    },
    // 這一刀收掉了：還沒到的不再補響；交出上一刀之後到這一刀的紀錄（含小跳 step、心跳 lub／dub；沒真的劈下去＝空字串），重新記。格式：名稱:響了/叫了@最晚毫秒~輸出峰值-沒響的原因x幾次
    end() {
      current = ''; const text = !tally.has('seal') && !tally.has('cut') ? '' : [...tally].map(([name, t]) => `${name}:${t.ok}/${t.asked}${t.late ? `@${t.late}` : ''}${t.peak >= 0 && t.peak !== null ? `~${t.peak.toFixed(2)}` : ''}${Object.entries(t.why).map(([k, n]) => `-${k}x${n}`).join('')}`).join(' ').slice(0, 400); tally.clear(); return text; // 400：日記那一欄的上限，超過整筆會被丟掉
    },
  };
}
