// G8L-211 流星雨互動：火流星飛過，整座城被照亮一秒多、所有影子掃過地面；一分半後才聽到遠方一聲悶響。抬頭停 8 秒、離開燈光，暗的星星才浮出來。
// 只有畫面，不推人、不請求、沒有計時器。每一顆的時刻、方位都由事件編號與 phases 算，全服同一顆、同一刻。依據見 docs/g211/sky-interact/meteors.md。
import { MAX_PEOPLE, clamp01, createEye, createPainter, createStars, createTick, facing, facingUp, mix, reactions, skyDir, smooth, unit, unitOf } from './odin-sky-touch.mjs';

export const FIREBALL = Object.freeze({
  everyMs: 150e3, jitterMs: 50e3, firstMs: 60e3, // 每 150 秒一顆，前後晃 50 秒 → 兩顆至少隔 100 秒
  lifeMs: 1600, sweep: Object.freeze([120, 150]), low: 26, arch: 16, // 飛多久、橫過幾度、多高、中間再高幾度
  boomMs: 90e3, trailMs: 12e3, trailIn: 3, // 聲音晚多久、餘跡留多久、幾顆裡留一顆
  light: 0.8, eyeS: 8, up: 0.12, // 照亮地面最多多亮、眼睛適應幾秒、鏡頭朝上到多少才算抬頭（正弦）
});
const cache = { key: null, list: [] };
export function fireballs(event) { // 這一場的每一顆：{ id, at, from, sweep, trail }
  const { warn, clear } = event.phases, key = `${event.id}|${warn}|${clear}`; if (cache.key === key) return cache.list;
  const out = []; for (let k = 0; ; k++) {
    const at = warn + FIREBALL.firstMs + k * FIREBALL.everyMs + Math.floor(unit(event.id, k, 'at') * FIREBALL.jitterMs); if (at + FIREBALL.boomMs + 4000 > clear) break; // 悶響也要在這一場裡
    const way = unit(event.id, k, 'way') < 0.5 ? -1 : 1, sweep = way * mix(...FIREBALL.sweep, unit(event.id, k, 'far'));
    out.push({ id: `${event.id}f${k}`, at, from: (event.toward ?? 0) + (unit(event.id, k, 'az') - 0.5) * 30 - sweep / 2, sweep, trail: Math.floor(unit(event.id, k, 'trail') * FIREBALL.trailIn) === 0 });
  }
  cache.key = key; cache.list = out; return out;
}
export const pathAt = (f, u) => skyDir(FIREBALL.low + FIREBALL.arch * Math.sin(Math.PI * clamp01(u)), f.from + f.sweep * u); // u：飛到哪裡 0～1
// 多亮：越飛越亮，八成處爆開一次，然後馬上沒了（一次亮、一次暗，不連閃）
export const shineAt = u => (u <= 0 || u >= 1 ? 0 : smooth(0, 0.34, u) * (0.5 + 0.5 * smooth(0.45, 0.8, u)) * smooth(1, 0.86, u));

// i：{ ms, event, hero: { x, z }, people, view, lamp 主角離燈多近 0～1, level, reduced }
export function createMeteor() {
  const eye = createEye({ need: FIREBALL.eyeS }), tick = createTick(); let held = null;
  return { clear() { eye.clear(); tick.clear(); held = null; },
    step(i) {
      const { event: e, ms } = i; if (!e || ms < e.phases.warn || ms >= e.phases.clear) { this.clear(); return null; }
      if (held !== e.id) { this.clear(); held = e.id; }
      const { from: last, dt } = tick.step(ms), all = fireballs(e), now = all.find(f => ms >= f.at && ms < f.at + FIREBALL.lifeMs) ?? null, u = now ? (ms - now.at) / FIREBALL.lifeMs : 0, shine = shineAt(u);
      const old = all.find(f => f.trail && ms >= f.at + FIREBALL.lifeMs * 0.5 && ms < f.at + FIREBALL.trailMs) ?? null, dark = eye.step(dt, -facing(i.view)[1] > FIREBALL.up, i.lamp ?? 0), k = shine * (i.reduced ? 0.5 : 1);
      const reacts = [], people = (i.people ?? []).slice(0, MAX_PEOPLE); for (const f of all) if (ms >= f.at && ms < f.at + 4000) reacts.push(...reactions(people, f.id, f.at + 200, 900, last, ms, 'look'));
      return { ms, fireball: now, u, shine: i.level < 4 ? shine : 0, eye: i.level < 4 ? dark : 0, dim: 0.4 + 0.6 * dark, // dim：平常那些暗流星看得到幾成
        light: k > 0 && i.level < 4 ? { dir: pathAt(now, i.reduced ? 0.5 : u), color: [0.82, 1, 0.94], k: k * FIREBALL.light } : null, // 減少動態：影子不掃，亮度一半
        trail: old && i.level < 4 ? { of: old, age: (ms - old.at) / FIREBALL.trailMs } : null,
        booms: all.filter(f => f.at + FIREBALL.boomMs > last && f.at + FIREBALL.boomMs <= ms).map(f => ({ id: f.id, gain: 0.35 + 0.3 * unit(f.id, 'boom') })), reacts, level: i.level };
    } };
}
const SEG = 32;
const STREAK_VS = `uniform mat4 uView, uProj; uniform vec4 uPath[${SEG + 1}]; uniform vec2 uWide; out vec2 vAt; out float vGlow; // uPath：這一點的方向、多亮
void main() { int i = gl_VertexID >> 1; float side = float(gl_VertexID & 1) * 2.0 - 1.0; mat3 V = mat3(uView); vec4 a = uProj * vec4(V * uPath[max(i - 1, 0)].xyz, 1.0), b = uProj * vec4(V * uPath[min(i + 1, ${SEG})].xyz, 1.0), p = uProj * vec4(V * uPath[i].xyz, 1.0);
  if (p.w < 0.05 || a.w < 0.05 || b.w < 0.05) { gl_Position = vec4(2, 2, 2, 1); vAt = vec2(0); vGlow = 0.0; return; }
  vec2 t = (b.xy / b.w - a.xy / a.w) * vec2(uWide.y, 1.0); t = t / max(length(t), 1e-5); vec2 n = vec2(-t.y, t.x) * side * uWide.x; vAt = vec2(side, float(i) / ${SEG}.0); vGlow = uPath[i].w; gl_Position = vec4((p.xy / p.w + n / vec2(uWide.y, 1.0)) * p.w, p.w * 0.99998, p.w); }`;
const STREAK_FS = 'in vec2 vAt; in float vGlow; out vec4 color; uniform vec3 uTint; uniform float uCore;\nvoid main() { float d = abs(vAt.x), body = exp(-d * d * 7.0) * (1.0 - d), core = exp(-d * d * 60.0) * uCore; color = vec4((uTint * body * 0.8 + vec3(1.0) * core) * vGlow, 1.0); }';
const HEAD_VS = 'uniform mat4 uView, uProj; uniform vec4 uAt; void main() { vec4 p = uProj * vec4(mat3(uView) * uAt.xyz, 1.0); gl_Position = p.w > 0.0 ? vec4(p.xy, p.w * 0.99998, p.w) : vec4(2, 2, 2, 1); gl_PointSize = uAt.w; }';
const HEAD_FS = 'out vec4 color; uniform vec3 uTint; void main() { float r = length(gl_PointCoord - 0.5) * 2.0; if (r > 1.0) discard; float g = (1.0 - r) * (1.0 - r); color = vec4(uTint * g * 0.7 + vec3(1.0) * (1.0 - smoothstep(0.05, 0.16, r)), 1.0); }';
export function installMeteor(kit) {
  const { gl } = kit, logic = createMeteor(), stars = createStars(kit), streak = createPainter(kit, STREAK_VS, STREAK_FS, ['uView', 'uProj', 'uPath', 'uWide', 'uTint', 'uCore']), head = createPainter(kit, HEAD_VS, HEAD_FS, ['uView', 'uProj', 'uAt', 'uTint']), path = new Float32Array((SEG + 1) * 4);
  const line = (view, proj, wide, tint, core) => streak.draw([gl.ONE, gl.ONE], true, loc => { gl.uniformMatrix4fv(loc.uView, false, view); gl.uniformMatrix4fv(loc.uProj, false, proj); gl.uniform4fv(loc.uPath, path); gl.uniform2f(loc.uWide, wide, proj[5] / proj[0]); gl.uniform3f(loc.uTint, ...tint); gl.uniform1f(loc.uCore, core); gl.drawArrays(gl.TRIANGLE_STRIP, 0, (SEG + 1) * 2); });
  return { step(i) { const o = logic.step(i); if (o && i.level < 4) { stars.warm(); streak.warm(); head.warm(); } return o; }, // 事件一開始就先編好
     clear: () => logic.clear(),
    sky(o, view, proj) { // 角色畫完之後（有深度測試，地形和房子擋得住）；鏡頭朝下看不到天空＝不畫
      if (!o || facingUp(view, proj) <= 0) return 0; let n = stars.draw(view, proj, 0.75 * o.eye, 0, o.level > 2 ? 0.5 : 1);
      if (o.trail) { const { of: f, age } = o.trail, k = 0.5 * smooth(0, 0.12, age) * (1 - smooth(0.25, 1, age)); // 餘跡：慢慢被高空的風吹彎、散開
        for (let i = 0; i <= SEG; i++) { const u = i / SEG, d = pathAt(f, 0.3 + 0.55 * u), t = smooth(0, 8, i & 7), w = (mix(unit(f.id, 'wind', i >> 3), unit(f.id, 'wind', (i >> 3) + 1), t) - 0.5) * age * 0.2; path.set(unitOf([d[0], d[1] + w, d[2]]), i * 4); path[i * 4 + 3] = k * Math.sin(Math.PI * u) ** 0.6; } n += line(view, proj, 0.018 + 0.04 * age, [0.5, 0.8, 0.72], 0); }
      if (o.shine > 0.01) { const f = o.fireball; for (let i = 0; i <= SEG; i++) { const back = 1 - i / SEG; path.set(pathAt(f, Math.max(0, o.u - back * 0.24)), i * 4); path[i * 4 + 3] = o.shine * (1 - back) ** 1.6; }
        n += line(view, proj, 0.022, [0.42, 0.95, 0.72], 0.9); n += head.draw([gl.ONE, gl.ONE], true, loc => { gl.uniformMatrix4fv(loc.uView, false, view); gl.uniformMatrix4fv(loc.uProj, false, proj); gl.uniform4f(loc.uAt, ...pathAt(f, o.u), gl.drawingBufferHeight * (0.05 + 0.12 * o.shine)); gl.uniform3f(loc.uTint, 0.62 * o.shine, 0.95 * o.shine, 0.85 * o.shine); gl.drawArrays(gl.POINTS, 0, 1); }); }
      return n;
    },
    free() { stars.free(); streak.free(); head.free(); logic.clear(); }, lost() { stars.lost(); streak.lost(); head.lost(); }, diagnostics: () => ({ ready: !stars.busy && !streak.busy && !head.busy, stars: stars.draws, streak: streak.draws, head: head.draws }) };
}
