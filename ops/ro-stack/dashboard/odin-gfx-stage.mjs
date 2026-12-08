// G8L-211 畫面增強：把 odin-gfx.mjs 接到 Legacy 的真物件上（瀏覽器專用：vendor 樹在載入時就碰 DOM）。odin-rbl-stage.mjs boot 在 Renderer.init 之後、
// 第一次載圖之前呼叫，地面／模型／精靈的著色器第一次編譯時就是注入版。
import WebGL from './vendor/rbl/Utils/WebGL.js';
import Ground from './vendor/rbl/Renderer/Map/Ground.js';
import groundVs from './vendor/rbl/Renderer/Map/Ground.vs.raw.js';
import groundFs from './vendor/rbl/Renderer/Map/Ground.fs.raw.js';
import modelsFs from './vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.fs.raw.js';
import spriteFs from './vendor/rbl/Renderer/SpriteBatch.fs.raw.js';
import OccluderFade from './vendor/rbl/Renderer/Map/OccluderFade.js';
import EffectManager from './vendor/rbl/Renderer/EffectManager.js';
import EntityManager from './vendor/rbl/Renderer/EntityManager.js';
import Entity from './vendor/rbl/Renderer/Entity/Entity.js';
import Altitude from './vendor/rbl/Renderer/Map/Altitude.js';
import PostProcess from './vendor/rbl/Renderer/Effects/PostProcess.js';
import GraphicsSettings from './vendor/rbl/Preferences/Graphics.js';
import MapRenderer from './vendor/rbl/Renderer/MapRenderer.js';
import Session from './vendor/rbl/Engine/SessionStorage.js';
import VerticalFlip from './vendor/rbl/Renderer/Effects/Shaders/VerticalFlip.js';
import Blind from './vendor/rbl/Renderer/Effects/Shaders/Blind.js';
import { installGfx } from './odin-gfx.mjs';

export function installStageGfx(gl, enabled) {
  return installGfx({ gl, WebGL, Ground, EffectManager, EntityManager, Entity, Altitude, PostProcess, GraphicsSettings, MapRenderer,
    sources: { groundVs, groundFs, modelsFs: OccluderFade.injectShader(modelsFs), spriteFs }, enabled, hero: () => Session.Entity,
    standDown: () => VerticalFlip.isActive() || Blind.isActive() || GraphicsSettings.performanceMode }); // odin-cinema-stage.mjs:146 同一組
}
