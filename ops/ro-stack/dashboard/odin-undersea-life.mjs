// G8L-211 海底洞窟的生物：誰、什麼時候、從哪裡游過去。純計算（不碰畫面），天上那隻和地上的影子讀同一份數字（frame 寫進 out）。
// 業界做法：固定幾隻輪流用、走完一趟空一陣子（Abzû 的魚群、Subnautica 的遠景大型生物），不是每隻都有自己的腦袋；這裡同時最多兩隻。
// 高塔閃避：派之前先把整趟走一遍，路上有東西比牠高就換一條路或游高一點，都不行就這次不派（plan）。
const smooth = x => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c); };
// 三層樓的數字寫成 [淺, 中, 深]，中間照比例混（depth 0～1）；一格可以是一個數或一串數
export function mixDepth(list, depth) {
  const x = depth * (list.length - 1), i = Math.min(list.length - 2, Math.floor(x)), f = x - i, m = (p, q) => p + (q - p) * f;
  return Array.isArray(list[0]) ? list[0].map((_, k) => m(list[i][k], list[i + 1][k])) : m(list[i], list[i + 1]);
}
// c 剪影圖第幾格（8＝用算式畫）、L 身長（格）、v 每秒幾格（vs：三層各自的）、h 離地多高、wb 翅膀從離中線多遠開始、A 拍翼多大、T 幾秒拍一下、wag 尾巴甩多少、tw 幾秒甩一下、n 網格、bend 身體最多彎多少、soft 影子邊多軟、
// many 一群幾條、life 前後各游幾秒、dark 影子加深幾倍（高的會變淡）、near 遠近濃淡的倍率、glow 自己發多亮（有就沒有影子）、jet 一下一下噴、far 離主角幾格經過
const jelly = { c: 5, L: 2.6, v: 0.10, h: [5.5, 8], wb: 0.5, A: 0, T: 3.2, wag: 0, tw: 5, n: [24, 24], bend: 0, soft: 0.16, life: 20 }, school = { c: 6, L: 5.6, v: 1.15, h: [6.5, 9], wb: 0.5, A: 0, T: 5, wag: 0, tw: 5, n: [8, 2], many: 54, bend: 0.5, soft: 0.5 };
export const KIND = Object.freeze({
  manta: { c: 0, L: 5.4, v: 1.25, h: [8, 11], wb: 0.07, A: 1.35, T: 3.4, wag: 0.05, tw: 6.8, n: [14, 28], bend: 0.16, soft: 0.05 },
  turtle: { c: 1, L: 2.6, v: 0.85, h: [6.5, 9], wb: 0.17, A: 2.6, T: 3.0, wag: 0, tw: 5, n: [12, 20], bend: 0.05, soft: 0.08 },
  shark: { c: 2, L: 3.8, v: 1.35, h: [7.5, 10], wb: 0.5, A: 0, T: 3, wag: 0.075, tw: 1.7, n: [20, 6], bend: 0.30, soft: 0.07 },
  whale: { c: 3, L: 18.3, v: 1.3, vs: [1, 1, 1.3], h: [26, 32], wb: 0.5, A: 0, T: 8, wag: 0, tw: 8, n: [20, 8], bend: 0.10, soft: 0.48, near: 0.42, life: 21, dark: 2.05 }, // 三層都有；影子大、邊最軟、游得慢，才不會像突然關燈
  jelly, school,
  medusa: { ...jelly, L: 2.4, h: [2.6, 5], T: 4.2, life: 8, glow: 0.55 }, lantern: { ...school, L: 4.6, v: 0.75, h: [2.8, 5.5], many: 30, life: 8, glow: 1.25 }, // 6 樓：沒有上面的光，靠自己很弱的藍光
  squid: { c: 7, L: 2.2, v: 0.75, h: [2.6, 5], wb: 0.07, A: 0.5, T: 3.8, wag: 0.02, tw: 3.8, n: [16, 12], bend: 0.12, soft: 0.1, life: 8, glow: 1.1, jet: 1 },
  angler: { c: 8, L: 2.3, v: 0.07, h: [1.6, 3.6], wb: 0.5, A: 0, T: 9, wag: 0, tw: 9, n: [1, 1], bend: 0, soft: 0.1, life: 10, glow: 0.9, far: [8, 12] },
});
// 4、5、6 樓各有誰、隔幾秒安排一次、最長一趟幾秒
export const WHO = Object.freeze([{ list: ['manta', 'turtle', 'school', 'jelly'], gap: [9, 20], stay: 41 }, { list: ['shark', 'school', 'manta', 'jelly'], gap: [14, 28], stay: 41 }, { list: ['medusa', 'lantern', 'squid', 'medusa', 'lantern', 'squid', 'angler'], gap: [20, 35], stay: 21 }]);
export const LIFE = Object.freeze({ slots: 3, most: 2, whale: [50, 110], first: [3, 8], tries: 8, again: 4, room: 4 }); // whale：抹香鯨游走後幾秒再來；tries：找幾條路；again：都不行幾秒後再試；room：為了越過高塔最多比平常高幾格

// 每 cell×cell 格最高的東西有多高（格，往上是正）。vertices：合併後的模型頂點（一點 stride 個數，前三個是世界座標，往上是負）；ground(x, z)＝地面多高
export function roofGrid({ width, height, vertices = null, stride = 9, ground = () => 0, cell = 4 }) {
  const w = Math.ceil(width / cell), h = Math.ceil(height / cell), peak = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) peak[j * w + i] = ground(Math.min(width - 1, i * cell + cell / 2), Math.min(height - 1, j * cell + cell / 2));
  if (vertices) for (let o = 0; o + 2 < vertices.length; o += stride) { const i = Math.floor(vertices[o] / cell), j = Math.floor(vertices[o + 2] / cell); if (i >= 0 && j >= 0 && i < w && j < h && -vertices[o + 1] > peak[j * w + i]) peak[j * w + i] = -vertices[o + 1]; }
  // (x, z) 方圓 r 格裡最高的；多看一格：大片的牆頂只有四個角有點
  return (x, z, r = 0) => { let m = -Infinity; const i0 = Math.max(0, Math.floor((x - r) / cell) - 1), i1 = Math.min(w - 1, Math.floor((x + r) / cell) + 1), j0 = Math.max(0, Math.floor((z - r) / cell) - 1), j1 = Math.min(h - 1, Math.floor((z + r) / cell) + 1); for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) m = Math.max(m, peak[j * w + i]); return m; };
}

// 地面的影子柔成漸層（中控 12/29：原廠地圖檔自帶的影子邊是一條直線，玩家看起來像畫錯；水裡光是散的，影子本來就沒有邊）。進圖算一次，一塊地磚（2 格）一個數，給地面的頂點讀。
// width、height、shadowMap、tileColor：原廠地面檔（shadowMap 一塊地磚 8×8 點、最外圈是隔壁的，不算；tileColor 透明度 0＝這裡沒有地磚，原廠把影子填成全亮，算進去洞口會多一圈光）。第 (x, y) 個數＝地磚 (x, y) 西南角那一點：前後各兩塊照 1:3:3:1 平均，一條直邊會分在 8 格裡慢慢變
export function softShade({ width: w, height: h, shadowMap: s, tileColor: c } = {}) {
  if (!s) return { w: 1, h: 1, data: Uint8Array.of(255) }; const tile = new Float32Array(w * h), row = new Float32Array(w * h), data = new Uint8Array(w * h), each = f => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) f(x, y, x + y * w); };
  const blur = (a, x, y, i, j) => { let n = 0, m = 0; for (let k = -2; k < 2; k++) { const v = a[Math.min(w - 1, Math.max(0, x + k * i)) + Math.min(h - 1, Math.max(0, y + k * j)) * w], q = k === -2 || k === 1 ? 1 : 3; if (v >= 0) { n += v * q; m += q; } } return m ? n / m : -1; }; // -1：沒有地磚
  each((x, y, k) => { let n = 0; for (let j = 1; j < 7; j += 2) for (let i = 1; i < 7; i += 2) n += s[x * 8 + i + (y * 8 + j) * w * 8]; tile[k] = c && !c[k * 4 + 3] ? -1 : n / 9; }); each((x, y, k) => { row[k] = blur(tile, x, y, 1, 0); }); each((x, y, k) => { data[k] = Math.max(0, Math.round(blur(row, x, y, 0, 1))); }); return { w, h, data };
}

export function createLife({ depth = 0, random = Math.random, roof = null } = {}) {
  const who = WHO[Math.round(depth * 2)], rnd = (a, b) => a + (b - a) * random(); let crowd = [], nextAt = null, whaleAt = null, last = '', lastT = null;
  // 游一小段（dt 可以是負的：倒著游回起點）。beat：拍幾下、滑一段；jet：噴一下、滑一段
  const go = (c, dt) => {
    const K = c.K, r = c.age, beat = K.A && !K.jet ? Math.min(1, Math.max(0, 0.75 + 1.1 * Math.sin(r * 0.62 + c.s))) : 1, u = (c.ph / 6.2832 % 1 + 1) % 1; c.jet = K.jet ? (1 - Math.exp(-14 * u)) * Math.exp(-3.4 * u) : 0;
    const v = (K.vs ? mixDepth(K.vs, depth) : K.v) * (K.jet ? 0.45 + 2.6 * c.jet : K.A ? 0.72 + 0.50 * beat + 0.22 * beat * Math.cos(c.ph) : 1); c.beat = beat; c.k = c.turn * (Math.sin(r * 0.19 + c.s * 1.7) + 0.7 * Math.sin(r * 0.37 + c.s * 3.1)); c.w = c.k * v;
    c.head += c.w * dt; c.x += Math.cos(c.head) * v * dt; c.z += Math.sin(c.head) * v * dt; c.ph += 2 * Math.PI / K.T * (0.10 + 0.90 * beat) * dt; c.tail += 2 * Math.PI / K.tw * dt; c.age += dt;
  };
  // 排一趟：中間那一刻經過 at 附近，從那一刻倒著游回去就是起點。路上最高的東西會碰到牠就游高一點（y 往上是負）；要高太多回 null
  function plan(kind, at, floorY) {
    const K = KIND[kind], lead = K.life ?? 17, stay = K.life ?? 19, far = rnd(...K.far ?? [0, 4]), way = rnd(0, 6.283), up = rnd(...K.h);
    const c = { kind, K, x: at[0] + far * Math.cos(way), z: at[1] + far * Math.sin(way), y: floorY - up, head: rnd(0, 6.283), turn: rnd(0.035, 0.075) * (random() < 0.5 ? -1 : 1), s: rnd(0, 6.283), ph: rnd(0, 6.283), tail: 0, age: 60, a: 0, g: 0 };
    let high = -Infinity; const look = q => { if (roof) high = Math.max(high, roof(q.x, q.z, K.L * 0.3)); }, probe = { ...c };
    for (let i = 0; i < stay * 20; i++) { go(probe, 0.05); if (i % 10 === 0) look(probe); } for (let i = 0; i < lead * 20; i++) { go(c, -0.05); if (i % 10 === 0) look(c); }
    c.lift = Math.max(0, high + 0.6 + 0.1 * K.L + c.y); if (c.lift > K.h[1] - up + LIFE.room) return null;
    c.y -= c.lift; c.from = c.age; c.end = c.age + lead + stay; return c;
  }
  function send(kind, at, floorY) {
    let best = null; for (let i = 0; i < (roof ? LIFE.tries : 1) && !(best?.lift === 0); i++) { const c = plan(kind, at, floorY); if (c && (!best || c.lift < best.lift)) best = c; }
    if (best) { crowd = [...crowd, best].slice(-LIFE.slots); last = kind; } return best;
  }
  // t 秒；at＝主角 [x, z]、floorY＝腳下（往上是負）；most：同時最多幾隻（畫質平衡器第 1 級起少一隻）
  function schedule(t, at, floorY, most) {
    const had = crowd.some(c => c.kind === 'whale'); crowd = crowd.filter(c => c.age < c.end); const whale = crowd.some(c => c.kind === 'whale');
    nextAt ??= t + rnd(...LIFE.first); whaleAt ??= t + rnd(...LIFE.whale); if (nextAt - t > 200) nextAt = t; if (whaleAt - t > 200) whaleAt = t + 60; // 秒數每小時歸零一次
    if (had && !whale) whaleAt = t + rnd(...LIFE.whale);
    if (!whale && t > whaleAt) { if (crowd.length < most && !send('whale', at, floorY)) whaleAt = t + LIFE.again; return; }
    if (t <= nextAt) return; nextAt = t + rnd(...who.gap); if (crowd.length >= most) return;
    const quiet = whale || t > whaleAt - who.stay, list = who.list.filter(k => k !== last && !crowd.some(c => c.kind === k) && (!quiet || (KIND[k].many && random() < 0.5))); // 鯨魚要來了、在場：只准小魚群，讓場子空出來
    if (list.length && !send(list[random() * list.length | 0], at, floorY)) nextAt = t + LIFE.again;
  }
  // 每格一次：排班、往前游、寫進 out（每隻 16 個數，格式見 odin-undersea-glsl.mjs BLOCK 的 uwO）。over＝這層影子多濃（0＝不要影子）
  function frame(t, at, floorY, out, { over = 0, most = LIFE.most } = {}) {
    const dt = lastT === null ? 0 : Math.min(0.1, Math.max(0, t - lastT)); lastT = t; if (at) schedule(t, at, floorY, most); else crowd = crowd.filter(c => c.age < c.end); out.fill(0);
    crowd.forEach((c, i) => {
      go(c, dt); if (i >= most) c.end = Math.min(c.end, c.age + 3); // 少一隻：多的那隻先淡掉再走
      const K = c.K, r = c.age, F = K.glow ? 6 : K.dark ? 5 : 3; c.a = smooth(Math.min((r - c.from) / F, (c.end - r) / F)); c.g = K.glow ? K.glow * (1 + 0.15 * Math.sin(r * 0.165 + c.s)) : 0;
      const pulse = K.c === 5 ? 1 - 0.20 * Math.max(0, Math.sin(c.ph)) ** 2 : 1, sx = K.c === 6 ? 1 + 0.30 * Math.sin(r * 0.42 + c.s) : 1, sy = K.c === 6 ? 0.62 * (1 + 0.42 * Math.sin(r * 0.31 + c.s * 2)) : 1 - 0.16 * c.jet, S = K.L * pulse * sx, bank = K.c < 3 ? Math.max(-0.55, Math.min(0.55, c.w * 4.5)) : 0;
      const y = c.y - 0.25 * Math.sin(r * 0.5 + c.s) - (K.jet || (!K.A && K.c !== 5) ? 0 : K.c === 5 ? 0.12 * Math.sin(c.ph - 0.9) : K.A * 0.10 * c.beat * Math.sin(c.ph - 2.2)), o = i * 16;
      out[o] = c.x; out[o + 1] = c.z; out[o + 2] = Math.cos(c.head) / S; out[o + 3] = Math.sin(c.head) / S; out[o + 4] = y; out[o + 5] = K.glow ? -c.g * c.a : over * c.a * (K.dark ?? (K.c === 5 ? 0.45 : 1)); out[o + 6] = K.soft; out[o + 7] = K.c === 6 || K.dark ? 0 : 0.008;
      out[o + 8] = Math.max(-K.bend, Math.min(K.bend, c.k * S * 0.75)); out[o + 9] = K.wag; out[o + 10] = c.tail; out[o + 11] = K.c; out[o + 12] = K.A * (0.22 + 0.78 * c.beat); out[o + 13] = c.ph; out[o + 14] = (bank < 0 ? -1 : 1) / Math.cos(bank) * sx / sy; out[o + 15] = K.wb;
    });
    return crowd;
  }
  return { frame, send, get crowd() { return crowd; } };
}
