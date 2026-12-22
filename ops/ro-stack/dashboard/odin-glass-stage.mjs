// G8L-211 畫面增強 第三段：把 odin-glass.mjs 接到 Legacy 的真物件上（瀏覽器專用：vendor 樹在載入時就碰 DOM）。odin-rbl-stage.mjs boot 在
// Renderer.init 之後呼叫（logo 期間的 warm），四支程式（模糊、水滴場、合成、髒污）在那時編好、各畫一次。開關：畫面增強（和 odin-gfx 同一個）。
import { serverNow } from './odin-gfx-sky.mjs';
import WebGL from './vendor/rbl/Utils/WebGL.js';
import PostProcess from './vendor/rbl/Renderer/Effects/PostProcess.js';
import Damage from './vendor/rbl/Renderer/Effects/Damage.js';
import GraphicsSettings from './vendor/rbl/Preferences/Graphics.js';
import MapRenderer from './vendor/rbl/Renderer/MapRenderer.js';
import Camera from './vendor/rbl/Renderer/Camera.js';
import RainWeather from './vendor/rbl/Renderer/Effects/RainWeather.js';
import VerticalFlip from './vendor/rbl/Renderer/Effects/Shaders/VerticalFlip.js';
import Blind from './vendor/rbl/Renderer/Effects/Shaders/Blind.js';
import { glassSettings, installGlass } from './odin-glass.mjs';

// gfx()：畫面增強設定（關＝玻璃也關）；glass()：擋風玻璃 關／淡／標準（12/16，odin-glass glassSettings）；covered()：玩家在用服務或開著大視窗（12/22）；lamps()：城鎮的夜燈（odin-gfx）。
// amount(項目)：畫質平衡器（odin-balance.mjs）。
export function installStageGlass(gl, gfx, hero, glass, covered, lamps, amount = () => 1) {
  const { enabled, strength } = glassSettings(gfx, glass);
  return installGlass({ gl, PostProcess, Damage, createProgram: (g, vs, fs) => WebGL.createShaderProgram.call(WebGL, g, vs, fs), enabled, strength, amount: () => amount('glass'), fine: () => amount('glassFine'), hero,
    map: () => MapRenderer.currentMap, clock: () => serverNow() ?? Date.now(), vendorRain: () => RainWeather.isActive(), camera: () => Camera.modelView, projection: () => Camera.projection, lamps, covered,
    standDown: () => VerticalFlip.isActive() || Blind.isActive() || GraphicsSettings.performanceMode }); // odin-gfx-stage.mjs 同一組
}
