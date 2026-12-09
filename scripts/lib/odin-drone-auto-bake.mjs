// G8L-211 空拍機自動探索：烘焙分析（只在建置機跑，不進手機 bundle）。g211-drone-auto PLAN r3 §3 ＋ r4 使用者 12/10：
//   ①主體只挑有意義的地標：獨一無二的大模型、噴水池、城堡、教堂、鐘樓、城門、拱門、橋、市集棚、宮殿、亭、雕像；重複出現的同款房屋（民家）一律不當主體。
//   ②每個主體烘出「正面」：模型的兩組軸向（RSW 旋轉角的正負號各一組）裡，面向最開闊可走區（廣場、街道）的那一面。
//   ③每個主體的「安全觀看殼」：環面座標 (θ 方位、φ 仰角、d 水平距離) 的盒子，盒內每個取樣點都過：在飛行框內（隨高度內縮，同手動版）、不撞、
//     主體 5 點中 ≥ 4 點看得到、近牆射線 ≤ 15%、畫面四角不露白。只存範圍，不存任何鏡頭或路線（PLAN r3 §3.5）。
// 原廠對照：RO 客戶端的地圖沒有任何地標／鏡頭資料（只有 RSW 模型清單，Loaders/World.js:190-205）；模型分類照畫面增強烘焙同一做法，看原廠 RSM 檔名
//   （韓文就是物件名，bake-odin-gfx-scene.mjs:3-5）。柱高圖、碰撞、飛行框、不露白都 import 手動空拍機同一份函式（odin-drone.mjs），不另寫一套。
import { DRONE, EMPTY, dilate, footK, hmax, pitchFloor } from '../../ops/ro-stack/dashboard/odin-drone.mjs';

export const ALGO = 'A1-r5-1'; // 判斷常數或演算法改了就改這個字串（輸入指紋含它，所有城重烘）
export const BAKE = Object.freeze({
  aspect: 384 / 672, // 直式手機（沉浸全螢幕的主要模式；橫式時執行期保險會擋掉露白的候選）
  thetaStep: 7.5, phi: [14, 20, 26, 32, 38, 44, 50, 56, 62, 68], dNodes: 8, // 環面格子：方位 48 格、仰角 10 層、距離 8 層（等比）
  margin: 1, // 碰撞再多留 1 格（手動版 floor＝max(地面＋2, 柱＋r＋0.5)，殼再加 1）
  wallNear: 6, wallMax: 0.15, // 近牆：畫面 5×9 條射線，6 格內打到東西的比例 ≤ 15%（PLAN §3.3 條件 3）
  visNeed: 4, // 主體 5 個取樣點至少 4 點沒被擋
  floorGap: -8, // 不露白下限最多比「正對主體的俯角」陡 8°：手動版雲台會把俯仰夾在下限（odin-drone.mjs frame），主體在畫面上移 ≤ 8°（半個畫面高 22.5°），
  // 仍在畫面上半；r4 初版取 +2°（下限比正對還淺），靠近地圖邊的大聖堂、城堡一個盒子都沒有（地圖外沒有天空，低俯角往外看必露白）
  minTheta: 3, minPhi: 1, minD: 1, maxBoxes: 8, // 盒子最小：方位 22.5°、仰角 1 層（6°）、距離 1 層（r5：r4 是 2 層，騎士團、斐揚城門合格點只在窄距離帶，一個盒子都沒有）；每主體最多 8 盒
  frontSpread: 60, // 正面 ±60°（r4 使用者：要拍到正面）
  buildingMinR: 6, // 建築類（宮殿、教堂、店、公會…）外接圓半徑 < 6 格不當主體
  clusterGap: 6, // 兩個候選模型外框相距 < 6 格就合成同一個主體（拱門＋握手石像、噴水池＋銅像）
  colCell: 8, // 高度柱場：8×8 格一塊
  // r5（中控看片：民宅仍被當主體）：一般建築只收「全城唯一的模型」且體積排前 bigTop 名、又至少是重複民宅中位體積的 bigK 倍；地標類（字典 tier ≥ 2）同款最多
  // landmarkRepeat 座（普隆德拉兩座鐘樓、三座城門是成對的地標，不是民宅）；超過就是街景小物（斐揚 8 座小橋）
  bigTop: 3, bigK: 2.5, landmarkRepeat: 4,
});

// ---- 主體字典（看 RSM 檔名；韓文是原廠物件名）。tier 3＝地標（出現機率最高）、2＝次地標、1＝獨一無二的大建物。
const LEX = [
  [/대성당|성당|교회/, 'church', '大聖堂', 3],
  [/성입구$|성$/, 'castle', '城堡', 3],
  [/성_앞문|성문|대문/, 'gate', '城門', 3],
  [/다리입구|아치/, 'arch', '拱門', 3],
  [/궁(?!이)/, 'palace', '宮殿', 3], // 아궁이＝灶，不是宮
  [/분수/, 'fountain', '噴水池', 3],
  [/시계탑(?!벽)/, 'clock', '鐘樓', 3],
  [/다리/, 'bridge', '橋', 2],
  [/동상|석상|조각상/, 'statue', '雕像', 2],
  [/팔각정|육각정|정자/, 'pavilion', '亭子', 2],
  [/탑/, 'tower', '塔', 2],
  [/상점0|천막|노점/, 'stall', '市集', 2],
  [/무기점/, 'shop', '武器店', 1], [/도구점/, 'shop', '道具店', 1], [/기사단/, 'hall', '騎士團', 1], [/교역소/, 'shop', '交易所', 1],
  [/직업소개소/, 'hall', '職業介紹所', 1], [/주점/, 'shop', '酒館', 1], [/여관/, 'shop', '旅館', 1], [/도서관/, 'hall', '圖書館', 1], [/협회/, 'hall', '公會', 1],
];
// 不當主體：民家、樹、花草、路燈、城牆、圍牆、地磚、門片、箱子、推車、長椅、柱子、台階、招牌、墓碑、人偶、路標
const SKIP = /민가|가옥|주택|집|나무|덤불|벗|꽃|풀|잎|대나무|소나무|침엽수|가로등|등|성벽|담|벽|울타리|바닥|문0|상자|드럼|수레|벤치|기둥|받침|계단|간판|소품|무덤|인형|이정표|prop/i;
const ROUND = new Set(['fountain', 'statue', 'pavilion', 'tower', 'clock', 'stall']); // 圓的／四面都是正面：正面範圍放寬到全周

const DEG = Math.PI / 180;
const wrap = a => ((a % 360) + 360) % 360;
const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

// raw：bake 入口抽出的 { W, H, ground(b64 Float32), top(b64 Int16), types(b64 Uint8), water, inst:[{ name, box:[x0,y0,x1,y1,h0,h1], rot }], box, gMax }
export function decodeRaw(raw) {
  const bin = (s, T) => { const b = Buffer.from(s, 'base64'); return new T(b.buffer, b.byteOffset, b.byteLength / T.BYTES_PER_ELEMENT); };
  const ground = typeof raw.ground === 'string' ? bin(raw.ground, Float32Array) : raw.ground, top = typeof raw.top === 'string' ? bin(raw.top, Int16Array) : raw.top;
  const types = typeof raw.types === 'string' ? bin(raw.types, Uint8Array) : raw.types;
  return { ...raw, ground, top, types };
}

// 世界查詢（實體座標：格中心是整數；柱子 0.5 格一根，同 odin-drone.mjs pillarAt）
export function worldOf(raw, aspect = BAKE.aspect) {
  const { W, H, ground, top, types } = raw, P = DRONE.per, PW = W * P, PH = H * P, water = Number.isFinite(raw.water) ? raw.water : -Infinity;
  const topR = dilate(top, PW, PH);
  const cellG = (x, y) => { const i = Math.round(x), j = Math.round(y); if (i < 0 || j < 0 || i >= W || j >= H) return -Infinity; return Math.max(ground[j * W + i], water); };
  const col = (arr, x, y) => { const i = Math.floor((x + 0.5) * P), j = Math.floor((y + 0.5) * P); if (i < 0 || j < 0 || i >= PW || j >= PH) return -Infinity; const v = arr[j * PW + i]; return v === EMPTY ? -Infinity : v / DRONE.unit; };
  const solid = (x, y) => Math.max(cellG(x, y), col(top, x, y)); // 這一點最高的實體（地面或模型）
  const walkable = (x, y) => { const i = Math.round(x), j = Math.round(y); return i >= 0 && j >= 0 && i < W && j < H && (types[j * W + i] & 2) !== 0; };
  let gMin = Infinity; for (let i = 0; i < ground.length; i++) gMin = Math.min(gMin, ground[i]);
  // 飛行框與不露白（同 odin-drone.mjs createDrone worldNow）
  const I = DRONE.blankInset, rect = { x0: I, y0: I, x1: W - 1 - I, y1: H - 1 - I }, k = footK(aspect), box = raw.box;
  const half = Math.min(rect.x1 - rect.x0, rect.y1 - rect.y0) / 2, hTop = Math.min(hmax(box, raw.gMax, aspect), gMin + (half - DRONE.edgePad - 1) / k);
  const boxAt = h => { const m = DRONE.edgePad + Math.max(0, h - gMin) * k; return { x0: Math.max(box.x0, rect.x0 + m), y0: Math.max(box.y0, rect.y0 + m), x1: Math.min(box.x1, rect.x1 - m), y1: Math.min(box.y1, rect.y1 - m) }; };
  const floorAt = (x, y) => { const r = DRONE.r; return Math.max(Math.max(cellG(x, y), cellG(x - r, y - r), cellG(x + r, y - r), cellG(x - r, y + r), cellG(x + r, y + r)) + DRONE.clear, col(topR, x, y) + r + DRONE.roof); };
  return { W, H, aspect, cellG, solid, walkable, floorAt, topR, gMin, rect, boxAt, hTop, box, colTop: (x, y) => col(topR, x, y) };
}

// ---- ① 主體
const WALL = /벽|담|울타리|기둥|받침|바닥|계단/; // 城牆、圍牆、柱、台階：就算名字裡有「宮」「城」也不是主體（斐揚 뉴궁외벽＝宮殿外牆）
export function classify(name) {
  if (WALL.test(name) && !/시계탑/.test(name)) return null;
  for (const [re, kind, label, tier] of LEX) if (re.test(name)) return { kind, label, tier };
  if (SKIP.test(name)) return null;
  return { kind: 'building', label: '建築', tier: 1 };
}
const BUILDING = new Set(['palace', 'church', 'shop', 'hall', 'building']);
const HOUSE = /민가|가옥|주택|집/; // 民宅（名字就是民家）
// r5 主體判定（中控 12/10：只收全城唯一的模型且（體積前 N 大或名稱屬地標類）；重複 ≥ 2 次的房屋模型一律排除）。
// 回傳 { picks: [{ inst, c }], table: [{ name, count, vol, verdict, why }] }：每個模型名一列（收或不收＋原因），給中控看的清單
export function selectModels(raw, w) {
  const by = new Map();
  for (const i of raw.inst) {
    const [x0, y0, x1, y1, , h1] = i.box, g = w.cellG((x0 + x1) / 2, (y0 + y1) / 2), vol = (x1 - x0) * (y1 - y0) * Math.max(0, h1 - g);
    const r = by.get(i.name) ?? { name: i.name, inst: [], vol: 0 }; r.inst.push(i); r.vol = Math.max(r.vol, vol); by.set(i.name, r);
  }
  const rows = [...by.values()].map(r => ({ ...r, count: r.inst.length, c: classify(r.name) }));
  const houseVols = rows.filter(r => HOUSE.test(r.name)).map(r => r.vol).sort((a, b) => a - b); // 民宅（名字是民家的模型）體積中位數：「比民宅明顯大」的基準
  const houseMed = houseVols.length ? houseVols[Math.floor(houseVols.length / 2)] : 0;
  const bigUnique = rows.filter(r => r.c && r.c.tier === 1 && r.count === 1).sort((a, b) => b.vol - a.vol);
  const table = [], picks = [];
  for (const r of rows.sort((a, b) => b.vol - a.vol)) {
    let why = null;
    if (!r.c) why = HOUSE.test(r.name) ? '民宅' : '非主體類（樹、牆、路燈、小物）';
    else if (r.c.kind === 'stall') { if (r.count >= 2) why = `市集棚模型重複 ${r.count} 次`; } // r5：同款攤位散在街上（普隆德拉 35 個），成群的中心落在民宅中間，樣片畫面是民宅屋頂；照中控「只收全城唯一的模型」
    else if (r.c.tier >= 2) { if (r.count > BAKE.landmarkRepeat) why = `地標類但重複 ${r.count} 座（街景小物）`; }
    else if (r.count >= 2) why = `重複 ${r.count} 次的房屋模型`;
    else if (bigUnique.indexOf(r) >= BAKE.bigTop) why = `唯一但體積不在前 ${BAKE.bigTop}`;
    else if (r.vol < BAKE.bigK * houseMed) why = `唯一但體積 < 民宅中位 ${BAKE.bigK} 倍`;
    table.push({ name: r.name, label: r.c?.label ?? '—', count: r.count, vol: Math.round(r.vol), verdict: why ? '不收' : '收', why: why ?? (r.c.tier >= 2 ? '地標類' : r.c.kind === 'stall' ? '市集棚（成群才算）' : `全城唯一、體積第 ${bigUnique.indexOf(r) + 1}（民宅中位 ${(r.vol / Math.max(1, houseMed)).toFixed(1)} 倍）`) });
    if (!why) for (const inst of r.inst) picks.push({ inst, c: r.c, n: r.count });
  }
  return { picks, table, houseMed: Math.round(houseMed) };
}
export function subjectsOf(raw, w, over = {}) {
  const sel = selectModels(raw, w), cand = [];
  for (const { inst: i, c } of sel.picks) {
    const [x0, y0, x1, y1, , h1] = i.box, area = (x1 - x0) * (y1 - y0), g = w.cellG((x0 + x1) / 2, (y0 + y1) / 2), hgt = h1 - g;
    if (c.kind === 'stall') { if (area < 20) continue; } // 市集棚：小，靠成群（下面合併後 ≥ 3 個才算）
    else if (c.tier >= 3 ? !(area >= 20 || hgt >= 6) : c.tier === 2 ? !((area >= 60 && hgt >= 6) || hgt >= 12) : !(area >= 120 && hgt >= 8)) continue; // 字典地標放寬；次地標（亭、塔、橋、雕像）中等；其他要大
    // r5：r4 次地標也用 120 格²，斐揚八角亭（10×11）、石塔（9×9）全被濾掉，只剩宮殿群
    cand.push({ ...c, tier: c.kind === 'stall' ? 2 : c.tier, box: [x0, y0, x1, y1], top: h1, names: [i.name], rots: [i.rot], area, stalls: c.kind === 'stall' ? 1 : 0 });
  }
  for (const a of over.add ?? []) cand.push({ kind: a.kind ?? 'building', label: a.label ?? '地標', tier: a.tier ?? 2, box: [a.x - a.r, a.y - a.r, a.x + a.r, a.y + a.r], top: w.cellG(a.x, a.y) + (a.h ?? 10), names: ['override'], rots: [0], area: 4 * a.r * a.r, stalls: 0 });
  // 合併相近的（外框距離 < clusterGap；市集棚 < 12 格）
  const gap = (a, b) => Math.max(0, Math.max(a.box[0], b.box[0]) - Math.min(a.box[2], b.box[2]), Math.max(a.box[1], b.box[1]) - Math.min(a.box[3], b.box[3]));
  for (let merged = true; merged;) {
    merged = false;
    for (let i = 0; i < cand.length && !merged; i++) for (let j = i + 1; j < cand.length && !merged; j++) {
      const a = cand[i], b = cand[j], both = a.kind === 'stall' && b.kind === 'stall';
      if (gap(a, b) >= (both ? 12 : BAKE.clusterGap)) continue;
      if (!both && (a.kind === 'stall' || b.kind === 'stall')) continue;
      const lead = b.tier > a.tier || (b.tier === a.tier && b.area > a.area) ? b : a;
      cand[i] = { ...lead, box: [Math.min(a.box[0], b.box[0]), Math.min(a.box[1], b.box[1]), Math.max(a.box[2], b.box[2]), Math.max(a.box[3], b.box[3])], top: Math.max(a.top, b.top), names: [...a.names, ...b.names], rots: [...lead.rots], area: a.area + b.area, stalls: a.stalls + b.stalls, tier: Math.max(a.tier, b.tier) };
      cand.splice(j, 1); merged = true;
    }
  }
  const drop = over.drop ?? [];
  const out = [];
  for (const c of cand) {
    if (c.kind === 'stall' && c.stalls < 3) continue;
    const x = (c.box[0] + c.box[2]) / 2, y = (c.box[1] + c.box[3]) / 2;
    if (drop.some(d => Math.hypot(d.x - x, d.y - y) <= d.r)) continue;
    if (x < w.box.x0 || x > w.box.x1 || y < w.box.y0 || y > w.box.y1) continue;
    const g = w.cellG(x, y), Hh = Math.max(2, c.top - g), R = Math.min(30, Math.max(3, Math.hypot(c.box[2] - c.box[0], c.box[3] - c.box[1]) / 2));
    if (BUILDING.has(c.kind) && R < BAKE.buildingMinR) continue; // 建築類太小＝建築群裡的小構件（斐揚 궁2 半徑 3.4：一段石階），不是地標（r4 樣片）
    out.push({ kind: c.kind, label: c.label, tier: c.tier, x, y, z: g + Hh * 0.5, g, R, H: Hh, box: c.box, names: [...new Set(c.names)], rot: c.rots[0] ?? 0 });
  }
  return out.sort((a, b) => b.tier - a.tier || b.R * b.H - a.R * a.H);
}

// ---- ② 正面：模型兩組軸向（RSW 旋轉角正負各一組、各 4 面）裡，面前 ±25° 扇形、R＋2～R＋35 格內「可走且沒有建物」的格子最多的那一面。
// 圓的主體（噴水池、雕像、亭、塔、市集）四面都算正面（spread 180）。回傳羅盤方位（北 0、東 90；地圖 y 往北）。
export function frontOf(s, w) {
  const open = hd => { let n = 0; for (let r = s.R + 2; r <= s.R + 35; r += 1.5) for (let a = -25; a <= 25; a += 5) { const t = (hd + a) * DEG, x = s.x + Math.sin(t) * r, y = s.y + Math.cos(t) * r; if (w.walkable(x, y) && w.solid(x, y) - w.cellG(x, y) < 1.5) n += 1 / (1 + (r - s.R) / 20); } return n; };
  const cands = [];
  for (let k = 0; k < 4; k++) { cands.push(wrap(s.rot + k * 90)); cands.push(wrap(-s.rot + k * 90)); }
  let best = cands[0], bv = -1;
  for (const hd of cands) { const v = open(hd); if (v > bv + 1e-9) { bv = v; best = hd; } }
  return { front: Math.round(best), spread: ROUND.has(s.kind) ? 180 : BAKE.frontSpread, openness: +bv.toFixed(1) };
}

// ---- ③ 安全觀看殼
// 視線往 (dx, dy, dz) 走 len 格，第一次打到地面或模型在多遠（沒打到＝Infinity）。skip(x, y)：主體自己的外框（擋不算）。
function march(w, e, d, len, skip) {
  const n = Math.hypot(d[0], d[1], d[2]), ux = d[0] / n, uy = d[1] / n, uz = d[2] / n;
  for (let t = 0.5; t <= len; t += 0.5) {
    const x = e[0] + ux * t, y = e[1] + uy * t, z = e[2] + uz * t;
    if (skip?.(x, y)) continue;
    if (z < w.solid(x, y) - 0.1) return t;
  }
  return Infinity;
}
// 從眼睛看主體的 5 個取樣點（中心、頂、朝眼睛那面左右兩點、底中）有幾點沒被擋
export function visibleCount(w, s, e) {
  const bx = s.box, skip = (x, y) => x >= bx[0] - 1 && x <= bx[2] + 1 && y >= bx[1] - 1 && y <= bx[3] + 1;
  const vx = e[0] - s.x, vy = e[1] - s.y, n = Math.hypot(vx, vy) || 1, px = -vy / n, py = vx / n, rr = Math.min(s.R, 12) * 0.6;
  const pts = [[s.x, s.y, s.z], [s.x, s.y, s.g + s.H * 0.95], [s.x + px * rr, s.y + py * rr, s.g + s.H * 0.5], [s.x - px * rr, s.y - py * rr, s.g + s.H * 0.5], [s.x + vx / n * rr * 0.5, s.y + vy / n * rr * 0.5, s.g + s.H * 0.2]];
  let ok = 0;
  for (const p of pts) { const d = [p[0] - e[0], p[1] - e[1], p[2] - e[2]], len = Math.hypot(...d); if (march(w, e, d, len - 0.5, skip) === Infinity) ok++; }
  return ok;
}
// 近牆率：朝 (yaw, pitch)（Legacy 寫法）看，畫面 5×9 條射線在 wallNear 格內打到東西的比例
export function nearWall(w, e, yaw, pitch, aspect = BAKE.aspect) {
  const y = yaw * DEG, p = (pitch - 180) * DEG, tV = Math.tan((DRONE.fov / 2) * DEG), tH = tV * aspect;
  const f = [-Math.sin(y) * Math.cos(p), Math.cos(y) * Math.cos(p), -Math.sin(p)], r = [Math.cos(y), Math.sin(y), 0], u = [-Math.sin(y) * Math.sin(p), Math.cos(y) * Math.sin(p), Math.cos(p)];
  let hit = 0, n = 0;
  for (let j = 0; j < 9; j++) for (let i = 0; i < 5; i++) {
    const sx = (i / 4) * 2 - 1, sy = (j / 8) * 2 - 1, d = [0, 1, 2].map(k => f[k] + r[k] * sx * tH + u[k] * sy * tV);
    n++; if (march(w, e, d, BAKE.wallNear) < BAKE.wallNear) hit++;
  }
  return hit / n;
}
// 看向一點的 Legacy 偏航／俯仰（同 odin-drone forward 的反函數：forward(yaw, pitch)＝[−sin y·cos p, cos y·cos p, −sin p]，p＝pitch−180）
export function lookAt(e, t) {
  const dx = t[0] - e[0], dy = t[1] - e[1], dz = t[2] - e[2], hz = Math.hypot(dx, dy);
  return { yaw: Math.atan2(-dx, dy) / DEG, pitch: 180 + Math.atan2(-dz, hz) / DEG };
}
export const eyeOf = (s, th, ph, d) => [s.x + Math.sin(th * DEG) * d, s.y + Math.cos(th * DEG) * d, s.z + Math.tan(ph * DEG) * d];
// 一個取樣點合不合格（PLAN §3.3 六項；回傳 0 不合格，否則 1＋品質）
export function nodeOk(w, s, e) {
  const b = w.boxAt(e[2]);
  if (!(e[0] >= b.x0 && e[0] <= b.x1 && e[1] >= b.y0 && e[1] <= b.y1 && e[2] <= w.hTop)) return 0;
  if (e[2] < w.floorAt(e[0], e[1]) + BAKE.margin || e[2] < w.cellG(e[0], e[1]) + DRONE.clear + 1) return 0;
  const v = lookAt(e, [s.x, s.y, s.z]);
  if (v.pitch < 182) return 0;
  if (pitchFloor(e, v.yaw, w.aspect, w.rect, w.gMin) > v.pitch - BAKE.floorGap) return 0;
  const vis = visibleCount(w, s, e);
  if (vis < BAKE.visNeed) return 0;
  if (nearWall(w, e, v.yaw, v.pitch, w.aspect) > BAKE.wallMax) return 0;
  return 1 + vis / 5;
}
// 近：另加 1.2×高度（高塔整座放得進直式畫面，不切頂；r4 樣片鐘樓 16 格太近）
export function dRange(s) { const dMin = Math.max(14, s.R * 0.7 + 6, s.H * 1.2), dMax = Math.min(130, Math.max(dMin * 2.5, s.R * 3 + 30)); return [dMin, dMax]; } // 近：外接圓 0.7 倍＋6（大建物從斜前方 30 格看就夠滿）；遠：主體還佔得住畫面
export function shellsOf(w, s) {
  const nT = Math.round(360 / BAKE.thetaStep), P = BAKE.phi, nP = P.length, nD = BAKE.dNodes, [dMin, dMax] = dRange(s);
  const D = Array.from({ length: nD }, (_, k) => dMin * (dMax / dMin) ** (k / (nD - 1)));
  const node = new Float32Array(nT * nP * nD), at = (i, j, k) => (((i % nT) + nT) % nT) * nP * nD + j * nD + k;
  for (let i = 0; i < nT; i++) for (let j = 0; j < nP; j++) for (let k = 0; k < nD; k++) node[at(i, j, k)] = nodeOk(w, s, eyeOf(s, i * BAKE.thetaStep, P[j], D[k]));
  // 小格（i..i+1, j..j+1, k..k+1）8 個角都合格、中心也合格才算（保守取樣）
  const cell = new Float32Array(nT * (nP - 1) * (nD - 1)), cAt = (i, j, k) => (((i % nT) + nT) % nT) * (nP - 1) * (nD - 1) + j * (nD - 1) + k;
  for (let i = 0; i < nT; i++) for (let j = 0; j < nP - 1; j++) for (let k = 0; k < nD - 1; k++) {
    let q = 0, ok = true;
    for (let c = 0; c < 8 && ok; c++) { const v = node[at(i + (c & 1), j + ((c >> 1) & 1), k + ((c >> 2) & 1))]; if (!v) ok = false; q += v; }
    if (ok && !nodeOk(w, s, eyeOf(s, (i + 0.5) * BAKE.thetaStep, (P[j] + P[j + 1]) / 2, Math.sqrt(D[k] * D[k + 1])))) ok = false;
    cell[cAt(i, j, k)] = ok ? q / 8 : 0;
  }
  // 貪婪合併成盒子：挑剩下品質最高的小格，先沿 θ 兩邊拉到最長、再沿 φ、再沿 d（Lino 2015 區間）
  const used = new Uint8Array(cell.length), boxes = [];
  const free = (i, j, k) => cell[cAt(i, j, k)] > 0 && !used[cAt(i, j, k)];
  for (let guard = 0; guard < 400 && boxes.length < BAKE.maxBoxes; guard++) {
    let best = -1, bq = 0;
    for (let c = 0; c < cell.length; c++) if (cell[c] > bq && !used[c]) { bq = cell[c]; best = c; }
    if (best < 0) break;
    const i0 = Math.floor(best / ((nP - 1) * (nD - 1))), j0 = Math.floor(best / (nD - 1)) % (nP - 1), k0 = best % (nD - 1);
    let ia = i0, ib = i0, ja = j0, jb = j0, ka = k0, kb = k0;
    const all = (a, b, c, d, e, f) => { for (let i = a; i <= b; i++) for (let j = c; j <= d; j++) for (let k = e; k <= f; k++) if (!free(i, j, k)) return false; return true; };
    // 六個面輪流各往外長一格（不先把 θ 拉到底：那樣長出細長條，φ、d 再也長不動）
    for (let grew = true; grew;) {
      grew = false;
      if (ib - ia + 1 < nT && all(ib + 1, ib + 1, ja, jb, ka, kb)) { ib++; grew = true; }
      if (ib - ia + 1 < nT && all(ia - 1, ia - 1, ja, jb, ka, kb)) { ia--; grew = true; }
      if (ja > 0 && all(ia, ib, ja - 1, ja - 1, ka, kb)) { ja--; grew = true; }
      if (jb < nP - 2 && all(ia, ib, jb + 1, jb + 1, ka, kb)) { jb++; grew = true; }
      if (ka > 0 && all(ia, ib, ja, jb, ka - 1, ka - 1)) { ka--; grew = true; }
      if (kb < nD - 2 && all(ia, ib, ja, jb, kb + 1, kb + 1)) { kb++; grew = true; }
    }
    let q = 0, n = 0;
    for (let i = ia; i <= ib; i++) for (let j = ja; j <= jb; j++) for (let k = ka; k <= kb; k++) { used[cAt(i, j, k)] = 1; q += cell[cAt(i, j, k)]; n++; }
    if (ib - ia + 1 < BAKE.minTheta || jb - ja + 1 < BAKE.minPhi || kb - ka + 1 < BAKE.minD) continue; // 太小拍不出動作
    boxes.push({ ta: ia * BAKE.thetaStep, tb: (ib + 1) * BAKE.thetaStep, pa: P[ja], pb: P[jb + 1], da: D[ka], db: D[kb + 1], q: q / n });
  }
  const ok = cell.reduce((n, v) => n + (v > 0), 0);
  return { boxes, coverage: ok / cell.length };
}
// 正俯視（TOP／TIL 用）：主體正上方，離主體頂 h 的高度範圍，畫面朝正下方不露白、不撞
export function topRange(w, s) {
  const ok = h => { const e = [s.x, s.y, h], b = w.boxAt(h); return e[0] >= b.x0 && e[0] <= b.x1 && e[1] >= b.y0 && e[1] <= b.y1 && h <= w.hTop && h >= w.floorAt(s.x, s.y) + BAKE.margin + 2 && pitchFloor(e, 0, w.aspect, w.rect, w.gMin) <= 268; };
  let a = null, b = null;
  for (let h = s.g + s.H + 30; h <= s.g + s.H + 90; h += 2) if (ok(h) && ok(h + 2)) { a ??= h; b = h + 2; } else if (a !== null) break;
  return a === null ? null : [a, b];
}
// 高度柱場（PLAN §3.5 col）：8×8 格一塊，存這塊外擴 r＋1 內最高柱頂＋r＋1（0.5 格量化），鏡與鏡之間的連接段 O(1) 查不撞
export function colField(w) {
  const C = BAKE.colCell, cw = Math.ceil(w.W / C), ch = Math.ceil(w.H / C), base = Math.floor(w.gMin), data = new Uint8Array(cw * ch), pad = DRONE.r + 1;
  for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
    let m = -Infinity;
    for (let y = j * C - pad; y <= (j + 1) * C + pad; y += 0.5) for (let x = i * C - pad; x <= (i + 1) * C + pad; x += 0.5) m = Math.max(m, w.solid(x, y));
    data[j * cw + i] = Math.min(255, Math.max(0, Math.ceil((m + pad - base) * 2)));
  }
  return { cell: C, w: cw, h: ch, base, data };
}

export function bakeMap(map, rawIn, over = {}) {
  const raw = decodeRaw(rawIn), w = worldOf(raw), subjects = [];
  for (const s of subjectsOf(raw, w, over)) {
    const f = frontOf(s, w), sh = shellsOf(w, s), top = topRange(w, s);
    const frontBoxes = sh.boxes.filter(b => sectorHits(b, f.front, f.spread)).length;
    subjects.push({ ...s, ...f, boxes: sh.boxes, coverage: sh.coverage, topH: top, frontBoxes });
  }
  const kept = subjects.filter(s => s.frontBoxes > 0 || s.topH);
  const col = colField(w);
  const report = { summary: { subjects: kept.length, dropped: subjects.length - kept.length, boxes: kept.reduce((n, s) => n + s.boxes.length, 0), tiers: [3, 2, 1].map(t => kept.filter(s => s.tier === t).length) },
    subjects: subjects.map(s => ({ label: s.label, kind: s.kind, tier: s.tier, at: [Math.round(s.x), Math.round(s.y)], R: +s.R.toFixed(1), H: +s.H.toFixed(1), front: s.front, spread: s.spread, boxes: s.boxes.length, frontBoxes: s.frontBoxes, coverage: +s.coverage.toFixed(3), top: s.topH, names: s.names, kept: kept.includes(s) })) };
  return { w, subjects: kept, col, report };
}
// 盒子的 θ 範圍和正面扇形（front ± spread）有沒有交集
export function sectorHits(b, front, spread) {
  if (spread >= 180) return true;
  for (let t = b.ta; t <= b.tb; t += 2.5) if (angDiff(t, front) <= spread) return true;
  return false;
}
const q1 = v => Math.round(v * 10) / 10;
// 每城一個表（PLAN §3.5；r4 版 schema：沒有通道管道、沒有柱高圖指紋——列在 REPORT 沒做的事）
export function encodeTable(map, baked, src) {
  const { w, subjects, col } = baked;
  return { schema: 'odin-drone-auto/1', map, algo: ALGO, src, aspect: +BAKE.aspect.toFixed(4),
    rect: [w.box.x0, w.box.y0, w.box.x1, w.box.y1].map(q1), safeY: q1(col.base + Math.max(...col.data) / 2 + 2),
    // 主體：[種類, 名稱, 重要度, x, y, z, R, H, 正面方位, 正面範圍, 地面]
    subjects: subjects.map(s => [s.kind, s.label, s.tier, q1(s.x), q1(s.y), q1(s.z), q1(s.R), q1(s.H), s.front, s.spread, q1(s.g)]),
    // 殼：[主體索引, θa, θb, φa, φb, da, db, 品質]（量化往內收：下界進位、上界捨去，手機拿到的範圍不比驗過的大）
    shells: subjects.flatMap((s, i) => s.boxes.map(b => [i, Math.ceil(b.ta), Math.floor(b.tb), Math.ceil(b.pa), Math.floor(b.pb), Math.ceil(b.da * 10) / 10, Math.floor(b.db * 10) / 10, +b.q.toFixed(2)])),
    tops: subjects.flatMap((s, i) => (s.topH ? [[i, Math.ceil(s.topH[0]), Math.floor(s.topH[1])]] : [])),
    col: { cell: col.cell, w: col.w, h: col.h, base: col.base, data: Buffer.from(col.data).toString('base64') } };
}

// 總覽圖（SVG，離線給使用者／審查看；PLAN §3.7）：俯視高度灰階、主體圓圈＋編號＋名稱、正面箭頭、每個殼畫成扇形
export function overviewSvg(map, rawIn, baked) {
  const w = baked.w, S = 3, out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${w.W * S}" height="${w.H * S + 40}" font-family="sans-serif">`, `<rect width="100%" height="100%" fill="#111"/>`];
  const Y = y => (w.H - 1 - y) * S; // 地圖 y 往北＝畫面往上
  for (let y = 0; y < w.H; y += 2) for (let x = 0; x < w.W; x += 2) { const h = w.solid(x, y) - w.cellG(x, y), g = w.walkable(x, y) ? 70 : 35, v = Math.min(255, Math.round(g + Math.max(0, h) * 6)); out.push(`<rect x="${x * S}" y="${Y(y) - S}" width="${2 * S}" height="${2 * S}" fill="rgb(${v},${v},${v})"/>`); }
  const b = w.box; out.push(`<rect x="${b.x0 * S}" y="${Y(b.y1)}" width="${(b.x1 - b.x0) * S}" height="${(b.y1 - b.y0) * S}" fill="none" stroke="#4af" stroke-dasharray="6 4"/>`);
  const colors = { 3: '#ff5a5a', 2: '#ffb03a', 1: '#5ad1ff' };
  baked.subjects.forEach((s, i) => {
    for (const bx of s.boxes) {
      const arc = (r, a) => [(s.x + Math.sin(a * DEG) * r) * S, Y(s.y + Math.cos(a * DEG) * r)];
      const [x1, y1] = arc(bx.db, bx.ta), [x2, y2] = arc(bx.db, bx.tb), [x3, y3] = arc(bx.da, bx.tb), [x4, y4] = arc(bx.da, bx.ta), big = bx.tb - bx.ta > 180 ? 1 : 0;
      out.push(`<path d="M${x1} ${y1} A${bx.db * S} ${bx.db * S} 0 ${big} 1 ${x2} ${y2} L${x3} ${y3} A${bx.da * S} ${bx.da * S} 0 ${big} 0 ${x4} ${y4}Z" fill="${colors[s.tier]}" fill-opacity="0.12" stroke="${colors[s.tier]}" stroke-opacity="0.4"/>`);
    }
    const fx = (s.x + Math.sin(s.front * DEG) * (s.R + 10)) * S, fy = Y(s.y + Math.cos(s.front * DEG) * (s.R + 10));
    out.push(`<circle cx="${s.x * S}" cy="${Y(s.y)}" r="${s.R * S}" fill="none" stroke="${colors[s.tier]}" stroke-width="2"/>`);
    if (s.spread < 180) out.push(`<line x1="${s.x * S}" y1="${Y(s.y)}" x2="${fx}" y2="${fy}" stroke="#fff" stroke-width="2"/>`);
    out.push(`<text x="${s.x * S + 4}" y="${Y(s.y) - 4}" fill="#fff" font-size="13">${i} ${s.label}</text>`);
  });
  out.push(`<text x="8" y="${w.H * S + 26}" fill="#ddd" font-size="16">${map}：主體 ${baked.subjects.length}（紅＝地標、橙＝次地標、藍＝大建物）；扇形＝安全觀看殼；白線＝正面</text></svg>`);
  return out.join('\n');
}
