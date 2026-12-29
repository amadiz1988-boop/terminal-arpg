// G8L-211 日蝕互動：全食前直視太陽，畫面刺白、留五秒殘影；全食那一刻才能抬頭看。只有畫面，不推人、不請求、沒有計時器。
// 時刻全部由事件資料的 phases 算（每人同一秒）：慢慢遮到剩一彎 → 最後 45 秒忽然黑 → 全黑 3 分鐘 → 15 秒內刺眼。依據見 docs/g211/sky-interact/eclipse.md。
// 俯視也看得到：樹下的光斑變成月牙、全食前後 20 秒地上很淡的條紋、全食時影子消失、街上的人同一秒抬頭與歡呼。
import { FLASH_GAP, HASH_GLSL, angleTo, clamp01, createPainter, createPatches, createTick, facing, mix, project, reactions, smooth } from './odin-sky-touch.mjs';
import { CRESCENT, ECLIPSE_IN, ECLIPSE_OUT, eclipseAt, totalUntil } from './odin-weather-events.mjs';

export const ECLIPSE = Object.freeze({
  stare: Object.freeze([9, 16]), rise: 0.35, fall: 3, imageMs: 5000, soft: 0.3, // 離太陽幾度內算直視、刺白一秒上升多少（慢慢亮起來，約兩秒半，不是一瞬間）、移開一秒退多少、殘影留多久；soft：到這裡以上算強光，兩次之間隔 FLASH_GAP
  bandMs: 20e3, band: 0.03, bandR: 15, trees: 6, // 條紋在全食前後多久、明暗差、多大一塊；最多幾棵樹下有光斑
  goneMs: 4e3, // 影子在全黑前後幾秒內淡掉、回來
  lookMs: 30e3, spread: 1600, // 全食前多久居民開始抬頭、大家的反應前後差多少
});
const MOON = 1.045; // 月亮比太陽大一點（同 odin-sky-wonders.mjs，strength 可以直接交給它畫）
export const FULL = 1 - (MOON - 1) / (1 + MOON); // strength 到這裡剛好全遮
export function coveredOf(strength) { // strength → 太陽被遮住的面積
  const s = clamp01(strength), d = (1 + MOON) * (1 - s); if (s <= 0) return 0; if (d <= MOON - 1 + 1e-9) return 1;
  const a = Math.acos(clamp01((d * d + 1 - MOON * MOON) / (2 * d) * 0.5 + 0.5) * 2 - 1), b = Math.acos(clamp01((d * d + MOON * MOON - 1) / (2 * d * MOON) * 0.5 + 0.5) * 2 - 1);
  return clamp01((a + MOON * MOON * b - 0.5 * Math.sqrt(Math.max(0, (-d + 1 + MOON) * (d + 1 - MOON) * (d - 1 + MOON) * (d + 1 + MOON)))) / Math.PI);
}
// 這一刻遮了多少。from、to：全黑的起訖
export function eclipseClock(event, ms) {
  const p = event.phases, end = totalUntil(event), late = (1 - FULL) / (1 - CRESCENT), from = p.peak - ECLIPSE_IN * late, to = end + ECLIPSE_OUT * late; // 月亮比太陽大一點，所以正中央之前就全遮了
  const strength = eclipseAt(p, ms), total = ms >= from && ms <= to;
  return { strength, leaving: ms > end, covered: total ? 1 : Math.min(0.9999, coveredOf(strength)), total, from, to };
}
// 地上的影子還剩幾成：快全遮時淡一點，全黑時完全沒有
export const shadowOf = (c, ms) => (1 - 0.35 * smooth(0.97, 1, c.covered)) * (c.total ? 0 : smooth(0, ECLIPSE.goneMs, Math.max(c.from - ms, ms - c.to)));
// 太陽、月亮兩個圓心的差（太陽半徑 1）；和 odin-sky-wonders.mjs eclipseState 同一個方向
export const moonAt = (strength, leaving) => { const d = (leaving ? -1 : 1) * (1 + MOON) * (1 - strength); return [d * 0.94, d * 0.34]; };

// 看太陽的後果：glow 刺白、burn 殘影、at 殘影印在畫面哪裡（印在眼睛上，轉鏡頭也不會離開）
export function createGlare() {
  let glow = 0, burn = 0, at = [0, 0], rest = Infinity; // rest：上一次強光退掉幾秒了
  return { get state() { return { glow, burn, at }; }, clear() { glow = burn = 0; rest = Infinity; },
    step(dt, off, spot, covered, total, most = 1) {
      const S = ECLIPSE.soft, full = spot && !total ? smooth(ECLIPSE.stare[1], ECLIPSE.stare[0], off) * (0.62 + 0.38 * (1 - covered)) * most : 0, look = glow <= S && rest * 1000 < FLASH_GAP ? Math.min(full, S) : full; // 剩一彎也一樣刺眼；剛閃過，來回轉鏡頭也不會馬上再閃一次
      glow = look > glow ? Math.min(look, glow + dt * ECLIPSE.rise) : Math.max(look, glow - dt * ECLIPSE.fall);
      rest = glow > S ? 0 : rest + dt; if (look > 0.05 && glow >= burn) { burn = glow; at = spot; } else burn = Math.max(0, burn - dt * 1000 / ECLIPSE.imageMs);
      return { glow, burn, at };
    } };
}
// 光斑落在樹蔭裡，不在樹幹旁：沿太陽光的方向偏過去（太陽低時最多 9 格）
export const shadeOf = ([x, z, r, crown = 3.4], sun) => { const k = Math.min(9 / Math.max(1e-3, Math.hypot(sun[0], sun[2])), crown / Math.max(0.1, -sun[1])); return [x - sun[0] * k, z - sun[2] * k, r]; };
const near = (list, me, n) => [...list ?? []].sort((a, b) => (a[0] - me.x) ** 2 + (a[1] - me.z) ** 2 - (b[0] - me.x) ** 2 - (b[1] - me.z) ** 2).slice(0, n);
// 不碰顯示卡的部分。i：{ ms, event, hero: { x, z }, people: [{ id, x, z }], view, proj, sun（太陽方向）, trees: [[x, z, 樹冠半徑, 樹冠離地（省略 3.4）]], level 1～4, reduced }
export function createEclipse() {
  const glare = createGlare(), tick = createTick(); let held = null, centre = null;
  return { clear() { glare.clear(); tick.clear(); held = centre = null; },
    step(i) {
      const { event: e, ms } = i; if (!e || ms < e.phases.warn || ms >= e.phases.clear) { this.clear(); return null; }
      if (held !== e.id) { this.clear(); held = e.id; }
      const { from: last, dt } = tick.step(ms), c = eclipseClock(e, ms), look = facing(i.view), eye = glare.step(dt, angleTo(look, i.sun), project(i.view, i.proj, i.sun), c.covered, c.total, i.reduced ? 0.5 : 1), full = i.level < 4;
      const edge = Math.min(Math.abs(ms - c.from), Math.abs(ms - c.to)), band = c.total || i.reduced ? 0 : ECLIPSE.band * smooth(ECLIPSE.bandMs, ECLIPSE.bandMs * 0.4, edge);
      if (band > 0 && (!centre || Math.hypot(centre[0] - i.hero.x, centre[1] - i.hero.z) > 4)) centre = [Math.round(i.hero.x), Math.round(i.hero.z)]; // 條紋那一塊跟著人，走遠 4 格才搬
      const trees = c.total || !full ? [] : near(i.trees, i.hero, i.level > 2 ? ECLIPSE.trees / 2 : ECLIPSE.trees);
      const patches = [...trees.map(t => [...shadeOf(t, i.sun), 0]), ...(band > 0 && full ? [[...centre, ECLIPSE.bandR, 1]] : [])];
      return { ms, ...c, glow: full ? eye.glow : 0, burn: full ? eye.burn : 0, burnAt: eye.at, sunAt: project(i.view, i.proj, i.sun), band, patches,
        shadow: shadowOf(c, ms), crisp: smooth(0.6, 0.99, c.covered), // 影子：全食時沒有，快全食時邊緣很銳利
        quiet: smooth(0.9, 1, c.covered), // 鳥聲退、蟋蟀起
        reacts: [...reactions(i.people, `${e.id}up`, c.from - ECLIPSE.lookMs, 12e3, last, ms, 'look'), ...reactions(i.people, `${e.id}in`, c.from, ECLIPSE.spread, last, ms, 'cheer'), ...reactions(i.people, `${e.id}out`, c.to, ECLIPSE.spread, last, ms, 'cheer')] };
    } };
}

const GROUND_FS = `in vec3 vPos; in vec4 vIn; out vec4 color; uniform vec4 uMoon; uniform vec3 uGlow; // uMoon：月亮圓心（太陽半徑 1）、月亮半徑、秒；uGlow：光斑多亮、條紋多亮、光斑多大
${HASH_GLSL}
void main() {
  float edge = 1.0 - smoothstep(0.55, 1.0, length(vIn.xy)), k = 0.0;
  if (vIn.w < 0.5) { // 樹葉縫＝針孔：每個洞投出一顆上下左右顛倒的太陽
    vec2 g = vPos.xz / uGlow.z, base = floor(g);
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 c = base + vec2(i, j); float pick = h21(c + 5.0); if (pick < 0.30) continue;
      vec2 at = c + 0.5 + (vec2(h21(c), h21(c + 17.0)) - 0.5) * 0.9; float r = 0.42 + 0.34 * h21(c + 31.0), soft = 0.16 + 0.30 * h21(c + 41.0); vec2 q = (g - at) / r;
      k += (1.0 - smoothstep(1.0 - soft, 1.0 + soft, length(q))) * smoothstep(uMoon.z - soft, uMoon.z + soft, length(q + uMoon.xy)) * (0.35 + 0.65 * pick);
    }
    k = min(1.6, k) * edge * uGlow.x * (0.25 + 0.75 * smoothstep(0.22, 0.5, noise(vPos.xz * 0.7 + 9.0))); // 樹冠有疏有密
    color = vec4(vec3(1.0, 0.93, 0.78) * k, 1.0);
  } else { // 影帶：彎彎的細條紋很快掃過，很淡
    float a = vPos.x * 0.86 + vPos.z * 0.5, w = noise(vPos.xz * 0.35 + uMoon.w * 0.9) * 2.6, s = sin((a * 1.7 - uMoon.w * 5.2 + w) * 3.1416);
    color = vec4(vec3(uGlow.y * (0.5 + 0.5 * s) * edge), 1.0);
  }
}`;
const VEIL_VS = 'out vec2 vAt; void main() { vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0); vAt = p; gl_Position = vec4(p, 0.0, 1.0); }';
const VEIL_FS = `in vec2 vAt; out vec4 color; uniform vec4 uSun, uBurn, uMoon; uniform float uWide; // uSun：太陽在畫面哪裡、刺白；uBurn：殘影在哪裡、多深、多大；uMoon：月亮圓心、半徑
void main() {
  vec2 s = vec2((vAt.x - uSun.x) * uWide, vAt.y - uSun.y), b = vec2((vAt.x - uBurn.x) * uWide, vAt.y - uBurn.y); float d = length(s), g = uSun.z;
  float white = g * (0.16 + 0.62 * exp(-d * d * 1.8)) + g * 0.4 * exp(-d * 3.0); white = min(0.86, white); // 太陽附近刺眼；整個畫面只蒙一層淡白，站在下面的人和怪還看得清楚
  vec2 q = b / uBurn.w; float disc = (1.0 - smoothstep(0.7, 1.35, length(q))) * mix(0.35, 1.0, smoothstep(uMoon.z - 0.45, uMoon.z + 0.3, length(q - uMoon.xy))), halo = exp(-dot(q, q) * 0.10);
  float dark = uBurn.z * (0.62 * disc + 0.34 * halo); vec3 tint = mix(vec3(0.16, 0.36, 0.30), vec3(0.34, 0.12, 0.40), disc); // 殘影是太陽的補色：中間紫、外面青綠
  float a = white + dark * (1.0 - white); color = vec4(vec3(1.0, 0.97, 0.88) * white + tint * dark * (1.0 - white), a);
}`;
// height(x, z)：地高。step() 的結果交給 draw；沒有事件（null）或沒東西可畫＝一個指令都不送
export function installEclipse(kit) {
  const { gl } = kit, logic = createEclipse(), ground = createPatches(kit, kit.height, GROUND_FS, ['uMoon', 'uGlow']), veil = createPainter(kit, VEIL_VS, VEIL_FS, ['uSun', 'uBurn', 'uMoon', 'uWide']);
  return { step: i => logic.step(i), clear: () => logic.clear(),
    ground(o, view, proj) { // 地面畫完、人物之前：人才會站在光斑上面
      if (!o?.patches.length) return 0; const [mx, my] = moonAt(o.strength, o.leaving);
      return ground.draw(o.patches, view, proj, [gl.DST_COLOR, gl.ONE], loc => { gl.uniform4f(loc.uMoon, mx, my, MOON, o.ms / 1000 % 3600); gl.uniform3f(loc.uGlow, mix(2, 5, smooth(0.3, 0.95, o.covered)), o.band, 0.46); }); // 顏色乘在地面自己的顏色上＝陽光照亮它，不是貼一層白
    },
    screen(o, aspect) { // 介面之前、整個畫面之後
      if (!o || !(o.glow > 0.004 || o.burn > 0.01)) return 0; const [mx, my] = moonAt(o.strength, o.leaving), sun = o.sunAt ?? [9, 9];
      return veil.draw([gl.ONE, gl.ONE_MINUS_SRC_ALPHA], false, loc => { gl.uniform4f(loc.uSun, ...sun, o.glow, 0); gl.uniform4f(loc.uBurn, ...o.burnAt, Math.min(1, o.burn * 1.4), 0.10); gl.uniform4f(loc.uMoon, mx, my, MOON, 0); gl.uniform1f(loc.uWide, aspect); gl.drawArrays(gl.TRIANGLES, 0, 3); });
    },
    free() { ground.free(); veil.free(); logic.clear(); }, lost() { ground.lost(); veil.lost(); }, diagnostics: () => ({ ready: !ground.busy && !veil.busy, ground: ground.draws, veil: veil.draws }) };
}
