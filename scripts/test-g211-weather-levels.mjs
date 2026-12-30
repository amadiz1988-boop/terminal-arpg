// G8L-211 天氣進行中，畫質平衡器升降到哪一級都不准消失（使用者 12/30：iPhone 10:49 半分鐘內降到第 4 級，日蝕演到一半變回完整的太陽）。
// 用假的顯示卡跑真的天氣舞台（odin-weather-stage.mjs）：每一種天氣從警戒走到解除，級別一直換，每一刻該有的都要在。不開瀏覽器。變異在最後。
import assert from 'node:assert/strict';
import test from 'node:test';
import './lib/weather-all-on.mjs';
import * as Sky from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import * as E from '../ops/ro-stack/dashboard/odin-weather-events.mjs';
import { cameraOf, withMutant } from './sky-interact-lab/test-kit.mjs';

const LEVELS = [0, 1, 2, 3, 4], WONDERS = ['eclipse', 'meteors', 'bloodmoon', 'rainbow', 'aurora'];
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
const aimAt = (W, e, t) => { const env = Sky.environment(e.map, t), a = W.aimOf(e, t, { ...env.sun, night: env.tod.night, cover: 0, photo: { up: 48, turn: 0 } }), c = cameraOf(-a.yaw, 180 - a.pitch), v = c.view, p = [e.view.x + 0.5, -3, e.view.y + 0.5]; for (let i = 0; i < 3; i++) v[12 + i] = -(v[i] * p[0] + v[4 + i] * p[1] + v[8 + i] * p[2]); return c; };
const at = (e, step) => { const out = []; for (let t = e.phases.warn + 90e3; t < e.phases.clear - 60e3; t += step) out.push(t); return out; };

export const CHECKS = {
  日蝕血月極光彩虹流星每一秒都在而且級別怎麼換都一樣(W) {
    for (const kind of WONDERS) {
      const e = eventOf(kind), still = stageOf(W, e), moving = stageOf(W, e); let shown = 0; const list = at(e, 1000);
      for (const [i, t] of list.entries()) { const cam = aimAt(W, e, t); still.look(cam); moving.look(cam); still.level = 1; moving.level = LEVELS[i % 5]; const a = still.frame(t), b = moving.frame(t), when = `${kind} 高峰${((t - e.phases.peak) / 1000).toFixed(0)}秒 第 ${LEVELS[i % 5]} 級`; assert.equal(b.wonder, a.wonder, `${when}：天上的東西不見了`); assert.deepEqual(moving.env.tod, still.env.tod, `${when}：天色變了`); assert.equal(b.faults, 0, when); if (a.wonder) shown++; }
      assert.ok(shown > list.length * (kind === 'meteors' ? 0.3 : 0.6), `${kind} 只有 ${shown}/${list.length} 秒看得到`);
    }
  },
  日蝕從缺一角到復圓中途一秒都沒斷(W) {
    const e = eventOf('eclipse'), s = stageOf(W, e), on = []; for (const t of at(e, 1000)) { s.look(aimAt(W, e, t)); s.level = 4; if (s.frame(t).wonder) on.push(t); }
    for (let i = 1; i < on.length; i++) assert.equal(on[i] - on[i - 1], 1000, `斷在高峰後 ${(on[i] - e.phases.peak) / 1000} 秒`); assert.ok(on[0] <= e.phases.warn + 91e3 && on.at(-1) >= e.phases.clear - 90e3, '頭尾都在');
    assert.ok(s.frame(e.phases.peak + 60e3) && Math.max(...s.env.tod.sky) < 0.7 * Math.max(...Sky.environment(e.map, e.phases.peak + 60e3).tod.sky), '全蝕時天要暗');
  },
  其他天氣第四級也照畫(W) {
    for (const kind of Object.keys(W.LOCAL).filter(k => !WONDERS.includes(k))) { const e = eventOf(kind), count = lv => { const s = stageOf(W, e); s.level = lv; let n = 0; for (const t of at(e, 5000)) { s.look(aimAt(W, e, t)); const q = s.frame(t); assert.equal(q.faults, 0, `${kind} 第 ${lv} 級出錯`); if (q.draws > 0) n++; } return n; };
      const full = count(1), least = count(4); assert.ok(full > 0, `${kind} 假舞台沒畫到`); assert.equal(least, count(3), `${kind} 第 4 級要和第 3 級一樣`); assert.ok(least >= full * 0.8, `${kind} 第 4 級只剩 ${least}/${full}`); }
  },
};
const real = await import('../ops/ro-stack/dashboard/odin-weather-stage.mjs');
for (const [name, check] of Object.entries(CHECKS)) test(name, () => check(real));

const FILE = 'odin-weather-stage.mjs', MUTANTS = [
  ['第四級又不畫', 'const level = () => Math.min(3, Math.max(gfx.level(), Math.floor(balance.level) || 1));', 'const level = () => Math.max(gfx.level(), Math.min(4, Math.max(1, Math.floor(balance.level) || 1)));', '其他天氣第四級也照畫'],
  ['天象第四級關掉', 'WONDERS.includes(e.kind) && P.sky()) guard', 'WONDERS.includes(e.kind) && P.sky() && balance.level < 4) guard', '日蝕血月極光彩虹流星每一秒都在而且級別怎麼換都一樣'],
  ['第四級天色回到晴天', "if (!on || clean(map) === '') return env;", "if (!on || balance.level > 3 || clean(map) === '') return env;", '日蝕血月極光彩虹流星每一秒都在而且級別怎麼換都一樣'],
];
for (const [name, from, to, check] of MUTANTS) test(`變異：${name}`, () => withMutant(FILE, [FILE, from, to], W => assert.throws(() => CHECKS[check](W), { name: 'AssertionError' }, '改壞了要紅')));
