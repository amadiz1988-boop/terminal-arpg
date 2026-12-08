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
});
const TOWN_STYLE = [[/^(?:payon|pay_|amatsu|gonryun|louyang|ayothaya)/, 'lantern'], [/^(?:geffen|gef_)/, 'magic'], [/^(?:einbroch|einbech|lighthalzen)/, 'furnace']];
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
  for (const l of raw.lights ?? []) { // 原廠 RSW 光源（原廠拿來烘光照圖的位置）：半徑 ÷5 和座標同單位，限 4～10 格；顏色照原廠
    const c = (l.color ?? []).map(v => (Number.isInteger(v) && Math.abs(v) > 1e6 ? f32(v) : v));
    if (c.length !== 3 || c.some(v => !Number.isFinite(v) || v < 0)) continue;
    lights.push([r3(l.x), r3(l.y), r3(l.z), Math.min(10, Math.max(4, l.range / 5)), ...c.map(v => r3(Math.min(1, v) * 0.6))]); // 原廠拿來烘光照圖的補光，夜裡當環境光、比路燈淡
  }
  const petal = sway.some(t => /sakura/i.test(t));
  const particle = /^(?:morocc|moc_|veins|ve_fild)/.test(map) ? 'sand' : petal ? 'petal' : sway.length ? 'leaf' : null;
  const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return { sway: sway.sort(byName), building: building.sort(byName), lamp: lamp.sort(byName), lights, particle };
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
