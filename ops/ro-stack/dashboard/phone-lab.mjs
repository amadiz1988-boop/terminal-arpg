// G8L-211 免登入手機測試頁：載正式的舞台打包檔，用手工組的固定資料重播三個場景，量每格毫秒。不登入、不讀任何玩家資料、不碰遊戲伺服器；
// 只在量完送一筆結果到手機一鍵實測同一個收件入口（要登入才收；沒登入就請使用者複製那一行）。?auto=1 自動開始。
// 場景的擺法（天氣、時刻、抬頭、30 隻怪、出手節奏、釘住鏡頭）照 odin-fxprobe.mjs，那邊量出來的手機數字才能拿來對。
// 每格的遊戲時間固定走 1/60 秒、亂數固定：手機快慢不影響每格要做的事，同一版量兩次才會一樣。
import { GROUPS, NAMES, WALKERS, encode, PANE_TURNS, isHot, judge, sentence, took } from './phone-lab-result.mjs';
import { heading } from './odin-town-path.mjs';
import { deviceOf } from './odin-hunt-diary.mjs';

const VIEW = [390, 699, 3]; // 使用者 iPhone 全螢幕實測時的畫布 1170×2097；寫死，網址列收不收都一樣大
const HUB = 'g8l_hub', FIELD = 'prt_fild08', SAND = 'moc_fild12', TOWN = 'prontera', DEEP = 'iz_dun04', AT = { [DEEP]: [45, 217], [HUB]: [200, 170], [FIELD]: [170, 200], [SAND]: [160, 197], [TOWN]: [156, 180] };
const SEA = 'alberta', SHORE = 'cmd_fild04'; AT[SEA] = [213, 195]; AT[SHORE] = [177, 84]; // 碼頭上、沙灘上
// hour 是台灣時刻；遊戲一天＝2 小時（odin-gfx-sky.mjs GAME_DAY），遊戲幾點＝除以 2 的餘數 × 12：11、13、15 點都是遊戲中午、17.42 是遊戲 17 點。12/25 前夜裡寫 21.5＝遊戲 18 點（黃昏），改成遊戲 22 點；那之前量的夜雨數字不能直接比
const NIGHT = 20 + 22 / 12;
const SETUP = { rain: { map: HUB, weather: 'rain', hour: NIGHT, look: true }, mobs: { map: FIELD, weather: 'clear', hour: 15, herd: 30 }, fly: { map: FIELD, weather: 'clear', hour: 11, herd: 8, fly: true } };
// 普隆德拉暴雨、鏡頭從角色旁邊往上飛到 190 格高再下來（城鎮沉浸的空拍；使用者 12/25 在這一段超載）：走法同 PATH
const RISE = { map: TOWN, weather: 'storm', hour: NIGHT, fly: { pitch: [233, 268], yaw: [0, 34], dist: [17, 190], aim: [1.5, 0] } };
const WILD = { map: SEA, weather: 'storm', hour: 13, pose: 'sea', wait: 120 }; // 颱風級的浪、碼頭上沒有怪（打鬥時大浪不打玩家）；wait：換過去以後先走幾格再量
// 夜雨頭兩輪、尾兩輪，另外兩個交替：手機中途變慢看得出來
const ORDER = ['rain', 'rain', 'mobs', 'fly', 'fly', 'mobs', 'mobs', 'fly', 'fly', 'mobs', 'rain', 'rain'];
const TWIST = { twistland: { map: FIELD, kind: 'tornado', theme: 'meadow', way: [0, 1] }, twistsand: { map: SAND, kind: 'tornado', theme: 'desert', way: [0, 1] }, twistsea: { map: SEA, kind: 'spout', theme: 'sea', way: [1, 0], low: -2.5 } }; // way：漏斗在主角的哪一邊；low：水面多高
// ?ab=名字：一項改動新舊交替量，順序舊新新舊舊新（手機慢慢變熱時兩邊都分到）。要比別的就加一列：用哪個場景、怎麼換（true＝新的）；中文名字寫在 phone-lab-result.mjs AB
const BAKE = { key: 'bake', values: ['old', 'new'], ran: () => Boolean(stage.diagnostics().gfx?.bake?.world), say: '新光影沒有載到' }, DRY = { key: 'glass', values: ['old', 'dry'], ran: () => P.parts().glass.diagnostics().over, say: '玻璃沒有換成要量的畫法' },
  LIFE = { key: 'life', values: ['old', 'new'], ran: () => { let n = 0; stage.strike(x => x).EntityManager.forEach(e => { if (Math.floor(e.GID / 100000) === 19600) n++; }); return n > 0; }, say: '走動的人沒有載到' },
  DEEPS = { key: 'undersea', values: ['old', 'new'], ran: () => Boolean(stage.diagnostics().gfx?.water?.live), say: '海底畫面沒有載對' },
  LOOK = { key: 'look', values: ['old', 'new'], ran: () => { const b = stage.diagnostics().gfx?.bake; return b?.world ? b.town : null; }, say: '新光影沒有載到' }, // 舊的那次也要有光影包，兩邊才只差城鎮質感
  WATER = { key: 'sea', values: ['old', 'new'], ran: () => { const w = stage.diagnostics().gfx?.water; return Boolean(w?.live) && (NAME !== 'storm' || w.S > 0.95); }, say: '海面沒有載對' },
  RIVER = { key: 'water', values: ['old', 'new'], ran: () => Boolean(stage.diagnostics().gfx?.water?.live), say: '河湖的水沒有載對' };
const AB = { light: { scene: { map: FIELD, weather: 'clear', hour: NIGHT, herd: 1, cast: true }, use: fresh => { P.parts().gfx.light.late = fresh; } },
  actorlight: { scene: { map: FIELD, weather: 'clear', hour: NIGHT, herd: 10, cast: true }, use: fresh => { P.parts().gfx.relief.on = fresh; } }, // 角色受光（odin-actor-relief.mjs）
  // 地圖三刀（odin-map-chunks.mjs MAP）：各自量；glass 量的是玻璃整塊值多少（新＝關掉，不是要關）
  first: { scene: SETUP.rain, use: fresh => knives(fresh, false, false) }, plain: { scene: SETUP.rain, use: fresh => knives(true, fresh, false) },
  maprain: { scene: SETUP.rain, use: fresh => knives(fresh, fresh, fresh) }, maptop: { scene: SETUP.mobs, use: fresh => knives(fresh, fresh, fresh) },
  glassoff: { scene: SETUP.rain, use: fresh => { P.strength(() => (fresh ? 'off' : 'std')); } },
  // 頂點順序：一個三角形共用一個值的變數（flat），WebGL 規定拿最後一個角的，蘋果的顯示晶片只會拿第一個角的，瀏覽器只好每一筆都先重排一次頂點（ANGLE metal ProvokingVertexHelper）。新＝改成拿第一個角，不用排；三個角的值本來就一樣，只有濕玻璃上的細水珠只在一個角算、跟著換過去（glass.corner），所以畫面不變。?ab=corner 兩個場景一次比完
  cornerrain: { scene: SETUP.rain, use: fresh => corner(fresh) }, cornermobs: { scene: SETUP.mobs, use: fresh => corner(fresh) },
  seam: { scene: { map: FIELD, weather: 'clear', hour: 15, look: false }, use: fresh => seam(fresh) }, // 南門地磚接縫（odin-ground-seams.mjs）；真手機新的比舊的多超過 0.3 毫秒就關掉（中控 12/25）
  ridge: { scene: { map: FIELD, weather: 'clear', hour: 15, herd: 8, calm: true, pose: 'ridge' }, use: fresh => ridge(fresh) }, // 遠山（odin-ridge.mjs）：站在南門外平視城牆和後面的妙勒尼
  clouds: { scene: { map: FIELD, weather: 'cloudy', hour: 15, herd: 8, calm: true, pose: 'clouds' }, use: fresh => P.balance.pin({ clouds: fresh ? 1 : 0 }) }, // 雲會飄（odin-clouds.mjs）：抬頭看天，整個畫面大半是雲；舊＝不動、只讀一次
  // 雨、沙、雪碰得到人（odin-gfx-touch.mjs）：八隻怪一直走、一直被打＝最忙的時候。開頁就要裝好（localStorage g8l-touch），舊＝每一項都關
  touch: { scene: { map: FIELD, weather: 'storm', hour: NIGHT, herd: 8, march: true }, use: fresh => reach(fresh) }, touchsand: { scene: { map: SAND, weather: 'sand', hour: 13, herd: 8, march: true }, use: fresh => reach(fresh) },
  crowd: { scene: { map: HUB, weather: 'clear', hour: 11, crowd: true }, use: fresh => crowdTo(fresh ? 200 : 40) }, // 畫面人數天花板（odin-crowd-gate.mjs）：40 人在上限內，200 人超過；每格差不多＝撐得住
  // 主畫面被小格、小視窗蓋住的那塊不畫（odin-unseen.mjs，預設關）：晴天、玻璃是乾的才有得省。鏡頭與格子固定，人物照動
  coveredquad: { scene: { map: FIELD, weather: 'clear', hour: 15, herd: 8, calm: true, pose: 'quad' }, use: fresh => unseen(fresh) }, coveredpip: { scene: { map: FIELD, weather: 'clear', hour: 15, herd: 8, calm: true, pose: 'pip' }, use: fresh => unseen(fresh) },
  strike: { scene: { ...SETUP.mobs, power: true }, use: fresh => { blade.lean = fresh; } }, // 斷界神力滿、不出招（掛機會停在這裡幾小時）：odin-strike.mjs outline
  // reload：開頁時就決定、同一頁切不過來的，網頁自己重新載入 TURNS 那幾次（網址換 key＝舊／新的值），量到的數字放在網址（so）帶著走；ran：真的走到新的才算
  // 光影包（odin-gfx-glsl.mjs worldOn）：載圖時就決定頂點表長相、哪些面合併
  bakerain: { scene: SETUP.rain, reload: BAKE }, bakedusk: { scene: { map: HUB, weather: 'clear', hour: 17.42, look: true }, reload: BAKE }, bakemobs: { scene: SETUP.mobs, reload: BAKE },
  // 手機變熱（12/25）：乾玻璃時場景直接畫在畫面上（odin-glass.mjs PLANS dry；畫布帶不帶深度是開頁時定的）。heat 再加地圖三刀
  dry: { scene: SETUP.mobs, reload: DRY }, wet: { scene: SETUP.rain, reload: { ...DRY, values: ['old', 'damp'] } }, // wet（12/29）：下雨的城裡，濕玻璃也直接畫
  heat: { scene: SETUP.mobs, reload: DRY, use: fresh => knives(fresh, fresh, fresh) },
  look: { scene: { map: TOWN, weather: 'clear', hour: 15, herd: 6, cast: true }, reload: LOOK }, // 城鎮質感（odin-gfx-look.mjs）：普隆德拉噴水池，旁邊幾個人、一直放技能；舊＝同一張圖不加城鎮質感（光影包、高清貼圖兩邊都開）
  // 會生活的城鎮整套新舊（odin-town-life.mjs）：進場就決定用哪一套，所以也是重新載入。舊＝?life=old 大家站著；新＝照劇本走。伺服器時刻固定，每次載到的是同一刻、同一批人
  town: { scene: { map: HUB, weather: 'clear', hour: 15 }, reload: LIFE, spot: [200, 182], at: Date.UTC(2026, 11, 25, 8, 46) },
  undersea: { scene: { map: DEEP, weather: 'clear', hour: 13, herd: 30, cast: true }, reload: DEEPS }, // 海底洞窟五樓（odin-undersea.mjs）：30 隻怪＋一直放技能＝最忙的時候；舊＝原廠樣子
  // 海面（odin-sea.mjs）：站在碼頭邊、平常的俯視鏡頭（浪拍牆的水花在畫面裡），身邊 30 隻怪、一直放技能＝最忙的時候；舊＝原廠的水。storm：同一個碼頭平視外海。swell：浪直接到位，不用等風慢慢長（null＝照天氣、1＝颱風級）
  sea: { scene: { map: SEA, weather: 'clear', hour: 13, herd: 30, cast: true }, reload: WATER, spot: [215, 188], use: () => swell(null) }, storm: { scene: { map: SEA, weather: 'storm', hour: 13, herd: 30, cast: true, pose: 'sea' }, reload: WATER, use: () => swell(1) },
  beach: { scene: { map: SHORE, weather: 'clear', hour: 13, herd: 30, cast: true, pose: 'beach' }, reload: WATER, use: () => swell(null) }, // 沙灘
  water: { scene: { map: FIELD, weather: 'clear', hour: 13, herd: 30, cast: true, pose: 'river' }, reload: RIVER, spot: [348, 286] }, // 河（odin-fresh.mjs，預設開）：站在岸上看河，鏡頭照走路的速度來回移三格（倒影要跟著重畫＝最貴的時候），水邊 30 隻怪、一直放技能；舊＝原廠的水
  // 暴風時浪花撞碼頭、海水打上玻璃（odin-sea-crash.mjs）：同一片海，舊＝沒有浪花，新＝有。後兩段叫一道大浪來打：4.5 秒、5.5 秒後開始量，「整格」剛好落在撲到眼前那一秒、水蓋上玻璃那一秒。?ab=spray 一次比完
  spraysea: { scene: WILD, use: fresh => gale(fresh) }, spraywall: { scene: { ...WILD, wait: 273 }, use: fresh => gale(fresh, true) }, sprayglass: { scene: { ...WILD, wait: 333 }, use: fresh => gale(fresh, true) },
  // 雨鋪滿整個畫面（odin-gfx-rain.mjs）：同一段往上飛，有雨／沒雨——分得出多少是雨、多少是城本身。?ab=rainfill 也是這一項
  rainnone: { scene: RISE, use: fresh => rainAs(fresh ? 'none' : 'now') },
  // 龍捲風捲著東西（odin-gfx-funnel.mjs＋odin-gfx-funnel-debris.mjs），三種場地各一段；新的比舊的多出來的就是它的成本
  ...Object.fromEntries(Object.entries(TWIST).map(([id, s]) => [id, { scene: { map: s.map, weather: 'cloudy', hour: 13, herd: 8, calm: true, pose: id }, use: fresh => twist(fresh, s) }])),
}, AB_ORDER = [false, true, true, false, false, true], GROUP_ORDER = [false, true, true, false];
const TURNS = [false, true, true, false]; const ask = new URLSearchParams(location.search), NAME = ask.get('ab') ?? '', PAIR = Object.hasOwn(AB, NAME) ? AB[NAME] : null, PANES = NAME === 'pane',
  // ROUND：要重新載入的，每一次開頁用哪個值（key＝網址的名字），頭尾對稱。pane（12/29 手機上直接疊反而慢）：擋風玻璃四種畫法、下雨和晴天，一次比完（PANE_TURNS）
  KEY = PANES ? 'glass' : PAIR?.reload?.key, ROUND = PANES ? PANE_TURNS.map(x => x.load) : PAIR?.reload ? TURNS.map(fresh => PAIR.reload.values[+fresh]) : [], AGAIN = ask.get('again') === '1', list = (key, by) => (ask.get(key) ?? '').split(by).filter(Boolean),
  CAP = 360000, log = list('log', ','), was = list('was', ';'), /* pane：從按下開始最多 6 分鐘；log＝各段秒數（phone-lab-result.mjs took）；was＝變熱的第一輪 */
  so = (ask.get('so') ?? '').split(';').filter(Boolean).slice(0, Math.max(0, ROUND.length - 1)), side = fresh => (fresh ? 'new' : 'old');
if (NAME === 'seam') AT[FIELD] = [203, 178]; // 南門接縫最多的地方（窄條占螢幕 14%；平常的位置只有 1%，量不出來）
const corner = fresh => { const { gl, glass } = P.parts(), x = gl.getExtension('WEBGL_provoking_vertex'); if (!x) throw Error('這支手機的瀏覽器沒有這個開關，不用比'); glass.corner(fresh); x.provokingVertexWEBGL(fresh ? x.FIRST_VERTEX_CONVENTION_WEBGL : x.LAST_VERTEX_CONVENTION_WEBGL); };
let seamed = false; const seam = fresh => { const { seams } = P.parts().gfx; if (seamed && !seams.strips) throw Error('地面接縫的窄條沒有畫出來，這次不算'); seams.on = seamed = fresh; }; // 剛量完「開」的那段才檢查有沒有真的畫
let hills = 0; const ridge = fresh => { const r = P.parts().ridge, { drawn } = r.diagnostics(); if (hills && drawn === hills - 1) throw Error('遠山沒有畫出來，這次不算'); hills = fresh ? drawn + 1 : 0; r.on = fresh; }; // 剛量完「開」的那段才檢查有沒有真的畫
let covered = 0; const unseen = fresh => { const u = P.parts().unseen, { shown } = u.diagnostics(); if (u.on && shown === covered) throw Error('蓋住的沒有生效，這次不算'); covered = shown; u.turn(fresh); }; // covered：上次切換時擋過幾格，新的那一段沒增加＝沒生效
// 固定的擺法：主鏡頭、三個小格（或小視窗）各看主角的一邊。show＝導演這一格（只取地面高度）
const POSES = { quad: polys => (show, cam) => ({ ...show, pip: null, comic: { id: 'p4a', panels: polys.map((x, i) => ({ role: x.role, poly: x.poly, place: x.place, view: i ? cam(i) : undefined })) }, main: cam(0) }), pip: () => (show, cam) => ({ ...show, comic: null, pip: cam(2), pipAlpha: 1, pipBig: 0, main: cam(0) }),
  sea: () => still([207, 196.15, -1.4], [217, 195.8, -2.3]), beach: () => still([177.3, 83.6, 1.9], [167.5, 82.1, 0.5]),
  clouds: () => show => { const [x, y] = AT[FIELD], z = show.main.aim[2] + 6; return still([x, y - 8, z], [x, y + 2, z + 5])(show); },
  ridge: () => show => { const [x, y] = AT[FIELD], z = show.main.aim[2] + 6; return still([x, y - 8, z], [x, y + 2, z])(show); },
  river: () => show => { const u = Math.abs((t / F / 30 + 1) % 2 - 1) * 3.3; return still([346 + u / 2, 281 + 0.866 * u, -5], [351 + u / 2, 289.66 + 0.866 * u, -6.6])(show); } }; // 眼睛離地兩格多，朝外海微微往下看（碼頭面高 -4、沙灘高 -0.3）
const still = (eye, aim) => show => ({ ...show, comic: null, pip: null, main: { eye, aim, fov: 55 } });
const swell = S => P.parts().gfx.water?.now?.force?.(S), gale = (fresh, hit = false) => { P.balance.pin(fresh ? {} : { sea: 0.99 }); swell(1); if (fresh && hit && !P.parts().gfx.water.now.strike()) throw Error('大浪沒有叫起來，這次不算'); }; // sea 0.99：海一樣大，浪花收掉（odin-sea.mjs rage）
for (const [id, s] of Object.entries(TWIST)) POSES[id] = () => show => { const [x, y] = AT[s.map], z = show.main.aim[2], [a, b] = s.way; s.at = [x + a * 14, y + b * 14, s.low ?? z]; return still([x - a * 8, y - b * 8, z + 3], [x + a * 14, y + b * 14, z + 7])(show); };
let twister = null, drew = 0; const twist = (fresh, s) => { const { rain } = P.parts().gfx, { funnel, debris } = twister; rains ??= { now: rain.frame, none: () => 0 }; if (rain.frame !== rains.now && !drew) throw Error('龍捲風沒有畫出來，這次不算'); drew = 0;
  rain.frame = fresh ? plan => { const n = rains.now(plan); if (!plan || !s.at) return n; const o = { event: { id: s.map, kind: s.kind, pos: s.at.slice(0, 2), ground: s.at[2], strength: 1, start: TWISTER.from, end: TWISTER.from + 200000, wind: [1, 0] }, now: TWISTER.from + 80000 + t % 20000, level: 1, view: plan.view, proj: plan.proj, height: VIEW[1] * VIEW[2], theme: s.theme }; debris.frame(o, () => { drew += funnel.frame(o); }); return n; } : rains.now; };
const TWISTER = { from: Date.UTC(2027, 0, 5) };
async function posed(name) {
  if (TWIST[name] && !twister) { const [F, D] = await Promise.all([import('./odin-gfx-funnel.mjs'), import('./odin-gfx-funnel-debris.mjs')]), { kit } = P.parts().gfx.rain; twister = { funnel: F.installFunnel(kit), debris: D.installDebris(kit) }; twister.funnel.prepare(); }
  const { LAYOUTS } = await import('./odin-hunt-comic.mjs'), draw = POSES[name](LAYOUTS.p4a.panels), [hx, hy] = AT[FIELD]; let z = null;
  const cam = i => { const a = 0.9 + 1.3 * i, d = i ? 6 : 11; return { eye: [hx + 0.5 + Math.sin(a) * d, hy + 0.5 + Math.cos(a) * d, z + (i ? 1 : 3)], aim: [hx + 0.5, hy + 0.5, z], fov: i ? 26 : 40 }; };
  P.parts().pose(show => { z ??= show.main.aim[2]; return draw(show, cam); });
}
let rains = null; const rainAs = kind => { const { rain } = P.parts().gfx; rains ??= { now: rain.frame, none: () => 0 }; rain.frame = rains[kind]; };
const reach = fresh => { const T = P.parts().gfx.touch; for (const k of Object.keys(T)) T[k] = fresh ? 1 : 0; };
// ?ab=glass（FPS-L1 第九階段）：擋風玻璃三種畫法輪流比——現在的、省力三刀、疊上去版；濕、乾各一段。場景每段只擺一次，換畫法（glass.use）後先走 30 格再量；順序兩頭對稱，手機慢慢變熱時三種分到的一樣
const TRIO = ['old', 'new', 'over', 'over', 'new', 'old'], TRIO_SCENES = { wet: SETUP.rain, dry: SETUP.mobs };
async function paned(s, kind) { const { glass } = P.parts(); glass.use(kind); await steps(30); seed = 7; swing = 0; const { over, plan } = glass.diagnostics(), ran = over ? plan : 'old', want = kind === 'once' ? 'over' : kind === 'old' || (kind === 'dry' && s === 'wet') ? 'old' : 'direct'; if (ran !== want) throw Error(`玻璃沒有換成要量的畫法（要 ${kind}、實際 ${ran}），這次不算`); }
async function pane(kind) { const { glass } = P.parts(); glass.use(kind); await steps(30); const d = glass.diagnostics(), ran = d.over ? 'over' : d.lean ? 'new' : 'old'; if (ran !== kind) throw Error(`玻璃沒有換成要量的畫法（要 ${kind}、實際 ${ran}）`); } // 真的走到才量
// ?ab=life：會生活的城鎮（odin-town-life.mjs）。世界樹抵達點，畫面上一直是同樣 20 位天翼 NPC（走路版的圖），其中 0／3／6／12／20 位在走：差的只有「在走」這件事。
// 走法和正式的一樣：每格直接寫位置、面向、走了幾格；原地繞小圈，才會一直留在畫面裡
const STROLL = { ...SETUP.rain, weather: 'clear', hour: 15, look: false }, CROWD = 1970000000;
const spot = i => [200 + (i % 4 - 1.5) * 2.2, 170 + (Math.floor(i / 4) - 2) * 3.4]; let crowded = false;
function residents(on) { // 站好 20 位；走路版的圖還沒上架就不量
  if (!on && !crowded) return; crowded = on; const { DB } = stage.strike(x => x); if (on && !DB.getBodyPath(19370, 0).endsWith('_walk')) throw Error('走路圖還沒上架');
  for (let i = 0; i < 20; i++) { const [x, y] = spot(i); P.local(on ? { e: 'in', at: Date.now(), id: CROWD + i, kd: 'npc', cls: 19370 + i % 15, x: Math.round(x), y: Math.round(y), dir: i % 8, st: 0, spd: 200, opt: 0, lv: 1, nm: '' } : { e: 'out', id: CROWD + i, why: 0 }); }
}
const stroll = n => { const { EntityManager, Altitude } = stage.strike(x => x), r = 0.9; return i => { for (let k = 0; k < n; k++) { // 每格 450 毫秒走一格；起點錯開
  const e = EntityManager.get(CROWD + k); if (!e) continue; const d = i * F / 450, a = d / r + k, [x, y] = spot(k), px = x + r * Math.cos(a), py = y + r * Math.sin(a);
  if (e.action !== 1) e.setAction({ action: 1, frame: 0, repeat: true, play: true }); e.position[0] = px; e.position[1] = py; e.position[2] = Altitude.getCellHeight(px, py); e.direction = heading(-Math.sin(a), Math.cos(a)); e.walk.dist = d; } }; };
const knives = (first, plain, top) => Object.assign(P.parts().gfx.map, { first, plain, top });
const PARTS = 4, CHUNK = 15, /* 60 格＝運鏡走一趟 */ SELF = 10, HERD = 1900000000, F = 1000 / 60;
const $ = id => document.getElementById(id), now = performance.now.bind(performance), raf = requestAnimationFrame.bind(window), clock = Date.now.bind(Date), beat = () => new Promise(ok => raf(ok));

// 時鐘、亂數、排格：舞台載入前就換好（原廠在載入時把 requestAnimationFrame 記起來）
let t = 0, seq = 0, seed = 7, queue = [], held = false; const DAY = Date.UTC(2027, 0, 5, 4);
performance.now = () => t; Date.now = () => Math.round(DAY + t);
Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
window.requestAnimationFrame = fn => { queue.push([++seq, fn]); return seq; }; window.cancelAnimationFrame = id => { queue = queue.filter(q => q[0] !== id); };
const memory = new Map(); // 同一個網址的遊戲設定與當機日記不讀也不寫
Object.defineProperty(window, 'localStorage', { value: { getItem: k => memory.get(k) ?? null, setItem: (k, v) => { memory.set(k, String(v)); }, removeItem: k => { memory.delete(k); }, clear: () => { memory.clear(); } } });
let pending = 0; // 還在下載或解圖的有幾個：天空照片舞台不報，只能自己數
const track = (on, name) => { const f = on[name]; on[name] = function (...a) { pending++; return Promise.resolve(f.apply(this, a)).finally(() => { pending--; }); }; };
track(window, 'fetch'); track(window, 'createImageBitmap'); for (const k of ['blob', 'arrayBuffer', 'json']) track(Response.prototype, k);
function step() { t += F; const list = queue; queue = []; for (const [, fn] of list) fn(t); if (swinging) swinging(swing++); }
let every = 1; const steps = async n => { for (let i = 0; i < n; i++) { if (i % every === 0) await beat(); step(); } }; // every：推估表擺場景時一次走好幾格，省時間
void (async () => { for (;;) { await beat(); if (!held) step(); } })(); // 載圖時照常一格一格走

let stage = null, feed = null, P = null, map = null, herd = 0, swing = 0, swinging = false, update = null, flown = false;
async function open() {
  if (NAME.startsWith('spray')) memory.set('g8l-sea', 'new'); // 暴風的浪花預設關
  memory.set('g8l-touch', (new URLSearchParams(location.search).get('ab') ?? '').startsWith('touch') ? 'new' : 'old'); // 只有 ?ab=touch、touchsand 裝；別項的雨、怪不混進水花與沙塵，才能和以前的數字比
  const read = url => fetch(url).then(r => (r.ok ? r.json() : null)), index = (await read('/ro/client/rbl/scope.json')) ?? (await read('/ro/client/rbl/index.json')); if (!index?.scope) throw Error('素材表讀不到');
  if (PAIR?.spot) AT[PAIR.scene.map] = PAIR.spot; // 城鎮：玩家聚集的地方，比抵達點人多；河：水邊
  if (PAIR?.at) globalThis.roServerTime = { serverMs: PAIR.at, localMs: performance.now() };
  const { createRblStage } = await import('./odin-rbl-bundle/odin-rbl-stage.js'), [w, h, dpr] = VIEW;
  stage = createRblStage({ scope: index.scope, tables: index.tables, mapAlias: index.mapAlias, mapShift: index.mapShift, selfLook: () => ({ sex: 1, hair: 2 }), rebase: () => {}, onDead: () => fail(Error('手機把畫面收走了')), enhance: () => 'std', glassStrength: () => 'std' });
  document.documentElement.classList.add('odin-fs'); $('stage').append(stage.canvas); Object.assign(stage.canvas.style, { width: `${w}px`, height: `${h}px` }); stage.size(w, h, dpr, w / 2, h * 0.55); feed = stage.open();
}
async function go(name) { // 換圖（和伺服器送的那一包同一種），等素材都到
  if (map === name) return; if (P) residents(false); herdTo(0); map = name; const [x, y] = AT[name];
  feed.feed(undefined, { k: 'base', map: name, self: { id: SELF, kd: 'pc', cls: 4002, x, y, dir: 4, st: 0, spd: 150, opt: 0, lv: 99, nm: '', look: [4002, 2, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0] } });
  if (name === HUB) { const { HUB_NPCS } = await import('./odin-hub-npcs.mjs'); HUB_NPCS.npcs.filter(n => Math.abs(n[1] - x) <= 14 && Math.abs(n[2] - y) <= 14).forEach(([cls, nx, ny], i) => feed.feed({ e: 'in', at: Date.now(), id: 1000 + i, kd: 'npc', cls, x: nx, y: ny, dir: 4, st: 0, spd: 200, opt: 0, lv: 1, nm: '', src: 'sight' })); }
  await steps(5); await settle();
  if (!P) { P = stage.probe(x => x); P.balance.pin({}); update = P.parts().camera.update; }
}
let began = Number(ask.get('t0')) || 0; const left = () => CAP - (clock() - began), slowest = () => 1000 * Math.max(...log.filter(x => !x.endsWith('c')).map(Number)); // 還剩多久；到現在最久的一次載入
async function settle() { // 素材都到、而且連續 30 格沒有新的下載；再跳 7 秒：天空照片 6 秒才混完，混的時候一點要讀兩張
  const end = now() + (PANES ? Math.min(240000, Math.max(0, left())) : 240000); for (let calm = 0; calm < 6;) { const s = stage.diagnostics().settle; calm = stage.active() && stage.ready() && !s.tex && !s.baking && !s.behind && !s.looks && !pending ? calm + 1 : 0; if (now() > end) throw Error(`四分鐘還沒載完，網路可能太慢（還在等：${stage.ready() ? '' : '地圖 '}圖 ${s.tex}、下載 ${pending}${s.looks ? '、人物' : ''}${s.baking ? '、光影' : ''}）`); await steps(5); }
  t += 7000; await steps(5);
}
function herdTo(n) {
  if (!P) return; const { x, y } = P.hero(); while (herd > n) P.local({ e: 'out', id: HERD + --herd, why: 0 });
  for (; herd < n; herd++) { const r = 2.5 + (herd % 5) * 1.1, q = herd * 2.399; P.local({ e: 'in', id: HERD + herd, kd: 'mob', cls: [1002, 1063, 1113, 1031, 1049][herd % 5], x: Math.round(x + r * Math.cos(q)), y: Math.round(y + r * Math.sin(q)), dir: herd % 8, st: 0, spd: 200, opt: 0, lv: 10, hp: 50, mhp: 50, nm: '' }); }
}
const FOLK = 1800000000, JOBS = [4008, 4009, 4010, 4011, 4012, 4013, 4015, 4016, 4017, 4018, 4019, 4020, 7, 8, 9, 14], crowd = []; // crowd：每個玩家現在站哪一格
function crowdTo(n) { // 玩家擠在主角四周（視野 14 格內），打扮都不同；和伺服器送的同一種事件、走同一道閘門
  const [x, y] = AT[map]; while (crowd.length > n) { crowd.pop(); feed.feed({ e: 'out', at: Date.now(), id: FOLK + crowd.length, why: 0 }); }
  for (let k = crowd.length; k < n; k++) { const r = 1.5 + Math.sqrt(k) * 0.85, at = [Math.round(x + r * Math.cos(k * 2.399)), Math.round(y + r * Math.sin(k * 2.399))], job = JOBS[k % 16]; crowd.push(at); feed.feed({ e: 'in', at: Date.now(), id: FOLK + k, kd: 'pc', cls: job, x: at[0], y: at[1], dir: k % 8, st: 0, spd: 150, opt: 0, lv: 90, nm: '', src: 'sight', look: [job, 1 + k % 20, [1, 2, 4, 6, 8, 10, 11, 0][k % 8], k % 3, [0, 8, 14, 22][k % 4], [0, 5, 16, 18, 20][k % 5], [0, 4, 12][k % 3], k % 9, k % 4, 0, k % 2, 0] }); }
}
const strolls = i => { if (i % 4) return; const k = (i / 4 * 7) % crowd.length, [x, y] = crowd[k], tx = x + (i % 3) - 1, ty = y + (i % 5 > 2 ? 1 : -1); crowd[k] = [tx, ty]; feed.feed({ e: 'mv', at: Date.now(), id: FOLK + k, fx: x, fy: y, tx, ty, t0: Date.now(), spd: 150 }); }; // 每秒 15 個人各走一步
// 斷界（另外一支檔，遊戲裡收到神力才載）：神力滿、怪夠多就等出招。快轉到沒人理、只剩金環的休息：掛機的人看到的就是這樣
let blade = null;
async function charge(on) {
  if (!on) { blade?.charge(0); return; }
  if (!blade) { const [{ installStageStrike }, { STRIKE_ART }] = await Promise.all([import('./odin-strike-stage.mjs'), import('./odin-strike-nebulae.mjs')]); blade = stage.strike(parts => installStageStrike(parts, { ...STRIKE_ART, style: () => ({ gesture: 'ring', kind: 'ring', pace: 'mid', set: 'word' }) })); }
  blade.charge(1); for (const end = now() + 60000; !blade.diagnostics().ready.resting;) { if (now() > end) throw Error('斷界一分鐘還沒備好'); await steps(10); if (blade.diagnostics().ready.beat === 'beat') { t += 40000; await steps(4); } }
}
const hits = i => { if (i % 9 === 0) for (let k = 0; k < 3; k++) P.local({ e: 'act', s: SELF, t: HERD + (i / 3 + k) % herd, ty: 0, at: Date.now(), amo: 400, dmo: 300, dmg: 317 + (i * 37 + k * 211) % 1900, div: 1, dmg2: 0 }); };
const march = i => { hits(i); if (i % 60 === 0) for (let k = 0; k < 6; k++) { const q = k * 1.05, [x, y] = AT[map], far = i % 120 ? 4 : 1; P.local({ e: 'mv', id: HERD + k, fx: Math.round(x + (5 - far) * Math.cos(q)), fy: Math.round(y + (5 - far) * Math.sin(q)), tx: Math.round(x + far * Math.cos(q)), ty: Math.round(y + far * Math.sin(q)), t0: Date.now() }); }
  if (map === SAND && i < 72 && i % 36 === 0) for (let k = 0; k < 5; k++) P.local({ e: 'skl', s: SELF, t: HERD + k, sk: 85, lv: 10, at: Date.now(), amo: 0, dmo: 200, dmg: 900, div: 1, ty: 5 }); }; // 六隻來回走，八隻輪流被打；沙地再加兩波雷鳴術（7 格）：量的時候坑在、塵也在
const bolts = i => { if (i % 60 === 0) P.local({ e: 'skl', s: SELF, t: HERD, sk: 19, lv: 10, at: Date.now(), amo: 300, dmo: 200, dmg: 3000, div: 10, ty: 8 }); }; // 一秒一次火箭術，照伺服器送的（rathena skill_db MG_FIREBOLT：10 級十發、Multi_Hit＝8）：前一次還沒落完，所以每格都有技能光
function hold(on) { // 鏡頭釘在這一刻：原廠每格更新完，換回來
  const C = P.parts().camera; C.update = update; if (!on) return;
  const still = ['modelView', 'projection', 'normalMat', 'focus'].map(k => [C[k], [...C[k]]]);
  C.update = function (...a) { update.apply(this, a); for (const [m, v] of still) for (let i = 0; i < v.length; i++) m[i] = v[i]; };
}
// 沉浸運鏡：導演、景深、子畫面照常跑，只有鏡頭走這裡寫死的一段（從俯角繞到貼地抬頭看天，60 格走完再倒著走回來）。導演每次進場會換一種拍法、改版也會變，照他的拍就沒辦法比。
// 算式同原廠 Renderer/Camera.js:531-551；路線的 pitch、yaw 是度，dist、aim 是格（離主角多遠、看向多高）
const PATH = { pitch: [215, 168], yaw: [20, 80], dist: [14, 6], aim: [1.5, 4] }, LENS = [4.9239, 0, 0, 0, 0, 2.7475, 0, 0, 0, 0.1, -1.002, -1, 0, 0, -2.002, 0]; // LENS：直向 40 度，導演貼地那一鏡用的
function track60(C, from, path) {
  const u = Math.abs((((t - from) / F / 60 + 1) % 2) - 1), at = k => path[k][0] + (path[k][1] - path[k][0]) * u, [p, y] = [at('pitch'), at('yaw')].map(v => v * Math.PI / 180), [cp, sp, cy, sy] = [Math.cos(p), Math.sin(p), Math.cos(y), Math.sin(y)];
  const R = [cy, sp * sy, -cp * sy, 0, cp, sp, sy, -sp * cy, cp * cy], [hx, hy] = AT[map], pos = [-hx - 0.5, at('aim'), -hy - 0.5], back = [0, 1, 2].map(k => R[k] * pos[0] + R[k + 3] * pos[1] + R[k + 6] * pos[2]);
  for (let k = 0; k < 9; k++) { C.modelView[k + Math.floor(k / 3)] = R[k]; C.normalMat[k] = R[k]; } for (let k = 0; k < 3; k++) { C.modelView[k + 12] = back[k] - (k === 2 ? at('dist') : 0); C.focus[k] = -pos[k]; } for (let k = 0; k < 16; k++) C.projection[k] = LENS[k];
}
function flight(way) { const C = P.parts().camera, from = t, path = way === true ? PATH : way; C.update = function (...a) { update.apply(this, a); track60(C, from, path); }; }
async function setup(s) { // 擺好一個場景。同一串亂數、同一個出手順序，每次擺都一樣
  held = true; swinging = false; if (P) { hold(false); P.parts().pose?.(null); stage.cameraReset(); } await go(s.map); residents(false); if (s.walk !== undefined) residents(true);
  const { gfx, glass } = P.parts(), [w, h] = VIEW, ms = Date.UTC(2027, 0, 5) + (s.hour - 8) * 3600000;
  stage.cameraReset(); gfx.forceTime(ms); gfx.forceWeather(s.weather); glass.force({ ms, weather: s.weather, wet: s.weather === 'rain' || s.weather === 'storm' ? 1 : 0 }); herdTo(s.herd ?? 0); await steps(36); // 半秒內再按一次鏡頭，原廠會回正
  if (s.look) { stage.cameraLook(w / 2, h * 0.8); for (let i = 1; i <= 20; i++) { await steps(1); stage.cameraLook(w / 2, h * (0.8 - 0.27 * i / 20)); } stage.cameraLook(null); }
  if ((s.fly || s.pose) && !flown) { flown = true; if (s.wait) swell(1); stage.immersive(true); await steps(120); await settle(); stage.cameraReset(); } // 第一次進場先走一遍，天空照片（和暴風的浪花）才不會量到一半才載
  await steps(60); await settle(); if (s.pose) { await posed(s.pose); stage.immersive(true); await steps(30); } else if (!s.fly) hold(true); await charge(s.power === true); s.use?.(); if (s.crowd) { await steps(240); await settle(); } seed = 7; swing = 0; swinging = s.walk !== undefined ? stroll(s.walk) : s.cast ? bolts : s.march ? march : s.crowd ? strolls : s.herd && !s.calm ? hits : false; if (s.fly) { stage.immersive(true); flight(s.fly); } await steps(s.wait ?? 60);
}
const here = async () => { await beat(); if (document.hidden) throw Error('中途切走了，請再按一次'); };
const parts = async one => { const out = []; for (let i = 0; i < PARTS; i++) out.push(await one()); return out; };
const live = () => parts(async () => { let sum = 0; for (let k = 0; k < CHUNK; k++) { await here(); const a = now(); step(); sum += now() - a; } return sum / CHUNK; }); // 照螢幕節奏跑：主程式每格忙多久
// 每畫完一格就送出（flush，不等它畫完）：平常是交給螢幕那一刻送的；不送的話 iPhone 要攢 16 趟才自己送一次，顯示晶片在旁邊空等，連畫會量高（g211-fps-layers-d0，12/24）。一格的中間不能送：會把畫到一半的那一趟切斷
const burst = () => { // 不等螢幕、一口氣畫 CHUNK 格再讀回 1 點（逼顯示晶片真的畫完）：整格多久，不受 60 格上限
  const { gl } = P.parts(), px = new Uint8Array(4), done = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return parts(async () => { await here(); done(); const a = now(); for (let k = 0; k < CHUNK; k++) { step(); gl.flush(); } done(); return (now() - a) / CHUNK; });
};

const say = (text, state = '') => { $('say').textContent = text; $('say').className = state; };
function fail(error) { say(`沒量成：${String(error?.message ?? error).slice(0, 120)}`); $('go').disabled = false; $('go').textContent = '再試一次'; }
// 收件入口要登入；同一支手機登入過遊戲、而且遊戲沒開著才收得到。不重送
const send = async fx => { try { const r = await fetch('/api/web-experience/telemetry', { method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ events: [{ actionId: 'immersive_hunt_diag', timestamp: clock(), unclean: false, rows: [{ kind: 'fxprobe', t: clock(), fx }], dev: deviceOf() }] }) }); return r.ok && (await r.json()).ok === true; } catch { return false; } };
// 開頭等手機涼：停著不畫，每 20 秒試畫一小段，不再變快就開始，最多一分鐘；重量那輪等兩到三分鐘
async function cool(least, most) {
  await setup(SETUP.rain); const from = now(); let best = Infinity;
  for (let i = 1; i <= most; i++) { say(`先等手機涼一點（${i * 20} 秒，最多 ${most * 20} 秒），手先不要碰`); for (const end = now() + 20000; now() < end;) await here(); const ms = Math.min(...await burst()); if (i >= least && ms > best * 0.95) break; best = Math.min(best, ms); }
  const s = Math.round((now() - from) / 1000); log.push(`${s}c`); return s;
}
async function measure() {
  const takes = {}; let last = null;
  const trio = NAME === 'glass' ? Object.entries(TRIO_SCENES).flatMap(([w, scene]) => TRIO.map((kind, i) => [`glass${w}-${kind}`, { ...scene, kind, first: i === 0 }])) : null;
  const group = Object.hasOwn(GROUPS, NAME) ? GROUPS[NAME] : null; // 一組：每個場景只擺一次，舊新新舊只換開關（兩個場景 40 秒內）
  const plan = trio ?? (group ? group.flatMap(id => GROUP_ORDER.map((fresh, i) => [`${id}-${side(fresh)}`, { ...AB[id].scene, use: () => AB[id].use(fresh) }, i > 0])) : PANES ? PANE_TURNS[so.length].ids.flatMap(id => [0, 1].map(() => [id, TRIO_SCENES[id.slice(4, 7)]])) : NAME === 'life' ? [...WALKERS, ...WALKERS.toReversed()].map(n => [`life-${n}`, { ...STROLL, walk: n }]) : PAIR?.reload ? [0, 1].map(() => [`${NAME}-${side(TURNS[so.length])}`, { ...PAIR.scene, use: () => PAIR.use?.(TURNS[so.length]) }]) : PAIR ? AB_ORDER.map(fresh => [`${NAME}-${side(fresh)}`, { ...PAIR.scene, use: () => PAIR.use(fresh) }]) : ORDER.map(id => [id, SETUP[id]]));
  for (const [i, [id, scene, again]] of plan.entries()) { say(`${ROUND.length ? `${AGAIN ? '剛才手機變熱，自動重量：' : ''}第 ${so.length + 1}／${ROUND.length} 次載入${PANES ? `（已經 ${Math.round((clock() - began) / 1000)} 秒，最多 6 分鐘）` : ''}，` : ''}量測中 ${i + 1}／${plan.length}：${NAMES[id]}，手先不要碰`); if (again) { scene.use(); seed = 7; swing = 0; if (scene.fly) flight(scene.fly); await steps(scene.wait ?? (scene.fly ? 60 : 12)); } else if (trio ? scene.first : PANES ? scene !== plan[i - 1]?.[1] : PAIR || group || id !== last || scene.fly || scene.walk !== undefined) await setup(scene); if (trio) await pane(scene.kind); if (PANES) await paned(id.slice(4, 7), id.slice(8)); last = id; const main = await live(); (takes[id] ??= []).push({ main, ms: await burst() }); }
  if (trio || PANES) P.parts().glass.use(null); if (group) { unseen(false); P.parts().pose(null); P.balance.pin({}); } held = false; return takes;
}
// 要重新載入的：這一次的兩輪合成一筆（同一小塊取快的）放進網址；四次都有了，拆回 judge 要的樣子
const turn = (list, again = AGAIN, hot = was) => { location.replace(lab.moved = `?ab=${NAME}&auto=1&${KEY}=${ROUND[list.length]}${again ? '&again=1' : ''}${PANES ? `&t0=${began}&log=${log.join(',')}&was=${hot.join(';')}` : ''}&so=${list.join(';')}`); };
// pane 量完一次開頁：回 null＝已經去重新載入；不然回要交的那一輪。時間不夠再載一次就停
function decide(list) {
  const more = left() > slowest(), full = list.length === ROUND.length, hot = l => isHot(judge(back(l)));
  if (!full && more) { turn(list); return null; }
  if (full && !AGAIN && hot(list) && left() > 40000 + ROUND.length * slowest()) { say('手機變熱了，等它涼了自動再量一輪，手先不要碰'); turn([], true, list); return null; }
  const use = was.length && (!full || judge(back(was)).heat < judge(back(list)).heat) ? 1 : was.length ? 2 : 1, best = was.length && use === 1 ? was : list;
  return { takes: back(best), took: { total: Math.round((clock() - began) / 1000), log, use, short: best.length < ROUND.length } };
}
const note = ([a, b]) => ['main', 'ms'].map(k => a[k].map((v, i) => Math.min(v, b[k][i]).toFixed(2)).join(',')).join('/');
const back = list => list.reduce((all, one, i) => { const ids = PANES ? PANE_TURNS[i].ids : [`${NAME}-${side(TURNS[i])}`]; one.split('~').forEach((x, k) => { const [main, ms] = x.split('/').map(v => v.split(',').map(Number)); (all[ids[k]] ??= []).push({ main, ms }); }); return all; }, {}); // ~：同一次開頁的下雨、晴天
// ?ab=finger：大招影片照真的時間播（phone-lab-finger.mjs），約 3 分鐘；最後順便比擋風玻璃裂痕開／關（同一頁，不另外開網址）
async function finger() {
  $('go').disabled = true; $('result').hidden = true; const awake = await navigator.wakeLock?.request('screen').catch(() => null);
  try {
    if (!stage) { say('載入中，約 10～30 秒'); await open(); } await setup(SETUP.mobs); const F1 = await import('./phone-lab-finger.mjs'), { gl } = P.parts();
    const r = await F1.runFinger({ L: stage.strike(x => ({ ...x, busy: () => false })), gl, step, beat, now, tell: say, hide: on => { $('panel').hidden = on; }, quiet: on => { swinging = on ? false : hits; }, burst: async each => { const was = swinging; if (each) swinging = each; try { return await burst(); } finally { swinging = was; } } });
    r.crack = await F1.runCrack({ glass: P.parts().glass, steps, burst, tell: say, even: async () => { seed = 7; swing = 0; await steps(12); } });
    const version = new URL(import.meta.resolve('./odin-rbl-bundle/odin-rbl-stage.js')).searchParams.get('v')?.slice(0, 8) ?? 'dev', text = F1.line(r, version, `${stage.canvas.width}x${stage.canvas.height}`), sent = await send(text);
    $('rows').replaceChildren(...Object.entries(r.rows).map(([id, x]) => { const tr = document.createElement('tr'); for (const v of [F1.NAMES[id], `${x.fps} 格`, x.main.toFixed(1)]) tr.append(Object.assign(document.createElement('td'), { textContent: v })); return tr; }));
    if (!$('replay')) { const b = Object.assign(document.createElement('button'), { id: 'replay', type: 'button', textContent: '再看三次切換的那一下（看有沒有閃）' }); $('result').prepend(b); } $('replay').onclick = () => void r.replay().catch(fail);
    say(F1.say(r), 'done'); $('line').value = text; $('sent').textContent = sent ? '結果已經自動送出。' : '這次沒辦法自動送出（沒登入遊戲，或遊戲正開著）：請按「複製結果」貼給我們。'; $('result').hidden = false; $('go').textContent = '再量一次'; $('go').disabled = false; lab.done = { line: text, sent, r };
  } catch (error) { held = false; $('panel').hidden = false; fail(error); lab.error = String(error?.stack ?? error); } finally { void awake?.release(); }
}
// ?ab=fingershow：單獨看一遍指滅的遊戲版，不量東西
let sound = null; async function show() {
  $('go').disabled = true; try {
    sound ??= new AudioContext(); void sound.resume(); if (!stage) { say('載入中，約 10～30 秒'); VIEW.splice(0, 2, innerWidth, innerHeight); await open(); } await setup({ ...SETUP.mobs, calm: true }); held = false; const { runShow } = await import('./phone-lab-finger.mjs');
    await runShow({ stage, sound, ids: () => Array.from({ length: herd }, (_, i) => HERD + i), local: e => P.local(e), beat, now, tell: say, hide: on => { $('panel').hidden = on; } }); herd = 0; say('演完了。再按一次可以重看', 'done'); $('go').textContent = '再看一次'; $('go').disabled = false; lab.done = { show: true };
  } catch (error) { fail(error); lab.error = String(error?.stack ?? error); }
}
async function start() {
  if (NAME === 'fingershow') return show(); if (NAME === 'finger') return finger();
  if (ROUND.length && (lab.done || ask.get(KEY) !== ROUND[so.length])) { if (lab.done || !began) { began = clock(); log.length = was.length = 0; } return lab.done ? turn([], false) : turn(so); } // 還沒載對版本，或整輪再來一次
  began ||= clock(); let waited = 0; $('go').disabled = true; $('result').hidden = true; const awake = await navigator.wakeLock?.request('screen').catch(() => null); // 量的時候沒人碰，手機會自己暗掉鎖住
  try {
    const go = async () => {
      if (!stage) { say('載入中，約 10～30 秒'); await open(); }
      if (PANES && !so.length) waited = await (AGAIN ? (most => cool(Math.min(6, most), most))(Math.min(9, Math.max(2, Math.floor((left() - ROUND.length * slowest()) / 20000)))) : cool(2, 3)); return measure();
    };
    let takes = await go().catch(error => { if (PANES && left() < 1000 && so.length + was.length) return null; throw error; }), spent = null; // pane 載到一半時間就到：交已經量到的
    const version = new URL(import.meta.resolve('./odin-rbl-bundle/odin-rbl-stage.js')).searchParams.get('v')?.slice(0, 8) ?? 'dev'; const { width, height } = takes ? stage.canvas : { width: VIEW[0] * VIEW[2], height: VIEW[1] * VIEW[2] }; // 畫布大小量完才讀：載到地圖才會定下來
    if (ROUND.length) {
      if (PAIR && PAIR.reload.ran() !== TURNS[so.length]) throw Error(`${PAIR.reload.say}，這次不算`); // 包沒載到會悄悄用舊的畫
      const list = takes ? [...so, Object.values(takes).map(note).join('~')] : so; if (PANES) { log.push(String(Math.round(now() / 1000) - waited)); const end = decide(list); if (!end) return; takes = end.takes; spent = end.took; } else if (list.length < ROUND.length) { say(`量完 ${list.length}／${ROUND.length} 次，網頁會自己重新整理，手先不要碰`); return turn(list); } else takes = back(list);
    }
    const r = { version, px: `${width}x${height}`, ...judge(takes) }, line = encode(r) + (spent ? `|took:${[spent.total, ...spent.log, `use${spent.use}`, ...(spent.short ? ['short'] : [])].join(';')}` : ''), sent = await send(line);
    $('rows').replaceChildren(...r.rows.map(x => { const tr = document.createElement('tr'); for (const v of [NAMES[x.id], x.ms.toFixed(1), x.main.toFixed(1)]) tr.append(Object.assign(document.createElement('td'), { textContent: v })); return tr; }));
    say(isHot(r) ? '手機變熱，這次不準。放涼 5 分鐘再量一次' : sentence(r), isHot(r) ? 'done hot' : 'done'); $('took').textContent = spent ? took(spent) : ''; $('line').value = line; $('sent').textContent = sent ? '結果已經自動送出。' : '這次沒辦法自動送出（沒登入遊戲，或遊戲正開著）：請按「複製結果」貼給我們。'; $('result').hidden = false; $('go').textContent = '再量一次'; $('go').disabled = false;
    lab.done = { line, sent, takes };
  } catch (error) { held = false; fail(error); lab.error = String(error?.stack ?? error); } finally { void awake?.release(); }
}
$('go').addEventListener('click', () => void start());
$('copy').addEventListener('click', async () => { $('line').select(); try { await navigator.clipboard.writeText($('line').value); $('copy').textContent = '已複製'; } catch { $('copy').textContent = '請長按上面那一行，選「拷貝」'; } });
// 本機推估表（scripts/phone-lab-estimate.mjs）用同一套場景
const lab = globalThis.phoneLab = { done: null, error: null, ready: true, SETUP, open, setup, step, hurry(n) { every = n; }, parts: () => P.parts(), look: () => stage.diagnostics(), hero: () => P.hero(), local: e => P.local(e) }; // hero、local：scripts/g211-event-fuzz.mjs 餵事件用
if (PAIR?.reload && ask.get('auto') !== '1') say(`${NAMES[`${NAME}-old`].slice(0, -2)}：按「開始」後網頁會自己重新整理 ${TURNS.length} 次，約 2～3 分鐘量完。先關掉低耗電模式、不要邊充電，中間手都不要碰。`);
if (PANES && ask.get('auto') !== '1') say(`擋風玻璃四種畫法一次比完：按「開始」後網頁會自己重新整理 ${ROUND.length} 次，約 4 分鐘；手機變熱會自動再量一輪，全部最多 6 分鐘左右。先關掉低耗電模式、不要邊充電，中間手都不要碰。`);
if (NAME === 'fingershow') say('按「開始」看一遍大招「神王天威指滅」（約 22 秒，有聲音）。手機直的拿、先關掉低耗電模式。');
if (ask.get('auto') === '1') void start();
