#!/usr/bin/env node
// G8L-211 同一張圖不重抓（odin-actor-same.mjs，gen-odin-rbl-bundle.mjs ACTOR_SAME_SWAPS 接進 EntityRender.js、EntityComposer.js）。
// 原廠 EntityRender.js、EntityComposer.js、EntitySound.js 的原文真的跑（只把 import 換成假的繪圖與檔案），改前、改後各一份，餵同一串亂數事件（走路、站、坐、出手、挨打、換裝、換配件、轉頭、變色、淡出、狀態光、檔案晚到、換鏡頭方向），每一格比：
//   畫的那張合成圖（哪幾層、哪一張、什麼顏色、疊在哪）、位置、大小都和原廠一樣；聲音、動作進度、身形外框一樣；人形影子量到的外框一樣；
//   真的省到：沒變的那幾格不查檔、不抓圖層；小視窗和主畫面輪流畫時不再互相蓋掉重拼；檔案至少每 REFRESH 格查一次。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ACTOR_SAME_SWAPS, actorLeanFill, actorSame, actorSameFill, actorViewFill } from './gen-odin-rbl-bundle.mjs';

const read = f => readFileSync(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n'), RENDER = 'Renderer/Entity/EntityRender.js', COMPOSER = 'Renderer/Entity/EntityComposer.js';
const SAME = read('odin-actor-same.mjs'), raw = Object.fromEntries([RENDER, COMPOSER, 'Renderer/Entity/EntitySound.js'].map(f => [f, read(`vendor/rbl/${f}`)])), NEW = { [RENDER]: actorSameFill(RENDER, actorLeanFill(RENDER, actorViewFill(raw[RENDER]))), [COMPOSER]: actorSameFill(COMPOSER, raw[COMPOSER]) };
globalThis.__same = new Map(); globalThis.window ??= { innerWidth: 390, innerHeight: 699 }; let seq = 0;
const load = async (code, deps = {}) => {
  const id = ++seq; globalThis.__same.set(id, deps);
  const text = code.replace(/^import (?:(\w+)|\{([^}]*)\}) from '[^']*';$/gm, (_, one, many) => (one ? `const ${one} = globalThis.__same.get(${id}).${one};` : `const {${many.replaceAll(' as ', ': ')}} = globalThis.__same.get(${id});`));
  assert.doesNotMatch(text, /^import /m); return import(`data:text/javascript;base64,${Buffer.from(`${text}\n// ${id}`).toString('base64')}`);
};
const glMatrix = await load(read('vendor/rbl/Vendors/gl-matrix.js')), StatusConst = (await load(read('vendor/rbl/DB/Status/StatusState.js'), { StatusConst: (await load(read('vendor/rbl/DB/Status/StatusConst.js'))).default })).default;
const random = seed => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const PARTS = ['body', 'shield', 'robe', 'weapon', 'weapon_effect', 'weapon_trail', 'head', 'accessory', 'accessory2', 'accessory3'], ACTION = { IDLE: 0, WALK: 1, SIT: 2, ATTACK: 3, HURT: 4, READYFIGHT: 5, ATTACK1: -2, ATTACK2: -2, ATTACK3: -2, DIE: -2 };

// ---- 假素材：每張圖有名字（合成圖的內容就是「哪幾張疊在哪」）
function library(R) {
  const files = new Map();
  for (const p of PARTS) for (let k = 0; k < 3; k++) {
    const frames = Array.from({ length: 9 }, (_, i) => { const w = 4 + Math.floor(R() * 40), h = 4 + Math.floor(R() * 40); return { id: `${p}${k}#${i}`, type: i > 6 ? 1 : 0, width: w + i % 2 * 8, height: h + 4, originalWidth: w, originalHeight: h }; }), actions = [];
    for (let a = 0; a < 6; a++) { const count = [/^(body|robe|head|acc)/.test(p) ? 3 : 1, 6, 3, 4, 3, k === 2 ? 1 : 6][a], noise = Array.from({ length: count }, () => (p === 'body' && a > 2 && (count === 1 || R() < 0.5) ? Math.floor(R() * 2) : -1)); // 第三套的備戰只有一張又帶聲音：每繞一圈要再響一次
      for (let d = 0; d < 8; d++) actions.push({ delay: 80 + a * 20, animations: noise.map(sound => ({ sound, pos: [{ x: Math.round(R() * 10 - 5), y: Math.round(-R() * 40) }], layers: Array.from({ length: 1 + Math.floor(R() * 2) }, () => ({ index: Math.floor(R() * 7), spr_type: 0, is_mirror: R() < 0.3 ? 1 : 0, color: [1, 1, R() < 0.2 ? 0.5 : 1, 1], angle: R() < 0.1 ? 30 : 0, scale: [R() < 0.1 ? 1.3 : 1, 1], pos: [Math.round(R() * 20 - 10), Math.round(-R() * 40)] })) })) }); }
    files.set(`${p}${k}.spr`, { frames, old_rgba_index: 7, rgba_index: 7, palette: `${p}${k}.spr的顏色`, texture: {} }); files.set(`${p}${k}.act`, { sounds: ['a.wav', 'b.wav'], actions });
  }
  for (let k = 0; k < 3; k++) files.set(`dye${k}.pal`, { palette: `染色${k}`, texture: {} }); return files;
}
let clock = 0; const real = Date.now;
async function world({ same = null, code = NEW, files, late = () => false }) {
  const W = { draws: [], sounds: [], boxes: [], asked: 0, captured: 0, composed: 0, seen: new Map() }, now = same !== null, mod = now ? await load(same) : {};
  const canvas = () => { const c = { width: 0, height: 0, ops: [], getContext: () => ctx }, ctx = Object.fromEntries(['save', 'restore'].map(k => [k, () => {}]).concat(['translate', 'rotate', 'scale'].map(k => [k, (...a) => { c.ops.push(`${k} ${a.map(v => +v.toFixed(4)).join(' ')}`); }]), [['clearRect', () => { c.ops = []; }], ['drawImage', (src, ...a) => { c.ops.push(`${src} ${a.join(' ')}`); }]])); return c; };
  const live = new Map(), gl = new Proxy({ createTexture() { const t = {}; live.set(t, ''); return t; }, deleteTexture(t) { live.delete(t); }, bindTexture(_, t) { gl.bound = t; }, texImage2D(...a) { W.composed++; const c = a[5]; live.set(gl.bound, `${c.width}x${c.height}|${c.ops.join('|')}`); } }, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && k === k.toUpperCase() ? k : () => {}) });
  const S = { gl, is2D: false, position: new Float32Array(3), offset: new Float32Array(2), size: new Float32Array(2), color: new Float32Array(4), image: { palette: null, size: [0, 0] }, angle: 0, xSize: 5, ySize: 5, runWithDepth(a, b, c, f) { f(); }, renderCanvas: () => false, render() { W.draws.push([live.get(S.image.texture), ...S.position, ...S.offset, ...S.size, S.xSize, S.ySize, S.angle, ...S.color].join('／')); } };
  class Entity {
    get virtue() { return this._virtue; } // 同真的：存取器讀本體（EntityState.js:597）
    set virtue(v) { this._virtue = v; }
    constructor(o) {
      Object.assign(this, { position: Float32Array.from(o.at), direction: o.dir, headDir: 0, action: 0, _job: 1, job: 1, objecttype: 0, xSize: 5, ySize: 5, depth: 0, virtue: 0, remove_tick: 0, remove_delay: 500, _castGlow: 0, _splitImageAge: -1, shield: 1, robe: 1, weapon: 1, accessory: 1, accessory2: 2, accessory3: 3, ACTION, effectColor: Float32Array.of(1, 1, 1, 1), walk: { dist: 0, speed: 150 }, boundingRect: {} });
      this.files = { shadow: { spr: null, act: null, size: 1 } }; for (const p of PARTS) this.files[p] = { spr: `${p}${o.wear}.spr`, act: `${p}${o.wear}.act`, pal: p === 'body' ? `dye${o.wear}.pal` : null, size: 1 };
      this.animations = { process() {} }; this.attachments = { list: [], render: () => { W.boxes.push(Object.values(this.boundingRect).join()); }, renderBefore() {} }; for (const k of ['life', 'emblem', 'display', 'dialog', 'cast', 'room']) this[k] = { display: false };
      initSound.call(this); initRender.call(this); this.setAction({ action: 0, repeat: true });
    }
    getOpt3(state) { return state !== 0 && this.virtue !== 0 && state === StatusConst.Status.BERSERK; }
    setAction(a) { this.action = a.action; this.animation = { tick: clock, frame: 0, repeat: a.repeat ?? false, play: a.play ?? true, next: a.next ?? false, delay: 0, save: null, speed: 0, length: 0 }; this.sound.free(); }
    walkProcess() { if (this.action === ACTION.WALK) { this.walk.dist += 0.1; this.position[0] += 0.05; } } entitiesWalkProcess() {}
  }
  Object.assign(Entity, { TYPE_PC: 0, TYPE_MERC: 9, TYPE_FALCON: -6, TYPE_EFFECT: -5, TYPE_MOB: 5 });
  const deps = { glMatrix, StatusConst, SpriteRenderer: S, SpriteBatch: { active: false }, GraphicsSettings: {}, Camera: { direction: 0 }, Client: { loadFile(name) { W.asked++; W.seen.set(name, clock); return late(name) ? null : files.get(name) ?? null; } }, Ground: { getShadowFactor: () => 1 }, Altitude: { getCellHeight: () => 0 }, Session: { Entity: null }, DB: {}, GR2ModelRenderer: {}, SoundManager: { playPosition(f, p) { W.sounds.push(`${f}@${p[0]}`); } }, getFrameCanvas: (_, frame, palette, color) => `${frame.id}/${palette ?? '彩色'}/${[...color].map(v => +v.toFixed(3)).join()}`, ...mod };
  Object.assign(deps, now ? { away: () => false, bare: () => true, first: () => true } : {}); globalThis.document = Object.fromEntries([['createElement', canvas]]);
  const { default: EntityComposer } = await load(now ? code[COMPOSER] : raw[COMPOSER], deps); deps.EntityComposer = EntityComposer; const { default: initSound } = await load(raw['Renderer/Entity/EntitySound.js'], deps), { default: initRender } = await load(now ? code[RENDER] : raw[RENDER], deps);
  const alike = now ? mod.installActorSame({ EntityComposer, SpriteRenderer: S, Camera: deps.Camera, Session: W }) : null;
  const box = [0, 0, 0, 0], capture = EntityComposer.capture; EntityComposer.capture = function (e, frame, palette, offset) { // 人形影子包在最外面量外框（odin-actor-shadow.mjs）
    W.captured++; const took = capture.call(this, e, frame, palette, offset); if (took) { let w = Math.abs(S.size[0]) * frame.originalWidth / frame.width / 2, h = Math.abs(S.size[1]) * frame.originalHeight / frame.height / 2; if (S.angle) w = h = Math.hypot(w, h); box[0] = Math.min(box[0], offset[0] - w); box[1] = Math.max(box[1], offset[0] + w); box[2] = Math.min(box[2], -offset[1] - h); box[3] = Math.max(box[3], -offset[1] + h); } return took; };
  return Object.assign(W, { alike, Entity, files, list: [], frame(dir, target = null) { deps.Camera.direction = dir; alike?.view(target); W.draws = []; W.sounds = []; W.boxes = []; const m = new Float32Array(16); for (const e of W.list) { box[0] = box[2] = Infinity; box[1] = box[3] = -Infinity; e.render(m, m); W.boxes.push(box.map(v => +v.toFixed(3)).join()); } alike?.view(null); EntityComposer.endFrame(gl); } });
}
// ---- 一段亂數劇情。pane：每格先用另一個方向畫一遍小視窗
async function play({ same = SAME, code = NEW, seed = 3, frames = 700, pane = false, busy = 0.12 }) {
  const R = random(seed), files = library(random(seed + 1)), start = clock = 1e6, late = name => /^(dye1\.pal|robe2\.spr)$/.test(name) && clock < start + 4000, opt = { files, late }, old = await world(opt), now = await world({ ...opt, same, code }), all = [old, now], cell = {};
  for (let i = 0; i < 5; i++) for (const w of all) { const e = new w.Entity({ at: [i * 3, i, 0], dir: i, wear: i % 3 }); if (i % 2) e.xSize = e.ySize = 2.5; w.list.push(e); } // 一大一小交錯：守護神是一半大（iPhone 忽大忽小，12/29）
  let dir = 0; const n = { asked: 0, was: 0, captured: 0, wasCaptured: 0 }; // 檔都到齊之後（第 260 格起）才算省多少
  for (let f = 0; f < frames; f++) {
    clock += 16; const i = Math.floor(R() * 5), k = Math.floor(R() * 14), v = Math.floor(R() * 3), h = R(), stir = f > 5 && R() < busy; if (stir) for (const w of all) { const e = w.list[i];
      if (k === 0) e.setAction({ action: ACTION.WALK, repeat: true }); else if (k === 1) e.setAction({ action: ACTION.IDLE, repeat: true }); else if (k === 2) e.setAction({ action: ACTION.SIT, repeat: true }); else if (k === 3) e.setAction({ action: ACTION.ATTACK, next: { action: ACTION.READYFIGHT, repeat: true } }); else if (k === 4) e.setAction({ action: ACTION.HURT, play: true });
      else if (k === 5) e.headDir = v; else if (k === 6) e.direction = v * 2; else if (k === 7) Object.assign(e.files[PARTS[Math.floor(h * 10)]], { spr: `${PARTS[Math.floor(h * 10)]}${v}.spr`, act: `${PARTS[Math.floor(h * 10)]}${v}.act` }); else if (k === 8) e.files.body.pal = v ? `dye${v}.pal` : null; else if (k === 9) e[['shield', 'weapon', 'accessory', 'accessory2', 'robe'][Math.floor(h * 5)]] = v;
      else if (k === 10) e.effectColor[Math.floor(h * 4)] = v ? 1 : 0.5; else if (k === 11) e.virtue = v ? 0 : StatusConst.OPT3.BERSERK; else if (k === 12) e.remove_tick = v ? 0 : clock; else e.files.body.size = v ? 1 : 1.2; }
    if (busy && R() < 0.01) dir = Math.floor(R() * 8); const parts = ['asked', 'captured'].map(key => [key, old[key], now[key]]), composed = [old.composed, now.composed];
    for (const [d, target] of pane ? [[(dir + 3) % 8, cell], [dir, null]] : [[dir, null]]) { for (const w of all) w.frame(d, target); const tag = `第 ${f} 格${target ? '小視窗' : ''}`; assert.deepEqual(now.draws, old.draws, `${tag} 畫的合成圖`); assert.deepEqual(now.sounds, old.sounds, `${tag} 聲音`); assert.deepEqual(now.boxes, old.boxes, `${tag} 身形與影子外框`); }
    assert.deepEqual(now.list.map(e => [e.action, e.animation.frame, e.animation.play, e.animation.tick, e.bodyHeight, e.sound._animCounter]), old.list.map(e => [e.action, e.animation.frame, e.animation.play, e.animation.tick, e.bodyHeight, e.sound._animCounter]), `第 ${f} 格 動作進度`);
    if (f > 260) for (const [key, a, b] of parts) { n[key === 'asked' ? 'was' : 'wasCaptured'] += old[key] - a; n[key] += now[key] - b; } if (pane) { n.old = (n.old ?? 0) + old.composed - composed[0]; n.now = (n.now ?? 0) + now.composed - composed[1]; }
    if (f > 300) for (const e of now.list) for (const p of ['body', 'head']) assert.ok(clock - now.seen.get(e.files[p].spr) <= 260 * 16, `第 ${f} 格 ${p} 的檔太久沒查`);
  }
  return n;
}
const story = async o => { Date.now = () => clock; try { return await play(o); } finally { Date.now = real; } };
void test('亂數劇情 700 格：合成圖、聲音、身形、影子外框、動作進度和原廠一格不差；圖層少抓', { timeout: 60000 }, async () => {
  for (const seed of [3, 17]) { const n = await story({ seed }); assert.ok(n.captured < n.wasCaptured * 0.75 && n.asked < n.was * 0.75, `省太少：${JSON.stringify(n)}`); }
  const calm = await story({ seed: 5, busy: 0 }); assert.ok(calm.captured < calm.wasCaptured * 0.15 && calm.asked < calm.was * 0.02, `都站著還在抓：${JSON.stringify(calm)}`);
});
void test('小視窗開著：每一格兩邊都和原廠一樣，不再互相蓋掉重拼', { timeout: 60000 }, async () => { const n = await story({ seed: 7, pane: true, frames: 400, busy: 0.05 }); assert.ok(n.now < n.old * 0.35, `重拼 ${n.old} → ${n.now}`); });
void test('裝置時鐘往回撥：原廠整格丟錯，換過的照畫，動作從現在接著播', { timeout: 60000 }, async () => {
  let broke = 0; const back = [300, 431, 5000, 3600e3 + 137, 3600e3 + 291]; Date.now = () => clock; try { for (const mine of [false, true]) for (const ms of back) {
    clock = 2e7; const w = await world({ files: library(random(9)), ...(mine ? { same: SAME } : {}) }), e = new w.Entity({ at: [0, 0, 0], dir: 0, wear: 0 }); w.list.push(e); e.setAction({ action: ACTION.WALK, repeat: true }); e.setAction({ action: ACTION.ATTACK, repeat: true }); w.frame(0);
    clock -= ms; if (!mine) { try { w.frame(0); } catch (error) { assert.match(error.message, /layers/); broke++; } continue; }
    w.frame(0); assert.equal(w.draws.length, 1); assert.equal(e.animation.tick, clock); const seen = new Set(); for (let i = 0; i < 60; i++) { clock += 16; w.frame(0); assert.equal(w.draws.length, 1); seen.add(w.draws[0]); } assert.ok(seen.size > 1, '動作停住了');
  } assert.ok(broke > 0, '原廠沒有重現'); } finally { Date.now = real; }
});
void test('主角和守護神（一半大、半透明）相鄰，誰先畫都一樣：每一格大小、顏色都是自己的，和原廠相同；捷徑照省', async t => {
  Date.now = () => clock; try { for (const guardianFirst of [true, false]) {
    clock = 4e7; const w = {}; for (const key of ['old', 'now']) { const x = w[key] = await world({ files: library(random(9)), ...(key === 'now' ? { same: SAME } : {}) }), hero = new x.Entity({ at: [0, 0, 0], dir: 0, wear: 0 }), pet = new x.Entity({ at: [1, 0, 0], dir: 0, wear: 1 }); pet.xSize = pet.ySize = 2.5; pet.effectColor[3] = 0.5; x.list.push(...(guardianFirst ? [pet, hero] : [hero, pet])); for (const e of x.list) e.setAction({ action: ACTION.SIT, repeat: true }); }
    for (let i = 0; i < 3; i++) { clock += 16; w.old.frame(0); w.now.frame(0); } const from = [w.old.captured, w.now.captured];
    for (let i = 0; i < 200; i++) { clock += 16; w.old.frame(0); w.now.frame(0); const tag = `${guardianFirst ? '守護神' : '主角'}先畫，第 ${i} 格`; assert.equal(w.now.draws.length, 2); assert.deepEqual(w.now.draws.map(d => d.split('／').slice(-7, -5).map(Number)), guardianFirst ? [[2.5, 2.5], [5, 5]] : [[5, 5], [2.5, 2.5]], `${tag} 大小`); assert.deepEqual(w.now.draws, w.old.draws, `${tag} 和原廠`); }
    const [was, now] = [w.old.captured - from[0], w.now.captured - from[1]]; t.diagnostic(`抓圖層 ${was} → ${now}`); assert.ok(now < was * 0.3, `捷徑沒在走：抓圖層 ${was} → ${now}`);
  } } finally { Date.now = real; }
});
void test('真機紀錄：換動作圖（高度本來就不同）、面向、腳下圓影開開關關（平衡器換級）、他自己真的變大小都不算；沿用前一個人的大小、主角整格沒畫才算', async () => {
  const leak = SAME.replace('S.xSize = e.xSize; S.ySize = e.ySize; ', ''); assert.notEqual(leak, SAME); Date.now = () => clock; try { for (const same of [SAME, leak]) {
    clock = 5e7; const w = await world({ files: library(random(9)), same }), hero = new w.Entity({ at: [0, 0, 0], dir: 0, wear: 0 }), pet = new w.Entity({ at: [1, 0, 0], dir: 0, wear: 1 }); pet.xSize = pet.ySize = 2.5; w.list.push(pet, hero); w.Entity = hero;
    const heights = new Set(), go = n => { for (let i = 0; i < n; i++) { clock += 16; w.frame(0); w.alike.tally(true); for (const d of w.draws) heights.add(d.split('／')[7]); } }, act = action => { for (const e of w.list) e.setAction({ action, repeat: true }); };
    for (const a of [ACTION.WALK, ACTION.SIT, ACTION.READYFIGHT, ACTION.IDLE]) { act(a); go(60); hero.direction += 2; go(30); } assert.ok(heights.size > 3, '動作圖要真的有不同高度');
    for (const e of w.list) e.files.shadow = { ...e.files.body }; for (let i = 0; i < 6; i++) { for (const e of w.list) e.hideShadow = i % 2 === 0; go(20); assert.equal(w.draws.length > 2, i % 2 === 1, '圓影真的有開關'); } // 第 0 級不畫圓影，其他級畫；圓影也會設大小
    if (same === leak) { assert.ok(w.alike.odd().sizeBad >= 5, `每次換級都該記到：${w.alike.odd().sizeBad}`); continue; }
    for (const e of w.list) e.xSize = e.ySize = 4; go(20); pet.xSize = pet.ySize = 2.5; go(20); assert.deepEqual({ ...w.alike.odd() }, { sizeBad: 0, gone: 0 }); w.list.pop(); go(3); assert.deepEqual({ ...w.alike.odd() }, { sizeBad: 0, gone: 3 });
  } } finally { Date.now = real; }
});
void test('替換的地方：錨點各剛好一次，別的檔不動，對不上就丟錯', () => {
  for (const [f, swaps] of Object.entries(ACTOR_SAME_SWAPS)) { assert.notEqual(actorSame.transform(raw[f], `E:/x/vendor/rbl/${f}`), raw[f]); for (const [anchor] of swaps) assert.throws(() => actorSameFill(f, raw[f].replace(new RegExp(anchor.source), 'X')), /anchor moved/, String(anchor)); }
  assert.equal(actorSame.transform('x', 'E:/x/vendor/rbl/Renderer/Entity/EntityView.js'), null);
});
void test('變異：每一條改壞都抓得到', { timeout: 240000 }, async t => {
  const cut = (from, to = '') => { assert.equal(SAME.split(from).length, 2, `變異的錨點不是剛好一次：${from}`); return SAME.replace(from, () => to); }, seeds = [3, 17, 29];
  for (const { name, same, pane = false, calm = false } of [
    { name: '不看動作', same: cut('e.action !== k.action || ') }, { name: '不看面向', same: cut('(L.Camera.direction + e.direction + 8) % 8 !== k.dir || ') },
    { name: '不看顏色', same: cut('if (c[i] !== k.color[i]) return false;') }, { name: '不看配件', same: cut('if (e[GEAR[i]] !== k.gear[i]) return false;') }, { name: '不看檔名', same: cut('f.spr !== k.names[i * 3] || f.act !== k.names[i * 3 + 1] || ') }, { name: '不看調色盤', same: cut(' || f.pal !== k.names[i * 3 + 2]') },
    { name: '不看第幾張', same: cut('!== p.id) return false;', '=== -1) return false;') }, { name: '大小沿用前一個人的', same: cut('S.xSize = e.xSize; S.ySize = e.ySize; ') }, { name: '不看身體大小', same: cut('k.files[0].size !== k.scale || ') }, { name: '出手也先算', same: cut('!(a.repeat || a.play === false) || ') }, { name: '狀態光、淡出也沿用', same: cut(' || glowing(e)) return false;', ') return false;') },
    { name: '檔沒到齊就記下', same: cut('if (late || !entry', 'if (!entry') }, { name: '調色盤還沒到就記下', same: cut('if (pending) late = true;') }, { name: '聲音漏掉', same: cut('if (p.sound !== null) e.sound.play(p.sound, e.action, p.id);') }, { name: '身形沒還原', same: cut('b.x1 = r[0]; b.y1 = r[1]; b.x2 = r[2]; b.y2 = r[3];') },
    { name: '影子外框沒給', same: cut('C.capture(e, UNIT, null, k.mid);') }, { name: '影子外框差一點', same: cut('k.mid[0] = (box[0] + box[1]) / 2;', 'k.mid[0] = box[0];') }, { name: '檔案一直不查', same: cut('++k.age > REFRESH', 'false'), calm: true }, { name: '小視窗和主畫面共用一張', same: cut('  if (view === null) return e;\n', '  return e;\n'), pane: true },
  ]) await assert.rejects(async () => { for (const seed of pane ? [7] : seeds) { const n = await story({ same, seed, pane, frames: pane ? 200 : 700, busy: calm ? 0 : pane ? 0.05 : 0.12 }); if (pane) assert.ok(n.now < n.old * 0.35, `重拼 ${n.old} → ${n.now}`); } }, e => { assert.equal(e.name, 'AssertionError', `${name}：${e.stack}`); t.diagnostic(`${name} → ${e.message.split(/\n/)[0].slice(0, 110)}`); return true; }, `沒抓到：${name}`);
});
