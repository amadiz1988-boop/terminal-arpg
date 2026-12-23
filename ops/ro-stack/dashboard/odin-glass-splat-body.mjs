// G8L-211 怪物噴到擋風玻璃：一塊軟的東西砸上玻璃，我們在玻璃的另一側看。純邏輯，沒有 WebGL 與 DOM，node 可測。
// 牠的圖鋪在最多 10×10 格的網子上；每個點有自己的位置、離玻璃多遠、黏在哪裡，點和點之間是彈簧。固定步長，所以同樣的起點永遠是同樣的結果。
// 撞上：斜著來，先碰到的那一邊先扁，接觸區往另一邊掃過去；碰到的地方攤開（順著飛來的方向攤得多）、過頭再彈回來；後面的肉慢一拍又往前擠一下；薄的地方（耳朵、葉子、下擺）最後才甩過來。
// 之後：果凍的餘震抖兩三下（邊緣慢半拍），一邊就開始慢慢往下爬；重量把下面拉長，撐不住了上面忽然鬆開、整塊彈下去；重心偏哪邊就往哪邊轉；離最黏的那一小片越遠的越早鬆，鬆掉的只靠彈簧吊著、會晃；最後一片放手就掉下去。
// 借鏡：Position Based Dynamics（Müller 等 2007）的距離約束。黏滑與剝落是排好的節奏，不是真的摩擦力模型：要好看、要剛好在時限內演完。
import { CELL, clamp, mix, smooth } from './odin-glass-splat-mob.mjs';

const STEP = 1 / 120, GRID = 10;
export const BODY_POINTS = (GRID * 2 + 1) ** 2; // 畫的時候細分一倍
// 圖集的一格 → 網子：每個點在圖上的位置 U、V（0～1，V 往下）、那裡多厚 D（0 邊、1 中間）；shown、faces 畫的時候用的（細分一倍）：哪些點、哪些三角形有圖；links 彈簧 [a, b]…
export function meshOf({ bytes, box, turned }) {
  const { w: cw, h: ch } = CELL, W = box[2] * cw, H = box[3] * ch, [pw, ph] = turned ? [H, W] : [W, H], cells = k => Math.round(clamp(GRID * k, 5, GRID)), nx = cells(pw / ph), ny = cells(ph / pw), n = (nx + 1) * (ny + 1);
  const alpha = (u, v) => { if (u < 0 || v < 0 || u >= 1 || v >= 1) return 0; const [a, b] = turned ? [v, u] : [u, v]; return bytes[(Math.floor((box[1] + b * box[3]) * ch) * cw + Math.floor((box[0] + a * box[2]) * cw)) * 4 + 3]; };
  const U = new Float32Array(n), V = new Float32Array(n), D = new Float32Array(n), used = new Uint8Array(n), faces = [], links = [], seen = new Set();
  for (let j = 0, k = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k++) { U[k] = i / nx; V[k] = j / ny; let d = 0; for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) d += Math.max(0, alpha(U[k] + x * 0.2 / nx, V[k] + y * 0.2 / ny) - 127) / 128; D[k] = d / 25; }
  const link = (a, b) => { const key = a * 1000 + b; if (!seen.has(key)) { seen.add(key); links.push(a, b); } }, solid = (x, y, w, h, n0) => { for (let b = 0; b <= n0; b++) for (let a = 0; a <= n0; a++) if (alpha((x + a / n0) / w, (y + b / n0) / h) > 26) return true; return false; };
  const on = new Uint8Array(nx * ny).map((_, k) => Number(solid(k % nx, Math.floor(k / nx), nx, ny, 4))), group = new Int16Array(nx * ny); let best = 0, most = 0, g = 0; // 只留連在一起的最大那一塊：圖上零星的小點（汗珠、火花）自成一塊會被扯成細線
  for (let k = 0; k < on.length; k++) { if (!on[k] || group[k]) continue; const heap = [k]; let size = 0; group[k] = ++g; while (heap.length) { const q = heap.pop(), i = q % nx, j = Math.floor(q / nx); size++; for (const [x, y] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) { const o = y * nx + x; if (x >= 0 && y >= 0 && x < nx && y < ny && on[o] && !group[o]) { group[o] = g; heap.push(o); } } } if (size > most) { most = size; best = g; } }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { if (group[j * nx + i] !== best || !best) continue; const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1; for (const q of [a, b, c, d]) used[q] = 1; link(a, b); link(c, d); link(a, c); link(b, d); link(a, d); link(b, c); }
  const fx = nx * 2, fy = ny * 2, shown = new Uint8Array((fx + 1) * (fy + 1));
  for (let j = 0; j < fy; j++) for (let i = 0; i < fx; i++) { const u = j * (fx + 1) + i, c = u + fx + 1; if (group[(j >> 1) * nx + (i >> 1)] !== best || !best || !solid(i, j, fx, fy, 3)) continue; for (const q of [u, u + 1, c, c + 1]) shown[q] = 1; faces.push(...((i + j) % 2 ? [u, u + 1, c, u + 1, c + 1, c] : [u, u + 1, c + 1, u, c + 1, c])); }
  return { nx, ny, n, U, V, D, used, shown, faces: Uint16Array.from(faces), links: Uint16Array.from(links) };
}

// 怎麼收場（每塊抽一種）：slide 滑很遠才掉、hang 上面一小片黏著、下面先鬆開吊著晃、drop 沒黏多久就整塊掉、still 不動（減少動態）。hold 幾秒後第一次忽然鬆開；peel、span：從哪裡開始鬆、鬆多久（life 的幾成）；slips 每次滑多遠
export const FATES = Object.freeze({ slide: { hold: 0.50, peel: 0.56, span: 0.30, slips: 1 }, hang: { hold: 0.60, peel: 0.24, span: 0.60, slips: 0.55 }, drop: { hold: 0.35, peel: 0.24, span: 0.12, slips: 0.4 }, still: { hold: 1e6, peel: 1e6, span: 1, slips: 0 } });
// mesh：meshOf；hw、hh：半寬半高（畫布高＝1）；x、y：落點；turn：撞上那一刻轉到哪個角度；flow：飛來的方向（玻璃平面上，畫布高／秒）；heavy：0 輕～1 重；fate：FATES 的一種；life：幾秒內要全部離開玻璃
export function createBody(mesh, { hw, hh, x, y, turn, flow, rnd, heavy = 0.5, fate = 'slide', life = 6 }) {
  const { n, nx, ny, U, V, D, used, links } = mesh, F = () => new Float32Array(n), X = F(), Y = F(), PX = F(), PY = F(), Z = F(), C = F(), Q = F(), QV = F(), NX = F(), NY = F(), RX = F(), RY = F(), AX = F(), AY = F(), HI = F(), WHEN = F(), LET = F(), GRIP = F(), SOFT = F(), LIFT = F(), LAG = F(), PUFF = F(), WT = F(), stuck = new Uint8Array(n), hit = new Uint8Array(n), kick = new Uint8Array(n);
  const co = Math.cos(turn), si = Math.sin(turn), fast = Math.hypot(...flow) || 1e-3, fx = flow[0] / fast, fy = flow[1] / fast, T = 0.62 * Math.min(hw, hh), ids = []; for (let i = 0; i < n; i++) if (used[i]) ids.push(i);
  let reach = 1e-3; for (const i of ids) { const lx = (U[i] - 0.5) * 2 * hw, ly = (0.5 - V[i]) * 2 * hh; RX[i] = co * lx - si * ly; RY[i] = si * lx + co * ly; reach = Math.max(reach, Math.hypot(RX[i], RY[i])); PUFF[i] = T * 0.9 * (1 - Math.sqrt(D[i])); WT[i] = 1 / (0.35 + D[i]); SOFT[i] = 1; }
  // 先碰到的那一邊：多半是衝在前面的那一邊，翻滾讓它偏一點；偶爾是後面那一邊先到
  const lead = Math.atan2(fy, fx) + rnd.in(-0.9, 0.9) + (rnd() < 0.3 ? Math.PI : 0), dx = -Math.cos(lead), dy = -Math.sin(lead), sweep = 0.085 + 0.10 * Math.min(1, reach / 0.2), vz = 2.1 * T / sweep;
  for (const i of ids) { const far = (RX[i] * dx + RY[i] * dy) / reach * 0.5 + 0.5, thin = 1 - Math.sqrt(D[i]); WHEN[i] = sweep * far + 0.055 * thin * thin + rnd.in(0, 0.012); LAG[i] = 1.1 * thin + 0.8 * far; X[i] = x + RX[i]; Y[i] = y + RY[i]; }
  let first = 9; for (const i of ids) first = Math.min(first, WHEN[i]); for (const i of ids) { WHEN[i] -= first; PX[i] = X[i] - flow[0] * STEP; PY[i] = Y[i] - flow[1] * STEP; Z[i] = WHEN[i] * vz; }
  // 彈簧：原長、順著飛來的方向攤多少、硬度（中間硬、薄的地方軟）。每個點攤開多少不一樣，邊緣不會是圓滑的一圈；LIFT：彈回來之後邊緣翹起多寬——上面貼到底、下面因為重量厚厚一圈
  const loose = F(); for (const i of ids) { loose[i] = 0.75 + 0.5 * rnd(); LIFT[i] = clamp(0.06 - 0.24 * RY[i] / reach + rnd.in(-0.10, 0.10), -0.13, 0.26); }
  const m = links.length / 2, L0 = new Float32Array(m), WIDE = new Float32Array(m), K = new Float32Array(m); for (let l = 0; l < m; l++) { const a = links[l * 2], b = links[l * 2 + 1], ex = RX[b] - RX[a], ey = RY[b] - RY[a], d = Math.hypot(ex, ey) || 1e-6; L0[l] = d; WIDE[l] = 0.15 * (0.55 + 1.25 * ((ex * fx + ey * fy) / d) ** 2); K[l] = mix(0.10, 0.46, Math.sqrt((D[a] + D[b]) / 2)) / (WT[a] + WT[b]); }
  // 收場的節奏：peel 開始鬆、end 最後一片放手（t 是撞上後幾秒，clock 多加了被雨泡軟的時間）
  const how = FATES[fate], hold = how.hold * mix(1.2, 0.8, heavy), peel = Math.max(hold + 0.35, life * how.peel); let end = Math.max(peel, Math.min(life - 0.9, peel + life * how.span)), t = 0, soak = 0, set = -1, px = x, py = y, cx = x, cy = y, mx = x, my = y, down0 = 0, side0 = 0, turn0 = 0, left = 0, rubbed = 0, any = 1;
  const slips = [], sway = rnd.sign() * rnd.in(0.25, 0.5) * Math.min(1, reach / 0.12), crawl = fate === 'still' ? 0 : mix(0.012, 0.024, heavy) * rnd.in(0.8, 1.25), beat = mix(25, 17, heavy) * rnd.in(0.92, 1.08);
  // 全部拍上之後：記下每個點黏在哪、離最黏的那一片多遠、什麼時候鬆開；排好每一次「拉長 → 忽然鬆開」
  function settle() {
    set = t; let y0 = 9, y1 = -9, mass = 0, best = -9; mx = my = 0; for (const i of ids) { y0 = Math.min(y0, Y[i]); y1 = Math.max(y1, Y[i]); const w = 0.05 + D[i]; mx += X[i] * w; my += Y[i] * w; mass += w; } mx /= mass; my /= mass; px = mx; py = my;
    for (const i of ids) { HI[i] = (Y[i] - y0) / Math.max(1e-4, y1 - y0); AX[i] = X[i]; AY[i] = Y[i]; if (D[i] < 0.2) continue; const v = HI[i] * 0.8 + 0.35 * Math.min(1, D[i] * 1.6) + rnd() * 0.45; if (v > best) { best = v; px = X[i]; py = Y[i]; } } // 最黏的那一小片：偏上面、身體上
    let far = 1e-4; for (const i of ids) far = Math.max(far, Math.hypot(X[i] - px, Y[i] - py));
    for (const i of ids) { const gone = clamp(0.62 * Math.hypot(X[i] - px, Y[i] - py) / far + 0.38 * (1 - HI[i])); GRIP[i] = 1 - gone; stuck[i] = D[i] > 0.10 ? 1 : 0; LET[i] = peel + (end - peel) * (Math.min(3, Math.floor((1 - gone) * 4)) / 3) ** 1.15 + rnd.in(0, 0.30); } // 分四圈鬆，不是一起；同一圈裡也有先有後，邊才不會是直的
    const off = Math.atan2(mx - px, py - my), room = Math.min(Math.max(0.05, y - 0.12), mix(0.20, 0.36, heavy) * how.slips); let at = t + hold, sum = 0, free = 0.3; // off：重心偏在最黏那片的哪一邊；room：總共滑多遠——滑一段就該掉，不要一路滑到畫面底
    while (at < end && slips.length < 8) { const d = mix(0.040, 0.085, heavy) * rnd.in(0.65, 1.5) * how.slips * (0.75 + 0.5 * reach / 0.2), snap = rnd.in(0.055, 0.085); if (sum + d > room) break; sum += d; slips.push({ at, d, side: rnd.in(-0.12, 0.12) * d, turn: -off * rnd.in(0.10, 0.26) * mix(0.7, 1.1, heavy), snap, pull: Math.min(free, rnd.in(0.28, 0.5)) }); free = mix(1.0, 0.55, heavy) * rnd.in(0.6, 1.5); at += free; free -= snap; }
  }
  // 黏著的點現在該在哪：一直慢慢往下爬；每次滑動，下面的先被慢慢拉下去、上面的最後才忽然跟上；整片繞著最黏的那一點轉；剛撞完還在抖
  function pull(clock) {
    while (slips.length && clock >= slips[0].at + slips[0].snap) { const s = slips.shift(); down0 += s.d; side0 += s.side; turn0 += s.turn; }
    const s = slips.length && clock > slips[0].at - slips[0].pull ? slips[0] : null, down = down0 + crawl * Math.max(0, clock - set), since = t - set, shake = since < 1.7 ? 0.21 * Math.exp(-3.1 * since) : 0; let c = Math.cos(turn0), q = Math.sin(turn0);
    for (const i of ids) {
      if (!stuck[i]) continue; const w = 1 - HI[i]; let d = down + crawl * 0.5 * w * Math.max(0, clock - set), side = side0;
      if (s) { const p = clamp((clock - s.at + s.pull * w) / (s.pull * w + s.snap)), k = mix(p * p * p, p * (0.35 + 0.65 * p), w), a = turn0 + s.turn * k; d += s.d * k; side += s.side * k; c = Math.cos(a); q = Math.sin(a); }
      let ox = AX[i] - px, oy = AY[i] - py; if (shake > 0) { const g = shake * Math.sin(beat * since - LAG[i]) * smooth(0, 0.06, since), rx = AX[i] - mx, ry = AY[i] - my, al = rx * fx + ry * fy, pe = ry * fx - rx * fy; ox += g * (fx * al + 0.75 * fy * pe); oy += g * (fy * al - 0.75 * fx * pe) - 0.10 * reach * shake * Math.abs(Math.sin(beat * 0.5 * since)); } // 餘震：順著飛來的方向一長一短，橫的跟著一短一長
      X[i] += (px + c * ox - q * oy + side - X[i]) * 0.34; Y[i] += (py + q * ox + c * oy - d - Y[i]) * 0.34;
    }
  }
  function sub(rain) {
    t += STEP; soak += rain * 1.1 * STEP; const clock = t + soak, gone = clock > end, g = (gone ? mix(2.6, 6.2, heavy) : 3.0) * STEP * STEP, quiet = set >= 0 && t - set > 1.7 && any === 2; let free1 = false; any = 0;
    for (const i of ids) {
      const age = t - WHEN[i]; if (!hit[i] && age >= 0) { hit[i] = 1; QV[i] += 9 * (0.4 + D[i]); } if (hit[i] && !kick[i] && age > 0.045 + 0.05 * D[i]) { kick[i] = 1; QV[i] += 11 * D[i]; } // 後面的肉慢一拍又往前擠
      const free = set >= 0 && (gone || clock > LET[i]); if (free) { free1 = true; if (stuck[i]) { stuck[i] = 0; SOFT[i] = 0.42; PX[i] -= sway * STEP * (1.2 - HI[i]); PY[i] += 0.10 * STEP; } if (gone) SOFT[i] = 0.8; } // 鬆開那一下往一邊甩、往下掉；鬆掉的地方比較好拉長
      // 貼著幾成：剛撞上連邊緣都壓平，彈回來之後邊緣翹起一圈（還有厚度）
      const rim = age > 0.30 ? LIFT[i] : mix(-0.15, LIFT[i], smooth(0.05, 0.30, age)), on = hit[i] && !free ? smooth(rim, rim + 0.13, D[i]) : 0; C[i] += (on - C[i]) * (on > C[i] ? 0.30 : 0.10); QV[i] += ((on * 0.82 - Q[i]) * 1900 - 25 * QV[i]) * STEP; Q[i] += QV[i] * STEP;
      if (!hit[i]) Z[i] = -age * vz; else { const lift = free ? T * (0.55 + 0.5 * (1 - GRIP[i])) * (1 + 0.25 * Math.sin(8 * t + 5 * U[i])) + (gone ? (clock - end) * 0.5 : 0) : T * 0.42 * (1 - C[i]); Z[i] += (lift - Z[i]) * (free ? 0.05 : 0.22); }
      const vx = X[i] - PX[i], vy = Y[i] - PY[i], drag = !hit[i] ? 1 : stuck[i] ? 0.80 : gone ? mix(0.992, 0.999, heavy) : free ? 0.990 : 0.86, fall = !hit[i] ? 0 : free ? 1 : stuck[i] ? 0 : set >= 0 ? 0.55 : 0.1; PX[i] = X[i]; PY[i] = Y[i]; X[i] += vx * drag; Y[i] += vy * drag - g * fall; any |= stuck[i];
    }
    for (let r = quiet ? 2 : 0; r < 3; r++) for (let l = 0; l < m; l++) { // 距離約束：貼著的地方原長變長＝攤開。靜靜黏著的時候一輪就夠
      const a = links[l * 2], b = links[l * 2 + 1], ex = X[b] - X[a], ey = Y[b] - Y[a], d = Math.sqrt(ex * ex + ey * ey) || 1e-6, f = K[l] * Math.min(SOFT[a], SOFT[b]) * (1 - L0[l] * (1 + (Q[a] * loose[a] + Q[b] * loose[b]) * WIDE[l]) / d), wa = f * WT[a], wb = f * WT[b]; X[a] += ex * wa; Y[a] += ey * wa; X[b] -= ex * wb; Y[b] -= ey * wb;
    }
    if (set < 0 && t > sweep + 0.17) settle(); if (set >= 0 && any) pull(clock); if (any && !free1 && !slips.some(s => clock > s.at - s.pull - 0.1)) any = 2; // 2：全部黏著、沒在滑
  }
  function look() { // 重心，和每個點的朝向（沒貼著的地方是鼓的：邊往後彎）
    let mass = 0; cx = cy = 0; for (const i of ids) { const w = 0.05 + D[i]; cx += X[i] * w; cy += Y[i] * w; mass += w; } cx /= mass; cy /= mass;
    for (let j = 0, k = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k++) {
      if (!used[k]) continue; const a = i && used[k - 1] ? k - 1 : k, b = i < nx && used[k + 1] ? k + 1 : k, c = j && used[k - nx - 1] ? k - nx - 1 : k, d = j < ny && used[k + nx + 1] ? k + nx + 1 : k, ux = X[b] - X[a], uy = Y[b] - Y[a], vx = X[c] - X[d], vy = Y[c] - Y[d], uz = Z[b] + PUFF[b] - Z[a] - PUFF[a], wz = Z[c] + PUFF[c] - Z[d] - PUFF[d], det = ux * vy - uy * vx;
      if (Math.abs(det) < 1e-9) { NX[k] = NY[k] = 0; continue; } NX[k] = clamp((uz * vy - uy * wz) / det, -3, 3); NY[k] = clamp((ux * wz - uz * vx) / det, -3, 3);
    }
  }
  const sooner = S => { const now = t + soak, k = Math.max(0.05, S - 0.9) / Math.max(0.05, end - now); if (k >= 1 || end < now) return; for (const i of ids) if (LET[i] > now) LET[i] = now + (LET[i] - now) * k; end = now + (end - now) * k; };
  look();
  return {
    mesh, X, Y, Z, C, NX, NY, HI, T, ids, stuck, reach, when: WHEN, get t() { return t; }, get x() { return cx; }, get y() { return cy; }, get free() { return t + soak > end; }, get settled() { return set >= 0; },
    step(dt, rain = 0) { left += Math.min(dt, 2); while (left >= STEP) { sub(rain); left -= STEP; } look(); }, // 往前走 dt 秒：走幾個固定步，剩的留到下一格
    sooner, // S 秒內全部離開玻璃（鏡頭切走、時限到）：一樣一圈一圈鬆，只是快一點
    // 手指從 (x0, y0) 擦到 (x1, y1)：碰到的地方被帶著走、很快就鬆；擦夠了整塊掉。回傳有沒有碰到
    drag(x0, y0, x1, y1, R) {
      const ax = x1 - x0, ay = y1 - y0, L2 = ax * ax + ay * ay, now = t + soak; let touched = 0; for (const i of ids) { const k = L2 > 0 ? clamp(((X[i] - x0) * ax + (Y[i] - y0) * ay) / L2) : 0, w = smooth(R * 1.9, R * 0.5, Math.hypot(X[i] - x0 - ax * k, Y[i] - y0 - ay * k)); if (w <= 0) continue; touched = Math.max(touched, w); if (stuck[i]) { AX[i] += ax * w * 0.9; AY[i] += ay * w * 0.9; LET[i] = Math.min(LET[i], now + 0.35 + 0.6 * GRIP[i]); } else { X[i] += ax * w * 0.6; Y[i] += ay * w * 0.6; } }
      rubbed += Math.sqrt(L2) * touched; if (rubbed > 0.16) sooner(1.2); return touched > 0;
    },
    // 接觸區每一列（列高 row，量那一列的中線）左右到哪裡：each(第幾列, 左, 右)；沒貼著的列不叫。每條彈簧只看一次，把它跨過的那幾列填好
    spans(row, each) {
      const lo = Math.floor((cy - reach * 1.6) / row), n = Math.floor((cy + reach * 1.6) / row) - lo + 1, L = new Float32Array(n).fill(9), R = new Float32Array(n).fill(-9);
      for (let l = 0; l < m; l++) { const i = links[l * 2], j = links[l * 2 + 1]; if (C[i] < 0.5 || C[j] < 0.5 || D[i] < 0.08 || D[j] < 0.08) continue; const a = Math.min(Y[i], Y[j]), b = Math.max(Y[i], Y[j]); for (let k = Math.max(0, Math.ceil(a / row - 0.5) - lo); k < n; k++) { const h = (lo + k + 0.5) * row; if (h > b) break; const x = X[i] + (X[j] - X[i]) * (a === b ? 0 : (h - Y[i]) / (Y[j] - Y[i])); if (x < L[k]) L[k] = x; if (x > R[k]) R[k] = x; } }
      for (let k = 0; k < n; k++) if (R[k] > L[k]) each(lo + k, L[k], R[k]);
    },
  };
}
