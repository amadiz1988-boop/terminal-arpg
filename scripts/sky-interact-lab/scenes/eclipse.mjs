// 日蝕的測試場景：天色與光照是替身（正式的由 odin-sky-wonders.mjs wonderLight 給）
import { installEclipse, eclipseClock, moonAt } from '../../../ops/ro-stack/dashboard/odin-eclipse-touch.mjs';
import { mix, skyDir } from '../math.mjs';
const SUN = skyDir(32, 215), MIN = 60e3, by = (a, b, k) => a.map((x, i) => mix(x, b[i], k));
export const kind = 'eclipse', install = installEclipse;
export function look(event, ms) {
  const c = eclipseClock(event, ms), dark = 1 - Math.max(0.08, (1 - c.covered) ** 0.34);
  return { sunDir: SUN, lightDir: SUN, sun: by([1.05, 0.98, 0.86], [0.02, 0.025, 0.04], dark), sky: by([0.44, 0.50, 0.60], [0.10, 0.13, 0.22], dark), top: by([0.16, 0.36, 0.68], [0.015, 0.03, 0.09], dark), low: by([0.66, 0.78, 0.88], [0.42, 0.24, 0.14], dark), night: Math.max(0, dark - 0.6) * 2.2, shadow: c.total ? 0 : 1, disc: [...moonAt(c.strength, c.leaving), c.total ? 1 : 0, 1], cloud: 1 - dark };
}
export const stages = e => { const c = eclipseClock(e, 0); return { 遠: { ms: e.phases.warn + 11.5 * MIN, pitch: -50, yaw: 20, zoom: 15 }, 近: { ms: c.from - 9e3, pitch: -50, yaw: 20 }, 直視太陽: { ms: c.from - 60e3, yaw: 215, pitch: 26 }, 殘影: { ms: c.from - 60e3, yaw: 150, pitch: 8 }, 最強: { ms: c.from + 60e3, yaw: 215, pitch: 22 }, 鑽石環: { ms: c.to + 1500, yaw: 215, pitch: 22 } }; };
export const say = (o, s) => (o ? `遮了 ${(o.covered * 100).toFixed(1)}%${o.total ? '（全食）' : ''}｜刺白 ${o.glow.toFixed(2)}｜殘影 ${o.burn.toFixed(2)}｜條紋 ${(o.band * 100).toFixed(1)}%｜${s.count} 人` : '事件還沒開始');
