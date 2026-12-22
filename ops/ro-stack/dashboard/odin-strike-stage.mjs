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
import SoundManager from './vendor/rbl/Audio/SoundManager.js';
import AudioPreferences from './vendor/rbl/Preferences/Audio.js';
import BGM from './vendor/rbl/Audio/BGM.js';
import Session from './vendor/rbl/Engine/SessionStorage.js';
import { reducedMotion } from './odin-cinema-stage.mjs';
import { installStrike } from './odin-strike.mjs';

// 六拍各一支 RO 原音效（使用者 12/22 從挑音頁選定；sfx/pick.py、final.py 的參數）：file data/wav 底下、rate 播放速度、from 從第幾秒取、take 取幾秒（0＝到底）、reverse 倒放、gain 音量。「靜」完全無聲。
export const STRIKE_SOUNDS = Object.freeze({
  draw: { file: 'attack_twohand_sword.wav', rate: 0.9, from: 0, take: 0, reverse: false, gain: 1 }, cut: { file: 'attack_twohand_sword.wav', rate: 0.62, from: 0.08, take: 0, reverse: false, gain: 1 },
  shatter: { file: '_frozen_explosion.wav', rate: 0.7, from: 0, take: 0, reverse: false, gain: 1 }, join: { file: 'effect/wizard_icewall.wav', rate: 1.6, from: 0, take: 0.7, reverse: true, gain: 0.6 },
  seal: { file: 'ice_titan_die.wav', rate: 1, from: 0.88, take: 1.2, reverse: false, gain: 1 }, heal: { file: 'effect/priest_sanctuary.wav', rate: 1, from: 1.9, take: 0, reverse: false, gain: 0.5 },
});
// 取一段、倒放、頭 5 ms 淡入、尾 34 ms 淡出、音量拉到同一個高度（final.py clip）。samples：Float32Array（單聲道）；回傳新的一份
export function soundClip(samples, rate, { from, take, reverse, gain }) {
  const a = Math.floor(from * rate), out = samples.slice(a, take ? a + Math.floor(take * rate) : undefined); if (reverse) out.reverse(); let peak = 1e-6; for (const v of out) peak = Math.max(peak, Math.abs(v)); const k = 0.92 * gain / peak, head = Math.max(1, Math.floor(0.005 * rate)), tail = Math.max(1, Math.floor(0.034 * rate)), n = out.length;
  for (let i = 0; i < n; i++) out[i] *= k * Math.min(1, i / head, (n - 1 - i) / tail); return out;
}
// 晚幾秒開始、從檔案第幾秒開始：倒放的那支要剛好在這一拍結束時停（比這一拍長＝掐頭，短＝晚點開始），其他一律馬上播
export function soundCue(duration, { rate, reverse }, span) { const room = span / 1000; return reverse && span ? { wait: Math.max(0, room - duration / rate), skip: Math.max(0, duration - room * rate) } : { wait: 0, skip: 0 }; }
// 變速、倒放、取段：原廠 SoundManager 做不到（只能原樣播），所以檔案照原廠的載檔路徑拿（Client.loadFile，同 SoundManager.js:80 getBuffer），用頁面已解鎖的 AudioContext 自己播；音效開關與音量讀原廠那兩個值。
function strikeAudio(context) {
  const clips = new Map(); let made = null, live = null; const ctx = () => context?.() ?? (made ??= new (globalThis.AudioContext ?? globalThis.webkitAudioContext)());
  const load = name => { if (!clips.has(name)) clips.set(name, new Promise((ok, fail) => { Client.loadFile(`data/wav/${STRIKE_SOUNDS[name].file}`, ok, fail); }).then(url => fetch(url)).then(r => r.arrayBuffer()).then(b => ctx().decodeAudioData(b)).then(b => {
    const m = new Float32Array(b.length); for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) m[i] += d[i] / b.numberOfChannels; } const s = soundClip(m, b.sampleRate, STRIKE_SOUNDS[name]), out = ctx().createBuffer(1, Math.max(1, s.length), b.sampleRate); out.copyToChannel(s, 0); return out; }).catch(error => { console.warn('[odin-strike] sound', name, error); return null; })); return clips.get(name); };
  const fade = tau => { if (!live) return; const { s, g } = live, t = ctx().currentTime; live = null; g.gain.setTargetAtTime(0, t, tau); try { s.stop(t + tau * 6); } catch { /* 已經播完 */ } };
  return { preload() { for (const name of Object.keys(STRIKE_SOUNDS)) void load(name); }, unload() { clips.clear(); },
    // 聲音由畫面的那一刻觸發（R9）。span：這一拍多長（ms）。新的一拍開始就把上一拍淡掉（不疊）；倒吸（reverse）讓尾巴正好停在合上那一刻；比畫面短就讓尾音自然收，不拉長、不重播
    play(name, span = 0) {
      const p = STRIKE_SOUNDS[name]; fade(0.03); if (!p || !AudioPreferences.Sound.play || !(SoundManager.volume > 0)) return; const at = performance.now();
      void load(name).then(buffer => {
        const c = ctx(), late = (performance.now() - at) / 1000; if (!buffer || c.state !== 'running' || late > 0.12) return; const { wait, skip } = soundCue(buffer.duration, p, span), s = c.createBufferSource(), g = c.createGain();
        s.buffer = buffer; s.playbackRate.value = p.rate; g.gain.value = Math.min(1, SoundManager.volume); s.connect(g).connect(c.destination); s.onended = () => { g.disconnect(); if (live?.s === s) live = null; }; s.start(c.currentTime + Math.max(0, wait - late), skip); live = { s, g };
      });
    },
    silence() { fade(0.004); } }; // 「靜」：劃刀聲立刻收掉
}
// 世界座標 → 畫布上的 css px，和那裡一格有多高（同 SpriteBatch.vs Project：x+0.5、−z、y+0.5）
export function projectAt([x, y, z], w, h, mv = Camera.modelView, pr = Camera.projection) {
  const p = [x + 0.5, -z, y + 0.5], v = [0, 1, 2].map(i => mv[i] * p[0] + mv[4 + i] * p[1] + mv[8 + i] * p[2] + mv[12 + i]), W = pr[3] * v[0] + pr[7] * v[1] + pr[11] * v[2] + pr[15];
  return { x: ((pr[0] * v[0] + pr[4] * v[1] + pr[8] * v[2] + pr[12]) / W * 0.5 + 0.5) * w, y: (0.5 - (pr[1] * v[0] + pr[5] * v[1] + pr[9] * v[2] + pr[13]) / W * 0.5) * h, cell: Math.abs(pr[5] / W) * 0.5 * h, front: W > 0 };
}
// options：hud() 要一起被切的介面根元件；nebulae [{ name, url }]；onHit(targets, line)；quality()、density()；audioContext() 頁面已解鎖的 AudioContext
export function installStageStrike(options) {
  const gl = Renderer.gl; let alpha = null, music = null;
  const size = () => { const r = Renderer.canvas.getBoundingClientRect(); return { w: r.width, h: r.height, left: r.left, top: r.top }; };
  const audio = strikeAudio(options.audioContext), sound = (name, span) => { options.onSound?.(name, span); audio.play(name, span); };
  return installStrike({
    gl, PostProcess, size, sound, preload: audio.preload, unload: audio.unload, hud: () => options.hud?.() ?? [], assets: { nebulae: options.nebulae }, onHit: options.onHit, quality: options.quality ?? (() => 'std'), density: options.density ?? (() => 'A'), mount: options.mount, tilt: options.tilt, side: options.side, postSize: () => { const k = GraphicsSettings.performanceMode ? 0.75 : 1; return [Math.floor(gl.canvas.width * k), Math.floor(gl.canvas.height * k)]; }, tempo: options.tempo,
    reduced: options.reduced ?? reducedMotion, glow: () => globalThis.roOdinEyeGlow, vibrate: pattern => globalThis.navigator?.vibrate?.(pattern), now: options.now,
    hero() { const e = Session.Entity, b = size(); if (!e?.position) return null; const p = projectAt(e.position, b.w, b.h); return p.front ? { x: p.x, y: p.y, h: p.cell * 2.9 } : null; },
    heroHide(on) { const c = Session.Entity?.effectColor; if (!c) return; if (on) { alpha = c[3]; c[3] = 0; } else if (alpha !== null) { c[3] = alpha; alpha = null; } },
    heroDraw(g) { const e = Session.Entity; if (!e) return; SpriteRenderer.bind3DContext(g, Camera.modelView, Camera.projection, MapRenderer.fog); SpriteRenderer.beginBatch(g); try { e.render(Camera.modelView, Camera.projection); } finally { SpriteRenderer.endBatch(); SpriteRenderer.unbind(g); } }, // 同 EntityManager.js:447-462 的呼叫順序
    mobs() { const out = [], b = size(); EntityManager.forEach(e => { if (e.objecttype !== Entity.TYPE_MOB || e.remove_tick || e.culled || e.action === e.ACTION.DIE) return; const p = projectAt(e.position, b.w, b.h); if (p.front) out.push({ id: e.GID, x: p.x, y: p.y - p.cell * 0.6, entity: e }); }); return out; },
    freeze(fn) { // Legacy 每幀呼叫的場景回呼（Renderer.js renderCallbacks）換成 fn；地圖重載會清空清單，那時還原就什麼都不做
      const i = Renderer.renderCallbacks.indexOf(MapRenderer.onRender); if (i < 0) return null; const live = Renderer.renderCallbacks[i], still = (tick, g) => fn(tick, g, live); Renderer.renderCallbacks[i] = still;
      // 定格期間封包照常套進 Legacy 的資料（位置、血量、死亡都是最新的），只是不畫；看不到的傷害數字不建（每個一張貼圖，5 秒會堆一堆），合上時畫面一次接回最新狀態
      const add = Damage.add; Damage.add = () => {};
      return () => { Damage.add = add; const k = Renderer.renderCallbacks.indexOf(still); if (k >= 0) Renderer.renderCallbacks[k] = live; }; },
    duck(k) { const a = BGM.audio; if (!a) return; if (k <= 0) { if (music) { a.volume = music.v; music = null; } return; } music ??= { v: a.volume, was: !a.paused }; a.volume = music.v * (1 - k); },
    danger: options.danger ?? (() => { const e = Session.Entity; if (!e) return true; const { hp, hp_max: max } = e.life ?? {}; return e.action === e.ACTION?.DIE || (max > 0 && hp >= 0 && hp / max < 0.3); }), // 定格時角色血量剩不到三成、倒下、不在了
    hush(on) { // 「靜」完全無聲：劃刀聲收掉、音樂抽掉（癒合時放回）；世界定格＝沒有新音效。只動 audio.volume（SoundManager.setVolume 會寫進玩家偏好，不用）；iPhone 的 audio.volume 改不動＝暫停再接著播
      const a = BGM.audio; if (on) { audio.silence(); if (a) { music ??= { v: a.volume, was: !a.paused }; a.volume = 0; if (a.volume > 0 && music.was) a.pause(); } } else if (a && music !== null) { a.volume = music.v; if (music.was && a.paused) void a.play().catch(() => {}); music = null; } },
  });
}
