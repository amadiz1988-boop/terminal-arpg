// G8L-211 流星雨的一般流星：什麼時候、多大、第幾顆照事件編號與 phases 算（全服同一秒同一顆）；從哪裡劃到哪裡照每個玩家當下的畫面挑，出生後就固定，轉鏡頭不會跟著跑。
// 看得到天空＝畫在天上（房子、樹擋得住）；看不到天空（平常的俯視）＝在人和地面的上空斜斜劃過，地上有一抹光跟著走。一顆只屬於出生時的那一種，不會畫兩次。
// 火流星由 odin-meteor-touch.mjs 畫，位置也用這裡的 seat。沒有計時器、不請求。真實依據：英仙座流星雨都從同一個輻射點散開；顆數是使用者定的（12/30「大方一點給」），比真的多。
import { METEOR_MAX } from './odin-sky-wonders-glsl.mjs';
import { dot, mix, project, skyDir, smooth, unit, unitOf } from './odin-sky-touch.mjs';

const MIN = 60e3, RAD = Math.PI / 180, clamp01 = x => Math.min(1, Math.max(0, x)), cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const RADIANT = Object.freeze({ turn: 28, elev: 62 }), BEND = 0.12; // 輻射點：比觀賞方位偏右幾度、多高；每顆都是一條淺弧：從輻射點筆直出來，越走越往地面偏，走完偏掉長度的 12%（弧高＝長度的 3%，只彎一次）
export const SHOWER = Object.freeze({
  clearMs: MIN, stopMs: 20e3, backMs: 40e3, // 發布後多久雲讓開（流星一發布就開始，雲沒讓開前看不到或很淡）；解除前多久最後一顆；雲最後才回來
  forecast: 14, form: Object.freeze([14, 80]), peak: 150, fade: Object.freeze([80, 10]), jitter: 0.8, // 每分鐘幾顆；每顆在自己那一段裡晃多少：第一顆在 3.4 秒內，兩顆最多隔 1.8 段（預報 7.7 秒、高峰 0.7 秒）。高峰平常同時看得到 3～5 顆（12/30）
  burst: Object.freeze({ gap: Object.freeze([20e3, 30e3]), many: Object.freeze([5, 8]), ms: 2600 }), // 高峰的流星瀑：隔多久一陣、一陣幾顆、多久劃完
  life: Object.freeze([900, 800]), after: 650, // 亮多久（毫秒；基本、大的再多）、頭熄了以後線再淡多久
  low: Object.freeze([22, 9]), room: 0.45, // 天空裡從幾度高起算（避開樹和屋頂；露出的天空不夠高就降到第二個）；畫面上要有多高的天空（半個畫面＝1）才畫在天上
  over: Object.freeze({ long: 2.4, up: 0.62, view: Object.freeze([-0.35, 0.95]) }), // 俯視：長度是天上的幾倍、在鏡頭到主角之間的幾成、畫面上下範圍（-1 最下）
  lamp: Object.freeze({ up: 3, reach: 8, gain: 0.45, color: Object.freeze([0.72, 0.95, 1]) }), // 俯視時跟著走的那抹光：離地幾格、照幾格、多亮
});
// 這一場的每一顆在什麼時刻，照先後排好。一場約三千六百顆，只算一次
const cache = { key: null, list: null };
export function shower(event) {
  const { announce, warn, peak, fade, clear } = event.phases, key = `${event.id}|${announce}|${warn}|${peak}|${fade}|${clear}`; if (cache.key === key) return cache.list;
  const S = SHOWER, end = clear - S.stopMs, out = [], line = (t, a, b, [x, y]) => mix(x, y, clamp01((t - a) / (b - a)));
  const rate = t => (t < warn ? S.forecast : t < peak ? line(t, warn, peak, S.form) : t < fade ? S.peak : line(t, fade, end, S.fade));
  for (let t = announce, k = 0; t < end; k++) { const gap = MIN / rate(t); out.push({ id: `${event.id}m${k}`, at: t + S.jitter * gap * unit(event.id, k, 'm') }); t += gap; }
  for (let t = peak + 6e3, k = 0; t + S.burst.ms < fade; k++) { const n = Math.floor(mix(S.burst.many[0], S.burst.many[1] + 1, unit(event.id, k, 'many'))); for (let i = 0; i < n; i++) out.push({ id: `${event.id}b${k}-${i}`, at: t + S.burst.ms * (i + 0.8 * unit(event.id, k, i, 'b')) / n }); t += mix(...S.burst.gap, unit(event.id, k, 'gap')); }
  out.sort((a, b) => a.at - b.at); cache.key = key; cache.list = out; return out;
}

// ---- 在玩家的畫面裡挑位置 ----
const eyeOf = m => [0, 4, 8].map(i => -(m[i] * m[12] + m[i + 1] * m[13] + m[i + 2] * m[14]));
const rayAt = (m, p, x, y) => { const v = [(x + p[8]) / p[0], (y + p[9]) / p[5], -1]; return unitOf([0, 4, 8].map(i => m[i] * v[0] + m[i + 1] * v[1] + m[i + 2] * v[2])); };
// 畫面正中往上，仰角到 deg 的那一列；到頂都沒有＝2
function rowAt(m, p, deg) { const need = Math.sin(deg * RAD); for (let y = -0.9; y < 1; y += 0.05) if (-rayAt(m, p, 0, y)[1] >= need) return y; return 2; }
// 天空夠不夠畫：回傳天空那一塊最低的一列，不夠＝null
export function skyFrom(m, p) { for (const deg of SHOWER.low) { const y = rowAt(m, p, deg); if (0.85 - y >= SHOWER.room) return y; } return null; }
export const curve = (f, u) => { const t = f.arc * u, sag = BEND * t * u, w = Math.sin(sag), c = Math.cos(t) * Math.cos(sag), s = Math.sin(t) * Math.cos(sag); return [0, 1, 2].map(i => f.a[i] * c + f.b[i] * s + f.c[i] * w); }; // u：飛到哪裡 0～1；一條淺弧
// 一顆的位子：{ a 起點方向, b 往哪飛, c 往哪邊彎（朝地面）, arc 弧度, over, eye, far }。整條弧都在畫面裡。r(名字)：這一顆固定的亂數；arc：在天上該有多長；far：鏡頭離主角多遠
export function seat(m, p, { toward = 0, arc, r, far = 60, sky = true }) {
  const from = sky ? skyFrom(m, p) : null, over = from === null, O = SHOWER.over, [lo, hi] = over ? O.view : [from, 0.85], wide = 0.94, lens = 1 / p[5] / 0.9; // lens：鏡頭比抬頭看天的那支（直向半個畫面 tan 0.9）窄多少
  const R = over ? rayAt(m, p, 7 * p[0] / p[5], 6.5) : skyDir(RADIANT.elev, toward + RADIANT.turn); let best = null; // 俯視的輻射點在畫面右上外面：約 45 度斜斜往左下，不直直往下掉
  for (let n = 0; n < 24; n++) {
    const mid = rayAt(m, p, mix(-0.8, 0.8, r(`x${n}`)), mix(lo, hi, r(`y${n}`))), q = dot(mid, R), way = unitOf(mid.map((v, i) => v * q - R[i])); if (Math.abs(q) > 0.998 && !over) continue; // 離輻射點
    const long = (over ? arc * lens * O.long : arc * (0.45 + 0.55 * Math.sqrt(1 - q * q))) * 0.93 ** n, h = long / 2, a = unitOf(mid.map((v, i) => v * Math.cos(h) - way[i] * Math.sin(h))), b = way.map((v, i) => v * Math.cos(h) + mid[i] * Math.sin(h)), side = cross(a, b), left = side[1] >= 0;
    best = { a, b, c: left ? side : side.map(v => -v), left, arc: long, over, lens, eye: eyeOf(m), far: far * O.up }; if (!over && Math.acos(Math.min(1, Math.max(-1, dot(a, R)))) < 2 * RAD) continue; // 不從輻射點後面冒出來
    if ([0, 0.5, 1].every(u => { const s = project(m, p, curve(best, u)); return s && Math.abs(s[0]) < wide && s[1] > lo && s[1] < hi; })) break;
  }
  return best;
}
// 位子上的一個方向，從現在的鏡頭看過去是哪個方向：俯視的那種固定在場上，鏡頭跟著主角走也不會黏在畫面上
export const seen = (f, d, eye) => (f.over && eye ? unitOf(d.map((v, i) => v * f.far + f.eye[i] - eye[i])) : d);
export const eyeAt = eyeOf;

export function createShower() {
  let key = null, next = 0, last = 0, live = [], followed = null, spot = null, born = 0; const sky = { data: new Float32Array(METEOR_MAX * 12), n: 0 }, over = { data: new Float32Array(METEOR_MAX * 12), n: 0, over: true };
  const clear = () => { key = null; live = []; sky.n = over.n = 0; followed = spot = null; };
  function put(to, f, ms, eye, p) {
    if (to.n >= METEOR_MAX) return; const run = Math.min(1, (ms - f.at) / f.life), left = Math.max(0, (ms - f.at - f.life * 0.8) / (f.life * 0.2 + SHOWER.after)), j = to.n++ * 12, out = to.data, a = seen(f, f.a, eye), b = seen(f, curve(f, run), eye);
    f.shine = ms - f.at <= f.life ? f.light * smooth(0, 0.18, run) * smooth(1, 0.8, run) : 0; f.run = run;
    out.set(a, j); out[j + 3] = f.wide * Math.min(1, p[5] / p[0]) / p[5]; out.set(b, j + 4); out[j + 7] = f.shine; out[j + 8] = clamp01(1 - f.tail / Math.max(f.arc * run, 1e-6)); out[j + 9] = 0.55 * f.light * smooth(0.1, 0.6, run) * (1 - smooth(0, 1, left)); out[j + 10] = 0; out[j + 11] = (f.left ? 1 : -1) * BEND * run / 4;
  }
  return { sky, over, clear,
    // 每格一次。view／proj：這一格的鏡頭；far：鏡頭離主角多遠；open：這張圖有沒有天空；k：現在看得到幾成（夜、雲），0＝不收新的
    step(e, ms, view, proj, { toward = 0, far = 60, open = true, k = 1 } = {}) {
      sky.n = over.n = 0; if (!e || ms < e.phases.announce || ms >= e.phases.clear) { clear(); return; }
      const list = shower(e); if (key !== e.id || ms < last || ms - last > 5e3) { key = e.id; live = []; next = list.findIndex(f => f.at > ms - 300); if (next < 0) next = list.length; } last = ms;
      for (; next < list.length && list[next].at <= ms; next++) {
        const { id, at } = list[next], r = what => unit(id, what), size = r('size') ** 3, life = SHOWER.life[0] + SHOWER.life[1] * (0.45 * r('life') + 0.55 * size); if (!(k > 0.004) || ms - at > 300 || live.length >= METEOR_MAX) continue; // 大小、快慢、長短都不一樣：多半小，偶爾一顆粗的亮的長的
        const place = seat(view, proj, { toward, arc: (5 + 8 * r('long') + 9 * size) * RAD, r, far, sky: open }); if (!place) continue; born++;
        live.push({ ...place, id, at, life, light: 0.95 + 0.5 * size, wide: 0.040 + 0.010 * r('wide') + 0.034 * size, tail: 8 * RAD * (place.over ? SHOWER.over.long * place.lens : 1), shine: 0, run: 0 });
      }
      live = live.filter(f => ms - f.at < f.life + SHOWER.after); const eye = eyeOf(view); for (const f of live) put(f.over ? over : sky, f, ms, eye, proj);
    },
    // 俯視時地上那一抹光 [x, y, z, 照多遠, r, g, b]（格式同 odin-sky-events.mjs fireLamp）：跟著一顆走到它熄掉，才換下一顆剛出現的；沒有流星時亮度 0，燈的盞數才不會跳。tint：燈會再乘時段色，先除掉。抬頭看天＝null
    lamp(view, proj, ground, tint, k = 1, open = true) {
      if (!key || (open && skyFrom(view, proj) !== null)) { followed = spot = null; return null; }
      const L = SHOWER.lamp, eye = eyeOf(view); if (!live.includes(followed) || !(followed.shine > 0)) followed = live.filter(f => f.over && f.shine > 0 && f.run < 0.08).sort((a, b) => b.light - a.light)[0] ?? null;
      const d = followed && seen(followed, curve(followed, followed.run), eye), t = d && d[1] > 0.05 ? (-ground - eye[1]) / d[1] : 0; if (t > 0) spot = [eye[0] + d[0] * t, eye[2] + d[2] * t]; if (!spot) return null;
      const glow = t > 0 ? followed.shine * smooth(0.02, 0.35, followed.run) * k * L.gain : 0; return Object.assign([spot[0], -ground - L.up, spot[1], L.reach, ...L.color.map((c, i) => c * glow / Math.max(0.05, tint[i]))], { lead: 0 }); // lead 0：人影不跟著它轉
    },
    diagnostics: () => ({ born, live: live.length, sky: sky.n, over: over.n }) };
}
