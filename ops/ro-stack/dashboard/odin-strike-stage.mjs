// G8L-211 奧丁之擊：把 odin-strike.mjs 接到 Legacy 的真物件（瀏覽器專用：vendor 樹在載入時就碰 DOM）。
// 還沒接進 odin-rbl-stage.mjs（這一輪只做原型）：掛點見 g211-odin-strike REPORT.md。要在 installStageGlass 之後呼叫（後製頭尾掛在玻璃外面＝玻璃和數字都畫完才動刀），而且在第一張地圖畫出來之前（才認得每個後製模組借的緩衝）。
import Renderer from './vendor/rbl/Renderer/Renderer.js';
import MapRenderer from './vendor/rbl/Renderer/MapRenderer.js';
import EntityManager from './vendor/rbl/Renderer/EntityManager.js';
import Entity from './vendor/rbl/Renderer/Entity/Entity.js';
import SpriteRenderer from './vendor/rbl/Renderer/SpriteRenderer.js';
import Camera from './vendor/rbl/Renderer/Camera.js';
import PostProcess from './vendor/rbl/Renderer/Effects/PostProcess.js';
import Damage from './vendor/rbl/Renderer/Effects/Damage.js';
import GraphicsSettings from './vendor/rbl/Preferences/Graphics.js';
import Client from './vendor/rbl/Core/Client.js';
import DB from './vendor/rbl/DB/DBManager.js';
import SoundManager from './vendor/rbl/Audio/SoundManager.js';
import AudioPreferences from './vendor/rbl/Preferences/Audio.js';
import BGM from './vendor/rbl/Audio/BGM.js';
import Session from './vendor/rbl/Engine/SessionStorage.js';
import { reducedMotion } from './odin-cinema-stage.mjs';
import { installStrike } from './odin-strike.mjs';
import { twMobIds } from './odin-tw-damage.mjs';
import { strikeSound } from './odin-strike-sound.mjs';

// 世界座標 → 畫布上的 css px，和那裡一格有多高（同 SpriteBatch.vs Project：x+0.5、−z、y+0.5）
export function projectAt([x, y, z], w, h, mv = Camera.modelView, pr = Camera.projection) {
  const p = [x + 0.5, -z, y + 0.5], v = [0, 1, 2].map(i => mv[i] * p[0] + mv[4 + i] * p[1] + mv[8 + i] * p[2] + mv[12 + i]), W = pr[3] * v[0] + pr[7] * v[1] + pr[11] * v[2] + pr[15];
  return { x: ((pr[0] * v[0] + pr[4] * v[1] + pr[8] * v[2] + pr[12]) / W * 0.5 + 0.5) * w, y: (0.5 - (pr[1] * v[0] + pr[5] * v[1] + pr[9] * v[2] + pr[13]) / W * 0.5) * h, cell: Math.abs(pr[5] / W) * 0.5 * h, front: W > 0 };
}
// options：hud() 要一起被切的介面根元件；nebulae：odin-strike-nebulae.mjs 的 NEBULAE，每張加上 url；words、digits 招式名稱與中文數字字圖的位址（strike-name.webp、strike-digits.webp）；onHit(targets, line) 回傳這一刀的傷害資料（形狀見 odin-strike-numbers.mjs）；onNumber(q) 每跳一個數字；onCast({ tempo }) 放手出招＝送指令；prey(entity) 這隻算不算可打的一般怪（王、別人正在打的＝false）；npc＝scope tables.npc（天翼怪名單，同 odin-rbl-stage.mjs 給 installTwDamage 的那份）；quality()；audioContext() 頁面已解鎖的 AudioContext
export function installStageStrike(options) {
  const gl = Renderer.gl; let alpha = null, music = null; const twMobs = twMobIds(options.npc);
  let rect = null, asked = -1; const size = () => { const t = performance.now(); if (!rect || t - asked > 8) { const r = Renderer.canvas.getBoundingClientRect(); rect = { w: r.width, h: r.height, left: r.left, top: r.top }; asked = t; } return rect; }; // 一幀內問很多次：只量一次版面
  // 打擊聲＝和平常普攻打中怪同一支：目前武器的（DBManager.js:2648 getWeaponHitSound），空手或沒資料用職業的（:2665 getJobHitSound，同 Damage.js 給怪的數字配聲音的查法）
  const hitFile = () => { const e = Session.Entity; if (!e) return null; const f = (e._weapon ? DB.getWeaponHitSound(e._weapon) : null) || DB.getJobHitSound(e._job); return Array.isArray(f) ? f[0] : f; };
  const audio = strikeSound({ context: options.audioContext, hitFile, volume: () => (AudioPreferences.Sound.play ? SoundManager.volume : 0), load: file => new Promise((ok, fail) => { Client.loadFile(`data/wav/${file}`, ok, fail); }) }), sound = (name, span) => { options.onSound?.(name, span); void (name === 'drum' || name === 'digit' || name === 'breath' ? audio.drum(span, name) : audio.play(name, span)); };
  return installStrike({
    gl, PostProcess, size, sound, preload: audio.preload, unload: audio.unload, hud: () => options.hud?.() ?? [], assets: { nebulae: options.nebulae, words: options.words, digits: options.digits }, onHit: options.onHit, onCast: options.onCast, onNumber(q, k) { if (!q.miss) void audio.hit(q.crit, k); options.onNumber?.(q, k, hitFile()); }, quality: options.quality ?? (() => 'std'), mount: options.mount, eye: options.eye, tilt: options.tilt, side: options.side, postSize: () => { const k = GraphicsSettings.performanceMode ? 0.75 : 1; return [Math.floor(gl.canvas.width * k), Math.floor(gl.canvas.height * k)]; }, tempo: options.tempo, // oxlint-disable-line typescript/unbound-method -- strikeSound 的方法不用 this
    reduced: options.reduced ?? reducedMotion, glow: () => globalThis.roOdinEyeGlow, vibrate: pattern => globalThis.navigator?.vibrate?.(pattern), now: options.now,
    hero() { const e = Session.Entity, b = size(); if (!e?.position) return null; const p = projectAt(e.position, b.w, b.h); return p.front ? { x: p.x, y: p.y, h: p.cell * 2.9 } : null; },
    heroHide(on) { const c = Session.Entity?.effectColor; if (!c) return; if (on) { alpha = c[3]; c[3] = 0; } else if (alpha !== null) { c[3] = alpha; alpha = null; } },
    heroDraw(g) { const e = Session.Entity; if (!e) return; SpriteRenderer.bind3DContext(g, Camera.modelView, Camera.projection, MapRenderer.fog); SpriteRenderer.beginBatch(g); try { e.render(Camera.modelView, Camera.projection); } finally { SpriteRenderer.endBatch(); SpriteRenderer.unbind(g); } }, // 同 EntityManager.js:447-462 的呼叫順序
    mobs() { const out = [], b = size(); EntityManager.forEach(e => { if (e.objecttype !== Entity.TYPE_MOB || e.remove_tick || e.culled || e.action === e.ACTION.DIE) return; const p = projectAt(e.position, b.w, b.h); if (p.front) out.push({ id: e.GID, x: p.x, y: p.y - p.cell * 0.6, tw: twMobs.has(e._job), prey: options.prey?.(e) ?? true, entity: e }); }); return out; },
    freeze(fn) { // Legacy 每幀呼叫的場景回呼（Renderer.js renderCallbacks）換成 fn；地圖重載會清空清單，那時還原就什麼都不做
      const i = Renderer.renderCallbacks.indexOf(MapRenderer.onRender); if (i < 0) return null; const live = Renderer.renderCallbacks[i], still = (tick, g) => fn(tick, g, live); Renderer.renderCallbacks[i] = still; // oxlint-disable-line typescript/unbound-method -- 存著原本的回呼，照樣呼叫
      // 定格期間封包照常套進 Legacy 的資料（位置、血量、死亡都是最新的），只是不畫；看不到的傷害數字不建（每個一張貼圖，5 秒會堆一堆），合上時畫面一次接回最新狀態
      const add = Damage.add; Damage.add = () => {}; // oxlint-disable-line typescript/unbound-method -- 存著原本的，等一下放回去
      return () => { Damage.add = add; const k = Renderer.renderCallbacks.indexOf(still); if (k >= 0) Renderer.renderCallbacks[k] = live; }; },
    // 音樂：劃的時候變悶、「靜」起抽掉、癒合時慢慢放回（k 0 原音量～1 沒有）。只動 audio.volume（SoundManager.setVolume 會寫進玩家偏好，不用）；iPhone 的 audio.volume 改不動＝沒有這一層
    duck(k) { const a = BGM.audio; if (!a) return; if (k <= 0) { if (music !== null) { a.volume = music; music = null; } return; } music ??= a.volume; a.volume = music * (1 - Math.min(1, k)); },
    danger: options.danger ?? (() => { const e = Session.Entity; if (!e) return true; const { hp, hp_max: max } = e.life ?? {}; return e.action === e.ACTION?.DIE || (max > 0 && hp >= 0 && hp / max < 0.3); }), // 定格時角色血量剩不到三成、倒下、不在了
  });
}
