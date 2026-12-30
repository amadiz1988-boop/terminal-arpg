// 天氣舞台（odin-weather-stage.mjs installWeatherArt）的假舞台：假的顯示卡、固定的鏡頭與時刻，不開瀏覽器就能一格一格跑。
import './weather-all-on.mjs';
import * as Sky from '../../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import * as E from '../../ops/ro-stack/dashboard/odin-weather-events.mjs';
import { cameraOf } from '../sky-interact-lab/test-kit.mjs';

export { Sky };
globalThis.Image ??= class { decode() { return new Promise(() => {}); } }; globalThis.document ??= { createElement: () => ({ style: {}, getContext: () => null }), addEventListener() {} };
export const eventOf = kind => { for (let c = E.cycleAt(Date.UTC(2026, 11, 30)); ; c++) { const e = E.cycleEvents(c).find(x => x.kind === kind); if (e) return e; } };

// 假的顯示卡與舞台：畫了幾次由 draw* 開頭的呼叫數
export function stageOf(W, e, { camera } = {}) {
  let ms = 0, draws = 0, lv = 1, cam = camera ?? cameraOf(0, 20), tuner = env => env, env = null; const seen = [];
  const gl = new Proxy({ drawingBufferWidth: 390, drawingBufferHeight: 844 }, { get(t, k) {
    if (k in t) return t[k]; if (typeof k !== 'string') return undefined; if (/^[A-Z0-9_]+$/.test(k)) return k;
    return (...a) => { if (k.startsWith('draw')) draws++; if (k === 'getExtension') return { COMPLETION_STATUS_KHR: 'DONE' }; if (k === 'getUniformLocation') return a[1]; if (k.startsWith('get')) return k.endsWith('InfoLog') ? '' : true; return k.startsWith('create') ? { k } : undefined; };
  }, set(t, k, v) { t[k] = v; return true; } });
  const me = { GID: 1, position: [e.view.x, e.view.y, 0], constructor: { TYPE_EFFECT: 9, TYPE_ITEM: 8, TYPE_WARP: 7, TYPE_NPC: 6, TYPE_MOB: 5 }, objecttype: 0, ACTION: { SIT: 1, ATTACK: 2, HURT: 3 }, action: 0, direction: 0 };
  const glState = { on: {}, blend: [1, 0, 1, 0], program: null, depthMask: true, buffer: null, vao: null, unit: 'TEXTURE0', tex2d: new Map() }, Sky3 = { render() {} }, Effects = { render() {} };
  const P = { Renderer: { gl, canvas: new EventTarget(), tick: 0 }, Camera: {}, Sky: Sky3, EffectManager: Effects, EntityManager: { render() {}, forEach: fn => fn(me), get: () => me }, Session: { Entity: me }, GraphicsSettings: { performanceMode: false }, MapRenderer: {},
    Altitude: { getCellHeight: () => 0, getCellType: () => 1, TYPE: { WALKABLE: 1, WATER: 4 } }, balance: { get level() { return lv; } }, elite: () => false, map: () => e.map, sky: () => true, photoSun: () => ({ up: 48, turn: 0, moon: 0 }), skyLook: () => ({ cover: 0 }), turn: (yaw, pitch) => seen.push([yaw, pitch]), tuneEnvironment: fn => { tuner = fn; }, local() {}, watch: () => true,
    gfx: { level: () => 1, clock: () => ms, coat: { lamp: null, held: null }, shadowLight: { get env() { return env; }, sun: [0.3, -0.8, 0.4], flat: false, uniforms: () => [], bind() {}, unbind() {} }, rain: { kit: { glState, WebGL: { createShaderProgram: () => ({}) } } }, foliage: { want: () => true, bind() {}, unbind() {} }, lamps: () => [], poolAt: () => 1, waterUp: () => -Infinity, actorShadow: null, thunderSound() {} } };
  const art = W.installWeatherArt(P);
  return { art, P, seen, set level(v) { lv = v; }, get env() { return env; }, look(c) { cam = c; }, // 一格：天空 → 地面 → 人之前 → 人之後
    frame(t) { ms = t; env = tuner(Sky.environment(e.map, t), e.map, t); draws = 0; const v = [gl, cam.view, cam.proj, null]; P.gfx.coat.lamp = null; Sky3.render(...v); P.gfx.coat.floor(cam.view, cam.proj); Effects.render(...v, null, true); Effects.render(...v, null, false); return { draws, ...art.diagnostics() }; } };
}
// 站在觀賞點、眼睛離地 3 格，看著太陽、月亮、那個方位
export const aimAt = (W, e, t) => { const env = Sky.environment(e.map, t), a = W.aimOf(e, t, { ...env.sun, night: env.tod.night, cover: 0, photo: { up: 48, turn: 0 } }), c = cameraOf(-a.yaw, 180 - a.pitch), v = c.view, p = [e.view.x + 0.5, -3, e.view.y + 0.5]; for (let i = 0; i < 3; i++) v[12 + i] = -(v[i] * p[0] + v[4 + i] * p[1] + v[8 + i] * p[2]); return c; };
