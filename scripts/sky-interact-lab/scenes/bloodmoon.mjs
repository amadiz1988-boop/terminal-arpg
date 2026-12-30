// 血月的測試場景
import { bloodClock, installBloodmoon } from '../../../ops/ro-stack/dashboard/odin-bloodmoon-touch.mjs';
import { mix, skyDir } from '../math.mjs';
const MOON = skyDir(34, 0), by = (a, b, k) => a.map((x, i) => mix(x, b[i], k)), MIN = 60e3;
export const kind = 'bloodmoon', install = installBloodmoon;
export function look(event, ms, o) {
  const c = bloodClock(event, ms), k = c.deep, lift = o?.lift ?? 1;
  return { sunDir: MOON, moonDir: MOON, lightDir: MOON, sun: by([0.26, 0.31, 0.44], [0.07, 0.035, 0.03], k).map(x => x * lift), sky: by([0.22, 0.27, 0.40], [0.11, 0.085, 0.10], k).map(x => x * lift), top: by([0.03, 0.045, 0.11], [0.012, 0.010, 0.022], k), low: by([0.10, 0.14, 0.24], [0.055, 0.035, 0.045], k), night: 1, shadow: 0.9 * (1 - k), moon: [k, 0, 0, 1], body: (p, out) => out?.bodies.get(p.id) ?? 1 };
}
export const stages = e => ({ 遠: { ms: e.phases.warn + 5 * MIN, pitch: -50, yaw: 0 }, 近: { ms: e.phases.peak - MIN, pitch: -50, yaw: 0 }, 最強: { ms: e.phases.peak + 4 * MIN, pitch: 24, yaw: 0, hero: { x: -4, z: -6 } }, 燈下抬頭: { ms: e.phases.peak + 4 * MIN, pitch: 24, yaw: 0, hero: { x: 4, z: 1 } } });
export const say = (o, s) => (o ? `紅 ${(o.deep * 100).toFixed(0)}%｜眼睛適應 ${(o.eye * 100).toFixed(0)}%｜燈光 ${o.lamp.toFixed(2)}｜${s.count} 人` : '事件還沒開始');
