#!/usr/bin/env node
// G8L-211 角色與怪物每格少算（g211-fps-actors：odin-actor-view.mjs＋打包時插進 EntityRender.js 的三個呼叫）。
// 不開瀏覽器：原廠 EntityRender.js、EntityManager.js、EntitySound.js 的原文真的跑，只把它們的 import 換成假的繪圖、地形、檔案。
// 同一串亂數事件（走路、出手、挨打、死亡淡出、換裝、隱身、名字、附掛圖、檔案晚到）餵給兩份：一份原廠、一份裝了新做法，每一格比：
//   1. 每個人的位置、動作、動作進度、遠近、聲音、附掛圖那一步，都和原廠一樣；
//   2. 新的畫的每一筆＝原廠的那一筆，順序也一樣。少畫的每一筆，四個角照著色器的公式（SpriteBatch.vs）換到畫面上都碰不到畫面，人形影子、平放的圓影也伸不進來；
//   3. 離畫面很遠的一定沒畫（不然等於沒做），腳下亮度只問畫得到的人；頭上的字與血條照原廠的矩陣畫；
//   4. 小視窗那一遍：走路、動作不多推進一次，看得到的都畫了、遠的先畫，不碰頭上的 DOM；主畫面的先後不受影響；
//   5. 畫不到的玩家，身上每個檔至少每 KEEP 格摸一次（30 秒沒人用就被清掉，轉回來會少一頂帽子）。
//   6. 動作圖沒換就照抄上次寫進批次的那幾筆（odin-actor-still.mjs），和每格照原廠整套算的一筆不差，而且真的大半是照抄的；亮度與環境色錯開問，挨打、走動、主角自己的當格就問。
// 變異：把 odin-actor-view.mjs、odin-actor-still.mjs 一條一條改壞，都要被抓到。真頁面的逐格對照（狀態、聲音、鏡頭、像素）在工作包 g211-fps-actors/bench。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { ACTOR_LEAN_SWAPS, ACTOR_STILL_SWAPS, ACTOR_VIEW_SWAPS, actorLean, actorLeanFill, actorStill, actorStillFill, actorView, actorViewFill } from './gen-odin-rbl-bundle.mjs';

const DASH = resolve(import.meta.dirname, '../ops/ro-stack/dashboard'), read = f => readFileSync(join(DASH, f), 'utf8').replaceAll('\r\n', '\n');
const NO_LIGHT = { reliefOf: () => 0 }, VIEW = read('odin-actor-view.mjs'), STILL = read('odin-actor-still.mjs'), RENDER = read('vendor/rbl/Renderer/Entity/EntityRender.js'), MANAGER = read('vendor/rbl/Renderer/EntityManager.js'), SOUND = read('vendor/rbl/Renderer/Entity/EntitySound.js');
const TYPE = Object.fromEntries([...read('vendor/rbl/Renderer/Entity/Entity.js').matchAll(/static (TYPE_[A-Z]+) = (-?\d+);/g)].map(m => [m[1], Number(m[2])]));
const VIRTUE = [...read('vendor/rbl/Renderer/Entity/EntityState.js').matchAll(/^_stateToVirtue\[StatusConst\.Status\.(\w+)\] = StatusConst\.OPT3\.(\w+);/gm)], LEAN = 'Renderer/Entity/EntityRender.js';
const HEADS = ['life', 'emblem', 'display', 'dialog', 'cast', 'room'], PARTS = ['shield', 'robe', 'weapon', 'weapon_effect', 'weapon_trail', 'head', 'accessory', 'accessory2', 'accessory3'];
const sorted = L => [...L].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
const random = seed => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// 原文照跑：import 換成從 deps 拿
globalThis.__actorView = new Map(); globalThis.window ??= { innerWidth: 390, innerHeight: 699 }; let seq = 0;
const load = (code, deps) => {
  const id = ++seq; globalThis.__actorView.set(id, deps);
  const text = code.replace(/^import (?:(\w+)|\{([^}]*)\}) from '[^']*';$/gm, (_, one, many) => (one ? `const ${one} = globalThis.__actorView.get(${id}).${one};` : `const {${many.replaceAll(' as ', ': ')}} = globalThis.__actorView.get(${id});`));
  assert.doesNotMatch(text, /^import /m); return import(`data:text/javascript;base64,${Buffer.from(`${text}\n// ${id}`).toString('base64')}`);
};

const plain = async (f, deps = {}) => (await load(read(f), deps)).default, glMatrix = await load(read('vendor/rbl/Vendors/gl-matrix.js'), {}), StatusConst = await plain('vendor/rbl/DB/Status/StatusState.js', { StatusConst: await plain('vendor/rbl/DB/Status/StatusConst.js') });
const glow = Object.fromEntries(VIRTUE.map(([, state, bit]) => [StatusConst.Status[state], StatusConst.OPT3[bit]])); // 狀態 → virtue 的哪一位（EntityState.js 原表）

// ---- 假素材：大小、縮放、旋轉、錨點、聲音都亂給；八個方向的張數一樣（真素材也是）
const ACTIONS = { IDLE: 0, WALK: 1, SIT: 2, ATTACK: 3, HURT: 4, DIE: 5, SKILL: 6, ATTACK1: -2, ATTACK2: -2, ATTACK3: -2 }, KINDS = 7;
function makeFile(R, most, { hang = false, loud = () => false } = {}) { // hang：玩家身上的部位（同一個動作各部位張數、快慢一樣；站著、坐著是 3 的倍數＝三個頭的方向，那兩種身體不帶聲音；loud：哪幾種動作帶聲音。真素材也是：bench/acts.mjs）
  const frame = (type, k) => { const w = 2 + Math.floor(R() * most * k), h = 2 + Math.floor(R() * most * k); return { type, width: w, height: h, originalWidth: w, originalHeight: h }; };
  const spr = { frames: [...Array.from({ length: 5 }, () => frame(0, 1)), ...Array.from({ length: 2 }, () => frame(1, 1.4))], old_rgba_index: 5, rgba_index: 5, palette: {}, texture: {} }, act = { sounds: ['a.wav', 'b.wav'], actions: [] };
  for (let a = 0; a < KINDS; a++) { const count = hang ? [3, 6, 3, 5, 3, 4, 6][a] : 1 + Math.floor(R() * 5), delay = hang ? 90 + a * 20 : 60 + Math.floor(R() * 200), noise = Array.from({ length: count }, () => (loud(a) && R() < 0.4 ? Math.floor(R() * 2) : -1)); // 聲音八個方向都一樣
    for (let d = 0; d < 8; d++) act.actions.push({ delay, animations: noise.map(sound => ({
      sound, pos: hang || R() < 0.7 ? [{ x: Math.round(R() * 30 - 15), y: Math.round(-R() * most) }] : [],
      layers: Array.from({ length: 1 + Math.floor(R() * 2) }, () => { const own = R() < 0.2; return { index: R() < 0.1 ? -1 : Math.floor(R() * (own ? 2 : 5)), spr_type: own ? 1 : 0, is_mirror: R() < 0.3 ? 1 : 0, color: [1, 1, 1, 1], angle: R() < 0.2 ? Math.round(R() * 360) : 0, scale: [0.6 + R(), 0.6 + R()], pos: [Math.round(R() * most / 2 - most / 4), Math.round(-R() * most)] }; }),
    })) }); }
  return { spr, act };
}
function library(R) {
  const files = new Map(), put = (name, f) => { files.set(`${name}.spr`, f.spr); files.set(`${name}.act`, f.act); };
  for (let k = 0; k < 6; k++) put(`mob${k}`, makeFile(R, [30, 60, 90, 140, 220, 420][k], { loud: () => true }));
  for (let k = 0; k < 3; k++) for (const p of ['body', ...PARTS]) put(`${p}${k}`, makeFile(R, p === 'body' ? 80 : p.startsWith('weapon') ? [60, 120, 400][k] : p === 'accessory2' ? 160 : 50, { hang: true, loud: a => (p === 'body' && a > 2 && a < 6) || (p === 'robe' && k === 2 && a === 6) })); // 袍子有的自己帶聲音（真素材約一成）
  const disk = makeFile(R, 40); for (const f of disk.spr.frames) Object.assign(f, { width: 60, height: 32, originalWidth: 60, originalHeight: 32 }); for (const a of disk.act.actions) for (const x of a.animations) { x.pos = []; x.layers = [{ index: 0, spr_type: 0, is_mirror: 0, color: [1, 1, 1, 1], angle: 0, scale: [1, 1], pos: [0, 0] }]; } put('shadow', disk);
  return files;
}

const hill = (x, y) => 1.5 + 1.5 * Math.sin(x / 7) * Math.cos(y / 9); // 地面高低：人站在上面，圓影也畫在上面
// ---- 一份世界。view：odin-actor-view.mjs 的原文（null＝純原廠）
let clock = 0;
async function world({ view, still = STILL, patch = c => c, files, late = () => false, reach = null, blob = false, mouse = false, light = () => 1, fresh = false, rest = false }) { // fresh：剛進場的先量遠近（遠的先畫，EntityManager.js:304，進場那一格也算）；拿原廠當對照時用
  const W = { quads: [], sounds: [], dom: [], attached: [], missing: [], asked: new Map(), factor: 0, binds: 0, again: 0, now: null, reach, mouse }, notes = view === null ? null : await load(still, NO_LIGHT), mod = view === null ? null : { ...notes, ...await load(view, notes) };
  class Entity {
    get virtue() { return this._virtue; } // 真的是每隻自己帶一份的存取器（EntityState.js:597）
    set virtue(v) { this._virtue = v; }
    constructor(o) {
      Object.assign(this, { position: Float32Array.from(o.at), direction: o.dir, headDir: 0, action: 0, job: 1002, _job: 1002, xSize: 5, ySize: 5, depth: 0, virtue: 0, remove_tick: 0, remove_delay: 500, culled: false, hideEntity: false, shield: 0, robe: 0, weapon: 0, accessory: 0, accessory2: 0, accessory3: 0, _castGlow: 0, _splitImageAge: -1, bodyHeight: 0,
        ACTION: ACTIONS, effectColor: Float32Array.of(1, 1, 1, 1), walk: { dist: 0, speed: 150 }, steps: 0, ticks: 0, boundingRect: { x1: 0, y1: 0, x2: 0, y2: 0 } }, o.set);
      this.files = { shadow: { spr: 'shadow.spr', act: 'shadow.act', size: o.disk ?? 1 } }; for (const p of ['body', ...PARTS]) this.files[p] = { spr: null, act: null, pal: null, size: 1 }; Object.assign(this.files.body, { spr: `${o.body}.spr`, act: `${o.body}.act`, size: o.size ?? 1 });
      this.animations = { process: () => { this.ticks++; } }; this.attachments = { list: [], renderBefore() {}, render: () => { W.attached.push(this.GID); W.now = this; for (const big of this.attachments.list) { SpriteRenderer.position.set(this.position); SpriteRenderer.xSize = this.xSize; SpriteRenderer.ySize = this.ySize; SpriteRenderer.offset.fill(0); SpriteRenderer.size.fill(big); SpriteRenderer.color.fill(1); SpriteRenderer.angle = 0; SpriteRenderer.render(); } W.now = null; } }; // 附掛圖（光環、技能圈）可以比身體大很多
      for (const k of HEADS) this[k] = { display: false, canvas: { style: {} }, render: m => { W.dom.push([this.GID, k, ...m]); } };
      initSound.call(this); initRender.call(this); this.setAction({ action: 0, repeat: true, play: true });
      const draw = this.renderEntity; this.renderEntity = function () { W.now = this; try { return draw.call(this); } finally { W.now = null; } };
    }
    getOpt3(state) { return state !== 0 && (this.virtue & glow[state]) !== 0; }
    setAction(a) { this.action = a.action; this.animation = { tick: clock, frame: a.frame ?? 0, repeat: a.repeat ?? false, play: a.play ?? true, next: a.next ?? false, delay: a.delay ?? 0, save: a.save ?? null, speed: 0, length: 0 }; this.sound.free(); }
    walkProcess() { this.steps++; if (this.action !== ACTIONS.WALK) return; const q = this.direction * Math.PI / 4, s = 1 / this.walk.speed * 16; this.position[0] += Math.cos(q) * s; this.position[1] += Math.sin(q) * s; this.position[2] = hill(...this.position); this.walk.dist += s; }
    entitiesWalkProcess() {}
    clean() {}
  }
  Object.assign(Entity, TYPE); Entity.prototype.hideShadow = !blob; Entity.PickingPriority = { Normal: {}, Support: {} };
  const Client = { loadFile(name) { W.asked.set(name, clock); if (late(name)) { W.missing.push(name); return null; } return files.get(name) ?? null; } };
  const queue = { count: 0, data: new Float32Array(24 * 4096) }, SpriteRenderer = { position: new Float32Array(3), offset: new Float32Array(2), size: new Float32Array(2), color: new Float32Array(4), image: { palette: null, size: [0, 0] }, angle: 0, xSize: 5, ySize: 5, zIndex: 0, runWithDepth(a, b, c, f) { f(); }, bind3DContext() { W.binds++; }, beginBatch() { queue.count = 0; }, endBatch() {}, unbind() {},
    render(one) { const { position: p, offset: o, size: s, xSize: x, ySize: y } = this, q = Array.from(Float32Array.of(o[0] / 175 * x, o[1] / 175 * y, s[0] / 175 * x, s[1] / 175 * y, this.angle)), color = [...this.color]; if (queue.count > 4000) queue.count = 0; if (!this.shadowQueue) queue.data.set([...p, this.zIndex, ...q.slice(0, 4), ...color, 0, 0, 1, 1, q[4], 0, this.shadow, 0, 1, 0, 0], queue.count++ * 24); W.quads.push({ e: W.now, disk: Boolean(this.shadowQueue), at: [...p], q, one: Boolean(one), color, light: this.shadow }); },
    g8lAgain(rows) { W.again++; for (let i = 0; i < rows.length; i += 24) W.quads.push({ e: W.now, disk: false, at: [...this.position], q: [...rows.slice(i + 4, i + 8), rows[i + 16]], one: false, color: Array.from(rows.subarray(i + 8, i + 12)), light: this.shadow }); } }; // 真的那一支（SpriteRenderer.js 換進去的）在 test-g211-actor-still.mjs
  const deps = { glMatrix, StatusConst, SpriteRenderer, Client, Entity, Camera: { direction: 0 }, Ground: { getShadowFactor(x, y) { W.factor++; return light(x, y); } }, Altitude: { getCellHeight: hill }, Session: { Entity: null }, DB: {}, GraphicsSettings: { performanceMode: false }, PathFinding: {}, KEYS: {}, Mouse: { screen: { x: NaN, y: NaN } }, SoundManager: { playPosition(name, at) { W.sounds.push(`${name}@${at[0]},${at[1]}`); } },
    GR2ModelRenderer: { attach: () => null, detach() {}, isMissing: () => false }, EntityComposer: { active: false, begin() {}, end() {}, capture: () => false, suspend: f => f(), endFrame() {}, remove() {} }, SpriteBatch: { active: true, atlasFor: () => null, paletteRow: () => 0, g8lMain: queue, SOURCE_OWN: 0, SOURCE_INDEX: 1, PALETTE_OWN: -2 }, Damage: { add() {} }, ...mod };
  const { default: initSound } = await load(SOUND, deps), { default: initRender } = await load(mod ? patch(actorStillFill(LEAN, actorLeanFill(LEAN, actorViewFill(RENDER)))) : RENDER, deps), { default: EM } = await load(mod ? patch(actorLeanFill('Renderer/EntityManager.js', MANAGER)) : MANAGER, deps);
  mod?.installActorStill({ Entity, Camera: deps.Camera, Session: deps.Session, Client, SpriteBatch: deps.SpriteBatch, SpriteRenderer, Damage: deps.Damage }); W.hit = (e, at) => deps.Damage.add(1, e, at);
  W.view = mod?.installActorView({ EntityManager: EM, Entity, EntityComposer: deps.EntityComposer, SpriteRenderer, SpriteBatch: deps.SpriteBatch, Client, Camera: deps.Camera, Session: deps.Session, rest, shadow: () => W.reach, picking: () => W.mouse });
  const draw = cam => { deps.Camera.direction = cam.direction; if (fresh) EM.forEach(e => { if (e.depth === 0) e.depth = apply(cam.projection, ...feet(cam, e.position))[3]; }); EM.render({}, cam.modelView, cam.projection, {}, false); EM.render({}, cam.modelView, cam.projection, {}, true); };
  return Object.assign(W, { mod, step: mod?.step, EM, Entity, Session: deps.Session, list: () => { const L = []; EM.forEach(e => { L.push(e); }); return L; }, take(...keys) { return keys.map(k => { const v = W[k]; W[k] = []; return v; }); },
    frame(cam) { W.factor = W.binds = 0; draw(cam); }, pane(cam) { W.view.pane(true); try { draw(cam); } finally { W.view.pane(false); } } });
}

// ---- 鏡頭：看著 focus，離 dist，低頭 tilt、轉 yaw；世界座標同著色器 Project（x+0.5、−高度、y+0.5）
function camera({ focus, dist, tilt, yaw, fov, aspect, shift = [0, 0] }) {
  const c = Math.cos(tilt), s = Math.sin(tilt), cy = Math.cos(yaw), sy = Math.sin(yaw), M = new Float32Array(16), P = new Float32Array(16);
  const rows = [[cy, 0, sy], [s * sy, c, -s * cy], [-c * sy, s, c * cy]], at = [focus[0] + 0.5, -focus[2], focus[1] + 0.5]; // 遊戲的往上是 −y：著色器裡圖往上伸也是 +y（鏡頭座標），所以把世界的 y 翻過來
  for (let r = 0; r < 3; r++) { const [a, b, d] = rows[r]; M[r] = a; M[4 + r] = -b; M[8 + r] = d; M[12 + r] = -(a * at[0] - b * at[1] + d * at[2]) - (r === 2 ? dist : 0); } M[15] = 1;
  const f = 1 / Math.tan(fov / 2); P[0] = f / aspect; P[5] = f; P[8] = shift[0]; P[9] = shift[1]; P[10] = -1.002; P[11] = -1; P[14] = -2.002;
  return { modelView: M, projection: P, direction: ((Math.round(yaw / (Math.PI / 4)) % 8) + 8) % 8 };
}
const apply = (m, x, y, z, w = 1) => [0, 1, 2, 3].map(r => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r] * w);
const SIDES = [p => p[3] - 1e-6, p => p[3] + p[0], p => p[3] - p[0], p => p[3] + p[1], p => p[3] - p[1]];
const touches = poly => { for (const side of SIDES) { const out = []; for (const [i, p] of poly.entries()) { const q = poly[(i + 1) % poly.length], a = side(p), b = side(q); if (a >= 0) out.push(p); if (a >= 0 !== b >= 0) out.push(p.map((c, k) => c + (q[k] - c) * a / (a - b))); } poly = out; if (!poly.length) return false; } return true; };
const feet = (cam, [x, y, z]) => apply(cam.modelView, x + 0.5, -z, y + 0.5);
const corners = ([ox, oy, sx, sy, angle]) => { const t = -angle / 180 * Math.PI, c = Math.cos(t), s = Math.sin(t); return [[-0.5, 0.5], [0.5, 0.5], [0.5, -0.5], [-0.5, -0.5]].map(([a, b]) => [c * a * sx - s * b * sy + ox, s * a * sx + c * b * sy - oy]); };
const seen = (cam, quad) => { const v = feet(cam, quad.at); return touches(corners(quad.q).map(([x, y]) => apply(cam.projection, v[0] + x, v[1] + y, v[2]))); };
const onGround = (cam, e, points) => touches(points.map(([x, y]) => apply(cam.projection, ...feet(cam, [e.position[0] + x, e.position[1] + y, e.position[2]]))));
// 平放在地上的圓影（odin-gfx-glsl.mjs g211Lay：往遠處拉長 1.3 倍）
const laid = (cam, quad) => { const m = cam.modelView, r = [m[0], m[8]], f = [m[1], m[9]], n = Math.hypot(...r) || 1, k = Math.hypot(...f) || 1; return corners(quad.q).map(([x, y]) => [r[0] / n * x + f[0] / k * y * 1.3, r[1] / n * x + f[1] / k * y * 1.3]); };

// ---- 一段亂數劇情：三份世界（原廠主畫面、原廠拿小視窗的鏡頭畫、新做法）餵同樣的事，每一格比。
// panes：新的那份每三格先畫一遍小視窗。動作剛好在小視窗那一遍演完的，主畫面同一格就換下一個動作（原廠多畫一遍時也是），比沒有小視窗的早一格：那一格的圖不比，聲音最後比總數。
//   殘影也不比：原廠是先畫的那一遍留底，留到的是小視窗那顆鏡頭的面向（原廠多畫一遍時也是）
async function play({ view, still, patch, seed, frames = 140, kinds = ['TYPE_MOB', 'TYPE_MOB', 'TYPE_PC', 'TYPE_NPC', 'TYPE_ITEM', 'TYPE_EFFECT'], panes = false, reach = null, blob = false, mouse = false }) {
  const R = random(seed), files = library(random(seed + 1)), hidden = new Set(['body2.act', 'head1.spr', 'mob3.act', 'weapon2.spr']), start = clock = 1e6, late = name => hidden.has(name) && clock < start + 900;
  const opt = { files, late, reach, blob, mouse }, old = await world({ ...opt, view: null, fresh: true }), aside = await world({ ...opt, view: null, fresh: true }), now = await world({ ...opt, view, still, patch }), all = [old, aside, now];
  let next = 1; const each = f => { for (const w of all) f(w); }, born = (kind, at) => {
    const GID = next++, pc = kind === 'TYPE_PC', k = Math.floor(R() * (pc ? 3 : 6)), wear = Math.floor(R() * 3), [x, y] = at ?? [R() * 60 - 30, R() * 60 - 30], o = { at: [x, y, hill(x, y)], dir: Math.floor(R() * 8), body: `${pc ? 'body' : 'mob'}${k}`, size: R() < 0.2 ? 1.8 : 1, disk: [0.5, 1, 5][Math.floor(R() * 3)], set: { GID, objecttype: TYPE[kind], xSize: k === 5 ? 8 : 5, ySize: k === 5 ? 8 : 5, ...(pc ? { shield: 1, robe: 1, weapon: 1, accessory: 1, accessory2: 2, accessory3: 3 } : {}) } };
    each(w => { const e = new w.Entity(o); if (pc) for (const p of PARTS) Object.assign(e.files[p], { spr: `${p}${wear}.spr`, act: `${p}${wear}.act` }); w.EM.add(e); if (GID === 1) w.Session.Entity = e; }); return GID;
  };
  born('TYPE_PC', [0, 0]); for (let i = 0; i < 44; i++) born(kinds[i % kinds.length]);
  const act = () => { // 每格兩件事
    const L = now.list(), GID = L[Math.floor(R() * L.length)].GID, k = R(), dir = Math.floor(R() * 8), a = R(), one = f => each(w => { const e = w.EM.get(GID); if (e) f(e, w); });
    if (k < 0.3) one(e => { e.direction = dir; e.setAction({ action: ACTIONS.WALK, repeat: true }); });
    else if (k < 0.45) one(e => { e.setAction({ action: a < 0.6 ? ACTIONS.ATTACK : ACTIONS.SKILL, next: { action: ACTIONS.IDLE, repeat: true } }); });
    else if (k < 0.55) one(e => { e.setAction({ action: ACTIONS.HURT, delay: clock + 150, save: { action: ACTIONS.IDLE, repeat: true } }); });
    else if (k < 0.6 && GID !== 1) one(e => { e.setAction({ action: ACTIONS.DIE }); e.remove_tick = clock; });
    else if (k < 0.65) one(e => { e.display.display = !e.display.display; });
    else if (k < 0.7) one(e => { e.life.display = !e.life.display; });
    else if (k < 0.74) one(e => { if (e.objecttype === TYPE.TYPE_PC) Object.assign(e.files.weapon, { spr: `weapon${dir % 3}.spr`, act: `weapon${dir % 3}.act` }); });
    else if (k < 0.78) one(e => { e.effectColor[3] = a < 0.5 ? 0 : 1; });
    else if (k < 0.8) one(e => { e.hideEntity = a < 0.5; });
    else if (k < 0.83) one(e => { e.attachments.list = a < 0.5 ? [900] : []; });
    else if (k < 0.86) one(e => { e._castGlow = a < 0.5 ? 1 : 0; });
    else if (k < 0.92 && L.length < 50) born(a < 0.5 ? 'TYPE_MOB' : 'TYPE_PC');
    else if (k > 0.96) one(e => { const { OPT3: O } = StatusConst; e.virtue = [0, 0, O.QUICKEN, O.BERSERK, O.ENERGYCOAT, O.ASSUMPTIO, O.MARIONETTE, O.BUNSIN][dir]; });
    else if (k > 0.93) one(e => { e[['_enableHalo', '_enableTrail', '_fastMoveTrail'][dir % 3]] = a < 0.7; });
  };
  const shot = () => camera({ focus: [R() * 16 - 8, R() * 16 - 8, 1], dist: 8 + R() * 50, tilt: 0.1 + R() * 1.1, yaw: R() * 6.28, fov: 0.25 + R() * 0.8, aspect: 0.4 + R(), shift: [R() - 0.5, R() - 0.5] });
  const fact = e => [e.GID, ...e.position, e.action, e.steps, e.ticks, e.walk.dist, e.depth, e.animation.frame, e.animation.play, e.animation.tick, e.animation.save === null, ...(panes || e.objecttype === TYPE.TYPE_PC ? [] : [e.sound._lastActionId, e.sound._lastAnimationId, e.sound._animCounter])].join(), n = { skipped: 0, drawn: 0, far: 0, panes: 0, cut: 0, again: 0 };
  let cam = shot(); const heard = [[], []];
  for (let i = 0; i < frames; i++) {
    if (reach && i % 14 === 3) for (const w of all) { w.reach = null; w.Entity.prototype.hideShadow = false; } if (reach && i % 14 === 10) for (const w of all) { w.reach = reach; w.Entity.prototype.hideShadow = true; } // 畫質平衡器把人形影子收掉，換成腳下圓影，再換回來
    clock += 16; if (i < frames - 40) { act(); act(); } if (i % 5 === 0) cam = shot(); const side = panes && i % 3 === 0 ? shot() : null, tag = `第 ${i} 格`;
    if (side) { // 先畫小視窗，再畫主畫面（odin-hunt-stage.mjs second）
      now.pane(side); aside.frame(side); const [mine] = now.take('quads'), [full] = aside.take('quads'), drew = new Set(mine.map(q => q.e.GID)); aside.take('sounds', 'dom', 'attached', 'missing'); now.take('attached', 'missing'); n.panes++;
      assert.deepEqual(now.take('dom')[0], [], `${tag} 小視窗不碰頭上的 DOM`);
      const per = L => { const m = new Map(); for (const q of L) (m.get(q.e.GID) ?? m.set(q.e.GID, []).get(q.e.GID)).push(q); return m; }, a = per(mine), b = per(full); for (const id of drew) assert.ok(b.has(id), `${tag} 小視窗多畫了 ${id} 號（到期的、藏起來的）`);
      for (const [id, L] of b) if (drew.has(id)) assert.deepEqual(a.get(id).map(q => [q.at, q.q, q.color]), L.map(q => [q.at, q.q, q.color]), `${tag} 小視窗裡 ${id} 號和原廠畫的一樣`); else for (const q of L) assert.ok(!seen(side, q), `${tag} 小視窗少畫了看得到的 ${id} 號`);
      for (const fx of [false, true]) { const far = [...new Set(mine.map(q => q.e))].filter(e => (e.objecttype === TYPE.TYPE_EFFECT) === fx).map(e => -feet(side, e.position)[2]); for (let k = 1; k < far.length; k++) assert.ok(far[k] <= far[k - 1] + 1e-3, `${tag} 小視窗遠的先畫`); }
      n.cut += b.size - a.size;
    } else { aside.frame(cam); aside.take('quads', 'sounds', 'dom', 'attached', 'missing'); }
    old.frame(cam); const was = now.again; now.frame(cam); n.again += now.again - was;
    const [q0, s0, d0, t0, m0] = old.take('quads', 'sounds', 'dom', 'attached', 'missing'), [q1, s1, d1, t1, m1] = now.take('quads', 'sounds', 'dom', 'attached', 'missing'), byId = L => sorted(L.map(fact));
    assert.deepEqual(byId(now.list()), byId(old.list()), `${tag} 狀態`); heard[0].push(...s0); heard[1].push(...s1); if (!panes) assert.deepEqual(sorted(s1), sorted(s0), `${tag} 聲音`); assert.deepEqual(sorted(d1.map(x => x.join())), sorted(d0.map(x => x.join())), `${tag} 頭上的 DOM`); assert.deepEqual(sorted(t1), sorted(t0), `${tag} 附掛圖那一步`); assert.deepEqual(sorted(new Set(m1)), sorted(new Set(m0)), `${tag} 還沒到的檔照樣去要`);
    const skip = new Set(now.list().filter(e => Number.isNaN(e.boundingRect.x1)).map(e => e.GID)), row = q => [q.e.GID, ...q.at, ...q.q, q.one, ...q.color].join();
    const just = new Set(panes ? now.list().filter(e => e.animation.tick === clock || e._trailData).map(e => e.GID) : []);
    assert.deepEqual(q1.filter(q => !just.has(q.e.GID)).map(row), q0.filter(q => !skip.has(q.e.GID) && !just.has(q.e.GID)).map(row), `${tag} 畫的每一筆、順序`);
    if (mouse) for (const e of now.list()) if (!skip.has(e.GID) && !just.has(e.GID)) assert.deepEqual(e.boundingRect, old.EM.get(e.GID)?.boundingRect ?? e.boundingRect, `${tag} 滑鼠外框`);
    for (const q of q0) if (skip.has(q.e.GID)) { assert.ok(!seen(cam, q), `${tag} ${q.e.GID} 號其實看得到：${JSON.stringify([q.disk, q.at, q.q])}`); if (q.disk) assert.ok(!onGround(cam, q.e, laid(cam, q)), `${tag} ${q.e.GID} 號平放的圓影看得到`); }
    const tops = new Map(); for (const q of q0) if (!q.disk) { const t = tops.get(q.e.GID) ?? { e: q.e, up: 0, side: 0 }; for (const [x, y] of corners(q.q)) { t.up = Math.max(t.up, y); t.side = Math.max(t.side, Math.abs(x)); } tops.set(q.e.GID, t); }
    if (now.reach) for (const { e, up, side: s } of tops.values()) if (skip.has(e.GID)) for (let k = 0; k < 16; k++) { const L = Math.min(reach.reach * up, reach.most), c = Math.cos(k * Math.PI / 8), d = Math.sin(k * Math.PI / 8); assert.ok(!onGround(cam, e, [[-d * s, c * s], [d * s, -c * s], [c * L + d * s, d * L - c * s], [c * L - d * s, d * L + c * s]]), `${tag} ${e.GID} 號的影子伸進畫面`); }
    for (const e of old.list()) { if (!e.effectColor[3]) continue; if (skip.has(e.GID)) n.skipped++; else n.drawn++;
      const v = feet(cam, e.position), P = cam.projection, out = Math.max(...[0, 1].flatMap(i => [1, -1].map(s => { const k = [P[i] * s, P[4 + i] * s, P[8 + i] * s + P[11]], c = P[12 + i] * s; return -(k[0] * v[0] + k[1] * v[1] + k[2] * v[2] + c) / Math.hypot(...k); })), v[2]);
      if (out > 20 && /^mob[01]/.test(e.files.body.act) && !e.attachments.list.length && !(e._castGlow || e.virtue || e._enableHalo || e._enableTrail || e._fastMoveTrail) && !HEADS.some(k => e[k].display) && e !== old.Session.Entity && clock > start + 1000) { n.far++; assert.ok(skip.has(e.GID) || e.hideEntity, `${tag} ${e.GID} 號在 ${out.toFixed(0)} 格外還在畫`); } }
    assert.ok(now.factor <= now.list().filter(e => !skip.has(e.GID)).length, `${tag} 畫不到的不問腳下亮度`);
    assert.equal(now.binds, now.list().some(e => e.objecttype === TYPE.TYPE_EFFECT) ? 2 : 1, `${tag} 沒有特效類的實體，第二趟不綁程式`);
  }
  assert.deepEqual(sorted(heard[1]), sorted(heard[0]), '全部的聲音'); assert.ok(n.skipped > frames * 5 && n.drawn > frames * 3 && n.again > n.drawn * (panes ? 0.1 : 0.3) && n.far > 5 && heard[0].length > 20 && (!panes || (n.panes > 20 && n.cut > n.panes)), `劇情太單調：${JSON.stringify({ ...n, heard: heard[0].length })}`);
}
// 剛好開始不畫的那個位置：往八個方向各找一次「再近一點就會畫」的地方，把牠每個動作、每一張都擺一遍，沒有一張碰得到畫面；影子照最高的那一張算
async function edge({ view, still }) {
  const R = random(77), files = library(random(78)); let tried = 0;
  for (const { kind, reach = null, blob = false } of [{ kind: 'TYPE_MOB' }, { kind: 'TYPE_PC' }, { kind: 'TYPE_MOB', reach: { reach: 1.5, most: 9 } }, { kind: 'TYPE_MOB', blob: true }]) for (let k = 0; k < (kind === 'TYPE_PC' ? 3 : 6); k++) {
    const w = await world({ view, still, files, reach, blob }), pc = kind === 'TYPE_PC'; w.Session.Entity = {}; clock += 1e4;
    const e = new w.Entity({ at: [0, 0, 1.5], dir: 0, body: `${pc ? 'body' : 'mob'}${k}`, size: 1.4, disk: blob ? 5 : 1, set: { GID: 7, objecttype: TYPE[kind], ...(pc ? { shield: 1, robe: 1, weapon: 1, accessory: 1, accessory2: 2, accessory3: 3 } : {}) } }); const wear = n => { if (pc) for (const p of PARTS) Object.assign(e.files[p], { spr: `${p}${p === 'robe' ? 0 : n}.spr`, act: `${p}${p === 'robe' ? 0 : n}.act` }); }; wear((k + 1) % 3); w.EM.add(e);
    const cam = camera({ focus: [0, 0, 1.5], dist: 26 + R() * 14, tilt: 0.5 + R() * 0.6, yaw: R() * 6.28, fov: 0.5, aspect: 0.6 }), at = (q, d) => { e.position[0] = Math.cos(q) * d; e.position[1] = Math.sin(q) * d; }, gone = () => { clock += 16; w.frame(cam); w.take('quads', 'sounds'); return Number.isNaN(e.boundingRect.x1); }; at(0, 90); gone(); wear(k); // 先穿一套、再換一套：大小要重新量
    for (let q = 0; q < 8; q++) {
      let near = 0, away = 90; const turn = (q + 0.3) * Math.PI / 4; at(turn, away); if (!gone()) continue; while (away - near > 0.02) { const mid = (near + away) / 2; at(turn, mid); if (gone()) away = mid; else near = mid; } at(turn, away); tried++;
      let up = 0, side = 0; for (let a = 0; a < KINDS; a++) for (let d = 0; d < 8; d++) for (let f = 0; f < 6; f++) {
        e.setAction({ action: a, play: false, frame: f }); e.direction = d; e.renderEntity(); const [quads] = w.take('quads', 'sounds');
        for (const x of quads) { assert.ok(!seen(cam, x), `邊上：${kind} ${k} 方向 ${q} 動作 ${a} 第 ${f} 張看得到`); if (x.disk) assert.ok(!onGround(cam, e, laid(cam, x)), `邊上：${k} 的圓影看得到`); else for (const [cx, cy] of corners(x.q)) { up = Math.max(up, cy); side = Math.max(side, Math.abs(cx)); } }
      }
      e.setAction({ action: 0, repeat: true }); if (reach) for (let i = 0; i < 32; i++) { const L = Math.min(reach.reach * up, reach.most), c = Math.cos(i * Math.PI / 16), s = Math.sin(i * Math.PI / 16); assert.ok(!onGround(cam, e, [[-s * side, c * side], [s * side, -c * side], [c * L + s * side, s * L - c * side], [c * L - s * side, s * L + c * side]]), `邊上：${k} 的影子伸進畫面`); }
    }
  }
  assert.ok(tried > 100, `只試了 ${tried} 個方向`);
}
async function kept({ view, still }) { // 畫不到的玩家：檔案不能被當成沒人用；袍子自己帶聲音的照樣出聲
  const files = library(random(5)), w = await world({ view, still, files }), { KEEP } = await load(view, await load(still ?? STILL, NO_LIGHT)); clock = 2e6; w.Session.Entity = {};
  const e = new w.Entity({ at: [500, 500, 0], dir: 0, body: 'body0', set: { GID: 9, objecttype: TYPE.TYPE_PC, weapon: 1 } }); for (const p of PARTS) Object.assign(e.files[p], { spr: `${p}0.spr`, act: `${p}0.act` }); w.EM.add(e);
  const cam = camera({ focus: [0, 0, 0], dist: 30, tilt: 0.8, yaw: 0, fov: 0.5, aspect: 0.6 }); for (let i = 0; i < KEEP * 2 + 5; i++) { clock += 16; w.frame(cam); }
  assert.equal(w.quads.length, 0, '真的在畫面外'); for (const p of ['body', ...PARTS]) for (const f of ['spr', 'act']) assert.ok(clock - w.asked.get(e.files[p][f]) <= KEEP * 16, `${p}.${f} 太久沒摸`); assert.ok(KEEP * 1000 / 30 < 25000, 'KEEP 格在每秒 30 格時不到 25 秒');
  const heard = []; for (const v of [null, view]) { const u = await world({ view: v, still, files }), d = new u.Entity({ at: [500, 500, 0], dir: 0, body: 'body0', set: { GID: 9, objecttype: TYPE.TYPE_PC, robe: 1 } }); u.Session.Entity = {}; clock = 3e6; Object.assign(d.files.robe, { spr: 'robe2.spr', act: 'robe2.act' }); u.EM.add(d); d.setAction({ action: ACTIONS.SKILL, next: { action: ACTIONS.IDLE, repeat: true } }); for (let i = 0; i < 90; i++) { clock += 16; u.frame(cam); } heard.push(u.sounds); }
  assert.ok(heard[0].length > 0); assert.deepEqual(heard[1], heard[0], '袍子的聲音');
}
// 狀態光、特效開的光暈與殘影：一隻在畫面裡走路，每一種各開一次，畫的每一筆（含混色）都和原廠一樣，而且真的比什麼都沒開多畫
async function glowing({ view, still, patch }) {
  const files = library(random(9)), cam = camera({ focus: [0, 0, 1.5], dist: 40, tilt: 0.7, yaw: 0.3, fov: 0.5, aspect: 0.6 }), { OPT3: O } = StatusConst; let plain = 0;
  for (const { name, set } of [{ name: '什麼都沒開', set: {} }, ...['QUICKEN', 'OVERTHRUST', 'ENERGYCOAT', 'EXPLOSIONSPIRITS', 'BERSERK', 'MARIONETTE', 'ASSUMPTIO', 'BUNSIN', 'HALLUCINATIONWALK', 'SOULLINK'].map(k => ({ name: k, set: { virtue: O[k] } })), ...['_enableHalo', '_enableTrail', '_fastMoveTrail'].map(k => ({ name: k, set: { [k]: true } }))]) {
    const rows = []; for (const o of [{ view: null }, { view, still, patch }]) { const w = await world({ ...o, files }); clock = 5e6; w.Session.Entity = {}; const e = new w.Entity({ at: [0, 0, hill(0, 0)], dir: 1, body: 'mob1', set: { GID: 5, objecttype: TYPE.TYPE_MOB, ...set } }); w.EM.add(e); e.setAction({ action: ACTIONS.WALK, repeat: true }); for (let i = 0; i < 40; i++) { clock += 16; w.frame(cam); } rows.push(w.quads.map(q => [...q.at, ...q.q, q.one, ...q.color].join())); }
    assert.deepEqual(rows[1], rows[0], `${name}：畫的每一筆`); if (!Object.keys(set).length) plain = rows[0].length; else if (!['MARIONETTE', 'SOULLINK', 'BUNSIN'].includes(name)) assert.ok(rows[0].length > plain, `${name} 沒有多畫，這一條等於沒測`);
  }
}
// 亮度與環境色：站著的每 6 格問一次、錯開；走動的跨過四分之一格就問、挨打的從數字出現那一刻起每格問、主角每格問；問到的馬上用，沒問的用上次的
async function lit({ view, still }) {
  const files = library(random(9)), cam = camera({ focus: [0, 0, 1.5], dist: 60, tilt: 0.7, yaw: 0.3, fov: 0.6, aspect: 1 }); for (const { animations } of files.get('mob0.act').actions) for (const { layers } of animations) for (const l of layers) Object.assign(l, { index: 0, spr_type: 0 }); let now = 0; clock = 7e6; const w = await world({ view, still, files, light: (x, y) => Math.fround(x * 100 + y + now * 1000) });
  // struck 一招兩段：第一下、第二下都要亮
  const L = Array.from({ length: 30 }, (_, i) => { const e = new w.Entity({ at: [i % 6 - 3, Math.floor(i / 6) - 2, 1.5], dir: 1, body: 'mob0', set: { GID: i + 1, objecttype: TYPE.TYPE_MOB } }); w.EM.add(e); return e; }); w.Session.Entity = L[0]; const walker = L[7], struck = L[13], seenAt = new Map(L.map(e => [e, []]));
  for (let i = 0; i < 80; i++) { clock += 16; now++; if (i === 20) walker.setAction({ action: ACTIONS.WALK, repeat: true }); if (i === 45) walker.setAction({ action: ACTIONS.IDLE, repeat: true }); if (i === 30) for (const later of [48, 208]) w.hit(struck, clock + later); w.quads.length = 0; w.frame(cam); if (i > 7) assert.ok(w.factor <= 5 + 1 + 2, `第 ${i} 格一次問了 ${w.factor} 個：沒有錯開`);
    for (const e of L) { const q = w.quads.find(x => x.e === e && !x.disk); assert.ok(q, '都在畫面裡'); const at = (q.light - Math.fround(Math.fround(e.position[0]) * 100 + e.position[1])) / 1000; seenAt.get(e).push(now - Math.round(at)); } } // 用的是幾格以前問的
  for (const e of L) { const old = seenAt.get(e); assert.ok(Math.max(...old) <= 5, `${e.GID} 號的亮度最舊 ${Math.max(...old)} 格`); if (e !== L[0] && e !== walker && e !== struck) assert.equal(Math.max(...old), 5, '站著的隔幾格才問'); }
  assert.ok(seenAt.get(L[0]).every(v => v === 0), '主角每格都是新的'); assert.ok(seenAt.get(struck).slice(33, 51).every(v => v === 0), '挨打那一刻起每格都是新的'); assert.ok(Math.max(...seenAt.get(struck).slice(54)) === 5, '亮完就回到隔幾格問');
}
// 看不到就不畫（使用者 12/25）：30 個城裡的 NPC，3 個在畫面裡。另外 27 個每格的繪製（影子的剪影也是從 renderEntity 記的）、影子方向、走路與動作、附掛圖、查檔全是 0。
// 然後鏡頭慢慢跟、甩、跳鏡、拉近，十秒：和原廠每格比，少畫的每一筆都碰不到畫面，影子也伸不進來；有畫的一筆不差
async function resting({ view, still, patch }) {
  const files = library(random(21)), sun = { dx: 0.9, dz: -0.6 }, asks = [0], reach = { reach: Math.hypot(sun.dx, sun.dz), most: 4, toward: () => { asks[0]++; return [sun]; } }, opt = { files, reach }; clock = 9e6;
  for (const n of ['mob0', 'mob1', 'mob2']) files.get(`${n}.act`).sounds = []; const old = await world({ ...opt, view: null, fresh: true }), now = await world({ ...opt, view, still, patch, rest: true }), R = random(22), work = new Map();
  for (const w of [old, now]) { const me = new w.Entity({ at: [0, 0, hill(0, 0)], dir: 0, body: 'body0', set: { GID: 99, objecttype: TYPE.TYPE_PC } }); w.EM.add(me); w.Session.Entity = me; }
  for (let i = 0; i < 30; i++) { const q = i * 0.7 + R(), d = i < 3 ? 1.5 : 17 + R() * 14, x = Math.cos(q) * d, y = Math.sin(q) * d; for (const w of [old, now]) { const e = new w.Entity({ at: [x, y, hill(x, y)], dir: i % 8, body: `mob${i % 3}`, set: { GID: i + 1, objecttype: TYPE.TYPE_NPC, ...(i % 2 ? { hideShadow: true } : {}) } }); w.EM.add(e); if (w === now) { work.set(i + 1, 0); const draw = e.renderEntity; e.renderEntity = function () { work.set(i + 1, work.get(i + 1) + 1); return draw.call(this); }; } } }
  const quiet = camera({ focus: [0, 0, 1.5], dist: 26, tilt: 0.9, yaw: 0.4, fov: 0.35, aspect: 0.5 }), sum = () => now.list().filter(e => e.GID > 3 && e.GID < 99).map(e => [e.GID, e.steps, e.ticks, work.get(e.GID), e.depth, e.animation.frame].join()); for (let i = 0; i < 12; i++) { clock += 16; now.frame(quiet); }
  const was = sum(), in0 = [1, 2, 3].map(k => work.get(k)); now.take('attached', 'quads'); now.asked.clear(); asks[0] = 0;
  for (let i = 0; i < 60; i++) { clock += 16; now.frame(quiet); }
  assert.deepEqual(sum(), was, '畫面外 27 位：繪製、走路、動作一次都沒有'); assert.deepEqual(new Set(now.take('attached')[0]), new Set([1, 2, 3, 99]), '畫面外的附掛圖也不碰'); assert.equal(asks[0], 0, '畫面外的影子也不算'); assert.deepEqual([1, 2, 3].map((k, i) => work.get(k) - in0[i]), [60, 60, 60], '畫面裡的 3 位每格照畫');
  now.take('quads'); for (let i = 0; i < 72; i++) old.frame(quiet); old.take('quads');
  let yaw = 0.4, dist = 26, fov = 0.35, focus = [0, 0, 1.5], missed = 0, both = 0;
  for (let i = 0; i < 1500; i++) {
    clock += 16; const k = i % 300; if (i % 97 === 0) { yaw = R() * 6.28; focus = [R() * 16 - 8, R() * 16 - 8, 1.5]; dist = 14 + R() * 24; } if (k < 90) yaw += 0.06; else if (k < 200) { focus = [focus[0] + 0.1, focus[1] - 0.07, 1.5]; } else fov = 0.35 + 0.2 * Math.sin(i / 9);
    const cam = camera({ focus, dist, tilt: 0.7, yaw, fov, aspect: 0.5 }); if (i % 40 === 0) { const g = 4 + Math.floor(R() * 27), x = focus[0] + R() * 6 - 3, y = focus[1] + R() * 6 - 3; for (const w of [old, now]) w.EM.get(g).position.set([x, y, hill(x, y)]); } // 伺服器把人搬進畫面：當格就畫
    old.frame(cam); now.frame(cam); const [a] = old.take('quads'), [b] = now.take('quads'), row = q => [q.e.GID, ...q.at, ...q.q, q.one, ...q.color].join(), drew = new Set(b.map(q => q.e.GID)), left = a.filter(q => drew.has(q.e.GID)); assert.deepEqual(sorted(b.map(row)), sorted(left.map(row)), `第 ${i} 格：畫的每一筆`); both += b.length;
    const tall = new Map(); for (const q of a) if (!drew.has(q.e.GID)) { missed++; assert.ok(!seen(cam, q), `第 ${i} 格 ${q.e.GID} 號看得到卻沒畫`); if (q.disk) assert.ok(!onGround(cam, q.e, laid(cam, q)), `第 ${i} 格 ${q.e.GID} 號的圓影`); else for (const [x, y] of corners(q.q)) { const t = tall.get(q.e) ?? [0, 0]; tall.set(q.e, [Math.max(t[0], y), Math.max(t[1], Math.abs(x))]); } }
    for (const [e, [up, side]] of tall) { const n = Math.hypot(sun.dx, sun.dz), L = Math.min(n * up, reach.most) / n, X = sun.dx * L, Y = sun.dz * L, sx = -sun.dz / n * side, sy = sun.dx / n * side; assert.ok(!onGround(cam, e, [[sx, sy], [-sx, -sy], [X - sx, Y - sy], [X + sx, Y + sy]]), `第 ${i} 格 ${e.GID} 號的影子伸進畫面`); }
  }
  assert.ok(missed > 5000 && both > 3000, `${missed}／${both}`);
}
// 怪一隻一隻進場（圖都載好了）：進場那一格就要遠的先畫。原廠用上一格量的遠近排，新來的是 0＝當成最近的最後畫，前面淡得看不見的怪早寫好深度，新來的就缺一塊（12/24 正式頁拍到）
async function arriving({ view, still }) {
  const files = library(random(9)), cam = camera({ focus: [0, 0, 1.5], dist: 40, tilt: 0.4, yaw: 0.3, fov: 0.6, aspect: 1 }), R = random(12); clock = 8e6; const w = await world({ view, still, files }); w.Session.Entity = {};
  const order = () => { clock += 16; w.quads.length = 0; w.frame(cam); return [...new Set(w.quads.filter(q => !q.disk).map(q => q.e))].map(e => -feet(cam, e.position)[2]); };
  for (let i = 1; i < 30; i++) { w.EM.add(new w.Entity({ at: [R() * 12 - 6, R() * 12 - 6, 1.5], dir: i % 8, body: `mob${i % 3}`, set: { GID: i, objecttype: TYPE.TYPE_MOB } })); const far = order(); for (let k = 1; k < far.length; k++) assert.ok(far[k] <= far[k - 1] + 0.11, `第 ${i} 隻進場那一格：第 ${k} 個畫的（${far[k].toFixed(1)} 格遠）比前一個（${far[k - 1].toFixed(1)}）還遠`); } // 0.11：差不多遠的照編號排（EntityManager.js:304，最多 0.099）
}
// 每一關。變異各指名一關去抓
const real = Date.now, STAGES = { 邊上: edge, 主畫面: async o => { await play({ ...o, seed: 11, reach: { reach: 1.4, most: 8 } }); await play({ ...o, seed: 23, blob: true }); await play({ ...o, seed: 53, mouse: true, frames: 90 }); }, 小視窗: async o => { await play({ ...o, seed: 37, mouse: true, reach: { reach: 3, most: 11 }, panes: true }); await play({ ...o, seed: 41, blob: true, panes: true }); await play({ ...o, seed: 61, panes: true, kinds: ['TYPE_MOB', 'TYPE_PC'], frames: 100 }); }, 畫面外的玩家: kept, 狀態光: glowing, 亮度: lit, 進場: arriving, 看不到就不畫: resting };
// 影子先替人走了這一格，這一格卻沒畫到人（切頁、換圖、眼睛開關、顯示卡中斷）：名單只讓他少走接下來那一格，不會一直停住；連著好幾格都沒畫也一樣
STAGES.少畫一格 = async ({ view, still }) => {
  const files = library(random(9)), cam = camera({ focus: [0, 0, 1.5], dist: 40, tilt: 0.7, yaw: 0.3, fov: 0.6, aspect: 1 }); clock = 9e6; const w = await world({ view, still, files }); w.Session.Entity = {};
  const e = new w.Entity({ at: [0, 0, 1.5], dir: 1, body: 'mob0', set: { GID: 1, objecttype: TYPE.TYPE_MOB } }); w.EM.add(e); e.setAction({ action: ACTIONS.WALK, repeat: true });
  for (const blank of [1, 5]) { e.steps = 0; for (let i = 0; i < blank; i++) { clock += 16; w.step(e); } assert.equal(e.steps, 1, '沒畫到人的那幾格不會重複走'); const seen = []; for (let i = 0; i < 4; i++) { clock += 16; if (i) w.step(e); w.frame(cam); seen.push(e.steps); } assert.deepEqual(seen, [1, 2, 3, 4], '最多停一格，之後每格走一次'); }
};
// 走出畫面又回來，看得到的每一格都要畫。三種走法：人自己走出去又走回來、鏡頭轉走再轉回、玩家走遠再走回。居民（resident）的叫醒步驟照 odin-town-life.mjs hidden；
// 其他人（站著的 NPC、怪、玩家、寵物、生命體、傭兵、元素）由伺服器給位置，沒有人問 asleep（12/29：剛睡著、下一格就該醒的居民沒人叫醒，從此隱形，人照走、點得到）
const WAYS = { 自己走: t => [t, 0, [0, 0]], 鏡頭轉: t => [0, Math.sin(t / 3000) * 1.5, [0, 0]], 玩家走遠: t => [0, 0, [Math.sin(t / 5000) * 30, 0]] }, WHO = { 居民: 'TYPE_NPC', 站著的: 'TYPE_NPC', 怪: 'TYPE_MOB', 其他玩家: 'TYPE_PC', 寵物: 'TYPE_PET', 生命體: 'TYPE_HOM', 傭兵: 'TYPE_MERC', 元素: 'TYPE_ELEM' };
async function back({ view, still, patch }, way, kind) {
  const files = library(random(21)), opt = { files, reach: null }, resident = kind === '居民', gone = new Set(); for (const n of ['mob0', 'mob1', 'mob2']) files.get(`${n}.act`).sounds = []; clock = 9e6; let shown = 0, slept = 0, away = 0;
  const old = await world({ ...opt, view: null, fresh: true }), now = await world({ ...opt, view, still, patch, rest: true }), L = Array.from({ length: 12 }, (_, i) => ({ y: i % 6 - 3, side: i < 6 ? 1 : -1, speed: 0.0015 + i * 0.0002, out: false }));
  for (const w of [old, now]) { const me = new w.Entity({ at: [0, 0, hill(0, 0)], dir: 0, body: 'body0', set: { GID: 99, objecttype: TYPE.TYPE_PC } }); w.EM.add(me); w.Session.Entity = me; for (const [i, p] of L.entries()) w.EM.add(new w.Entity({ at: [0, p.y, hill(0, p.y)], dir: 0, body: `mob${i % 3}`, set: { GID: i + 1, objecttype: TYPE[WHO[kind]], hideShadow: false } })); }
  const { stir, asleep, outside, rouse } = now.mod, at = (p, t) => { const x = way === '自己走' ? p.side * (1 - Math.cos(t * p.speed / 6)) * 6 : p.side * (1 + p.speed * 1500) + (resident ? Math.sin(t / 2000) * 0.8 : 0); return [x, p.y, hill(x, p.y)]; };
  for (let t = 0, i = 0; t < 32000; i++) { const dt = i % 50 === 49 ? 250 : i % 2 ? 33 : 17; t += dt; clock += dt; const [u, yaw, [hx, hy]] = WAYS[way](t), me = [hx, hy, hill(hx, hy)], cam = camera({ focus: [hx, hy, 1.5], dist: 26, tilt: 0.9, yaw, fov: 0.35, aspect: 0.5 }); for (const w of [old, now]) w.Session.Entity.position.set(me); if (resident) stir(cam);
    for (const [k, p] of L.entries()) { const to = at(p, u || t), e = now.EM.get(k + 1); old.EM.get(k + 1).position.set(to); if (resident) { if (asleep(e)) { p.out = true; slept++; continue; } if (p.out) { if (outside(e, ...to)) continue; rouse(e); p.out = false; } } e.position.set(to); }
    old.frame(cam); now.frame(cam); const [a] = old.take('quads'), [b] = now.take('quads'), drew = new Set(b.map(q => q.e.GID)), sees = new Set(a.filter(q => !q.disk && q.e.GID !== 99 && seen(cam, q)).map(q => q.e.GID)); away += 12 - sees.size; for (const id of sees) { shown++; if (!drew.has(id)) gone.add(id); } }
  return { gone: gone.size, shown, slept, away };
}
STAGES.走出又回來 = async o => { for (const way of Object.keys(WAYS)) for (const kind of o.kind ? [o.kind] : Object.keys(WHO)) { const r = await back(o, way, kind); o.told?.(`${kind}／${way}：看得到 ${r.shown} 人次、在外面 ${r.away}、隱形過 ${r.gone} 位`); assert.equal(r.gone, 0, `${kind}／${way}：12 位有 ${r.gone} 位走回畫面卻沒畫`); assert.ok(r.shown > 500 && r.away > 1500 && (kind !== '居民' || r.slept > 500), `${kind}／${way} ${JSON.stringify(r)}`); } };
async function rules(o, ...names) { Date.now = () => clock; try { for (const n of names) await STAGES[n](o); } finally { Date.now = real; } }

void test('換掉的地方：三處各剛好一次，別的檔不動，錨點對不上就丟錯', () => {
  assert.equal(ACTOR_VIEW_SWAPS.length, 3); const out = actorView.transform(RENDER, 'E:/x/ops/ro-stack/dashboard/vendor/rbl/Renderer/Entity/EntityRender.js');
  for (const name of ['g8lFirst(this)', 'g8lAway(this, modelView, projection, calcAnimation)', 'g8lBare(this, modelView, projection)']) assert.equal(out.split(name).length, 2, name);
  assert.equal(actorView.transform(RENDER, 'E:/x/vendor/rbl/Renderer/Entity/EntityView.js'), null); assert.throws(() => actorViewFill(RENDER.replace('this.animations.process();', '')), /EntityRender/);
});
void test('少配物件的替換：錨點各剛好一次，別的檔不動', () => {
  for (const f of Object.keys(ACTOR_LEAN_SWAPS)) { const code = read(`vendor/rbl/${f}`), out = actorLean.transform(code, `E:/x/vendor/rbl/${f}`); assert.notEqual(out, code); assert.throws(() => actorLeanFill(f, out.replace(/this\.list\.some|renderSecondary\(\);|\/\/ Use program/g, 'x')), /anchor moved/); }
  assert.equal(actorLean.transform(RENDER, 'E:/x/vendor/rbl/Renderer/Entity/EntityState.js'), null);
  for (const f of Object.keys(ACTOR_STILL_SWAPS)) { const code = read(`vendor/rbl/${f}`), out = actorStill.transform(code, `E:/x/vendor/rbl/${f}`); assert.notEqual(out, code); if (f.endsWith('EntityRender.js')) for (const [name, times] of [['g8lAgain(self, ', 2], ['g8lKeep(self);', 2], ['g8lPace(delay);', 1], ['g8lShade(this, Ground)', 1]]) assert.equal(out.split(name).length - 1, times, name); }
  assert.equal(actorStill.transform(RENDER, 'E:/x/vendor/rbl/Renderer/Entity/EntityView.js'), null); assert.throws(() => actorStillFill(LEAN, RENDER.replace('delay = animation.speed;', '')), /anchor moved/);
});
void test('沒裝（installActorView 沒叫過）＝原廠：同一段劇情一筆不差', async () => {
  Date.now = () => clock; try { const files = library(random(3)), cam = camera({ focus: [0, 0, 0], dist: 25, tilt: 0.7, yaw: 0.4, fov: 0.5, aspect: 0.6 }), got = [];
    for (const view of [null, VIEW.replace('L = { shadow', 'return { pane() {}, on() {} }; L = { shadow')]) { const still = STILL.replace('  L = legacy; const add', '  return { on() {} }; L = legacy; const add'); clock = 3e6; const w = await world({ view, still, files }), R = random(8); for (let i = 1; i < 30; i++) w.EM.add(new w.Entity({ at: [R() * 60 - 30, R() * 60 - 30, 0], dir: i % 8, body: `mob${i % 6}`, set: { GID: i, objecttype: TYPE.TYPE_MOB } })); for (let i = 0; i < 40; i++) { clock += 16; w.frame(cam); } got.push(w.quads.map(q => [q.e.GID, ...q.at, ...q.q].join())); }
    assert.ok(got[0].length > 500); assert.deepEqual(got[1], got[0]); } finally { Date.now = real; }
});
void test('畫不到的只推進、不畫；畫得到的一筆不差；小視窗不多算一次', { timeout: 120000 }, t => rules({ view: VIEW, told: v => t.diagnostic(v) }, ...Object.keys(STAGES)));
void test('變異：每一條改壞都抓得到', { timeout: 300000 }, async t => {
  const swap = (from, to, text = VIEW) => { assert.equal(text.split(from).length, 2, `變異的錨點不是剛好一次：${from}`); return text.replace(from, () => to); };
  const caught = async (name, o, stage) => assert.rejects(rules(o, stage), e => { assert.equal(e.name, 'AssertionError', `${name}：${e.stack}`); t.diagnostic(`${name} → ${e.message.split(/\n/)[0]}`); return true; }, `沒抓到：${name}`);
  for (const [stage, name, from, to] of [
    ['邊上', '量大小不看縮放', 'Math.abs(f.width * l.scale[0]) / 2', 'f.width / 2'],
    ['邊上', '量大小只看第一個動作', 'for (const action of act.actions)', 'for (const action of act.actions.slice(0, 1))'],
    ['邊上', '轉過的圖當沒轉', 'if (l.angle) w = h = Math.hypot(w, h);', ''],
    ['邊上', '帽子的錨點不算', 'main[k] = Math.max(main[k], hook[k] + hang[k])', 'main[k] = Math.max(main[k], hang[k] * 0.2)'],
    ['邊上', '換武器不重量', 'if (w.names[i] !== w.parts[i].act)', 'if (w.names[i] === undefined)'],
    ['主畫面', '右邊那一面看反', '(k & 1 ? -1 : 1)', '(k === 1 ? 1 : k & 1 ? -1 : 1)'],
    ['主畫面', '畫不到的不記遠近', 'e.depth = far; pulse(e, noteOf(e), calcAnimation);', 'pulse(e, noteOf(e), calcAnimation);'],
    ['主畫面', '畫得到但頭上沒東西的不記遠近', 'place(e.position, modelView, projection); e.depth = far; return true;', 'return true;'],
    ['進場', '新來的沒先量遠近', 'if (e?.depth === 0) {', 'if (!e) {'],
    ['主畫面', '遠近少一次捨入', 'far = f32(P[3] * ex + P[7] * ey + P[11] * ez + P[15])', 'far = P[3] * ex + P[7] * ey + P[11] * ez + P[15] + 1e-4'],
    ['主畫面', '畫不到的動作不推進', "id = calcAnimation(e, action, 'body', now - e.animation.tick)", 'id = 0'],
    ['主畫面', '畫不到的不出聲', 'if (sound > -1) e.sound.play(', 'if (sound > 99) e.sound.play('],
    ['主畫面', '挨打後該換的動作沒換', 'if (a.save && a.delay < now) e.setAction(a.save);', ''],
    ['主畫面', '附掛圖那一步漏掉', '  e.attachments.render(now);\n}', '}'],
    ['主畫面', '完全透明的也推進', "if (!e.effectColor[3]) return; // 原廠", '// 原廠'],
    ['主畫面', '頭上有字的也跳過', '|| odd(e) || heads(e)', '|| odd(e)'],
    ['主畫面', '有附掛圖的也跳過', 'e.attachments.list.length > 0 || ', ''],
    ['邊上', '影子不算', 'cast ? Math.hypot(Math.min(cast.reach * up, cast.most), Math.max(wide, 1)) + PAD : 0', '0'],
    ['邊上', '圓影不算', 'beyond(Math.max(disk, ', 'beyond(Math.max(0, '], ['主畫面', '圓影的開關也隔幾格問', 's.disk = disk; }', 's.disk = e.hideShadow ? 0 : disk; }'],
    ['小視窗', '小視窗又走一次路', 'export const first = e => !(L?.rest && dozing(e, noteOf(e))) && (stepped.size === 0 || !stepped.has(e));', 'export const first = () => true;'],
    ['小視窗', '小視窗走過就不再走', 'finally { if (effects) stepped.clear(); }', 'finally { }'],
    ['少畫一格', '走過的名單沒清，人一直停住', 'finally { if (effects) stepped.clear(); }', 'finally { }'], ['少畫一格', '影子走過又走一次', 'if (first(e)) { stepped.add(e);', 'if (true) { stepped.add(e);'],
    ['小視窗', '特效類的一格走兩次', 'finally { if (effects) stepped.clear(); }', 'finally { if (!effects) stepped.clear(); }'],
    ['小視窗', '小視窗不排遠近', 'near.sort((a, b) => b[0] - a[0]);', ''],
    ['小視窗', '小視窗也碰 DOM', 'if (pane) return true;\n', ''],
    ['小視窗', '小視窗多畫到期的', '(e.remove_tick && e.remove_tick + e.remove_delay < now)', 'false'],
    ['小視窗', '小視窗少畫看得到的', 'if (all || beyond(disk) <= 0) near.push([far, e]);', 'if (beyond(disk) <= 0 && ex > -3) near.push([far, e]);'],
    ['主畫面', '滑鼠要用的外框不算', '|| heads(e) || pick) return false;', '|| heads(e)) return false;'],
    ['主畫面', '全部照原廠（等於沒做）', 'if (!L || !on || pane || extra(e) || !ask(e)) return false;', 'return false;'],
    ['畫面外的玩家', '玩家的檔放著不摸', 'isPlayer(e) && beat % KEEP === 0', 'false'],
    ['畫面外的玩家', '袍子的聲音漏掉', 'if (q?.loud && i) w.loud = true;', ''],
    ['走出又回來', '剛睡著就該醒的沒人叫', ' s.mine = was; return false;', ' return false;'],
    ['看不到就不畫', '畫面外的不睡（等於沒做）', 'if (dozing(e, s)) return true;', ''], ['看不到就不畫', '睡著的還在走路', '!(L?.rest && dozing(e, noteOf(e))) && ', ''],
    ['看不到就不畫', '鏡頭動了不叫醒', 'roam += Math.sqrt(most) + ', 'roam += '], ['看不到就不畫', '拉近拉遠不叫醒', ' + zoom * SPAN * 2', ''], ['看不到就不畫', '被搬走了還睡', ' && e.position[0] === s.px && e.position[1] === s.py', ''],
    ['看不到就不畫', '影子只看腳下', 'thick + Math.max(0, u * tx + v * ty + q * tz)', 'thick'], ['看不到就不畫', '影子的方向不看', 'least = Math.min(least, strip(m, c, Math.max(wide, 1) + 2 * PAD))', 'least = Math.min(least, 9)'],
    ['主畫面', '檔沒載好就跳過', 's.all = !span(e);', 's.all = (span(e), false);'],
  ]) await caught(name, { view: swap(from, to) }, stage);
  for (const [stage, name, from, to] of [
    ['主畫面', '該換下一張了還照抄', 'Math.floor((at - a.tick) / gap) + 1) * gap', 'Math.floor((at - a.tick) / gap) + 2) * gap'],
    ['主畫面', '走路不看里程', '(Math.floor(p) + 1) / p - 1e-9', '(Math.floor(p) + 2) / p - 1e-9'],
    ['主畫面', '換了動作還照抄', 'a.tick === s.tick && e.action === s.action && ', ''],
    ['主畫面', '轉了方向還照抄', 'turnOf(e) === s.turn && ', ''],
    ['主畫面', '時間到要換的動作沒換', 'if (a.save) s.until = ', 'if (false) s.until = '],
    ['主畫面', '畫不到時的那張沿用到畫得到', 's.until = 0; s.rows = null;', 's.until = 0;'],
    ['主畫面', '抄錯範圍', 'base = s.from * ROW', 'base = 0'],
    ['主畫面', '身形沒還回去', '{ bodyOf(e, s); if', '{ if'],
    ['主畫面', '從來不照抄（等於沒做）', 's.layer = e.renderLayer; s.rows = s.store;', 's.layer = e.renderLayer;'],
    ['狀態光', '有狀態光的也照抄', 'e._virtue || ', ''], ['狀態光', '開了光暈的也照抄', 'e._enableHalo || ', ''], ['狀態光', '開了殘影的也照抄', 'e._enableTrail || ', ''], ['狀態光', '快跑殘影的也照抄', 'e._fastMoveTrail || ', ''],
    ['亮度', '亮度全擠在同一格問', '1 + (s.slot + shift) % ASK', 'ASK'], ['亮度', '亮度問一次就不再問', 'beat >= s.ask || ', ''], ['亮度', '主角的亮度也隔幾格', 'e === L.Session.Entity || Math', 'Math'], ['亮度', '挨打的沒有馬上亮', '|| flash ', ''], ['亮度', '亮完還一直每格問', 's.hit = 0;', ''], ['亮度', '多段只記最後一下', 'Math.min(s.hit, a[2])', 'a[2]'], ['亮度', '多段只亮第一下', 'Math.max(s.last, a[2])', 's.last'],
  ]) await caught(name, { view: VIEW, still: swap(from, to, STILL) }, stage);
  for (const [name, gone, stage = '狀態光'] of [['特效開的光暈沒畫', ' || entity._enableHalo'], ['特效開的殘影沒畫', ' || entity._enableTrail'], ['快跑的殘影沒畫', ' || entity._fastMoveTrail'], ['狀態光沒畫', 'entity._virtue || '], ['有特效類的也不跑第二趟', ' && !_list.some(e => e.objecttype == e.constructor.TYPE_EFFECT)', '主畫面']]) { let hit = 0; await caught(name, { view: VIEW, patch: c => { hit += c.split(gone).length - 1; return c.replace(gone, ''); } }, stage); assert.ok(hit > 0, `錨點不見：${gone}`); }
});
