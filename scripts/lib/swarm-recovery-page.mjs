// G8L-211 怪群開得起來（第 3 項）的量測頁：真的舞台、真的原廠畫面迴圈（MapRenderer.onRender）、真的特效／傷害數字／怪群上限，地圖與精靈用最小的假檔，CI 不需要素材。
// 時間由頁面自己一格一格推（步進時鐘），電腦再慢每格做的事都一樣；量的是次數與存活數，不是毫秒。
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { rblKey, rblKeyOfPath } from '../../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { actBytes, sprBytes } from './odin-fx-k6a-files.mjs';
import { RECORD_PATH } from './odin-rbl-assets.mjs';

const REPO = join(import.meta.dirname, '..', '..'), DASH = join(REPO, 'ops/ro-stack/dashboard');
// 頁面從同一個時刻開始：天氣與日夜照時刻排（odin-gfx-sky.mjs weatherAt）。照真的時間走的話，測試中途開始下雨，閒置時每格就從 333 次變 459 次（12/23 06:03 誤紅一次）。
// 這一刻起 33 分鐘都是晴天，全程約 8 分鐘。
const START = Date.parse('2026-12-03T10:47:00+08:00');

// 特效檔（Loaders/Str.js 的格式）：兩層各一張圖、演 20 格；一層一般混色（SRC_ALPHA, ONE_MINUS_SRC_ALPHA＝5,6）、一層疊加（5,2＝光）
function strBytes() {
  const parts = [], u32 = (...v) => parts.push(Buffer.from(new Uint32Array(v).buffer)), f32 = (...v) => parts.push(Buffer.from(new Float32Array(v).buffer)), name = Buffer.alloc(128); name.write('spark.bmp', 'latin1');
  parts.push(Buffer.from('STRM', 'latin1')); u32(0x94, 30, 20, 2, 0, 0, 0, 0);
  for (const dst of [6, 2]) { u32(1); parts.push(name); u32(2); for (const [frame, type] of [[0, 0], [0, 1]]) { u32(frame, type); f32(320, 240, 0, 0, 1, 0, 1, 1, 0, 1, -20, 20, 20, -20, -20, -20, 20, 20, 0); u32(0); f32(0, 0, 255, 255, 255, 255); u32(5, dst, 0); } }
  return Buffer.concat(parts);
}
const TGA = Buffer.from([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 2, 0, 32, 8, ...new Array(16).fill(200)]); // 2×2
const BMP = (() => { const b = Buffer.alloc(54 + 16); b.write('BM', 'latin1'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(2, 18); b.writeInt32LE(2, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.fill(180, 54); return b; })();

// 步進時鐘：注入後先照真的時間走；__clock.hold() 之後只有 step(ms) 會前進，計時器與畫面回呼跟著走（載圖也在 hold 之後：電腦忙時載圖的慢格不會先把降級觸發掉）
export function stepClock() {
  const real = performance.now.bind(performance), date = Date.now.bind(Date), sT = setTimeout.bind(window), rAF = requestAnimationFrame.bind(window), timers = new Map(), frames = new Map(); let held = false, t = 0, d0 = 0, id = 1e6;
  performance.now = () => (held ? t : real()); Date.now = () => (held ? Math.round(d0 + t) : date());
  const live = (k, x) => sT(() => { if (held || !timers.has(k)) return; if (x.every) { x.at = real() + x.every; live(k, x); } else timers.delete(k); x.fn(...x.a); }, Math.max(0, x.at - real()));
  const add = (fn, ms, a, every) => { const k = ++id, x = { fn, a, at: performance.now() + Math.max(0, Number(ms) || 0), every: every ? Math.max(1, Number(ms) || 1) : 0 }; timers.set(k, x); if (!held) live(k, x); return k; };
  window.setTimeout = (fn, ms, ...a) => add(fn, ms, a, false); window.setInterval = (fn, ms, ...a) => add(fn, ms, a, true); window.clearTimeout = window.clearInterval = k => { timers.delete(k); };
  window.requestAnimationFrame = fn => { const k = ++id; frames.set(k, fn); if (!held) rAF(n => { if (!held && frames.delete(k)) fn(n); }); return k; }; window.cancelAnimationFrame = k => { frames.delete(k); };
  window.requestIdleCallback = fn => window.setTimeout(() => fn({ didTimeout: false, timeRemaining: () => 8 }), 1); window.cancelIdleCallback = window.clearTimeout;
  window.__clock = { wait: ms => new Promise(r => sT(r, ms)), hold(at = date()) { held = true; t = real(); d0 = at - t; }, jump(ms) { t += ms; },
    step(ms) { const end = t + ms; for (let fired = 0; fired < 500; fired++) { /* 0 毫秒互相觸發的：一步最多 500 個，剩的下一步 */ let k = null, x = null; for (const [i, v] of timers) if (v.at <= end && (!x || v.at < x.at)) [k, x] = [i, v]; if (!x) break; t = Math.max(t, x.at); if (x.every) x.at += x.every; else timers.delete(k); x.fn(...x.a); } t = end; const list = [...frames.values()]; frames.clear(); for (const fn of list) fn(t); } };
}
// 顯示卡呼叫計數（包在原型上，產品的外包層都在上面）。繪圖只數、不真的畫：這裡只看做了幾次、留了多少，CI 用 CPU 畫一格要 50 毫秒；貼圖、緩衝、著色器都是真的
export function glCounter() {
  const N = window.__gl = { calls: 0, draws: 0, uploads: 0, binds: 0 }, P = WebGL2RenderingContext.prototype;
  for (const k of Object.getOwnPropertyNames(P)) { const d = Object.getOwnPropertyDescriptor(P, k); if (typeof d.value !== 'function' || k === 'constructor') continue; const f = d.value, kind = /^draw(Arrays|Elements)/.test(k) ? 'draws' : /^(bufferData|bufferSubData|tex(Sub)?Image)/.test(k) ? 'uploads' : k === 'bindFramebuffer' ? 'binds' : null; P[k] = function (...a) { N.calls++; if (kind) N[kind]++; return kind === 'draws' ? undefined : f.apply(this, a); }; }
}
// 誰叫編著色器（包在原型上；純包裝的檔不算，往下找真正要用它的那一層）
export function compileLog() {
  const P = WebGL2RenderingContext.prototype, f = P.compileShader, WRAPPERS = /^(WebGL|PostProcess|odin-rbl-(context|effect-free|sprite-smooth)|odin-hunt-stage)\./; window.__compiled = [];
  P.compileShader = function (...a) {
    const files = String(new Error().stack).split('\n').map(line => /\/([\w.-]+\.m?js)(?:\?[^:]*)?:\d+/.exec(line)?.[1]).filter(file => file && !WRAPPERS.test(file));
    window.__compiled.push([...new Set(files)].slice(0, 2).join('<')); return f.apply(this, a);
  };
}

const PAGE = scope => `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000"><script>globalThis.CommandTracking = { readClassicAsset: () => Promise.reject(new Error('none')) };</script><script type="module">
const out = window.__page = { ready: false, error: null };
try {
  const V = '/vendor/rbl/', load = p => import(V + p).then(m => m.default), clock = window.__clock, SELF = 10, AT = [100, 100]; clock.hold(${START});
  const [{ createRblStage }, { MOB_SWARM }] = await Promise.all([import('/odin-rbl-stage.mjs'), import('/odin-mob-swarm.mjs')]);
  const [Renderer, Thread, MapRenderer, EntityManager, EffectManager, Events] = await Promise.all(['Renderer/Renderer.js', 'Core/Thread.js', 'Renderer/MapRenderer.js', 'Renderer/EntityManager.js', 'Renderer/EffectManager.js', 'Core/Events.js'].map(load));
  // 假地圖：200×200 平地。背景執行緒的「載圖」由這裡回答，送的資料形狀同 MapRenderer.js:475-562 收的
  const hooks = {}, hook = Thread.hook, send = Thread.send; Thread.hook = (type, fn) => { hooks[type] = fn; return hook(type, fn); };
  Thread.send = (type, data, done) => { if (type !== 'LOAD_MAP') return send(type, data, done); const id = 1e6 + Math.random();
    const mesh = new Float32Array([[0, 0], [400, 0], [0, 400], [0, 400], [400, 0], [400, 400]].flatMap(([x, z]) => [x, 0, z, 0, -1, 0, x / 400, z / 400, 0, 0, 0, 0]));
    setTimeout(() => { hooks.MAP_WORLD({ light: { diffuse: [1, 1, 1], ambient: [0.5, 0.5, 0.5], longitude: 45, latitude: 45, opacity: 1 }, water: { level: 0, type: 0, waveHeight: 0, waveSpeed: 0, wavePitch: 0, animSpeed: 1, images: [] }, sound: [], effect: [] }, id);
      hooks.MAP_GROUND({ mesh, meshVertCount: 6, width: 200, height: 200, shadowMap: new Uint8Array(1600 * 1600).fill(255), lightmap: new Uint8Array(256).fill(255), lightmapSize: 1, tileColor: new Uint8Array(160000).fill(255), textures: ['ground.bmp'], waterMesh: new Float32Array(0), waterVertCount: 0 }, id);
      hooks.MAP_ALTITUDE({ width: 400, height: 400, cells: new Float32Array(400 * 400 * 5) }, id); hooks.MAP_MODELS({ buffer: new Float32Array(0), infos: [] }, id); done(true); }, 20); return id; };
  const stage = createRblStage({ scope: ${JSON.stringify(scope)}, tables: null, selfLook: () => ({ sex: 1, hair: 2 }), enhance: () => 'std' }); document.body.append(stage.canvas);
  stage.size(160, 208, 1, 80, 110); const feed = stage.open(), give = e => feed.feed(e); // 小畫布：CI 用 CPU 畫
  const until = async (ok, what) => { for (let i = 0; !ok(); i++) { if (i > 3000) throw new Error('等不到：' + what); clock.step(1000 / 60); await clock.wait(20); } }; // 下載、解碼要真的時間：邊等邊走格子
  const enter = map => { feed.feed(undefined, { k: 'base', map, self: { id: SELF, kd: 'pc', cls: 0, x: AT[0], y: AT[1], dir: 0, st: 0, spd: 150, opt: 0, lv: 99 } }); return until(() => stage.active() && !MapRenderer.loading && EntityManager.get(SELF), '地圖 ' + map); };
  await enter('prt_fild08');
  // 存活數：特效、排著的事件（取消的也扣）
  let effects = 0; const kinds = new Set(), waiting = new Set(), add = EffectManager.add, later = Events.setTimeout, cancel = Events.clearTimeout;
  EffectManager.add = function (e, ...r) { effects++; kinds.add(e.constructor); const o = add.call(this, e, ...r), free = e.free; let gone = false; e.free = function (...a) { if (!gone) { gone = true; effects--; } return free?.apply(this, a); }; return o; };
  Events.setTimeout = function (fn, ms) { const id = later.call(this, () => { waiting.delete(id); return fn(); }, ms); waiting.add(id); return id; }; Events.clearTimeout = function (id) { waiting.delete(id); return cancel.call(this, id); };
  // 一律每秒 60 格：中間改走 30 格的話，畫質平衡器會當成撐不住（剛看過這支手機跑得到 60）
  const breathe = () => clock.wait(0), run = async ms => { const n = Math.round(ms * 60 / 1000); for (let i = 0; i < n; i++) { clock.step(1000 / 60); if (i % 8 === 7) await breathe(); } await breathe(); return n; };
  // 切到別的 App 一陣子再回來：時間過去、中間不畫（等快取到期用，不必一格一格推）
  const away = async ms => { for (const hidden of [true, false]) { for (const [k, v] of [['hidden', hidden], ['visibilityState', hidden ? 'hidden' : 'visible']]) Object.defineProperty(document, k, { configurable: true, get: () => v }); document.dispatchEvent(new Event('visibilitychange')); if (hidden) clock.jump(ms); } await run(3000); };
  // 一群怪：每 0.5 秒全部挨一下（技能輪流：怒爆、火箭術、冰箭術，一成爆擊、一成沒打中），三下死、0.5 秒後補一隻
  const mobs = new Map(); let next = 1000, timer = null, beats = 0; const FIELD = [1002, 1063, 1007, 1008], SKILLS = [7, 19, 7, 14];
  const spawn = k => { const id = ++next, a = k * 2.399963, d = 2 + k % 7; mobs.set(id, { k, left: 3 }); give({ e: 'in', at: Date.now(), id, kd: 'mob', cls: FIELD[id % 4], x: Math.round(AT[0] + Math.cos(a) * d), y: Math.round(AT[1] + Math.sin(a) * d), dir: id % 8, st: 0, spd: 400, opt: 0, lv: 20, src: 'sight' }); };
  const beat = () => { const now = Date.now(), sk = SKILLS[beats++ % 4]; for (const [id, m] of [...mobs]) { if (m.dying) continue; const dmg = 900 + id * 37 % 9000; give({ e: 'hp', id, hp: m.left * 300, mhp: 1000 }); give({ e: 'skl', s: SELF, t: id, sk, lv: 10, at: now, amo: 300, dmo: 200, dmg: dmg * 3, div: 3, ty: 8 });
    if (id % 10 < 2) give({ e: 'act', s: SELF, t: id, at: now, amo: 300, dmo: 200, dmg: id % 10 ? dmg : 0, div: 1, ty: id % 10 ? 10 : 0, dmg2: 0 }); if (--m.left <= 0) { m.dying = true; setTimeout(() => { if (!mobs.delete(id)) return; give({ e: 'out', id, why: 1, at: Date.now() }); setTimeout(() => { if (timer) spawn(m.k); }, 500); }, 400); } } };
  const swarm = n => { clearInterval(timer); timer = null; for (const id of mobs.keys()) give({ e: 'out', id, why: 0, at: Date.now() }); mobs.clear(); if (!n) return; for (let k = 0; k < n; k++) spawn(k); timer = setInterval(beat, 500); beat(); };
  // 一段的平均每格工作量＋這一刻的存活數（數的都是「建了還沒刪」，不必等瀏覽器回收）
  const look = async (ms = 1000) => { const N = window.__gl, a = { ...N }, n = await run(ms); const L = window.__leak.live, s = MOB_SWARM.last.state(), per = k => +((N[k] - a[k]) / n).toFixed(2); let actors = 0; EntityManager.forEach(() => { actors++; });
    return { work: { calls: per('calls'), draws: per('draws'), uploads: per('uploads'), binds: per('binds') }, live: { textures: L.tex ?? 0, buffers: L.buf ?? 0, programs: L.prog ?? 0, framebuffers: L.fb ?? 0, vaos: L.vao ?? 0, listeners: L.listener ?? 0, intervals: L.interval ?? 0, timeouts: L.timeout ?? 0, frames: L.raf ?? 0, effects, numbers: s.numbers, counted: s.effects, events: waiting.size, actors }, kinds: kinds.size, level: stage.diagnostics().gfx.level, cap: stage.diagnostics().balance.level, sky: (e => [e.weather, e.wet, e.fog].join('/'))(stage.diagnostics().gfx.env) }; };
  // 斷界定格：場景回呼整段換掉、封包照收（同 odin-strike-stage.mjs freeze），合上時 30 隻同一刻倒下
  const freeze = async ms => { const i = Renderer.renderCallbacks.indexOf(MapRenderer.onRender); if (i < 0) throw new Error('場景回呼不見了'); const scene = Renderer.renderCallbacks[i], still = () => {}; Renderer.renderCallbacks[i] = still; clearInterval(timer); timer = null; await run(ms); Renderer.renderCallbacks[Renderer.renderCallbacks.indexOf(still)] = scene; for (const id of mobs.keys()) give({ e: 'out', id, why: 1, at: Date.now() }); mobs.clear(); };
  await run(6000); out.do = { run, away, swarm, look, freeze, stage, enter }; out.ready = true;
} catch (error) { out.error = String(error?.stack ?? error); }
</script></body>`;

// mutate：{ 檔（相對 dashboard）: [原文, 換成] }，只改送出去的那份
export async function recoveryServer({ mutate = {} } = {}) {
  const record = JSON.parse(readFileSync(join(REPO, RECORD_PATH), 'utf8')), files = new Map();
  const act = actBytes({ actions: Array.from({ length: 104 }, () => ({ animations: Array.from({ length: 4 }, () => [{ x: 0, y: 0, index: 0 }]) })), sounds: 0 }), palette = Array.from({ length: 256 }, (_, i) => (i === 1 ? [128, 128, 128, 0] : [0, 0, 0, 0]));
  const body = { '.spr': sprBytes({ indexed: Array.from({ length: 12 }, () => ({ width: 20, height: 40, pixels: Array(800).fill(1) })), palette }), '.act': act, '.pal': Buffer.alloc(1024, 128), '.tga': TGA, '.bmp': BMP, '.str': strBytes() };
  for (const { key } of record.files) if (body[extname(key)]) files.set(rblKey(key), body[extname(key)]);
  const served = {}; for (const [file, [from, to]] of Object.entries(mutate)) { const text = readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n'); if (text.split(from).length !== 2) throw new Error(`變異錨點不是剛好一處：${file} ${from.slice(0, 60)}`); served[`/${file}`] = text.replace(from, () => to); }
  const page = PAGE({ maps: ['prt_fild08', 'prt_fild05'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] });
  const server = createServer((req, res) => {
    const asked = new URL(req.url, 'http://x').pathname, path = decodeURIComponent(asked), send = (type, bytes) => { res.writeHead(200, { 'content-type': type }); res.end(bytes); };
    if (path === '/') return send('text/html; charset=utf-8', page);
    const key = rblKeyOfPath(asked); if (key && files.has(key)) return send('application/octet-stream', files.get(key));
    const file = resolve(DASH, `.${path}`); if (!/\.m?js$/.test(file) || !file.startsWith(DASH)) { res.writeHead(404); return res.end(); }
    try { return send('text/javascript', served[path] ?? readFileSync(file)); } catch { res.writeHead(404); return res.end(); }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise(ok => { server.closeAllConnections?.(); server.close(ok); }) };
}
