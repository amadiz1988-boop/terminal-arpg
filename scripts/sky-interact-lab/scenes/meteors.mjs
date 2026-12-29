// 流星雨的測試場景。火流星的光直接換掉月光的方向，所以全部影子一起掃
import { FIREBALL, fireballs, installMeteor } from '../../../ops/ro-stack/dashboard/odin-meteor-touch.mjs';
import { mix, skyDir } from '../math.mjs';
const MOON = skyDir(38, 140);
export const kind = 'meteors', toward = 0, install = installMeteor;
export function look(event, ms, o) {
  const l = o?.light, k = l?.k ?? 0;
  return { sunDir: MOON, lightDir: l && k > 0.06 ? l.dir : MOON, sun: [0.10, 0.12, 0.18].map((x, i) => mix(x, (l?.color[i] ?? 0) * 1.5, k)), sky: [0.13, 0.16, 0.25].map((x, i) => x + 0.22 * k * (l?.color[i] ?? 0)), top: [0.012 + 0.05 * k, 0.018 + 0.07 * k, 0.05 + 0.08 * k], low: [0.05 + 0.07 * k, 0.07 + 0.11 * k, 0.13 + 0.11 * k], night: 1, shadow: k > 0.06 ? Math.min(1, 0.35 + k) : 0.35 };
}
export const stages = e => { const f = fireballs(e), a = f.find(x => x.trail) ?? f[0]; return { 遠: { ms: a.at - 8e3, pitch: -50, yaw: 0 }, 近: { ms: a.at - 1500, pitch: 30, yaw: 0, hero: { x: -4, z: -5 } }, 最強: { ms: a.at + FIREBALL.lifeMs * FIREBALL.peak, pitch: -46, yaw: 0, zoom: 21 }, 抬頭看火流星: { ms: a.at + FIREBALL.lifeMs * FIREBALL.peak, pitch: 30, yaw: 0 }, 餘跡: { ms: a.at + 4500, pitch: 30, yaw: 0 }, 悶響: { ms: a.at + 88e3, pitch: -50, yaw: 0 } }; };
export const say = (o, s) => (o ? `火流星 ${o.shine.toFixed(2)}｜眼睛適應 ${(o.eye * 100).toFixed(0)}%｜${o.booms.length ? '悶響' : '安靜'}｜${s.count} 人` : '事件還沒開始');
