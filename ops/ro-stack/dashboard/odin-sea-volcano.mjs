// G8L-211 火山爆發：隔著海看火山時海面要改的數字（g211-volcano/DESIGN.md 三十四～三十六）。只有算式：事件＋伺服器時刻 → 一包數字；沒有事件＝null，海面、天空和平常逐點相同。
// 天氣舞台每格說一次 setSeaVolcano(seaLook(…))；odin-sea.mjs、odin-sky.mjs 讀 volcano。原廠沒有遠海，沒有對照。
import { clamp, mix, smooth, turns } from './odin-gfx-weather-kit.mjs';
export const OUT = Object.freeze({ odin_tem01: Object.freeze({ dir: Object.freeze([-0.9563, 0.2924]), cover: Object.freeze([240, 420]) }) }); // dir 火山在哪（x, z 單位長）；cover 傘雲幾秒蓋到頭頂
export const WAVE = Object.freeze({ shore: 45, white: 22, ahead: 6 }); // 壓力波起爆後幾秒到岸、白線每秒幾格、提早幾秒看得到（推測：沒有隔海實錄）
const HAZE = [60, 9000], AIR = [0.42, 0.38, 0.35], LONG = [[-24.5, 5, 0.42], [-48.5, 6.2, 0.38], [-84.5, 9, 0.34]]; // 白線到岸那一刻，三道長浪的浪頂離岸幾格、多寬、多高；每秒走 5 格
export let volcano = null; export const setSeaVolcano = v => { volcano = v; };
// on 遠海換成火山版幾成；air 天邊那一條的顏色乘多少（蓋頂、夜裡一起暗，海平線才不會剩一條亮線）；sun 日光、glint 波光剩幾成；lava 夜裡波光改由熔岩來；waves 三道長浪、foam 細白線（沒有＝null）
export function seaLook(event, now, map, night = 0) {
  const site = OUT[map]; if (!site || event?.kind !== 'ashfall' || !Number.isFinite(event.blast)) return null; const q = (now - event.blast) / 1000, left = Number.isFinite(event.phases?.clear) ? (event.phases.clear - now) / 1000 : Infinity, on = smooth(-300, -240, q) * smooth(0, 180, left); if (!(on > 0)) return null;
  const over = smooth(...site.cover, q) * smooth(0, 180, left), hot = smooth(40, 90, q) * smooth(60, 180, left) * smooth(0.55, 0.95, night), a = q - WAVE.shore, [x, z] = site.dir, n = 0.86 + 0.17 * Math.sin(Math.PI * 2 * turns(now, 0.8)) * Math.sin(Math.PI * 2 * turns(now, 0.31));
  const high = smooth(-WAVE.ahead, 0, a) * (1 - smooth(26, 36, a)), white = 0.42 * smooth(-WAVE.ahead, -WAVE.ahead + 1, a) * (1 - smooth(0.1, 0.5, a));
  return {
    on, haze: HAZE, thin: 0.0003, air: AIR.map(c => mix(1, c, over)), sun: mix(1, 0.5, over), glint: mix(mix(1, 0.15, over), 1, hot),
    lava: hot > 0 ? { dir: [x * 0.997, 0.075, z * 0.997], color: [0.055, 0.0095, 0.0022].map(c => c * n * hot), spread: 0.0015 } : null,
    waves: high > 0 ? LONG.map(([at, wide, tall]) => [-x / wide, -z / wide, (at + 5 * a) / wide, tall * high]) : null, foam: white > 0 ? [-x, -z, 9 + WAVE.white * a, white] : null, busy: q > -1 && (q < 480 || left < 200),
  };
}
export const airOf = rgb => (volcano ? rgb.map((c, i) => c * volcano.air[i]) : rgb), hazeOf = (from, to) => (volcano ? [mix(from, volcano.haze[0], volcano.on), Math.exp(mix(Math.log(to), Math.log(volcano.haze[1]), clamp(volcano.on)))] : [from, to]);
