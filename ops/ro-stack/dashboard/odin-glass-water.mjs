// G8L-211 真實水珠玻璃（R7，2026-12-23 使用者「真實水珠玻璃要提前」）：玻璃上的水怎麼動。只有算式、沒有 WebGL（畫的在 odin-glass-water-gl.mjs），node 測試直接驗。
// 取代 Heartfelt 的格子水滴場（每顆是格子裡的一個圓，沒有形狀、不會真的併大）。單位：畫布的長邊＝1（直式高＝1、橫式寬＝1，水滴在手機上一樣大），y 往上；size＝[寬, 高]。
// 一顆顆真的水滴（最多 WATER.cap 顆）：雨打上來 → 碰到就併（體積相加）→ 大到掛不住才往下滑、走走停停、吃掉路上的、身後留一串小的 → 滑出畫面。
// 借鏡來源：重力、黏住與合併的規則照 "RainEffect"（Lucas Bebber, © Codrops 2015；使用者 12/08 取得授權，同 odin-glass-glsl.mjs 檔頭）raindrops.js；手感數字照中控 12/22 樣片（使用者核准）。
// 原廠（rAthena／roBrowser）的雨是世界裡的粒子（RainWeather.js），沒有玻璃上的水。
// 滿玻璃的細水珠不在這裡：位置由顯示卡用編號算（不佔記憶體）；這裡只給它們一張「哪裡剛被滑過」的小圖（trail）。
export const WATER = Object.freeze({
  cap: 440, rate: 46, area: 0.46, // 最多幾顆、中雨每秒打上幾顆（直式手機的面積 0.46 的量，越大越多）
  born: [0.0026, 0.0105], max: 0.0185, // 新雨滴半徑（起點、加多少；三次方＝大的很少）、最大半徑
  hang: [0.0098, 0.0035], slip: 0.0062, pull: 46, // 掛得住的半徑（起點、每顆多撐多少）、滑起來以後小於這個就停、越大滑越快
  trail: [144, 312], trailS: [11, 7], // 滑過的路徑圖幾格（短邊、長邊）、幾秒長滿（沒雨、中雨）
  joinS: 14, bend: 1.3, // 併大、挪位置的動畫（每秒追上幾成的速度）：不是一下子跳過去；剛併過的形狀幾秒慢慢收圓
  push: 0.02, // 手指每擦過多長，兩側各推出一顆（12/24 減半：使用者「擦雨水越擦越多」）
  wind: [0.55, 1.05, 0.8], // 迎面風（使用者 12/24「一直有風在吹鏡頭，中間乾淨，雨水往四周跑」）：離畫面中央多遠（0 正中、1 畫面邊）以內沒有水、多遠以外照常；第三個：手指按在這以內＝轉鏡頭
  sag: 0.34, // 大顆的水往下墜：停著也是上窄下寬的水滴形
});
const clamp01 = x => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const fromMiddle = (u, v) => Math.hypot(u * 2 - 1, v * 2 - 1); // 離畫面中央多遠：0 正中、1 上下左右的邊（照畫面的長寬成橢圓）
export const rim = (u, v, wind = 1) => 1 - wind * (1 - smooth(WATER.wind[0], WATER.wind[1], fromMiddle(u, v))); // 那裡留幾成的水（BEAD_VS 同一個式子）
// 著色器用的同一條線：ndc（-1～1）→ 那裡留幾成的天氣（使用者 12/24「中間空白，效果集中在四周」；只有玻璃，空中的雨照下）
export const RIM_GLSL = `float g211Rim(vec2 ndc) { return smoothstep(${WATER.wind[0].toFixed(2)}, ${WATER.wind[1].toFixed(2)}, length(ndc)); }`;
const CELL = 0.04; // 找鄰居的格子：比最大的兩顆相碰還大（0.0185 × 2 × 0.86）

export function createWater({ seed = 7, cap = WATER.cap } = {}) {
  let n = 0, now = 0, wasLeft = -1, trail = null, dirty = false, live = false, owed = 0, due = 0, turn = 0, pushed = 0;
  const dice = seed0 => { let k = seed0 >>> 0; return () => (k = (Math.imul(k, 1664525) + 1013904223) >>> 0) / 4294967296; }, rnd = dice(seed), sky = dice(seed + 77), // sky：雨落在哪裡另外擲骰子，手指擦不擦、哪顆滑走都不影響
    A = () => new Float32Array(cap);
  // kx ky 剛併過的長軸（往另一顆的方向，慢慢收圓）；x y 位置、r 半徑、v 往下的速度；z 畫出來的半徑、ox oy 畫出來的位置差（併大時慢慢追上）；id 亂數（形狀）、w 相位、hold 多撐多少、run 上次留下小水滴後滑了多遠；awake＝要找鄰居、calm＝停好了（這一步不用算）、told＝這一格的資料已經寫好、gone＝被吃掉了
  const x = A(), y = A(), r = A(), v = A(), z = A(), ox = A(), oy = A(), id = A(), w = A(), hold = A(), run = A(), kx = A(), ky = A(), lean = A(), awake = new Uint8Array(cap), calm = new Uint8Array(cap), told = new Uint8Array(cap), gone = new Uint8Array(cap), next = new Int16Array(cap);
  let head = new Int16Array(0), cols = 0, rows = 0;
  function add(px, py, pr, grown = 0.3, stay = rnd(), roll = rnd) { // grown：一出現就畫幾成大
    if (n >= cap) return -1;
    x[n] = px; y[n] = py; r[n] = pr; v[n] = 0; z[n] = pr * grown; ox[n] = oy[n] = 0; id[n] = roll(); w[n] = roll() * 9; hold[n] = stay; run[n] = kx[n] = ky[n] = lean[n] = 0; awake[n] = 1; calm[n] = told[n] = gone[n] = 0; return n++;
  }
  function drop(i) { n--; if (i !== n) for (const a of [x, y, r, v, z, ox, oy, id, w, hold, run, kx, ky, lean, awake, calm, gone]) a[i] = a[n]; told[i] = 0; }
  // 雨滴落在哪裡疏密不均：玻璃上有些地方比較吃水（慢慢換）。回 0～1
  const patch = (px, py) => 0.5 + 0.5 * Math.sin(px * 17 + 1.3 * Math.sin(py * 9 + now * 0.05) + now * 0.03) * Math.sin(py * 13 + 1.7 * Math.sin(px * 11 - now * 0.04));
  function wiped(px, py, pr, [sx, sy]) { // 滑過的地方：細水珠、霧被帶走
    const [W, H] = trail.size, x0 = Math.max(0, Math.floor((px - pr) / sx * W)), x1 = Math.min(W - 1, Math.floor((px + pr) / sx * W)), y0 = Math.max(0, Math.floor((py - pr) / sy * H)), y1 = Math.min(H - 1, Math.floor((py + pr) / sy * H));
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
      const dx = (i + 0.5) / W * sx - px, dy = (j + 0.5) / H * sy - py, d2 = (dx * dx + dy * dy) / (pr * pr); if (d2 >= 1) continue;
      const k = d2 < 0.44 ? 255 : 255 * Math.min(1, (1 - Math.sqrt(d2)) * 3), m = j * W + i; if (k > trail.at[m]) { trail.at[m] = k; dirty = live = true; }
    }
  }
  function fade(four, by) { // 每格減 by、到 0 為止；一次算四格（每個位元組各自減，不借位）
    const H = 0x80808080 | 0, Y = Math.imul(by, 0x01010101); let any = 0;
    for (let i = 0; i < four.length; i++) { const v = four[i] | 0; if (v === 0) continue; const h = v & H, t = ((v | H) - Y) | 0, out = t & Math.imul((h | (t & H)) >>> 7, 255) & (0x7f7f7f7f | h); four[i] = out; any |= out; }
    live = any !== 0;
  }
  function meet([sx, sy]) { // 碰到就併：大的吃小的，體積相加、位置照體積平均；只有動的、剛出現的、剛變大的要找
    const c = Math.ceil(sx / CELL) + 2, q = Math.ceil((sy + 0.1) / CELL) + 2; if (c !== cols || q !== rows) { cols = c; rows = q; head = new Int16Array(c * q); }
    head.fill(-1); const cellOf = i => Math.min(rows - 1, Math.max(0, Math.floor(y[i] / CELL) + 1)) * cols + Math.min(cols - 1, Math.max(0, Math.floor(x[i] / CELL) + 1));
    for (let i = 0; i < n; i++) { const k = cellOf(i); next[i] = head[k]; head[k] = i; }
    for (let i = 0; i < n; i++) {
      if (!awake[i] || gone[i] || r[i] === 0) continue; awake[i] = v[i] > 0.004 ? 1 : 0; const k = cellOf(i);
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) for (let j = head[k + b * cols + a] ?? -1; j >= 0; j = next[j]) {
        if (j === i || gone[j] || gone[i] || r[j] === 0) continue; const dx = x[j] - x[i], dy = y[j] - y[i], near = (r[i] + r[j]) * 0.86; if (dx * dx + dy * dy >= near * near) continue;
        const [big, small] = r[i] >= r[j] ? [i, j] : [j, i], B = r[big] ** 3, M = r[small] ** 3, k1 = M / (B + M), mx = (x[small] - x[big]) * k1, my = (y[small] - y[big]) * k1;
        x[big] += mx; y[big] += my; ox[big] -= mx; oy[big] -= my; r[big] = Math.min(WATER.max, Math.cbrt(B + M)); v[big] = Math.max(v[big], v[small]); gone[small] = awake[big] = 1; calm[big] = told[big] = 0;
        const far = Math.hypot(dx, dy) || 1, amount = Math.min(0.5, 0.9 * r[small] / r[big]), flip = big === i ? 1 : -1; kx[big] = kx[big] * 0.5 + flip * dx / far * amount; ky[big] = ky[big] * 0.5 + flip * dy / far * amount;
      }
    }
    for (let i = n - 1; i >= 0; i--) if (gone[i]) drop(i);
  }
  function spare() { // 挑一顆小的、停著的讓它乾掉（縮小、消失）
    let least = -1; for (let k = 0; k < 8; k++) { const i = Math.floor(rnd() * n); if (r[i] > 0 && v[i] < 0.004 && (least < 0 || r[i] < r[least])) least = i; }
    if (least >= 0) r[least] = calm[least] = told[least] = 0;
  }
  function tick(dt, rain, size, slant, share, dry, wind) {
    const [sx, sy] = size, most = cap * share * (1 - 0.4 * wind) - 24; now += dt; owed += rain * share * WATER.rate * dt * sx * sy / WATER.area; if (n > most + 24) spare(); // 水要少一點（玻璃調淡）：一顆顆乾到那個數
    for (; owed >= 1; owed--) {
      if (n > most) spare(); // 滿了：位子讓給新雨滴（不然滿了以後整片雨就凍住）
      let px = sky() * sx, py = sky() * sy * 1.02; if (patch(px, py) < sky() * 0.8) { px = sky() * sx; py = sky() * sy * 1.02; }
      const pr = WATER.born[0] + WATER.born[1] * sky() ** 3, stay = sky(); if (dry?.(px / sx, py / sy) || (px * 9173) % 1 > 0.06 + 0.94 * rim(px / sx, py / sy, wind)) { sky(); sky(); continue; } // 剛擦乾淨的地方先不落雨；迎面風：中間只偶爾落一顆，馬上被吹到旁邊（骰子照擲：其他地方的雨不變）
      add(px, py, pr, 0.3, stay, sky);
    }
    const chase = 1 - Math.exp(-dt * WATER.joinS), left = 1 - chase, round = Math.exp(-dt / WATER.bend), m = n; // m：這一步才留下的小水滴下一步才動
    for (let i = m - 1; i >= 0; i--) {
      if (calm[i]) continue;
      z[i] += (r[i] - z[i]) * chase; ox[i] *= left; oy[i] *= left; kx[i] *= round; ky[i] *= round; if (r[i] === 0) { if (z[i] < 0.0006) gone[i] = 1; continue; }
      const blow = 1 - rim(x[i] / sx, y[i] / sy, wind), hx = x[i] * 2 / sx - 1, hy = y[i] * 2 / sy - 1, far = Math.hypot(hx, hy) || 1;
      if (blow > 0.1) { const go = blow * (0.03 + 0.12 * far) * dt; x[i] += (hx / far) * go; y[i] += (hy / far) * go; awake[i] = 1; } // 風把中間的水往外推，推到風弱的地方才停
      if (!(r[i] > WATER.hang[0] + WATER.hang[1] * hold[i] || v[i] > 0.02)) { v[i] *= 0.8; if (blow <= 0.1 && v[i] < 1e-4 && Math.abs(r[i] - z[i]) < 2e-5 && Math.abs(kx[i]) + Math.abs(ky[i]) < 0.01) { v[i] = kx[i] = ky[i] = 0; calm[i] = 1; } continue; }
      const slip = 0.5 + 0.5 * Math.sin(now * (1.3 + id[i] * 2) + id[i] * 40) + 0.35 * Math.sin(now * 5.3 + id[i] * 90); // 走走停停
      v[i] += (Math.max(0, (r[i] - WATER.slip) * WATER.pull * Math.max(0.05, slip)) - v[i]) * Math.min(1, dt * 5);
      lean[i] += ((hx < 0 ? -1 : 1) * wind * (0.3 + 1.5 * blow) - lean[i]) * Math.min(1, dt * 4); // 往下流的同時往兩邊偏：從上面流下來的繞過中間
      const dy = v[i] * dt * (1 - 0.6 * blow); y[i] -= dy; x[i] += lean[i] * dy + Math.sin(y[i] * 34 + w[i]) * dy * 0.22 + Math.sin(y[i] * 91 + w[i] * 3) * dy * 0.12 + slant * dy; run[i] += dy; awake[i] = 1;
      if (v[i] > 0.004) wiped(x[i], y[i] + r[i] * 0.5, r[i] * 1.2, size);
      if (run[i] > 0.012 + 0.02 * rnd() && r[i] > 0.006) { run[i] = 0; const k = r[i] * (0.16 + 0.22 * rnd()); if (add(x[i] + (rnd() - 0.5) * r[i] * 0.7, y[i] + r[i] * 1.6, k, 0.6, 1) >= 0) r[i] = Math.cbrt(r[i] ** 3 - k ** 3 * 1.6); }
      if (y[i] < -0.05) gone[i] = 1;
    }
    turn = (turn + 1) % 48; for (let i = turn; i < n; i += 48) if (r[i] > 0.0032) wiped(x[i], y[i], r[i] * 1.3, size); // 大水滴四周的細水珠與水氣被它吸走（輪流蓋，一秒內每顆都蓋到）
    meet(size);
  }
  function mapFor([sx, sy]) { const [a, b] = WATER.trail, size = sx > sy ? [b, a] : [a, b]; if (!trail || trail.size[0] !== size[0]) { trail = { size, at: new Uint8Array(size[0] * size[1]) }; dirty = true; } }
  return {
    get n() { return n; }, get trail() { return trail; }, get clock() { return now; }, add, mark: wiped, // mark：別的水（手指推開的大水滴）流過也擦出乾淨的路
    // 一開始就濕（登入時正在下雨、回到風景）：直接擺好一片，不等它慢慢長
    fill(k, size, paths = 6, wind = 0) { // paths：先擺幾道滑過的路
      mapFor(size); n = 0; const many = clamp01(k) * size[0] * size[1] / WATER.area;
      for (let i = Math.round(300 * many); i > 0; i--) { let px = rnd() * size[0], py = rnd() * size[1]; if (patch(px, py) < rnd() * 0.8) { px = rnd() * size[0]; py = rnd() * size[1]; } if (rnd() < rim(px / size[0], py / size[1], wind)) add(px, py, 0.003 + 0.0095 * rnd() ** 3.2, 1); }
      for (let i = Math.round(paths * many); i > 0; i--) { // 幾道剛滑過的路：上面乾淨、留幾顆小的，最下面是那顆大水滴
        const R = 0.0105 + 0.005 * rnd(), ww = rnd() * 9, end = (0.1 + 0.7 * rnd()) * size[1], top = Math.min(size[1], end + (0.15 + 0.35 * rnd()) * size[1]); let px = (0.04 + 0.92 * rnd()) * size[0], py = top, run1 = 0; if (wind > 0.5) px = (px < size[0] / 2 ? 0.03 + 0.2 * rnd() : 0.77 + 0.2 * rnd()) * size[0]; // 有風：只在兩側
        for (; py > end; py -= R * 0.4) { px += (Math.sin(py * 34 + ww) * 0.22 + Math.sin(py * 91 + ww * 3) * 0.12) * R * 0.4; wiped(px, py, R * 1.2, size); for (let j = n - 1; j >= 0; j--) if (Math.hypot(x[j] - px, y[j] - py) < R + r[j]) drop(j); if ((run1 += R * 0.4) > 0.03 + 0.04 * rnd()) { run1 = 0; add(px + (rnd() - 0.5) * R * 0.7, py + R * 2.2, R * (0.16 + 0.2 * rnd()), 1, 1); } }
        add(px, end, R, 1, 0);
      }
      meet(size);
    },
    // 走 dt 秒：rain 雨量（0＝只剩掛著的）、slant 斜流（畫面每往下 1 往右多少）、share 水有幾成（玻璃調淡＝少一點水）。停很久（讓開、切走）最多補 2 秒，其餘直接當長滿
    step(dt, size, { rain = 0, slant = 0, share = 1, dry = null, wind = 0 } = {}) { // dry(u, v)：這一點剛擦乾淨，雨先不落；wind：迎面風多強（0～1）
      mapFor(size); const all = Math.min(2, Math.max(0, dt)); for (let left = all; left > 1e-6; left -= 1 / 30) tick(Math.min(1 / 30, left), rain, size, slant, share, dry, wind);
      if (!live) return; due += 255 * dt / (WATER.trailS[0] + (WATER.trailS[1] - WATER.trailS[0]) * clamp01(rain));
      for (let by = Math.floor(due); by >= 2; by = Math.floor(due)) { by = Math.min(by, 120); due -= by; live = false; dirty = true; fade(new Uint32Array(trail.at.buffer), by); }
    },
    // 手指擦過 (ax, ay)→(bx, by)（uv，y 往上）、半徑 R：蓋到的水滴拿掉；濕的時候把水推到兩側，聚成一顆顆水滴——下緣多又大、上緣少又小（重力），之後照常併大往下流
    wipe(ax, ay, bx, by, R, [sx, sy], soak = 0) {
      const dx = (bx - ax) * sx, dy = (by - ay) * sy, L2 = dx * dx + dy * dy, L = Math.sqrt(L2);
      for (let i = n - 1; i >= 0; i--) { const px = x[i] - ax * sx, py = y[i] - ay * sy, t = L2 > 0 ? clamp01((px * dx + py * dy) / L2) : 0; if (Math.hypot(px - t * dx, py - t * dy) < R * 1.05 + r[i] * 0.5) drop(i); }
      if (!(soak > 0.2 && L > 0)) return;
      for (pushed += L; pushed > WATER.push; pushed -= WATER.push) for (const side of [1, -1]) {
        const ux = -dy / L * side, uy = dx / L * side, f = 1 - Math.min(1, (pushed - WATER.push) / L); if (rnd() > (uy < -0.3 ? 0.95 : uy > 0.3 ? 0.3 : 0.6)) continue;
        add(ax * sx + dx * f + ux * R * (1.15 + 0.35 * rnd()), ay * sy + dy * f + uy * R * (1.15 + 0.35 * rnd()), uy > 0.3 ? 0.0021 + 0.0014 * rnd() : 0.0030 + 0.0040 * rnd() ** 1.5, 0.3);
      }
    },
    clear() { n = 0; owed = 0; live = false; dirty = Boolean(trail); trail?.at.fill(0); },
    // 給顯示卡的資料：第一列 x y 半徑 拉長、第二列 亂數 濃度 斜 速度、第三列 剛併過的長軸；回傳幾顆。left＝還剩幾成濕（雨停後 1→0：一顆顆錯開縮小、乾掉）
    pack(out, width, slant = 0, left = 1) {
      if (left !== wasLeft) { told.fill(0); wasLeft = left; }
      for (let i = 0; i < n; i++) { if (told[i]) continue; told[i] = calm[i]; const a = i * 4, b = a + width * 4, c = b + width * 4, e = Math.max(Math.min(0.55, v[i] * 2.6), WATER.sag * (0.35 + 0.65 * id[i]) * clamp01((z[i] - 0.0045) / 0.007)), k = left >= 1 ? 1 : clamp01((left * 1.2 - id[i] * 0.9) / 0.3); out[a] = x[i] + ox[i]; out[a + 1] = y[i] + oy[i]; out[a + 2] = z[i] * k; out[a + 3] = e + 0.06; out[b] = id[i]; out[b + 1] = 1; out[b + 2] = -(slant + lean[i]) * Math.min(1, v[i] * 10); out[b + 3] = v[i]; out[c] = kx[i]; out[c + 1] = ky[i]; out[c + 2] = out[c + 3] = 0; }
      return n;
    },
    take() { if (!dirty) return null; dirty = false; return trail; }, again() { dirty = Boolean(trail); told.fill(0); }, // 有變才上傳；換了 WebGL 環境整張重傳
    list: () => Array.from({ length: n }, (_, i) => ({ x: x[i], y: y[i], r: r[i], v: v[i] })), // 測試、診斷
  };
}
