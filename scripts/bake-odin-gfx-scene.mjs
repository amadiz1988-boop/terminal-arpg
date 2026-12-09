// G8L-211 畫面增強 第二段（g211-gfx-style R6）：每張地圖的「場景清單」，烘焙腳本（bake-odin-gfx-light.mjs）離線產生、寫進 manifest：
//   sway：會隨風擺的模型貼圖（樹、草、花、樹叢、旗幟／布幔）；building：房屋的貼圖（夜裡窗戶透光）；lamp：燈的貼圖（夜裡燈罩發光）；
//   lights：夜裡亮的點光源（原廠 RSW 的光源物件＋路燈／火把／燈籠模型的位置）；particle：風裡飄什麼。
// 判斷方法（使用者 12/08：要附清單和判斷方法，房屋和石頭不能動）：看原廠 RSM 檔名（韓文，原廠客戶端 data\model\ 的檔名就是物件名稱），
//   不看貼圖長相。一張貼圖可能被好幾種模型共用（例：世界樹 splen_red 同時在方壁和花草上），所以「全部用到它的模型都是植物」才擺，
//   有任何一個是房屋就算房屋；燈只收只被燈用的貼圖。
// 借鏡：原廠客戶端自己也是靠 RSM 名稱／資料夾分類（rAthena 無此資料；roBrowser Loaders/World.js:190-244 讀 RSW 物件、Model.js:1125 放置），
//   世界座標換算照 Model.js:1129（位置＋GND 寬高）。
export const RULES = Object.freeze({
  // 擺：樹、草、花、樹叢、葉、竹、蘆葦、旗、布幔；不擺：房屋、牆、底座、樹墩、箱子、地上的落葉、藤蔓主幹、石頭、香菇、家具、燈
  sway: /나무|풀|꽃|덤불|잎|대나무|갈대|야자|버드|깃발|휘장|넝쿨|선인장|bush|tree|grass|flower|flag/i,
  noSway: /기둥|조각|등걸|민가|벽|받침|밑둥|상자|바닥|줄기|바위|돌|버섯|의자|테이블|울타리|가로등|등불|램프|집|성_|다리|문|간판|수레|드럼|무덤|동상|분수/,
  lamp: /가로등|횃불|양초|아궁이|등불|등롱|초롱|램프|랜턴|모닥불|화로|촛대|촛불|화톳불|lamp|torch|lantern/i,
  building: /민가|상점|여관|주점|교역소|도서관|협회|기사단|성당|무기점|도구점|창고|소개소|시계탑|건물|사령실|연구실|감옥|초소|가옥|주택|교회|학교|관청|공방|공장|은행|병원|탑|궁|house|shop|inn/i,
});
// 各城夜景特色（使用者 12/08：普隆德拉路燈、艾音布羅克工廠火光、斐揚燈籠、天津／崑崙／洛陽燈籠、吉芬魔法光）：燈的顏色
export const TOWN_LIGHT = Object.freeze({
  default: [1.0, 0.72, 0.42],
  lantern: [1.0, 0.5, 0.26], // 斐揚、天津、崑崙、洛陽、阿育塔亞：紙燈籠偏紅
  magic: [0.62, 0.66, 1.0], // 吉芬：魔法光
  furnace: [1.0, 0.55, 0.22], // 艾音布羅克、里希塔樂鎮：工廠火光
  desert: [1.0, 0.6, 0.3], // R9 夢羅克、維恩斯：屋裡油燈從門窗透出的琥珀色（原廠沒有燈具模型、RSW 也沒有光源，見 HOUSE_LIGHT）
});
// R9（藝術審查 L5「夢羅克夜景太弱，只是變暗的夢羅克」）：沙漠城沒有路燈模型，改在每棟房屋朝鏡頭那一面（地圖南側＝z 小）外 0.6 格放一盞淡暖光，
// 像屋裡點燈從門窗透出來。位置用 RSM 外框（Model.js:336 模型以外框中心放在實例位置；World.js:202-204 位置、縮放已 ÷5＝世界座標）；沒轉角資料，取短邊一半當牆到中心的距離。
export const HOUSE_LIGHT = Object.freeze({ radius: 6, gain: 0.7, height: 1.4, out: 0.6 });
// 斐揚等燈籠城同理：紙格窗白天是亮的、夜裡乘月光變灰，屋前一盞紅橘暖光＝紙窗透燈（R7 起燈籠城不做逐扇窗，見 windowsWanted）。
const HOUSE_LIT = new Set(['desert', 'lantern']);
// R9：同色、1.5 格內的光源只留一盞（斐揚市場燈籠 5 個模型疊在 161,115，一盞就吃滿著色器上限，還占掉每幀 MAX_LIGHTS 的名額）。
export function dedupeLights(lights, near = 1.5) {
  const out = [];
  for (const l of lights) if (!out.some(o => (o[0] - l[0]) ** 2 + (o[2] - l[2]) ** 2 < near * near && o[4] === l[4] && o[5] === l[5] && o[6] === l[6])) out.push(l);
  return out;
}
const TOWN_STYLE = [[/^(?:morocc|veins)$/, 'desert'], [/^(?:payon|pay_|amatsu|gonryun|louyang|ayothaya)/, 'lantern'], [/^(?:geffen|gef_)/, 'magic'], [/^(?:einbroch|einbech|lighthalzen)/, 'furnace']];
export const townStyle = map => TOWN_STYLE.find(([re]) => re.test(map))?.[1] ?? 'default';

const ko = s => new TextDecoder('euc-kr').decode(Buffer.from(String(s), 'latin1')); // RSW／RSM 的檔名是 CP949，Legacy 用 readBinaryString 讀成 latin1
const base = f => ko(f).split('\\').pop().replace(/\.rsm$/i, '');
export function classOf(rsmFile) {
  const n = base(rsmFile);
  if (RULES.lamp.test(n)) return 'lamp';
  if (RULES.building.test(n)) return 'building';
  if (RULES.sway.test(n) && !RULES.noSway.test(n)) return 'sway';
  return 'other';
}
const f32 = l => new Float32Array(new Int32Array([l]).buffer)[0]; // RSW 光源顏色是 float，Legacy World.js:212 用 readLong 讀成整數

// raw：sceneInPage 的輸出 { rsm: { 檔名: { tex, box } }, inst: [{ f, x, y, z, s }], lights: [{ x, y, z, color, range }] }
export function sceneOf(map, raw) {
  const uses = new Map(); // 貼圖 → 用到它的模型分類
  for (const [f, r] of Object.entries(raw.rsm)) for (const t of r.tex ?? []) { const set = uses.get(t) ?? new Set(); set.add(classOf(f)); uses.set(t, set); }
  const sway = [], building = [], lamp = [];
  for (const [t, set] of uses) {
    if (set.size === 1 && set.has('lamp')) lamp.push(t);
    else if (set.size === 1 && set.has('sway')) sway.push(t);
    else if (set.has('building')) building.push(t); // 和房屋共用的貼圖不擺（房屋不能動）
  }
  const color = TOWN_LIGHT[townStyle(map)], lights = [];
  const r3 = x => Math.round(x * 100) / 100;
  for (const i of raw.inst) {
    if (classOf(i.f) !== 'lamp') continue;
    const box = raw.rsm[i.f]?.box, h = box ? (box.max[1] - box.min[1]) * Math.abs(i.s?.[1] ?? 1) : 4;
    lights.push([r3(i.x), r3(i.y - Math.min(h * 0.8, 3.5)), r3(i.z), 8, ...color]); // 光點放在燈罩高度（最高離地 3.5 格：高燈柱的光才照得到地面），半徑 8 格
  }
  if (HOUSE_LIT.has(townStyle(map))) for (const i of raw.inst) {
    const box = raw.rsm[i.f]?.box;
    if (classOf(i.f) !== 'building' || !box) continue;
    const half = Math.min(box.max[0] - box.min[0], box.max[2] - box.min[2]) / 2 * Math.abs(i.s?.[2] ?? 1), H = HOUSE_LIGHT;
    lights.push([r3(i.x), r3(i.y - H.height), r3(i.z - half - H.out), H.radius, ...color.map(c => r3(c * H.gain))]);
  }
  for (const l of raw.lights ?? []) { // 原廠 RSW 光源（原廠拿來烘光照圖的位置）：半徑 ÷5 和座標同單位，限 4～10 格；顏色照原廠
    const c = (l.color ?? []).map(v => (Number.isInteger(v) && Math.abs(v) > 1e6 ? f32(v) : v));
    if (c.length !== 3 || c.some(v => !Number.isFinite(v) || v < 0)) continue;
    lights.push([r3(l.x), r3(l.y), r3(l.z), Math.min(10, Math.max(4, l.range / 5)), ...c.map(v => r3(Math.min(1, v) * 0.6))]); // 原廠拿來烘光照圖的補光，夜裡當環境光、比路燈淡
  }
  const petal = sway.some(t => /sakura/i.test(t));
  const particle = /^(?:morocc|moc_|veins|ve_fild)/.test(map) ? 'sand' : petal ? 'petal' : sway.length ? 'leaf' : null;
  const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return { sway: sway.sort(byName), building: building.sort(byName), lamp: lamp.sort(byName), lights: dedupeLights(lights), particle };
}

// ---- 在瀏覽器裡跑（page.evaluate 序列化）：用 Legacy 自己的 World／Ground／Model 讀 RSW、GND、RSM ----
export async function sceneInPage({ map, aliases }) {
  const { default: FileManager } = await import('/dash/vendor/rbl/Core/FileManager.js');
  const { default: World } = await import('/dash/vendor/rbl/Loaders/World.js');
  const { default: Model } = await import('/dash/vendor/rbl/Loaders/Model.js');
  const { default: Ground } = await import('/dash/vendor/rbl/Loaders/Ground.js');
  FileManager.remoteClient = '/ro/client/rbl/'; FileManager.filesAlias = aliases;
  const BS = String.fromCharCode(92), get = name => new Promise((ok, no) => FileManager.get(name, (d, e) => (d ? ok(d) : no(new Error(`${name} ${e}`)))));
  const w = new World(await get(`data${BS}${aliases[`${map}.rsw`] ?? `${map}.rsw`}`)); // 地圖別名（g8l_hub → splendide），scope.json mapAlias
  const gnd = new Ground(await get(`data${BS}${w.files.gnd}`));
  const rsm = {};
  for (const m of w.models) {
    if (rsm[m.filename]) continue;
    try { const mo = new Model(await get(`data${BS}model${BS}${m.filename}`)); rsm[m.filename] = { tex: mo.textures, box: mo.box ? { min: Array.from(mo.box.min), max: Array.from(mo.box.max) } : null }; } catch { rsm[m.filename] = { tex: [] }; }
  }
  return { rsm, inst: w.models.map(m => ({ f: m.filename, x: m.position[0] + gnd.width, y: m.position[1], z: m.position[2] + gnd.height, s: m.scale })),
    lights: w.lights.map(l => ({ x: l.pos[0] + gnd.width, y: l.pos[1], z: l.pos[2] + gnd.height, color: l.color, range: l.range })) };
}

// ---- R7 窗戶逐扇標記（藝術審查 B2：顏色判斷只亮到窗框碎點，玻璃本身太暗被排除）----
// 離線在每張房屋貼圖上找「比四周牆面暗一截（或偏青藍）、大小像窗、不碰貼圖邊」的區塊，相鄰的窗格合成一扇窗，輸出貼圖座標矩形（0～1，v 向下＝貼圖第一列，
// Legacy 上傳貼圖不翻轉 WebGL.js），夜裡整個矩形透暖光＝玻璃與窗格都在燈裡。px＝RGBA（Uint8，洋紅 255,0,255＝原廠透明色，不算）。
export const WINDOW = Object.freeze({ max: 6, minArea: 0.0012, maxArea: 0.045, minSide: 0.035, minFill: 0.3, aspect: [0.22, 2.6], gap: 2, ring: 0.1, maxSat: 0.22, minWall: 0.3,
  skip: /roof|bak\d|frm\d|flo|shp|open|(?:^|\\)(?:pron_min0(?:2_0[123]|3_0[12])|prontrade_0[134]|al-hou-w[1-4]|pron-tradew2|wepon-wall-[23]|pron-ch[14]|pron-ctwr3|pron-house-5|pron-tl4|moh2-r|mo-shop2|mo-house-wall[12])\.bmp$/i }); // 人工核對（R7 普隆德拉／世界樹／斐揚／夢羅克總表）：屋頂、攤位、花店、蓋子上的暗塊不是窗
// R8（藝術審查 R7-B2 表）：普隆德拉這 20 張只標到半扇／一角、疊框、或標在屋頂／木樑／磚牆上，整張不亮（不亮的窗不違和，半亮的會）
// R9（藝術審查 R7「可上線後再修」夢羅克 4 張，crops/r7/manifest-win-morocc-0.jpg 格 7、8、14、16）：moh2-r 石牆縫、mo-shop2 小點、mo-house-wall1／2 疊框只蓋到百葉窗一部分
export function windowRects(px, w, h, opt = WINDOW, name = '') {
  if (opt.skip?.test(name)) return [];
  const n = w * h, L = new Float32Array(n), key = new Uint8Array(n);
  const vals = [];
  for (let i = 0; i < n; i++) {
    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
    if ((r > 250 && g < 5 && b > 250) || px[i * 4 + 3] < 128) { key[i] = 1; continue; }
    L[i] = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; vals.push(L[i]);
  }
  if (vals.length < n * 0.2) return [];
  vals.sort((a, b) => a - b);
  const wall = vals[vals.length >> 1];
  if (wall < opt.minWall) return []; // 整張偏暗＝屋瓦、木板，暗塊不是窗
  const dark = Math.min(0.24, wall * 0.6);
  const cand = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (key[i]) continue;
    const r = px[i * 4] / 255, g = px[i * 4 + 1] / 255, b = px[i * 4 + 2] / 255;
    const glass = Math.max(g, b) - r > 0.08 && b > r && L[i] < wall * 0.95; // 青、藍玻璃（彩繪窗、綠窗）
    if (L[i] < dark || glass) cand[i] = 1;
  }
  // 連通區塊（4 鄰）→ 外框
  const lab = new Int32Array(n).fill(-1), boxes = [], stack = [];
  for (let s = 0; s < n; s++) {
    if (!cand[s] || lab[s] >= 0) continue;
    const id = boxes.length, bx = { x0: w, y0: h, x1: -1, y1: -1, count: 0 };
    lab[s] = id; stack.push(s);
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i / w) | 0;
      bx.count++; if (x < bx.x0) bx.x0 = x; if (x > bx.x1) bx.x1 = x; if (y < bx.y0) bx.y0 = y; if (y > bx.y1) bx.y1 = y;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) if (j >= 0 && cand[j] && lab[j] < 0) { lab[j] = id; stack.push(j); }
    }
    if (bx.count >= 3) boxes.push(bx);
  }
  // 窗格合併：外框相距 ≤gap 像素、合起來還是窗的大小
  const fits = b => (b.x1 - b.x0 + 1) * (b.y1 - b.y0 + 1) <= opt.maxArea * n;
  for (let merged = true; merged;) {
    merged = false;
    for (let i = 0; i < boxes.length && !merged; i++) for (let j = i + 1; j < boxes.length && !merged; j++) {
      const a = boxes[i], c = boxes[j];
      if (a.x0 - c.x1 - 1 > opt.gap || c.x0 - a.x1 - 1 > opt.gap || a.y0 - c.y1 - 1 > opt.gap || c.y0 - a.y1 - 1 > opt.gap) continue; // 中間隔 ≤gap 像素（窗框）
      const u = { x0: Math.min(a.x0, c.x0), y0: Math.min(a.y0, c.y0), x1: Math.max(a.x1, c.x1), y1: Math.max(a.y1, c.y1), count: a.count + c.count };
      if (!fits(u)) continue;
      boxes[i] = u; boxes.splice(j, 1); merged = true;
    }
  }
  const mean = (x0, y0, x1, y1, inside) => { let s = 0, k = 0; for (let y = Math.max(0, y0); y <= Math.min(h - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(w - 1, x1); x++) { const i = y * w + x; if (key[i]) continue; const isIn = x >= inside.x0 && x <= inside.x1 && y >= inside.y0 && y <= inside.y1; if (isIn) continue; s += L[i]; k++; } return k ? s / k : 0; };
  const out = [];
  for (const b of boxes) {
    const bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1, area = bw * bh, asp = bw / bh;
    if (area < opt.minArea * n || area > opt.maxArea * n || Math.min(bw / w, bh / h) < opt.minSide) continue; // 太小＝屋瓦、磚縫上的暗點
    if (b.count / area < opt.minFill || asp < opt.aspect[0] || asp > opt.aspect[1]) continue;
    if (b.x0 <= 1 || b.y0 <= 1 || b.x1 >= w - 2 || b.y1 >= h - 2) continue; // 碰邊＝門洞、牆縫、接縫，不是窗
    let inner = 0, sat = 0, k = 0;
    for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) { const i = y * w + x; if (key[i]) continue; const r = px[i * 4], g = px[i * 4 + 1], c = px[i * 4 + 2]; inner += L[i]; k++; if (Math.max(g, c) - r <= 20) sat += (Math.max(r, g, c) - Math.min(r, g, c)) / 255; }
    if (!k || sat / k > opt.maxSat) continue; // 暖色鮮豔＝攤位貨物、徽章，不是玻璃（青藍玻璃不算進彩度）
    const ring = mean(b.x0 - 3, b.y0 - 3, b.x1 + 3, b.y1 + 3, b); // 四周 3 像素一圈要比窗亮（窗嵌在牆上）
    if (ring - inner / k < opt.ring) continue;
    out.push({ r: [b.x0 / w, b.y0 / h, (b.x1 + 1) / w, (b.y1 + 1) / h].map(v => Math.round(v * 1000) / 1000), area });
  }
  return out.sort((a, b) => b.area - a.area).slice(0, opt.max).map(o => o.r);
}
// 哪些地圖做窗戶：西式石牆房屋的窗是嵌在亮牆上的暗玻璃，找得準；燈籠城（斐揚、天津、崑崙、洛陽、阿育塔亞）的紙格窗是亮的、世界樹沒有民房，
// R7 總表核對大多是誤判（屋瓦、雕花）→ 不做窗，夜景靠燈籠與原廠光源。
export const windowsWanted = map => townStyle(map) !== 'lantern' && !map.startsWith('g8l_');
// 在瀏覽器裡跑：讀貼圖像素（Legacy FileManager，和遊戲同一份；回 base64 RGBA）
export async function texturesInPage({ names }) {
  const { default: FileManager } = await import('/dash/vendor/rbl/Core/FileManager.js');
  FileManager.remoteClient = '/ro/client/rbl/';
  const BS = String.fromCharCode(92), out = {};
  for (const n of names) {
    const url = await new Promise(ok => FileManager.load('data' + BS + 'texture' + BS + n, d => ok(d)));
    if (!url) continue;
    const img = new Image(); img.src = url;
    try { await img.decode(); } catch { continue; }
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data; let s = '';
    for (let k = 0; k < d.length; k += 0x8000) s += String.fromCharCode.apply(null, d.subarray(k, k + 0x8000));
    out[n] = { w: c.width, h: c.height, b64: btoa(s) };
  }
  return out;
}
export function windowsOf(map, building, textures) {
  if (!windowsWanted(map)) return {};
  const out = {};
  for (const n of building) { const t = textures[n]; if (!t) continue; const r = windowRects(Buffer.from(t.b64, 'base64'), t.w, t.h, WINDOW, n); if (r.length) out[n] = r; }
  return out;
}
// R7（B2 路燈）：燈的貼圖裡哪幾張是燈罩玻璃（整張偏白、低彩度、亮像素多）→ 夜裡整張發光；其他（石座、燈柱、木板、旗幟）不發光。
// 普隆德拉核對：d-side.bmp（白色梯形燈罩）、pron-lamp1.bmp（白色燈窗）是；STONE-UP、gid..(side)（木板，彩度 0.15）不是。
export const LAMP_GLASS = Object.freeze({ minMedian: 0.6, maxSat: 0.11, minBright: 0.3 });
export function isLampGlass(px, w, h, opt = LAMP_GLASS) {
  const L = [], S = []; let bright = 0;
  for (let i = 0; i < w * h; i++) {
    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
    if ((r > 250 && g < 5 && b > 250) || px[i * 4 + 3] < 128) continue;
    const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; L.push(l); S.push((Math.max(r, g, b) - Math.min(r, g, b)) / 255); if (l > 0.75) bright++;
  }
  const med = a => a.sort((x, y) => x - y)[a.length >> 1]; // 全透明：med([]) 是 undefined，比較為假 → false
  return med(L) >= opt.minMedian && med(S) <= opt.maxSat && bright / L.length >= opt.minBright;
}
export const lampGlassOf = (lamp, textures) => lamp.filter(n => textures[n] && isLampGlass(Buffer.from(textures[n].b64, 'base64'), textures[n].w, textures[n].h));
