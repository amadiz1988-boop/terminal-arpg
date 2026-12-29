// 大船進港、飛空艇起降、航程：時刻 → 船的位置與姿態（純函式，岸上看和站在甲板上看用同一份，不存狀態）。
// 座標＝地圖格（東 x、北 y、上 z）；heading＝船首朝向，東 0、逆時針度數。時間 t＝該段開始後的秒數。
const RAD = Math.PI / 180, STEP = 0.1;
const ss = (a, b, x) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
const bump = (a, b, x) => x <= a || x >= b ? 0 : Math.sin(Math.PI * (x - a) / (b - a)) ** 2;

export const BERTH = Object.freeze({
  ship: { map: 'alberta', x: 264.5, y: 85, z: -9.3, heading: -90, scale: 1.35, water: -8.6 },
  air: { map: 'einbroch', x: 90, y: 292, z: 20, heading: 180, scale: 1.5 },
});
export const LENGTH = Object.freeze({ shipIn: 100, airIn: 75, shipOut: 220, airOut: 220 });
export const NOTICE_AT = 200, FADE_AT = 218;

// 從停靠點往前（離開）或往回（抵達）積分：τ＝離停靠那一刻幾秒；v 格／秒、turn 度／秒、climb 格／秒。
// 抵達是倒著走同一種曲線，所以一定停在停靠點上，速度從頭到尾單調變慢。
const PLAN = {
  shipIn: { v: s => 6.2 * ss(5, 62, s) + 1.5 * ss(0, 30, s), turn: s => 0.62 * bump(34, 100, s), climb: () => 0 },
  shipOut: { v: s => 1.2 * ss(3, 25, s) + 5.4 * ss(15, 75, s), turn: s => 1.35 * bump(18, 80, s), climb: () => 0 },
  airIn: { v: s => 7.5 * ss(9, 60, s), turn: s => 0.9 * bump(16, 70, s), climb: s => 0.55 * ss(3, 14, s) + 5.2 * ss(14, 52, s) },
  airOut: { v: s => 5.2 * ss(10, 42, s) + 3 * ss(75, 120, s), turn: s => 2.45 * ss(12, 40, s) * (1 - ss(88, 125, s)), climb: s => 3.3 * ss(5, 26, s) * (1 - ss(70, 125, s)) },
};
const table = Object.fromEntries(Object.entries(PLAN).map(([leg, plan]) => {
  const back = leg.endsWith('In'), b = BERTH[leg.startsWith('ship') ? 'ship' : 'air'], n = Math.round(LENGTH[leg] / STEP) + 1, out = new Float64Array((n + 1) * 5);
  let { x, y, z, heading } = b;
  for (let i = 0; i <= n; i++) {
    const s = (i + 0.5) * STEP, v = plan.v(s), sign = back ? -1 : 1;
    out.set([x, y, z, heading, plan.v(i * STEP)], i * 5);
    const mid = (heading + sign * plan.turn(s) * STEP / 2) * RAD;
    x += sign * v * STEP * Math.cos(mid); y += sign * v * STEP * Math.sin(mid); heading += sign * plan.turn(s) * STEP; z += plan.climb(s) * STEP;
  }
  return [leg, out];
}));

// leg：shipIn｜shipOut｜airIn｜airOut。超出範圍就停在頭尾。
export function shipPose(leg, t) {
  const T = LENGTH[leg], c = Math.min(T, Math.max(0, t)), back = leg.endsWith('In'), sea = leg.startsWith('ship'), s = back ? T - c : c;
  const i = Math.min(Math.floor(s / STEP), Math.round(T / STEP)), f = s / STEP - i, at = k => table[leg][i * 5 + k] + (table[leg][i * 5 + 5 + k] - table[leg][i * 5 + k]) * f;
  let [x, y, z, heading, speed] = [0, 1, 2, 3, 4].map(at), pitch, roll;
  // 起伏掛在絕對秒數上，不隨速度縮放；停穩後只剩很小的搖晃（登船板與帆桁離碼頭面只有約 0.5 格）。
  const run = sea ? speed / 6.6 : 0.25 + Math.min(speed / 7, 1) * 0.75, open = leg === 'shipOut' ? ss(70, 110, c) : 0;
  if (leg === 'shipOut') x += 6 * ss(2, 26, c); // 先橫著離岸再往前，船尾甩開才不會掃到碼頭
  if (sea) {
    pitch = (0.12 + 0.75 * run + 0.9 * open) * Math.sin(c * 2 * Math.PI / 6.1);
    roll = (0.35 + 0.9 * run + 1.3 * open) * Math.sin(c * 2 * Math.PI / 6.9 + 1.1);
    z += (0.06 + 0.12 * run + 0.45 * open) * Math.sin(c * 2 * Math.PI / 6.1 + 1.6);
  } else {
    pitch = 0.5 * run * Math.sin(c * 2 * Math.PI / 9.3) + (leg === 'airOut' ? 3.2 * ss(8, 30, c) * (1 - ss(80, 125, c)) : 2 * bump(8, 62, s));
    roll = 0.6 * run * Math.sin(c * 2 * Math.PI / 7.7 + 0.8) + (leg === 'airOut' ? -2.6 * ss(14, 42, c) * (1 - ss(88, 125, c)) : 0);
    z += 0.25 * run * Math.sin(c * 2 * Math.PI / 8.3);
    if (leg === 'airOut') z -= bump(0.5, 8.5, c); else z -= 0.35 * bump(0, 3.5, s);
  }
  if (leg === 'shipIn') { const k = Math.max(0, 5 - s); roll += 0.8 * ss(0, 1.2, k) * Math.exp(-k / 1.8) * Math.sin(k * 2.6); }
  return { x, y, z, heading, pitch, roll, speed };
}

// 周圍的反應，全是 0～1：畫面端拿去乘水花、塵土、蒸氣、雲霧與聲音大小。
export function shipSigns(leg, t) {
  const p = shipPose(leg, t), sea = leg.startsWith('ship'), c = Math.min(LENGTH[leg], Math.max(0, t)), s = LENGTH[leg] - c;
  if (sea) return { bow: Math.min(1, p.speed / 6), wake: Math.min(1, p.speed / 4), creak: leg === 'shipIn' ? ss(30, 8, s) : ss(20, 4, c) };
  const high = p.z - BERTH.air.z;
  return { prop: leg === 'airIn' ? 0.35 + 0.65 * ss(0, 12, s) : 0.35 + 0.65 * ss(0, 8, c), dust: ss(55, 8, high) * (leg === 'airIn' ? ss(0, 6, s) : ss(1, 7, c)),
    steam: leg === 'airIn' ? bump(-1, 5, s) : bump(0, 9, c), cloud: leg === 'airOut' ? ss(58, 68, c) * (1 - ss(78, 90, c)) : ss(56, 66, s) };
}

// 班次：由伺服器時間直接算（epoch＝odin-gfx-sky.mjs 的 GAME_EPOCH）。飛空艇四站輪流、25 分一班；大船 125 分一班（不取整個遊戲日 120 分，否則永遠同一個時刻）。
const MIN = 60000;
export const FLIGHTS = Object.freeze({
  air: { every: 25 * MIN, enter: 75, dock: 600, stops: [['einbroch', 'G8-211'], ['yuno', 'G8-212'], ['lighthalzen', 'G8-213'], ['izlude', 'G8-214']] },
  ship: { every: 125 * MIN, enter: 100, dock: 900, stops: [['alberta', 'GS-801']] },
});
export function flight(kind, n, epoch) {
  const f = FLIGHTS[kind], start = epoch + n * f.every, openAt = start + f.enter * 1000, departAt = openAt + f.dock * 1000, [map, code] = f.stops[((n % f.stops.length) + f.stops.length) % f.stops.length];
  return { id: `${kind}-${n}`, kind, map, code, start, openAt, departAt, endAt: departAt + LENGTH[`${kind}Out`] * 1000 };
}
export const flightAt = (kind, ms, epoch) => flight(kind, Math.floor((ms - epoch) / FLIGHTS[kind].every), epoch);
// 這一刻船在做什麼：leg＋該段秒數；停靠中 leg＝'dock'，不在＝null。
export function flightLeg(f, ms) {
  if (ms < f.start || ms >= f.endAt) return null;
  if (ms < f.openAt) return { leg: `${f.kind}In`, t: (ms - f.start) / 1000 };
  return ms < f.departAt ? { leg: 'dock', t: (ms - f.openAt) / 1000 } : { leg: `${f.kind}Out`, t: (ms - f.departAt) / 1000 };
}
