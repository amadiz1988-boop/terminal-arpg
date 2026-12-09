// G8L-211 城鎮導覽沉浸（DESIGN-CINEMA §5.1、§8.3；各城鏡頭表 g211-city-tour/CITY-<map>.md）：導覽的導演。純邏輯、node 可測、不 import vendor。
// 鏡頭表是資料（odin-tour-cities.mjs），這裡只把它變成每一幀的「眼睛＋注視點＋鏡片＋景深」；換城只換資料。
// 原廠對照：roBrowserLegacy 的 Camera 只跟 setTarget 的實體、朝目標值緩動（Renderer/Camera.js:503-551），沒有離開主角的運鏡；rAthena 的
// camerainfo 每換一鏡要伺服器送一包、只有距離／轉角／緯度三個數（src/map/clif.cpp:22222），違反「不加推送」。所以時間軸放前端，輸出和狩獵正式版
// 導演同一個形狀（{ eye, aim, fov }），由同一個舞台 write() 寫進 Legacy Camera（odin-hunt-stage.mjs）。高度用原廠 Altitude.getCellHeight（hooks.ground）。
// 借鏡：樣條沿用 odin-hunt-flight.mjs 的 track()（時間上的 Hermite／Catmull-Rom）；景深只出 FOCUS-RULES 的四種（全清楚／遠焦／近焦／推焦）。
import { track } from './odin-hunt-flight.mjs';

export const TOUR = Object.freeze({
  // 防暈上限（CITY-prontera §4：轉 ≤20°/s、地面平移 ≤9 格/s、每 10 秒 ≤3 切、最短鏡 1.25 s）由鏡頭資料遵守，規則表 scripts/lib/odin-tour-rules.mjs 逐幀檢查
  skipS: 1.2, farHome: 27, // 跳過＝1.2 秒平滑回主角（DESIGN §5.1）；最後一鏡離主角超過 27 格也改用它（CITY §5.3）
  people: 14, dodge: 1.5, // 伺服器只推主角 14 格內（§2.5）；路徑 1.5 格內有已推送的實體（含主角）就平移（REVIEW-r2 N1）
  sight: 3, // 視線上（眼前 3 格、左右 1 格）有實體也算擋路，同樣避讓（CITY-payon REVIEW-r2 M2：固定鏡被主角擋住卡普拉）
  ramp: Object.freeze({ T: 0.8, L: 0.4 }), // 速度曲線：T 梯形前後各 0.8 s、L 等速頭尾 0.4 s 緩衝、S 緩入緩出（§4）
});
const DEG = Math.PI / 180, clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// 全清楚（FOCUS-RULES R1：預設）。tilt:false：景深降級到只剩移軸時不准拿下緣糊代替（地面鏡不合 R7 的三個條件），改全清楚。
export const DEEP = Object.freeze({ mode: 0, a: null, b: null, rack: 0, strength: 0, dir: 'far', range: 0.3, dist: null, tilt: false });
export const FOCUS_KINDS = Object.freeze(['deep', 'far', 'near', 'rack']);

// 進度 0..1 → 路徑進度 0..1。len：這段秒數。S＝smoothstep；T／L＝梯形速度（加速 ramp 秒、等速、減速 ramp 秒）；H＝不動。
export function ease(curve, x, len) {
  x = clamp(x, 0, 1);
  if (curve === 'H') return 0;
  if (curve === 'S') return x * x * (3 - 2 * x);
  const a = Math.min(TOUR.ramp[curve] ?? 0, len / 2), t = x * len, v = 1 / Math.max(1e-9, len - a);
  if (a <= 0) return x;
  if (t < a) return (v * t * t) / (2 * a);
  if (t > len - a) return 1 - (v * (len - t) ** 2) / (2 * a);
  return v * (t - a / 2);
}
// 一個鏡位 → { eye, aim, fov }。地面鏡 { eye:[x,y], eh|ez, at:[x,y], th|tz }：高度＝該格地面＋eh（ez／tz＝絕對高度，橋下用）；
// 空拍鏡 { aim:[x,y], th, pitch, yaw, zoom }：Legacy 的四個量，眼距＝zoom／2（Camera.js:531 modelView 後退 (altitudeFrom−zoom)/2，altitudeFrom 0）。
export function place(key, ground) {
  if (key.zoom !== undefined) {
    const aim = [key.aim[0], key.aim[1], ground(key.aim[0], key.aim[1]) + (key.th ?? 0)], dist = key.zoom / 2, dip = (key.pitch - 180) * DEG, yaw = key.yaw * DEG;
    const d = [-Math.sin(yaw) * Math.cos(dip), Math.cos(yaw) * Math.cos(dip), -Math.sin(dip)];
    return { eye: aim.map((v, i) => v - d[i] * dist), aim, fov: key.fov };
  }
  return { eye: [key.eye[0], key.eye[1], key.ez ?? ground(key.eye[0], key.eye[1]) + (key.eh ?? 2)], aim: [key.at[0], key.at[1], key.tz ?? ground(key.at[0], key.at[1]) + (key.th ?? 1.5)], fov: key.fov };
}
// 鏡位 → 環繞用的參數（注視點、距離、俯仰、轉角；轉角同 legacyCamera：atan2(−dx, dy)）。
const paramsOf = v => { const dx = v.aim[0] - v.eye[0], dy = v.aim[1] - v.eye[1], dz = v.eye[2] - v.aim[2], dist = Math.hypot(dx, dy, dz) || 1; return { aim: v.aim, dist, dip: Math.asin(clamp(dz / dist, -1, 1)) / DEG, yaw: Math.atan2(-dx, dy) / DEG, fov: v.fov }; };
const fromParams = p => { const dip = p.dip * DEG, yaw = p.yaw * DEG, d = [-Math.sin(yaw) * Math.cos(dip), Math.cos(yaw) * Math.cos(dip), -Math.sin(dip)]; return { eye: p.aim.map((v, i) => v - d[i] * p.dist), aim: [...p.aim], fov: p.fov }; };
const lerp = (a, b, s) => a + (b - a) * s;
// 一段移動的取樣函式 u(0..1) → 鏡位。orbit：在「注視點、距離、俯仰、轉角」裡內插（環繞、升起、拉遠）；否則眼與注視點各走一條樣條（穿越、步行）。
function pathOf(views, orbit) {
  if (views.length === 1) return () => ({ eye: [...views[0].eye], aim: [...views[0].aim], fov: views[0].fov });
  if (orbit) {
    const ps = views.map(paramsOf);
    for (let i = 1; i < ps.length; i++) while (ps[i].yaw - ps[i - 1].yaw > 180) ps[i].yaw -= 360; // 轉角不繞遠路（資料寫的方向）
    for (let i = 1; i < ps.length; i++) while (ps[i].yaw - ps[i - 1].yaw < -180) ps[i].yaw += 360;
    const n = ps.length - 1;
    return u => { const k = clamp(Math.floor(u * n), 0, n - 1), s = u * n - k, a = ps[k], b = ps[k + 1]; return fromParams({ aim: a.aim.map((v, i) => lerp(v, b.aim[i], s)), dist: a.dist * (b.dist / a.dist) ** s, dip: lerp(a.dip, b.dip, s), yaw: lerp(a.yaw, b.yaw, s), fov: lerp(a.fov, b.fov, s) }); };
  }
  // 關鍵點的時間按眼睛走的距離分配（等速走完整條路；各段等時間會讓短段慢、長段快）；眼不動的段（原地搖）按注視點的距離。
  const step = (i, k) => Math.hypot(...[0, 1, 2].map(j => views[i][k][j] - views[i - 1][k][j]));
  const len = k => views.reduce((s, _, i) => (i ? s + step(i, k) : 0), 0), by = len('eye') > 0.01 ? 'eye' : len('aim') > 0.01 ? 'aim' : null;
  let acc = 0;
  const f = track(views.map((v, i) => { if (i) acc += by ? step(i, by) / len(by) : 1 / (views.length - 1); return { t: i === views.length - 1 ? 1 : acc, e: v.eye, a: v.aim, fov: v.fov }; }));
  return u => { const v = f(u); return { eye: v.eye, aim: v.aim, fov: v.fov }; };
}
const dist2 = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const near = (list, at, r) => list.filter(p => dist2(p, at) <= r);

// 把一鏡的資料（含現場人數的變體）展開成可播的鏡頭：{ id, kind, cut, len, variant, at(t) → view, focus(t, view) → dof, sounds, label(t) }。
// ctx：{ ground, people: 已推送的實體（不含主角）[[x,y,z]…], hero: [x,y,z] | null, prev: 上一鏡的終點鏡位, home(hero): 回主角的鏡位 }。
export function resolveShot(raw, ctx) {
  const variant = raw.when ? (near(ctx.people, raw.when.at, raw.when.r).length ? 'people' : 'empty') : null;
  const shot = variant && raw[variant] ? { ...raw, ...raw[variant] } : raw;
  // drop：這個現場人數下整鏡不播（CITY-payon REVIEW-r2 M1：0 人版刪 K9）。長度 0、終點＝上一鏡的終點，導演直接跳到下一鏡。
  if (shot.drop) return { id: shot.id, kind: shot.kind, cut: false, len: 0, variant, dodged: false, dropped: true, at: () => ctx.prev, focus: () => DEEP, label: () => ({ kind: 'deep', focus: '—', blur: '不糊', rule: 'R1' }), sounds: [], end: ctx.prev };
  const heroFar = ctx.hero && ctx.prev ? dist2(ctx.hero, ctx.prev.aim) > TOUR.farHome : false;
  const build = moves => { let prev = ctx.prev; return moves.map(move => {
    const views = move.keys.map(k => (k === 'prev' ? prev ?? place(moves[0].keys.find(x => x !== 'prev'), ctx.ground) : k === 'home' ? ctx.home(ctx.hero, prev) : place(k, ctx.ground)));
    prev = views.at(-1);
    return { len: move.len, curve: move.curve ?? 'S', orbit: Boolean(move.orbit), views, own: move.keys.map(k => k !== 'prev' && k !== 'home') };
  }); };
  let built = build(shot.home && (heroFar || !ctx.hero) ? [{ len: TOUR.skipS, curve: 'S', orbit: true, keys: ['prev', 'home'] }] : shot.moves), dodged = false, focusList = shot.focus;
  // 避讓（REVIEW-r2 N1）：眼睛路徑 1.5 格內有已推送的實體（含主角）時——dodge 是 [dx, dy]：整條路徑平移（只移眼、不移注視點；'prev' 接上的點不動）；
  // dodge 是 { moves, focus }：改走這組替代運鏡（審查的退路：門洞不夠寬就停在主角身後、不穿過）。
  if (shot.dodge) {
    const others = ctx.hero ? [...ctx.people, ctx.hero] : ctx.people;
    const blocks = (v, o) => { const f = [v.aim[0] - v.eye[0], v.aim[1] - v.eye[1]], l = Math.hypot(...f) || 1, dx = o[0] - v.eye[0], dy = o[1] - v.eye[1], along = (dx * f[0] + dy * f[1]) / l;
      return along > 0 && along <= TOUR.sight && Math.abs(dx * f[1] - dy * f[0]) / l <= 1; };
    const hit = built.some(m => { const p = pathOf(m.views, m.orbit); for (let i = 0; i <= 20; i++) { const v = p(i / 20); if (others.some(o => dist2(o, v.eye) <= TOUR.dodge || blocks(v, o))) return true; } return false; });
    if (hit && Array.isArray(shot.dodge)) for (const m of built) m.views = m.views.map((v, i) => (m.own[i] ? { ...v, eye: [v.eye[0] + shot.dodge[0], v.eye[1] + shot.dodge[1], v.eye[2]] } : v));
    else if (hit) { built = build(shot.dodge.moves); focusList = shot.dodge.focus ?? focusList; }
    dodged = hit;
  }
  let from = 0;
  const segs = built.map(m => { const s = { from, len: m.len, curve: m.curve, path: pathOf(m.views, m.orbit) }; from += m.len; return s; });
  const len = from;
  const at = (t, reduced = false) => {
    if (reduced) return segs.at(-1).path(1); // 減少動態：只停在每一鏡的終點，不飛（DESIGN §5.1）
    const s = segs.find(x => t < x.from + x.len) ?? segs.at(-1);
    return s.path(ease(s.curve, (t - s.from) / s.len, s.len));
  };
  // 焦點：世界點 [x, y, 離地高]、{ ahead: n }（超焦距：視線深度 n 格以遠全清楚，FOCUS-RULES R2）、'person'（when 點最近的已推送實體）。
  const person = () => { const list = ctx.people.slice().sort((p, q) => dist2(p, raw.when?.at ?? p) - dist2(q, raw.when?.at ?? q)); return list[0] ? [list[0][0], list[0][1], list[0][2] + 1.2] : null; };
  const point = spec => (spec === 'person' ? person() : Array.isArray(spec) ? [spec[0], spec[1], ctx.ground(spec[0], spec[1]) + (spec[2] ?? 1.5)] : spec);
  const phases = (focusList ?? [{ at: 0, kind: 'deep' }]).map(p => ({ ...p, A: point(p.a), B: point(p.b ?? p.a) }));
  const depth = (P, view) => {
    if (P && P.ahead !== undefined) return P.ahead;
    const f = [view.aim[0] - view.eye[0], view.aim[1] - view.eye[1], view.aim[2] - view.eye[2]], l = Math.hypot(...f) || 1;
    return Math.max(1, ((P[0] - view.eye[0]) * f[0] + (P[1] - view.eye[1]) * f[1] + (P[2] - view.eye[2]) * f[2]) / l);
  };
  const phaseAt = t => { let p = phases[0]; for (const q of phases) if (q.at <= t) p = q; return p; };
  const focus = (t, view) => {
    const p = phaseAt(t);
    if (p.kind === 'deep' || !p.A) return DEEP;
    const za = depth(p.A, view), zb = p.B ? depth(p.B, view) : za;
    const s = p.kind === 'rack' ? clamp((t - (p.rackAt ?? p.at)) / ((p.ms ?? 800) / 1000), 0, 1) : 0;
    return { mode: 2, a: null, b: null, rack: s * s * (3 - 2 * s), strength: p.strength, dir: p.dir ?? (p.kind === 'near' ? 'near' : 'far'), range: p.range ?? 0.3, dist: [za, p.kind === 'rack' ? zb : za], tilt: false };
  };
  const label = t => { const p = phaseAt(t); return { kind: p.kind, focus: p.label ?? '—', blur: p.blur ?? '不糊', rule: p.rule ?? 'R1' }; };
  return { id: shot.id, kind: shot.kind, cut: !shot.cont, len, variant, dodged, at, focus, label, sounds: shot.sound ?? [], end: at(len) };
}

// 回主角的鏡位：不轉頭——保留上一個畫面的方位與俯仰（俯仰不低於 Legacy 平常的 230，Camera.js:122 range），注視點回主角、zoom 125（Camera.init :303）。
export function homeOf(h, from = null) { const p = from ? paramsOf(from) : null; return place({ aim: [h[0], h[1]], th: 0, pitch: Math.max(230, 180 + (p?.dip ?? 50)), yaw: p?.yaw ?? 0, zoom: 125, fov: 15 }, () => h[2]); }

// hooks：ground(x, y)：Legacy Altitude.getCellHeight；people()：已推送、主角以外的實體位置 [[x,y,z]…]；hero()：主角位置或 null；
// home(hero)：回主角的鏡位（舞台給 Legacy 平常的第三人稱；沒給就用 Camera.init 的預設：俯仰 230、轉角 0、zoom 125）；
// sound(file, volume)：原廠 SoundManager.play；rnd()：Math.random；reduced()：減少動態。
export function createTourDirector({ ground = () => 0, people = () => [], hero = () => null, home = null, sound = () => {}, rnd = Math.random, reduced = () => false }) {
  const homeView = (h, from = last) => (home ? home(h, from) : homeOf(h, from));
  let tour = null, index = -1, shot = null, shotAt = 0, last = null, skip = null, on = false, picked = {};
  const optic = { fov: 15, dof: DEEP, damage: 1 };
  const counts = { cuts: 0, shots: [], skipped: 0, stopped: null, sounds: [] };
  function enter(i, tick) {
    index = i; shotAt = tick;
    shot = resolveShot(tour.shots[i], { ground, people: people(), hero: hero(), prev: last, home: homeView });
    shot.fired = new Set();
    if (!shot.dropped && (shot.cut || i === 0)) counts.cuts++;
    counts.shots.push({ id: shot.id, variant: shot.variant, dodged: shot.dodged, len: shot.len });
  }
  function fire(t) {
    shot.sounds.forEach((cue, k) => {
      if (shot.fired.has(k) || t < cue.at) return;
      shot.fired.add(k);
      let file = cue.file;
      if (cue.pick) { // 加權抽一個；和上一次同一鏡抽到的不同（CITY §5.2 P13：不連兩次相同）
        const all = cue.pick.reduce((s, [, w]) => s + w, 0); let r = rnd() * all; file = cue.pick.find(([, w]) => (r -= w) < 0)?.[0] ?? cue.pick[0][0];
        if (file === picked[shot.id] && cue.pick.length > 1) file = cue.pick.find(([f]) => f !== file)[0];
        picked[shot.id] = file;
      }
      counts.sounds.push(file); sound(file, cue.volume ?? 1);
    });
  }
  const end = why => { on = false; counts.stopped = why; tour = null; shot = null; skip = null; optic.dof = DEEP; };
  return {
    on: () => on,
    // 開始一支導覽（tour：TOURS[map]）。沒有主角就不開。
    start(data, tick) {
      if (!data?.shots?.length || !hero()) return false;
      tour = data; on = true; last = null; skip = null; counts.cuts = 0; counts.shots = []; counts.skipped = 0; counts.stopped = null; counts.sounds = [];
      enter(0, tick);
      return true;
    },
    // 手指（拖曳、縮放）：跳過——從現在的畫面 1.2 秒平滑回主角，然後結束（DESIGN §5.1）。
    skip(tick) {
      if (!on || skip || !last) return;
      const h = hero(); if (!h) { end('skip'); return; }
      counts.skipped++; skip = { at: tick, path: pathOf([last, homeView(h)], true) };
    },
    // 戰鬥事件、換圖、瞬移、關沉浸：立即中止（DESIGN §5.1），畫面交還舞台。
    stop(why = 'stop') { if (on) end(why); },
    // 每一幀：{ main: { eye, aim, fov }, cut } 或 null（結束了：舞台交還狩獵導演）。
    frame(tick) {
      if (!on) return null;
      if (skip) {
        const x = (tick - skip.at) / (TOUR.skipS * 1000);
        if (x >= 1) { end('done'); return null; }
        last = skip.path(ease('S', x, TOUR.skipS)); optic.fov = last.fov; optic.dof = DEEP;
        return { main: last, cut: false };
      }
      let t = (tick - shotAt) / 1000, cut = false;
      while (t >= shot.len) {
        if (index + 1 >= tour.shots.length) { end('done'); return null; }
        last = shot.end; const nextAt = shotAt + shot.len * 1000; enter(index + 1, nextAt); t = (tick - shotAt) / 1000; cut = cut || shot.cut;
      }
      if (index === 0 && tick === shotAt) cut = true;
      fire(t);
      const view = shot.at(t, reduced());
      last = view; optic.fov = view.fov; optic.dof = shot.focus(t, view);
      return { main: view, cut };
    },
    optics: () => optic,
    diagnostics: tick => ({ tour: on, shot: shot?.id ?? null, variant: shot?.variant ?? null, dodged: shot?.dodged ?? false, t: shot && tick !== undefined ? +((tick - shotAt) / 1000).toFixed(2) : null,
      focus: shot && tick !== undefined ? shot.label((tick - shotAt) / 1000) : null, skipping: Boolean(skip), ...counts }),
  };
}
