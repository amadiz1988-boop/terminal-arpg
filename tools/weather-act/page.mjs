// 氣象互動測試頁：不連遊戲、不下載素材。「伺服器說誰被推」用假資料演。開法：node tools/weather-act/serve.mjs
// 網址參數：kind=sand|devil（沙塵暴、塵捲風）、at=far|near|peak（遠、近、最強）、n=1～24 個人、cam=top|level、level=1～4、calm=1 減少動態、still=1 不自動播、ui=0 藏面板
import { createReactions, createCoat, shelterOf } from '../../ops/ro-stack/dashboard/odin-weather-act.mjs';
import { installAct } from '../../ops/ro-stack/dashboard/odin-gfx-weather-act.mjs';
import { dustAir, installDustWall } from '../../ops/ro-stack/dashboard/odin-gfx-dustwall.mjs';
import { createSparks, gustAt, hitAt, omenOf, sandAfter, sandEvent, sandHint, sandJobs, sandTable } from '../../ops/ro-stack/dashboard/odin-weather-sandstorm.mjs';
import { crowdIn, devilAt, devilEvent, devilHint, devilJobs, devilTable, dustRate, DEVIL, reachOf } from '../../ops/ro-stack/dashboard/odin-weather-dustdevil.mjs';
import { installFunnel } from '../../ops/ro-stack/dashboard/odin-gfx-funnel.mjs';
import { createScene, lookAt, perspective } from './scene.mjs';

const Q = new URLSearchParams(location.search), canvas = document.getElementById('c'), DPR = Number(Q.get('dpr')) || Math.min(2, devicePixelRatio || 1);
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true }), scene = createScene(gl), wall = installDustWall({ gl }), funnel = installFunnel({ gl }), act = installAct({ gl, noise: scene.noise });
const T0 = 1.8e12, WIND = [0.8, 0.6], E = { id: 'lab-1', pos: [0, 0], wind: WIND, ground: 0, strength: 1, phases: { warn: T0, peak: T0 + 180e3, fade: T0 + 420e3, clear: T0 + 600e3 } }, TABLE = sandTable(E), HIT = hitAt(TABLE, [0.5, 0.5]);
const MOMENTS = { far: HIT - 52000, near: HIT - 9000, peak: gustAt(TABLE, 1, [0.5, 0.5]) + 130 };
const state = { kind: Q.get('kind') === 'devil' ? 'devil' : 'sand', at: Q.get('at') ?? 'far', n: Math.min(24, Math.max(1, Number(Q.get('n')) || 9)), cam: Q.get('cam') ?? 'top', level: Number(Q.get('level')) || 1, calm: Q.get('calm') === '1', sit: false, play: Q.get('still') !== '1' };
const CAM = [0.17, 0.985]; // 俯視鏡頭在主角的哪一邊：風從畫面右上斜著過來
const mix = (a, b, t) => a + (b - a) * t, FOG = { rgb: [0.8, 0.78, 0.7], near: 60, far: 420 }, SUN = { dir: [-0.35, 0.75, -0.45], sun: [0.92, 0.84, 0.68], sky: [0.44, 0.47, 0.52] };

// 假人站哪：0 是自己；1、2、3 三個擠在一起；4 坐著；5 在房子背風處；其他散開
const SPOTS = [[0.5, 0.5], [-3, 5.5], [-2.2, 6.3], [-3.6, 6.6], [3.2, 1.2], [11.6 + 5, 13.4], [-2.6, -1.8], [2.2, -3.4], [3.4, -2.8], [5.8, 5], [-6.5, 0.5], [0.4, 9], [7.5, 1.5], [-1, -7], [2.5, 7], [-7, -5], [9, -3], [-5, 11], [1, 13], [-9, 2], [6, 10], [4, -13], [-3, -11], [12, 2]];
const home = o => SPOTS.slice(0, o.n).map(([x, z], i) => (o.spark && i === 1 ? [1.6, 1] : [x, z])).map(([x, z], i) => ({ id: 2000001 + i * 37, x, z, ground: 0, cloth: i % 2, sitting: i === 4 || (i === 0 && Boolean(o.sit)) }));
// 假伺服器：同一張時刻表、同一套站得住的規則，算出到這一刻為止每個人被推到哪、最近一次是什麼
function world(o) {
  const people = home(o), msgs = [];
  for (const p of people) {
    const push = (kind, at, cells, key) => { if (at > o.now || shelterOf(p, people, TABLE.dir, scene.solid)) return; const from = [p.x, p.z], to = [p.x + Math.round(TABLE.dir[0] * cells), p.z + Math.round(TABLE.dir[1] * cells)]; if (scene.solid(Math.floor(to[0]), Math.floor(to[1]))) return; if (o.walk !== false && o.now - at > 2500) return; p.x = to[0]; p.z = to[1]; msgs.push({ id: p.id, key: `${p.id}:${key}`, kind, at, from, to }); }; // 測試頁：2.5 秒後當作玩家自己走回原位
    push('knock', hitAt(TABLE, [p.x, p.z]) ?? Infinity, 2, 'wall'); TABLE.gusts.forEach((_, k) => push('push', gustAt(TABLE, k, [p.x, p.z]), 1, `g${k}`));
  }
  return { people, msgs };
}
// ---- 塵捲風：同一條路線、同一套規則，假伺服器決定誰被轉、什麼時候散
const DE = { id: 'lab-7', pos: [0.5, 0.5], wind: [0.8, 0.6], strength: 1, phases: { warn: T0, peak: T0 + 30e3, fade: T0 + 420e3, clear: T0 + 480e3 } }, DT = devilTable(DE, (x, z) => !scene.solid(x, z)), D0 = DT.list[0];
const DAY = { fog: { rgb: [0.78, 0.82, 0.84], near: 70, far: 480 }, light: { dir: [-0.35, 0.75, 0.45], sun: [0.95, 0.88, 0.74], sky: [0.42, 0.46, 0.53] } };
const closest = (() => { let best = [Infinity, 0]; for (let t = D0.start + 15e3; t < D0.end - 12e3; t += 100) { const d = devilAt(DT, t), r = Math.hypot(d.pos[0] - 0.5, d.pos[1] - 0.5); if (r < best[0]) best = [r, t]; } return best[1]; })(); // 離主角最近的那一刻
const farthest = (() => { let best = [0, 0]; for (let t = D0.start + 15e3; t < D0.end - 15e3; t += 100) { const d = devilAt(DT, t), q = Math.hypot(d.pos[0] - 0.5, d.pos[1] - 0.5); if (q > best[0]) best = [q, t]; } return best[1]; })();
const DM = { far: farthest, near: closest - 4200, peak: closest };
// 平視鏡頭站在主角背後、朝著塵捲風看（偏 14 度，主角才不會擋住它）
const facing = d => { const a = d ? Math.atan2(0.5 - d.pos[1], 0.5 - d.pos[0]) + 0.25 : 1; return [Math.cos(a), Math.sin(a)]; };
function paintDevil(o, tools) {
  const now = o.now, people = home(o), scatters = o.party ? [{ k: 0, at: now - o.party, pos: devilAt(DT, now - o.party).pos }] : [], d = devilAt(DT, now, scatters), me = people[0]; for (const p of people) p.sitting = p.id === 2000001 ? Boolean(o.sit) : p.id === 2000001 + 4 * 37;
  if (o.at === 'peak' && !o.free) { const c = devilAt(DT, closest).pos; me.x = c[0]; me.z = c[1]; } // 最強＝主角走進去了
  if (o.party) people.slice(1, 4).forEach((p, i) => { const c = scatters[0].pos; p.x = c[0] + [1.2, -0.9, 0.2][i]; p.z = c[1] + [0.3, 0.8, -1.3][i]; });
  if (o.fresh) reactions = createReactions({ calm: o.calm });
  if (o.at === 'peak' && !o.free && !me.sitting) { const from = [me.x, me.z]; me.x += 0.7; me.z += 0.7; reactions.push({ id: me.id, key: 'spin', kind: 'spin', at: closest, from, to: [me.x, me.z] }, now); }
  const C = camera(o, { x: 0.5, z: 0.5, ...(o.at === 'peak' ? { x: me.x, z: me.z } : {}) }, canvas.width / canvas.height, facing(d)), ev = devilEvent(DT, d, now);
  if (now !== coatAt) { shedList = shedList.filter(s => now - s.at < 1000 && now >= s.at); shedList.push(...coat.step(people, now, p => dustRate(d, p))); coatAt = now; }
  for (const p of people) { p.pose = reactions.pose(p.id, now); p.coat = o.coat && p === me ? o.coat : coat.amount(p.id); }
  const jobs = o.act === false ? [] : devilJobs({ devil: d, now, hero: { ...me, ground: 0 }, people, reactions, shed: shedList, scatters, calm: o.calm }); let actDraws = 0;
  scene.paint({ view: C.view, proj: C.proj, fog: DAY.fog, light: DAY.light, people, useDepth: o.depth !== false, effects: ({ depth }) => { const f = { now, level: o.level ?? 1, view: C.view, proj: C.proj, width: canvas.width, height: canvas.height, depth, light: DAY.light, fog: DAY.fog, soil: [0.74, 0.6, 0.42] }; if (ev && ev.strength > 0.02) funnel.frame({ ...f, event: ev }); actDraws = tools.act.frame({ ...f, jobs }); } });
  Object.assign(last, { draws: actDraws, ...act.diagnostics(), jobs: jobs.length, hint: devilHint(d, me), devil: d && { u: d.u, pos: d.pos, reach: reachOf(d, [me.x, me.z], me.sitting), inside: crowdIn(d, people), party: DEVIL.party } });
  return last;
}
function camera(o, me, aspect, level = [0.68, 0.73]) {
  const flip = v => [v[0], -v[1], v[2]]; let eye, look, fov = 15;
  if (o.cam === 'top') { const r = o.zoom ?? 88, p = 47 * Math.PI / 180, d = CAM; look = [me.x, 1, me.z]; eye = [look[0] + d[0] * r * Math.cos(p), 1 + r * Math.sin(p), look[2] + d[1] * r * Math.cos(p)]; } // 遊戲平常的俯視
  else { fov = 44; const e = level; look = [me.x - e[0] * 8, 5.4, me.z - e[1] * 8]; eye = [me.x + e[0] * 13, 3.1, me.z + e[1] * 13]; }
  return { view: lookAt(flip(eye), flip(look)), proj: perspective(fov, aspect), eye };
}
const coat = createCoat(), sparks = createSparks(), last = { draws: 0 };
let reactions = createReactions(), shedList = [], coatAt = -Infinity;
function paint(o, tools = { wall, act }) {
  if (o.kind === 'devil') return paintDevil(o, tools);
  const now = o.now, W = world(o), me = W.people[0], C = camera(o, me, canvas.width / canvas.height), ev = sandEvent(E, now), air = ev && dustAir(ev, now, [me.x, me.z]), m = air?.amount ?? 0, inside = air?.inside ?? 0;
  if (o.fresh) { reactions = createReactions({ calm: o.calm }); sparks.clear(); } for (const x of W.msgs) reactions.push(x, now);
  const fog = { rgb: FOG.rgb.map((c, i) => mix(c, air?.fog.rgb[i] ?? 0, m)), near: mix(FOG.near, air?.fog.near ?? 0, m), far: mix(FOG.far, air?.fog.far ?? 0, m) }, back = o.cam === 'top' ? (o.zoom ?? 88) : 13; if (air) { fog.near = mix(fog.near, back + 3, inside); fog.far += (back + 3) * inside; } // 鏡頭離主角多遠，霧就往後推多遠：身邊幾格看得清楚（同 odin-gfx.mjs applyFog）
  const lit = { dir: SUN.dir, sun: SUN.sun.map((c, i) => c * (air ? mix(1, air.sun.dim, 0.75) * mix(1, air.sun.color[i], inside * 0.7) : 1)), sky: SUN.sky }, tone = [0, 1, 2].map(i => (air ? mix(1, air.sun.color[i] * 0.4 + 0.65, inside) : 1));
  if (now !== coatAt) { shedList = shedList.filter(s => now - s.at < 1000 && now >= s.at); shedList.push(...coat.step(W.people, now, p => dustAir(ev, now, [p.x, p.z])?.inside ?? 0)); coatAt = now; }
  for (const p of W.people) { p.pose = reactions.pose(p.id, now); p.coat = o.coat ?? coat.amount(p.id); }
  const spark = o.spark ? { at: now - 60, h: 77, a: W.people[0], b: W.people[1] } : ev ? sparks.step(TABLE, W.people, now, p => (dustAir(ev, now, [p.x, p.z])?.inside ?? 0) > 0.6) : null;
  const jobs = o.act === false ? [] : sandJobs({ table: TABLE, event: ev, now, hero: me, people: W.people, reactions, shed: o.shed ? [{ ...me, at: now - 180, amount: 0.9 }] : shedList, spark, lamps: scene.lamps, solid: scene.solid, calm: o.calm });
  const lamp = sandAfter(TABLE, now); let actDraws = 0;
  scene.paint({ view: C.view, proj: C.proj, fog, exposure: mix(1, air?.exposure ?? 1, 0.45), tone, inside: 0.96 * inside, light: lit, people: W.people, useDepth: o.depth !== false, effects: ({ depth }) => {
    const f = { now, level: o.level ?? 1, view: C.view, proj: C.proj, width: canvas.width, height: canvas.height, depth, light: lit, fog: { ...fog, rgb: fog.rgb.map(c => c * (mix(1, air?.exposure ?? 1, 0.45))) } };
    if (ev && o.wall !== false) tools.wall.frame({ ...f, event: ev, center: [me.x, me.z], ground: 0 }); actDraws = tools.act.frame({ ...f, jobs });
  } });
  Object.assign(last, { draws: actDraws, jobs: jobs.length, ...act.diagnostics(), hint: sandHint(TABLE, [me.x, me.z], now, shelterOf(me, W.people, TABLE.dir, scene.solid)), omen: omenOf(TABLE, [me.x, me.z], now), lamp, inside });
  return last;
}
const size = () => { const w = Math.round(innerWidth * DPR), h = Math.round(innerHeight * DPR); if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; } };

const momentsOf = kind => (kind === 'devil' ? DM : MOMENTS);
// ---- 給測試與截圖用
const full = o => ({ ...state, fresh: true, ...o, now: o.now ?? momentsOf(o.kind ?? state.kind)[o.at ?? state.at] + (o.ms ?? 0) });
const read = () => { const b = new Uint8Array(canvas.width * canvas.height * 4); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, scene.target(canvas.width, canvas.height).fb); gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, b); return b; };
let counter = null;
window.lab = {
  shot(o) { size(); return { ...paint(full(o)) }; },
  // 有互動 vs 沒有：差幾個像素、錯誤、每個像素平均多算幾次
  probe(o) {
    size(); while (gl.getError()); const p = full(o); paint({ ...p, act: false }); const plain = read(), r = { ...paint(p) }, now = read(); let changed = 0; for (let i = 0; i < now.length; i += 4) if (Math.abs(now[i] - plain[i]) + Math.abs(now[i + 1] - plain[i + 1]) + Math.abs(now[i + 2] - plain[i + 2]) > 6) changed++;
    if (!counter) { const own = gl.shaderSource; gl.shaderSource = (s, text) => own.call(gl, s, text.includes('out vec4 o;') ? `${text.replace(/void main\(\)/, 'void unused()')}\nvoid main() { o = vec4(4.0 / 255.0); }` : text); counter = installAct({ gl, noise: scene.noise }); counter.prepare(); delete gl.shaderSource; }
    const add = gl.blendFuncSeparate; paint({ ...p, act: false }); const base = read(); let on = false; gl.blendFuncSeparate = (...a) => add.apply(gl, on ? [gl.ONE, gl.ONE, gl.ZERO, gl.ONE] : a);
    paint(p, { wall, act: { frame(f) { on = true; gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); const n = counter.frame(f); on = false; return n; } } }); gl.clearColor(0, 0, 0, 0); delete gl.blendFuncSeparate; const c = read(); let sum = 0; for (let i = 0; i < c.length; i += 4) sum += c[i] / 4; void base;
    return { ...r, changed: changed / (now.length / 4), overdraw: sum / (c.length / 4), glError: gl.getError() };
  },
};

// ---- 面板
const ui = document.getElementById('ui'), rows = [['種類', 'kind', [['sand', '沙塵暴'], ['devil', '塵捲風']]], ['時刻', 'at', [['far', '遠'], ['near', '近'], ['peak', '最強']]], ['人數', 'n', [[1, '1'], [6, '6'], [12, '12'], [24, '24']]], ['鏡頭', 'cam', [['top', '俯視'], ['level', '平視']]], ['自己', 'sit', [[false, '站著'], [true, '坐下']]], ['等級', 'level', [[1, '1'], [2, '2'], [3, '3'], [4, '4']]], ['動態', 'calm', [[false, '一般'], [true, '減少']]]];
let clock = momentsOf(state.kind)[state.at] ?? momentsOf(state.kind).far, before = performance.now(); const info = document.createElement('div'); info.id = 'info';
function panel() {
  ui.replaceChildren(); ui.classList.toggle('off', Q.get('ui') === '0');
  for (const [name, key, list] of rows) { const row = document.createElement('div'), tag = document.createElement('span'); row.className = 'row'; tag.textContent = name; row.append(tag); for (const [value, text] of list) { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.setAttribute('aria-pressed', String(state[key] === value)); b.onclick = () => { state[key] = value; if (key === 'at' || key === 'kind') clock = momentsOf(state.kind)[state.at] - 2500; if (key === 'calm') reactions = createReactions({ calm: value }); panel(); }; row.append(b); } ui.append(row); }
  ui.append(info);
}
function loop(t) { const dt = Math.min(100, t - before); before = t; clock += dt; size(); const r = paint({ ...state, now: clock }); info.textContent = `${state.kind === 'devil' ? (r.devil ? `進度 ${Math.round(r.devil.u * 100)}%` : '這一刻沒有') : `牆到 ${((HIT - clock) / 1000).toFixed(1)} 秒`}　${r.hint ?? ''}　${r.jobs} 件、${r.draws} 次繪製`; if (state.play) requestAnimationFrame(loop); }
panel(); size(); if (state.play) requestAnimationFrame(loop); else window.lab.shot({}); window.lab.ready = true;
