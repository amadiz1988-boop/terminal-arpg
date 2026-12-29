// 彩虹的測試場景：雨剛停，地上有水窪。天上的虹是替身，擦掉與雙虹照互動模組給的值
import { bowClock, installRainbow } from '../../../ops/ro-stack/dashboard/odin-rainbow-touch.mjs';
import { mix, skyDir } from '../math.mjs';
const SUN = skyDir(15, 180), MIN = 60e3;
export const kind = 'rainbow', install = installRainbow, pools = [[0.6, 2.4, 2.1], [-3.2, 5.2, 2.3], [3.4, 6.2, 2], [-3.6, -0.6, 1.7], [3.2, -2.4, 1.6], [0, 9.5, 2.6]];
export function look(event, ms) {
  const c = bowClock(event, ms);
  return { sunDir: SUN, lightDir: SUN, sun: [1.25, 1.02, 0.74], sky: [0.40, 0.46, 0.54], top: [0.30, 0.42, 0.58], low: [0.62, 0.66, 0.68], night: 0, shadow: 0.85, wet: 1, grey: 0.85, moonDir: [-SUN[0], SUN[1], -SUN[2]], cloud: 0.5, bow: [c.strength, c.strength * c.double, c.wipe, c.side] };
}
export const stages = e => { const c = bowClock(e, 0); return { 遠: { ms: e.phases.warn + 2 * MIN, pitch: -50, yaw: 0, zoom: 15 }, 近: { ms: e.phases.peak + MIN, pitch: 14, yaw: 0 }, 最強: { ms: c.from + 40e3, pitch: 16, yaw: 0 }, 踩水窪: { ms: e.phases.peak + MIN, pitch: -44, yaw: 0, zoom: 12 }, 從一端消失: { ms: mix(e.phases.fade, e.phases.clear, 0.45), pitch: 16, yaw: 0 } }; };
export const say = (o, s) => (o ? `虹 ${(o.strength * 100).toFixed(0)}%｜雙虹 ${(o.double * 100).toFixed(0)}%｜背對太陽 ${(o.aim * 100).toFixed(0)}%｜水圈 ${o.ripples.length}｜${s.count} 人` : '事件還沒開始');
