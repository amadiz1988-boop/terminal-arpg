// 鬼島航空／鬼島海運的航班：時刻 → 船的位置與姿態（純函式，岸上看和站在甲板上看用同一份，不存狀態）。
// 座標＝那座城的地圖格（東 x、北 y、上 z）；heading＝船首朝向，東 0、逆時針度數。t＝該段開始後的秒數。
// 一趟＝Out（離開 from）→ In（t 從 −EXTRA 起：雲上或外海直航，0 起才進場）→ 停靠（t 超過 LENGTH 就是停好的樣子）。
const RAD = Math.PI / 180, STEP = 0.1;
const ss = (a, b, x) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
const bump = (a, b, x) => x <= a || x >= b ? 0 : Math.sin(Math.PI * (x - a) / (b - a)) ** 2;

// 停靠點。out＝離開時一共轉幾度（左正右負），讓船頭最後朝向下一站的真實方位；turn＝進場時轉向哪一側；astern＝先倒船再轉出去。
export const BERTH = Object.freeze({
  air: {
    einbroch: { x: 90, y: 292, z: 20, heading: 180, scale: 1.5, turn: 1, out: 230 },
    yuno: { x: 110, y: 263.5, z: 30.2, heading: 90, scale: 1.5, turn: 1, out: 131 },
    lighthalzen: { x: 324, y: 61, z: 5.1, heading: 270, scale: 1.4, turn: 1, out: 53 },
    izlude: { x: 228, y: 73, z: -0.1, heading: 278, scale: 1.5, turn: -1, out: 213 },
  },
  ship: {
    alberta: { x: 264.5, y: 85, z: -9.3, heading: 270, scale: 1.35, water: -8.6, turn: 1, out: 42 },
    izlude: { x: 222, y: 261, z: -9.7, heading: 270, scale: 1.35, water: -9, turn: 1, out: 70, astern: true },
  },
});
export const LENGTH = Object.freeze({ shipIn: 100, airIn: 75, shipOut: 110, airOut: 165 });
export const EXTRA = Object.freeze({ ship: 90, air: 45 });

// 從停靠點往前（離開）或往回（抵達）積分：s＝離停靠那一刻幾秒；v 格／秒、climb 格／秒、turn 是「轉到第幾成」的速率（最後正規化成總度數）。
// 抵達是倒著走同一種曲線，所以一定停在停靠點上，速度從頭到尾單調變慢。
const PLAN = {
  shipIn: { v: s => 6.2 * ss(5, 62, s) + 1.5 * ss(0, 30, s) - 1.1 * ss(105, 160, s), turn: s => bump(34, 100, s), deg: 20.5, climb: () => 0 },
  shipOut: { v: s => 1.2 * ss(3, 25, s) + 5.4 * ss(15, 75, s), turn: s => bump(18, 80, s), climb: () => 0 },
  shipBack: { v: s => -3 * bump(3, 52, s) + 6.6 * ss(46, 100, s), turn: s => bump(18, 86, s), climb: () => 0 },
  airIn: { v: s => 7.5 * ss(9, 60, s) + 0.7 * ss(80, 115, s), turn: s => bump(16, 70, s), deg: 24.3, climb: s => 0.55 * ss(3, 14, s) + 5.2 * ss(14, 52, s) - 5.75 * ss(CRUISE - 14, CRUISE + 14, s) },
  airOut: { v: s => 5.2 * ss(10, 42, s) + 3 * ss(75, 120, s), turn: s => ss(12, 40, s) * (1 - ss(88, 125, s)), climb: s => 3.3 * ss(5, 26, s) * (1 - ss(70, 125, s)) },
};
const CRUISE = 77.717; // 進場曲線爬到和離場一樣高的秒數，兩座城的雲上高度才接得起來（測試會核對）
const mod = a => ((a + 180) % 360 + 360) % 360 - 180;
const cache = new Map();
const table = (kind, leg, map) => cache.get(leg + map) ?? cache.set(leg + map, build(kind, leg, map)).get(leg + map);
function build(kind, leg, map) {
  const b = BERTH[kind][map], back = leg.endsWith('In'), plan = PLAN[b.astern && !back ? 'shipBack' : leg], sign = back ? -1 : 1, n = Math.round((LENGTH[leg] + (back ? EXTRA[kind] : 0)) / STEP) + 1, out = new Float64Array((n + 1) * 5);
  let sum = 0; for (let i = 0; i <= n; i++) sum += plan.turn((i + 0.5) * STEP) * STEP;
  const deg = back ? b.turn * plan.deg : b.out, prev = back && Object.values(TRIPS[kind]).find(f => f[1] === map)?.[0], a = prev && BERTH[kind][prev], ext = a ? mod(a.heading + a.out - (b.heading - deg)) : 0; // 上一站離場後的朝向，在直航段慢慢轉成進場的朝向
  let { x, y, z, heading } = b;
  for (let i = 0; i <= n; i++) {
    const s = (i + 0.5) * STEP, v = plan.v(s), T = LENGTH[leg], w = deg * plan.turn(s) / sum + (back && s > T ? -ext * bump(T, T + EXTRA[kind], s) * 2 / EXTRA[kind] : 0);
    out.set([x, y, z, heading, plan.v(i * STEP)], i * 5);
    const mid = (heading + sign * w * STEP / 2) * RAD;
    x += sign * v * STEP * Math.cos(mid); y += sign * v * STEP * Math.sin(mid); heading += sign * w * STEP; z += plan.climb(s) * STEP;
  }
  return out;
}

// 班次：由伺服器時間直接算（epoch＝odin-gfx-sky.mjs 的 GAME_EPOCH）。每種只有一艘，永遠在「停靠 9 分 → 飛／開約 5 分 → 停靠」。
// 飛空艇四站一輪 55 分、海船兩站一輪 28 分：都不能整除遊戲日 120 分，同一站每次遇到的日夜都不同。
const TRIPS = { air: { 'G8-211': ['einbroch', 'yuno'], 'G8-212': ['yuno', 'lighthalzen'], 'G8-213': ['lighthalzen', 'izlude'], 'G8-214': ['izlude', 'einbroch'] }, ship: { 'GS-801': ['alberta', 'izlude'], 'GS-802': ['izlude', 'alberta'] } };
export const DOCK = 540;
export const TRAVEL = Object.freeze({ air: LENGTH.airOut + EXTRA.air + LENGTH.airIn, ship: LENGTH.shipOut + EXTRA.ship + LENGTH.shipIn });
export const SHUT = 60, LAST = 60; // 秒：起飛前一分鐘截止登艇；截止前一分鐘是最後登艇。下艇到起飛那一刻都可以
export function flight(kind, n, epoch) {
  const L = Object.entries(TRIPS[kind]), [code, [from, to]] = L[((n % L.length) + L.length) % L.length], every = (DOCK + TRAVEL[kind]) * 1000, openAt = epoch + n * every, departAt = openAt + DOCK * 1000;
  return { id: `${kind}-${n}`, kind, code, from, to, openAt, shutAt: departAt - SHUT * 1000, departAt, arriveAt: openAt + every };
}
export const flightAt = (kind, ms, epoch) => flight(kind, Math.floor((ms - epoch) / ((DOCK + TRAVEL[kind]) * 1000)), epoch);
// 這一刻船在哪座城的座標裡、做什麼：dock 停在 from｜Out 離開 from｜In 前往 to。每一刻都有答案，船不會消失。
export function flightLeg(f, ms) {
  const k = f.kind, d = (ms - f.departAt) / 1000, out = LENGTH[`${k}Out`];
  if (d < 0) return { map: f.from, leg: 'dock', t: DOCK + d };
  return d < out ? { map: f.from, leg: `${k}Out`, t: d } : { map: f.to, leg: `${k}In`, t: d - out - EXTRA[k] };
}

// leg：shipIn｜shipOut｜airIn｜airOut｜dock（要給 kind）。
// wave：岸上看用 1；人在甲板上用 0，起伏改由 odin-ship-sway.mjs 給（幅度小很多，才不會暈）。
export function shipPose(leg, t, map, kind = leg.startsWith('ship') ? 'ship' : 'air', wave = 1) {
  const sea = kind === 'ship', b = BERTH[kind][map], inn = `${kind}In`, dock = leg === 'dock', out = leg.endsWith('Out'); if (dock) { leg = inn; t += LENGTH[inn]; }
  const T = LENGTH[leg], c = out ? Math.min(T, Math.max(0, t)) : Math.max(-EXTRA[kind], t), s = out ? c : Math.max(0, T - c), tb = table(kind, leg, map);
  const i = Math.floor(s / STEP + 1e-9), f = s / STEP - i, at = k => tb[i * 5 + k] + (tb[i * 5 + 5 + k] - tb[i * 5 + k]) * f;
  let [x, y, z, heading, speed] = [0, 1, 2, 3, 4].map(at), pitch, roll;
  // 起伏掛在「起飛後第幾秒」上，離場、直航、進場、停靠一路連續；解纜前三秒收掉，才接得回第 0 秒。停穩後只剩很小的搖晃。
  const w = out ? c : c + LENGTH[`${kind}Out`] + EXTRA[kind], v = Math.abs(speed), still = ss(0, 3, w) * (1 - ss(TRAVEL[kind] + DOCK - 3, TRAVEL[kind] + DOCK, w)), run = still * (sea ? v / 6.6 : 0.25 + Math.min(v / 7, 1) * 0.75), S = q => wave * Math.sin(w * 2 * Math.PI / q);
  const open = sea ? ss(60, 100, w) * (1 - ss(-20, 30, out ? -99 : c)) : 0;
  if (sea) {
    const r = wave * Math.sin(w * 2 * Math.PI / 6.9 + 1.1);
    if (out && !b.astern) { const u = 6 * ss(2, 26, c), a = (b.heading + 90) * RAD; x += u * Math.cos(a); y += u * Math.sin(a); } // 先橫著離岸再往前，船尾甩開才不會掃到碼頭
    pitch = (0.12 * still + 0.75 * run + 0.9 * open) * S(6.1); roll = (0.35 * still + 0.9 * run + 1.3 * open) * r;
    z += wave * (0.06 * still + 0.12 * run + 0.45 * open) * Math.sin(w * 2 * Math.PI / 6.1 + 1.6);
    if (!out) { const k = Math.max(0, c - T + 5); roll += wave * 0.8 * ss(0, 1.2, k) * Math.exp(-k / 1.8) * Math.sin(k * 2.6); }
  } else {
    pitch = 0.5 * run * S(9.3) + (out ? 3.2 * ss(8, 30, c) * (1 - ss(80, 125, c)) : 2 * bump(8, 62, s));
    roll = 0.6 * wave * run * Math.sin(w * 2 * Math.PI / 7.7 + 0.8) + (out ? -2.6 * Math.sign(b.out) * ss(14, 42, c) * (1 - ss(88, 125, c)) : 0);
    z += 0.25 * run * S(8.3) - (out ? bump(0.5, 8.5, c) : 0.35 * bump(0, 3.5, s));
  }
  return { x, y, z, heading, pitch, roll, speed };
}

// 周圍的反應，全是 0～1：畫面端拿去乘水花、塵土、蒸氣、雲霧與聲音大小。
export function shipSigns(leg, t, map) {
  const kind = leg.startsWith('ship') ? 'ship' : 'air', p = shipPose(leg, t, map), v = Math.abs(p.speed), out = leg.endsWith('Out'), c = out ? Math.max(0, t) : t, s = Math.max(0, LENGTH[leg] - c);
  if (kind === 'ship') return { bow: Math.min(1, v / 6), wake: Math.min(1, v / 4), creak: out ? ss(20, 4, c) : ss(30, 8, s) };
  const high = p.z - BERTH.air[map].z;
  return { prop: out ? 0.35 + 0.65 * ss(0, 8, c) : 0.35 + 0.65 * ss(0, 12, s), dust: ss(55, 8, high) * (out ? ss(1, 7, c) : ss(0, 6, s)), steam: out ? bump(0, 9, c) : bump(-1, 5, s), cloud: out ? ss(58, 68, c) * (1 - ss(78, 90, c)) : ss(56, 66, s) * (1 - ss(70, 82, s)) };
}
