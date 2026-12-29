// G8L-211 每格工作量：把正式的繪圖模組裝在假的 GL 上跑四個情境，數真的送給顯示晶片的東西（只數次數，不量時間）。
// 假物件沿用 odin-gfx-test-rig.mjs（rig、camera、effectLayer）；這裡只多一層計數，放在最底下：trackGlState「一樣就不送」省掉的不算。
// 上限在 scripts/frame-budget.json，規則在 docs/PERF_RULES.md。
import { registerHooks } from 'node:module';
import modelsFs from '../../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.fs.raw.js';
import modelsVs from '../../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.vs.raw.js';
import { camera, effectLayer, rig } from './odin-gfx-test-rig.mjs';

const DASH = new URL('../../ops/ro-stack/dashboard/', import.meta.url).href;
export const ITEMS = Object.freeze({ draws: '繪圖次數', vertices: '頂點數', commands: 'GL 指令數', waits: '等待顯示晶片的指令', uploadBytes: '上傳位元組', buffers: '新配的緩衝' });
// 要等顯示晶片回話的：工作單點名四個＋ docs/PERF_RULES.md 那張表。getParameter 不分問什麼都算：每格本來就該是 0
const WAITS = /^(readPixels|getError|getParameter|finish|isEnabled|isTexture|isFramebuffer|isRenderbuffer|checkFramebufferStatus|getQueryParameter|getTexParameter|getBufferSubData|clientWaitSync|fenceSync)$/;
const NEW = /^(create(Buffer|Texture|Framebuffer|Renderbuffer|VertexArray)|bufferData|texStorage[23]D|renderbufferStorage(Multisample)?)$/; // 在顯示晶片那邊要一塊新的（重新 bufferData 也是整塊換新）
const zero = () => Object.fromEntries(Object.keys(ITEMS).map(k => [k, 0]));

// 一次上傳幾個位元組：陣列照實際送的那一段；只給大小（配空的）是 0；圖片類（畫布、影像）照 寬×高×4
const sizeOf = (name, a) => {
  if (!/^(buffer(Sub)?Data|(compressed)?[tT]ex(Sub)?Image[23]D)$/.test(name)) return 0;
  const at = a.findIndex(v => ArrayBuffer.isView(v) || v instanceof ArrayBuffer || (v && typeof v === 'object' && v.width > 0)), v = a[at]; if (at < 0) return 0;
  if (name.startsWith('buffer') && ArrayBuffer.isView(v)) { const [from = 0, n = 0] = name === 'bufferSubData' ? a.slice(3) : a.slice(3, 5); return (n || (v.length ?? v.byteLength) - from) * (v.BYTES_PER_ELEMENT ?? 1); }
  return v.byteLength ?? v.width * v.height * 4;
};
const vertsOf = (name, a) => ({ drawArrays: a[2], drawElements: a[1], drawArraysInstanced: a[2] * a[3], drawElementsInstanced: a[1] * a[4], drawRangeElements: a[3] })[name];

export function countGl(base) {
  const sum = zero(), own = { canvas: base.canvas, drawingBufferWidth: 390, drawingBufferHeight: 844 }, made = new Map();
  const answers = { getProgramParameter: () => true, getShaderParameter: () => true, getExtension: () => null };
  const wrap = name => (...a) => {
    sum.commands++; const n = vertsOf(name, a); if (n !== undefined) { sum.draws++; sum.vertices += n; }
    if (WAITS.test(name)) sum.waits++;
    if (NEW.test(name) || (/^(compressed)?[tT]exImage[23]D$/.test(name))) sum.buffers++;
    sum.uploadBytes += sizeOf(name, a); return (answers[name] ?? base[name])(...a);
  };
  const gl = new Proxy(own, { get(o, k) { // 模組自己換掉的（trackGlState）用它的，它往下叫的那一層才數
    if (k in o || typeof k !== 'string') return o[k]; const v = base[k]; if (typeof v !== 'function') return v;
    if (!made.has(k)) made.set(k, wrap(k)); return made.get(k);
  } });
  return { gl, sum, reset: () => Object.assign(sum, zero()) };
}

// 四個情境。runs：數的那 2 秒裡一定要真的跑過的東西（少一樣就紅：情境空了，上限再低也沒有意義）。鏡頭：抬頭＝站在地上往上看；俯視＝手機平常的高角度。30 隻怪會走動、主角每 0.5 秒打全部一輪
const HOUR = h => Date.parse('2026-12-09T00:00:00+08:00') + h * 3600e3;
export const SCENES = Object.freeze({
  '夜雨抬頭看天': { map: 'prt_fild08', at: HOUR(20), weather: 'rain', runs: ['雨', '玻璃', '玻璃水珠', '影子', '濺水'], cam: { eye: [100, 2, 90], pitch: 25, fov: 45 }, walk: true },
  '30 隻怪': { map: 'prt_fild08', at: HOUR(13), weather: 'clear', runs: ['玻璃', '影子', '技能光', '傷害數字上限'], cam: { eye: [100, 48, 60] }, walk: true, mobs: 30 },
  '晴天俯視': { map: 'prontera', at: HOUR(13), weather: 'clear', runs: ['玻璃', '影子'], cam: { eye: [100, 48, 60] }, walk: true },
  '站著不動': { map: 'prontera', at: HOUR(13), weather: 'clear', runs: ['玻璃', '影子'], cam: { eye: [100, 48, 60] } },
});
export const WARM = 300, FRAMES = 120, STEP = 1000 / 60; // 先跑 5 秒暖機（第一次用到才建的東西），再數 2 秒

const ACTION = { IDLE: 0, WALK: 1, SIT: 2, DIE: 8 };
const person = (GID, objecttype, x, y) => ({ GID, objecttype, action: 0, ACTION, job: 1002, _job: 1002, position: [x, y, 0], direction: 4, headDir: 0, boundingRect: { x1: 0, x2: 40, y1: 0, y2: 90 }, walk: { total: 0 }, animation: { tick: 0, frame: 0, repeat: true, play: true }, files: { body: { act: 'fake.act', spr: 'fake.spr' } } });
// 假貼圖：每個動作都是一塊長方形的人（同 test-g211-odin-gfx-touch.mjs）
const PICTURE = { frames: [{ type: 0, width: 35, height: 70, data: new Uint8Array(35 * 70).fill(1) }], old_rgba_index: 1 }, POSES = { actions: Array(104).fill({ delay: 100, animations: Array(3).fill({ pos: [], layers: [{ index: 0, spr_type: 0, scale: [1, 1], color: [1, 1, 1, 1], pos: [0, -30], is_mirror: false }] }) }) };

// 正式模組，每叫一次都是全新的一份（模組自己記的東西不會帶到下一個情境）；patch：{ 檔名, from, to } 改壞一處再載一份（故意改壞的案例用），正式檔不動
let copy = 0; const patches = new Map();
registerHooks({
  resolve(to, context, next) { const r = next(to, context), v = /\?budget=\d+$/.exec(context.parentURL ?? '')?.[0]; return v && r.url.startsWith(DASH) && !r.url.includes('/vendor/') ? { ...r, url: r.url + v } : r; },
  load(url, context, next) {
    const r = next(url, context), p = patches.get(/\?budget=\d+$/.exec(url)?.[0]); if (!p || !url.startsWith(DASH + p.file)) return r;
    const text = String(r.source); if (text.split(p.from).length !== 2) throw new Error(`改壞的地方要剛好一處：${p.file} ${p.from}`);
    p.hit = true; return { ...r, source: text.replace(p.from, () => p.to) };
  },
});
export async function loadModules(patch = null) {
  const v = `?budget=${++copy}`, p = patch && { ...patch }; if (p) patches.set(v, p); // 改壞的那一份
  const [gfx, glass, swarm] = await Promise.all(['odin-gfx.mjs', 'odin-glass.mjs', 'odin-mob-swarm.mjs'].map(f => import(DASH + f + v)));
  if (p && !p.hit) throw new Error(`沒載到 ${p.file}`); return { gfx, glass, swarm };
}

// 跑一個情境，回每一項平均每格多少（數 FRAMES 格的總和再除，差一次也看得出來）。同樣的程式每次跑出來一模一樣：時刻與亂數都是固定的
export function measure(modules, scene) {
  const s = SCENES[scene], t0 = 1e6, real = { random: Math.random, now: Date.now, perf: performance.now }; // oxlint-disable-line typescript/unbound-method -- 只是記下來，跑完放回去
  let t = t0, seed = 7;
  Math.random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648; Date.now = () => t; performance.now = () => t;
  try {
    let count; const hero = person(1, 0, 100, 100), mobs = Array.from({ length: s.mobs ?? 0 }, (_, i) => person(100 + i, 5, 97 + (i % 6), 98 + Math.floor(i / 6))), all = [hero, ...mobs];
    const cam = camera(s.cam), Camera = { direction: 0, zoom: 125, getLatitude: () => 60, modelView: cam.view, projection: cam.proj }, fx = effectLayer(), clock = () => s.at + t - t0;
    const TYPE = { HEAL: 1, MISS: 2, DAMAGE: 4, ENEMY: 8, COMBO: 16, COMBO_B: 32, SP: 64, CRIT: 128 }, gone = []; // 假的傷害數字：一個一筆，1.5 秒後消失（Damage.js delay）
    const Damage = { TYPE, add() { gone.push(t + 1500); }, render(g) { while (gone[0] <= t) gone.shift(); for (let i = 0; i < gone.length; i++) g.drawArrays(g.TRIANGLES, 0, 6); } };
    class Flash { constructor() { this.end = t + 300; } render(g) { g.enable(g.BLEND); g.blendFunc(g.SRC_ALPHA, g.ONE); g.drawArrays(g.TRIANGLES, 0, 6); this.needCleanUp = t >= this.end; } free() {} } // 假的命中特效：0.3 秒的一塊光
    fx.spamSkillHit = () => fx.add(new Flash());
    const list = []; let on = [];
    const Post = { register(m, g) { list.push(m); m.init(g); }, clean() {}, // 後製管線：照 PostProcess.js 的 prepare、render（玻璃包在 render 外面，少了這支它就不會登記）
      prepare(g) { on = list.filter(m => m.isActive()); this.beforeRenderPass(g, on.length ? { fake: 1 } : null); }, render(g) { on.forEach((m, k) => m.render(g, { scene: k }, k === on.length - 1 ? null : { fake: k })); },
      beforeRenderPass(g, to) { g.bindFramebuffer(g.FRAMEBUFFER, to); g.viewport(0, 0, 390, 844); g.clear(g.COLOR_BUFFER_BIT); }, afterRenderPass(g) { g.useProgram(null); g.bindFramebuffer(g.FRAMEBUFFER, null); } };
    const Entity = { TYPE_MOB: 5, prototype: { hideShadow: false } };
    const r = rig({ install: o => { count = countGl(o.gl); return modules.gfx.installGfx({ ...o, gl: count.gl }); }, io: { now: () => t, serverNow: clock, hero: () => hero, Damage, Entity, EffectManager: fx, PostProcess: Post, Camera, Client: { loadFile: name => (name.endsWith('.act') ? POSES : name.endsWith('.spr') ? PICTURE : null) }, touching: true,
      EntityManager: { forEach: cb => { for (const e of all) if (cb(e) === false) return; }, get: id => all.find(e => e.GID === id) ?? null }, MapRenderer: { currentMap: `${s.map}.gat` } } }), { gl } = count;
    const glass = modules.glass.installGlass({ gl, PostProcess: Post, Damage, lean: () => false, createProgram: (g, vs, fs) => r.WebGL.createShaderProgram(g, vs, fs), map: () => s.map, now: () => t, clock, camera: () => cam.view, projection: () => cam.proj });
    modules.swarm.installMobSwarm({ Damage, EffectManager: fx, Entity, self: () => hero.GID, now: () => t }); modules.swarm.installEffectKeep({ EffectManager: fx, now: () => t });
    r.WebGL.createShaderProgram(gl, modelsVs, modelsFs); // 房子那支：每格的參數也要數
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); // 原廠開機設一次（Renderer.js:179-183）
    const ran = new Set(), swarm = modules.swarm.MOB_SWARM.last; let shadows = 0;
    r.gfx.forceWeather(s.weather); glass.force({ weather: s.weather }); r.Ground.init(gl, { width: 200, height: 200, textures: [] });
    const fog = { near: 400, far: 700, exist: false, use: true, color: new Float32Array(3) }, light = { direction: [-0.5, -0.707, -0.5] };
    for (let i = 0; i < WARM + FRAMES; i++) {
      if (i === WARM) count.reset(); t += STEP;
      if (s.walk) { hero.position[0] = 100 + 2 * Math.sin(i / 40); hero.action = ACTION.WALK; mobs.forEach((m, k) => { m.position[1] = 98 + Math.floor(k / 6) + Math.sin(i / 30 + k); m.action = ACTION.WALK; }); }
      if (mobs.length && i % 30 === 0) for (const m of mobs) { fx.spamSkillHit(5, m.GID, t, hero.GID); for (let k = 0; k < 5; k++) Damage.add(100, m, t, 0, TYPE.DAMAGE); }
      Post.prepare(gl); // 順序照 MapRenderer.js 的 onRender
      shadows = count.sum.draws; r.Ground.render(gl, cam.view, cam.proj, null, fog, light); shadows = count.sum.draws - shadows; fx.render(gl, cam.view, cam.proj, fog, t, true);
      for (const e of all) r.Ground.getShadowFactor(e.position[0], e.position[1]); // 原廠畫每個人之前問一次
      fx.render(gl, cam.view, cam.proj, fog, t, false); Damage.render(gl, cam.view, cam.proj, fog, t);
      Post.render(gl); if (i < WARM) continue;
      const g = r.gfx.diagnostics(), w = glass.diagnostics();
      for (const [name, yes] of [['雨', g.rain.drawn > 0], ['玻璃', w.active && w.drawn], ['玻璃水珠', w.water?.n > 0], ['影子', shadows > 0], ['技能光', g.light.active], ['濺水', g.touch?.crowns > 0], ['傷害數字上限', swarm.state().dropped.numbers > 0]]) if (yes) ran.add(name);
    }
    return { perFrame: Object.fromEntries(Object.entries(count.sum).map(([k, v]) => [k, Math.round(v / FRAMES * 100) / 100])), ran };
  } finally { Math.random = real.random; Date.now = real.now; performance.now = real.perf; }
}

// ---- 上限（scripts/frame-budget.json）----
// base：登記時的實際值；raises：調高紀錄 { 情境, 項目, 到, 理由 }，同一格寫了好幾筆就看最後一筆
export function limitsOf(file) {
  const out = structuredClone(file.base);
  for (const x of file.raises) {
    const was = out[x.情境]?.[x.項目], say = `調高紀錄 ${x.情境}／${x.項目}`;
    if (was === undefined) throw new Error(`${say}：沒有這個情境或項目`);
    if (!(x.到 > was)) throw new Error(`${say}：到 ${x.到} 沒有比原本的 ${was} 高；要降直接改 base`);
    if (String(x.理由 ?? '').trim().length < 10) throw new Error(`${say}：要寫理由（為什麼值得手機每一格多做這些）`);
    out[x.情境][x.項目] = x.到;
  }
  return out;
}
// 超過的每一項一句話；沒有超過＝空的
export const over = (scene, got, limit) => Object.entries(ITEMS).filter(([k]) => !(got[k] <= limit[ITEMS[k]])).map(([k, name]) => `「${scene}」每格${name}：上限 ${limit[name]}，現在 ${got[k]}，多了 ${Math.round((got[k] - limit[name]) * 100) / 100}`);
// 直接改 base 來調高：和分支分出來那時的檔比，高了又沒有調高紀錄的
export const sneaked = (now, before) => Object.entries(before).flatMap(([scene, items]) => Object.entries(items).filter(([k, v]) => now.base[scene]?.[k] > v).map(([k, v]) => `「${scene}」${k}：base 從 ${v} 改成 ${now.base[scene][k]}，請還原 base，改在 raises 加一筆並寫理由`));
