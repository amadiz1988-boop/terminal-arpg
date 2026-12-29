// G8L-211 畫面增強 第三段：把 odin-glass.mjs 接到 Legacy 的真物件上（瀏覽器專用：vendor 樹在載入時就碰 DOM）。odin-rbl-stage.mjs boot 在
// Renderer.init 之後呼叫（logo 期間的 warm），八支程式（髒污、合成、水珠那六支）在那時編好、各畫一次。開關：畫面增強（和 odin-gfx 同一個）。
import { serverNow } from './odin-gfx-sky.mjs';
import { photoSun } from './odin-sky.mjs';
import WebGL from './vendor/rbl/Utils/WebGL.js';
import PostProcess from './vendor/rbl/Renderer/Effects/PostProcess.js';
import Damage from './vendor/rbl/Renderer/Effects/Damage.js';
import GraphicsSettings from './vendor/rbl/Preferences/Graphics.js';
import MapRenderer from './vendor/rbl/Renderer/MapRenderer.js';
import Camera from './vendor/rbl/Renderer/Camera.js';
import RainWeather from './vendor/rbl/Renderer/Effects/RainWeather.js';
import VerticalFlip from './vendor/rbl/Renderer/Effects/Shaders/VerticalFlip.js';
import Blind from './vendor/rbl/Renderer/Effects/Shaders/Blind.js';
import Session from './vendor/rbl/Engine/SessionStorage.js';
import { glassSettings, installGlass, leanChoice, onScreen, planChoice } from './odin-glass.mjs'; import { seaChoice } from './odin-water-pack.mjs'; import { wearWash } from './odin-sea-wash.mjs'; import { wearCrack } from './odin-glass-crack.mjs';

// gfx()：畫面增強設定（關＝玻璃也關）；glass()：擋風玻璃 關／淡／標準（12/16，odin-glass glassSettings）；covered()：玩家在用服務或開著大視窗（12/22）；lamps()：城鎮的夜燈（odin-gfx）。
// amount(項目)：畫質平衡器（odin-balance.mjs）。
// 省力玻璃（FPS-L1 R4，12/24）先關著，原因與開法見 odin-glass.mjs leanChoice；執行中也能呼叫回傳物件的 lean(true)。
export function installStageGlass(gl, gfx, hero, glass, covered, lamps, amount = () => 1) {
  const { enabled, strength, fine } = glassSettings(gfx, glass), plan = planChoice(), lean = leanChoice(); // plan：疊上去版（?glass=over／wet，預設不開）；要排在 leanChoice 前面（它會把 over／wet 存進同一格）
  // 主角真的站在畫面哪裡（R7：沉浸的導演會把主角放在旁邊，清楚的那一圈要跟著走）：身體中間（腳往上 1.2 格）；還沒有主角＝面板中心；抬頭看天、主角在鏡頭後面＝不在畫面裡（沒有那一圈）
  const where = () => { const p = Session.Entity?.position; return p ? onScreen(Camera.modelView, Camera.projection, [p[0] + 0.5, -p[2] - 1.2, p[1] + 0.5]) ?? [0.5, -9] : hero(); };
  const made = installGlass({ gl, PostProcess, Damage, lean: () => lean, plan: () => plan, createProgram: (g, vs, fs) => WebGL.createShaderProgram.call(WebGL, g, vs, fs), enabled, strength, air: () => amount('glassAir'), fine: () => Math.min(fine(), amount('glassFine')), hero: where,
    map: () => MapRenderer.currentMap, clock: () => serverNow() ?? Date.now(), vendorRain: () => RainWeather.isActive(), camera: () => Camera.modelView, projection: () => Camera.projection, sunSeen: photoSun, lamps, covered,
    standDown: () => VerticalFlip.isActive() || Blind.isActive() || GraphicsSettings.performanceMode }); // odin-gfx-stage.mjs 同一組
  if (seaChoice() !== 'old') wearWash({ gl, glass: made, PostProcess, covered }); // 大浪打上玻璃：海開著就掛著，沒有大浪時每格只問一句
  return wearCrack({ gl, glass: made, on: () => Boolean(enabled()) && Number(strength()) > 0 && !GraphicsSettings.performanceMode }); // 大招「指滅」把玻璃邊緣震裂（glass.crack）：沒有人叫就什麼都沒有
}
