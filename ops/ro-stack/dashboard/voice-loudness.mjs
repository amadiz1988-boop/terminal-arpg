// G8L-291 每一句人聲都一樣大（使用者 2026-12-30：有些人大聲、有些人小聲，音量拉一半還是聽不到）。
// 播放前在手機上量這一句有多大、補到同一個大小；居民、劇情、主播、船員、現場產生的話都走這裡，不靠各自錄得多大。
// 量法：ITU-R BS.1770 的響度（400 毫秒一格、沒說話的格子不算），和「手機喇叭聽到的」（300 Hz 以下放不出來）各半——低沉的男聲只量全部會覺得一樣大、手機上卻小聲。
export const LOUD = Object.freeze({ target: -10.5, most: 22, over: 1.25, ceiling: 0.95, spin: 200, cut: 300, gap: 1.5, low: 1.5, least: 0.25, step: 0.001, ahead: 5, release: 0.08 }); // 拉桿 100 時多大（LUFS；使用者 12/30：調到最大還是很小聲，全部再大一倍）；最多補幾 dB（很輕的氣音不拉成雜訊）；限幅收掉的最多多補幾倍（再多只會更扁、不會更大聲）；峰值上限；攤勻波形的中心頻率；手機喇叭從幾 Hz 開始、一般人兩種量法差幾 dB、最多准差幾 dB、低頻最少留幾成；限幅：一格幾秒、往後看幾格、幾秒放回來

const pass = (x, [b0, b1, b2, a1, a2]) => { const y = new Float32Array(x.length); let p = 0, q = 0; for (let i = 0; i < x.length; i++) { const v = x[i], o = b0 * v + p; p = b1 * v - a1 * o + q; q = b2 * v - a2 * o; y[i] = o; } return y; };
const high = (f, Q, rate) => { const w = 2 * Math.PI * f / rate, c = Math.cos(w), a = Math.sin(w) / (2 * Q), n = 1 + a; return [(1 + c) / 2 / n, -(1 + c) / n, (1 + c) / 2 / n, -2 * c / n, (1 - a) / n]; };
const shelf = rate => { const K = Math.tan(Math.PI * 1681.974450955533 / rate), Q = 0.7071752369554196, V = 10 ** (3.999843853973347 / 20), W = V ** 0.4996667741545416, n = 1 + K / Q + K * K; return [(V + W * K / Q + K * K) / n, 2 * (K * K - V) / n, (V - W * K / Q + K * K) / n, 2 * (K * K - 1) / n, (1 - K / Q + K * K) / n]; };
function gated(x, rate) { // 一格 400 毫秒、每 100 毫秒一格；太短的整句算一格
  const hop = Math.round(rate / 10), sums = []; for (let i = 0; i + hop <= x.length; i += hop) { let s = 0; for (let k = i; k < i + hop; k++) s += x[k] * x[k]; sums.push(s / hop); }
  const blocks = []; for (let i = 0; i + 4 <= sums.length; i++) blocks.push((sums[i] + sums[i + 1] + sums[i + 2] + sums[i + 3]) / 4);
  if (!blocks.length) { let s = 0; for (const v of x) s += v * v; blocks.push(s / Math.max(1, x.length)); }
  const lufs = v => -0.691 + 10 * Math.log10(v + 1e-12), mean = list => list.reduce((a, b) => a + b, 0) / list.length, loud = blocks.filter(v => lufs(v) > -70); if (!loud.length) return -Infinity;
  const gate = lufs(mean(loud)) - 10; return lufs(mean(loud.filter(v => lufs(v) > gate)));
}
// → { all 整句的響度, phone 手機喇叭聽到的 }（LUFS；沒有聲音是 -Infinity）
export function loudness(x, rate) {
  const k = pass(x, shelf(rate)), all = gated(pass(k, high(38.13547087602444, 0.5003270373238773, rate)), rate);
  return { all, phone: gated(pass(k, high(LOUD.cut, 0.7071, rate)), rate) };
}
const db = v => 10 ** (v / 20);
// 要乘幾倍才一樣大：照手機聽到的補
export const needed = ({ phone }) => (Number.isFinite(phone) ? db(Math.min(LOUD.most, LOUD.target - LOUD.gap - phone)) : 1);
// 低沉的聲音：低頻佔掉大部分力氣、手機又放不出來。低頻留幾成，「整句」才只比「手機聽到的」大 LOUD.low 左右，手機和耳機聽起來都一樣大
export function bass({ all, phone }) { const ratio = 10 ** ((all - phone) / 10) - 1, want = 10 ** (LOUD.low / 10) - 1; return ratio > want ? Math.max(LOUD.least, Math.sqrt(want / ratio)) : 1; }
// 就地改：補到同一個大小；超過上限的地方提早 5 毫秒開始收、慢慢放回來，所以不會爆音。收掉的那一點先算進倍數裡（只看每毫秒的峰值和力氣，不重跑整句）
export function level(x, rate) {
  let loud = loudness(x, rate); const low = bass(loud); if (low < 1) { const top = pass(x, high(LOUD.cut, 0.7071, rate)); for (let i = 0; i < x.length; i++) x[i] = low * x[i] + (1 - low) * top[i]; loud = loudness(x, rate); }
  const w = 2 * Math.PI * LOUD.spin / rate, a = Math.sin(w) / Math.SQRT2, c = -2 * Math.cos(w) / (1 + a), k = (1 - a) / (1 + a); for (let i = 0; i < 4; i++) x.set(pass(x, [k, c, 1, c, k])); // 人聲的波形一邊高一邊低，攤勻（廣播電台的做法，聽不出來）：一樣大聲、尖峰低一點，限幅就收得少
  const first = needed(loud);
  const size = Math.max(1, Math.round(rate * LOUD.step)), n = Math.ceil(x.length / size), peaks = new Float32Array(n), power = new Float32Array(n), hold = new Float32Array(n), back = 1 - Math.exp(-LOUD.step / LOUD.release); let all = 0, gain = first;
  for (let b = 0; b < n; b++) { let peak = 1e-9, sum = 0; for (let i = b * size, end = Math.min(x.length, i + size); i < end; i++) { peak = Math.max(peak, Math.abs(x[i])); sum += x[i] * x[i]; } peaks[b] = peak; all += power[b] = sum; }
  for (let round = 0; ; round++) {
    let was = 1, kept = 0; for (let b = 0; b < n; b++) { let peak = 0; for (let k = 0; k < LOUD.ahead && b + k < n; k++) peak = Math.max(peak, peaks[b + k]); was = hold[b] = Math.min(LOUD.ceiling / (peak * gain), was + (1 - was) * back); kept += power[b] * was * was; }
    const now = gain * Math.sqrt(kept / (all || 1)); if (round === 6 || now > first * 0.97 || gain >= first * LOUD.over) break; gain = Math.min(first * LOUD.over, gain * Math.min(1.25, first / now));
  }
  let was = hold[0]; for (let b = 0; b < n; b++) { const now = hold[b]; for (let i = b * size, k = 0; k < size && i < x.length; i++, k++) x[i] *= gain * (was + (now - was) * k / size); was = now; }
  return { gain, low };
}
// 用元素播、不能先改檔案的人聲（海姆達爾影片、商人、玩家錄的語音訊息、解不開才退回元素的那幾句）：播的時候接一段放大和限幅。各要放大幾倍（12/30 量檔案，到同一個大小）
export const LIFT = Object.freeze({ film: 1.5, merchant: 1.5, message: 2.5, spare: 2.5 });
const EDGE = 0.85, PRESS = Object.freeze({ threshold: -3, knee: 0, ratio: 20, attack: 0.001, release: 0.08 }), MAKEUP = db(-PRESS.threshold * (1 - 1 / PRESS.ratio) * 0.6); // 瀏覽器的壓縮器會自己補這麼多（Web Audio 規格的 makeup gain），先扣掉
export function lifter(context, times) { // → { head 接進來, end 接出去 }：放大 → 壓縮 → 0.85 以上慢慢彎、不到 0.95
  const head = context.createGain(), press = context.createDynamicsCompressor(), end = context.createWaveShaper(); head.gain.value = times / MAKEUP; for (const [key, value] of Object.entries(PRESS)) press[key].value = value;
  end.curve = Float32Array.from({ length: 2049 }, (_, i) => { const v = i / 1024 - 1, m = Math.abs(v); return m <= EDGE ? v : Math.sign(v) * (EDGE + 0.1 * Math.tanh((m - EDGE) / 0.1)); });
  head.connect(press); press.connect(end); return { head, end };
}
const lifted = new WeakSet();
// 同一個元素叫幾次都只接一次。iPhone 的元素由 media-volume.js 接（音量也在那裡）；其他裝置在這裡接，元素自己的 volume 照樣有用
export function liftVoice(element, times, win = globalThis.window) {
  if (lifted.has(element) || !win?.pageAudioContext || !element.addEventListener) return; lifted.add(element);
  if (win.roMediaVolume) { win.roMediaVolume.lift?.(element, context => lifter(context, times)); return; }
  let context = null, chain = null;
  const on = () => { // 時鐘在走才接：接在停住的時鐘上會沒聲音，先照原樣響
    if (element.paused || !(context ??= win.pageAudioContext())) return;
    if (context.state !== 'running') { void context.resume().catch(() => {}); return; }
    try { if (!chain) { const source = context.createMediaElementSource(element); chain = lifter(context, times); source.connect(chain.head); } chain.end.connect(context.destination); } catch { /* 別處接過了：照原樣響 */ }
  }, off = () => chain?.end.disconnect();
  for (const type of ['play', 'playing', 'timeupdate']) element.addEventListener(type, on); // timeupdate：叫醒之後補接
  for (const type of ['pause', 'ended', 'emptied', 'error']) element.addEventListener(type, off);
  on();
}
