// G8L-211 奧丁之擊的傷害數字（使用者 12/22 R16、R17、R26）：畫面上每隻怪固定連跳 10 段、沿刀掃過去疊滿畫面，最後砸下總傷害。
// 素材與動作都是原版：RO 怪＝숫자.spr 數字＋爆擊黃字＋msg.spr #3 爆炸底＋EF_HIT 命中閃光（lens1／lens2，EffectTable.js:487）、總傷害＝阿修羅命中（EffectTable.js:5868，24 道 lens1）；
//   天翼怪＝天翼自己的數字、跳法與 CRITICAL 爆炸（素材框、每格大小、軌跡直接用 odin-tw-damage.mjs，不另寫一份）。同一刀混著打就兩種一起出現。
// 省：全部拼成一張 512×256 圖集、一次 instanced 繪製（原廠 Damage.js 每個數字建一張貼圖）。一般攻擊的數字完全不經過這裡：每包每隻 6 段、只有第一個爆擊有爆炸的上限（odin-tw-damage.mjs PER_PACKET）照舊。
// 傷害是伺服器算好、真的扣了血才送來的，這裡只播。資料形狀 { mobs: [{ id, hits: [{ dmg, crit, block? }], dead }], total }：dmg 0＝沒打中（block＝被擋下，天翼才有這張圖）；王怪免疫＝只有一段 dmg 0、dead false（R27）；各段相加＝那隻實際傷害、total＝全部相加；沒打到的怪不在裡面＝不演。
import { CRIT_MS, DIGIT_FRAMES, DIGIT_MS, DIGIT_SPACING, MISS_MS, MISS_RISE, TICK_MS, TW_DAMAGE_URL, TW_HEIGHT, TW_RECTS, criticalPose, rootPosition } from './odin-tw-damage.mjs';

export const NUM = Object.freeze({ hits: 10, lifeMs: 720, cap: 350, floats: 12, quads: 3600, sweep: 0.25, spread: 0.45, slam: 0.75, burstMs: 250, slamMs: 1150, over: 0.3, missMs: 800, crit: 25, plain: 19 }); // hits：每隻固定幾段；sweep／spread／slam：佔「合上」這一拍的比例（刀尾那隻晚多久開始、一隻的各段分散多久、總傷害何時砸下）；over：總傷害最多壓到癒合開頭多久（也是佔「合上」的比例，標準版 630 毫秒；照 v10；它在主角頭上方，盧恩在刀口上）；crit／plain 字高 css px
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), out2 = x => 1 - (1 - clamp(x)) ** 2;

const immune = m => m.hits.length === 1 && m.hits[0]?.dmg === 0 && !m.dead; // 王怪
// 資料對不對：形狀、段數、總和。對不上回字串（呼叫端記錄、不播），對了回 null
export function badDamage(d) {
  if (!d || !Array.isArray(d.mobs)) return '沒有 mobs'; let sum = 0; const seen = new Set();
  for (const m of d.mobs) { if (seen.has(m?.id)) return `怪 ${m?.id} 重複`; seen.add(m?.id); if (!Array.isArray(m?.hits) || (m.hits.length !== NUM.hits && !immune(m))) return `怪 ${m?.id} 段數不對`; for (const h of m.hits) { if (!Number.isInteger(h?.dmg) || h.dmg < 0) return `怪 ${m.id} 的傷害不是整數`; sum += h.dmg; } }
  return sum === d.total ? null : `總和 ${sum} 不等於 total ${d.total}`;
}
// 每段何時、在哪跳。targets：[{ id, x, y, u, tw }]（畫面 css px，u＝在刀上的位置，由起筆往收筆）；roll：這一拍幾毫秒；startMs：先僵直多久。回傳 { list 照時間排, slam: { at, ms, text, tw } | null }
export function planNumbers(data, targets, rnd, { roll, startMs = 100, S = 1 } = {}) {
  const at = new Map(targets.map(t => [t.id, t])), list = [], hit = data.mobs.filter(m => at.has(m.id));
  for (const m of hit) {
    const t = at.get(m.id), n = m.hits.length, t0 = startMs + roll * NUM.sweep * clamp(t.u);
    m.hits.forEach((h, i) => list.push({ id: m.id, at: Math.round(t0 + roll * NUM.spread * (i + rnd() * 0.7) / n), x: t.x + rnd.in(-54, 54) * S, y: t.y + rnd.in(-74, 22) * S, vx: rnd.in(-70, 70) * S, size: rnd.in(0.8, 1.25), dmg: h.dmg, text: String(h.dmg), miss: h.dmg ? null : h.block ? 'block' : 'miss', crit: Boolean(h.crit && h.dmg), tw: Boolean(t.tw), radius: 40 + Math.floor(rnd() * 41), lift: 80 + Math.floor(rnd() * 101), spin: rnd() * 6.283, last: i === n - 1, dead: Boolean(m.dead) }));
  }
  list.sort((a, b) => a.at - b.at); return { list, slam: data.total > 0 && list.length ? { at: Math.round(roll * NUM.slam), ms: Math.min(NUM.slamMs, Math.floor(roll * (1 - NUM.slam + NUM.over))), text: String(data.total), tw: hit.every(m => immune(m) || at.get(m.id).tw) } : null }; // 全是天翼怪＝總傷害也用天翼那套
}

// ---- 圖集 ----
export const ATLAS = Object.freeze({ w: 512, h: 256 });
const RO = '/ro/client/damage/';
// 一排排放進去；名稱 → 圖上的框。n0～n9 一般、c0～c9 爆擊黃字、boom 爆炸底、lens1／lens2、t0～t9、tcrit 天翼、dot 一個白點（壓暗畫面用）
export async function loadNumbers(image, makeCanvas) {
  const names = [...Array.from({ length: 10 }, (_, i) => [`n${i}`, `${RO}number-${i}.png`]), ...Array.from({ length: 10 }, (_, i) => [`c${i}`, `${RO}critical-number-${i}.png`]), ['boom', `${RO}critical-bg.png`], ['lens1', `${RO}lens1.png`], ['lens2', `${RO}lens2.png`], ['miss', `${RO}msg-0.png`]];
  const [tw, ...got] = await Promise.all([image(TW_DAMAGE_URL).catch(() => null), ...names.map(([, url]) => image(url))]), canvas = makeCanvas(ATLAS.w, ATLAS.h), g = canvas.getContext('2d'), rects = {}; let x = 1, y = 1, row = 0;
  const put = (name, img, sx, sy, w, h) => { if (x + w + 2 > ATLAS.w) { x = 1; y += row + 2; row = 0; } g.drawImage(img, sx, sy, w, h, x, y, w, h); rects[name] = [x, y, w, h]; x += w + 2; row = Math.max(row, h); };
  names.forEach(([name], i) => put(name, got[i], 0, 0, got[i].width, got[i].height)); if (tw) { for (let d = 0; d < 10; d++) put(`t${d}`, tw, ...TW_RECTS[`d${d}`]); for (const k of ['miss', 'block']) put(`t${k}`, tw, ...TW_RECTS[k]); put('tcrit', tw, ...TW_RECTS.critical); }
  if (x + 6 > ATLAS.w) { x = 1; y += row + 2; row = 0; } g.fillStyle = '#fff'; g.fillRect(x, y, 4, 4); rects.dot = [x + 1, y + 1, 2, 2]; for (const i of [tw, ...got]) i?.close?.(); if (y + Math.max(row, 4) > ATLAS.h) throw new Error('數字圖集放不下'); return { canvas, rects };
}

// ---- 每一刻的四邊形 ----
// calm：減少動態（沒有放射閃光、不壓暗、總傷害不放大砸下）。一個 12 個浮點：中心 x y、寬高、轉角、圖集框 u v w h（像素）、不透明度、疊加（1＝加亮）、明度。照畫的順序寫進 out，回傳幾個
export function numberQuads(plan, ms, rects, { W, H, S = 1, calm = false }, out) {
  const F = NUM.floats, max = Math.floor(out.length / F); let n = 0;
  const quad = (name, cx, cy, w, h, rot, a, add = 0, light = 1) => { const r = rects[name]; if (!r || n >= max || a <= 0.004) return; out.set([cx, cy, w, h, rot, r[0], r[1], r[2], r[3], Math.min(1, a), add, light], n++ * F); };
  const word = (text, set, cx, cy, h, a) => { const k = h / 13; let w = 0; for (const c of text) w += (rects[set + c]?.[2] ?? 8) - 1; let x = cx - w * k / 2; for (const c of text) { const r = rects[set + c]; if (!r) continue; quad(set + c, x + r[2] * k / 2, cy + (13 - r[3]) * k / 2, r[2] * k, r[3] * k, 0, a); x += (r[2] - 1) * k; } };
  const rays = (cx, cy, count, p, R, spin, one) => { const e = out2(p); for (let i = 0; i < count; i++) { const ang = spin + 6.2832 * (i + 0.35 * Math.sin(i * 7.3)) / count, len = R * (0.5 + 0.12 * Math.sin(i * 3.1 + 1)) * (0.25 + 0.75 * e), wide = R * 0.17 * (1 - 0.85 * e), far = R * 0.34 * e + len / 2; quad(one || i % 2 === 0 ? 'lens1' : 'lens2', cx + Math.sin(ang) * far, cy - Math.cos(ang) * far, wide, len, ang, (1 - p) ** 0.7, 1); } };
  const slam = plan.slam, sv = slam ? (ms - slam.at) / 1000 : -1, fade = sv > 0 ? 1 - 0.8 * clamp(sv / 0.25) : 1; let live = 0;
  const now = plan.list.filter(q => { const v = ms - q.at; return v >= 0 && v < (q.miss ? (q.tw ? MISS_MS : NUM.missMs) : q.tw ? DIGIT_MS : NUM.lifeMs); }), skip = now.length - NUM.cap; let cut = 0; // 太多：先不畫最舊的一般數字
  for (const crit of [false, true]) for (const q of now) { // 爆擊疊在一般的上面
    if (q.crit !== crit) continue; if (!crit && cut < skip) { cut++; continue; } live++; const t = ms - q.at, v = t / 1000;
    if (q.miss) { const n = q.tw ? `t${q.miss}` : 'miss', r = rects[n], k = (q.tw ? 1.3 : 1.1) * S, p = t / (q.tw ? MISS_MS : NUM.missMs); if (r) quad(n, q.x, q.y - 20 * S - v * MISS_RISE * S, r[2] * k, r[3] * k, 0, fade * (1 - p)); } // 沒打中：往上飄、淡掉
    else if (q.tw) { // 天翼：從腳下起跳往旁邊落（原軌跡），每格一種大小
      const k = 0.8 * S, [rx, ry] = rootPosition(t, TW_HEIGHT, q.radius, q.lift), step = Math.min(Math.floor(t / TICK_MS), 10), a = fade * (1 - clamp((t - DIGIT_MS + 120) / 120)); if (q.crit && t < CRIT_MS && rects.tcrit) { const [sx, sy, ca] = criticalPose(v), r = rects.tcrit; quad('tcrit', q.x, q.y - 26 * S, r[2] * sx * S, r[3] * sy * S, 0, ca * fade); }
      for (let d = 0; d < q.text.length; d++) { const c = q.text.charCodeAt(d) - 48, [x, y, w, h] = DIGIT_FRAMES[c][step]; quad(`t${c}`, q.x + (rx + d * DIGIT_SPACING + x + w / 2) * k, q.y + (50 + ry + y + h / 2) * k, w * k, h * k, 0, a); }
    } else { // RO：一出來最大，彈起再落下、越來越小
      const z = (q.crit ? NUM.crit : NUM.plain) * S * q.size * (1 + 1.1 * Math.exp(-v * 16)) * (1 - 0.45 * v / 0.72), a = fade * (1 - clamp((v - 0.5) / 0.22)), cx = q.x + q.vx * v, cy = q.y - (198 * v - 275 * v * v) * S; if (q.crit) { quad('boom', cx, cy, 70 * z / 13 * 0.74, 60 * z / 13 * 0.74, 0, a); } word(q.text, q.crit ? 'c' : 'n', cx, cy, z, a); if (q.crit && !calm && t < NUM.burstMs) rays(q.x, q.y, 8, t / NUM.burstMs, 58 * S, q.spin, false);
    }
  }
  if (sv > 0 && sv < slam.ms / 1000) { // 總傷害：原版數字與爆炸底放到最大砸下來（在主角頭上方，不蓋住人），背後是阿修羅命中的 24 道閃光
    const q = calm ? 1 : 1 + 2.4 * Math.exp(-sv * 20), a = clamp(sv / 0.05) * (1 - clamp((sv * 1000 / slam.ms - 0.76) / 0.24)), cx = W / 2, cy = H * 0.32 - 10 * S * out2(sv / 0.9); if (!calm) quad('dot', W / 2, H / 2, W * 1.1, H * 1.1, 0, 0.34 * a, 0, 0); if (!calm && sv < 0.55) rays(cx, cy, 24, sv / 0.55, 259 * S, 0.1, true);
    if (slam.tw && rects.tcrit) { const r = rects.tcrit, k = (2.6 + 0.9 * (q - 1)) * S; quad('tcrit', cx, cy, r[2] * k, r[3] * k, 0, a); const h = 58 * S * q, w = h * 0.76; [...slam.text].forEach((c, i) => quad(`t${c}`, cx + (i - (slam.text.length - 1) / 2) * w, cy, w, h, 0, a)); } else { const k = 0.7 + 0.3 * q; quad('boom', cx, cy, 276 * k * S, 221 * k * S, 0, a); word(slam.text, 'c', cx, cy + 2 * S, Math.min(58 * S, 0.86 * W / Math.max(1, slam.text.length) * 1.55) * q, a); }
  }
  return { n, live };
}
