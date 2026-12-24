// G8L-211 沙地、雪地走過留下痕跡（使用者 12/24：「玩家在走路的時候，地上可不可以有沙子的痕跡…有沙子的物理運動，參考《原神》《魔物獵人》的沙漠…有沒有便宜的做法」）。
// 做法（業界通行的「痕跡圖」）：以主角為中心、貼著世界格子捲動的一張小圖，只在有人踩下時改那一小塊；記的是坡度、高低、什麼時候踩的。地面著色器多讀一次，用坡度算受光面、背光面，
//   不動地形、不多畫一筆；淡掉用「什麼時候踩的」算，沒有人動就什麼都不改。只在沙地、雪地開；其他地圖連這張圖都不建。
// 原廠對照：Legacy 與 rAthena 都沒有腳印（上游 12/14 之後的 Footprints.js 由官方客戶端轉寫，不能搬）；每個腳印一張貼地的小圖做不出「踩過的地方連成一道溝、兩邊堆起來」，重疊的地方還會越疊越黑（對照圖 g211-weather-touch/samples）。
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)

export const TRAIL = Object.freeze({
  cells: 28, res: 16, // 蓋主角周圍幾格見方、一格幾點：448²、每點 4 個位元組＝0.8 MB
  life: 28, tick: 0.5, turn: 240, // 幾秒填平（風大時鐘走得快，更早填平）、時間記到幾秒、記到第幾個時間就整張往回挪一次
  slope: 0.36, // 坡度存成 8 位元的範圍（每點高低差）
  work: 1400, // 一格最多改幾點（走一步約 900；範圍技那一圈約 9,000，分 7 格做完，反正正在往外推）
  gust: 1.3, // 陣風最大時填平快幾倍（1＋這個）
});
const C = TRAIL.cells, R = TRAIL.res, N = C * R, wrap = v => ((v % N) + N) % N, slotOf = (x, z) => (((z % C) + C) % C) * C + ((x % C) + C) % C;
const bump = (d, w) => { const q = d / w; return Math.exp(-q * q); }, ease = (a, b, x) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
// 不平整的樣子：64² 亂數表內插兩層（-1～1）。邊、深淺都靠它歪一點，不然像壓模印出來的
const DICE = (() => { const d = new Float32Array(4096); let k = 99; for (let i = 0; i < d.length; i++) { k = (Math.imul(k, 1664525) + 1013904223) >>> 0; d[i] = k / 2147483648 - 1; } return d; })();
const grain = (x, z) => { const i = Math.floor(x), j = Math.floor(z), u = x - i, v = z - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v), i0 = i & 63, i1 = (i + 1) & 63, j0 = (j & 63) << 6, j1 = ((j + 1) & 63) << 6; return (DICE[j0 + i0] * (1 - a) + DICE[j0 + i1] * a) * (1 - b) + (DICE[j1 + i0] * (1 - a) + DICE[j1 + i1] * a) * b; };
const rough = (x, z) => 0.65 * grain(x * 3.1, z * 3.1) + 0.35 * grain(x * 7.7 + 9, z * 7.7 + 5);
// 還剩幾成（age 秒）：前四分之一不變，之後慢慢填平。著色器同一個式子
export const left = age => { const u = Math.min(1, Math.max(0, (age / TRAIL.life - 0.25) / 0.75)); return 1 - u * u * (3 - 2 * u); };

// 痕跡圖（沒有 WebGL，node 直接測）。高低：0 平地、-1 最深、1 堆最高
export function createTrail() {
  const T = TRAIL, high = new Float32Array(N * N), when = new Uint8Array(N * N), px = new Uint8Array(N * N * 4), owner = new Int32Array(C * C).fill(-1), last = new Float32Array(C * C), queue = [];
  let clock = 1, base = 0, cx = 0, cz = 0, whole = true, used = 0, swept = 0; for (let i = 0; i < px.length; i += 4) { px[i] = px[i + 1] = px[i + 3] = 128; }
  const code = () => Math.min(255, Math.floor((clock - base) / T.tick)), key = (x, z) => x + z * 4096;
  const inside = (x, z) => Math.abs(x + 0.5 - cx) < C / 2 && Math.abs(z + 0.5 - cz) < C / 2;
  function wipe(slot) { // 這一格清成平地
    const x0 = (slot % C) * R, z0 = Math.floor(slot / C) * R; owner[slot] = -1; used--;
    for (let j = 0; j < R; j++) { const o = (z0 + j) * N + x0; high.fill(0, o, o + R); when.fill(0, o, o + R); for (let i = o * 4; i < (o + R) * 4; i += 4) { px[i] = px[i + 1] = px[i + 3] = 128; px[i + 2] = 0; } }
    return [x0, z0, R, R];
  }
  // 一塊（世界座標，格）裡每一點問 shape(x, z)：回 [這一下壓多深（負）或堆多高（正）, 舊的堆高抹平幾成]。坑只會更深、沙邊只會更高：腳印不會被下一步蓋掉；算完補坡度、排隊上傳
  const got = [0, 0];
  const jobs = [];
  function press(x0, z0, x1, z1, shape) { // 只先記著，step 裡一格做一點
    const X0 = Math.floor(x0 * R), Z0 = Math.floor(z0 * R), X1 = Math.ceil(x1 * R), Z1 = Math.ceil(z1 * R); if (X1 - X0 < N - 2 && Z1 - Z0 < N - 2 && jobs.length < 24) jobs.push({ X0, X1, Z0, Z1, shape, at: Z0 }); // Z0～Z1：整塊；at：做到第幾列
  }
  function work(budget) {
    while (jobs.length && budget > 0) {
      const J = jobs[0], rows = Math.min(J.Z1 - J.at + 1, Math.max(4, Math.ceil(budget / (J.X1 - J.X0 + 1)))); budget -= rows * (J.X1 - J.X0 + 1); if (!strip(J.X0, J.at, J.X1, J.at + rows - 1, J.shape)) { jobs.shift(); continue; } J.at += rows; if (J.at > J.Z1) jobs.shift();
    }
  }
  function strip(X0, Z0, X1, Z1, shape) {
    const now = code();
    for (let z = Math.floor(Z0 / R); z * R <= Z1; z++) for (let x = Math.floor(X0 / R); x * R <= X1; x++) { if (!inside(x, z)) return false; const s = slotOf(x, z); if (owner[s] !== key(x, z)) { if (owner[s] !== -1) queue.push(wipe(s)); owner[s] = key(x, z); used++; } last[s] = clock; }
    for (let j = Z0; j <= Z1; j++) for (let i = X0, o = wrap(j) * N; i <= X1; i++) {
      shape((i + 0.5) / R, (j + 0.5) / R, got); const [t, flat] = got; if (flat <= 0.004 && Math.abs(t) < 0.004) continue; const k = o + wrap(i); let was = high[k] ? high[k] * left((now - when[k]) * T.tick) : 0; if (was > 0) was *= 1 - flat;
      high[k] = Math.max(-1, t < 0 ? Math.min(was, t) : was < 0 ? was + t * 0.35 : Math.min(1, Math.max(was, t))); when[k] = now;
    }
    for (let j = Z0 - 1; j <= Z1 + 1; j++) for (let i = X0 - 1; i <= X1 + 1; i++) {
      const k = wrap(j) * N + wrap(i), a = high[wrap(j) * N + wrap(i + 1)] - high[wrap(j) * N + wrap(i - 1)], b = high[wrap(j + 1) * N + wrap(i)] - high[wrap(j - 1) * N + wrap(i)], o = k * 4;
      px[o] = 128 + Math.max(-127, Math.min(127, Math.round(a * 0.5 / T.slope * 127))); px[o + 1] = 128 + Math.max(-127, Math.min(127, Math.round(b * 0.5 / T.slope * 127))); px[o + 2] = when[k]; px[o + 3] = 128 + Math.round(high[k] * 127);
    }
    queue.push([wrap(X0 - 1), wrap(Z0 - 1), X1 - X0 + 3, Z1 - Z0 + 3]); return true;
  }
  return {
    px, size: N, high, get used() { return used; }, get now() { return (clock - base) / T.tick; }, get center() { return [cx, cz]; },
    // 走一格：dt 秒、風多大（0～1）、主角在哪（世界座標）
    step(dt, gust, x, z) {
      if (!used && !queue.length && !whole && !jobs.length) { clock += dt; if (code() >= T.turn) { base = clock; } } else clock += dt * (1 + T.gust * Math.max(0, gust - 0.35));
      const nx = Math.floor(x) + 0.5, nz = Math.floor(z) + 0.5; if (nx !== cx || nz !== cz) { cx = nx; cz = nz; for (let s = 0; s < owner.length; s++) if (owner[s] !== -1 && !inside(owner[s] % 4096, Math.floor(owner[s] / 4096))) queue.push(wipe(s)); } // 走出範圍的格子清掉，圖捲過去時才不會冒出舊的
      if (jobs.length) work(T.work);
      if (used && clock - swept > 2) { swept = clock; for (let s = 0; s < owner.length; s++) if (owner[s] !== -1 && clock - last[s] > T.life + 1) wipe(s); } // 填平的格子收掉（顯示卡那份已經看不見，不用重傳）
      if (code() >= T.turn) { // 時間快記滿了：整張往回挪（約兩分鐘一次），填平的格子順便收掉
        const shift = Math.floor(code() - T.life / T.tick - 2); base += shift * T.tick; for (let s = 0; s < owner.length; s++) if (owner[s] !== -1 && clock - last[s] > T.life) wipe(s);
        for (let k = 0; k < when.length; k++) { when[k] = Math.max(0, when[k] - shift); px[k * 4 + 2] = when[k]; } whole = true;
      }
    },
    // 走過一段（ax, az）→（bx, bz）：一道寬而淺的溝、兩側鬆鬆堆起來；再踩一個腳印（side：離中線幾格，正負＝左右腳）。size：身體多寬
    walk(ax, az, bx, bz, size, side) {
      const dx = bx - ax, dz = bz - az, n = Math.hypot(dx, dz) || 1, fx = dx / n, fz = dz / n, far = 0.62 * size, px0 = bx - fz * side, pz0 = bz + fx * side, l = 0.17 * size, b = 0.085 * size;
      press(Math.min(ax, bx) - far, Math.min(az, bz) - far, Math.max(ax, bx) + far, Math.max(az, bz) + far, (x, z, out) => {
        const u = (x - ax) * fx + (z - az) * fz, side_ = (z - az) * fx - (x - ax) * fz, k = rough(x, z), d = Math.abs(side_ + 0.05 * k) / size, end = ease(-0.22, 0.05, u) * (1 - ease(n - 0.02, n + 0.2, u));
        out[1] = end * (1 - ease(0.22, 0.42, d)); out[0] = end * (d < 0.3 ? -0.36 * (1 - ease(0.1, 0.3, d)) * (1 + 0.35 * k) : (0.2 + 0.13 * k) * bump(d - 0.39, 0.07));
        const p = (x - px0) * fx + (z - pz0) * fz, q = (z - pz0) * fx - (x - px0) * fz, foot = Math.hypot(p / l, q / (b * (1 + 0.25 * Math.sin(p / l * 2.2)))) + 0.12 * k;
        if (foot < 1.05) { out[0] = Math.min(out[0], -0.72 * (1 - 0.4 * ease(0.2, 1.05, foot)) - 0.08); out[1] = 1; } else if (foot < 1.7) { const e = bump(foot - 1.32, 0.2) * (0.55 - 0.35 * p / l); if (e > 0.05) out[0] = Math.max(out[0] * 0.4, e * 0.6); }
      });
    },
    // 被擊退：兩道拖痕，盡頭推出一小堆
    drag(ax, az, bx, bz, size) {
      const dx = bx - ax, dz = bz - az, n = Math.hypot(dx, dz) || 1, fx = dx / n, fz = dz / n, far = 0.55 * size;
      press(Math.min(ax, bx) - far, Math.min(az, bz) - far, Math.max(ax, bx) + far, Math.max(az, bz) + far, (x, z, out) => {
        const u = (x - ax) * fx + (z - az) * fz, k = rough(x, z), q = ((z - az) * fx - (x - ax) * fz + 0.03 * k) / size, end = ease(-0.12, 0.04, u) * (1 - ease(n - 0.04, n + 0.08, u)), t = Math.min(Math.abs(q - 0.13), Math.abs(q + 0.13));
        out[1] = end * (1 - ease(0.25, 0.4, Math.abs(q))); out[0] = end * (t < 0.1 ? -0.85 * (1 - ease(0.02, 0.1, t)) * (1 + 0.3 * k) : (0.28 + 0.2 * k) * bump(Math.abs(q) - 0.3, 0.06));
        const heap = bump(Math.hypot(u - n - 0.13, q * size * 0.7), 0.13) * (0.4 + 0.2 * k); if (heap > 0.05) out[0] = Math.max(out[0], heap);
      });
    },
    // 倒地：一個淺坑，邊上鬆鬆堆一圈
    pit(x0, z0, r) {
      const far = r * 1.75; press(x0 - far, z0 - far, x0 + far, z0 + far, (x, z, out) => {
        const k = rough(x, z), d = Math.hypot(x - x0, (z - z0) * 1.12) / r + 0.16 * k; out[1] = 1 - ease(0.9, 1.4, d);
        out[0] = d < 1 ? -0.66 * (1 - ease(0.25, 1, d)) * (1 + 0.3 * k) : (0.34 + 0.24 * k) * bump(d - 1.17, 0.16);
      });
    },
    // 範圍技：往外推出一圈沙浪：外緣一道沙脊（有高有低、有缺口），裡面刮平、留幾道往外刮的紋
    ring(x0, z0, r) {
      const far = Math.min(C / 2 - 1.2, r + 0.55); press(x0 - far, z0 - far, x0 + far, z0 + far, (x, z, out) => {
        const dx = x - x0, dz = z - z0, d = Math.hypot(dx, dz), a = Math.atan2(dz, dx), k = rough(x, z), e = r * (1 + 0.07 * grain(a * 1.9 + 7, 3.3)) + 0.06 * k, ridge = 0.42 + 0.3 * grain(a * 2.3 + 20, 8.1) + 0.16 * k;
        out[1] = 0.8 * (1 - ease(e - 0.05, e + 0.25, d)); const scrape = Math.max(0, grain(a * 6.5 + 40, d * 1.6 + k * 0.4) - 0.1) * ease(0.35, 0.75, d / e) * (1 - ease(0.8, 0.98, d / e));
        out[0] = d > e - 0.16 ? Math.max(0, ridge) * bump(d - e, d < e ? 0.12 : 0.17) : -0.3 * bump(d - e + 0.36, 0.2) * (0.7 + 0.5 * k) - 0.2 * scrape;
      });
    },
    // 打架：腳下蹭亂一小塊（轉個角度的半個腳印，前面推起一點沙）
    scuff(x0, z0, a, size) {
      const fx = Math.cos(a), fz = Math.sin(a), far = 0.42 * size; press(x0 - far, z0 - far, x0 + far, z0 + far, (x, z, out) => {
        const k = rough(x, z), p = (x - x0) * fx + (z - z0) * fz, q = (z - z0) * fx - (x - x0) * fz + p * p * 0.8, d = Math.hypot(p / (0.22 * size), q / (0.09 * size)) + 0.18 * k; out[1] = 1 - ease(0.8, 1.5, d);
        out[0] = d < 1 ? -0.55 * (1 - ease(0.1, 1, d)) - 0.06 : (0.3 + 0.2 * k) * bump(Math.hypot((p - 0.24 * size) / 1.2, q), 0.09 * size);
      });
    },
    clear() { for (let s = 0; s < owner.length; s++) if (owner[s] !== -1) wipe(s); queue.length = jobs.length = 0; whole = true; },
    // 要上傳的：整張（'all'）或一塊塊 [x, z, 寬, 高]（會跨過邊）；拿走就清空
    take() { if (whole) { whole = false; queue.length = 0; return 'all'; } return queue.length ? queue.splice(0) : null; },
  };
}

// 地面著色器多的那一段（odin-gfx-glsl.mjs injectGround；?touch=new 才有）。uG211Tr＝(1／蓋幾格, 現在是第幾個時間, 濃度（0＝整段不做）, 一個時間幾成壽命)、uG211TrC＝(範圍中心 x, z, 光往哪邊 x, z)
export const TRAIL_GLSL = [
  'uniform sampler2D uG211Trail; uniform vec4 uG211Tr; uniform vec4 uG211TrC;',
  'vec3 g211Trail(vec3 c, vec2 xz) {',
  '  vec2 e = abs(xz - uG211TrC.xy); float in_ = 1.0 - smoothstep(' + (C / 2 - 2).toFixed(1) + ', ' + (C / 2 - 1).toFixed(1) + ', max(e.x, e.y)); if (in_ <= 0.0) return c;',
  '  vec4 t = texture(uG211Trail, xz * uG211Tr.x); float u = clamp(((uG211Tr.y - t.b * 255.0) * uG211Tr.w - 0.25) / 0.75, 0.0, 1.0), k = in_ * uG211Tr.z * (1.0 - u * u * (3.0 - 2.0 * u)); vec2 s = (t.rg * 255.0 - 128.0) / 127.0; float h = (t.a * 255.0 - 128.0) / 127.0;',
  '  float l = clamp(-dot(s, uG211TrC.zw), -1.0, 1.0); return c * (1.0 + k * (l > 0.0 ? 0.42 * l : 0.62 * l) + k * (h < 0.0 ? 0.42 * h : 0.1 * h)); // 受光面亮、背光面暗；坑底再暗一點、沙邊亮一點',
  '}',
].join(NL);

// 貼圖那一半：踩過的那幾塊在畫地面之前上傳（畫過才改會切斷正在畫的那一趟，PERF-RULES）
export function installTrail({ gl, unit }) {
  const trail = createTrail(); let tex = null;
  const send = () => {
    const list = trail.take(); if (!list && tex) return; gl.activeTexture(gl.TEXTURE0 + unit);
    if (!tex) { tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, trail.px); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_2D, k, v); trail.take(); return; }
    gl.bindTexture(gl.TEXTURE_2D, tex); if (list === 'all') { gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, trail.px); return; }
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, N);
    for (const [x, z, w, h] of list) for (const [x1, w1] of x + w > N ? [[x, N - x], [0, x + w - N]] : [[x, w]]) for (const [z1, h1] of z + h > N ? [[z, N - z], [0, z + h - N]] : [[z, h]]) gl.texSubImage2D(gl.TEXTURE_2D, 0, x1, z1, w1, h1, gl.RGBA, gl.UNSIGNED_BYTE, trail.px, (z1 * N + x1) * 4);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
  };
  return {
    trail, get tex() { return tex; },
    // 這一格畫地面之前：上傳、把圖綁上去。回 false＝還沒有痕跡（著色器那段不做）
    ready() { if (!trail.used && !tex) return false; send(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.activeTexture(gl.TEXTURE0); return trail.used > 0; },
    free() { trail.clear(); if (tex) gl.deleteTexture(tex); tex = null; },
    lost() { tex = null; }, // 換了新的 WebGL 環境：下一格重建、整張重傳
  };
}
