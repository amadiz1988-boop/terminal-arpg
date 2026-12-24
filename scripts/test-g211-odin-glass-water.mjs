// G8L-211 真實水珠玻璃（R7，2026-12-23 使用者「真實水珠玻璃要提前」）：玻璃上的水怎麼動（odin-glass-water.mjs，純算式）。
// 規則（一句話）：雨滴打上來黏住，碰到就併（體積相加），大到掛不住才往下滑、吃掉路上的、身後留乾淨的路和一串小的；雨停就停在原地，轉晴才一顆顆乾掉。
// 期望值出處：R7 規格（「會往下滑併大」）、中控 12/22 樣片 glass.html（使用者核准）、使用者 12/09「雨停後玻璃保持濕，轉晴才開始乾」；
// 「下多久都不會凍住」是 12/23 自己量到的真問題：顆數滿了之後雨滴全部停住，整片變成一張不動的圖。
// 每條規則下面都有變異，各自要讓某一條變紅。
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const FILE = join(import.meta.dirname, '../ops/ro-stack/dashboard/odin-glass-water.mjs'), SOURCE = readFileSync(FILE, 'utf8');
const TALL = [0.461, 1], WIDE = [1, 0.463]; // 手機直式、橫式（長邊＝1）
const run = (w, sec, size, o) => { for (let i = 0; i < sec * 60; i++) w.step(1 / 60, size, o); };
const volume = L => L.reduce((s, d) => s + d.r ** 3, 0);

// first：有一條紅就停（變異只要知道抓不抓得到）
export function checks(mod, first = false) { const bad = []; try { walk(mod, (c, m) => { if (!c) { bad.push(m); if (first) throw bad; } }); } catch (e) { if (e !== bad) throw e; } return bad; }
function walk({ createWater, WATER, fromMiddle }, ok) {
  // 迎面風（使用者 12/24「中間乾淨，雨水往四周跑」）：中間空的、四周照樣有水而且在動、總量少一半以上；中間那一顆被往外吹；從上面流下來的往旁邊繞；剛擦乾淨的地方不落雨
  for (const size of [TALL, WIDE]) { const w = createWater(), at = d => fromMiddle(d.x / size[0], d.y / size[1]); w.fill(0.5, size, 6, 1); const start = w.list().filter(d => at(d) < 0.5).length; let mid = 0, edge = 0, most = 0, slid = 0;
    for (let k = 0; k < 40; k++) { run(w, 1, size, { rain: 1.6, share: 0.5, wind: 1 }); const L = w.list(); mid += L.filter(d => at(d) < 0.5).length / 40; edge += L.filter(d => at(d) > 0.8).length / 40; most = Math.max(most, L.length); if (L.some(d => d.v > 0.02)) slid++; }
    ok(start <= 3 && mid < 3, `wind: the middle is not clean (${start} at the start, ${mid.toFixed(1)} on average)`); ok(edge > 50 && slid > 15, `wind: no rain around it (${edge.toFixed(0)} drops, moving ${slid} of 40 s)`); ok(most < WATER.cap * 0.45, `wind: not half the water (${most})`); }
  { const w = createWater(); w.step(0, TALL); w.add(0.25, 0.55, 0.004); run(w, 6, TALL, { wind: 1 }); const d = w.list()[0]; ok(d && fromMiddle(d.x / TALL[0], d.y) > 0.6, `wind: a drop in the middle stays there (${JSON.stringify(d)})`); }
  { const drift = wind => { const w = createWater(); w.step(0, TALL); w.add(0.29, 0.95, 0.0165); run(w, 1.5, TALL, { wind }); return w.list().sort((a, b) => b.r - a.r)[0]?.x ?? 1; }; ok(drift(1) > drift(0) + 0.08, `wind: a drop running down does not go around the middle (${drift(0)} ${drift(1)})`); }
  { const w = createWater(); w.step(0, TALL); run(w, 8, TALL, { rain: 1.6, dry: u => u > 0.5 }); const L = w.list(); ok(L.filter(d => d.x / TALL[0] > 0.6).length <= 3 && L.length > 40, `dry: rain falls where the finger has just wiped (${L.filter(d => d.x / TALL[0] > 0.6).length} of ${L.length})`); }
  // 併大：兩顆碰在一起變一顆，體積相加、位置在兩顆中間偏大的那顆；分開的不併
  { const w = createWater(); w.step(0, TALL); w.add(0.2, 0.5, 0.006); w.add(0.208, 0.5, 0.004); w.add(0.35, 0.5, 0.004); const v = volume(w.list()); w.step(1 / 60, TALL); const L = w.list().sort((a, b) => a.x - b.x);
    ok(L.length === 2, `merge: two touching drops did not become one (${L.length} left of 3)`); ok(Math.abs(volume(L) / v - 1) < 1e-4, `merge: the water is not kept (${(volume(L) / v).toFixed(3)})`); ok(L[0].x > 0.2 && L[0].x < 0.2045, `merge: the joined drop is not between them, nearer the big one (${L[0].x})`); }
  // 併大是動畫：畫出來的大小與位置不會一下子跳過去
  { const w = createWater(), D = new Float32Array(WATER.cap * 12); w.step(0, TALL); w.add(0.2, 0.5, 0.006, 1); w.add(0.2085, 0.5, 0.0055, 1); w.pack(D, WATER.cap); const start = D[2]; let dx = 0, dr = 0, bend = 0; for (let i = 0; i < 20; i++) { const was = [D[0], D[2]]; w.step(1 / 60, TALL); w.pack(D, WATER.cap); dx = Math.max(dx, Math.abs(D[0] - was[0])); dr = Math.max(dr, Math.abs(D[2] - was[1])); if (!i) bend = Math.hypot(D[WATER.cap * 8], D[WATER.cap * 8 + 1]); }
    ok(w.n === 1 && D[2] > start * 1.15 && dx < 0.0015 && dr < 0.0006, `merge: the picture jumps (one frame moves it ${dx.toFixed(4)}, grows it ${dr.toFixed(4)})`); ok(bend > 0.1, 'merge: the joined drop is round at once (no stretch towards the one it ate)'); }
  // 小的掛得住、大的往下滑
  { const w = createWater(); w.step(0, TALL); w.add(0.1, 0.8, 0.006); w.add(0.3, 0.8, 0.0165); run(w, 1.5, TALL, {}); const [a, b] = [w.list().find(d => d.x < 0.2), w.list().filter(d => d.x > 0.2).sort((p, q) => q.r - p.r)[0]];
    ok(Math.abs(a?.y - 0.8) < 1e-6, `a small drop slid (${a?.y})`); ok(!b || b.y < 0.75, `a big drop did not slide (${b?.y})`);
    ok(w.list().length > 2, 'the sliding drop left no small ones behind'); ok(w.trail.at.some(v => v > 200), 'the sliding drop left no clean path'); }
  // 斜流：風往畫面右吹＝滑到右邊
  { const at = slant => { const w = createWater(); w.step(0, TALL); w.add(0.2, 0.9, 0.0165); run(w, 1, TALL, { slant }); return Math.max(...w.list().map(d => (d.y < 0.88 ? d.x : 0))); }; ok(at(0.4) > at(0) + 0.02, `slant: the drops do not lean with the wind (${at(0)} ${at(0.4)})`); }
  // 水滴彼此不重疊（併過了）：靜止的任兩顆中心距離不小於半徑和的 0.86
  { const w = createWater(); w.fill(1, TALL); run(w, 20, TALL, { rain: 1 }); const L = w.list().filter(d => d.r > 0.001); let n = 0; for (let i = 0; i < L.length; i++) for (let j = 0; j < i; j++) if (Math.hypot(L[i].x - L[j].x, L[i].y - L[j].y) < (L[i].r + L[j].r) * 0.8) n++; ok(n <= 2, `${n} pairs of drops lie on top of each other`); }
  // 雨停：掛著的不再動、不再多，十分鐘後同一張（使用者 12/09：保持濕）
  { const w = createWater(); w.fill(1, TALL); run(w, 10, TALL, { rain: 1 }); run(w, 12, TALL, {}); const was = JSON.stringify(w.list()); run(w, 600, TALL, {}); ok(JSON.stringify(w.list()) === was && w.n > 150, `after the rain the drops still change (${w.n})`); }
  // 乾：left 1→0，一顆顆錯開縮小、最後都沒有；沒乾之前大小照原樣
  { const w = createWater(), D = new Float32Array(WATER.cap * 12); w.fill(1, TALL); run(w, 3, TALL, {}); const at = left => { w.pack(D, WATER.cap, 0, left); return Array.from({ length: w.n }, (_, i) => D[i * 4 + 2]); }, full = at(1), half = at(0.5), none = at(0);
    ok(none.every(r => r === 0), 'dried out: drops are still there'); const gone = half.filter(r => r === 0).length / half.length, whole = half.filter((r, i) => r === full[i]).length / half.length; ok(gone > 0.2 && whole > 0.2, `half dry: they do not dry one by one (${gone.toFixed(2)} gone, ${whole.toFixed(2)} whole)`); }
  // 滑過的路徑會長回來：雨中比較快；一次減四格的寫法和一格一格減相同
  { const back = rain => { const w = createWater(); w.step(0, TALL); w.add(0.23, 0.9, 0.0165); for (let i = 0; i < 3600; i++) { w.step(1 / 60, TALL, { rain: 0 }); if (w.n && !w.list().some(d => d.v > 0.02) && i > 60) break; } w.clear(); return w; }; const w = back(0); ok(w.trail.at.every(v => v === 0), 'clear: the path is still there');
    const t = createWater(); t.step(0, TALL); t.trail.at.set(Uint8Array.from({ length: 256 }, (_, i) => i)); t.add(0.23, 0.6, 0.0165); t.step(1 / 60, TALL); const a = Array.from(t.trail.at.subarray(0, 256)); t.step(0.5, TALL); const by = a[255] - t.trail.at[255]; ok(by > 5 && a.every((v, i) => t.trail.at[i] === Math.max(0, v - by)), `the path fades wrong (by ${by})`);
    const life = rain => { const p = createWater(); p.step(0, TALL); p.add(0.23, 0.6, 0.0165); p.step(1 / 60, TALL); p.trail.at.fill(255); for (let i = 0; i < 60; i++) p.step(1 / 60, TALL, { rain }); return 255 / (255 - Math.min(...p.trail.at.subarray(0, 4000))); }, dry = life(0), wet = life(1); ok(Math.abs(dry - WATER.trailS[0]) < 1 && Math.abs(wet - WATER.trailS[1]) < 0.6, `the path comes back in ${dry.toFixed(1)} s dry, ${wet.toFixed(1)} s in the rain (want ${WATER.trailS})`); }
  // 手指擦過：只拿掉蓋到的
  { const w = createWater(); w.step(0, TALL); w.add(0.1, 0.5, 0.005); w.add(0.23, 0.52, 0.005); w.add(0.23, 0.7, 0.005); w.wipe(0, 0.5, 1, 0.5, 0.02, TALL); const L = w.list(); ok(L.length === 1 && Math.abs(L[0].y - 0.7) < 1e-6, `wipe: wrong drops left (${JSON.stringify(L)})`); }
  // 雨天擦過：水推到兩側聚成水滴，下緣多又大、上緣少又小；乾玻璃沒有水可推
  { const side = soak => { const w = createWater(); w.step(0, TALL); for (let k = 0; k < 40; k++) w.wipe(0.05 + k * 0.022, 0.5, 0.072 + k * 0.022, 0.5, 0.018, TALL, soak); const L = w.list(); const at = [L.filter(d => d.y < 0.5), L.filter(d => d.y > 0.5)]; return [...at.map(a => a.reduce((s, d) => s + d.r * d.r, 0) * 1e6), ...at.map(a => a.length)]; }, [low, high, lows, highs] = side(1), dry = side(0);
    ok(low > 200 && low > high * 2.5, `wipe: the pushed water does not gather below the stroke (below ${low.toFixed(0)}, above ${high.toFixed(0)})`); ok(high > 0, 'wipe: nothing at all above the stroke'); ok(lows > highs * 1.6, `wipe: not more drops below the stroke (${lows}, ${highs})`); ok(dry[0] + dry[1] === 0, 'wipe: water came out of a dry glass');
    const key = d => `${d.x.toFixed(4)},${d.y.toFixed(4)}`, rain = touch => { const w = createWater(); w.step(0, TALL); if (touch) w.wipe(0.1, 0.02, 0.9, 0.02, 0.01, TALL, 1); for (let i = 0; i < 40; i++) w.step(1 / 60, TALL, { rain: 1 }); return w.list().map(key); }, a = rain(false), b = rain(true), same = a.filter(k => b.includes(k)).length;
    ok(a.length > 10 && b.length > a.length && same > a.length * 0.85, `wipe: where the rain falls changes when the finger wipes (${same} of ${a.length} drops the same)`); }
  // 一開始就濕：直接擺好一片，有幾道剛滑過的路
  { const w = createWater(); w.fill(1, TALL); ok(w.n > 150 && w.trail.at.some(v => v === 255), `fill: ${w.n} drops, ${w.trail.at.filter(v => v === 255).length} clean cells`); const h = createWater(); h.fill(0.3, TALL); ok(h.n < w.n * 0.5 && h.n > 10, `fill 0.3: ${h.n} of ${w.n}`); }
  // 玻璃調淡＝少一點水：慢慢降到那個成數（一顆顆乾掉，不是整片不見），照樣有新的、有在滑的
  { const w = createWater(); w.fill(1, TALL); run(w, 20, TALL, { rain: 1 }); const full = w.n; let jump = 0, slid = 0; for (let i = 0; i < 1800; i++) { const was = w.n; w.step(1 / 60, TALL, { rain: 1, share: 0.5 }); jump = Math.max(jump, was - w.n); if (w.list().some(d => d.v > 0.05)) slid++; } ok(full > WATER.cap * 0.9 && w.n < WATER.cap * 0.55 && w.n > WATER.cap * 0.35, `lighter: ${full} → ${w.n} drops of ${WATER.cap} (want about half)`); ok(jump <= 8, `lighter: ${jump} drops gone at once`); ok(slid > 300, `lighter: nothing slides any more (${slid} of 1800 frames)`); }
  // 停很久（讓開、切走分頁）再回來：不會一次補算到卡住
  { const w = createWater(); w.fill(1, TALL); w.step(3600, TALL, { rain: 1 }); ok(w.clock <= 2.05 && w.list().every(d => Number.isFinite(d.y)), `an hour away is simulated step by step (${w.clock} s)`); }
  // 停好的水滴又被打到：畫面上要跟著變大、滑下去（12/23 自己重讀抓到：資料沒重寫，畫面上的水滴留在原地）
  { const w = createWater(), D = new Float32Array(WATER.cap * 12); w.step(0, TALL); w.add(0.23, 0.8, 0.0105, 1, 1); run(w, 10, TALL, {}); w.pack(D, WATER.cap); const was = [D[1], D[2]]; w.add(0.23, 0.812, 0.0125, 1, 1); run(w, 0.4, TALL, {}); w.pack(D, WATER.cap); const grown = D[2]; run(w, 1.2, TALL, {}); w.pack(D, WATER.cap); const L = w.list(), big = L.findIndex(d => d.r === Math.max(...L.map(e => e.r)));
    ok(grown > was[1] * 1.2, `a still drop hit by another does not grow on the picture (${was[1]} → ${grown})`); ok(big < 0 || Math.abs(D[big * 4 + 1] - L[big].y) < 0.004, `the drop slid to ${L[big]?.y}, the picture still has it at ${D[big * 4 + 1]}`);
    const c = createWater(), E = new Float32Array(WATER.cap * 12); c.fill(1, TALL); let off = 0; for (let k = 0; k < 40; k++) { run(c, 1, TALL, { rain: 1 }); c.pack(E, WATER.cap); c.list().forEach((d, i) => { if (Math.abs(E[i * 4] - d.x) > 0.012 || Math.abs(E[i * 4 + 1] - d.y) > 0.012) off++; }); } ok(off === 0, `in the rain ${off} drops are drawn where they are not`); }
  // 停好的水滴不再重寫資料，但換了位置（別顆被拿掉）要重寫
  { const w = createWater(), D = new Float32Array(WATER.cap * 12); w.step(0, TALL); for (let i = 0; i < 6; i++) w.add(0.05 + i * 0.06, 0.5, 0.005, 1); run(w, 8, TALL, {}); w.pack(D, WATER.cap); D[0] = 9; w.pack(D, WATER.cap); const kept = D[0] === 9; w.wipe(0, 0.5, 0.2, 0.5, 0.01, TALL); w.pack(D, WATER.cap); const L = w.list(); ok(kept && L.every((d, i) => Math.abs(D[i * 4] - d.x) < 1e-6), 'pack: a drop that took another one’s place is not written again'); }
  // （最貴的放最後）下多久都不會凍住：直式、橫式、毛毛雨、暴雨，各下 4 分鐘；最後一分鐘裡每 10 秒都有在滑的、都有新的，蓋住的面積穩定（不會長滿、不會空）
  for (const [name, size, rain] of [['直式中雨', TALL, 1], ['橫式中雨', WIDE, 1], ['毛毛雨', TALL, 0.35], ['暴雨', TALL, 1.6]]) {
    const w = createWater(); w.fill(1, size); run(w, 180, size, { rain }); let still = 0; const cover = [];
    for (let k = 0; k < 6; k++) { const was = JSON.stringify(w.list().map(d => d.x)); let slid = 0; for (let i = 0; i < 600; i++) { w.step(1 / 60, size, { rain }); if (w.list().some(d => d.v > 0.05)) slid++; } if (!slid || JSON.stringify(w.list().map(d => d.x)) === was) still++; cover.push(w.list().reduce((s, d) => s + Math.PI * d.r * d.r, 0) / (size[0] * size[1])); }
    ok(still === 0, `${name}: the rain froze (${still} of 6 ten-second windows without a sliding or a new drop)`); ok(cover.every(c => c > 0.05 && c < 0.2), `${name}: the glass fills up or empties (${cover.map(c => (c * 100).toFixed(0)).join()}%)`);
    ok(w.n <= WATER.cap && w.list().every(d => Number.isFinite(d.x + d.y + d.r) && d.r <= WATER.max + 1e-6), `${name}: too many or broken drops (${w.n})`);
  }
}

void test('真實水珠（算式）：併大守恆、大的滑、路徑乾淨、下多久都不凍住、雨停不動、轉晴一顆顆乾、擦掉、不補算到卡住', { timeout: 120000 }, async () => {
  assert.deepEqual(checks(await import(pathToFileURL(FILE).href)), []);
});

const MUTANTS = {
  volumeLost: ['Math.min(WATER.max, Math.cbrt(B + M))', 'Math.min(WATER.max, Math.cbrt(B))'],
  shareIgnored: ['most = cap * share * (1 - 0.4 * wind) - 24;', 'most = cap - 24;'],
  thinsAtOnce: ['if (n > most + 24) spare();', 'while (n > most + 24) drop(n - 1);'],
  noMerge: ['if (dx * dx + dy * dy >= near * near) continue;', 'continue;'],
  mergeJumps: ['ox[big] -= mx; oy[big] -= my;', ''],
  sizeJumps: ['z[i] += (r[i] - z[i]) * chase;', 'z[i] = r[i];'],
  noStretch: ['const far = Math.hypot(dx, dy) || 1, amount = Math.min(0.5, 0.9 * r[small] / r[big]),', 'const far = 1, amount = 0,'],
  allSlide: ['r[i] > WATER.hang[0] + WATER.hang[1] * hold[i]', 'r[i] > 0.004'],
  noneSlide: ['if (!(r[i] > WATER.hang[0] + WATER.hang[1] * hold[i] || v[i] > 0.02))', 'if (true)'],
  noPath: ['if (v[i] > 0.004) wiped(', 'if (false) wiped('],
  pushChangesRain: ['sky = dice(seed + 77)', 'sky = rnd'],
  noBeads: ['if (run[i] > 0.012 + 0.02 * rnd() && r[i] > 0.006)', 'if (false)'],
  slantIgnored: [' + slant * dy; run[i] += dy;', '; run[i] += dy;'],
  freezesWhenFull: ['if (n > most) spare();', ''],
  driesTogether: ['clamp01((left * 1.2 - id[i] * 0.9) / 0.3)', 'left'],
  pathNeverBack: ['fade(new Uint32Array(trail.at.buffer), by);', ''],
  pathSameInRain: ['(WATER.trailS[0] + (WATER.trailS[1] - WATER.trailS[0]) * clamp01(rain))', 'WATER.trailS[0]'],
  fadeBorrows: ['& Math.imul((h | (t & H)) >>> 7, 255) & (0x7f7f7f7f | h)', ''],
  wipeAll: ['if (Math.hypot(px - t * dx, py - t * dy) < R * 1.05 + r[i] * 0.5) drop(i);', 'drop(i);'],
  wipeNone: ['if (Math.hypot(px - t * dx, py - t * dy) < R * 1.05 + r[i] * 0.5) drop(i);', ''],
  windOff: ['const blow = 1 - rim(x[i] / sx, y[i] / sy, wind),', 'const blow = 0,'], rainsInside: ['0.06 + 0.94 * rim(px / sx, py / sy, wind)', '1'], fillsInside: ['if (rnd() < rim(px / size[0], py / size[1], wind)) add(', 'add('], straightDown: ['wind * (0.3 + 1.5 * blow)', '0'], dryIgnored: ['dry?.(px / sx, py / sy) ||', ''],
  pushSame: ['(uy < -0.3 ? 0.95 : uy > 0.3 ? 0.3 : 0.6)', '0.6'],
  pushFromDry: ['if (!(soak > 0.2 && L > 0)) return;', 'if (!(L > 0)) return;'],
  noFirstPaths: ['for (let i = Math.round(paths * many); i > 0; i--)', 'for (let i = 0; i > 0; i--)'],
  simulatesTheHour: ['const all = Math.min(2, Math.max(0, dt));', 'const all = Math.max(0, dt);'],
  stillAfterHit: ['calm[big] = told[big] = 0;', 'calm[big] = 0;'],
  staleSlot: [' told[i] = 0; }', ' }'],
  neverCalm: ['told[i] = calm[i];', 'told[i] = 0;'],
  clearKeepsPath: ['trail?.at.fill(0); }', '}'],
};
void test('真實水珠（算式）：每個變異都讓某一條變紅', { timeout: 900000 }, async t => {
  const survived = [];
  for (const [name, [from, to]] of Object.entries(MUTANTS)) {
    if (process.env.GLASS_MUTANTS && !process.env.GLASS_MUTANTS.split(',').includes(name)) continue;
    assert.equal(SOURCE.split(from).length - 1, 1, `${name}: its text is in the file once`);
    const dir = mkdtempSync(join(tmpdir(), 'glass-water-'));
    try { const f = join(dir, 'odin-glass-water.mjs'); writeFileSync(f, SOURCE.replace(from, () => to)); const bad = checks(await import(pathToFileURL(f).href), true); if (bad.length) t.diagnostic(`${name}: red ${bad[0].slice(0, 120)}`); else survived.push(name); } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  assert.deepEqual(survived, [], 'survived');
});
