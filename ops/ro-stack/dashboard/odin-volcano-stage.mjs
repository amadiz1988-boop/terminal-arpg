// 火山爆發的轉接檔：五個模組（爆發 20 秒、山與熔岩、遠方灰柱、落灰、隔海）何時畫、給什麼參數，都在這裡。
// 舞台（odin-weather-stage.mjs）只叫：tune（天色）→ sky（天空畫完）→ floor（地面畫完）→ frame（角色畫完）；換事件 drop()、畫布重來 lost()。沒有事件＝每一支都在第一行就回去。
import { PANE, burstCoat, burstQuakes, burstShake, burstTime, installBurst } from './odin-gfx-burst.mjs';
import { installVolcanoFar, SITES } from './odin-gfx-volcano-far.mjs';
import { installVolcanoNear, lavaLight } from './odin-gfx-volcano-near.mjs';
import { ASH_COLOR, BODY, FALL, fallEnv, fallLook, glassOf, installVolcanoAsh } from './odin-gfx-volcano-ash.mjs';
import { OUT, seaLook, setSeaVolcano } from './odin-sea-volcano.mjs';
import { GAME_DAY, WEATHER, timeOfDay } from './odin-gfx-sky.mjs';
import { depthCopy } from './odin-gfx-funnel.mjs';
import { installVolcanoSound } from './odin-volcano-sound.mjs';

const clamp = x => Math.min(1, Math.max(0, x)), mix = (a, b, t) => a + (b - a) * t, smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); }, by = (c, k) => c.map((v, i) => v * k[i]);
export const VOLCANO_MAPS = Object.freeze([...new Set([...Object.keys(SITES), ...FALL.maps])]);
// 這張圖現在有沒有火山：同一場爆發好幾張圖都看得到，不只事件掛的那一張。list＝eventsAt(ms, 0).current
export const volcanoOn = (list, map) => (VOLCANO_MAPS.includes(map) ? list.find(e => e.kind === 'ashfall') ?? null : null);
// 神殿島在天色表裡算「室內地下城」（固定正午、頭上是星雲）：火山期間當成戶外。回 0～1，太陽從正午慢慢移到現在的位置，不會跳一下
export function openAir(event, now, map) { const q = OUT[map] ? burstTime(event, now) : null; return q === null ? 0 : smooth(-300, -180, q) * smooth(0, 120, (event.phases.clear - now) / 1000); }
// 頭上換成真的天空：日光走到現在這一刻之後才換（夜裡才不會先閃一次藍天），離開時先換回星雲、日光再回正午
export const openSky = (event, now, map) => openAir(event, now, map) >= 0.999;
const CALM = { cloud: 0, wind: 0, wet: 0, puddle: 0 }; // 洞穴沒有天氣（odin-gfx-sky.mjs environment）；當地的雨、雲、風照同一個比例進來
// 天色：落灰的圖變昏黃、轉黑、路燈亮；神殿島天光照傘雲蓋多少變暗。沒有事件回原來那一份
export function volcanoEnv(env, event, now, map, hero = null) { const out = airEnv(env, event, now, map), L = hero && !env.indoor ? lavaSpot(event, now, map, env.tod.night) : null; if (!L || !env.tod.rim) return out;
  // 夜裡角色的輪廓光改從火口來（只有這個方向的邊緣亮，不描整圈）
  const k = Math.min(1, L[3]), d = [L[0] - hero[0], L[1] + hero[2], L[2] - hero[1]], n = Math.hypot(...d) || 1; return { ...out, rimAt: k > 0.5 ? d.map(c => c / n) : undefined, tod: { ...out.tod, rim: out.tod.rim.map((c, i) => mix(c, [1, 0.42, 0.12][i], k)) } };
}
// 熔岩火光照到近景（只在 yuno_fild03 的夜裡）：[x, y（往下為正）, z, 強弱]
export function lavaSpot(event, now, map, night) { const L = map === PANE.map ? lavaLight(event, now, night) : null; return L ? [L.at[0], -L.at[1], L.at[2], L.amount] : null; }
// 噴發後三個遊戲日的傍晚：整片天（不只太陽那邊）靠地平線橘金、往上玫瑰、頂端紫，雲比天亮一點，每天退三分之一。走共用天空的 wash（odin-sky.mjs gainOf、dyeOf），天邊的霧、遠山跟著橘；陰天看不到。
// 三色＝核可影片的天色 ÷ 平常黃昏朝北同一高度的天色（各取中位數）。event：最近一場已經解除的爆發（odin-weather-events.mjs lastEvent）
const DUSK = [1.4, 1.03, 0.68, 1.5, 1.05, 0.83, 1.1, 0.74, 0.77], EDGE = 0.25, LIT = [1.1, 0.86, 0.82]; export const RED_DAYS = 3; // EDGE：沒有雲的天再暗多少（ln），雲邊就亮出來
export function redness(env, event, now) {
  if (!event || env.indoor || !(env.sun?.az > 180)) return 0; const { elev } = env.sun, age = (now - event.blast) / GAME_DAY;
  return Math.max(0, 1 - Math.floor(age) / RED_DAYS) * smooth(-8, -1, elev) * (1 - smooth(7, 13, elev)) * smooth(0, 120, (now - event.phases.clear) / 1000) * (1 - smooth(0.4, 0.67, env.weather?.cloud ?? 0));
}
export function redSky(env, event, now) {
  const k = redness(env, event, now); if (!k) return env; const lit = LIT.map(c => mix(1, c, k)); return { ...env, wash: [...DUSK.map(c => mix(1, c, k)), EDGE * k], tod: { ...env.tod, sky: by(env.tod.sky, lit), sun: by(env.tod.sun, lit) } };
}
function airEnv(env, event, now, map) {
  if (!event || env.indoor) return env; const night = env.tod.night, look = fallLook(event, now, map), sea = seaLook(event, now, map, night); if (!look && !sea) return env;
  if (!look) { const k = openAir(event, now, map), noon = timeOfDay(90), m = (a, b) => (Array.isArray(b) ? b.map((c, i) => mix(a?.[i] ?? c, c, k)) : typeof b === 'number' ? mix(a ?? b, b, k) : b), tod = Object.fromEntries(Object.entries(env.tod).map(([n, v]) => [n, m(noon[n], v)])); return { ...env, wind: (env.wind ?? 0) * k, weather: Object.fromEntries(Object.entries(env.weather).map(([n, v]) => { const from = CALM[n] ?? WEATHER.clear[n]; return [n, typeof v === 'number' && typeof from === 'number' ? mix(from, v, k) : v]; })), sun: { ...env.sun, elev: mix(60, env.sun.elev, k), az: mix(180, env.sun.az, k) }, tod: { ...tod, sun: tod.sun.map(c => c * sea.sun), sky: by(tod.sky, sea.air) } }; } // 從平常的固定正午慢慢換過去
  const f = fallEnv(look, night), k = f.shroud.k, w = env.weather; return { ...env, shroud: f.shroud, direct: f.direct, lamps: f.lamps, tod: { ...env.tod, sun: by(env.tod.sun, f.light), sky: by(env.tod.sky, f.light), sprite: by(env.tod.sprite, f.light) }, weather: { ...w, rain: mix(w.rain, 0, k), snow: mix(w.snow ?? 0, 0, k) } };
}
// 地上、身上各多少灰：爆發點兩樣都有（塵牆撲過＋之後的落灰），取多的
export function coatOf(event, now, map) { const look = fallLook(event, now, map), q = map === PANE.map ? burstTime(event, now) : null, hit = q === null ? null : burstCoat(q), k = hit ? smooth(0, 180, (event.phases.clear - now) / 1000) : 0; return { ground: Math.max(look?.coat ?? 0, k * (hit?.ground ?? 0)), body: Math.max((look?.coat ?? 0) * BODY, k * (hit?.body ?? 0)), color: ASH_COLOR }; }

// 爆發那 20 秒要不要搬場景深度。auto：平衡器一退（2 級以上）或省電模式就不搬，那一場不再搬回來（不會一下擋得住樹、一下擋不住）；?volcanodepth=on／off 強制，量成本用
export const depthRule = (search = globalThis.location?.search ?? '') => { const v = new URLSearchParams(search).get('volcanodepth'); return v === 'on' || v === 'off' ? v : 'auto'; };
// kit：{ gl, glState, WebGL }；Camera 原廠鏡頭（震動、低頻大擺，字和按鈕不動）；calm() 減少動態；setSea 要用打包檔裡那一份（海面讀的是那一份，自己 import 會是另一份）
export function installVolcanoStage(kit, { Camera = null, calm = () => false, setSea = setSeaVolcano, parts = {}, rule = depthRule(), audio = null } = {}) {
  const make = { burst: installBurst, near: installVolcanoNear, far: installVolcanoFar, ash: installVolcanoAsh, ...parts }, live = {}, use = k => (live[k] ??= make[k](kit)); let quaked = null, now = null, depth = null, flat = rule === 'off'; const sound = audio && (parts.sound ?? installVolcanoSound)(audio); // audio：{ context, volume }，沒給＝無聲
  const inputs = c => ({ ...c, day: clamp((1 - c.night) * (c.sun ?? 1)) });
  return {
    // 天空畫完、海面之前。c：{ event, now, map, view, proj, width, height, level, performanceMode, night 0～1, sun 日光剩幾成, wind, lights 燈表, tick 網頁時鐘, format 場景深度的格式 }
    sky(c) {
      now = c.event ? inputs(c) : null; const sea = seaLook(c.event, c.now, c.map, c.night); setSea(sea && { ...sea, mirror: () => live.far?.mirror(inputs(c)) ?? false });
      return now && SITES[c.map] ? use('far').frame(now) : 0;
    },
    floor(c) { return c.event && c.map === PANE.map ? use('near').ground(inputs(c)) : 0; },
    // 角色之後：噴泉 → 爆發那 20 秒 → 落灰（最靠近眼睛，最後畫）
    frame(c) {
      if (!c.event) return 0; sound?.update(c.event, c.now, c.map); const o = inputs(c); let n = 0;
      if (c.map === PANE.map) { n += use('near').frame(o); const q = burstTime(c.event, c.now), fb = kit.glState?.fb; if (rule === 'auto' && (c.level >= 2 || c.performanceMode)) flat = true; n += use('burst').frame({ ...o, depth: fb && !flat && q > -190 && q < 23 ? (depth ??= depthCopy(kit.gl)).update(fb, c.width, c.height, c.format) : null }); this.quake(c); } // 深度只在前兆與爆發那 20 秒搬（縮成 1/4）：灰柱才不會蓋到前面的樹和人
      if (FALL.maps.includes(c.map)) n += use('ash').frame({ ...o, lights: glassOf(c.map, c.lights ?? []) }); return n;
    },
    // 一場只排一次；中途進場只排還沒到的。原廠的時間是網頁時鐘，at＝現在的網頁時鐘
    quake({ event, now: ms, tick }) {
      const q = burstTime(event, ms); if (!Camera || q === null || q < -5 || q > 40 || quaked === event.id || !Number.isFinite(tick)) return; quaked = event.id;
      for (const [at, ...rest] of burstQuakes(calm())) if (at / 1000 > q) Camera.setQuake(tick + at - q * 1000, ...rest);
    },
    // 鏡頭剛算好就叫：低頻大擺。far 鏡頭離主角幾格、proj 原廠投影。直接加在鏡頭矩陣上，下一格原廠會重算
    shake({ event, now: ms, map, view, proj, far }) { const q = event && map === PANE.map ? burstTime(event, ms) : null, s = q === null ? null : burstShake(q, calm()); if (!s) return false; const h = 2 * far / proj[5]; view[12] += s[0] * h; view[13] += s[1] * h; view[14] += s[2] * far; return true; },
    drop() { for (const m of Object.values(live)) m.dispose(); for (const k of Object.keys(live)) delete live[k]; depth?.drop(); depth = null; setSea(null); sound?.stop(); quaked = now = null; flat = rule === 'off'; },
    lost() { depth = null; for (const m of Object.values(live)) m.lost(); }, diagnostics: () => ({ ...Object.fromEntries(Object.entries(live).map(([k, m]) => [k, m.diagnostics()])), ...(sound && { sound: sound.diagnostics() }) }),
  };
}
