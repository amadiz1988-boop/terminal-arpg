// G8L-211 城鎮自動探索：烘焙分析（只在建置機跑，不進手機 bundle）。g211-drone-auto PLAN r3 §3 的主體判定照舊；g211-town-auto 起鏡頭全部在手機現場排，
// 表只留兩樣：①主體：獨一無二的大模型、噴水池、城堡、教堂、鐘樓、城門、拱門、橋、宮殿、亭、雕像（重複出現的同款房屋不收）和它的正面；
// ③地面標記（kindsOf）：4×4 格一塊，1＝黑地（最外圈光照全黑的邊；整片黑的貼圖飛行時不畫）、2＝房子與地標、3＝牆與樹；運鏡用它避開黑面、避開只剩城牆與天空的畫面。
// ②門洞：可走、上面有屋頂、淨空夠空拍機平飛穿過、兩頭都通的直線（gatesOf）。
// 原廠對照：RO 客戶端的地圖沒有任何地標／鏡頭資料（只有 RSW 模型清單，Loaders/World.js:190-205）；模型分類照畫面增強烘焙同一做法，看原廠 RSM 檔名
//   （韓文就是物件名，bake-odin-gfx-scene.mjs:3-5）。柱高圖、飛行框都 import 手動空拍機同一份函式（odin-drone.mjs），不另寫一套。
import { boxesOf, boxIndex, DRONE, EMPTY, dilate } from '../../ops/ro-stack/dashboard/odin-drone.mjs';

export const ALGO = 'town-auto-5'; // 判斷常數或演算法改了就改這個字串（輸入指紋含它，所有城重烘）
export const BAKE = Object.freeze({
  frontSpread: 60, // 正面 ±60°（r4 使用者：要拍到正面）
  buildingMinR: 6, // 建築類（宮殿、教堂、店、公會…）外接圓半徑 < 6 格不當主體
  clusterGap: 6, // 兩個候選模型外框相距 < 6 格就合成同一個主體（拱門＋握手石像、噴水池＋銅像）
  gateClear: 4, gateOut: 10, gateLong: 16, // 門洞：淨空 ≥ 4 格（離地 2＋半徑 1.5＋餘量）、兩頭各要有 10 格直路、洞深 ≤ 16 格
  // r5（中控看片：民宅仍被當主體）：一般建築只收「全城唯一的模型」且體積排前 bigTop 名、又至少是重複民宅中位體積的 bigK 倍；地標類（字典 tier ≥ 2）同款最多
  // landmarkRepeat 座（普隆德拉兩座鐘樓、三座城門是成對的地標，不是民宅）；超過就是街景小物（斐揚 8 座小橋）
  bigTop: 3, bigK: 2.5, landmarkRepeat: 4, enough: 6, // enough：主體不到 6 個就從不是民宅、同款 ≤ 2 棟的大建物由大到小補
});

// ---- 主體字典（看 RSM 檔名；韓文是原廠物件名）。tier 3＝地標（出現機率最高）、2＝次地標、1＝獨一無二的大建物。
const LEX = [
  [/대성당|성당|교회/, 'church', '大聖堂', 3],
  [/성입구$|성$|^성_(중앙|입구)/, 'castle', '城堡', 3],
  [/신전|피라미드|스핑크스/, 'temple', '神殿', 3],
  [/불상|부처/, 'statue', '佛像', 3],
  [/^절|사원|사찰|파고다/, 'temple', '寺院', 3],
  [/수도원(?!나무)/, 'temple', '修道院', 3], [/신사입구|신사$/, 'temple', '神社', 3], [/천수각/, 'castle', '天守閣', 3], [/곤륜(천|풍|지)$|중정문/, 'palace', '崑崙殿', 3],
  [/카지노/, 'hall', '賭場', 3], [/카프라본사/, 'hall', '卡普拉總部', 3], [/추장집/, 'hall', '酋長家', 3],
  [/등대/, 'tower', '燈塔', 3],
  [/풍차/, 'tower', '風車', 3],
  [/비공정|비행선/, 'ship', '飛空艇', 3],
  [/범선|함선|유람선/, 'ship', '帆船', 3],
  [/성_앞문|성문|대문/, 'gate', '城門', 3],
  [/다리입구|아치/, 'arch', '拱門', 3],
  [/궁(?!이)/, 'palace', '宮殿', 3], // 아궁이＝灶，不是宮
  [/분수/, 'fountain', '噴水池', 3],
  [/시계탑(?!벽)/, 'clock', '鐘樓', 3],
  [/다리/, 'bridge', '橋', 2],
  [/동상|석상|조각상/, 'statue', '雕像', 2],
  [/팔각정|육각정|정자/, 'pavilion', '亭子', 2],
  [/탑/, 'tower', '塔', 2],
  [/아레나|경기장|투기장/, 'hall', '競技場', 2],
  [/학교|academy|대학/i, 'hall', '學院', 2],
  [/길드|연금술사$|소서러$|전직소/, 'hall', '公會', 2], [/박물관$/, 'hall', '博物館', 2], [/연구소|과학자건물/, 'hall', '研究所', 2], [/기차역/, 'hall', '火車站', 2], [/공항건물01/, 'hall', '機場', 2], [/호텔/, 'hall', '飯店', 2],
  [/공장|제철|발전/, 'hall', '工廠', 2],
  [/크레인/, 'tower', '吊車', 2],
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
  const types = typeof raw.types === 'string' ? bin(raw.types, Uint8Array) : raw.types, under = typeof raw.under === 'string' ? bin(raw.under, Int16Array) : raw.under;
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], anims = raw.inst.filter(i => i.a).flatMap(({ box: [x0, y0, x1, y1, h0, h1] }) => boxesOf({ min: [x0 + 0.5, -h1, y0 + 0.5], max: [x1 + 0.5, -h0, y1 + 0.5] }, [I])); // 會動的模型（鐘樓、飛空艇、有招牌的店）：舞台當方盒擋（odin-hunt-stage.mjs anims），這裡同一份
  return { ...raw, anims, ground, top, types, under, dark: typeof raw.dark?.dark === 'string' ? { ...raw.dark, dark: bin(raw.dark.dark, Uint8Array) } : raw.dark };
}

// 世界查詢（實體座標：格中心是整數；柱子 0.5 格一根，同 odin-drone.mjs pillarAt）
export function worldOf(raw) {
  const { W, H, ground, top, types } = raw, P = DRONE.per, PW = W * P, PH = H * P, water = Number.isFinite(raw.water) ? raw.water : -Infinity;
  const topR = dilate(top, PW, PH);
  const cellG = (x, y) => { const i = Math.round(x), j = Math.round(y); if (i < 0 || j < 0 || i >= W || j >= H) return -Infinity; return Math.max(ground[j * W + i], water); };
  const col = (arr, x, y) => { const i = Math.floor((x + 0.5) * P), j = Math.floor((y + 0.5) * P); if (i < 0 || j < 0 || i >= PW || j >= PH) return -Infinity; const v = arr[j * PW + i]; return v === EMPTY ? -Infinity : v / DRONE.unit; };
  const anims = raw.anims ?? [], animAt = boxIndex(anims), realAt = boxIndex(anims.map(([x0, y0, x1, y1, t]) => [x0 + DRONE.r, y0 + DRONE.r, x1 - DRONE.r, y1 - DRONE.r, t])), solid = (x, y) => Math.max(cellG(x, y), col(top, x, y), realAt(x, y)); // 這一點最高的實體（地面或模型）
  const walkable = (x, y) => { const i = Math.round(x), j = Math.round(y); return i >= 0 && j >= 0 && i < W && j < H && (types[j * W + i] & 2) !== 0; };
  let gMin = Infinity; for (let i = 0; i < ground.length; i++) gMin = Math.min(gMin, ground[i]);
  const floorAt = (x, y) => { const r = DRONE.r; return Math.max(Math.max(cellG(x, y), cellG(x - r, y - r), cellG(x + r, y - r), cellG(x - r, y + r), cellG(x + r, y + r)) + DRONE.clear, Math.max(col(topR, x, y), animAt(x, y)) + r + DRONE.roof); };
  return { W, H, cellG, solid, walkable, floorAt, topR, gMin, box: raw.box, colTop: (x, y) => Math.max(col(topR, x, y), animAt(x, y)) };
}

// ---- ① 主體
const WALL = /벽|담|울타리|기둥|받침|바닥|계단|바늘/; // 城牆、圍牆、柱、台階、鐘的指針：就算名字裡有「宮」「城」也不是主體（斐揚 뉴궁외벽＝宮殿外牆）
export function classify(name) {
  if (WALL.test(name) && !/시계탑/.test(name)) return null;
  for (const [re, kind, label, tier] of LEX) if (re.test(name)) return { kind, label, tier };
  if (SKIP.test(name)) return null;
  return { kind: 'building', label: '建築', tier: 1 };
}
const BUILDING = new Set(['palace', 'church', 'shop', 'hall', 'building', 'temple']);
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
  for (const r of rows) { // rows 已由大到小排
    if (new Set(picks.map(p => p.inst.name)).size >= BAKE.enough) break;
    const row = table.find(t => t.name === r.name); if (!r.c || r.count > 2 || r.c.kind === 'stall' || row.verdict === '收' || !Number.isFinite(r.vol)) continue;
    row.verdict = '收'; row.why = '主體太少，由大到小補'; for (const inst of r.inst) picks.push({ inst, c: r.c, n: r.count });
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
    if (Hh < 4 && c.kind !== 'fountain' && c.kind !== 'bridge') continue; // 貼地的（崑崙殿的泉、普隆德拉的門檻）看不出是什麼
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

// ---- ③ 門洞（使用者 12/06「城門、凱旋門…都可以有一些穿越這些城門的鏡頭」）
// raw.under：每根柱子（0.5 格）上模型離地最低的那一面，負值（bake 入口用負高度的 buildTop 算，EMPTY＝沒有）。一塊「頭上有屋頂、整個球放得下」的可走格，
// 找最短的一條直線穿過去，兩頭都要有直路。回傳 [x0, y0, x1, y1（兩端，已含外面那段）, 地面, 洞頂能飛多高]。
const TREE = /나무|야자|잎|덤불|소나무|벗|꽃/;
export function gatesOf(raw, w) {
  if (!raw.under) return [];
  const P = DRONE.per, PW = raw.W * P, PH = raw.H * P, rad = Math.ceil(DRONE.r * P), low = dilate(raw.under, PW, PH, rad), need = BAKE.gateClear; // 取負之後的最大值＝周圍 r 格內最低的底面
  const xy = at => [(at % PW + 0.5) / P - 0.5, (Math.floor(at / PW) + 0.5) / P - 0.5];
  const roomAt = (x, y) => { const i = Math.floor((x + 0.5) * P), j = Math.floor((y + 0.5) * P); if (i < 0 || j < 0 || i >= PW || j >= PH) return -1; const v = low[j * PW + i]; return v === EMPTY ? Infinity : -v / DRONE.unit - w.cellG(x, y); };
  const roofed = at => { const [x, y] = xy(at), c = roomAt(x, y); return c >= need && c < 60 && w.walkable(x, y) && raw.top[at] !== EMPTY && raw.top[at] / DRONE.unit - w.cellG(x, y) > need; };
  const seen = new Uint8Array(PW * PH), out = [];
  for (let s = 0; s < seen.length; s++) {
    if (seen[s] || raw.top[s] === EMPTY || !roofed(s)) continue;
    const part = [], stack = [s]; seen[s] = 1;
    while (stack.length) { const at = stack.pop(); part.push(at); for (const k of [at - 1, at + 1, at - PW, at + PW]) if (k >= 0 && k < seen.length && !seen[k] && raw.top[k] !== EMPTY && roofed(k)) { seen[k] = 1; stack.push(k); } }
    if (part.length < 4) continue;
    const [mx0, my0] = part.map(xy).reduce((a, b) => [a[0] + b[0] / part.length, a[1] + b[1] / part.length], [0, 0]); let best = null; // 從最靠近中間的點開始找：路線走在洞的正中
    for (const at of part.map(at => [Math.hypot(xy(at)[0] - mx0, xy(at)[1] - my0), at]).sort((a, b) => a[0] - b[0]).slice(0, 12).map(x => x[1])) for (let a = 0; a < 180; a += 15) {
      const [cx, cy] = xy(at), ux = Math.sin(a * DEG), uy = Math.cos(a * DEG), ends = []; let top = Infinity, inside = 0;
      for (const k of [-1, 1]) {
        let d = 0, clear = 0;
        for (; clear < BAKE.gateOut && d < BAKE.gateLong + BAKE.gateOut; d += 0.5) {
          const x = cx + ux * d * k, y = cy + uy * d * k, g = w.cellG(x, y), c = roomAt(x, y);
          if (!(c >= need) || !w.walkable(x, y)) break;
          if (w.floorAt(x, y) <= g + 3) clear += 0.5; else { clear = 0; inside += 0.5; top = Math.min(top, g + c - DRONE.r - 0.2); }
        }
        if (clear >= BAKE.gateOut) ends.push([cx + ux * d * k, cy + uy * d * k]);
      }
      if (ends.length === 2 && inside >= 1 && inside <= BAKE.gateLong && (!best || inside < best.inside)) best = { inside, ends, top, g: w.cellG(cx, cy) };
    }
    if (!best) continue;
    const mx = (best.ends[0][0] + best.ends[1][0]) / 2, my = (best.ends[0][1] + best.ends[1][1]) / 2, over = raw.inst.filter(i => mx >= i.box[0] - 1 && mx <= i.box[2] + 1 && my >= i.box[1] - 1 && my <= i.box[3] + 1 && i.box[5] - best.g > need);
    if (!over.length || over.every(i => TREE.test(i.name))) continue; // 樹冠底下、遮陽布的縫不算門
    if (out.length < 12 && out.every(o => Math.hypot((o[0] + o[2]) / 2 - mx, (o[1] + o[3]) / 2 - my) >= 12)) out.push([...best.ends[0], ...best.ends[1], best.g, best.top, over.find(i => !TREE.test(i.name)).name]);
  }
  return out;
}

// GND 的地面格（2×2 GAT 格一片）：光照幾乎全黑、或緊鄰地圖外緣或空洞而且光照圖有一成以上全黑的＝1（最外圈那條黑邊）。
// 整片黑的 BLACK／BACKSIDE 貼圖不算：飛行時不畫（odin-hunt-stage.mjs hideVoid），看到的是後面的天空。
// 沒有上面那片的洞不算：畫出來是天空色，不是黑的（用樣片像素對過，REPORT「黑面」）。讀法照 Legacy Loaders/Ground.js（header、貼圖名、光照、tile 40 bytes、surface 28 bytes）。
// bytesOf(name)：素材位元組。回傳 { w, h, dark }
export function darkTiles(buf, bytesOf) {
  let p = 6; const u = () => { const v = buf.readUInt32LE(p); p += 4; return v; };
  const w = u(), h = u(); p += 4; const n = u(), len = u(), tex = [];
  for (let i = 0; i < n; i++, p += len) { const s = buf.subarray(p, p + len), z = s.indexOf(0); tex.push(s.subarray(0, z < 0 ? len : z).toString('latin1')); }
  const lights = u(), per = u() * u() * u(), L = p; p += lights * per * 4; const tiles = u(), T = p; p += tiles * 40; const S = p, seen = new Map();
  const bright = name => { if (!seen.has(name)) seen.set(name, luma(bytesOf(`data/texture/${name.split(String.fromCharCode(92)).join('/')}`))); return seen.get(name); };
  const dark = new Uint8Array(w * h), none = i => { const up = buf.readInt32LE(S + i * 28 + 16); return up < 0 || up >= tiles; };
  const rim = i => { const x = i % w, y = (i - x) / w; return x === 0 || y === 0 || x === w - 1 || y === h - 1 || none(i - 1) || none(i + 1) || none(i - w) || none(i + w); };
  for (let i = 0; i < dark.length; i++) {
    if (none(i)) continue;
    const t = T + buf.readInt32LE(S + i * 28 + 16) * 40, l = buf.readUInt16LE(t + 34); let sum = 0, pitch = 0; if (l < lights) for (let k = 0; k < per; k++) { const v = buf[L + l * per * 4 + k]; sum += v; if (v < 16) pitch++; } else sum = 255 * per;
    dark[i] = bright(tex[buf.readUInt16LE(t + 32)]) >= 5 && ((sum / per < 12) || (pitch > per * 0.1 && rim(i))) ? 1 : 0;
  }
  return { w, h, dark };
}
// BMP（8 或 24 位元）的平均亮度；讀不到、不是 BMP 當成亮的（不擋）
export function luma(b) {
  if (!b || b[0] !== 0x42) return 255;
  const off = b.readUInt32LE(10), pal = 14 + b.readUInt32LE(14), w = b.readInt32LE(18), h = Math.abs(b.readInt32LE(22)), bpp = b.readUInt16LE(28), row = Math.ceil((w * bpp) / 32) * 4; let s = 0, n = 0;
  if (bpp !== 8 && bpp !== 24) return 255;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2, n++) { const i = bpp === 8 ? pal + b[off + y * row + x] * 4 : off + y * row + x * 3; s += 0.11 * b[i] + 0.59 * b[i + 1] + 0.3 * b[i + 2]; }
  return s / n;
}
export function kindsOf(raw, w) {
  const C = 4, cw = Math.ceil(raw.W / C), ch = Math.ceil(raw.H / C), out = new Uint8Array(cw * ch);
  const mark = (box, v, grow) => { for (let j = Math.max(0, Math.floor((box[1] - grow) / C)); j <= Math.min(ch - 1, Math.floor((box[3] + grow) / C)); j++) for (let i = Math.max(0, Math.floor((box[0] - grow) / C)); i <= Math.min(cw - 1, Math.floor((box[2] + grow) / C)); i++) if (v === 2 || out[j * cw + i] !== 2) out[j * cw + i] = v; };
  if (raw.dark) for (let y = 0; y < raw.dark.h; y++) for (let x = 0; x < raw.dark.w; x++) { // 水面蓋住的、有房子蓋住的洞看不到
    const gx = x * 2 + 0.5, gy = y * 2 + 0.5; if (raw.dark.dark[y * raw.dark.w + x] && !(Number.isFinite(raw.water) && w.cellG(gx, gy) <= raw.water + 0.01) && w.solid(gx, gy) - w.cellG(gx, gy) < 1) mark([gx, gy, gx, gy], 1, 0);
  }
  for (const i of raw.inst) { const [x0, y0, x1, y1, , h1] = i.box, hgt = h1 - w.cellG((x0 + x1) / 2, (y0 + y1) / 2); if (!(hgt >= 3 && hgt < 1e4)) continue; mark([x0, y0, x1, y1], (classify(i.name) || HOUSE.test(i.name)) && hgt >= 5 && Math.min(x1 - x0, y1 - y0) >= 4 ? 2 : 3, 1.5); }
  return { cw, runs: rle(out) };
}
const rle = a => { const out = []; for (let i = 0; i < a.length;) { let n = 1; while (i + n < a.length && a[i + n] === a[i]) n++; out.push(a[i] + n.toString(36)); i += n; } return out.join(','); };

export function bakeMap(map, rawIn, over = {}) {
  const raw = decodeRaw(rawIn), w = worldOf(raw);
  // 模型外框會比真的高很多（艾音布羅克鐵塔外框 30 格、畫面上沒有塔；崑崙殿的泉 30 格其實貼地）：高度一律改用框內實際最高的柱子
  raw.inst = raw.inst.map(i => { const [x0, y0, x1, y1, h0, h1] = i.box; let top = -Infinity; for (let y = y0; y <= y1; y += 0.5) for (let x = x0; x <= x1; x += 0.5) top = Math.max(top, w.solid(x, y)); return Number.isFinite(top) ? { ...i, box: [x0, y0, x1, y1, h0, Math.min(h1, top)] } : i; });
  const subjects = subjectsOf(raw, w, over).map(s => ({ ...s, ...frontOf(s, w) })), gates = gatesOf(raw, w), kinds = kindsOf(raw, w);
  return { w, subjects, gates, kinds, report: { summary: { subjects: subjects.length, tiers: [3, 2, 1].map(t => subjects.filter(s => s.tier === t).length), gates: gates.length },
    subjects: subjects.map(s => ({ label: s.label, kind: s.kind, tier: s.tier, at: [Math.round(s.x), Math.round(s.y)], R: +s.R.toFixed(1), H: +s.H.toFixed(1), front: s.front, spread: s.spread, names: s.names })), gates: gates.map(g => g.map(v => (typeof v === 'number' ? +v.toFixed(1) : v))) } };
}
const q1 = v => Math.round(v * 10) / 10;
export function encodeTable(map, { subjects, gates, kinds }, src) {
  return { schema: 'odin-drone-auto/3', map, algo: ALGO, src,
    // 主體：[種類, 名稱, 重要度, x, y, z, R, H, 正面方位, 正面範圍, 地面]；門洞：[x0, y0, x1, y1, 地面, 洞頂能飛多高]
    subjects: subjects.map(s => [s.kind, s.label, s.tier, q1(s.x), q1(s.y), q1(s.z), q1(s.R), q1(s.H), s.front, s.spread, q1(s.g)]), gates: gates.map(g => g.slice(0, 6).map(q1)), kinds: [kinds.cw, kinds.runs] }; // kinds：[一列幾塊, 連續長度編碼（類別＋長度的 36 進位）]
}
