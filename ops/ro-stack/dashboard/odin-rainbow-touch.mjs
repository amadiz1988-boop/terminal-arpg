// G8L-211 彩虹互動：背對太陽才看得到，怎麼走都追不到；雨剛停的水窪裡也映著一段，踩下去碎開、過一會兒再聚回來。
// 只有畫面，不推人、不請求、沒有計時器；時刻由事件的 phases 算，每人同一刻，但每個人看到的是自己那一道（圓心永遠在自己頭的影子那邊）。依據見 docs/g211/sky-interact/rainbow.md。
import { HASH_GLSL, MAX_PEOPLE, clamp01, createPatches, createTick, facing, reactions, smooth, unit } from './odin-sky-touch.mjs';

export const BOW = Object.freeze({
  comeMs: 60e3, doubleMs: 90e3, softMs: 8e3, // 幾秒內浮出來、雙虹多久、雙虹淡入淡出
  pools: 8, stride: 0.7, ripples: 12, rippleMs: 2200, // 最多映幾個水窪、走幾格踩一下、同時幾個水圈、多久聚回來
  find: Object.freeze([75, 25]), // 鏡頭離「背對太陽」差幾度開始看得到、幾度內算找到
});
export function bowClock(event, ms) { // strength 給 odin-sky-wonders.mjs；double 第二道、wipe 從一端擦掉多少、side 從哪一端開始
  const p = event.phases, h = unit(event.id, 'double'), from = p.peak + (p.fade - p.peak - BOW.doubleMs) * (0.25 + 0.5 * h), to = from + BOW.doubleMs;
  return { strength: smooth(p.warn, p.warn + BOW.comeMs, ms) * (0.55 + 0.45 * smooth(p.warn, p.peak, ms)), double: smooth(from, from + BOW.softMs, ms) * smooth(to, to - BOW.softMs, ms), wipe: clamp01((ms - p.fade) / (p.clear - p.fade)) * 1.15, side: unit(event.id, 'side') < 0.5 ? -1 : 1, from, to };
}
export function aimOf(view, sun) { // 0 面向太陽、1 正對虹的中央
  const f = facing(view), n = Math.hypot(f[0], f[2]) * Math.hypot(sun[0], sun[2]); if (n < 1e-6) return 0;
  return smooth(BOW.find[0], BOW.find[1], Math.acos(Math.min(1, Math.max(-1, -(f[0] * sun[0] + f[2] * sun[2]) / n))) * 180 / Math.PI);
}
// i：{ ms, event, hero: { x, z }, people: [{ id, x, z }], view, sun, pools: [[x, z, 半徑]], level, reduced }
export function createRainbow() {
  const tick = createTick(), feet = new Map(); let held = null, ripples = [], found = false;
  return { clear() { tick.clear(); feet.clear(); held = null; ripples = []; found = false; },
    step(i) {
      const { event: e, ms, hero } = i; if (!e || ms < e.phases.warn || ms >= e.phases.clear) { this.clear(); return null; }
      if (held !== e.id) { this.clear(); held = e.id; }
      const { from: last } = tick.step(ms), c = bowClock(e, ms), people = (i.people ?? []).slice(0, MAX_PEOPLE), full = i.level < 4, low = smooth(41, 36, Math.asin(-i.sun[1]) * 180 / Math.PI), aim = aimOf(i.view, i.sun);
      const pools = full ? [...i.pools ?? []].sort((a, b) => Math.hypot(a[0] - hero.x, a[1] - hero.z) - Math.hypot(b[0] - hero.x, b[1] - hero.z)).slice(0, i.level > 2 ? BOW.pools / 2 : BOW.pools).map(p => [p[0], p[1], p[2], 0]) : [];
      ripples = ripples.filter(r => ms - r.at < BOW.rippleMs && ms >= r.at);
      for (const p of people) { const was = feet.get(p.id); if (was && Math.hypot(p.x - was[0], p.z - was[1]) < BOW.stride) continue; feet.set(p.id, [p.x, p.z]); if (!was || Math.hypot(p.x - was[0], p.z - was[1]) > 4) continue; // 剛看到、瞬移：不算踩
        if (pools.some(q => Math.hypot(p.x - q[0], p.z - q[1]) < q[2])) { ripples.push({ x: p.x, z: p.z, at: ms }); if (ripples.length > BOW.ripples) ripples.shift(); } }
      if (feet.size > 200) feet.clear();
      const now = !found && aim > 0.95 && c.strength > 0.3; if (now) found = true;
      return { ms, ...c, strength: c.strength * low, aim, found: now, pools: low > 0 && c.wipe < 1.1 ? pools : [], ripples, reduced: Boolean(i.reduced), sun: i.sun, hero, reacts: reactions(people, `${e.id}two`, c.from + BOW.softMs / 2, 2500, last, ms, 'look') };
    } };
}
// 水窪裡的虹：看到水面 → 反射出去的方向離「背對太陽」幾度，42 度那一圈就是虹。俯視時反射方向太高，照實算永遠看不到 → 仰角壓成 LOW 倍（刻意和真實不同）
export const LOW = 0.5;
export const HUE_GLSL = 'vec3 hue(float t) { return clamp(vec3(smoothstep(0.25, 0.75, t), 1.0 - abs(t - 0.5) * 2.6, 1.0 - smoothstep(0.12, 0.62, t)), 0.0, 1.0); }';
const POOL_FS = `in vec3 vPos; in vec4 vIn; out vec4 color; uniform vec3 uEye, uAnti; uniform vec4 uBow; uniform vec3 uRipple[${BOW.ripples}]; uniform vec2 uTime; // uBow：主虹、副虹、擦掉多少、從哪一端；uRipple：水圈在哪、幾秒了
${HASH_GLSL}${HUE_GLSL}
float arc(float a, float lo, float wide, bool flip) { float t = (a - lo) / wide; return flip ? 1.0 - t : t; }
void main() {
  float shore = 1.0 - smoothstep(0.72, 1.0, length(vIn.xy) + 0.3 * (noise(vPos.xz * 1.6) - 0.5)); shore *= smoothstep(0.15, 0.6, vIn.w); if (shore <= 0.0) discard; // vIn.w：這一點的水窪多深（遊戲的水窪是雜訊算的，不是圓的）
  vec2 push = (vec2(noise(vPos.xz * 1.3 + uTime.x * 0.25), noise(vPos.zx * 1.3 - uTime.x * 0.22)) - 0.5) * 0.014 * uTime.y; float broken = 0.0, foam = 0.0;
  for (int i = 0; i < ${BOW.ripples}; i++) { if (uRipple[i].z < 0.0) continue; vec2 d = vPos.xz - uRipple[i].xy; float r = length(d), t = uRipple[i].z, near = exp(-r * r * 0.55) * exp(-t * 1.9), ring = sin(r * 11.0 - t * 14.0) * exp(-abs(r - t * 1.1) * 2.4) * exp(-t * 1.5); push += d / max(r, 0.05) * ring * 0.10 * uTime.y; foam += max(0.0, ring); broken = max(broken, near); }
  push += (vec2(noise(vPos.xz * 2.6 + uTime.x * 1.6), noise(vPos.zx * 2.6 - uTime.x * 1.6)) - 0.5) * broken * 0.26 * uTime.y;
  vec3 e = normalize(vPos - uEye), n = normalize(vec3(push.x, -1.0, push.y)), d = reflect(e, n); d = normalize(vec3(d.x, d.y * ${LOW.toFixed(2)}, d.z));
  float a = degrees(acos(clamp(dot(d, uAnti), -1.0, 1.0))), side = dot(normalize(d - uAnti * dot(d, uAnti)), normalize(cross(uAnti, vec3(0, -1, 0)))) * uBow.w * 0.5 + 0.5, on = smoothstep(uBow.z - 0.12, uBow.z + 0.02, side + 0.02);
  float p = arc(a, 38.6, 5.2, false), s = arc(a, 49.5, 6.6, true); vec3 c = hue(p) * smoothstep(0.0, 0.18, p) * (1.0 - smoothstep(0.8, 1.0, p)) * uBow.x + hue(s) * smoothstep(0.0, 0.18, s) * (1.0 - smoothstep(0.8, 1.0, s)) * uBow.y * 0.45;
  color = vec4((mix(vec3(dot(c, vec3(0.333))), c, 0.48) * on * (1.0 - min(1.0, 1.25 * broken)) * 0.22 + vec3(0.62, 0.70, 0.78) * min(0.35, foam * 0.5) * uTime.y) * shore, 1.0); // 實拍的倒影是淡淡的
}`;
export function installRainbow(kit) {
  const { gl } = kit, logic = createRainbow(), water = createPatches(kit, kit.height, POOL_FS, ['uEye', 'uAnti', 'uBow', 'uRipple', 'uTime']), spots = new Float32Array(BOW.ripples * 3);
  return { step: i => logic.step(i), clear: () => logic.clear(),
    ground(o, view, proj) { // 地面（水窪）畫完、人物之前
      if (!o?.pools.length || !(o.strength > 0.01)) return 0; const eye = [0, 1, 2].map(r => -(view[r * 4] * view[12] + view[r * 4 + 1] * view[13] + view[r * 4 + 2] * view[14]));
      spots.fill(-1); o.ripples.forEach((r, i) => spots.set([r.x, r.z, (o.ms - r.at) / 1000], i * 3));
      return water.draw(kit.pool ? o.pools.map(p => [p[0], p[1], p[2], kit.pool]) : o.pools.map(p => [p[0], p[1], p[2], 1]), view, proj, [gl.ONE, gl.ONE], loc => { gl.uniform3f(loc.uEye, ...eye); gl.uniform3f(loc.uAnti, ...o.sun.map(v => -v)); gl.uniform4f(loc.uBow, o.strength, o.strength * o.double, o.wipe, o.side); gl.uniform3fv(loc.uRipple, spots); gl.uniform2f(loc.uTime, o.ms / 1000 % 3600, o.reduced ? 0.5 : 1); });
    },
    free() { water.free(); logic.clear(); }, lost: () => water.lost(), diagnostics: () => ({ ready: !water.busy, pools: water.draws }) };
}
