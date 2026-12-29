// G8L-211 飛空艇接到舞台上：在港口看得到船進出、停靠；站在甲板上看得到外面的天、雲、大地和城市。船在哪、晃多少全照伺服器時刻算（odin-ship-*.mjs），這裡不存航程。
// 只有主角在有登船口的城或甲板上才載素材、才畫；離開就把貼圖全部還給顯示卡。其他地圖每格只比一次地圖名。
import { GAME_EPOCH, WEATHER, gust } from './odin-gfx-sky.mjs';
import { columnSeen } from './odin-weather-stage.mjs';
import { BERTH, EXTRA, LENGTH, flightAt, flightLeg, shipPose, shipSigns } from './odin-ship-motion.mjs';
import { shutAt } from './odin-ship-lines.mjs';
import { DECK, deckSpots, shadowOn } from './odin-ship-now.mjs';
import { bump, rush, stagger, sway } from './odin-ship-sway.mjs';
import { createCrew } from './odin-ship-crew.mjs';
import { createShipDraw, eyeOf, legacyView, lightOf, mm, mul, outside, project, rot, tr, worldView } from './odin-ship-draw.mjs';
import { quakeAt } from './odin-strike-quake.mjs';

const RAD = Math.PI / 180, ss = (a, b, x) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
export const SEAT = Object.freeze({ at: Object.freeze([241.138, 52, -8.675]), k: 1.8, scl: Object.freeze([2.9, 2.7, 2.7]), focus: Object.freeze([240, 45, 0]) }); // 甲板地圖和我們的船怎麼對：船心在甲板座標的哪裡、甲板一格是船外幾分之一格
const CLOUDS = [[168, 0.47], [197, 0.47], [228, 0.47]], WHITE = [[178, 6.5, 1], [212, 5, 0.8]]; // 三層雲；穿雲的兩團白（每團全白不到兩秒）
const LAMPS = [[5.6, -14.5, 7.33], [-5.6, -14.5, 7.33], [0, -24.6, 11.25], [5, 7.5, 5.11], [-5, 7.5, 5.11], [9.4, -2.9, 7.07], [-9.4, -2.9, 7.07]], SPIN = 2 * Math.PI * 1.7;
export const isDeck = map => map === DECK.air.scene;
// 登船板與欄杆：0 板子放下來、1 收好。停止登船後十五秒收板，欄杆接著升起；到站停妥先降欄杆再放板子
export function gangway(f, ms) { const out = (ms - shutAt(f)) / 1000 - 15, inn = (ms - f.openAt) / 1000; return ms < shutAt(f) && inn < 9 ? { gang: 1 - ss(3, 7.5, inn), rail: 1 - ss(1, 3, inn) } : { gang: ss(0, 3.4, out), rail: ss(2.8, 4.6, out) }; }
// 螺旋槳轉了幾圈（弧度）：停靠時慢慢轉、起飛前加速；積分出來，快慢換檔不會跳
export function spinOf(f, ms) { const s = (ms - f.openAt) / 1000, run = (ms - f.departAt) / 1000 + 6; const slow = 0.35 * s, up = run > 0 ? 0.65 * (run < 4 ? run * run / 8 : run - 2) : 0; return SPIN * ((slow + up) % 1000); }

export function installShip(P, { fetch, now = null } = {}) {
  const { Renderer, Sky, EffectManager, EntityManager, Camera, Session, Altitude, gfx } = P, clean = m => String(m ?? '').toLowerCase().replace(/\.(gat|rsw)$/, ''); let on = true, draw = null, faults = 0, held = null, k = 1, storm = false, tuner = env => env; const last = { draws: 0, ms: 0 };
  const clock = () => now?.() ?? gfx.clock(), high = (x, y) => Altitude.getCellHeight(x - 0.5, y - 0.5) || 0;
  const guard = fn => { try { return fn(); } catch (error) { if (++faults === 1) console.warn('Odin ship unavailable', error); on = false; return null; } }; // 出錯＝整個退場，畫面照舊
  const art = () => (draw ??= createShipDraw({ gl: Renderer.gl, glState: gfx.rain.kit.glState, WebGL: gfx.rain.kit.WebGL, ...fetch && { fetch } })), drop = () => { draw?.dispose(); draw = null; };
  let spots = null; const walkable = (x, y) => (Altitude.getCellType(x, y) & Altitude.TYPE.WALKABLE) !== 0, me = () => Session.Entity?.position ?? null, seen = eye => { const p = me(); return p ? [p[0], p[1], p[2] + 1.5, ss(11, 17, eye[2] - p[2])] : null; }; // 鏡頭比主角高很多＝平常的俯視：船讓開
  const crew = createCrew({ make: (who, x, y) => P.figure(`${who}:v1`, 'SHIP_CREW', x, y), drop: e => EntityManager.remove(e.GID), alive: e => EntityManager.get(e.GID) === e, me, walkable, high: (x, y) => Altitude.getCellHeight(x, y), spots: () => (spots ??= deckSpots(walkable)), taken: (x, y) => { let hit = false; EntityManager.forEach(e => { if (e.GID !== 'SHIP_CREW' && Math.round(e.position[0]) === x && Math.round(e.position[1]) === y) hit = true; }); return hit; } });
  // 這一刻：人在哪一種地方、船在哪
  function scene() {
    const map = on ? clean(P.map()) : '', deck = isDeck(map); if (map !== held) { if (held !== null) drop(); held = map; spots = null; } if (!map || (!deck && !BERTH.air[map])) return null;
    const ms = clock(), f = flightAt('air', ms, GAME_EPOCH), l = flightLeg(f, ms); last.over = l.map; return deck || l.map === map ? { map, deck, ms, f, l } : { map, deck, ms, f, l: null };
  }
  const base = (VP, eye, sun, o = {}) => { const env = gfx.shadowLight.env, look = P.skyLook(), L = lightOf(env.tod), dim = env.weather.sunDim ?? 1; return { VP, eye, sun, sunC: L.sunC.map(c => c * dim), skyC: L.skyC, lowC: L.lowC, tint: L.tint, expo: L.expo, night: L.night, rim: look.horizon ?? [0.74, 0.87, 0.98], haze: 1500, T: clock() / 1000 % 3600, wind: [0.8, 0.45], ...o }; };
  const sunNow = () => { const S = gfx.shadowLight.sun, n = Math.hypot(...S) || 1, v = [S[0] / n, S[2] / n, Math.max(0.12, -S[1] / n)], m = Math.hypot(...v); return v.map(c => c / m); };
  const tilt = P0 => mm(rot(P0.heading, P0.pitch, P0.roll), rot(90, 0, 0)); // 模型的船頭朝 +y

  // ── 岸上 ──
  function shore(s, [gl, mv, proj]) {
    if (!s.l) return; const p = shipPose(s.l.leg, s.l.t, s.map, 'air'), b = BERTH.air[s.map], d = art(), env = gfx.shadowLight.env, sun = sunNow(), V = worldView(mv), eye = eyeOf(V), VP = project(V, proj, ...planes(proj)), fromSky = shadowOn(s.map, s.ms, GAME_EPOCH, gfx.shadowLight.sun, high(b.x, b.y)), dark = 0.34 * (1 - 0.75 * env.tod.night) * (env.weather.sunDim ?? 1), see = columnSeen(mv, proj, [p.x, p.y], p.z - 6 * b.scale, 58 * b.scale, 40 * b.scale);
    if (!see && !fromSky) return; d.begin(base(VP, eye, sun));
    if (fromSky && columnSeen(mv, proj, [fromSky.x, fromSky.y], high(b.x, b.y) - 8, 30, fromSky.a)) d.blot({ VP }, fromSky, high, dark);
    if (see && Math.hypot(p.x - eye[0], p.y - eye[1]) < 1400) d.ship({ VP, pos: [p.x, p.y, p.z], R: tilt(p), scl: [b.scale, b.scale, b.scale], spin: spinOf(s.f, s.ms), sun, sunAz: Math.atan2(sun[1], sun[0]), focus: [p.x, p.y, p.z + 20 * b.scale], radius: 62 * b.scale, seen: seen(eye) });
    last.draws += d.end();
  }
  const planes = P0 => { const a = P0[10], b = P0[14]; return [b / (a - 1), b / (a + 1)]; }; // 投影矩陣 → 近、遠裁面
  function airAfter(s, [gl, mv, proj]) { // 人畫完之後：塵土、蒸氣、船燈、船旁邊的雲
    if (!s.l || !draw?.ready('air')) return; const p = shipPose(s.l.leg, s.l.t, s.map, 'air'), b = BERTH.air[s.map]; if (!columnSeen(mv, proj, [p.x, p.y], p.z - 30, 120, 120)) return;
    const leg = s.l.leg === 'dock' ? 'airIn' : s.l.leg, g = shipSigns(leg, s.l.leg === 'dock' ? s.l.t + LENGTH.airIn : s.l.t, s.map), V = worldView(mv), VP = project(V, proj, ...planes(proj)), eye = eyeOf(V), night = gfx.shadowLight.env.tod.night, a = p.heading * RAD, fw = [Math.cos(a), Math.sin(a)], o = { VP, view: V, eye, ship: [p.x, p.y, p.z], ground: high(b.x, b.y) }, dust = s.map === 'yuno' ? 0 : g.dust ?? 0, steam = Math.max(g.steam ?? 0, s.l.leg === 'dock' ? 0.15 * ss(0, 4, s.l.t) * (1 - night) : 0), flying = s.l.leg === 'airOut' ? ss(48, 60, s.l.t) : s.l.leg === 'airIn' ? 1 - ss(12, 24, s.l.t) : 0, glow = ss(0.35, 0.8, night);
    if (!(dust > 0.02 || steam > 0.02 || flying > 0.01 || glow > 0.01)) return; draw.begin(base(VP, eye, sunNow()));
    if (flying > 0.01) draw.clouds({ ...o, push: 1, reach: 700, drift: [0, s.ms / 1000 % 86400 * 1.1] }, CLOUDS.map(([z, lo], i) => [z, lo, 0.9 * flying, i * 3.3]));
    if (glow > 0.01) { const R = tilt(p); draw.puffs(o, LAMPS.map(q => [...mul(R, q.map(v => v * b.scale)).map((v, i) => v + o.ship[i]), 3.6]), glow, [1, 0.62, 0.26]); }
    if (dust > 0.02) draw.dust(o, dust);
    if (steam > 0.02) draw.puffs(o, [-1, 1].flatMap(e => [0, 1, 2, 3, 4].map(i => { const u = i * 9 - 18, v = e * (15 + 9 * steam); return [p.x + fw[0] * u - fw[1] * v, p.y + fw[1] * u + fw[0] * v, p.z - 6, 9]; })), 0.9 * steam);
    last.draws += draw.end();
  }

  // ── 甲板 ──
  const shake = s => sway(s.f, s.ms, { storm, k });
  function outsideOf(s, mv) { const q = shake(s), p = shipPose(s.l.leg, s.l.t, s.l.map, 'air', 0), pose = { ...p, pitch: p.pitch + q.pitch, roll: p.roll + q.roll, z: p.z + q.heave }, R = mm(rot(pose.heading, pose.pitch, pose.roll), tr(rot(180, 0, 0))), V = outside(worldView(mv), { R, at: [pose.x, pose.y, pose.z], C0: SEAT.at, k: SEAT.k }); return { p: pose, R, V }; }
  function deckView(s, o, [gl, mv, proj]) {
    const d = art(), sun = sunNow(), { p, R, V } = o, eye = eyeOf(V), VP = project(V, proj, 0.6, 9000), at = [p.x, p.y, p.z], { gang, rail } = gangway(s.f, s.ms), T = s.ms / 1000 % 86400;
    d.begin(base(VP, eye, sun)); const view = { VP, eye, map: s.l.map, view: V, ship: at, near: s.l.map === 'einbroch' && (s.l.leg === 'dock' || (s.l.leg === 'airOut' && s.l.t < 60) || (s.l.leg === 'airIn' && s.l.t > LENGTH.airIn - 60)) };
    if (d.land(view)) { d.city(view); const list = CLOUDS.map(([z, lo], i) => [z, lo, 0.9, i * 3.3]).sort((a, b) => Math.abs(b[0] - eye[2]) - Math.abs(a[0] - eye[2])); d.clouds({ ...view, drift: [0, (T + rush(s.f, s.ms, { storm, k })) * 1.1] }, list); d.veil(white(eye[2]), gl.drawingBufferHeight / gl.drawingBufferWidth); }
    d.wipeDepth(); last.draws += d.end();
    // 自己的船：畫在甲板地圖的座標裡，光跟著船頭轉
    const back = tr(R), here = mul(back, sun), W = worldView(mv), near = project(W, proj, ...planes(proj)), plates = d.assets.plates();
    d.begin(base(near, eyeOf(W), here, { haze: 4000 })); d.ship({ VP: near, pos: [...SEAT.at], R: rot(-90, 0, 0), scl: [...SEAT.scl], spin: spinOf(s.f, s.ms), sun: here, sunAz: Math.atan2(sun[1], sun[0]), focus: [...SEAT.focus], radius: 60, seen: seen(eyeOf(W)), roof: 13, plates: plates && { a: plates, gang, rail } }); last.draws += d.end();
  }
  const white = z => Math.max(...WHITE.map(([c, w, a]) => a * Math.exp(-(((z - c) / w) ** 2))));

  // ── 掛點 ──
  const camera = Camera.update; // 鏡頭：跟著船輕輕晃；亂流頂三下（原廠細抖＋低頻大擺）。只轉鏡頭，字和按鈕不動
  Camera.update = function (...args) {
    const r = camera.apply(this, args); if (on && k && isDeck(clean(P.map()))) guard(() => { const s = scene(), q = shake(s), m = Camera.modelView, P0 = Camera.projection; nudge(m, { roll: q.roll * 0.2, heave: q.heave * 0.5, turn: quakeAt(bump(s.f, { storm })?.jolts ?? [], (s.ms - s.f.departAt) / 1000, { aspect: P0[5] / P0[0], calm: k < 1 }), wide: 2 / P0[0] }); }); return r;
  };
  const skyRender = Sky.render;
  Sky.render = function (gl, mv, proj, ...rest) {
    last.draws = 0; const s = guard(scene), o = s?.deck && gfx.shadowLight.env ? guard(() => outsideOf(s, mv)) : null, r = skyRender.call(this, gl, o ? new Float32Array(legacyView(o.V)) : mv, proj, ...rest);
    if (s && gfx.shadowLight.env) guard(() => (s.deck ? deckView(s, o, [gl, mv, proj]) : shore(s, [gl, mv, proj]))); return r;
  };
  const effects = EffectManager.render;
  EffectManager.render = function (...args) { const r = effects.apply(this, args); if (args[5] || !on) return r; const s = guard(scene); if (!s || !gfx.shadowLight.env || !draw) return r;
    guard(() => { if (!s.deck) return airAfter(s, args); const [, mv, proj] = args, v = white(eyeOf(outsideOf(s, mv).V)[2]), steam = s.l.leg === 'airOut' ? ss(0.2, 1.2, s.l.t) * (1 - ss(2.6, 4.8, s.l.t)) * 0.4 : 0; const T = (s.ms - s.f.departAt) / 1000, b = bump(s.f, { storm }), wisps = b && k ? [0, 1.7, 3.1].flatMap((d, i) => { const u = (T - b.from - d) / 2.2; return u > 0 && u < 1 ? [[0, 1, 2].map(j => [292 - 118 * u - 7 * j, i % 2 ? 19 - 2 * j : 86 + 2 * j, 7 + 2 * i, 9 + 2 * j]), 4 * u * (1 - u)] : []; }) : []; if (Math.max(v * 0.3, steam) > 0.02 || wisps.length) { const W = worldView(mv); draw.begin(base(project(W, proj, ...planes(proj)), eyeOf(W), sunNow())); if (Math.max(v * 0.3, steam) > 0.02) draw.veil(Math.max(v * 0.3, steam), 2); for (let i = 0; i < wisps.length; i += 2) draw.puffs({ VP: project(W, proj, ...planes(proj)), view: W }, wisps[i], 0.35 * k * wisps[i + 1]); last.draws += draw.end(); } }); return r; };
  // 站在甲板上的人：每被頂一下往旁邊踉蹌半格、播受擊動作的第一段（只改畫的位置，格子、點選、伺服器都不動）；空服員也在這裡走動
  const people = EntityManager.render; let hit = '';
  EntityManager.render = function (...args) {
    const s = on && isDeck(clean(P.map())) ? guard(scene) : null; if (!s) { crew.leave(); return people.apply(this, args); } guard(() => crew.frame());
    const q = stagger(s.f, s.ms, { storm, k }), now = q && `${s.f.id}:${q.at}`; if (!q) return people.apply(this, args); const moved = [], fresh = now !== hit; hit = now;
    EntityManager.forEach(m => { if (!m.position || !(m.objecttype === m.constructor.TYPE_PC)) return; if (fresh && m.action === m.ACTION.IDLE) m.setAction({ action: m.ACTION.HURT, frame: 0, repeat: false, play: true, next: { action: m.ACTION.IDLE, frame: 0, repeat: true, play: true, next: false } });
      const own = m.renderEntity, had = Object.hasOwn(m, 'renderEntity'); moved.push([m, own, had]); m.renderEntity = function (...a) { const c = this.position, y = c[1]; c[1] = y + q.step; try { return own.apply(this, a); } finally { c[1] = y; } }; });
    try { return people.apply(this, args); } finally { for (const [m, own, had] of moved) if (had) m.renderEntity = own; else delete m.renderEntity; }
  };
  P.tuneEnvironment((env, map, ms) => tuner(isDeck(clean(map)) && !env.indoor ? { ...env, weather: { ...WEATHER.clear, wind: 0.9, cloud: 0.4, wet: 0, puddle: 0, kind: 'clear', windDir: [0.87, 0.49] }, wind: gust(0.9, ms / 1000) } : env, map, ms)); // 雲上沒有雨雪，風大一點
  Renderer.canvas?.addEventListener?.('webglcontextrestored', () => { draw = null; });
  return {
    tune: fn => { tuner = fn; }, // 天氣事件（odin-weather-stage.mjs）接在後面，兩邊都有效
    calm(next) { k = next; }, storm(next) { storm = next; }, // 1 正常、0.5 系統減少動態、0.3 正在打字、0 關閉
    stop() { on = false; crew.leave(); drop(); held = null; }, start() { on = true; },
    // 手指點到空服員了嗎（畫面座標）
    tap(x, y) { const a = on && isDeck(clean(P.map())) ? crew.at() : null; if (!a) return false; const V = worldView(Camera.modelView), P0 = Camera.projection, q = [...a, Altitude.getCellHeight(...a) + 1.4, 1], [u, v, w] = V.map(r => r.reduce((n, c, i) => n + c * q[i], 0)), b = Renderer.canvas.getBoundingClientRect(); return w < 0 && Math.hypot(b.left + b.width * (0.5 - P0[0] * u / w / 2) - x, b.top + b.height * (0.5 + P0[5] * v / w / 2) - y) < Math.max(26, b.height * P0[5] * 1.6 / -w / 2); },
    me, crew, spots: () => (isDeck(clean(P.map())) && Session.Entity ? spots ??= deckSpots(walkable) : null), // 空服員（odin-ship-crew.mjs）；甲板上能站的格子與欄杆邊
    diagnostics: () => ({ on, faults, map: held, ready: ['air', 'plates', `land:${last.over}`, `city:${last.over}`].filter(n => draw?.ready(n)), ...last }),
  };
}
// 就地改這一格的鏡頭矩陣：turn＝大招震動的 { x, y }（× 畫面寬），wide＝畫面寬在一格遠處有幾格
export function nudge(m, { roll = 0, heave = 0, turn = null, wide = 1 }) {
  for (let i = 0; i < 3; i++) m[12 + i] += heave * m[4 + i]; const c = Math.cos(roll * RAD), s = Math.sin(roll * RAD), a = (turn?.x ?? 0) * wide, b = (turn?.y ?? 0) * wide, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
  for (let i = 0; i < 16; i += 4) { let x = m[i] * c + m[i + 1] * s, y = m[i + 1] * c - m[i] * s, z = m[i + 2], t = x * ca - z * sa; z = z * ca + x * sa; x = t; t = y * cb + z * sb; z = z * cb - y * sb; y = t; m[i] = x; m[i + 1] = y; m[i + 2] = z; }
  return m;
}
