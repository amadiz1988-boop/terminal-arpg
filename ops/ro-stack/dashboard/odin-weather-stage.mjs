// G8L-211 全服氣象事件的畫面：把排程（odin-weather-events.mjs）接到舞台上。?weatherart=1 而且伺服器開著，app.js 才會載這一支；沒載＝舞台一個字都沒變。
// 三件事：當地的天氣與光照換成事件的樣子（tuneEnvironment，一秒一次）、天空奇觀（天空畫完之後）、漏斗與沙塵牆（角色畫完之後）。
// 只有「主角在事件那張圖、已經看得到、畫面裡真的有」才畫；其他時候每格只比一次時間。不下載、不連線、沒有計時器。
import { WEATHER, gust, skyCaveOf } from './odin-gfx-sky.mjs';
import { createWonders, skyDirection, wonderLight, WONDERS } from './odin-sky-wonders.mjs';
import { FUNNELS, LIGHT, funnelAt, installFunnel } from './odin-gfx-funnel.mjs';
import { dustAir, installDustWall } from './odin-gfx-dustwall.mjs';
import { installSeafog } from './odin-gfx-seafog.mjs';
import { ashAir, installAsh } from './odin-gfx-ash.mjs';
import { eventsAt } from './odin-weather-events.mjs';

const MIN = 60e3, RAD = Math.PI / 180, clamp01 = x => Math.min(1, Math.max(0, x)), ease = x => { const t = clamp01(x); return t * t * (3 - 2 * t); }, mix = (a, b, t) => a + (b - a) * t;
export const FUNNEL_OF = Object.freeze({ tornado: 'tornado', waterspout: 'spout', dustdevil: 'devil' });
// 事件當地該是什麼天氣（odin-gfx-sky.mjs WEATHER 的種類）＋加強哪幾項。天空奇觀要晴空，雲雪花葉全讓開
export const LOCAL = Object.freeze({
  tornado: ['cloudy', { wind: 1, cloud: 0.92 }], waterspout: ['cloudy', { wind: 0.9, cloud: 0.92 }], dustdevil: ['clear', { wind: 0.55 }], sandstorm: ['sand', { wind: 1 }], fog: ['cloudy', { fog: 0, wind: 0.3 }], thunder: ['storm', {}], ashfall: ['cloudy', { fog: 0, wind: 0.3 }],
  blizzard: ['snow', { fog: 0.6, wind: 1, sunDim: 0.4 }], petals: ['sakura', { wind: 0.7 }], leaves: ['leaves', { wind: 0.8 }], ...Object.fromEntries(WONDERS.map(k => [k, ['clear', {}]])),
});
const QUIET = 3 * MIN, BACK = 2 * MIN; // 警戒前三分鐘開始換過去，解除前兩分鐘換回來：看不到雲雪突然消失
export const sway = (e, ms) => Math.min(ease((ms - e.phases.warn + QUIET) / QUIET), ease((e.phases.clear - ms) / BACK));
export const eventOn = (map, ms) => eventsAt(ms, 0).current.find(e => e.map === map && LOCAL[e.kind]) ?? null;
const lerpAt = (ms, points) => { for (let i = 1; i < points.length; i++) if (ms < points[i][0]) { const [a, u] = points[i - 1], [b, v] = points[i]; return mix(u, v, clamp01((ms - a) / (b - a))); } return 1; };
// 漏斗與沙牆自己只認得「從 0 走到 1」：把四個階段對上去。漏斗 u＜.2 形成、＜.62 成熟、＜.85 減弱；沙牆 u＝.46 那一刻正好推到現場；海霧 u＜.36 灌入、＜.62 最濃、之後由上往下散
export function stageOf(e, ms) {
  const p = e.phases, points = e.kind === 'sandstorm' ? [[p.warn, 0], [p.peak, 0.36], [p.fade, 0.52], [p.clear, 1]] : e.kind === 'fog' ? [[p.warn, 0], [p.peak, 0.4], [p.fade, 0.64], [p.clear, 1]] : [[p.warn, 0], [p.peak, 0.25], [p.fade, 0.68], [p.clear, 1]];
  return ms < p.warn || ms >= p.clear ? null : lerpAt(ms, points);
}
// 漏斗站的地方：從觀賞點看過去的後面（海上的用 focus），往左右走、不往人身上走——在現場的玩家永遠不會被捲到。離觀賞點 FAR 格
const BEACON = Object.freeze({ alberta: { pos: [222, 24.5, 121.5] } }); // 燈塔的燈：[x, 高, z]
const FAR = Object.freeze({ tornado: 40, dustdevil: 9, sandstorm: 12 });
export function placeOf(e) {
  const to = e.kind === 'fog' && e.focus ? e.focus : e, dx = to.x - e.view.x, dy = to.y - e.view.y, n = Math.hypot(dx, dy) || 1, far = FAR[e.kind];
  if (e.kind === 'fog') return { pos: [e.view.x + 0.5, e.view.y + 0.5], wind: [-dx / n, -dy / n] }; // 從外海往觀賞點灌進來
  const pos = e.focus ? [e.focus.x + 0.5, e.focus.y + 0.5] : far ? [e.view.x + 0.5 + dx / n * far, e.view.y + 0.5 + dy / n * far] : [e.x + 0.5, e.y + 0.5];
  return { pos, wind: e.kind === 'sandstorm' ? [-dx / n, -dy / n] : [-dy / n, dx / n] }; // 沙牆迎面推過來
}
export function shaped(e, ms, ground) { // → installFunnel／installDustWall 的 event
  const u = stageOf(e, ms); if (u === null) return null;
  const span = 60 * MIN, { pos, wind } = placeOf(e), start = ms - u * span;
  return { kind: FUNNEL_OF[e.kind] ?? e.kind, pos, wind, ground, strength: e.strength, start, end: start + span };
}
// 天空奇觀的一格。日月畫在天空照片上看得到的那個位置（照片的太陽高度不是遊戲時刻的）；彩虹要太陽低，圓弧才在地平線上
export function wonderOf(e, ms, { elev, az, night, cover, photo = null }) {
  if (!WONDERS.includes(e.kind) || !(e.intensity > 0)) return null;
  const strength = clamp01(e.intensity / e.strength), sun = skyDirection(Math.max(4, photo?.up ?? elev), az + (photo?.turn ?? 0)), moon = skyDirection(35, az + 180);
  return { kind: e.kind, strength, time: ms / 1000, sun: e.kind === 'rainbow' ? skyDirection(Math.min(20, Math.max(6, elev)), az) : sun, moon, night, cover, toward: Math.atan2(e.x - e.view.x, e.y - e.view.y) / RAD, leaving: ms > e.phases.fade };
}
// 到了現場鏡頭看哪裡（Legacy 的角度：yaw 度；pitch 180＝平視、小於＝抬頭，230＝原廠俯視）
export function aimOf(e, ms, sky) {
  const face = d => ({ yaw: Math.atan2(-d[0], d[2]) / RAD, up: Math.asin(-d[1]) / RAD }), w = wonderOf({ ...e, intensity: e.strength }, ms, sky);
  if (w && (e.kind === 'eclipse' || e.kind === 'bloodmoon')) { const f = face(e.kind === 'eclipse' ? w.sun : w.moon); return { yaw: f.yaw, pitch: 180 - f.up }; }
  if (e.kind === 'rainbow' && w) return { yaw: face(w.sun).yaw + 180, pitch: 168 };
  const at = placeOf(e), pos = e.kind === 'fog' ? [at.pos[0] - at.wind[0], at.pos[1] - at.wind[1]] : funnelAt(FUNNEL_OF[e.kind] ? shaped(e, ms, 0) : null, ms)?.pos ?? at.pos, yaw = Math.atan2(-(pos[0] - e.view.x - 0.5), pos[1] - e.view.y - 0.5) / RAD;
  return { yaw, pitch: w ? 160 : e.kind === 'tornado' || e.kind === 'waterspout' ? 170 : e.kind === 'dustdevil' || e.kind === 'sandstorm' || e.kind === 'fog' ? 186 : 205 };
}
// 環境 → 事件當地的環境（新的一份，不改原來的）。沒有事件回原來那一份
export function tuned(env, e, ms, at = null) {
  const q = e && !env.indoor ? sway(e, ms) : 0; if (!(q > 0)) return env;
  const [kind, more] = LOCAL[e.kind], target = { ...WEATHER[kind], ...more }, weather = { ...env.weather }, dust = e.kind === 'sandstorm' ? dustAir(shaped(e, ms, 0), ms, at ?? [e.view.x, e.view.y]) : null;
  if (e.kind === 'sandstorm') { const k = dust?.amount ?? 0; target.sand *= mix(0.25, 1, k); target.fog = mix(0.1, 0.95, k); }
  const ash = e.kind === 'ashfall' ? ashAir(shaped(e, ms, 0), ms, null, env.tod.night) : null; if (ash) target.fog = 0.4 * ash.amount; // 灰濛濛；地面蒙灰（ASH_COAT_GLSL）等真機量過再加進著色器
  for (const key of Object.keys(target)) if (typeof target[key] === 'number' && typeof weather[key] === 'number') weather[key] = mix(weather[key], target[key], q);
  if (q > 0.5) weather.kind = kind;
  if (kind === 'storm') { weather.wet = Math.max(weather.wet, q); weather.puddle = Math.max(weather.puddle, 0.8 * q); }
  const out = { ...env, weather, wind: gust(weather.wind, ms / 1000) }, by = (c, k) => c.map((v, i) => v * k[i]), { tod } = env;
  if (dust) { const k = dust.sun.color.map(c => c * dust.sun.dim); out.tod = { ...tod, sun: by(tod.sun, k), sky: by(tod.sky, k.map(c => mix(1, c, 0.35))) }; }
  if (ash) out.tod = { ...tod, sun: by(tod.sun, ash.light.sun.map(c => c * ash.exposure)), sky: by(tod.sky, ash.light.sky.map(c => c * ash.exposure)), sprite: tod.sprite.map(c => c * mix(1, ash.exposure, 0.6)) };
  const w = wonderOf(e, ms, { ...env.sun, night: tod.night, cover: Math.max(0, (weather.cloud - 0.42) / 0.5) }), L = w && wonderLight(w);
  if (L) { out.skyNight = tod.night; out.sunShown = L.sunVisible; out.tod = { ...tod, sun: by(tod.sun, L.sun), sky: by(tod.sky, L.sky), tint: by(tod.tint, L.tint), sprite: by(tod.sprite, L.sprite), night: Math.max(tod.night, L.night) }; }
  return out;
}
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
  const { Renderer, Sky, EffectManager, Session, Altitude, GraphicsSettings, gfx, balance } = P;
  let on = true, wonders = null, funnel = null, wall = null, sea = null, dust = null, held = null, facing = null, askedAt = -Infinity, askedMap = null, live = null, faults = 0;
  const last = { wonder: false, draws: 0 }, clean = m => String(m ?? '').toLowerCase().replace(/\.(gat|rsw)$/, '');
  const level = () => Math.max(gfx.level(), Math.min(4, Math.max(1, Math.floor(balance.level) || 1))); // 和雨雪同一個平衡器：吃力就退，第 4 級只剩網格
  const heroAt = () => { const p = Session.Entity?.position; return p ? [p[0] + 0.5, p[1] + 0.5] : null; };
  function turnTo(e) {
    const env = gfx.shadowLight.env; facing = null;
    const a = aimOf(e, gfx.clock(), { ...(env?.sun ?? { elev: 45, az: 180 }), night: env?.tod.night ?? 0, cover: 0, photo: P.photoSun() }); P.turn(a.yaw, a.pitch);
  }
  const drop = () => { if (wonders) wonders.free(Renderer.gl); funnel?.dispose(); wall?.dispose(); sea?.dispose(); dust?.dispose(); wonders = funnel = wall = sea = dust = null; }; // 結束：貼圖與程式全部還給顯示卡
  // 這張圖現在的事件（一秒查一次；換圖馬上查）。強度每格照時刻算
  function now() {
    const map = clean(P.map()), ms = gfx.clock();
    if (map !== askedMap || Math.abs(ms - askedAt) >= 1000) {
      askedMap = map; askedAt = ms; live = on && map && !skyCaveOf(map) ? eventOn(map, ms) : null;
      if (live?.id !== held) { if (held !== null) drop(); held = live?.id ?? null; }
    }
    return live;
  }
  P.tuneEnvironment((env, map, ms) => {
    if (!on || clean(map) === '') return env;
    const e = eventOn(clean(map), ms); if (!e) return env;
    return tuned(env, e, ms, heroAt());
  });
  const guard = fn => { try { return fn(); } catch (error) { if (++faults === 1) console.warn('Odin weather art unavailable', error); on = false; return 0; } }; // 出錯＝整個退場，畫面照舊
  const skyRender = Sky.render;
  Sky.render = function (gl, modelView, projection, ...rest) {
    const r = skyRender.call(this, gl, modelView, projection, ...rest); last.wonder = false;
    const e = on ? now() : null;
    if (e && WONDERS.includes(e.kind) && P.sky() && level() < 4) guard(() => {
      const env = gfx.shadowLight.env, o = wonderOf(e, gfx.clock(), { ...env.sun, night: env.skyNight ?? env.tod.night, cover: P.skyLook().cover ?? 0, photo: P.photoSun() });
      if (o) last.wonder = (wonders ??= createWonders()).draw(gl, modelView, projection, o);
    });
    return r;
  };
  const effects = EffectManager.render;
  EffectManager.render = function (...args) {
    const r = effects.apply(this, args); if (args[5]) return r; // 角色之後那一次
    last.draws = 0; const e = on ? now() : null; if (e && facing === e.id && heroAt()) turnTo(e); const kind = e && FUNNEL_OF[e.kind];
    if (e && (kind || ['sandstorm', 'fog', 'ashfall'].includes(e.kind)) && gfx.shadowLight.env) guard(() => {
      const ms = gfx.clock(), ground = -Altitude.getCellHeight(...(e.focus ? [e.view.x, e.view.y] : [e.x, e.y])), event = shaped(e, ms, ground), F = FUNNELS[kind], [gl, view, proj, fog] = args; if (!event) return;
      if (F && !columnSeen(view, proj, event.pos, ground, F.height, F.top * 2 + F.span * 0.7)) return;
      const env = gfx.shadowLight.env, S = gfx.shadowLight.sun, n = env.tod.night, dim = env.weather.sunDim ?? 1, light = { dir: [S[0], Math.max(0.15, -S[1]), S[2]], sun: LIGHT.sun.map((c, i) => c * mix(1, [0.2, 0.26, 0.4][i], n) * mix(0.6, 1, dim)), sky: LIGHT.sky.map((c, i) => c * mix(1, [0.3, 0.36, 0.5][i], n)) };
      const o = { event, now: ms, level: level(), performanceMode: GraphicsSettings.performanceMode, view, proj, light, fog: fog?.use && fog.exist ? { rgb: [...fog.color], near: fog.near, far: fog.far } : null, width: gl.drawingBufferWidth, height: gl.drawingBufferHeight };
      const kit = { gl, glState: gfx.rain.kit.glState, WebGL: gfx.rain.kit.WebGL };
      // 海霧：不給深度＝走霧片（手機要留深度是額外頻寬，等真機量過再開）
      if (e.kind === 'fog') last.draws = (sea ??= installSeafog(kit)).frame({ ...o, depth: null, night: n, center: heroAt(), beacon: BEACON[e.map] ?? null });
      // 火山灰：有台詞的只有艾音布羅克，附近沒有火山，只落灰；朱諾、菲音斯看得到灰柱，等那裡排事件時把 plumeOf(世界地圖那一格) 傳進 plume
      else if (e.kind === 'ashfall') last.draws = (dust ??= installAsh(kit)).frame({ ...o, night: n, center: heroAt(), plume: null });
      else if (F) last.draws = (funnel ??= installFunnel(kit)).frame(o);
      else { const me = heroAt(); last.draws = (wall ??= installDustWall(kit)).frame({ ...o, center: me, ground: me ? -Altitude.getCellHeight(me[0], me[1]) : ground }); }
    });
    return r;
  };
  Renderer.canvas?.addEventListener?.('webglcontextrestored', () => { wonders?.contextRestored(); funnel?.lost(); wall?.lost(); sea?.lost(); dust?.lost(); });
  return {
    event: now,
    // 到了現場：鏡頭轉向事件（玩家隨時可以自己轉走）。這張圖沒有事件＝不動
    face(id) { facing = id; }, // 還沒到也可以先說：那張圖畫出第一格的時候才轉
    stop() { on = false; drop(); held = live = null; }, start() { on = true; askedAt = -Infinity; },
    diagnostics: () => ({ on, faults, event: live?.id ?? null, kind: live?.kind ?? null, level: level(), ...last, wonders: wonders?.diagnostics() ?? null, funnel: funnel?.diagnostics() ?? null, wall: wall?.diagnostics() ?? null, sea: sea?.diagnostics() ?? null, ash: dust?.diagnostics() ?? null }),
  };
}
