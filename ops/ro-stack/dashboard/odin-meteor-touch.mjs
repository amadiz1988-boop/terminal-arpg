// G8L-211 流星雨互動：火流星飛過，整座城被照亮一秒、人影跟著它轉；抬頭停 8 秒、離開燈光，暗的星星才浮出來。
// 只有畫面，不推人、不請求、沒有計時器。每一顆的時刻、方位都由事件編號與 phases 算，全服同一顆、同一刻。依據見 docs/g211/sky-interact/meteors.md。
import { MAX_PEOPLE, createEye, createPainter, createPatches, createStars, createTick, dot, facing, facingUp, mix, reactions, skyDir, smooth, unit, unitOf } from './odin-sky-touch.mjs';
import { RADIANT, curve, eyeAt, seat, seen, skyFrom } from './odin-meteor-shower.mjs';

export const FIREBALL = Object.freeze({
  everyMs: 150e3, jitterMs: 50e3, firstMs: 60e3, peakMs: 40e3, peakJitterMs: 12e3, // 每 150 秒一顆，前後晃 50 秒 → 兩顆至少隔 100 秒；高峰每 40 秒一顆（使用者 12/30：每分鐘 1～2 顆），至少隔 28 秒
  lifeMs: 2100, sweep: Object.freeze([32, 42]), end: Object.freeze([28, 38]), side: Object.freeze([-28, 2]), // 飛多久、劃過幾度、最後多高、最後落在觀賞方位的左邊幾度（輻射點在右上，所以往左下劃，影子才掃得開）。實錄雙子座 2022 0:26.5～0:27.6：每秒約 16 度
  peak: 0.78, tailMs: Object.freeze([140, 560]), wakeMs: 2000, // 在路程的哪裡最亮、尾巴亮的那一段與暗的那一段各多快淡掉、頭熄了以後線還看得到多久（實錄 0:27.6～0:28.0：約 0.4 秒淡掉）
  parts: 3, spread: 0.03, // 最亮時碎成幾塊、往兩旁散開多遠（弧度）
  boomMs: 90e3, trailMs: Object.freeze([1200, 3000]), trailIn: 3, trailFade: 1.2, trailAt: Object.freeze([0.60, 0.99]), // 聲音晚多久、餘跡平常留多久與特別久的那種、幾顆裡一顆特別久、幾秒淡成三分之一、在路程哪一段（實錄櫻島 2022-10-24 0:15～0:22：爆亮那一段留下白色、兩頭尖的亮痕，熄滅後 1 秒還是直的；之後會彎，我們在那之前就淡完）
  light: 0.8, eyeS: 8, up: 0.12, // 照亮地面最多多亮、眼睛適應幾秒、鏡頭朝上到多少才算抬頭（正弦）
  post: Object.freeze({ near: 13, most: 6, r: 3.5, reach: Object.freeze([0.45, 2.2]), dark: 0.6 }), // 燈柱的影子：主角幾格內、最多幾根、一塊多大、長度是高度的幾倍（最短、最長，同人影 odin-actor-shadow.mjs）、多濃
});
const cache = { key: null, list: [] }, RAD = Math.PI / 180;
// 這一場的每一顆：{ id, k, at, a, b, c, arc, trail }；這裡的路是從觀賞方位看過去的，真的畫在哪裡照每個人的畫面挑（createMeteor）。和小流星同一個輻射點（odin-sky-wonders.mjs RADIANT）：a＝起點方向、b＝和 a 垂直、往外走的方向，沿大圓走 arc 弧度；c＝和兩個都垂直、朝地面那一側（淺弧往這邊偏）
export function fireballs(event) {
  const { warn, clear } = event.phases, key = `${event.id}|${warn}|${clear}|${event.toward ?? 0}`; if (cache.key === key) return cache.list;
  const out = [], { peak, fade } = event.phases; for (let k = 0, t = warn + FIREBALL.firstMs; ; k++) {
    const busy = t >= peak && t < fade, at = t + Math.floor(unit(event.id, k, 'at') * (busy ? FIREBALL.peakJitterMs : FIREBALL.jitterMs)); if (at + FIREBALL.boomMs + 4000 > clear) break; // 悶響也要在這一場裡
    out.push({ id: `${event.id}f${k}`, k, at, ...pathOf(event, k, event.toward ?? 0), trail: Math.floor(unit(event.id, k, 'trail') * FIREBALL.trailIn) === 0 }); const to = t + FIREBALL.everyMs; t = busy ? t + FIREBALL.peakMs : t < peak && to > peak ? Math.max(t + FIREBALL.jitterMs + FIREBALL.peakMs - FIREBALL.peakJitterMs, peak) : to; // 高峰一到就換成密的
  }
  cache.key = key; cache.list = out; return out;
}
function pathOf(event, k, from) { // from：面向哪個方位
  const R = skyDir(RADIANT.elev, from + RADIANT.turn), end = skyDir(mix(...FIREBALL.end, unit(event.id, k, 'low')), from + mix(...FIREBALL.side, unit(event.id, k, 'az'))), c = dot(R, end), arc = Math.min(mix(...FIREBALL.sweep, unit(event.id, k, 'far')) * RAD, Math.acos(c) - 2 * RAD); // 不會從輻射點後面冒出來
  const back = unitOf(R.map((v, i) => v - end[i] * c)), a = end.map((v, i) => v * Math.cos(arc) + back[i] * Math.sin(arc)), q = dot(a, end), b = unitOf(end.map((v, i) => v - a[i] * q)), n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; // 從終點往輻射點退 arc
  return { a, b, c: n[1] < 0 ? n.map(v => -v) : n, arc };
}
export const pathAt = curve; // 一條淺弧，餘跡、碎塊也走這一條
// 多亮：前半段是一條細線、差不多亮，最後半秒急亮到最亮，然後暗下去（一次亮、一次暗，不連閃）。實錄櫻島 0:13.0～0:14.4
export const shineAt = u => (u <= 0 || u >= 1 ? 0 : smooth(0, 0.15, u) * (0.28 + 0.72 * smooth(0.45, FIREBALL.peak, u) ** 2) * smooth(1, FIREBALL.peak, u));
// 路上那一點現在多亮：u＝頭在哪（可以超過 1：頭熄了，線還在淡）、s＝那一點在哪。剛燒過的亮，之後先快後慢淡掉
export const wakeAt = (u, s) => { const age = (u - s) * FIREBALL.lifeMs, [fast, slow] = FIREBALL.tailMs; return age < 0 ? 0 : shineAt(s) * (0.6 * Math.exp(-age / fast) + 0.4 * Math.exp(-age / slow)); };

// i：{ ms, event, hero: { x, z }, people, view, lamp 主角離燈多近 0～1, level, reduced }
export function createMeteor() {
  const eye = createEye({ need: FIREBALL.eyeS }), tick = createTick(); let held = null, mine = [];
  // 這一顆在我的畫面裡從哪飛到哪：第一次輪到它那一格挑好，之後固定。sky：照亮地面、影子、居民看的方向用的那條天上的路；俯視看不到天空＝照鏡頭面向的方位
  const mySeat = (e, f, i) => { const had = mine.find(m => m.id === f.id); if (had) return had; const { view, proj } = i, heading = Math.atan2(-view[2], -view[10]) / RAD, up = i.open !== false && skyFrom(view, proj) !== null, at = seat(view, proj, { toward: e.toward ?? 0, arc: mix(...FIREBALL.sweep, unit(e.id, f.k, 'far')) * RAD, r: what => unit(e.id, f.k, what), far: i.far, sky: up }), m = { ...f, ...at, sky: up ? at : pathOf(e, f.k, heading) }; mine = [...mine.slice(-2), m]; return m; };
  return { clear() { eye.clear(); tick.clear(); held = null; mine = []; },
    step(i) {
      const { event: e, ms } = i; if (!e || ms < e.phases.warn || ms >= e.phases.clear) { this.clear(); return null; }
      if (held !== e.id) { this.clear(); held = e.id; }
      const { from: last, dt } = tick.step(ms), all = fireballs(e), at = all.find(f => ms >= f.at && ms < f.at + FIREBALL.lifeMs + FIREBALL.wakeMs), now = at ? mySeat(e, at, i) : null, u = now ? (ms - now.at) / FIREBALL.lifeMs : 0, shine = shineAt(u);
      const was = all.find(f => ms >= f.at + FIREBALL.lifeMs * FIREBALL.peak && ms < f.at + FIREBALL.lifeMs + FIREBALL.trailMs[f.trail ? 1 : 0]), old = was ? mySeat(e, was, i) : null, dark = eye.step(dt, -facing(i.view)[1] > FIREBALL.up, i.lamp ?? 0), k = shine * (i.reduced ? 0.5 : 1);
      const reacts = [], head = now && k > 0 && i.level < 4 ? pathAt(now.sky, i.reduced ? 0.5 : u) : null, people = (i.people ?? []).slice(0, MAX_PEOPLE); for (const f of all) if (ms >= f.at && ms < f.at + 4000) reacts.push(...reactions(people, f.id, f.at + 200, 900, last, ms, 'look'));
      return { ms, fireball: now, u, shine: i.level < 4 ? shine : 0, eye: i.level < 4 ? dark : 0, dim: 0.7 + 0.3 * dark, // dim：平常那些暗流星看得到幾成
        light: head ? { dir: head, color: [0.82, 1, 0.94], k: k * FIREBALL.light } : null, // 減少動態：影子不掃，亮度一半
        trail: old && i.level < 4 ? { of: old, age: (ms - old.at - FIREBALL.lifeMs * FIREBALL.peak) / 1000, k: 1 - smooth(0.6, 1, (ms - old.at - FIREBALL.lifeMs) / FIREBALL.trailMs[old.trail ? 1 : 0]) } : null,
        look: now ? pathAt(now.sky, FIREBALL.peak).filter((_, j) => j !== 1) : null, // 居民轉向哪裡看 [東, 北]
        posts: head ? (i.posts ?? []).filter(p => Math.hypot(p.x - i.hero.x, p.z - i.hero.z) < FIREBALL.post.near).slice(0, FIREBALL.post.most) : [], booms: all.filter(f => f.at + FIREBALL.boomMs > last && f.at + FIREBALL.boomMs <= ms).map(f => ({ id: f.id, gain: 0.35 + 0.3 * unit(f.id, 'boom') })), reacts, level: i.level };
    } };
}
const SEG = 32;
const STREAK_VS = `uniform mat4 uView, uProj; uniform vec4 uPath[${SEG + 1}]; uniform vec2 uWide; uniform float uEven; out vec2 vAt; out float vGlow; // uPath：這一點的方向、多亮
void main() { int i = gl_VertexID >> 1; float side = float(gl_VertexID & 1) * 2.0 - 1.0; mat3 V = mat3(uView); vec4 a = uProj * vec4(V * uPath[max(i - 1, 0)].xyz, 1.0), b = uProj * vec4(V * uPath[min(i + 1, ${SEG})].xyz, 1.0), p = uProj * vec4(V * uPath[i].xyz, 1.0);
  if (p.w < 0.05 || a.w < 0.05 || b.w < 0.05) { gl_Position = vec4(2, 2, 2, 1); vAt = vec2(0); vGlow = 0.0; return; }
  vec2 t = (b.xy / b.w - a.xy / a.w) * vec2(uWide.y, 1.0); t = t / max(length(t), 1e-5); float at = float(i) / ${SEG}.0; // 細長的尾巴、頭是一小滴、最前面收成尖的；餘跡（uEven＝1）兩頭都細、中間一樣寬
  float slim = mix((mix(0.12, 0.4, at) + 0.6 * smoothstep(0.80, 0.95, at)) * (1.0 - 0.92 * smoothstep(0.93, 1.0, at)), 0.35 + 0.65 * sin(3.1416 * at), uEven);
  vec2 n = vec2(-t.y, t.x) * side * uWide.x * slim; vAt = vec2(side, at); vGlow = uPath[i].w; gl_Position = vec4((p.xy / p.w + n / vec2(uWide.y, 1.0)) * p.w, p.w * 0.99998, p.w); }`;
const STREAK_FS = 'in vec2 vAt; in float vGlow; out vec4 color; uniform vec3 uTint; uniform float uCore;\nvoid main() { float d = abs(vAt.x), body = exp(-d * d * 7.0) * (1.0 - d), core = exp(-d * d * 40.0) * uCore * vAt.y; color = vec4((uTint * body * 0.75 + vec3(1.0, 0.99, 0.95) * core) * vGlow, 1.0); }';
const HEAD_VS = 'uniform mat4 uView, uProj; uniform vec4 uAt; void main() { vec4 p = uProj * vec4(mat3(uView) * uAt.xyz, 1.0); gl_Position = p.w > 0.0 ? vec4(p.xy, p.w * 0.99998, p.w) : vec4(2, 2, 2, 1); gl_PointSize = uAt.w; }';
const HEAD_FS = 'out vec4 color; uniform vec3 uTint; void main() { float r = length(gl_PointCoord - 0.5) * 2.0; if (r > 1.0) discard; float g = (1.0 - r) * (1.0 - r); color = vec4(uTint * g * g, 1.0); }'; // 只有最亮那一下空氣被照亮的淡淡一圈，沒有圓球
// 燈柱的影子：以柱腳為中心一塊貼地，往背光的方向倒；離柱腳多遠＝柱子多高的地方，寬度查那一段的輪廓
const POST_FS = `in vec4 vIn; out vec4 color; uniform vec3 uWay; uniform float uDark; uniform float uShape[${FIREBALL.post.most * 9}]; // uWay：影子往哪倒、每 1 格高投多遠；uShape：每根 8 段半寬＋高度
void main() { int k = int(vIn.w + 0.5) * 9; vec2 p = vIn.xy * vIn.z; float run = dot(p, uWay.xy) / uWay.z, off = abs(p.x * uWay.y - p.y * uWay.x), high = uShape[k + 8], a = clamp(run / high * 8.0 - 0.5, 0.0, 7.0); int i = int(a);
  float wide = mix(uShape[k + i], uShape[k + min(i + 1, 7)], a - float(i)), soft = 0.03 + 0.035 * max(run, 0.0), in_ = (1.0 - smoothstep(wide - soft, wide + soft, off)) * step(0.001, wide) * smoothstep(-0.05, 0.1, run) * (1.0 - smoothstep(high - 0.2, high + 0.1, run)) * (1.0 - smoothstep(0.8, 1.0, length(vIn.xy)));
  color = vec4(vec3(1.0 - uDark * in_), 1.0); }`;
export function installMeteor(kit) {
  const { gl } = kit, logic = createMeteor(), stars = createStars(kit), streak = createPainter(kit, STREAK_VS, STREAK_FS, ['uView', 'uProj', 'uPath', 'uWide', 'uEven', 'uTint', 'uCore']), head = createPainter(kit, HEAD_VS, HEAD_FS, ['uView', 'uProj', 'uAt', 'uTint']), path = new Float32Array((SEG + 1) * 4);
  const posts = createPatches(kit, kit.height, POST_FS, ['uWay', 'uShape', 'uDark']), shape = new Float32Array(FIREBALL.post.most * 9);
  const line = (view, proj, wide, tint, core, even = 0, over = false) => streak.draw([gl.ONE, gl.ONE], !over, loc => { gl.uniformMatrix4fv(loc.uView, false, view); gl.uniformMatrix4fv(loc.uProj, false, proj); gl.uniform4fv(loc.uPath, path); gl.uniform2f(loc.uWide, wide, proj[5] / proj[0]); gl.uniform1f(loc.uEven, even); gl.uniform3f(loc.uTint, ...tint); gl.uniform1f(loc.uCore, core); gl.drawArrays(gl.TRIANGLE_STRIP, 0, (SEG + 1) * 2); });
  const put = (i, d, glow) => { path[i * 4] = d[0]; path[i * 4 + 1] = d[1]; path[i * 4 + 2] = d[2]; path[i * 4 + 3] = glow; };
  return { step: i => logic.step(i), clear: () => logic.clear(),
    ground(o, view, proj) { // 地面之後、人物之前：燈柱的影子和人影一起掃
      if (!o?.light || !o.posts.length) return 0; const { dir, k } = o.light, P = FIREBALL.post, flat = Math.hypot(dir[0], dir[2]) || 1, long = Math.min(P.reach[1], Math.max(P.reach[0], flat / Math.max(0.05, -dir[1])));
      return posts.draw(o.posts.map((p, i) => { shape.set(p.wide, i * 9); shape[i * 9 + 8] = p.high; return [p.x, p.z, P.r, i]; }), view, proj, [gl.ZERO, gl.SRC_COLOR], loc => { gl.uniform3f(loc.uWay, -dir[0] / flat, -dir[2] / flat, long); gl.uniform1fv(loc.uShape, shape); gl.uniform1f(loc.uDark, P.dark * Math.min(1, k / FIREBALL.light)); });
    },
    sky(o, view, proj) { // 角色畫完之後（天上的有深度測試，地形和房子擋得住；俯視的那種在人和地面的上空）；鏡頭朝下看不到天空＝不畫星星
      if (!o) return 0; const up = facingUp(view, proj) > 0, eye = eyeAt(view), pathAt = (f, u) => seen(f, curve(f, u), eye); let n = up ? stars.draw(view, proj, 0.75 * o.eye, 0, o.level > 2 ? 0.5 : 1) : 0;
      if (o.trail && (up || o.trail.of.over)) { const { of: f, age, k: last } = o.trail, [a, b] = FIREBALL.trailAt, k = 0.85 * smooth(0, 0.35, age) * Math.exp(-age / FIREBALL.trailFade) * last; // 餘跡：疊在飛過的那條弧上，中間亮、兩頭細而淡，原地淡掉
        for (let i = 0; i <= SEG; i++) { const u = i / SEG; put(i, pathAt(f, Math.min(o.u, mix(a, b, u))), k * Math.sin(Math.PI * u) ** 0.8); } n += line(view, proj, 0.011 + 0.0008 * age, [0.72, 0.86, 0.92], 0.8 * Math.exp(-age / 1.5), 1, f.over); }
      const f = o.level < 4 && (up || o.fireball?.over) ? o.fireball : null; if (f) {
        const u = o.u, tip = Math.min(1, u), back = Math.min(tip, FIREBALL.wakeMs / FIREBALL.lifeMs * 0.8), P = FIREBALL.peak; // 前面的點排得密：尖端才利
        for (let i = 0; i <= SEG; i++) { const s = tip - back * (1 - i / SEG) ** 1.7; put(i, pathAt(f, s), wakeAt(u, s) * 1.5); } n += line(view, proj, 0.018, [0.28, 1.0, 0.48], 1.3, 0, f.over);
        const flash = shineAt(u) ** 3; if (flash > 0.05) n += head.draw([gl.ONE, gl.ONE], !f.over, loc => { gl.uniformMatrix4fv(loc.uView, false, view); gl.uniformMatrix4fv(loc.uProj, false, proj); gl.uniform4f(loc.uAt, ...pathAt(f, u), gl.drawingBufferHeight * 0.3); gl.uniform3f(loc.uTint, 0.17 * flash, 0.36 * flash, 0.39 * flash); gl.drawArrays(gl.POINTS, 0, 1); });
        const t = (u - P) / (1.12 - P); if (t > 0 && t < 1) for (let j = 0; j < FIREBALL.parts; j++) { // 碎塊：順著原路往前、比頭慢、往兩旁散，各拖一小截
          const r = unit(f.id, 'part', j), fly = 0.45 + 0.75 * r, side = ((j + 0.5) / FIREBALL.parts - 0.5 + (r - 0.5) * 0.3) * 2 * FIREBALL.spread * (f.over ? f.lens : 1), c = f.c, glow = (1 - t) ** 1.5 * smooth(0, 0.12, t) * (0.7 + 0.3 * r);
          for (let i = 0; i <= SEG; i++) { const q = Math.max(0, t - 0.3 * (1 - i / SEG)), d = pathAt(f, P + (1.12 - P) * fly * q); put(i, unitOf([d[0] + c[0] * side * q, d[1] + c[1] * side * q, d[2] + c[2] * side * q]), glow * (i / SEG) ** 1.5); } n += line(view, proj, 0.009, [0.95, 0.80, 0.55], 1.1, 0, f.over); }
      }
      return n;
    },
    free() { stars.free(); streak.free(); head.free(); posts.free(); logic.clear(); }, lost() { stars.lost(); streak.lost(); head.lost(); posts.lost(); }, diagnostics: () => ({ ready: !stars.busy && !streak.busy && !head.busy, stars: stars.draws, streak: streak.draws, head: head.draws, shadows: posts.draws }) };
}
