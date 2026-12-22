// G8L-211 怪物噴到擋風玻璃：一塊軟的東西砸上玻璃，我們在玻璃的另一側看。純邏輯，沒有 WebGL 與 DOM，node 可測。
// 牠的圖鋪在最多 10×10 格的網子上；每個點有自己的位置、離玻璃多遠、黏在哪裡，點和點之間是彈簧。固定步長，所以同樣的起點永遠是同樣的結果。
// 撞上：斜著來，先碰到的那一邊先扁，接觸區往另一邊掃過去；碰到的地方攤開（順著飛來的方向攤得多）、過頭再彈回來；後面的肉慢一拍又往前擠一下；薄的地方（耳朵、葉子、下擺）最後才甩過來。
// 之後：重量先把下面慢慢拉長，撐不住了上面忽然鬆開、整塊彈下去（走走停停）；重心偏哪邊就往哪邊轉；離最黏的那一小片越遠的越早鬆，鬆掉的只靠彈簧吊著、會晃；最後一片放手就掉下去。
// 借鏡：Position Based Dynamics（Müller 等 2007）的距離約束。黏滑與剝落是排好的節奏，不是真的摩擦力模型：要好看、要剛好在時限內演完。
import { CELL, clamp, mix, smooth } from './odin-glass-splat-mob.mjs';

const TAU = Math.PI * 2, STEP = 1 / 120, GRID = 10, ROUNDS = 3;
export const BODY_POINTS = (GRID * 2 + 1) ** 2; // 畫的時候細分一倍
// 圖集的一格 → 網子：每個點在圖上的位置 U、V（0～1，V 往下）、那裡多厚 D（0 邊、1 中間）；shown、faces 畫的時候用的（細分一倍）：哪些點、哪些三角形有圖；links 彈簧 [a, b]…
export function meshOf({ bytes, box, turned }) {
  const { w: cw, h: ch } = CELL, W = box[2] * cw, H = box[3] * ch, [pw, ph] = turned ? [H, W] : [W, H], cells = k => Math.round(clamp(GRID * k, 5, GRID)), nx = cells(pw / ph), ny = cells(ph / pw), n = (nx + 1) * (ny + 1);
  const alpha = (u, v) => { if (u < 0 || v < 0 || u >= 1 || v >= 1) return 0; const [a, b] = turned ? [v, u] : [u, v]; return bytes[(Math.floor((box[1] + b * box[3]) * ch) * cw + Math.floor((box[0] + a * box[2]) * cw)) * 4 + 3]; };
  const U = new Float32Array(n), V = new Float32Array(n), D = new Float32Array(n), used = new Uint8Array(n), faces = [], links = [], seen = new Set();
  for (let j = 0, k = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k++) { U[k] = i / nx; V[k] = j / ny; let d = 0; for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) d += Math.max(0, alpha(U[k] + x * 0.2 / nx, V[k] + y * 0.2 / ny) - 127) / 128; D[k] = d / 25; }
  const link = (a, b) => { const key = a * 1000 + b; if (!seen.has(key)) { seen.add(key); links.push(a, b); } };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let any = false; for (let y = 0; y <= 4 && !any; y++) for (let x = 0; x <= 4 && !any; x++) any = alpha((i + x / 4) / nx, (j + y / 4) / ny) > 30; if (!any) continue;
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1; for (const q of [a, b, c, d]) used[q] = 1; link(a, b); link(c, d); link(a, c); link(b, d); link(a, d); link(b, c);
  }
  const fx = nx * 2, fy = ny * 2, shown = new Uint8Array((fx + 1) * (fy + 1)); for (let j = 0; j < fy; j++) for (let i = 0; i < fx; i++) { let any = false; for (let y = 0; y <= 3 && !any; y++) for (let x = 0; x <= 3 && !any; x++) any = alpha((i + x / 3) / fx, (j + y / 3) / fy) > 24; if (!any) continue; const a = j * (fx + 1) + i, c = a + fx + 1; for (const q of [a, a + 1, c, c + 1]) shown[q] = 1; faces.push(...((i + j) % 2 ? [a, a + 1, c, a + 1, c + 1, c] : [a, a + 1, c + 1, a, c + 1, c])); }
  return { nx, ny, n, U, V, D, used, shown, faces: Uint16Array.from(faces), links: Uint16Array.from(links) };
}

// 怎麼收場（每塊抽一種）：slide 滑很遠才掉、hang 上面一小片黏著、下面先鬆開吊著晃、drop 沒黏多久就整塊掉
export const FATES = Object.freeze({ slide: { hold: 0.55, peel: 0.52, span: 0.30, slips: 1 }, hang: { hold: 0.75, peel: 0.20, span: 0.58, slips: 0.55 }, drop: { hold: 0.35, peel: 0.20, span: 0.10, slips: 0.4 } });
// mesh：meshOf；hw、hh：半寬半高（畫布高＝1）；x、y：落點；turn：撞上那一刻轉到哪個角度；flow：飛來的方向（玻璃平面上，畫布高／秒）；heavy：0 輕～1 重；fate：FATES 的一種；life：幾秒內要全部離開玻璃
export function createBody(mesh, { hw, hh, x, y, turn, flow, rnd, heavy = 0.5, fate = 'slide', life = 6 }) {
  const { n, U, V, D, used, links } = mesh, F = () => new Float32Array(n), X = F(), Y = F(), PX = F(), PY = F(), Z = F(), C = F(), Q = F(), QV = F(), NX = F(), NY = F(), RX = F(), RY = F(), AX = F(), AY = F(), HI = F(), WHEN = F(), LET = F(), GRIP = F(), SOFT = F(), LIFT = F(), stuck = new Uint8Array(n), hit = new Uint8Array(n), kick = new Uint8Array(n);
  const co = Math.cos(turn), si = Math.sin(turn), fast = Math.hypot(...flow) || 1e-3, fx = flow[0] / fast, fy = flow[1] / fast, T = 0.62 * Math.min(hw, hh), ids = []; for (let i = 0; i < n; i++) if (used[i]) ids.push(i);
  let reach = 1e-3; for (const i of ids) { const lx = (U[i] - 0.5) * 2 * hw, ly = (0.5 - V[i]) * 2 * hh; RX[i] = co * lx - si * ly; RY[i] = si * lx + co * ly; reach = Math.max(reach, Math.hypot(RX[i], RY[i])); }
  // 先碰到的那一邊：多半是衝在前面的那一邊，翻滾讓它偏一點；偶爾是後面那一邊先到
  const lead = Math.atan2(fy, fx) + rnd.in(-0.9, 0.9) + (rnd() < 0.3 ? Math.PI : 0), dx = -Math.cos(lead), dy = -Math.sin(lead), sweep = 0.085 + 0.10 * Math.min(1, reach / 0.2), vz = 2.1 * T / sweep;
  for (const i of ids) { const far = (RX[i] * dx + RY[i] * dy) / reach * 0.5 + 0.5, thin = 1 - Math.sqrt(D[i]); WHEN[i] = sweep * far + 0.055 * thin * thin + rnd.in(0, 0.012); X[i] = x + RX[i]; Y[i] = y + RY[i]; }
  const first = Math.min(...ids.map(i => WHEN[i])); for (const i of ids) { WHEN[i] -= first; PX[i] = X[i] - flow[0] * STEP; PY[i] = Y[i] - flow[1] * STEP; Z[i] = WHEN[i] * vz; }
  // 彈簧：原長、順著飛來的方向幾成（那個方向攤得多）、硬度（中間硬、薄的地方軟）
  const m = links.length / 2, L0 = new Float32Array(m), ALONG = new Float32Array(m), K = new Float32Array(m); for (let l = 0; l < m; l++) { const a = links[l * 2], b = links[l * 2 + 1], ex = RX[b] - RX[a], ey = RY[b] - RY[a], d = Math.hypot(ex, ey) || 1e-6; L0[l] = d; ALONG[l] = ((ex * fx + ey * fy) / d) ** 2; K[l] = mix(0.10, 0.46, Math.sqrt((D[a] + D[b]) / 2)); }
  const loose = F(); for (const i of ids) { loose[i] = 0.75 + 0.5 * rnd(); LIFT[i] = clamp(0.06 - 0.24 * RY[i] / reach + rnd.in(-0.10, 0.10), -0.13, 0.26); } // LIFT：彈回來之後邊緣翹起多寬——上面貼到底、下面因為重量厚厚一圈，不等寬
  // 每個點攤開多少不一樣：邊緣不會是圓滑的一圈
  // 收場的節奏：peel 開始鬆、end 最後一片放手
  const how = FATES[fate], hold = how.hold * mix(1.35, 0.75, heavy), peel = Math.max(hold + 0.35, life * how.peel), end = Math.min(life - 0.9, peel + life * how.span); let t = 0, set = false, low = -9, px = x, py = y, cx = x, cy = y, turned = 0, fell = 0, slid = 0; const slips = [], sway = rnd.sign() * rnd.in(0.25, 0.5) * Math.min(1, reach / 0.12);
  // 全部碰到、彈完之後：記下每個點黏在哪、離最黏的那一片多遠、什麼時候鬆開；排好每一次「拉長 → 忽然鬆開」
  function settle() {
    set = true; let y0 = 9, y1 = -9, mx = 0, my = 0, mass = 0, best = -9; for (const i of ids) { y0 = Math.min(y0, Y[i]); y1 = Math.max(y1, Y[i]); const w = 0.05 + D[i]; mx += X[i] * w; my += Y[i] * w; mass += w; } mx /= mass; my /= mass;
    for (const i of ids) { HI[i] = (Y[i] - y0) / Math.max(1e-4, y1 - y0); AX[i] = X[i]; AY[i] = Y[i]; if (D[i] < 0.2) continue; const v = HI[i] * 0.8 + 0.35 * Math.min(1, D[i] * 1.6) + rnd() * 0.45; if (v > best) { best = v; px = X[i]; py = Y[i]; } } // 最黏的那一小片：偏上面、身體上
    let far = 1e-4; for (const i of ids) far = Math.max(far, Math.hypot(X[i] - px, Y[i] - py)); const bands = 4;
    for (const i of ids) { const gone = clamp(0.62 * Math.hypot(X[i] - px, Y[i] - py) / far + 0.38 * (1 - HI[i])), band = Math.min(bands - 1, Math.floor((1 - gone) * bands)); GRIP[i] = 1 - gone; stuck[i] = D[i] > 0.05 ? 1 : 0; LET[i] = i === undefined ? 0 : peel + (end - peel) * (band / (bands - 1)) ** 1.15 + rnd.in(0, 0.30); } // 一圈一圈鬆，不是一起；同一圈裡也有先有後，邊才不會是直的
    const off = Math.atan2(mx - px, py - my), room = Math.max(0.05, y - 0.02); let at = t + hold, sum = 0; // off：重心偏在最黏那片的哪一邊
    while (at < end && slips.length < 7) { const d = mix(0.045, 0.115, heavy) * rnd.in(0.65, 1.5) * how.slips * (0.75 + 0.5 * reach / 0.2); if (sum + d > room) break; sum += d; slips.push({ at, d, side: rnd.in(-0.12, 0.12) * d, turn: -off * rnd.in(0.10, 0.26) * mix(0.7, 1.1, heavy), snap: rnd.in(0.055, 0.085), pull: rnd.in(0.28, 0.5) }); at += mix(1.0, 0.55, heavy) * rnd.in(0.6, 1.5); }
  }
  // 黏著的點現在該在哪：下面的先被慢慢拉下去、上面的最後才忽然跟上；整片繞著最黏的那一點轉
  function hold1(i) {
    let down = 0, side = 0, a = 0; for (const s of slips) { const w = 1 - HI[i], from = s.at - s.pull * w, p = t <= from ? 0 : t >= s.at + s.snap ? 1 : clamp((t - from) / (s.at + s.snap - from)), k = w > 0.02 ? mix(p * p * p, p * (0.35 + 0.65 * p), w) : p * p; down += s.d * k; side += s.side * k; a += s.turn * k; }
    const ox = AX[i] - px, oy = AY[i] - py, c = Math.cos(a), s = Math.sin(a); return [px + c * ox - s * oy + side, py + s * ox + c * oy - down];
  }
  function sub() {
    t += STEP; const g = 3.0 * STEP * STEP; let any = 0; for (const i of ids) SOFT[i] = hit[i] && set && !stuck[i] ? (t > end ? 0.8 : 0.42) : 1; // 鬆掉的地方比較好拉長
    for (const i of ids) {
      const age = t - WHEN[i]; if (!hit[i] && age >= 0) { hit[i] = 1; QV[i] += 9 * (0.4 + D[i]); } if (hit[i] && !kick[i] && age > 0.045 + 0.05 * D[i]) { kick[i] = 1; QV[i] += 11 * D[i]; } // 後面的肉慢一拍又往前擠
      const free = set && t > LET[i]; if (free && stuck[i]) { stuck[i] = 0; PX[i] -= sway * STEP * (1.2 - HI[i]); PY[i] += 0.10 * STEP; }
      // 貼著幾成：剛撞上連邊緣都壓平，彈回來之後邊緣翹起一圈（還有厚度）
      const rim = mix(-0.15, LIFT[i], smooth(0.05, 0.30, age)), on = hit[i] && !free ? smooth(rim, rim + 0.13, D[i]) : 0; C[i] += (on - C[i]) * (on > C[i] ? 0.30 : 0.10); QV[i] += ((on * 0.82 - Q[i]) * 1900 - 25 * QV[i]) * STEP; Q[i] += QV[i] * STEP;
      if (!hit[i]) Z[i] = -age * vz; else { const lift = free ? T * (0.55 + 0.5 * (1 - GRIP[i])) * (1 + 0.25 * Math.sin(8 * t + 5 * U[i])) + (t > end ? (t - end) * 0.5 : 0) : T * 0.42 * (1 - C[i]); Z[i] += (lift - Z[i]) * (free ? 0.05 : 0.22); }
      const vx = X[i] - PX[i], vy = Y[i] - PY[i], drag = !hit[i] ? 1 : stuck[i] ? 0.80 : free ? 0.990 : 0.86, fall = !hit[i] ? 0 : free ? 1 : stuck[i] ? 0 : set ? 0.55 : 0.1; PX[i] = X[i]; PY[i] = Y[i]; X[i] += vx * drag; Y[i] += vy * drag - g * fall; any += stuck[i];
    }
    for (let r = 0; r < ROUNDS; r++) for (let l = 0; l < m; l++) { // 距離約束：貼著的地方原長變長＝攤開
      const a = links[l * 2], b = links[l * 2 + 1], ex = X[b] - X[a], ey = Y[b] - Y[a], d = Math.sqrt(ex * ex + ey * ey) || 1e-6, open = 0.30 * (Q[a] * loose[a] + Q[b] * loose[b]) * 0.5, want = L0[l] * (1 + open * (0.55 + 1.25 * ALONG[l])), wa = 1 / (0.35 + D[a]), wb = 1 / (0.35 + D[b]), f = K[l] * Math.min(SOFT[a], SOFT[b]) * (d - want) / d / (wa + wb); X[a] += ex * f * wa; Y[a] += ey * f * wa; X[b] -= ex * f * wb; Y[b] -= ey * f * wb;
    }
    if (!set && t > sweep + 0.30) settle(); if (set) for (const i of ids) if (stuck[i]) { const [ax, ay] = hold1(i); X[i] += (ax - X[i]) * 0.34; Y[i] += (ay - Y[i]) * 0.34; } if (set && !any) fell += STEP;
  }
  let left = 0;
  const body = {
    mesh, X, Y, Z, C, Q, NX, NY, T, ids, get t() { return t; }, get fell() { return fell; }, get x() { return cx; }, get y() { return cy; }, get slid() { return slid; }, get low() { return low; }, slips, fate, stuck, HI, reach, flow: [fx, fy], when: WHEN, settled: () => set,
    // 往前走 dt 秒：走幾個固定步，剩的留到下一格
    step(dt) {
      left += Math.min(dt, 0.1); while (left >= STEP) { sub(); left -= STEP; } let mx = 0, my = 0, mass = 0; low = 9; for (const i of ids) { const w = 0.05 + D[i]; mx += X[i] * w; my += Y[i] * w; mass += w; low = Math.min(low, Y[i]); } cx = mx / mass; cy = my / mass; slid = Math.max(slid, y - cy);
      const { nx, ny } = mesh; for (let j = 0, k = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k++) { if (!used[k]) continue; const a = i && used[k - 1] ? k - 1 : k, b = i < nx && used[k + 1] ? k + 1 : k, c = j && used[k - nx - 1] ? k - nx - 1 : k, d = j < ny && used[k + nx + 1] ? k + nx + 1 : k, puff = q => Z[q] + (1 - C[q]) * T * 0.9 * (1 - Math.sqrt(D[q])); // 沒貼著的地方是鼓的：邊往後彎
        const ux = X[b] - X[a], uy = Y[b] - Y[a], vx = X[c] - X[d], vy = Y[c] - Y[d], uz = puff(b) - puff(a), wz = puff(c) - puff(d), det = ux * vy - uy * vx; if (Math.abs(det) < 1e-9) { NX[k] = NY[k] = 0; continue; } NX[k] = clamp((uz * vy - uy * wz) / det, -3, 3); NY[k] = clamp((ux * wz - uz * vx) / det, -3, 3); }
    },
    // 接觸區在高度 h 左右到哪裡（痕寬照這個變）；沒貼著＝null
    span(h) {
      let a = 9, b = -9; for (let l = 0; l < m; l++) { const i = links[l * 2], j = links[l * 2 + 1]; if (C[i] < 0.5 || C[j] < 0.5 || D[i] < 0.08 || D[j] < 0.08 || (Y[i] - h) * (Y[j] - h) > 0) continue; const q = X[i] + (X[j] - X[i]) * (Y[i] === Y[j] ? 0 : (h - Y[i]) / (Y[j] - Y[i])); if (q < a) a = q; if (q > b) b = q; }
      return b > a ? [a, b] : null;
    },
  };
  return body;
}
export { TAU as BODY_TAU };
