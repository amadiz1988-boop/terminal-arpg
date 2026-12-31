// G8L-211 全服氣象事件的畫面：把排程（odin-weather-events.mjs）接到舞台上。伺服器開著，app.js 才會載這一支；沒載＝舞台一個字都沒變。
// 三件事：當地的天氣與光照換成事件的樣子（tuneEnvironment，一秒一次）、天空奇觀（天空畫完之後）、漏斗與沙塵牆（角色畫完之後）。
// 只有「主角在事件那張圖、已經看得到、畫面裡真的有」才畫；其他時候每格只比一次時間。不下載、不連線、沒有計時器。
import { WEATHER, gust, skyCaveOf } from './odin-gfx-sky.mjs';
import { createWonders, skyDirection, wonderGate, wonderLight, WONDERS } from './odin-sky-wonders.mjs';
import { SHOWER, createShower, eyeAt } from './odin-meteor-shower.mjs';
import { FUNNELS, LIGHT, funnelAt, funnelShape, installFunnel, smooth, stormWeather } from './odin-gfx-funnel.mjs';
import { carryAt, funnelTrips } from './odin-gfx-funnel-path.mjs';
import { createVortexShow, heroPixels } from './odin-gfx-vortex-show.mjs';
import { CARRY_TO } from './odin-nature-force.mjs';
import { soilOf } from './odin-gfx-funnel-soil.mjs';
import { createLift, installDebris } from './odin-gfx-funnel-debris.mjs';
import { WALL, dustAir } from './odin-gfx-dustwall.mjs';
import { FIELD, createField } from './odin-gfx-snowfield.mjs';
import { lampOf } from './odin-gfx-prints.mjs';
import { installFogTouch } from './odin-gfx-seafog-touch.mjs';
import { installBolt } from './odin-gfx-bolt.mjs';
import { installStorm, strikeLamp } from './odin-gfx-storm.mjs';
import { STORM, momentOf, outflowOf } from './odin-weather-storm.mjs';
import { createDrift, gustsOf, pilesOf, windAt, windOf } from './odin-weather-drift.mjs';
import { installDrift } from './odin-gfx-drift.mjs';
import { clearing, installEyewall } from './odin-gfx-eyewall.mjs';
import { COAT, createCoat } from './odin-gfx-bodysnow.mjs';
import { JOB, installAct } from './odin-gfx-weather-act.mjs';
import { devilJobs, dustRate } from './odin-weather-dustdevil.mjs';
import { installSand } from './odin-weather-sandstorm.mjs';
import { installWhiteout, sightAt, thickAt } from './odin-gfx-whiteout.mjs';
import { cycleAt, cycleEvents, eventsAt } from './odin-weather-events.mjs';
import { SKY_TOUCH, bodyLit, createSkyTouches, skyClock } from './odin-sky-events.mjs';
import { heading } from './odin-town-path.mjs';
import { noteFault } from './odin-hunt-diary.mjs';

const MIN = 60e3, RAD = Math.PI / 180, clamp01 = x => Math.min(1, Math.max(0, x)), ease = x => { const t = clamp01(x); return t * t * (3 - 2 * t); }, mix = (a, b, t) => a + (b - a) * t;
export const FUNNEL_OF = Object.freeze({ tornado: 'tornado', waterspout: 'spout', dustdevil: 'devil' });
// 事件當地該是什麼天氣（odin-gfx-sky.mjs WEATHER 的種類）＋加強哪幾項。天空奇觀要晴空，雲雪花葉全讓開
export const LOCAL = Object.freeze({
  tornado: ['cloudy', { wind: 1, cloud: 0.92 }], waterspout: ['cloudy', { wind: 0.9, cloud: 0.92 }], dustdevil: ['clear', { wind: 0.55 }], sandstorm: ['sand', { wind: 1 }], fog: ['cloudy', { fog: 0, wind: 0.3 }], thunder: ['storm', { sunDim: 0.38 }], // 比平常的暴雨再暗一成多，閃光才明顯
  blizzard: ['snow', { snow: 0, fog: 0.95, wind: 1, cloud: 0.5, sunDim: 0.06 }], petals: ['sakura', { wind: 0.7, petal: 0 }], leaves: ['leaves', { wind: 0.8, leaf: 0 }], /* 空中與會跑的花葉由 odin-gfx-drift.mjs 畫 */ ...Object.fromEntries(WONDERS.map(k => [k, ['clear', {}]])), rainbow: ['cloudy', { cloud: 0.8, sunDim: 0.95 }], // 彩虹後面是灰的雨雲，地上卻有太陽
});
const LIE = Object.freeze({ petals: 1, leaves: 2 }); // 高峰前慢慢鋪滿一地，解除前兩分鐘退掉
const WHITE = Object.freeze([184 / 255, 191 / 255, 201 / 255]); // 實錄量到的天地再提亮（中控看圖：不要偏深藍）
const BLANCH = Object.freeze([1.95, 1.62, 1.32]); // 雪地圖的天光本來偏藍：補成灰白
const RUSH = 75e3; // 沙牆最後 75 秒從 150 格外每秒 2 格推過來，高峰那一刻撞到觀賞點（和 odin-nature-force.mjs WALL 同一個時刻、同一個速度）
const ARRIVE = Object.freeze({ ms: 10e3, near: 15 }); // 換圖後幾毫秒內、離觀賞點幾格內算「到了現場」
const REST = 30e3; // 出錯的那一部分停多久再試
const QUIET = 3 * MIN, BACK = 2 * MIN; // 警戒前三分鐘開始換過去，解除前兩分鐘換回來：看不到雲雪突然消失
export const sway = (e, ms) => (e.kind === 'meteors' ? Math.min(ease((ms - e.phases.announce) / SHOWER.clearMs), ease((e.phases.clear - ms) / SHOWER.backMs)) : Math.min(ease((ms - e.phases.warn + QUIET) / QUIET), ease((e.phases.clear - ms) / BACK))); // 流星雨：發布後三分鐘雲就讓開（第一顆在那之後才來），最後一顆走了雲才回來，不跟強度走
const SEA = Object.freeze({ typhoon: 186, noctiluca: 200 }); // 海上的事件：天氣與浪由 odin-sea-event.mjs 自己疊（這裡不再疊一次），到現場只管鏡頭看哪裡（俯仰幾度）
export const eventOn = (map, ms) => {
  const { current } = eventsAt(ms, 0);
  const local = current.find(e => e.map === map && (LOCAL[e.kind] || SEA[e.kind]));
  if (local || map !== 'morocc') return local ?? null;
  // 遺跡的血月也能在夢羅克城觀看，保留原事件與觀賞點。
  return current.find(e => e.kind === 'bloodmoon' && e.map === 'moc_ruins') ?? null;
};
// 交給海面的清單：給排好的那一份原物件（一場的每一道浪記在物件上，只算一次）；長浪比發布早到、比解除晚走，前後多看一刻鐘
export function seaEvents(map, ms) { const out = []; for (let c = cycleAt(ms - 15 * MIN); c <= cycleAt(ms + 15 * MIN); c++) for (const e of cycleEvents(c)) if (e.map === map && SEA[e.kind] && !e.held) out.push(e); return out; }
const lerpAt = (ms, points) => { for (let i = 1; i < points.length; i++) if (ms < points[i][0]) { const [a, u] = points[i - 1], [b, v] = points[i]; return mix(u, v, clamp01((ms - a) / (b - a))); } return 1; };
// 漏斗與沙牆自己只認得「從 0 走到 1」：把四個階段對上去。漏斗 u＜.2 形成、＜.62 成熟、＜.85 減弱；沙牆 u＝.46 那一刻正好推到現場；海霧 u＜.36 灌入、＜.62 最濃、之後由上往下散
const GOLD = Object.freeze([1.35, 1.05, 0.62]), GREEN = Object.freeze([0.65 * 0.8, 0.8, 0.8]); // 龍捲風逼近時天空轉青綠、再暗兩成（同一張表第 1 項）
const pointsOf = e => { const p = e.phases;
  const at = gone => (gone < 0 ? WALL.cross * (1 + gone / WALL.ahead) : WALL.cross + (1 - WALL.cross) * gone / WALL.behind), hit = FAR.sandstorm; // gone：牆過了落腳處幾格；觀賞點在 hit
  return e.kind === 'sandstorm' ? [[p.warn, 0], [p.peak - RUSH, at(hit - 2 * RUSH / 1e3)], [p.peak - hit * 500, WALL.cross], [p.peak, at(hit)], [p.fade, 0.58], [p.clear, 1]] : [[p.warn, 0], [p.peak, 0.4], [p.fade, 0.64], [p.clear, 1]]; // 漏斗走自己的路線（tripOf）
};
// 漩渦：一場走好幾趟，每一趟是一條算好的路線（odin-gfx-funnel-path.mjs；伺服器吸人時用同一條）。第一趟前 3 分鐘雲盤先轉、漏斗才往下伸。兩趟之間＝null
const tripOf = (e, ms) => funnelTrips(e).find(t => ms >= t.start - t.lead && ms < t.end) ?? null;
// 天要陰多久：第一趟的雲盤一出現就暗下來，最後一趟走了才放晴（兩趟之間不會忽然亮起來）
const stormOf = (e, ms) => { const dark = FUNNELS[FUNNEL_OF[e.kind]].dark * ease(e.strength / 0.6) * ease((ms - e.phases.peak + 3 * MIN) / (2 * MIN)) * ease((e.phases.fade + MIN - ms) / MIN); return dark > 0 ? { dark } : null; };
export const stageOf = (e, ms) => (ms < e.phases.warn || ms >= e.phases.clear ? null : lerpAt(ms, pointsOf(e)));
// 漏斗站的地方：從觀賞點看過去的後面（海上的用 focus），往左右走、不往人身上走——在現場的玩家永遠不會被捲到。離觀賞點 FAR 格
const BEACON = Object.freeze({ alberta: { pos: [222, 24.5, 121.5] } }); // 燈塔的燈：[x, 高, z]
const FAR = Object.freeze({ sandstorm: 12 });
export function placeOf(e) {
  const to = e.kind === 'fog' && e.focus ? e.focus : e, dx = to.x - e.view.x, dy = to.y - e.view.y, n = Math.hypot(dx, dy) || 1, far = FAR[e.kind];
  if (e.kind === 'fog') return { pos: [e.view.x + 0.5, e.view.y + 0.5], wind: [-dx / n, -dy / n] }; // 從外海往觀賞點灌進來
  const pos = e.focus ? [e.focus.x + 0.5, e.focus.y + 0.5] : far ? [e.view.x + 0.5 + dx / n * far, e.view.y + 0.5 + dy / n * far] : [e.x + 0.5, e.y + 0.5];
  return { pos, wind: e.kind === 'sandstorm' ? [-dx / n, -dy / n] : [-dy / n, dx / n] }; // 沙牆迎面推過來
}
export function shaped(e, ms, ground) { // → installFunnel／installSand 的 event
  if (FUNNEL_OF[e.kind]) { const t = tripOf(e, ms); return t && { ...t, ground }; }
  const u = stageOf(e, ms); if (u === null) return null;
  const { pos, wind } = placeOf(e), points = pointsOf(e), i = Math.max(1, points.findIndex(p => ms < p[0])), [a, ua] = points[i - 1], [b, ub] = points[i], span = (b - a) / (ub - ua), start = a - ua * span;
  return { id: e.id, kind: e.kind, pos, wind, ground, strength: e.strength, start, end: start + span };
}
// 天空奇觀的一格。日月畫在天空照片上看得到的那個位置（照片的太陽高度不是遊戲時刻的）；彩虹要太陽低，圓弧才在地平線上
export function wonderOf(e, ms, { elev, az, night, cover, photo = null }) {
  if (!WONDERS.includes(e.kind) || !(e.intensity > 0 || e.kind === 'meteors')) return null;
  const clock = skyClock(e, ms), strength = clock?.strength ?? clamp01(e.intensity / e.strength), sun = skyDirection(Math.max(4, photo?.up ?? elev), az + (photo?.turn ?? 0)), moon = skyDirection(35, az + 180);
  return { kind: e.kind, strength, time: ms / 1000, sun: e.kind === 'rainbow' ? skyDirection(Math.min(20, Math.max(6, elev)), az) : sun, moon, night, cover, toward: Math.atan2(e.x - e.view.x, e.y - e.view.y) / RAD, leaving: clock?.leaving ?? ms > e.phases.fade, ...clock && { double: clock.double, wipe: clock.wipe, side: clock.side } };
}
// 到了現場鏡頭看哪裡（Legacy 的角度：yaw 度；pitch 180＝平視、小於＝抬頭，230＝原廠俯視）
export function aimOf(e, ms, sky) {
  const face = d => ({ yaw: Math.atan2(-d[0], d[2]) / RAD, up: Math.asin(-d[1]) / RAD }), w = wonderOf({ ...e, intensity: e.strength }, ms, sky);
  if (w && (e.kind === 'eclipse' || e.kind === 'bloodmoon')) { const f = face(e.kind === 'eclipse' ? w.sun : w.moon); return { yaw: f.yaw, pitch: 180 - f.up }; }
  if (e.kind === 'rainbow' && w) return { yaw: face(w.sun).yaw + 180, pitch: 168 };
  const at = placeOf(e), pos = e.kind === 'fog' ? [at.pos[0] - at.wind[0], at.pos[1] - at.wind[1]] : funnelAt(FUNNEL_OF[e.kind] ? shaped(e, ms, 0) : null, ms)?.pos ?? at.pos, yaw = Math.atan2(-(pos[0] - e.view.x - 0.5), pos[1] - e.view.y - 0.5) / RAD;
  return { yaw, pitch: SEA[e.kind] ?? (w ? 160 : e.kind === 'tornado' || e.kind === 'waterspout' ? 170 : e.kind === 'dustdevil' || e.kind === 'sandstorm' || e.kind === 'fog' ? 186 : e.kind === 'thunder' ? 174 : 205) }; // 雷暴：看得到整片天
}
// 環境 → 事件當地的環境（新的一份，不改原來的）。沒有事件回原來那一份
export function tuned(env, e, ms, at = null) {
  const q = e && LOCAL[e.kind] && !env.indoor ? sway(e, ms) : 0; if (!(q > 0)) return env;
  const [kind, more] = LOCAL[e.kind], target = { ...WEATHER[kind], ...more }, weather = { ...env.weather }, dust = e.kind === 'sandstorm' ? dustAir(shaped(e, ms, 0), ms, at ?? [e.view.x, e.view.y]) : null;
  if (e.kind === 'sandstorm') { const k = dust?.amount ?? 0; target.sand *= mix(0.25, 1, k); target.fog = mix(0.1, 0.95, k); target.cloud = mix(target.cloud, 0.97, dust?.inside ?? 0); target.sunDim = mix(target.sunDim, 0.5, dust?.cover ?? 0); } // 在牆裡看不到藍天；太陽被牆擋住幾成，影子就淡幾成
  for (const key of Object.keys(target)) if (typeof target[key] === 'number' && typeof weather[key] === 'number') weather[key] = mix(weather[key], target[key], q);
  const storm = FUNNEL_OF[e.kind] ? stormOf(e, ms) : null; if (storm) Object.assign(weather, stormWeather(weather, storm)); // 漏斗頂端是一片低雲底：天空要跟著變陰，不然像一塊雲掛在藍天裡
  if (q > 0.5) weather.kind = kind;
  if (e.kind === 'rainbow') { weather.wet = Math.max(weather.wet, 0.6 * q); weather.puddle = Math.max(weather.puddle, 0.6 * q); } // 雨剛停
  if (kind === 'storm') { weather.wet = Math.max(weather.wet, q); weather.puddle = Math.max(weather.puddle, 0.8 * q); }
  const out = { ...env, weather, wind: gust(weather.wind, ms / 1000) }, by = (c, k) => c.map((v, i) => v * k[i]), { tod } = env;
  if (e.kind === 'blizzard') { out.shroud = { k: q, near: -3, far: 40, sight: sightAt, rgb: WHITE }; out.tod = { ...tod, sky: by(tod.sky, BLANCH.map(c => mix(1, c, q * (1 - tod.night)))), sprite: by(tod.sprite, [0.86, 0.9, 0.95].map(c => mix(1, c, q))) }; } // 白茫：太陽直射幾乎沒有（人和樹沒有清楚的影子），改由整片天光照亮；一陣濃一陣淡，濃的時候十格外看不見（實錄 g211-weather-evidence/tables/暴風雪.md 第 2～4 項）
  if (e.kind === 'blizzard') out.direct = 1 - q; if (dust) out.direct = 1 - q * dust.cover; // 人影剩幾成直射的那一條（odin-actor-shadow.mjs）；0＝只剩腳邊一小團
  if (dust) { const gone = smooth(62, 42, dust.distance) * dust.amount ** 0.25, far = Math.min(dust.visibility * 1.4, dust.distance > 0 ? Math.max(13 + 2.4 * smooth(12, 0, dust.distance), dust.distance - 16) : Infinity); if (gone > 0) out.shroud = { k: q * gone, sky: q * dust.inside, tint: q * Math.min(1, 5 * gone), near: Math.max(-0.3 * dust.visibility, far * 0.35 - 6), far, rgb: dust.fog.rgb }; } // 牆前十來格的樹、帳篷先整棵化進沙裡，不會被牆切成半片浮在空中
  if (dust) { const k = dust.sun.color.map(c => c * dust.sun.dim); const warm = [1.75, 1.2, 0.6].map(c => mix(1, c, dust.inside)); out.tod = { ...tod, sun: by(tod.sun, k), sky: by(by(tod.sky, k.map(c => mix(1, c, 0.35))), warm.map(c => c * (1 - 0.1 * dust.fresh))), sprite: by(tod.sprite, [0.8, 0.74, 0.7].map(c => mix(1, c, dust.fresh))) }; } // 牆裡近處的地也是橘的
  if (e.kind === 'tornado') { // 形成時母雲下著雨，漏斗下來就停、地還濕著；散掉之後雲破，金色斜陽照著濕路面兩分鐘（同一張表第 5 項）
    const { warn, peak, clear } = e.phases, gold = ease((ms - clear + 4 * MIN) / MIN) * ease((clear - 45e3 - ms) / MIN), green = GREEN.map(c => mix(1, c, (storm?.dark ?? 0) * (1 - gold))), wet = 0.7 * ease((ms - warn) / (2 * MIN)) * ease((clear - ms) / 60e3);
    weather.rain = Math.max(weather.rain, 0.4 * ease((ms - warn) / MIN) * ease((peak - ms) / (2 * MIN))); weather.wet = Math.max(weather.wet, wet); weather.puddle = Math.max(weather.puddle, wet);
    out.tod = { ...tod, sky: by(tod.sky, green), sun: by(tod.sun, green) }; out.wash = green;
    if (gold > 0) { weather.sunDim = mix(weather.sunDim, 1, gold); weather.cloud = mix(weather.cloud, 0.45, gold); out.tod = { ...out.tod, sun: by(out.tod.sun, GOLD.map(c => mix(1, c, gold))), sky: by(out.tod.sky, GOLD.map(c => mix(1, c, gold * 0.4))) }; }
  }
  if (e.kind === 'thunder') { // 平常那種打雷（照原廠）先停，換劈到地的那種；雷要來之前風先轉向、起一陣強風（雨跟著斜）
    out.ownThunder = true; const { turn, gust: more } = outflowOf(e, ms), [a, b] = weather.windDir ?? [1, 0], c = Math.cos(turn), s = Math.sin(turn); weather.windDir = [a * c - b * s, a * s + b * c]; out.wind = Math.min(1, out.wind + 0.3 * more * q);
  }
  const lie = LIE[e.kind]; if (lie) { const { now } = windAt(e, ms); weather.windDir = windOf(e); out.wind = Math.min(1, out.wind + 0.35 * now * q); } // 樹枝跟著同一陣風晃
  if (lie || e.kind === 'blizzard') out.art = { art: lie ? 0 : q, lie: lie ? [lie, ease((ms - e.phases.warn) / (e.phases.peak - e.phases.warn)) * ease((e.phases.clear - ms) / BACK)] : null };
  if (e.kind === 'bloodmoon') out.moonless = q; // 夜景照片自己有一顆月亮：先換成沒有月亮的星空，天上才不會兩顆
  const w = wonderOf(e, ms, { ...env.sun, night: tod.night, cover: Math.max(0, (weather.cloud - 0.42) / 0.5) }), L = w && wonderLight(w);
  if (L) { out.skyNight = tod.night; out.air = L.air; out.sunShown = L.sunVisible; const lit = bodyLit(e, ms); out.tod = { ...tod, sun: by(tod.sun, L.sun.map(c => c * lit)), sky: by(tod.sky, L.sky), tint: by(tod.tint, L.tint), sprite: by(tod.sprite, L.sprite), night: Math.max(tod.night, L.night) }; }
  return out;
}
// 龍捲風捲著飛的怪物：這張圖自己有的怪，拼成一張小圖（scripts/build-weather-pack.mjs --mobs；私有）。[x, y, 寬, 高] 是圖上的像素，最後一個是牠幾格高
export const MOB_SHEET = Object.freeze({ url: '/ro/client/weather/mobs.ede2f133f4027b29.webp', size: Object.freeze([256, 128]), maps: Object.freeze({
  prt_fild08: [[2, 2, 60, 58, 1.2], [64, 2, 60, 56, 1.1], [126, 2, 60, 48, 0.9], [188, 2, 47, 60, 1.1]], pay_fild08: [[2, 64, 53, 60, 1.6], [57, 64, 24, 60, 1.5], [83, 64, 60, 57, 1.5], [145, 64, 60, 48, 1.1]] }) });
export const mobList = (map, { size: [W, H], maps } = MOB_SHEET) => (maps[map] ?? []).map(([x, y, w, h, high]) => ({ w: high * w / h, h: high, frames: [[x / W, y / H, (x + w) / W, (y + h) / H]] }));
export const themeOf = e => (e.kind === 'waterspout' ? 'sea' : e.map.startsWith('moc') ? 'desert' : e.map.startsWith('xmas') ? 'snow' : /_fild/.test(e.map) ? 'meadow' : 'town');
// 直立圓柱（腳底 pos、高 height、半徑 r）有沒有進畫面：六個角都在同一面外就不畫
export function columnSeen(view, proj, [x, z], ground, height, r) {
  const out = [0, 0, 0, 0, 0]; let n = 0;
  for (const dx of [-r, r]) for (const dz of [-r, r]) for (const y of [ground, ground + height]) {
    const p = [x + dx, -y, z + dz], v = [0, 1, 2].map(i => view[i] * p[0] + view[4 + i] * p[1] + view[8 + i] * p[2] + view[12 + i]), cx = proj[0] * v[0] + proj[8] * v[2], cy = proj[5] * v[1] + proj[9] * v[2], w = -v[2];
    n++; if (cx < -w) out[0]++; if (cx > w) out[1]++; if (cy < -w) out[2]++; if (cy > w) out[3]++; if (w < 1) out[4]++;
  }
  return !out.includes(n);
}

export function installWeatherArt(P) {
  const { Renderer, Sky, EffectManager, EntityManager, Session, Altitude, GraphicsSettings, gfx, balance, MapRenderer } = P, lift = createLift(), hurt = new Map();
  let on = true, wonders = null, funnel = null, debris = null, mobs = null, wall = null, sea = null, bolt = null, storm = null, startled = null, drift = null, heaps = null, veil = null, ring = null, act = null, held = null, facing = null, askedAt = -Infinity, askedMap = null, live = null, faults = 0;
  const falls = createShower(), arrived = { at: -Infinity, seen: null }; // 流星；到現場：換圖的時刻、已經替他抬過頭的那一場
  const last = { wonder: false, draws: 0 }, clean = m => String(m ?? '').toLowerCase().replace(/\.(gat|rsw)$/, '');
  const level = () => Math.min(3, Math.max(gfx.level(), Math.floor(balance.level) || 1)); // 和雨雪同一個平衡器：吃力就用省的畫法，最省到第 3 檔。各模組的第 4 檔是「不畫」，天氣進行中不准消失（使用者 12/30：手機降到第 4 級，日蝕演到一半不見），所以不給 4
  const heroAt = () => { const p = Session.Entity?.position; return p ? [p[0] + 0.5, p[1] + 0.5] : null; };
  function turnTo(e) {
    const env = gfx.shadowLight.env; if (!env) return; facing = null; // 天色還沒算好就不知道太陽在哪，下一格再轉
    const a = aimOf(e, gfx.clock(), { ...(env?.sun ?? { elev: 45, az: 180 }), night: env?.tod.night ?? 0, cover: 0, photo: P.photoSun() }); P.turn(a.yaw, a.pitch); arrived.seen = e.id;
  }
  const drop = () => { if (wonders) wonders.free(Renderer.gl); funnel?.dispose(); debris?.dispose(); wall?.dispose(); sea?.dispose(); bolt?.dispose(); storm?.dispose(); drift?.dispose(); veil?.dispose(); ring?.dispose(); act?.dispose(); skies.free(); falls.clear(); turnBack(true); if (mobs?.tex) Renderer.gl.deleteTexture(mobs.tex); wonders = funnel = debris = wall = sea = bolt = storm = drift = heaps = veil = ring = act = mobs = null; lift.clear(); hurt.clear(); }; // 結束：貼圖與程式全部還給顯示卡
  // 這張圖現在的事件（一秒查一次；換圖馬上查）。強度每格照時刻算
  function now() {
    const map = clean(P.map()), ms = gfx.clock();
    if (map !== askedMap) arrived.at = ms;
    if (map !== askedMap || Math.abs(ms - askedAt) >= 1000) {
      askedMap = map; askedAt = ms; live = on && map && !skyCaveOf(map) ? eventOn(map, ms) : null;
      if (live?.id !== held) { if (held !== null) drop(); held = live?.id ?? null; resting.clear(); }
    }
    return live;
  }
  // 離主角最近的幾個人：身上積雪、雪流繞著他們
  function near([x, z]) { const out = []; EntityManager.forEach(m => { const p = m.position, T = m.constructor; if (!p || m.objecttype === T.TYPE_EFFECT || m.objecttype === T.TYPE_ITEM || m.objecttype === T.TYPE_WARP) return; const d = Math.hypot(p[0] + 0.5 - x, p[1] + 0.5 - z); if (d < COAT.range && (m === Session.Entity || (gfx.actorShadow?.drew(m) ?? true))) out.push({ id: m.GID, x: p[0], z: p[1], d, mine: m === Session.Entity, npc: m.objecttype === T.TYPE_NPC, mob: m.objecttype === T.TYPE_MOB, sitting: m.action === m.ACTION.SIT, fight: m.action === m.ACTION.ATTACK || m.action === m.ACTION.HURT }); }); return out.sort((a, b) => a.d - b.d).slice(0, COAT.few); }
  // 身上的雪、沙：沒有事件、身上也乾了＝一格只比一次大小
  const coat = createCoat(), bodies = new Float32Array(COAT.few * 4); let crowd = [], shed = [], sent = 0, sunk = 0;
  const devilOf = (e, ms) => { const d = e?.kind === 'dustdevil' ? shaped(e, ms, 0) : null, at = d && funnelAt(d, ms); return at && { ...at, strength: d.strength, ground: high(...at.pos) }; };
  const high = (x, z) => Altitude.getCellHeight(x - 0.5, z - 0.5) || 0, folk = () => crowd.map(q => ({ id: q.id, x: q.x + 0.5, z: q.z + 0.5, ground: high(q.x + 0.5, q.z + 0.5), sitting: q.sitting })); // 格子中心
  const waterTop = () => (MapRenderer?.water?.vertCount > 0 ? -MapRenderer.water.level : -Infinity); // 水面多高（往上為正）；沒有水＝負無限
  const footing = e => { const top = waterTop(), soil = soilOf(e.map) ?? undefined, kind = themeOf(e) === 'desert' ? 'sand' : 'land'; return (x, z) => (high(x, z) < top - 0.3 ? { kind: 'sea' } : { kind, soil }); }; // 漏斗腳下是海、沙還是土：外觀跟著換（odin-gfx-funnel.mjs groundLook）
  const fresh = ms => (shed = shed.filter(s => ms - s.at < 1000)).map(s => ({ ...s, x: s.x + 0.5, z: s.z + 0.5, ground: high(s.x + 0.5, s.z + 0.5) })); // 剛抖下來的沙
  function dress(e) {
    const ms = gfx.clock(), me = heroAt(), env = gfx.shadowLight.env, devil = devilOf(e, ms), k = !e || !env || env.indoor ? 0 : devil ? 1 : e.kind === 'blizzard' ? sway(e, ms) : e.kind === 'sandstorm' ? dustAir(shaped(e, ms, 0), ms, me ?? [e.view.x, e.view.y])?.inside ?? 0 : 0;
    sunk = e?.kind === 'blizzard' ? k : 0; // 腳陷進雪裡幾成
    if (!(k > 0) && !coat.size) { crowd = []; return; } if (!me) return;
    crowd = near(me); for (const s of coat.step(ms, crowd, k > 0.2 ? (e.kind === 'blizzard' ? 'snow' : 'dust') : null, devil ? q => dustRate(devil, { x: q.x + 0.5, z: q.z + 0.5 }) : sunk > 0 ? k * (0.6 + 0.7 * thickAt(ms)) : k)) { shed.push(s); if (shed.length > 8) shed.shift(); }
  }
  gfx.coat.paint = (p, uni) => {
    const n = on ? coat.pack(bodies) : 0, gl = Renderer.gl; if (!n && !sent) return; sent = n; gl.uniform1i(uni(p, 'uG211CoatN'), n); if (!n) return;
    gl.uniform4fv(uni(p, 'uG211Coat'), bodies); gl.uniform4f(uni(p, 'uG211CoatC'), ...(coat.kind === 'dust' ? [...COAT.sand, 1] : [...COAT.snow, 0])); gl.uniform1f(uni(p, 'uG211Sunk'), FIELD.sunk * sunk);
  };
  // 推開霧的人（第一個是主角）
  const foggers = () => { const me = heroAt(); return me ? near(me).map(q => ({ id: q.id, x: q.x + 0.5, z: q.z + 0.5, h: Altitude.getCellHeight(q.x, q.z) || 0 })) : []; };
  const kitOf = gl => ({ gl, glState: gfx.rain.kit.glState, WebGL: gfx.rain.kit.WebGL }), groundOf = e => Altitude.getCellHeight(...(e.focus ? [e.view.x, e.view.y] : [e.x, e.y])); // 往上為正
  // 居民轉過去看天上：城鎮裡走動的交給 odin-town-life.mjs（會停下腳步）；站著的人只轉身，看完轉回來。只在自己的畫面上
  const turned = new Map(), lookUp = (id, way, ms) => {
    if (P.watch?.(id, way, ms)) return; const m = EntityManager.get(id); if (!m || m.walk?.total) return;
    const was = turned.get(id)?.was ?? m.direction, dir = heading(way[0], way[1]); m.direction = dir; turned.set(id, { was, dir, until: gfx.clock() + ms });
  }, turnBack = all => { for (const [id, t] of turned) if (all || gfx.clock() >= t.until || gfx.clock() < t.until - 20e3) { turned.delete(id); const m = EntityManager.get(id); if (m?.direction === t.dir) m.direction = t.was; } }; // 這段時間被別的事轉走的不動他
  const skies = createSkyTouches({ gfx, kit: () => kitOf(Renderer.gl), height: (x, z) => Altitude.getCellHeight(x - 0.5, z - 0.5) || 0, near, emote: (id, emo) => P.local?.({ e: 'emo', id, emo }), watch: lookUp }); // 四個天象的互動
  const wonderNow = e => { const env = gfx.shadowLight.env; return wonderOf(e, gfx.clock(), { ...env.sun, night: env.skyNight ?? env.tod.night, cover: P.skyLook().cover ?? 0, photo: P.photoSun() }); };
  function sheetOf(gl, e) { // 怪物圖：龍捲風那張圖才載，一場一次；載不到就只捲東西
    if (e.kind !== 'tornado') return null;
    if (!mobs) { const mine = mobs = { tex: null, list: mobList(e.map) }, img = new Image(); if (!mine.list.length) return null;
      img.src = MOB_SHEET.url; img.decode().then(() => { if (mobs !== mine) return; const was = gl.getParameter(gl.TEXTURE_BINDING_2D), tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); gl.bindTexture(gl.TEXTURE_2D, was); mine.tex = tex; mine.image = img; }, () => {}); }
    return mobs.tex ? mobs : null;
  }
  // 場上真的怪物：離漏斗夠近的被捲走一圈再放回原位。只改「畫的時候」的位置，畫完馬上還原——打牠、點牠、伺服器的位置都不變
  const people = EntityManager.render;
  EntityManager.render = function (...args) {
    const e = on && !args[4] ? now() : null, moved = []; if (!e || e.kind === 'dustdevil' || !FUNNEL_OF[e.kind]) return people.apply(this, args);
    guard('lift', () => {
      const ms = gfx.clock(), event = shaped(e, ms, groundOf(e)); if (!event) return;
      EntityManager.forEach(m => {
        if (m.objecttype !== m.constructor.TYPE_MOB) return; if (m.action === m.ACTION.HURT) hurt.set(m.GID, ms);
        const at = m.position, d = lift.lift({ id: m.GID, x: at[0] + 0.5, z: at[1] + 0.5, ground: Altitude.getCellHeight(at[0], at[1]), boss: P.elite(m._job), owner: m.owner, hitAt: hurt.get(m.GID) }, ms, event); if (!d) return;
        const own = m.renderEntity; moved.push([m, own]);
        m.renderEntity = function (...a) { const p = this.position, [x, y, z] = p; p[0] = x + d.x; p[1] = y + d.z; p[2] = z + d.y; try { return own.apply(this, a); } finally { p[0] = x; p[1] = y; p[2] = z; } };
      });
    });
    try { return people.apply(this, args); } finally { for (const [m, own] of moved) m.renderEntity = own; }
  };
  // 雷暴：警戒期就編好，第一道才不會頓。先火花、焦痕、煙，再閃電與閃光；打在附近的那一下多一盞真的燈，居民嚇一跳
  function strike(e, ms, view, proj) {
    const kit = kitOf(Renderer.gl), groundAt = (x, z) => Altitude.getCellHeight(x - 0.5, z - 0.5) || 0, me = heroAt(); bolt ??= installBolt(kit); storm ??= installStorm({ ...kit, heightAt: groundAt }); bolt.prepare(); storm.prepare(); if (!me) return;
    const strikes = storm.strikes(e), { flash, omen } = momentOf(strikes, ms), crowd = omen || (flash?.kind === 'near' && startled !== flash.id) ? near(me) : [];
    if (flash?.kind === 'near' && startled !== flash.id) { startled = flash.id; for (const q of crowd) if (q.npc && Math.hypot(q.x - flash.x, q.z - flash.y) <= STORM.flinch) P.local?.({ e: 'emo', id: q.id, emo: SKY_TOUCH.emote.look }); }
    gfx.coat.lamp = strikeLamp(flash, ms, flash ? groundAt(flash.x + 0.5, flash.y + 0.5) : 0, gfx.shadowLight.env.tod.tint);
    last.draws = storm.frame({ ms, strikes, people: omen ? crowd.map(q => ({ x: q.x + 0.5, z: q.z + 0.5, y: groundAt(q.x + 0.5, q.z + 0.5), seed: q.id })) : [], view, proj, level: level() }) + bolt.frame({ strike: flash, strength: e.strength, now: ms, view, proj, center: me, groundAt, sound: gfx.thunderSound });
  }
  // 櫻吹雪、落葉：空中的、會跑的、葉堆、身上積的，一次畫完；最強的那一瞬身邊的居民抬頭看
  function blow(e, ms, view, proj) {
    const env = gfx.shadowLight.env, me = heroAt(), up = (x, z) => Math.max(Altitude.getCellHeight(x - 0.5, z - 0.5) || 0, gfx.waterUp()); if (!me || env.indoor || !(sway(e, ms) > 0)) return;
    drift ??= installDrift({ ...kitOf(Renderer.gl), foliage: gfx.foliage, light: gfx.shadowLight, heightAt: up });
    heaps ??= { gusts: gustsOf(e), state: createDrift({ kind: e.kind, piles: e.kind === 'leaves' ? pilesOf(e, { open: (x, y) => (Altitude.getCellType(x, y) & Altitude.TYPE.WALKABLE) !== 0 }) : [] }), at: ms, seen: null };
    const men = near(me).map(q => ({ id: q.id, x: q.x + 0.5, z: q.z + 0.5, y: up(q.x + 0.5, q.z + 0.5), bare: q.mob, npc: q.npc })), gust = heaps.gusts.find(t => ms >= t && ms < t + 1000);
    heaps.state.step(Math.min(0.1, Math.max(0, ms - heaps.at) / 1000), men); heaps.at = ms;
    if (gust && heaps.seen !== gust) { heaps.seen = gust; for (const q of men) if (q.npc) P.local?.({ e: 'emo', id: q.id, emo: SKY_TOUCH.emote.look }); }
    last.draws = drift.frame({ ms, event: e, gusts: heaps.gusts, state: heaps.state, people: men, view, proj, center: me, tint: env.tod.tint, strength: sway(e, ms), level: level() });
  }
  let borne = null; if (gfx.bodies) gfx.bodies.swirl = (t, from) => { const ms = gfx.clock(), e = on && live && FUNNEL_OF[live.kind] ? live : null, G = e && funnelShape(shaped(e, ms, 0), ms); if (!G) return null; borne = { ...carryAt(t, from, G.at.pos, G), ms }; return borne; }; // 有人被捲走：繞著現在這根柱子轉
  // 主角自己被捲走：接著演漩渦裡面（自己一張畫布，換圖也不斷）
  const show = createVortexShow({ eye: () => Renderer.canvas, text: CARRY_TO.text });
  if (gfx.bodies) gfx.bodies.taken = (e, ms) => { if (e !== Session.Entity) return; const from = clean(P.map()); guard('vortex', () => show.start({ lift: ms, hero: heroPixels(Renderer.gl, gfx.actorShadow?.outline(e), 175 / (e.xSize || 5)), mobs: mobs?.image ? mobs : null, left: () => clean(P.map()) !== from, level, saving: () => GraphicsSettings.performanceMode })); };
  gfx.seaEvents?.((map, ms) => (on ? seaEvents(map, ms) : []));
  P.tuneEnvironment((env, map, ms) => {
    if (!on || clean(map) === '') return env;
    const e = eventOn(clean(map), ms); if (!e) return env; if (e.kind === 'typhoon') return env.weather.eye > 0 ? { ...env, weather: clearing(env.weather, env.weather.eye) } : env; // 風雨和浪由 odin-sea-event.mjs 疊好了，這裡只開天
    return tuned(env, e, ms, heroAt());
  });
  // 出錯只停那一部分，REST 之後再試；換一場、重新打開也再試。其他部分和下一場照演（使用者 12/30：一次錯誤不准讓之後的天氣都消失）。哪一部分、什麼錯寫進手機紀錄
  const resting = new Map();
  function guard(part, fn) {
    if (resting.size && performance.now() < (resting.get(part) ?? 0)) return 0;
    try { return fn(); } catch (error) {
      faults++; resting.set(part, performance.now() + REST); console.warn('Odin weather art unavailable', part, error); noteFault(part, error);
      if (part === 'touch') try { skies.free(); } catch { gfx.coat.lamp = null; } // 互動算到一半：不留半套給後面畫
      return 0;
    }
  }
  const reach = m => { const h = heroAt(); return h ? Math.max(8, Math.hypot(...[h[0], -high(...h), h[1]].map((v, i) => v - eyeAt(m)[i]))) : 60; }; // 鏡頭離主角多遠
  // 俯視的流星：人和地面都畫完才畫，在它們上空。GL 的狀態原樣還回去
  function overhead(gl, view, proj, o) {
    const G = gfx.rain.kit.glState, blending = G.on[gl.BLEND], testing = G.on[gl.DEPTH_TEST], cull = G.on[gl.CULL_FACE], func = [...G.blend], prev = G.program, mask = G.depthMask; gl.enable(gl.BLEND); if (cull) gl.disable(gl.CULL_FACE);
    const drew = (wonders ??= createWonders()).draw(gl, view, proj, o); gl.blendFuncSeparate(...func); gl.useProgram(prev); gl.depthMask(mask); if (testing) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST); if (!blending) gl.disable(gl.BLEND); if (cull) gl.enable(gl.CULL_FACE); return drew;
  }
  const skyRender = Sky.render;
  Sky.render = function (gl, modelView, projection, ...rest) {
    const r = skyRender.call(this, gl, modelView, projection, ...rest); last.wonder = false;
    const e = on ? now() : null;
    if (e?.kind === 'meteors' && gfx.shadowLight.env) guard('falls', () => { const o = wonderNow(e); falls.step(e, gfx.clock(), modelView, projection, { toward: o.toward, far: reach(modelView), open: P.sky(), k: wonderGate('meteors', o) }); });
    if (e && WONDERS.includes(e.kind) && P.sky()) guard('sky', () => {
      const o = wonderNow(e); if (e.kind === 'meteors') { last.wonder = (wonders ??= createWonders()).draw(gl, modelView, projection, { ...o, stars: falls.sky, dim: skies.dim() }); return; }
      if (e.kind === 'bloodmoon' && P.photoSun().moon > 0.02) return; // 夜景照片裡那顆月亮還沒退掉：紅月等它，天上永遠只有一顆
      if (o) last.wonder = (wonders ??= createWonders()).draw(gl, modelView, projection, o);
    });
    return r;
  };
  const snowAir = (e, ms, view, proj) => { const env = gfx.shadowLight.env, me = heroAt(); return me && { now: ms, k: sway(e, ms), level: level(), performanceMode: GraphicsSettings.performanceMode, view, proj, center: me, wind: env.weather.windDir, night: env.tod.night, groundAt: high, field, fieldKey: field.aim(e.map, env.weather.windDir), lamp: lampOf(view, [0.6, -0.8, 1]), people: crowd.slice(0, 4).map(q => [q.x + 0.5, q.z + 0.5]) }; };
  // 雪地：哪裡擋風＝走不過去、不是水、也不比旁邊低的格子
  const T = Altitude.TYPE, field = createField((x, z) => { const t = Altitude.getCellType(x, z); return !(t & (T.WALKABLE | T.WATER)); });
  const lift3 = (x, z) => field.at(x, z); let under = 0, clung = null; const snowing = () => on && live?.kind === 'blizzard';
  function floor([gl, view, proj]) {
    const e = now(), me = heroAt(), ms = gfx.clock(), env = gfx.shadowLight.env; if (!e || !me || !env || env.indoor) return 0;
    const k = sway(e, ms), snow = e.kind === 'blizzard'; const sand = e.kind === 'sandstorm' ? env.shroud?.k ?? 0 : 0; gfx.coat.dusted = sand > 0.3; if (sand) gfx.coat.blow = 2 * k; // 腳印被吹平：沙六秒左右；雪的洞深，照 FIELD.print.fill
    if (snow && k > 0) { const w = env.weather.windDir, n = Math.hypot(...w) || 1, step = Math.round(k * 20) / 20; if (clung !== step) { clung = step; gfx.coat.wind = [w[0] / n, w[1] / n]; gfx.coat.cling = [...gfx.coat.wind, FIELD.cling * step]; } gfx.coat.deep = k; gfx.coat.size = FIELD.print.size; gfx.coat.step = FIELD.print.step; gfx.coat.fill = FIELD.print.fill * (0.6 + 1.6 * thickAt(ms)); gfx.coat.kick = FIELD.print.kick; gfx.coat.lift = lift3; }
    if (e.kind === 'blizzard') return (veil ??= installWhiteout(kitOf(gl))).ground(snowAir(e, ms, view, proj));
    const event = e.kind === 'sandstorm' ? shaped(e, ms, groundOf(e)) : null; if (!event) return 0;
    return (wall ??= installSand(kitOf(gl))).ground({ e, place: placeOf(e), o: { event, now: ms, level: level(), performanceMode: GraphicsSettings.performanceMode, view, proj }, night: env.tod.night, groundAt: high, hero: { x: me[0], z: me[1] }, people: folk() });
  }
  gfx.coat.floor = (view, proj) => { under = 0; gfx.coat.blow = gfx.coat.deep = 0; gfx.coat.dusted = false; gfx.coat.lift = null; if (!snowing()) { clung = null; gfx.coat.cling = null; } if (on) guard('floor', () => { under = floor([Renderer.gl, view, proj]); }); }; // 地面剛畫完、腳印之前
  const effects = EffectManager.render;
  EffectManager.render = function (...args) {
    const r = effects.apply(this, args);
    if (args[5]) { const e = on ? now() : null; if (e && WONDERS.includes(e.kind) && gfx.shadowLight.env) { const [, view, proj] = args; if (guard('touch', () => skies.step(e, gfx.clock(), heroAt(), { view, proj, level: level(), w: wonderNow(e), tint: gfx.shadowLight.env.tod.tint, far: reach(view), open: P.sky() }))) guard('ground', () => skies.ground(view, proj)); if (e.kind === 'meteors') guard('lamp', () => { const me = heroAt(); if (me) gfx.coat.lamp ??= falls.lamp(view, proj, high(...me), gfx.shadowLight.env.tod.tint, wonderGate('meteors', wonderNow(e)), P.sky()); }); if (turned.size) turnBack(false); } return r; } // 地面之後、角色之前那一次
    if (show.playing && clean(P.map()) === CARRY_TO.map) show.landed(); // 角色之後那一次；醒來的地圖畫出來了
    last.draws = 0; const e = on ? now() : null; if (on && (e || coat.size)) guard('dress', () => dress(e)); if (e && WONDERS.includes(e.kind)) { last.draws = guard('above', () => skies.above(args[1], args[2], Renderer.gl.drawingBufferWidth / Renderer.gl.drawingBufferHeight)); if (falls.over.n && gfx.shadowLight.env) guard('over', () => { last.wonder = overhead(args[0], args[1], args[2], { ...wonderNow(e), stars: falls.over, dim: skies.dim() }); }); }
    if (e && WONDERS.includes(e.kind) && arrived.seen !== e.id && gfx.clock() - arrived.at < ARRIVE.ms) { const me = heroAt(), t = gfx.clock(); if (me && (e.kind === 'meteors' ? falls.sky.n + falls.over.n > 0 : t >= e.phases.warn && t < e.phases.clear) && Math.hypot(me[0] - e.view.x, me[1] - e.view.y) < ARRIVE.near) facing = e.id; } // 到了現場（不管怎麼來的）抬頭看天空；一場只抬一次，玩家自己拉回俯視就照他的
    if (e && facing === e.id && heroAt()) turnTo(e); const kind = e && FUNNEL_OF[e.kind];
    if (e?.kind === 'typhoon' && e.eye && gfx.shadowLight.env) guard('eyewall', () => { // 警戒期就編好；眼外不畫
      const env = gfx.shadowLight.env, S = gfx.shadowLight.sun, me = heroAt(), [gl, view, proj] = args; ring ??= installEyewall(kitOf(gl)); ring.prepare();
      if (me && env.weather.eye > 0) last.draws = ring.frame({ eye: env.weather.eye, now: gfx.clock(), view, proj, center: me, ground: Altitude.getCellHeight(me[0] - 0.5, me[1] - 0.5) || 0, sun: [S[0], -S[1], S[2]], night: env.tod.night });
    });
    if (e && (kind || e.kind === 'sandstorm' || e.kind === 'fog' || e.kind === 'thunder' || e.kind === 'blizzard' || LIE[e.kind]) && gfx.shadowLight.env) guard(e.kind, () => {
      const ms = gfx.clock(), ground = kind === 'spout' ? Math.max(groundOf(e), waterTop()) : groundOf(e), event = shaped(e, ms, ground), F = FUNNELS[kind], [gl, view, proj, fog] = args;
      if (F && kind !== 'devil' && sway(e, ms) > 0) { funnel ??= installFunnel(kitOf(gl)); debris ??= installDebris(kitOf(gl)); funnel.prepare(); debris.prepare(themeOf(e), kind); sheetOf(gl, e); } // 預報期就編好、載好，開場才不會卡一下
      if (e.kind === 'blizzard') { const o = gfx.shadowLight.env.indoor ? null : snowAir(e, ms, view, proj); if (!o) return; last.draws = (veil ??= installWhiteout(kitOf(gl))).frame(o); (act ??= installAct(kitOf(gl))).prepare(); const off = fresh(ms); if (off.length) last.draws += act.frame({ now: ms, level: o.level, performanceMode: o.performanceMode, view, proj, soil: [0.97, 0.985, 1], light: { dir: [0, 1, 0], sun: [0, 0, 0], sky: [1, 1, 1].map(c => c * (1 - 0.5 * o.night)) }, jobs: off.map(s => ({ kind: JOB.shed, x: s.x, z: s.z, ground: s.ground, t: (ms - s.at) / 1000, size: 1, amount: 0.3 + s.amount, seed: s.id % 9973 })) }); return; } // 停下來抖掉的那一團雪
      if (LIE[e.kind]) { blow(e, ms, view, proj); return; }
      if (!event) return;
      if (e.kind === 'thunder') { strike(e, ms, view, proj); return; }
      if (F && !columnSeen(view, proj, funnelAt(event, ms)?.pos ?? event.pos, ground, F.height, F.top * 2 + F.span * 0.7)) return;
      const env = gfx.shadowLight.env, S = gfx.shadowLight.sun, n = env.tod.night, dim = env.weather.sunDim ?? 1, light = { dir: [S[0], Math.max(0.15, -S[1]), S[2]], sun: LIGHT.sun.map((c, i) => c * mix(1, [0.2, 0.26, 0.4][i], n) * mix(0.6, 1, dim)), sky: LIGHT.sky.map((c, i) => c * mix(1, [0.3, 0.36, 0.5][i], n)) };
      const o = { event, now: ms, level: level(), performanceMode: GraphicsSettings.performanceMode, view, proj, light, fog: fog?.use && fog.exist ? { rgb: [...fog.color], near: fog.near, far: fog.far } : null, width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, ...F && { theme: themeOf(e), groundOf: footing(e) } };
      const kit = kitOf(gl);
      // 海霧：不給深度＝走霧片（手機要留深度是額外頻寬，等真機量過再開）
      if (e.kind === 'fog') last.draws = (sea ??= installFogTouch(kit)).frame({ ...o, people: foggers(), outline: id => { const m = EntityManager.get(id) ?? (id === Session.Entity?.GID ? Session.Entity : null); return m ? gfx.actorShadow?.outline(m) ?? null : null; }, depth: null, night: n, center: heroAt(), beacon: BEACON[e.map] ?? null });
      else if (kind === 'devil') { const me = heroAt(); last.draws = (funnel ??= installFunnel(kit)).frame(o); if (me) last.draws += (act ??= installAct(kit)).frame({ ...o, jobs: devilJobs({ devil: devilOf(e, ms), now: ms, hero: { x: me[0], z: me[1], ground: high(...me) }, people: folk(), shed: fresh(ms) }) }); } // 塵捲風只帶得動紙屑和葉子，木桶柵欄是龍捲風的
      else if (F) { let n = 0; const more = (debris ??= installDebris(kit)).frame({ ...o, hero: heroAt(), mobs: sheetOf(gl, e), groundAt: e.focus ? null : kind === 'spout' ? (x, z) => Math.max(high(x, z), waterTop()) : high }, () => { n = (funnel ??= installFunnel(kit)).frame(borne && Math.abs(ms - borne.ms) < 100 ? { ...o, wrap: borne } : o); }); last.draws = n + more; }
      else {
        const T = Altitude.TYPE, me = heroAt();
        last.draws = (wall ??= installSand(kit)).frame({ e, place: placeOf(e), o, night: n, groundAt: high, hero: me && { x: me[0], z: me[1], ground: high(...me) }, people: folk(), shed: fresh(ms),
          lamps: gfx.lamps().slice(0, 8).map(l => [l[0], -l[1], l[2]]), solid: (x, z) => { const c = Altitude.getCellType(x, z); return !(c & T.WALKABLE) && !(c & T.WATER); } });
      }
    });
    last.draws += under;
    return r;
  };
  const contextRestored = () => { wonders?.contextRestored(); funnel?.lost(); debris?.lost(); wall?.lost(); sea?.lost(); bolt?.lost(); storm?.lost(); drift?.contextRestored(); veil?.lost(); ring?.lost(); act?.lost(); skies.lost(); mobs = null; resting.clear(); }; // iPhone 把 WebGL 環境收走、換了新的（odin-rbl-context.mjs parts）：舊的東西都不能用，下一次畫時重做
  return {
    contextRestored,
    event: now,
    // 到了現場：鏡頭轉向事件（玩家隨時可以自己轉走）。這張圖沒有事件＝不動
    face(id) { facing = id; }, // 還沒到也可以先說：那張圖畫出第一格的時候才轉
    stop() { on = false; coat.clear(); shed = []; drop(); held = live = null; }, start() { on = true; askedAt = -Infinity; },
    diagnostics: () => ({ on, faults, resting: [...resting.keys()], event: live?.id ?? null, kind: live?.kind ?? null, level: level(), ...last, wonders: wonders?.diagnostics() ?? null, funnel: funnel?.diagnostics() ?? null, debris: debris?.diagnostics() ?? null, lifted: lift.size(), coat: coat.size, wall: wall?.diagnostics() ?? null, sea: sea?.diagnostics() ?? null, bolt: bolt?.diagnostics() ?? null, storm: storm?.diagnostics() ?? null, drift: drift?.diagnostics() ?? null, veil: veil?.diagnostics() ?? null, ring: ring?.diagnostics() ?? null, vortex: show.diagnostics(), act: act?.diagnostics() ?? null, sky: skies.diagnostics(), falls: falls.diagnostics() }),
  };
}
