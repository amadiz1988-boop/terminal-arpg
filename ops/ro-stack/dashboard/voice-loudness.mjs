// G8L-291 每一句人聲都一樣大（使用者 2026-12-30：有些人大聲、有些人小聲，音量拉一半還是聽不到）。
// 播放前在手機上量這一句有多大、補到同一個大小；居民、劇情、主播、船員、現場產生的話都走這裡，不靠各自錄得多大。
// 量法：ITU-R BS.1770 的響度（400 毫秒一格、沒說話的格子不算），和「手機喇叭聽到的」（300 Hz 以下放不出來）各半——低沉的男聲只量全部會覺得一樣大、手機上卻小聲。
export const LOUD = Object.freeze({ target: -15, most: 18, ceiling: 0.89, cut: 300, gap: 1.5, low: 1.5, least: 0.25, step: 0.001, ahead: 5, release: 0.08 }); // 拉桿 100 時多大（LUFS）；最多補幾 dB（很輕的氣音不拉成雜訊）；峰值上限（-1 dB）；手機喇叭從幾 Hz 開始、一般人兩種量法差幾 dB、最多准差幾 dB、低頻最少留幾成；限幅：一格幾秒、往後看幾格、幾秒放回來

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
  const first = needed(loud);
  const size = Math.max(1, Math.round(rate * LOUD.step)), n = Math.ceil(x.length / size), peaks = new Float32Array(n), power = new Float32Array(n), hold = new Float32Array(n), back = 1 - Math.exp(-LOUD.step / LOUD.release); let all = 0, gain = first;
  for (let b = 0; b < n; b++) { let peak = 1e-9, sum = 0; for (let i = b * size, end = Math.min(x.length, i + size); i < end; i++) { peak = Math.max(peak, Math.abs(x[i])); sum += x[i] * x[i]; } peaks[b] = peak; all += power[b] = sum; }
  for (let round = 0; ; round++) {
    let was = 1, kept = 0; for (let b = 0; b < n; b++) { let peak = 0; for (let k = 0; k < LOUD.ahead && b + k < n; k++) peak = Math.max(peak, peaks[b + k]); was = hold[b] = Math.min(LOUD.ceiling / (peak * gain), was + (1 - was) * back); kept += power[b] * was * was; }
    const now = gain * Math.sqrt(kept / (all || 1)); if (round === 6 || now > first * 0.97 || gain > first * 1.6) break; gain *= Math.min(1.25, first / now); // 最多多補 4 dB：再多就會被壓扁
  }
  let was = hold[0]; for (let b = 0; b < n; b++) { const now = hold[b]; for (let i = b * size, k = 0; k < size && i < x.length; i++, k++) x[i] *= gain * (was + (now - was) * k / size); was = now; }
  return { gain, low };
}
