// G8L-211 畫面增強 第二段（g211-gfx-style R6）：台灣時間的太陽、天氣、風。只有算式，沒有 WebGL：node 測試直接驗。
// 時間（使用者 12/17 定案，取代 12/08 的台灣實際時刻）：遊戲一天＝現實 2 小時，白天、晚上各約 1 小時（GAME_DAY／gameHour／gameSun）；時刻用伺服器時間
//   （state SSE 的 full 帶 ts＝伺服器 Date.now()，ops/ro-stack/state-sse-helpers.mjs:322；app.js 收到時記下），不看手機時區。
// 天氣（使用者 12/08）：每張地圖各自隨機、同一張圖所有玩家相同＝伺服器時間＋地圖名當種子推算，不新增推送；每段 20～60 分鐘，晴天比例最高。
// 原廠對照：rAthena／RO 客戶端沒有日夜與隨機天氣（原廠天氣是 GM 指令／地圖旗標 mapflag rain／snow／fog／clouds 的固定特效，
//   rathena db/re/map_flags、clif_weather）；那是整張圖固定開著、要伺服器推送，和「台灣時刻自動變、不新增推送」不合，所以由客戶端用同一份時間推算。
// 伺服器時刻（ms）：app.js 收到 state SSE full 時記 globalThis.roServerTime＝{ serverMs, localMs }，之後用本機單調時鐘往前推；還沒收到回 null（呼叫端改用 Date.now()）
export const serverNow = (s = globalThis.roServerTime, perfNow = globalThis.performance?.now()) => (s && Number.isFinite(s.serverMs) && Number.isFinite(s.localMs) && Number.isFinite(perfNow) ? s.serverMs + perfNow - s.localMs : null);
export const TAIPEI = Object.freeze({ lat: 25.04, lon: 121.53 });
const RAD = Math.PI / 180;

// 太陽位置（USNO 低精度公式，誤差約 1 分鐘以內，對日夜足夠）：elev 仰角（度）、az 方位角（度，北＝0、東＝90）。
export function sunPosition(ms, { lat, lon } = TAIPEI) {
  const d = ms / 86400000 + 2440587.5 - 2451545.0;
  const g = (357.529 + 0.98560028 * d) * RAD, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * RAD, e = (23.439 - 0.00000036 * d) * RAD;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = ((18.697374558 + 24.06570982441908 * d) % 24 + 24) % 24;
  const ha = (gmst * 15 + lon) * RAD - ra, la = lat * RAD;
  const elev = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(la) - Math.sin(la) * Math.cos(ha));
  return { elev: elev / RAD, az: ((az / RAD) % 360 + 360) % 360 };
}
// 指向太陽的方向，Legacy 的座標（MapRenderer light.direction：上方是 -y；地圖北＝+z、東＝+x）。
export function sunVector(elevDeg, azDeg) {
  const e = elevDeg * RAD, a = azDeg * RAD;
  return [Math.sin(a) * Math.cos(e), -Math.sin(e), Math.cos(a) * Math.cos(e)];
}
// 台灣日期（UTC+8）的日出、日落（仰角 −0.833°，含大氣折射與日面半徑），回 ms；測試與報告用。
export function sunTimes(ms) {
  const day0 = Math.floor((ms + 8 * 3600e3) / 86400e3) * 86400e3 - 8 * 3600e3, at = t => sunPosition(t).elev + 0.833;
  const cross = (a, b) => { for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (Math.sign(at(m)) === Math.sign(at(a))) a = m; else b = m; } return Math.round((a + b) / 2); };
  const noon = day0 + 12 * 3600e3;
  return { sunrise: cross(day0, noon), sunset: cross(noon, day0 + 86400e3) };
}

// 遊戲時鐘（使用者 12/17）：第 0 天 00:00＝2026-01-01 00:00 台灣時間；太陽每天都走春分那天（台北）的軌跡 → 日出約 06:00、日落約 18:00，晝夜等長、沒有季節。
export const GAME_DAY = 2 * 3600e3, GAME_EPOCH = Date.UTC(2025, 11, 31, 16);
const EQUINOX = Date.UTC(2026, 2, 19, 16);
export const gameDay = ms => Math.floor((ms - GAME_EPOCH) / GAME_DAY);
export const gameHour = ms => (ms - GAME_EPOCH - gameDay(ms) * GAME_DAY) / GAME_DAY * 24;
// 黎明、黃昏各 20 分鐘（使用者 12/17：各多 5 分鐘）：太陽在日出日落前後走慢（0.75 倍），差額由深夜與正午各補一點，一天總長與日出日落時刻不變。
// [遊戲時刻, 太陽時刻]：黎明 04:40～08:40 走太陽的 5～8 時（仰角 −14°～26°＝KEYS 兩端），黃昏對稱。→ 黎明 20、白天 33、黃昏 20、深夜 47 分鐘。
const SUN_CLOCK = [[0, 0], [14 / 3, 5], [26 / 3, 8], [46 / 3, 16], [58 / 3, 19], [24, 24]];
const warp = (x, from, to) => { const i = Math.max(1, SUN_CLOCK.findIndex(p => x <= p[from])), a = SUN_CLOCK[i - 1], b = SUN_CLOCK[i]; return a[to] + (x - a[from]) / (b[from] - a[from]) * (b[to] - a[to]); };
export const gameSun = ms => sunPosition(EQUINOX + warp(gameHour(ms), 0, 1) * 3600e3);
export const GAME_SUNSET = warp((sunTimes(EQUINOX).sunset - EQUINOX) / 3600e3, 1, 0); // 遊戲時刻（小時）

const mix = (a, b, t) => a + (b - a) * t, mix3 = (a, b, t) => a.map((x, i) => mix(x, b[i], t));
const clamp01 = x => Math.min(1, Math.max(0, x));
// 時段色（依太陽仰角內插）：sun＝烘焙地面「太陽那一份」的顏色倍率（夜裡換成月光：方向同一個，烘焙影子才對得上）、sky＝天空那一份、
// tint＝整個場景（地面、模型）最後乘的顏色、sprite＝角色／怪物（比場景亮：夜裡角色要比背景清楚，使用者 12/08 底線）、
// night＝夜燈與窗戶亮的程度、rim＝邊緣光顏色。正午全是 1＝R5 已校準的畫面。
// R10 夜晚（使用者 12/10：「晚上超級不像晚上、太亮」，取代 12/08 的 65% 底線）：場景整體降到正午約 30～40%、偏藍月光（業界夜景：環境光約白天 25～35%、色溫偏冷），
// 火把、窗燈、燈籠因此變成焦點（那些光在著色器裡除掉 tint，不跟著變暗）；角色 sprite 只降到約 0.7，加上火把光，輪廓與名字仍清楚（火把處 ≥ 正午 50%）。
const KEYS = [
  { e: -14, sun: [0.46, 0.52, 0.7], sky: [0.6, 0.68, 0.86], tint: [0.36, 0.43, 0.64], sprite: [0.68, 0.72, 0.88], night: 1, rim: [0.66, 0.78, 1.0] },
  { e: -5, sun: [0.5, 0.52, 0.72], sky: [0.66, 0.7, 0.9], tint: [0.6, 0.62, 0.82], sprite: [0.84, 0.84, 0.94], night: 0.85, rim: [0.85, 0.74, 0.9] },
  { e: 1, sun: [0.96, 0.82, 0.68], sky: [0.9, 0.86, 0.9], tint: [0.99, 0.96, 0.95], sprite: [1.0, 0.97, 0.95], night: 0.35, rim: [1.0, 0.7, 0.46] },
  { e: 9, sun: [1.03, 0.93, 0.8], sky: [0.96, 0.93, 0.93], tint: [1.01, 0.99, 0.96], sprite: [1.01, 0.99, 0.97], night: 0, rim: [1.0, 0.8, 0.56] },
  { e: 26, sun: [1, 1, 1], sky: [1, 1, 1], tint: [1, 1, 1], sprite: [1, 1, 1], night: 0, rim: [1.0, 0.86, 0.62] },
];
// R9（使用者 12/09：清晨 06:40 和黃昏 17:00 都是濃橘分不出來）：上午用另一組——偏冷、偏淡的晨光（淡金太陽＋帶青的天空與陰影），
// 下午／黃昏維持上面那組橘紅。深夜（−14°）與正午（26°）兩端兩組相同，換組時不跳色。
const KEYS_AM = [
  KEYS[0],
  { e: -5, sun: [0.56, 0.62, 0.78], sky: [0.7, 0.8, 0.94], tint: [0.64, 0.7, 0.84], sprite: [0.86, 0.88, 0.94], night: 0.7, rim: [0.78, 0.88, 1.0] }, // R10：天亮前跟著夜晚變暗（06:40 那格不變）
  { e: 1, sun: [0.94, 0.95, 0.86], sky: [0.8, 0.95, 1.04], tint: [0.94, 1.0, 1.03], sprite: [0.99, 1.0, 1.0], night: 0.15, rim: [1.0, 0.94, 0.78] },
  { e: 9, sun: [1.02, 0.99, 0.9], sky: [0.95, 0.99, 1.01], tint: [1.0, 1.0, 1.0], sprite: [1.01, 1.0, 0.99], night: 0, rim: [1.0, 0.9, 0.68] },
  KEYS[4],
];
export function timeOfDay(elev, morning = false) {
  const K = morning ? KEYS_AM : KEYS;
  if (elev <= K[0].e) return { ...K[0], elev };
  for (let i = 1; i < K.length; i++) if (elev <= K[i].e) {
    const a = K[i - 1], b = K[i], t = (elev - a.e) / (b.e - a.e);
    return { sun: mix3(a.sun, b.sun, t), sky: mix3(a.sky, b.sky, t), tint: mix3(a.tint, b.tint, t), sprite: mix3(a.sprite, b.sprite, t), night: mix(a.night, b.night, t), rim: mix3(a.rim, b.rim, t), elev };
  }
  return { ...K.at(-1), elev };
}

// 地圖氣候：室內與地城沒有天氣、不受日夜影響（使用者 12/08）；沙漠起沙不下雨；冷的地圖下雪；其餘溫帶。
// 天氣補齊（g211-gfx-weather，12/10）圖→天氣候選表，來源（PLAN.md「圖→天氣候選表」）：
//   polar／industrial：Legacy 客戶端自帶地圖天氣表 DB/Effects/WeatherEffect.js:34-36（xmas.rsw 下雪、einbroch.rsw cloud3 工業霧）——原廠就是整張圖固定這種天氣；
//   blossom／autumn／misty：rAthena 有 snow／sakura／leaves／fog 地圖旗標（src/map/clif.cpp:1590-1621 clif_weather_check），但本服 npc/ 沒有任何一張圖設
//   （git grep 0 筆），所以照台服常識：天津（amatsu）、崑崙、洛陽＝櫻花；斐揚（payon）、斐揚森林、休格（hugel）＝楓葉；尼芙菲姆、古城外圍＝濃霧。
const INDOOR = /(?:_in\d*$|^in_|_in_|_dun\d*$|_dun_|^.+_tower\d*$|_cas\d+$|^que_|^job_|^gld_dun|^alde_alche|^sec_|^tha_t\d|_maze|_church$|_castle$)/;
// 代號沒有 _dun／_in 的洞穴與地下（使用者 12/17：普隆德拉地下水道 prt_sewb1 起霧全白）。對本服 conf/maps_athena.conf 1265 張逐張挑出。
// 12/17 cave-nebula：rAthena 放在 npc/re/mobs/dungeons 的露天地下城（glast_01、gl_chyard、gl_step、moro_vol、nameless_n、odin_tem01～03）也算（工作單「地下城 100% 是洞穴」）。
const UNDERGROUND = /^(?:glast_01|gl_chyard|gl_step|moro_vol|nameless_n|odin_tem|prt_sewb\d|prt_prison|prt_pri00|\w+_[dm]z?0\d_?i[ab]?$|anthell|orcsdun|moc_pryd|moc_para|moro_cav|gl_prison|gl_sew|gl_cas0|gl_knt|treasure|gefenia|abbey0|abyss_0|thor_v0|thana_|juperos_0|jupe_|clock_01|c_tower|ra_san0|ecl_tdun|cave$|silk_lair|cmd_bhole|lhz_cube|lhz_d_|kh_kiehl|un_bunker|un_bk|ver_tunn|rockmi|mjo_wst|sp_cor|sp_rudus\d|iz_int\d*$|iz_ac0)/;
const DESERT = /^(?:morocc|moc_|veins|ve_fild|cmd_fild0[5-9])/;
const SNOW = /^(?:xmas|rachel|ra_fild|ra_temple|odin_tem|lutie|ice_)/;
const TROPIC = /^(?:comodo|cmd_fild|umbala|um_fild|ayothaya|ayo_fild|amatsu|ama_fild|brasilis|bra_fild|dewata|dew_fild|malaya|ma_fild)/;
const POLAR = /^xmas/, INDUSTRIAL = /^(?:einbroch|einbech|ein_fild)/, MISTY = /^(?:niflheim|nif_fild|glast_01)/;
const BLOSSOM = /^(?:amatsu|ama_fild|gonryun|gon_fild|louyang|lou_fild)/, AUTUMN = /^(?:payon|pay_fild|pay_arche|hugel|hu_fild)/;
export function climateOf(map) {
  const m = String(map ?? '').toLowerCase();
  if (!m || INDOOR.test(m) || UNDERGROUND.test(m)) return 'indoor';
  for (const [name, re] of [['polar', POLAR], ['industrial', INDUSTRIAL], ['misty', MISTY], ['blossom', BLOSSOM], ['autumn', AUTUMN]]) if (re.test(m)) return name;
  return DESERT.test(m) ? 'desert' : SNOW.test(m) ? 'snow' : TROPIC.test(m) ? 'tropic' : 'temperate';
}
// 每種氣候的天氣權重（晴天最高；polar 照 Legacy 固定下雪＝只有一種）；
// 雨 R4（使用者問大中小雨，中控定）：雨分三級 drizzle 毛毛雨／rain 中雨／storm 暴雨；temperate 原 rain 10 → drizzle 8＋rain 7，
// tropic 同比例（rain 22 → 18＋15），其餘不變。
export const WEATHER_WEIGHTS = Object.freeze({
  temperate: Object.freeze({ clear: 58, cloudy: 22, drizzle: 8, rain: 7, fog: 7, storm: 3 }),
  tropic: Object.freeze({ clear: 44, cloudy: 22, drizzle: 18, rain: 15, storm: 8, fog: 4 }),
  desert: Object.freeze({ clear: 62, cloudy: 18, sand: 20 }),
  snow: Object.freeze({ clear: 40, snow: 32, cloudy: 20, fog: 8 }),
  polar: Object.freeze({ snow: 1 }),
  blossom: Object.freeze({ clear: 42, sakura: 26, cloudy: 16, rain: 10, fog: 6 }),
  autumn: Object.freeze({ clear: 62, leaves: 8, cloudy: 14, rain: 10, fog: 6 }),
  industrial: Object.freeze({ smog: 46, cloudy: 26, rain: 14, clear: 14 }),
  misty: Object.freeze({ fog: 40, cloudy: 30, clear: 18, rain: 12 }),
  indoor: Object.freeze({ clear: 1 }),
});
// 每種天氣的參數：cloud 雲遮光比例、sunDim 太陽那一份剩多少、rain／snow／sand 粒子量、fog 霧、wind 風力（0～1）
// 天氣補齊：petal 櫻花、leaf 落葉、mist 貼地霧團（GPU，odin-gfx-weather.mjs）、smog 霧色偏原廠 cloud3 灰褐（CloudWeatherEffect.js:25 PROFILE 233）。
const W = o => Object.freeze({ rain: 0, snow: 0, sand: 0, fog: 0, petal: 0, leaf: 0, mist: 0, smog: 0, ...o });
export const WEATHER = Object.freeze({
  clear: W({ cloud: 0.42, sunDim: 1, wind: 0.25 }),
  cloudy: W({ cloud: 0.75, sunDim: 0.55, wind: 0.45 }),
  drizzle: W({ cloud: 0.82, sunDim: 0.6, rain: 0.35, fog: 0.07, wind: 0.4 }), // R4 毛毛雨：雨量約 0.35、霧輕（中雨 0.15 的一半）
  rain: W({ cloud: 0.9, sunDim: 0.55, rain: 1, fog: 0.15, wind: 0.6 }),
  storm: W({ cloud: 0.95, sunDim: 0.45, rain: 1.6, fog: 0.25, wind: 1 }),
  // 使用者 12/17：霧天不畫貼地霧團（雜訊紋路像白色網斑，自然景觀不會這樣），只留均勻的霧；工業霧同
  fog: W({ cloud: 0.6, sunDim: 0.55, fog: 1, wind: 0.08 }),
  snow: W({ cloud: 0.8, sunDim: 0.55, snow: 1, fog: 0.2, wind: 0.35 }),
  sand: W({ cloud: 0.3, sunDim: 0.75, sand: 1, fog: 0.45, wind: 0.9 }),
  sakura: W({ cloud: 0.45, sunDim: 0.95, petal: 1, wind: 0.4 }),
  leaves: W({ cloud: 0.5, sunDim: 0.9, leaf: 1, wind: 0.5 }),
  smog: W({ cloud: 0.7, sunDim: 0.6, fog: 1, smog: 1, wind: 0.15 }), // R2：霧拉滿（原廠 cloud3 是全畫面 0.78 的灰褐雲，0.7／0.8 在俯視鏡頭看不出來）
});

export const canRain = map => Object.keys(WEATHER_WEIGHTS[climateOf(map)]).some(kind => WEATHER[kind].rain > 0); // 這張圖會不會下雨（沙漠、雪地、室內不會）
// 整數雜湊（splitmix32 縮版），種子＝地圖名＋段號：同一張圖、同一段，每個玩家算出同一個數。
export function hash32(...parts) {
  let h = 0x9e3779b9;
  for (const p of parts) {
    const s = String(p);
    for (let i = 0; i < s.length; i++) { h = Math.imul(h ^ s.charCodeAt(i), 0x85ebca6b); h ^= h >>> 13; }
    h = Math.imul(h ^ (h >>> 16), 0xc2b2ae35); h ^= h >>> 16;
  }
  return h >>> 0;
}
const unit = (...p) => hash32(...p) / 4294967296;
// 段的邊界：每 40 分鐘一格，各自抖 ±10 分鐘 → 每段 20～60 分鐘；O(1) 從任何時刻算出在第幾段。錨點＝2026-01-01 00:00 台灣時間。
export const SEGMENT = Object.freeze({ every: 40 * 60e3, jitter: 10 * 60e3, anchor: GAME_EPOCH, blendMs: 4 * 60e3, dryMs: 15 * 60e3 });
export const boundary = k => SEGMENT.anchor + k * SEGMENT.every + (unit('b', k) * 2 - 1) * SEGMENT.jitter;
export function segmentAt(ms) {
  let k = Math.floor((ms - SEGMENT.anchor) / SEGMENT.every);
  if (ms < boundary(k)) k--; else if (ms >= boundary(k + 1)) k++;
  return k;
}
function pick(weights, r, exclude) {
  const list = Object.entries(weights).filter(([w]) => !exclude.has(w));
  const total = list.reduce((s, [, n]) => s + n, 0);
  let x = r * total;
  for (const [w, n] of list) { if ((x -= n) < 0) return w; }
  return list.at(-1)[0];
}
// 第 k 段的天氣。偶數段自由抽；奇數段不和左右兩段相同 → 相鄰兩段一定不同，每種天氣一次就是一段（20～60 分鐘），不會連成好幾小時。
export function weatherOfSegment(map, k) {
  const climate = climateOf(map), w = WEATHER_WEIGHTS[climate];
  if (Object.keys(w).length < 3) return Object.keys(w)[0];
  const even = j => pick(w, unit('w', climate, j), new Set()); // 12/16：種子＝氣候（同氣候的圖同一刻同天氣，使用者核准）
  if (k % 2 === 0) return even(k);
  return pick(w, unit('w', climate, k), new Set([even(k - 1), even(k + 1)]));
}
// 使用者 12/17（楓葉太常出現）：晴天／陰天時場景自帶的零星落葉，只有五分之一的天氣段才飄（原本每段都飄）；同氣候的圖同一段一起飄。autumn 的落葉天同時 26 → 8。
export const LEAF_CHANCE = 0.2;
// 使用者 12/23（城鎮沒有樹，飄楓葉不合理；合理的地方照樣有）：零星落葉只在有樹的野外和斐揚一帶，世界樹大廳與其他城鎮不飄。
const LEAFY = /^pay|_fild\d/;
export const leavesNow = (map, k) => LEAFY.test(String(map ?? '').toLowerCase()) && unit('lf', climateOf(map), k) < LEAF_CHANCE;
// R4：地面濕的程度依雨量（毛毛雨約六成濕；中雨以上全濕）。
export const wetOf = rain => clamp01(rain / 0.6);
const smooth01 = x => { const t = clamp01(x); return t * t * (3 - 2 * t); };
// R4 水窪（三方比勝者：雨量累積的「水位」＋地面雜訊當高低起伏，水位淹過的地方才是水窪——低處先積、雨越久越多越大；原廠 RainWeather.js:742-805 逐滴長大／
// :1101-1164 停雨蒸發的時間感照用）。full：雨量 ≥ full 的雨最高水位 1；毛毛雨（≤ none）不起水窪。fillMs：中雨（1）從乾到滿的時間，雨量越大越快。
export const PUDDLE = Object.freeze({ none: 0.5, full: 1, fillMs: 8 * 60e3, dryMs: 15 * 60e3 });
export function pool(rain, elapsedMs) {
  const cap = clamp01((rain - PUDDLE.none) / (PUDDLE.full - PUDDLE.none));
  return cap > 0 && elapsedMs > 0 ? cap * smooth01(elapsedMs * rain / PUDDLE.fillMs) : 0;
}
// R4 陣雨：同一場雨內雨量每 30～90 秒換一個目標（該級 ±25%），畫雨的地方用 rampRain 慢慢走過去（不跳）。和天氣同一套種子（地圖＋伺服器時刻），所有玩家同一陣。
export const SWELL = Object.freeze({ every: 60e3, jitter: 15e3, range: 0.25 });
export function rainSwell(map, ms) {
  const c = climateOf(map), edge = j => SEGMENT.anchor + j * SWELL.every + (unit('sb', c, j) * 2 - 1) * SWELL.jitter;
  let j = Math.floor((ms - SEGMENT.anchor) / SWELL.every);
  if (ms < edge(j)) j--; else if (ms >= edge(j + 1)) j++;
  return 1 + SWELL.range * (unit('sw', c, j) * 2 - 1);
}
// 這一刻的天氣（含切換時 4 分鐘平滑過渡、雨停後 15 分鐘慢慢乾）與風。
export function weatherAt(map, ms) {
  const k = segmentAt(ms), start = boundary(k), kind = weatherOfSegment(map, k), prevKind = weatherOfSegment(map, k - 1);
  const t = clamp01((ms - start) / SEGMENT.blendMs), s = t * t * (3 - 2 * t), a = WEATHER[prevKind], b = WEATHER[kind];
  const out = { kind, prevKind, blend: s, segment: k, startsAt: start, endsAt: boundary(k + 1) };
  for (const key of Object.keys(b)) out[key] = mix(a[key], b[key], s);
  const rainNow = b.rain > 0 ? clamp01((ms - start) / (5 * 60e3)) * wetOf(b.rain) : 0, rainBefore = a.rain > 0 ? clamp01(1 - (ms - start) / SEGMENT.dryMs) * wetOf(a.rain) : 0;
  const climate = climateOf(map), indoor = climate === 'indoor';
  out.wet = indoor ? 0 : Math.max(rainNow, rainBefore);
  // R4 水窪水位：這段在下雨就從 0 慢慢漲（雨越大越快）；上一段下雨、這段停了，就從上一段結束時的水位在 dryMs 內慢慢退
  out.puddle = indoor ? 0 : Math.max(pool(b.rain, ms - start), pool(a.rain, start - boundary(k - 1)) * (1 - smooth01((ms - start) / PUDDLE.dryMs)));
  // 風向：每段一個方向（相鄰段平滑轉過去），雲影和落葉都往這邊走
  const ang = j => unit('d', climate, j) * Math.PI * 2, a0 = ang(k - 1), a1 = ang(k), da = Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0)), dir = a0 + da * s;
  out.windDir = [Math.cos(dir), Math.sin(dir)];
  return out;
}
// 陣風：底風 × (0.55～1.15)，幾個不同週期的正弦疊起來（8～40 秒一陣）；t 秒。
export const gust = (base, t) => base * (0.85 + 0.18 * Math.sin(t * 0.21) + 0.12 * Math.sin(t * 0.53 + 1.7) + 0.08 * Math.sin(t * 1.37 + 0.4));

let events = null; // 全服氣象事件（odin-sea-event.mjs withEvents）：(地圖, 時刻, 原本的天氣) → 疊上事件的天氣。沒接＝沒有事件，一切照舊
export const setWeatherEvents = fn => { events = fn; };
// 整體環境：map＋伺服器時刻 → 太陽方向、時段色、天氣、風。室內＝正午、無天氣（照原廠樣子），只留玩家火把。
// 全服氣象事件（odin-weather-stage.mjs，預設不裝）在這裡把當地的天氣與光照換成事件的樣子：地面、天空、玻璃、雨雪都讀同一份，不會各說各話。沒裝＝原值原樣。
let tuner = null;
export function tuneEnvironment(fn) { tuner = typeof fn === 'function' ? fn : null; }
export function environment(map, ms, forcedKind = null, cave = false) { // forcedKind：診斷／截圖強制天氣（照樣走下面夜裡的調整，和實際一致）；cave：isCave 的結果（洞穴沒有天氣）
  const climate = climateOf(map);
  if ((climate === 'indoor' || cave === true) && !(opened && mapKey(map) === opened)) return { climate, indoor: true, sun: { elev: 60, az: 180 }, tod: timeOfDay(90), weather: { ...WEATHER.clear, cloud: 0, wind: 0, wet: 0, puddle: 0, kind: 'clear', windDir: [1, 0] }, wind: 0 };
  const sun = gameSun(ms), tod = timeOfDay(sun.elev, sun.az < 180); // 太陽在東半邊＝上午（R9 晨光組）
  let weather = weatherAt(map, ms); if (events) weather = events(mapKey(map), ms, weather);
  if (forcedKind && WEATHER[forcedKind]) weather = { ...weather, ...WEATHER[forcedKind], kind: forcedKind, wet: wetOf(WEATHER[forcedKind].rain), puddle: pool(WEATHER[forcedKind].rain, Infinity) };
  // R10：拿掉 R6「夜裡天氣遮光拉回」（為 65% 底線而設，雨夜只比雨天白天暗 9%）；雨夜照樣被雲雨再壓暗（中控 12/10）
  const out = { climate, indoor: false, sun, tod, weather, wind: gust(weather.wind, ms / 1000) };
  return tuner ? tuner(out, map, ms) : out;
}
// 夜裡亮窗的比例（使用者 12/08：黃昏漸亮、深夜部分熄燈、清晨漸熄）：遊戲時刻的小時（0～24）＋時段的 night。
export function windowsLit(ms, night) {
  if (night <= 0) return 0;
  const h = gameHour(ms);
  const late = h >= 22 ? mix(0.75, 0.45, clamp01((h - 22) / 2)) : h < 5 ? mix(0.45, 0.22, clamp01(h / 5)) : 0.75;
  return late * Math.min(1, night * 1.4);
}
// 同一晚固定（同一扇窗整晚亮或不亮）：以「遊戲日，中午換日」當種子。
// 12/17 cave-nebula：「第幾晚」只由這一個函式決定（遊戲日、中午換日：跨遊戲午夜仍是同一晚；中控 12/17 16:10 改用 gameDay）。
export const nightOf = ms => gameDay(ms - GAME_DAY / 2);
export const nightSeed = ms => nightOf(ms) % 997 / 997;

// 星雲天空（使用者 12/17「洞穴看不到天空…漂亮的星雲，不要太亮…真實的那種」；野外晚上也用）。
// 洞穴＝「climateOf 室內且不是建築室內（DB.isIndoor）」或 enclosed()（中控 12/17 之三）。
export const isCave = (map, { building = false, enclosed = false } = {}) => (climateOf(map) === 'indoor' && building !== true) || enclosed === true;
// 洞穴的星雲只看地圖名（永久固定）：怪物最高等級 ≥120 的洞穴（public/ro/data/map-info.json fullLevelRange；test-g211-cave-nebula.mjs 逐張比對）用 tarantula，其餘三張平均分。
export const HIGH_CAVES = new Set(('abbey01 abbey02 abbey03 abyss_01 abyss_02 abyss_03 dic_dun01 dic_dun02 dic_dun03 ecl_tdun01 ecl_tdun02 ecl_tdun03 ein_dun03 gefenia01 gefenia02 gefenia03 ' +
  'gefenia04 gl_cas02 gl_in01 gl_knt01 gl_knt02 glast_01 juperos_02 lasa_dun02 lasa_dun03 lhz_dun01 lhz_dun02 lhz_dun03 mag_dun03 moro_vol nameless_n odin_tem01 odin_tem02 odin_tem03 oz_dun01 ' +
  'oz_dun02 pay_dun04 prt_maze03 ra_san01 ra_san02 ra_san03 ra_san04 ra_san05 tha_t07 tha_t08 tha_t09 tha_t10 tha_t11 tha_t12 thor_v01 thor_v02 thor_v03 ver_tunn').split(' '));
// 這張圖是不是洞穴（odin-hunt-stage 換圖時（Models.init）用 isCave＋enclosed＋DB.isIndoor 算好放這裡）；還沒算到這張圖時照地圖名的規則（isCave 不含 enclosed）。
let cavePlace = { map: '', cave: false };
const mapKey = m => String(m ?? '').toLowerCase().replace(/\.(gat|rsw)$/, '');
export function setSkyCave(map, cave) { cavePlace = { map: mapKey(map), cave: cave === true }; }
let opened = '', bare = false; export const setOpenAir = (map, sky = false) => { opened = mapKey(map); bare = sky; }; // 火山爆發期間，神殿島當成戶外（odin-volcano-stage.mjs；平常空字串＝照舊）；bare：頭上也換成真的天空了
export const skyCaveOf = map => (bare && opened && mapKey(map) === opened ? false : mapKey(map) === cavePlace.map ? cavePlace.cave : isCave(mapKey(map)));
export const CAVE_NEBULAE = Object.freeze(['trifid', 'cathead', 'cliffs']), WILD_NEBULAE = Object.freeze(['trifid', 'cathead', 'cliffs', 'tarantula', 'pillars', 'yso']);
export const LION_CHANCE = 0.05; // 野外：每張圖每晚各自獨立 5% 是「天上一顆眼睛」（lion）
export const caveNebula = map => { const m = String(map ?? '').toLowerCase(); return HIGH_CAVES.has(m) ? 'tarantula' : CAVE_NEBULAE[Math.floor(unit('nc', m) * 3)]; };
// 野外晚上那張：地圖名＋nightOf（同圖同晚所有玩家同一張、重整不變、隔晚重算）。
export const wildNebula = (map, night) => { const m = String(map ?? '').toLowerCase(); return unit('nl', m, night) < LION_CHANCE ? 'lion' : WILD_NEBULAE[Math.floor(unit('nw', m, night) * 6)]; };

// 煙火（使用者 12/10：「偶爾在晴天晚上放」「不用等活動」）：每個遊戲晚上一格，80% 機率放一場、每場 30～60 秒、開場時刻在日落～23:00（遊戲時刻）內隨機；
// 開場與收場時這張圖都是晴天（不在過渡中）才放。種子＝地圖名＋格號（同一張圖所有玩家同一刻看到同一場，同天氣段做法）。
// 原廠：Legacy PokJukWeatherEffect（煙火，rAthena fireworks 旗標／Legacy WeatherEffect.js:35 comodo 常駐）沒有時刻表，這是本專案的排程。
export const FIREWORKS = Object.freeze({ slotMs: GAME_DAY, chance: 0.8, minMs: 30e3, maxMs: 60e3, endHour: 23, every: 1.6, finaleMs: 6e3 });
export function fireworksShow(map, k) {
  const c = climateOf(map), F = FIREWORKS;
  if (c === 'indoor' || Object.keys(WEATHER_WEIGHTS[c]).length < 3 || unit('fw', map, k) >= F.chance) return null;
  const dur = F.minMs + unit('fwd', map, k) * (F.maxMs - F.minMs), hour = GAME_DAY / 24, from = GAME_SUNSET * hour,
    start = GAME_EPOCH + k * F.slotMs + from + unit('fws', map, k) * (F.endHour * hour - from - dur), end = start + dur;
  const a = weatherAt(map, start), b = weatherAt(map, end);
  if (a.kind !== 'clear' || a.blend < 1 || b.kind !== 'clear') return null; // 相鄰兩段天氣一定不同（weatherOfSegment）→ 開場收場都晴＝同一段、整場晴
  return { map, slot: k, start, end };
}
// 這一刻正在放的那一場（沒有＝null）
export function fireworksAt(map, ms) {
  const k = gameDay(ms);
  const s = fireworksShow(map, k);
  return s && ms >= s.start && ms < s.end ? s : null;
}
// 一場裡第 j 發：發射時刻（ms）、炸開點在畫面上的位置、炸開高度、顏色（原廠 5 色，PokJukWeatherEffect.js:259-289）、大小；最後 6 秒連發（收尾）。
export function fireworkBursts(show) {
  const out = [], F = FIREWORKS, d = show.end - show.start;
  for (let t = 0, j = 0; t < d - 2500; j++) {
    const u = k => unit('fb', show.map, show.slot, j, k), finale = t > d - F.finaleMs - 2500;
    out.push({ j, at: show.start + t, sx: (u(0) * 2 - 1) * 0.3, sy: 0.68 + u(1) * 0.04, height: 11 + u(2) * 7, color: Math.floor(u(3) * 5), color2: Math.floor(u(4) * 5), scale: 0.85 + u(5) * 0.25 }); // sx／sy：炸開點落在畫面哪裡（−1～1；R2 炸開半徑約 0.38 NDC（直徑約主角 3 倍），中心放在上半部 0.68～0.72，下緣在主角頭頂（手機俯視約 0.21～0.26）之上）
    t += (finale ? 0.45 : F.every * (0.6 + 0.8 * u(6))) * 1000;
  }
  return out;
}
