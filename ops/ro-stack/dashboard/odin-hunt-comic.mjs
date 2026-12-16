// G8L-211 狩獵沉浸正式版 第 2 包：漫畫分格（B-MODE-SPEC 第 11 條與「漫畫分鏡版型」；DESIGN-B §5.6 R3）。純邏輯，不碰 Legacy，node 可測。
// 版型＝資料：每格一個四邊形（畫面比例座標，0～1）＋一個角色（哪台機、拍誰）。頂點照搬試拍 g211-cinema-b-design/tools/shots-r3.mjs:48-163（16 張實拍的那份），
// 只是把主角格排到第 0 格；直 3b、橫 3b（主角格在中間，DESIGN-B §1.2 偏離總表「主角格固定位置」、沒有裁定）不收。
// 使用者 12/08 23:20：分格不准等大——每個版型主角格最大、第二大 ≤ 主角格 0.85 倍（§5.6.5 規則 1），由 odin-hunt-comic-rules 逐個驗。
// 原廠對照：roBrowserLegacy 只有一個 Camera、一張畫布（Renderer/Camera.js、MapRenderer.js:311-427），rAthena 沒有鏡頭；分格的畫法沿用第 1 包子畫面
// （odin-hunt-stage.mjs 同幀多跑一次 onRender），格形用 CSS clip-path（DESIGN-B §5.6.7），這裡只決定「哪幾格、什麼形狀、每格拍誰」。
const q = (x0, y0, x1, y1, x2, y2, x3, y3) => [[x0, y0], [x1, y1], [x2, y2], [x3, y3]];
const P = (role, poly, o = {}) => ({ role, poly, ...o });
// kind：a＝穩定（序列前半）、b＝不穩（擊殺前一拍；2 格例外：2b 眼是開場、2a 斬是高潮，§5.6.2 末段）。
export const LAYOUTS = Object.freeze({
  p2a: { n: 2, kind: 'b', land: false, panels: [P('twoLow', q(0, 0, 1, 0, 1, 0.66, 0, 0.5), { place: [0.5, 0.81] }), P('preyFace', q(0, 0.5, 1, 0.66, 1, 1, 0, 1), { span: 1.7, place: [0.5, 0.62] })] },
  p2b: { n: 2, kind: 'a', land: false, panels: [P('two', q(0, 0, 1, 0, 1, 0.78, 0, 0.74), { place: [0.5, 0.56] }), P('preyEyes', q(0, 0.74, 1, 0.78, 1, 1, 0, 1))] },
  p3a: { n: 3, kind: 'a', land: false, panels: [P('twoLow', q(0, 0, 1, 0, 1, 0.54, 0, 0.58), { place: [0.5, 0.86] }), P('nextBy', q(0, 0.58, 0.64, 0.5544, 0.56, 1, 0, 1)), P('pov', q(0.64, 0.5544, 1, 0.54, 1, 1, 0.56, 1))] },
  p4a: { n: 4, kind: 'a', land: false, panels: [P('twoLow', q(0, 0, 1, 0, 1, 0.5, 0, 0.52), { place: [0.5, 0.92] }), P('nextBy', q(0, 0.52, 0.46, 0.5108, 0.4, 1, 0, 1), { span: 4.4 }),
    P('by1', q(0.46, 0.5108, 0.75, 0.505, 0.68, 1, 0.4, 1), { span: 2.4, place: [0.5, 0.62] }), P('by2', q(0.75, 0.505, 1, 0.5, 1, 1, 0.68, 1), { span: 2.8, place: [0.5, 0.62] })] },
  p4b: { n: 4, kind: 'b', land: false, panels: [P('front', q(0, 0, 0.7, 0, 0.7, 0.66, 0, 0.72)), P('pov', q(0.7, 0, 1, 0, 1, 0.636, 0.7, 0.66), { span: 2.8 }),
    P('nextBy', q(0, 0.72, 0.62, 0.6669, 0.56, 1, 0, 1)), P('heroFeet', q(0.62, 0.6669, 1, 0.636, 1, 1, 0.56, 1), { spanW: 1.8 })] },
  p5a: { n: 5, kind: 'a', land: false, panels: [P('two', q(0, 0, 1, 0, 1, 0.46, 0, 0.46), { place: [0.5, 0.56] }), P('preyEyes', q(0, 0.46, 1, 0.46, 1, 0.57, 0, 0.6)), P('nextBy', q(0, 0.6, 0.6, 0.582, 0.6, 1, 0, 1)),
    P('by1', q(0.6, 0.582, 1, 0.57, 1, 0.8, 0.6, 0.78)), P('by2', q(0.6, 0.78, 1, 0.8, 1, 1, 0.6, 1))] },
  p5b: { n: 5, kind: 'b', land: false, panels: [P('twoLow', q(0, 0, 1, 0, 1, 0.42, 0, 0.56), { place: [0.5, 0.81] }), P('pov', q(0, 0.56, 0.3, 0.518, 0.16, 1, 0, 1), { span: 2.2 }),
    P('nextFace', q(0.3, 0.518, 0.54, 0.4844, 0.46, 1, 0.16, 1), { span: 3.2 }), P('by1', q(0.54, 0.4844, 0.78, 0.4508, 0.82, 1, 0.46, 1), { span: 3 }), P('by2', q(0.78, 0.4508, 1, 0.42, 1, 1, 0.82, 1), { span: 3.6 })] },
  l2a: { n: 2, kind: 'b', land: true, panels: [P('twoLow', q(0, 0, 0.7, 0, 0.6, 1, 0, 1), { spanW: 5.4, place: [0.6, 0.8] }), P('pov', q(0.7, 0, 1, 0, 1, 1, 0.6, 1), { span: 2.3 })] },
  l2b: { n: 2, kind: 'a', land: true, panels: [P('two', q(0, 0, 1, 0, 1, 0.76, 0, 0.68), { spanW: 7, place: [0.5, 0.68] }), P('preyEyes', q(0, 0.68, 1, 0.76, 1, 1, 0, 1), { spanW: 2.6 })] },
  l3a: { n: 3, kind: 'a', land: true, panels: [P('twoLow', q(0, 0, 0.62, 0, 0.56, 1, 0, 1), { spanW: 4.6, place: [0.5, 0.8] }), P('nextBy', q(0.62, 0, 1, 0, 1, 0.66, 0.5804, 0.66), { span: 3 }),
    P('heroFeet', q(0.5804, 0.66, 1, 0.66, 1, 1, 0.56, 1), { spanW: 2.6 })] },
  l4a: { n: 4, kind: 'a', land: true, panels: [P('twoLow', q(0, 0, 0.58, 0, 0.54, 1, 0, 1), { spanW: 4.6, place: [0.5, 0.8] }), P('nextBy', q(0.58, 0, 1, 0, 1, 0.4, 0.564, 0.44), { span: 2.6 }),
    P('by1', q(0.564, 0.44, 1, 0.4, 1, 0.72, 0.5512, 0.72), { spanW: 2.2 }), P('by2', q(0.5512, 0.72, 1, 0.72, 1, 1, 0.54, 1), { spanW: 2.4 })] },
  l4b: { n: 4, kind: 'b', land: true, panels: [P('two', q(0, 0, 0.74, 0, 0.7, 0.7, 0, 0.7), { spanW: 5.6, place: [0.5, 0.56] }), P('pov', q(0.74, 0, 1, 0, 1, 1, 0.6829, 1), { span: 2.3 }),
    P('heroEyes', q(0, 0.7, 0.4, 0.7, 0.36, 1, 0, 1), { spanW: 1.6 }), P('preyEyes', q(0.4, 0.7, 0.7, 0.7, 0.6829, 1, 0.36, 1), { spanW: 1.5 })] },
  l5a: { n: 5, kind: 'a', land: true, panels: [P('twoLow', q(0, 0, 0.5, 0, 0.46, 1, 0, 1), { spanW: 4.4, place: [0.5, 0.8] }), P('pov', q(0.5, 0, 0.68, 0, 0.64, 1, 0.46, 1), { span: 2.3 }),
    P('nextBy', q(0.68, 0, 1, 0, 1, 0.46, 0.6616, 0.46), { span: 2.8 }), P('by1', q(0.6616, 0.46, 1, 0.46, 1, 0.76, 0.6496, 0.76), { spanW: 2 }), P('by2', q(0.6496, 0.76, 1, 0.76, 1, 1, 0.64, 1), { spanW: 2.2 })] },
  l5b: { n: 5, kind: 'b', land: true, panels: [P('twoLow', q(0, 0, 0.52, 0, 0.4, 1, 0, 1), { spanW: 4.6, place: [0.6, 0.8] }), P('pov', q(0.52, 0, 0.68, 0, 0.58, 1, 0.4, 1), { span: 2.3 }),
    P('nextFace', q(0.68, 0, 0.8, 0, 0.72, 1, 0.58, 1), { span: 2.4 }), P('by1', q(0.8, 0, 0.91, 0, 0.86, 1, 0.72, 1), { span: 2.2 }), P('by2', q(0.91, 0, 1, 0, 1, 1, 0.86, 1), { span: 2.6 })] },
});
export const SOLO = Object.freeze([[0, 0], [1, 0], [1, 1], [0, 1]]);
// 每個角色拍誰、機位在哪（試拍 shots-r3.mjs:30-44 的 CAM 表）。座標系：at＝錨點（hero 主角、foe 目標、next 下一隻、by1／by2 旁觀）；
// 偏移 [沿軸, 側向, 高]：主角與獵物的鏡頭沿「主角→目標」軸線、側向一律在同一側（§5.6.4 規則 5，180°）；下一隻的鏡頭沿「下一隻→主角」。
// span／spanW：格內要看到的世界高度／寬度（格），由它反推鏡片。place：注視點落在格內的位置（格的比例，預設正中）。subj：這格必須看得見的主體（選版型時驗）。
// pair：雙人格——試拍的目標在主角 2 格外；實際可能更遠（遠程、走位中），沿軸的偏移改以兩者中點為準、寬度至少裝得下兩者（距離＋2.4 格）。
export const ROLES = Object.freeze({
  two: { at: 'hero', eye: [1, -13, 1.8], aim: [1, 0, 1.1], spanW: 4.4, subj: ['hero', 'foe'], rig: 'A', pair: true },
  twoLow: { at: 'hero', eye: [1.2, -10, 0.5], aim: [1.1, 0, 0.1], spanW: 4.2, subj: ['hero', 'foe'], rig: 'A', pair: true },
  front: { at: 'foe', eye: [5.4, -2.6, 0.8], aim: [-1.2, 0, 1.3], span: 4.2, subj: ['hero'], rig: 'B' }, // 越過獵物看主角正面（aim 在主角：目標往回 2 格）
  heroEyes: { at: 'hero', eye: [5, -3.2, 1.7], aim: [0, 0, 1.95], spanW: 1.5, subj: ['hero'], rig: 'B' },
  heroFeet: { at: 'hero', eye: [0.6, -6, 0.25], aim: [0.3, 0, 0.3], spanW: 2.4, subj: ['hero'], rig: 'B' },
  preyEyes: { at: 'foe', eye: [0.6, -3.4, 0.5], aim: [0, 0, 0.28], spanW: 1.5, subj: ['foe'], rig: 'D' },
  preyFace: { at: 'foe', eye: [0.7, -3.4, 0.7], aim: [0, 0, 0.5], span: 1.5, subj: ['foe'], rig: 'D' },
  pov: { at: 'foe', eye: [1, -0.2, 0.45], aim: null, span: 2.5, subj: ['hero'], rig: 'D' }, // 獵物仰看：aim 是主角胸口（1.15 格高）
  nextBy: { at: 'next', eye: [-2.8, 0, 1], aim: [3.1, 0.3, 0.9], span: 3.6, subj: ['next', 'hero'], rig: 'C' },
  nextFace: { at: 'next', eye: [3.4, 0.9, 0.6], aim: [0, 0, 0.5], span: 1.5, subj: ['next'], rig: 'C' },
  by1: { at: 'by1', eye: [2.4, -2.2, 0.5], aim: [0, 0, 0.35], span: 1.3, subj: ['by1'], rig: 'E' },
  by2: { at: 'by2', eye: [-2.2, -2.8, 0.7], aim: [0, 0, 0.5], span: 1.6, subj: ['by2'], rig: 'E' },
});
// 這一格的鏡頭。cast：{ hero, foe, next, by1, by2 }（世界座標 [x, y, z]，沒有的是 null）；side：±1（導演的 180° 那一側）。少了錨點回 null。
export function roleView(role, cast, side = 1) {
  const r = ROLES[role], a = cast[r.at], h = cast.hero, f = cast.foe;
  if (!a || !h || !f) return null;
  const unit = (dx, dy) => { const l = Math.hypot(dx, dy); return l > 0.01 ? [dx / l, dy / l] : [0, 1]; };
  const u = r.at === 'next' ? unit(h[0] - a[0], h[1] - a[1]) : unit(f[0] - h[0], f[1] - h[1]), p = [-u[1] * side, u[0] * side]; // p：軸線的左手邊；試拍的「南側」＝ −p
  const sep = Math.hypot(f[0] - h[0], f[1] - h[1]), shift = r.pair ? sep / 2 - 1 : 0, k = r.pair ? Math.max(1, (sep + 2.4) / r.spanW) : 1; // 雙人格：中點、退遠到裝得下
  const at = (o, base, far = 1) => [base[0] + u[0] * (o[0] + shift) + p[0] * o[1] * far, base[1] + u[1] * (o[0] + shift) + p[1] * o[1] * far, base[2] + o[2]];
  return { eye: at(r.eye, a, k), aim: r.aim ? at(r.aim, a) : [h[0], h[1], h[2] + 1.15], span: r.span, spanW: r.spanW, scale: k };
}
// 由「格內要看到的世界大小」反推垂直視野（度）。aspect：這一格外接框的寬÷高。
export function lensOf(view, panel, aspect) {
  const d = Math.hypot(view.aim[0] - view.eye[0], view.aim[1] - view.eye[1], view.aim[2] - view.eye[2]) || 1, span = (panel.span ?? (panel.spanW ?? view.spanW ?? 4) / aspect) * (view.scale ?? 1);
  return Math.min(70, Math.max(8, (2 * Math.atan(span / 2 / d) * 180) / Math.PI));
}
export const area = poly => { let s = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s) / 2; };
export const bbox = poly => { const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
// 凸多邊形向內縮 t 像素（貼畫面邊的邊不縮＝出血），W×H 是畫面像素。照搬 shots-r3.mjs:19-25。
export function inset(poly, t, W, H) {
  const Q = poly.map(([x, y]) => [x * W, y * H]), n = Q.length;
  let s = 0; for (let i = 0; i < n; i++) { const a = Q[i], b = Q[(i + 1) % n]; s += a[0] * b[1] - b[0] * a[1]; }
  if (Math.abs(s) < 1e-6) return poly.map(v => [...v]); // 收成一條線的格（正在長出來）
  const sgn = s > 0 ? 1 : -1, edge = (a, b) => (Math.abs(a[0] - b[0]) < 1e-6 && (Math.abs(a[0]) < 1e-6 || Math.abs(a[0] - W) < 1e-6)) || (Math.abs(a[1] - b[1]) < 1e-6 && (Math.abs(a[1]) < 1e-6 || Math.abs(a[1] - H) < 1e-6));
  const lines = Q.map((a, i) => { const b = Q[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1, d = edge(a, b) ? 0 : t; return [a[0] + (-dy / len) * sgn * d, a[1] + (dx / len) * sgn * d, dx, dy]; });
  return lines.map((l, i) => { const m = lines[(i + n - 1) % n], den = m[2] * l[3] - m[3] * l[2]; if (Math.abs(den) < 1e-9) return [l[0] / W, l[1] / H]; const k = ((l[0] - m[0]) * l[3] - (l[1] - m[1]) * l[2]) / den; return [(m[0] + m[2] * k) / W, (m[1] + m[3] * k) / H]; });
}

// ---- 序列（§5.6.3 的拍子，依擊殺時間縮短的那張表）。拍：裂開（2 格 a 版，2b 眼）→ 展開（n 格 a 版）→ 碎裂（n 格 b 版）→ 擊殺合一。
export const COMIC = Object.freeze({
  fightMs: 2000, minLeftMs: 2000, fullLeftMs: 4000, // 交手 2 秒後才裂開；預估還要 ≥2 秒才出分格、≥4 秒才展開成多格（<2 秒或連殺不出）
  holdMs: 1200, shatterLeadMs: 1200, shatterMaxMs: 1500, maxMs: 10000, // 裂開後停 1.2 秒才展開；預估擊殺前 1.2 秒碎裂；碎裂 1.5 秒內沒死就合回；一段最長 10 秒
  gapMs: 30000, share: 0.15, windowMs: 120000, // 兩段至少隔 30 秒；佔 120 秒 ≤15%（§5.6.5 規則 5）
  crackMs: 300, expandMs: 400, shatterMs: 250, mergeMs: 120, // 變形時間（減少動態時一律 0：硬換）
});
// 選版型：n 格、kind、直橫；角色都排得出（can(role)）才算。n 格的 kind 不行就換另一個 kind，再不行就少一格；3 格沒有 b 版，碎裂改 2 格的 b（2a 斬）。
export function pick(n, kind, land, can = () => true) {
  for (let k = Math.min(5, n); k >= 2; k--) for (const want of [kind, kind === 'a' ? 'b' : 'a']) {
    const hit = Object.entries(LAYOUTS).find(([, L]) => L.n === k && L.kind === want && L.land === land);
    if (hit && hit[1].panels.every(p => can(p.role))) return hit[0];
  }
  return null;
}
// 一段序列。plan({ left：預估還要打幾毫秒, n：可用格數, land, reduced, can })；frame(now) 回這一幀的格 { id, panels: [{ role, poly, span, spanW }], beat, done }。
export function createComic({ now, left, n, land, reduced = false, can = () => true }) {
  const crack = pick(2, 'a', land, can);
  if (!crack) return null;
  let id = crack, beat = 'crack', from = null, toAt = now, ms = reduced ? 0 : COMIC.crackMs, killedAt = null, shatterAt = null;
  const start = now, beats = [];
  if (left >= COMIC.fullLeftMs && n >= 3) beats.push({ at: now + COMIC.holdMs, kind: 'a', beat: 'expand', ms: COMIC.expandMs });
  if (left >= COMIC.fullLeftMs) beats.push({ at: Math.max(now + COMIC.holdMs + (n >= 3 ? 1500 : 0), now + left - COMIC.shatterLeadMs), kind: 'b', beat: 'shatter', ms: COMIC.shatterMs });
  const until = Math.min(now + COMIC.maxMs, now + left + COMIC.shatterMaxMs); // 估錯了（怪活得比預估久）：最晚這時合回
  const polys = L => L.panels.map(p => p.poly);
  const ease = s => s * s * (3 - 2 * s);
  // 新長出來的格從畫面下緣（直式）／右緣（橫式）長出；退掉的格收回同一邊（§5.6.3「切線從螢幕邊長出來」）。
  const collapse = poly => poly.map(([x, y]) => (land ? [1, y] : [x, 1]));
  let was = LAYOUTS[id].panels; // 上一個版型的格（收回去的格還要知道自己拍誰）
  from = polys(LAYOUTS[id]).map(collapse); from[0] = SOLO;
  function go(next, t, beatName, dur) {
    const cur = current(t); from = cur.map(v => v.map(p => [...p])); was = id === 'solo' ? was : LAYOUTS[id].panels; id = next; beat = beatName; toAt = t; ms = reduced ? 0 : dur;
  }
  function current(t) {
    const target = id === 'solo' ? [SOLO] : polys(LAYOUTS[id]), s = ms > 0 ? ease(Math.min(1, (t - toAt) / ms)) : 1, list = [];
    for (let i = 0; i < Math.max(target.length, from.length); i++) {
      const a = from[i] ?? collapse(target[i]), b = target[i] ?? collapse(from[i]);
      list.push(a.map((v, k) => [v[0] + (b[k][0] - v[0]) * s, v[1] + (b[k][1] - v[1]) * s]));
    }
    return s >= 1 ? list.slice(0, target.length) : list;
  }
  return {
    kill(t) { if (killedAt === null) { killedAt = t; go('solo', t, 'merge', COMIC.mergeMs); } },
    end(t) { if (killedAt === null) { killedAt = t; go('solo', t, 'merge', COMIC.mergeMs); } }, // 中斷與逾時同一個收法：合回單格
    frame(t) {
      if (killedAt === null && t >= until) this.end(t);
      while (killedAt === null && beats.length && t >= beats[0].at) {
        const b = beats.shift(), next = pick(b.kind === 'a' ? n : n === 3 ? 2 : n, b.kind, land, can);
        if (next && next !== id) { go(next, t, b.beat, b.ms); if (b.beat === 'shatter') shatterAt = t; }
      }
      const L = id === 'solo' ? null : LAYOUTS[id], shapes = current(t), done = killedAt !== null && t - toAt >= ms;
      return { id, beat, done, shatterAt, age: t - start, panels: shapes.map((poly, i) => ({ ...(L?.panels[i] ?? was[i]), poly })) };
    },
  };
}

// 分格保護（任務條件 R3；使用者 12/16 核准「手機嚴重卡住時自動收回成一個畫面，平常照樣有分格」，DECISIONS.md 末列）。只看分格進行中的幀：
// 單幀 ≥ oneMs，或連續 runN 幀都 ≥ runMs ＝嚴重卡住，回 true（舞台叫導演走既有的合格收尾 seq.end）。30 fps（33 ms）穩定不算。
// 換圖、切回前景後 quietMs 內不算（那一幀的間隔是載入或背景暫停，不是分格造成的）。觸發一次：這次沉浸停用分格 offMs 再試；第二次：停到離開沉浸（reset）。
export const GUARD = Object.freeze({ oneMs: 250, runMs: 100, runN: 3, quietMs: 1000, offMs: 300000 });
export function createComicGuard() {
  let run = 0, quietUntil = -Infinity, trips = 0, offUntil = -Infinity;
  return {
    reset() { run = 0; quietUntil = -Infinity; trips = 0; offUntil = -Infinity; },
    quiet(now) { quietUntil = now + GUARD.quietMs; run = 0; },
    allowed: now => now >= offUntil,
    // ms：上一幀的間隔；comicOn：上一幀畫的是分格。
    sample(ms, now, comicOn) {
      if (!comicOn || now < quietUntil) { run = 0; return false; }
      run = ms >= GUARD.runMs ? run + 1 : 0;
      if (ms < GUARD.oneMs && run < GUARD.runN) return false;
      run = 0; trips++; offUntil = trips >= 2 ? Infinity : now + GUARD.offMs;
      return true;
    },
    trips: () => trips,
  };
}
