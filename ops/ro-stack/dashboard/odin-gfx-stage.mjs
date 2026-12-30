// G8L-211 畫面增強：把 odin-gfx.mjs 接到 Legacy 的真物件上（瀏覽器專用：vendor 樹在載入時就碰 DOM）。odin-rbl-stage.mjs boot 在 Renderer.init 之後、
// 第一次載圖之前呼叫，地面／模型／精靈的著色器第一次編譯時就是注入版。
// R6 伺服器時刻：app.js 收到 state SSE 的 full（ts＝伺服器 Date.now()，state-sse-helpers.mjs:322）時記在 globalThis.roServerTime＝{ serverMs, localMs }。
import { environment, serverNow } from './odin-gfx-sky.mjs'; import { installUndersea, underseaOn } from './odin-undersea.mjs';
import WebGL from './vendor/rbl/Utils/WebGL.js';
import Ground from './vendor/rbl/Renderer/Map/Ground.js'; import Water from './vendor/rbl/Renderer/Map/Water.js'; import MapEffects from './vendor/rbl/Renderer/Map/Effects.js';
import groundVs from './vendor/rbl/Renderer/Map/Ground.vs.raw.js';
import groundFs from './vendor/rbl/Renderer/Map/Ground.fs.raw.js';
import modelsFs from './vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.fs.raw.js';
import modelsVs from './vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.vs.raw.js';
import Models from './vendor/rbl/Renderer/Map/Models.js';
import animFs from './vendor/rbl/Renderer/Map/AnimatedModels.fs.raw.js';
import AnimatedModels from './vendor/rbl/Renderer/Map/AnimatedModels.js';
import spriteFs from './vendor/rbl/Renderer/SpriteBatch.fs.raw.js';
import spriteVs from './vendor/rbl/Renderer/SpriteBatch.vs.raw.js';
import Damage from './vendor/rbl/Renderer/Effects/Damage.js';
import Background from './vendor/rbl/__stubs__/UI/Background.js';
import OccluderFade from './vendor/rbl/Renderer/Map/OccluderFade.js';
import EffectManager from './vendor/rbl/Renderer/EffectManager.js';
import EntityManager from './vendor/rbl/Renderer/EntityManager.js';
import Entity from './vendor/rbl/Renderer/Entity/Entity.js';
import Altitude from './vendor/rbl/Renderer/Map/Altitude.js';
import PostProcess from './vendor/rbl/Renderer/Effects/PostProcess.js';
import GraphicsSettings from './vendor/rbl/Preferences/Graphics.js';
import MapRenderer from './vendor/rbl/Renderer/MapRenderer.js';
import Camera from './vendor/rbl/Renderer/Camera.js';
import Client from './vendor/rbl/Core/Client.js';
import RainWeather from './vendor/rbl/Renderer/Effects/RainWeather.js';
import SnowWeather from './vendor/rbl/Renderer/Effects/SnowWeather.js';
import AudioPreferences from './vendor/rbl/Preferences/Audio.js';
import Session from './vendor/rbl/Engine/SessionStorage.js';
import VerticalFlip from './vendor/rbl/Renderer/Effects/Shaders/VerticalFlip.js';
import Blind from './vendor/rbl/Renderer/Effects/Shaders/Blind.js';
import ThreeDEffect from './vendor/rbl/Renderer/Effects/ThreeDEffect.js';
import EffectTable from './vendor/rbl/DB/Effects/EffectTable.js';
import { installGfx } from './odin-gfx.mjs'; import { LOOK_PACK, lookOf, NONE, worldOn } from './odin-gfx-glsl.mjs';
import { cloudsKeepOrder } from './odin-map-chunks.mjs'; import { createWaters } from './odin-water.mjs'; import { gfxMode } from './odin-dof.mjs';
import { eventChoice, installSea, seaChoice, seaMaps, waterChoice } from './odin-sea.mjs'; import { blowing, trial, watchEvents } from './odin-sea-event.mjs'; import { installBodies } from './odin-nature-body.mjs'; import { seaManners } from './odin-sea-wash.mjs'; import Renderer from './vendor/rbl/Renderer/Renderer.js';
import SpriteRenderer from './vendor/rbl/Renderer/SpriteRenderer.js';
import SpriteBatch from './vendor/rbl/Renderer/SpriteBatch.js';
import SpriteAtlas from './vendor/rbl/Renderer/SpriteAtlas.js';
import EntityComposer from './vendor/rbl/Renderer/Entity/EntityComposer.js';
import Thread from './vendor/rbl/Core/Thread.js'; import { texturesLoading } from './odin-rbl-textures.mjs';
import { createRelief, reliefChoice } from './odin-actor-relief.mjs';
import { ACTOR_SHADOW, installActorShadow } from './odin-actor-shadow.mjs'; import { step } from './odin-actor-view.mjs';
import { fixCloudEffectId } from './odin-gfx-weather.mjs';
import SakuraWeatherEffect from './vendor/rbl/Renderer/Effects/SakuraWeatherEffect.js';
import CloudWeatherEffect from './vendor/rbl/Renderer/Effects/CloudWeatherEffect.js';
import PokJukWeatherEffect from './vendor/rbl/Renderer/Effects/PokJukWeatherEffect.js';
import WeatherTable from './vendor/rbl/DB/Effects/WeatherEffect.js';
import Sky from './vendor/rbl/Renderer/Effects/Sky.js';

// enabled()：關／省電／標準（odin-dof gfxMode）；amount(項目)：畫質平衡器（odin-balance.mjs）。
export function installStageGfx(gl, enabled, amount = () => 1, balance) { // balance：現在第幾級、有沒有重頭戲（odin-balance.mjs；斷界期間角色照原樣，怪群、斷界、收到 1 級以上不亮受擊）
  const packs = worldOn(), own = lookOf(), look = packs ? own : NONE /* ?bake=old：城鎮質感疊在光影包上，角色受光一起退 */, maps = reliefChoice() || (look.on && LOOK_PACK.maps), relief = maps ? Object.assign(createRelief({ gl, send: Thread.send, hero: () => Session.Entity, atlases: () => [SpriteAtlas.textures.indexSize, 1024] }), { maps }) : null; // 角色受光：跟著城鎮質感在那幾張圖開（covers）；?actorlight=1 每張都開
  const salt = seaChoice() !== 'old', fresh = waterChoice() === 'new', houses = Models.render, bodies = installBodies({ EntityManager, SpriteRenderer, Camera, Altitude, blowing: () => blowing(MapRenderer.currentMap?.replace(/\.gat$/i, ''), serverNow() ?? Date.now()), deep: (x, y) => (sea ? sea.deep(x + 0.5, y + 0.5) : 0), fx: (...a) => sea && sea.fx(...a) }) /* 天氣把人推開、沖倒：要在海面與人物影子之前裝，它們包在外面 */, sea = (salt || fresh) && installSea({ wet: (e, k) => bodies.wet(e, k), salt, fresh, SpriteBatch, torches: () => MapRenderer.effects, loading: () => texturesLoading() || gfx.lighting(), Models: { host: Models, render(...a) { const was = GraphicsSettings.occluderFade; GraphicsSettings.occluderFade = 'off'; try { houses.apply(Models, a); } finally { GraphicsSettings.occluderFade = was; } } } /* 岸上的倒影：從正上方拍一次房子與樹，不淡化、不詢問（同 odin-gfx-world.mjs cast） */, gl, Water, Ground, EntityManager, EffectManager, PostProcess, Altitude, amount, mode: () => gfxMode(enabled()), dark: () => Background.behind || Number(document.querySelector('.odin-eye-veil')?.style.opacity) > 0.9, rough: seaChoice() === 'new', spare: (map, done) => Thread.send('G8L_WATER', map, done), ...seaManners({ Session, Camera, Renderer, balance }) }); if (sea) Thread.send('G8L_SEA', seaMaps(salt, fresh)); // 海面、河湖池：關著就完全不裝；背景執行緒切地圖時要知道哪幾張有（odin-rbl-worker-loads.mjs）
  const water = createWaters([sea, underseaOn() && installUndersea({ gl, WebGL, Models, Sky, Water, EffectManager, MapEffects, EntityManager, Damage, Altitude, MapRenderer, hero: () => Session.Entity, amount, night: () => environment('prontera', serverNow() ?? Date.now()).tod.night })]), gfx = installGfx({ filesAlias: Thread.g8lAlias, water, packs, look, gl, WebGL, SpriteRenderer, relief, Ground, EffectManager, EntityManager, Entity, Altitude, PostProcess, GraphicsSettings, MapRenderer, Models, AnimatedModels, Camera, ThreeDEffect, Damage, Client, balance, smokeSprite: EffectTable[44]?.[0]?.spriteName, // 雨 R4：煙囪煙 EF_SMOKE（EffectTable.js:1960）
    sources: { groundVs, groundFs, modelsVs, modelsFs: OccluderFade.injectShader(modelsFs), animFs: OccluderFade.injectShader(animFs), spriteVs, spriteFs }, enabled, amount, hero: () => Session.Entity, serverNow, vendorWeather: () => !!(RainWeather.isActive() || SnowWeather.isActive()), sound: AudioPreferences.Sound, // 雨 R2：雨聲跟原廠雨聲同一個玩家音效開關／音量（RainWeather.js:508,563）
    standDown: () => VerticalFlip.isActive() || Blind.isActive() || GraphicsSettings.performanceMode }); // odin-cinema-stage.mjs:146 同一組
  gfx.water = water; gfx.openSea = o => installSea({ gl, amount, mode: () => gfxMode(enabled()), ...o }); /* 海船甲板外面的海（odin-ship-sea.mjs） */ gfx.bodies = bodies; gfx.seaEvents = watchEvents; /* 全服排程的大浪、夜光海從這裡交進來（odin-weather-stage.mjs） */ cloudsKeepOrder(Sky, Models, { ...WeatherTable.sky, 'airplane2.rsw': true, 'guild_vs3.rsw': true }); /* 兩張甲板：船外的景和自己的船畫在天空那一步，會先清掉深度；木地板先畫就被蓋掉，鏡頭一放低整片變暗（odin-ship-stage.mjs deckView） */ // water：手機測試頁、拍片時叫生物來（odin-undersea.mjs life）
  if (ACTOR_SHADOW.on) { // F-1 人物影子跟著光源走；關著就完全不裝
    const people = gfx.actorShadow = installActorShadow({ gl, WebGL, Ground, PostProcess, EffectManager, EntityManager, EntityComposer, SpriteBatch, SpriteAtlas, SpriteRenderer, Altitude, Camera, hero: () => Session.Entity, light: gfx.shadowLight, amount: () => amount('shadow'), step });
    const again = gfx.contextRestored.bind(gfx), report = gfx.diagnostics; gfx.contextRestored = () => { again(); people?.contextRestored(); }; gfx.diagnostics = () => ({ ...report(), people: people?.diagnostics() ?? null });
  }
  if (eventChoice() !== 'off') watchEvents(trial(eventChoice())); // 氣象事件試看（預設關）；全服排程的在 gfx.seaEvents
  if (sea) sea.hook(); return gfx; // 海在人物之前畫，要包在人物影子外面
}
// G8L-211 天氣補齊（g211-gfx-weather）：原廠雲霧大小寫 bug 外包一層修（不改原廠檔）；原廠雪／櫻花落葉／雲霧／煙火在跑時，我們同一種不疊。
export function installStageWeather(gfx) {
  fixCloudEffectId(CloudWeatherEffect);
  gfx?.useVendorFx?.(() => ({ snow: !!SnowWeather.isActive(), sakura: !!SakuraWeatherEffect.isActive(), cloud: !!CloudWeatherEffect.isActive(), pokjuk: !!PokJukWeatherEffect.isActive() }));
  return gfx;
}
