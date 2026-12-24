#!/usr/bin/env node
// G8L-211 動作圖沒換就沿用（odin-actor-still.mjs，gen-odin-rbl-bundle.mjs ACTOR_STILL_SWAPS 接進 EntityRender.js、SpriteRenderer.js、SpriteBatch.js）：送進顯示卡的那一包，每個數字和原廠一樣。
// 不開瀏覽器：原廠 EntityRender、EntitySound、SpriteRenderer、SpriteBatch、SpriteAtlas 與柔化那層的原文真的跑，只有 gl 和檔案是假的。改前、改後各一份，餵同一串亂數事件（換動作、走路、轉向、換怪、換大小、變色、狀態光、淡出、附掛圖、
//   換鏡頭方向、小視窗先畫一遍、檔案晚到、圖集重建、色盤滿了重來、有一張大到放不進圖集），每一格比：上傳的那一包（位置、先後、大小、顏色、圖集位置、色盤列、遠近、亮度）、分幾段畫、每段的混色與深度。
// 誰畫得到、狀態聲音、亮度隔幾格問，在 test-g211-actor-view.mjs。變異：換進去的程式與模組改壞，都要被抓到。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { injectSpriteBatch } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import { injectBatch } from '../ops/ro-stack/dashboard/odin-rbl-sprite-smooth.mjs';
import { ACTOR_STILL_SWAPS, actorLeanFill, actorReliefFill, actorStillFill, actorViewFill, spriteElse, spriteElseFill } from './gen-odin-rbl-bundle.mjs';

const read = f => readFileSync(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n'), V = f => read(`vendor/rbl/${f}`), STILL = read('odin-actor-still.mjs'), SMOOTH = read('odin-rbl-sprite-smooth.mjs');
const [RENDER, SPRITE, BATCH] = ['Renderer/Entity/EntityRender.js', 'Renderer/SpriteRenderer.js', 'Renderer/SpriteBatch.js'];
globalThis.__still = new Map(); globalThis.window ??= { innerWidth: 390, innerHeight: 699 }; let seq = 0;
const load = async (code, deps = {}) => {
  const id = ++seq; globalThis.__still.set(id, deps); const from = `globalThis.__still.get(${id})`;
  const text = code.replace(/^import (?:(\w+)|\{([^}]*)\}) from '[^']*';$/gm, (_, one, many) => (one ? `const ${one} = ${from}.${one};` : `const {${many.replaceAll(' as ', ': ')}} = ${from};`));
  assert.doesNotMatch(text, /^import /m); return import(`data:text/javascript;base64,${Buffer.from(`${text}\n// ${id}`).toString('base64')}`);
};
const glMatrix = await load(V('Vendors/gl-matrix.js')), StatusConst = (await load(V('DB/Status/StatusState.js'), { StatusConst: (await load(V('DB/Status/StatusConst.js'))).default })).default;
const random = seed => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const ACTION = { IDLE: 0, WALK: 1, SIT: 2, ATTACK: 3, HURT: 4, DIE: 5, ATTACK1: -2, ATTACK2: -2, ATTACK3: -2 }, KINDS = 6, MOBS = 5;

function library(R) { // 每隻怪：索引色與全彩的圖都有；第四隻有一張大到放不進圖集；第三隻的圖要柔化
  const files = new Map(), palette = () => Uint8Array.from({ length: 1024 }, () => Math.floor(R() * 256));
  for (let k = 0; k < MOBS; k++) {
    const frame = (type, w = 8 + Math.floor(R() * 40), h = 8 + Math.floor(R() * 40)) => ({ type, width: w, height: h, originalWidth: w, originalHeight: h, texture: { k }, data: new Uint8Array(w * h * (type ? 4 : 1)) });
    const spr = { frames: [frame(0), frame(0), frame(0), k === 3 ? frame(0, 3000, 4) : frame(0), frame(1), frame(1)], rgba_index: 4, old_rgba_index: 4, palette: palette(), texture: {}, g211Smooth: k === 2 }, act = { sounds: ['a.wav'], actions: [] };
    for (let a = 0; a < KINDS; a++) for (let d = 0; d < 8; d++) act.actions.push({ delay: 60 + a * 25, animations: Array.from({ length: 1 + (a * 2 + k) % 5 }, () => ({ sound: -1, pos: [], layers: Array.from({ length: 1 + Math.floor(R() * 3) }, () => { const own = R() < 0.25; return { index: R() < 0.08 ? -1 : Math.floor(R() * (own ? 2 : 4)), spr_type: own ? 1 : 0, is_mirror: R() < 0.3 ? 1 : 0, color: [1, R(), 1, R() < 0.1 ? 0 : 1], angle: R() < 0.2 ? 30 : 0, scale: [0.7 + R(), 0.7 + R()], pos: [Math.round(R() * 40 - 20), Math.round(-R() * 60)] }; }) })) });
    files.set(`m${k}.spr`, spr); files.set(`m${k}.act`, act);
  }
  files.set('m5.spr', { frames: [], rgba_index: 0, old_rgba_index: 0, palette: palette(), texture: {} }); files.set('m5.act', { sounds: [], actions: Array.from({ length: 8 }, () => ({ delay: 100, animations: [{ sound: -1, pos: [], layers: [{ index: -1 }] }] })) }); // 一張圖都沒有的檔（看不見的 NPC）
  for (let k = 0; k < 3; k++) files.set(`dye${k}.pal`, { palette: palette(), texture: {} }); return files;
}
let clock = 0; const real = Date.now;
async function world({ still = null, patch = (f, c) => c, files, late, lit = null }) {
  const W = { log: [], again: 0, list: [] }, now = still !== null, notes = now ? await load(still, { reliefOf: lit ?? (() => 0) }) : {}, code = f => (now ? patch(f, (f === SPRITE && lit ? c => actorReliefFill(f, c) : c => c)(actorStillFill(f, f === RENDER ? actorLeanFill(f, actorViewFill(V(f))) : V(f)))) : V(f));
  const gl = new Proxy({ getParameter: k => ({ MAX_TEXTURE_SIZE: 2048, MAX_ARRAY_TEXTURE_LAYERS: 64 })[k] ?? null, createTexture: () => ({}), createBuffer: () => ({}), createVertexArray: () => ({}), createFramebuffer: () => ({}), bindBuffer(_, b) { gl.b = b; }, bindTexture(_, t) { gl.t = t; },
    bufferData(_, d, use, from, n) { if (n) W.log.push(['上傳', ...d.subarray(0, n)].map((v, i) => (i > 0 && i % 24 === 0 ? 0 : v))); }, drawArraysInstanced(m, a, b, n) { W.log.push(['畫', n, gl.mask, gl.blend, gl.t?.k ?? '圖集']); }, depthMask(v) { gl.mask = v; }, blendFunc(a, b) { gl.blend = b; } }, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && k === k.toUpperCase() ? k : () => {}) }); // 第 24 格原廠不寫，留著上一次的
  const table = () => new Proxy({}, { get: (_, k) => k, has: () => true }), WebGL = { createShaderProgram: () => ({ attribute: table(), uniform: table() }) }, Camera = { zoom: 1, direction: 0, getLatitude: () => 0 }, Client = { loadFile: name => (late(name) ? null : files.get(name) ?? null) };
  const deps = { WebGL, glMatrix, StatusConst, Camera, Client, Configs: { get: (_, d) => d }, GraphicsSettings: {}, _vertexShader: '', _fragmentShader: '', Ground: { getShadowFactor: () => 0.75 }, Altitude: { getCellHeight: () => 0 }, Session: { Entity: null }, DB: {}, GR2ModelRenderer: {}, SoundManager: { playPosition() {} }, EntityComposer: { active: false, capture: () => false, suspend: f => f() }, Damage: { add() {} }, reliefOf: lit, ...notes, away: () => false, bare: () => true, first: () => true };
  deps.SpriteAtlas = (await load(V('Renderer/SpriteAtlas.js'), deps)).default; deps.SpriteBatch = (await load(code(BATCH), deps)).default; const S = deps.SpriteRenderer = (await load(code(SPRITE), deps)).default;
  (await load(SMOOTH)).installSpriteSmooth({ api: WebGL, Batch: deps.SpriteBatch, Renderer: S }); S.init(gl);
  const { default: initSound } = await load(V('Renderer/Entity/EntitySound.js'), deps), { default: initRender } = await load(code(RENDER), deps);
  class Entity {
    get virtue() { return this._virtue; } set virtue(v) { this._virtue = v; }
    constructor(o) {
      Object.assign(this, { position: Float32Array.from(o.at), direction: o.dir, headDir: 0, action: 0, _job: 1002, job: 1002, objecttype: o.type, xSize: 5, ySize: 5, depth: 0, virtue: 0, remove_tick: 0, remove_delay: 500, _castGlow: 0, _splitImageAge: -1, hideShadow: o.flat, ACTION, effectColor: Float32Array.of(1, 1, 1, 1), walk: { dist: 0, speed: 150 }, boundingRect: {} });
      this.files = { shadow: { spr: 'm0.spr', act: 'm0.act', size: 1 }, body: { spr: `m${o.kind}.spr`, act: `m${o.kind}.act`, pal: o.dye, size: 1 } }; this.animations = { process() {} };
      this.attachments = { list: [], renderBefore() {}, render: () => { if (this.lamp) { S.image.texture = this.lamp; S.image.palette = null; S.color.fill(1); S.size.fill(20); S.offset.fill(3); S.angle = 0; S.xSize = S.ySize = 5; S.render(); } } }; // 附掛圖：位置大小自己設（EntityAttachments.js 走同一支 renderLayer），混色沿用上一筆的
      for (const k of ['life', 'emblem', 'display', 'dialog', 'cast', 'room']) this[k] = { display: false }; initSound.call(this); initRender.call(this); this.setAction({ action: 0, repeat: true });
    }
    getOpt3(state) { return state !== 0 && this._virtue !== 0 && state === StatusConst.Status.MARIONETTE; }
    setAction(a) { this.action = a.action; this.animation = { tick: clock, frame: 0, repeat: a.repeat ?? false, play: a.play ?? true, next: a.next ?? false, delay: a.delay ?? 0, save: a.save ?? false, speed: a.speed ?? false, length: false }; this.sound.free(); }
    walkProcess() { if (this.action === ACTION.WALK) { this.walk.dist += 0.1; this.position[0] += 0.05; } } entitiesWalkProcess() {}
  }
  Object.assign(Entity, { TYPE_PC: 0, TYPE_MERC: 9, TYPE_FALCON: -6, TYPE_EFFECT: -5, TYPE_MOB: 5, TYPE_ITEM: 2, TYPE_NPC: 6 });
  if (now) { notes.installActorStill({ Entity, Camera, Session: deps.Session, Client, SpriteBatch: deps.SpriteBatch, SpriteRenderer: S, Damage: deps.Damage }); const f = S.g8lAgain; S.g8lAgain = function (...a) { W.again++; return f.apply(this, a); }; }
  const pass = dir => { Camera.direction = dir; S.depth = dir / 100; S.bind3DContext(gl, new Float32Array(16), new Float32Array(16), { color: [0, 0, 0] }); S.beginBatch(gl); const m = new Float32Array(16); for (const e of W.list) e.render(m, m); S.endBatch(); };
  return Object.assign(W, { Entity, files, S, B: deps.SpriteBatch, A: deps.SpriteAtlas, gl, frame(dir, pane) { W.log = []; notes.nextBeat?.(); if (pane >= 0) { notes.aside?.(true); pass(pane); notes.aside?.(false); } const n = W.again; pass(dir); return [W.log, W.again - n]; } });
}
async function story({ still, patch, seed, frames = 260, lit }) {
  const R = random(seed), start = clock = 4e6, hidden = new Set(['m1.act', 'dye1.pal']), files = [library(random(seed)), library(random(seed))], late = name => hidden.has(name) && clock < start + 700, old = await world({ files: files[0], late }), now = await world({ still, patch, files: files[1], late, lit }), both = f => { f(old); f(now); };
  for (let i = 0; i < 16; i++) { const o = { at: [R() * 10, R() * 10, 1], dir: i % 8, type: [5, 5, 2, 6][i % 4], kind: i === 15 ? 5 : i % MOBS, dye: i % 5 === 1 ? `dye${i % 3}.pal` : null, flat: i % 3 > 0 }; both(w => w.list.push(new w.Entity(o))); }
  let dir = 0, again = 0, body = 0, lamps = 0;
  for (let i = 0; i < frames; i++) {
    clock += 12 + Math.floor(R() * 9); const n = Math.floor(R() * 16), k = R(), d = Math.floor(R() * 8), a = R(), one = f => both(w => f(w.list[n], w));
    if (k < 0.1) one(e => e.setAction({ action: ACTION.WALK, repeat: true })); else if (k < 0.2) one(e => e.setAction({ action: a < 0.5 ? ACTION.ATTACK : ACTION.HURT, next: { action: 0, repeat: true }, speed: a < 0.2 ? 70 : false }));
    else if (k < 0.24) one(e => e.setAction({ action: ACTION.HURT, delay: clock + 90, save: { action: ACTION.SIT, repeat: true } })); else if (k < 0.28) one(e => { e.direction = d; }); else if (k < 0.31) one(e => { e.effectColor[d % 4] = 0.2 + a * 0.8; }); else if (k < 0.34) one(e => { e.virtue = a < 0.6 ? StatusConst.OPT3.MARIONETTE : 0; });
    else if (k < 0.37) one(e => { e.xSize = e.ySize = 4 + d % 3; }); else if (k < 0.4) one(e => { Object.assign(e.files.body, { spr: `m${d % MOBS}.spr`, act: `m${d % MOBS}.act` }); }); else if (k < 0.42) one(e => { e.files.body.size = 0.5 + a; }); else if (k < 0.44) one(e => { e.remove_tick = a < 0.5 ? clock : 0; });
    else if (k < 0.47) one(e => { e.lamp = a < 0.7 ? { k: '燈' } : null; }); else if (k < 0.49) one(e => { e.hideEntity = a < 0.4; }); else if (k < 0.51) one(e => { e.files.body.pal = a < 0.6 ? `dye${d % 3}.pal` : null; }); else if (k < 0.6) dir = d; else if (k < 0.62) one(e => { const draw = Object.getPrototypeOf(e).draw ?? e.renderLayer; Object.getPrototypeOf(e).draw = draw; e.renderLayer = a < 0.6 ? function (l, ...rest) { this.position[2] += 0; return draw.call(this, { ...l, angle: 45 }, ...rest); } : draw; });
    if (i % 40 === 5) both(w => { const e = w.list[i % 16]; e.setAction({ action: ACTION.SIT, play: false }); e.remove_tick = clock - 200; }); if (i % 40 === 9) both(w => { w.list[(i - 4) % 16].remove_tick = 0; }); // 淡出到一半又回來，動作圖沒換
    if (i === 90 || i === 200) both(w => { w.A.contextRestored(); w.A.init(w.gl); const fake = { frames: [{ type: 0, width: 40 + i, height: 60, data: new Uint8Array((40 + i) * 60) }] }; w.B.atlasFor(fake, fake.frames[0]); for (const f of w.files.values()) if (f.frames?.[0]) w.B.atlasFor(f, f.frames[0]); }); // 圖集重建，大家換位置（兩邊照同一個順序排，位置才比得出來）
    if (i === 130) both(w => { for (let q = 0; q < 600; q++) w.B.paletteRow({}, new Uint8Array(1024)); }); // 色盤表滿了，下一格從頭來
    const pane = i % 7 === 3 ? (dir + 2) % 8 : -1, [x] = old.frame(dir, pane), [y, m] = now.frame(dir, pane); if (lit) y.forEach(l => { if (l[0] === '上傳') for (let q = 22; q < l.length; q += 24) { const f = l[q] % 1; if (f > 0) { assert.equal(f, lit()); lamps++; } l[q] -= f; } }); assert.deepEqual(y, x, `第 ${i} 格`); again += m; body += now.list.length;
  }
  assert.ok(again > body * 0.4, `大半要是照抄的：${again}／${body}`); if (lit) assert.ok(lamps > body * 0.3, `照抄的也要帶「方向圖備好幾成」：${lamps}/${again}/${body}`);
}
const rules = async o => { Date.now = () => clock; try { for (const seed of [2, 7, 19]) await story({ ...o, seed }); } finally { Date.now = real; } };

void test('送進顯示卡的每個數字、分段、混色、深度都和原廠一樣；大半是照抄的', { timeout: 240000 }, () => rules({ still: STILL }));
void test('角色受光：方向圖備好幾成一直在變，照抄的那幾筆也跟著變；其他數字不動', { timeout: 240000 }, async () => {
  const lit = () => [0, 0.25, 0.375][(clock >> 8) % 3]; await rules({ still: STILL, lit }); await assert.rejects(rules({ still: STILL.replace('if (reliefOf(s.sheet) !== s.lit) relight(s);', ''), lit }), { name: 'AssertionError' });
});
// iPhone 的 discard 不會停：丟掉之後的算式都要在 else 裡。看的是最後送去編的樣子（原廠＋柔化＋亮邊染色都注入完）
const SHADER = 'Renderer/SpriteBatch.fs.raw.js', text = async code => (await load(code)).default;
async function guarded(code) {
  const { fs } = injectSpriteBatch(await text(V('Renderer/SpriteBatch.vs.raw.js')), injectBatch(await text(code))), main = fs.slice(fs.lastIndexOf('void main(void)')); let n = 0; assert.match(main, /g211Sprite\(/); assert.match(main, /g211Linear\(/);
  for (let i = main.indexOf('discard;'); i >= 0; i = main.indexOf('discard;', i + 1)) { n++; const rest = main.slice(i + 8), open = /^\s*\}\s*else\s*\{/.exec(rest); assert.ok(open, `丟掉之後不是接 else：${rest.slice(0, 60)}`); let deep = 1, k = open[0].length; for (; k < rest.length && deep; k++) deep += rest[k] === '{' ? 1 : rest[k] === '}' ? -1 : 0; assert.match(rest.slice(k), /^[\s}]*$/, `else 外面還有東西：${rest.slice(k, k + 80)}`); }
  assert.equal(n, 2, '兩處 discard'); assert.equal(main.split('{').length, main.split('}').length, '括號成對'); const bare = s => s.replace(/\s|\{|\}|else/g, ''); assert.equal(bare(await text(code)), bare(await text(V(SHADER))), '除了 else 與括號，一個字都沒動');
}
void test('人物的片段著色器：丟掉的點，後面整套都在 else 裡；改壞三種都抓得到', async () => {
  const good = spriteElseFill(V(SHADER)); await guarded(good); await assert.rejects(guarded(V(SHADER)), { name: 'AssertionError' }); for (const [from, to] of [['} else {\\n\\n    // Calculate', '} {\\n\\n    // Calculate'], ['fogFactor );\\n    }\\n    }\\n    }\\n}', 'fogFactor );\\n    }\\n    }\\n    }\\n fragColor.a *= 1.0; }']]) { const bad = good.replace(from, to); assert.notEqual(bad, good, from); await assert.rejects(guarded(bad), { name: 'AssertionError' }, from); }
  assert.notEqual(spriteElse.transform(V(SHADER), `E:/x/vendor/rbl/${SHADER}`), V(SHADER)); assert.equal(spriteElse.transform('x', 'E:/x/vendor/rbl/Renderer/SpriteRenderer.fs.raw.js'), null); assert.throws(() => spriteElseFill(good), /anchor moved/);
});
void test('變異：每一條改壞都抓得到', { timeout: 600000 }, async t => {
  const swap = (text, from, to) => { assert.equal(text.split(from).length, 2, `錨點不是剛好一次：${from}`); return text.replace(from, () => to); }, caught = async (name, o) => assert.rejects(rules(o), e => { assert.equal(e.name, 'AssertionError', `${name}：${e.stack}`); t.diagnostic(`${name} → ${e.message.split('\n')[0]}`); return true; }, `沒抓到：${name}`);
  for (const [name, from, to] of [
    ['圖集重建了還用舊位置', 'packed(B, s.sheet) === s.made && ', ''], ['色盤表重來了還用舊的列', '(s.row < 0 || B.paletteRow(s.tint.texture, s.tint.palette) === s.row)', 'true'], ['沒進圖集的也照抄', 'd[i + 20] === B.SOURCE_OWN || d[i + 22] <= B.PALETTE_OWN + 0.5', 'false'],
    ...['c[0] === s.r', 'c[1] === s.g', 'c[2] === s.b', 'c[3] === s.a'].map(c => [`換了顏色還照抄 ${c}`, `${c} && `, '']), ['換了大小還照抄', 'e.xSize === s.xs && e.ySize === s.ys && ', ''], ['圖檔的倍率換了還照抄', ' && f.size === s.size', ''], ['換了怪還照抄', 'f.spr === s.spr && f.act === s.act && ', ''], ['換了染色還照抄', 'f.pal === s.pal && ', ''], ['別人換掉畫一層的函式（發光的波利）還照抄', 'e.renderLayer === s.layer && ', ''],
    ['染色檔還沒到就記', 'tint = spr && f.pal ? L.Client.loadFile(f.pal) : spr', 'tint = spr'], ['小視窗改了筆記', 'if (!pane) { mark(e, s, at); s.from = B.g8lMain.count; }', 'mark(e, s, at); s.from = B.g8lMain.count;'], ['正在淡出的也照抄', '!e.remove_tick && !odd(e) && held', '!odd(e) && held'], ['正在淡出的也記', '!tint || e.remove_tick || odd(e)', '!tint || odd(e)'], ['有狀態光的也照抄', 'e._virtue || ', ''],
  ]) await caught(name, { still: swap(STILL, from, to) });
  for (const [name, file, from, to] of [
    ['混色沒還成一般的', SPRITE, '\t\t\t_blendOne = false;\n\t\t\tconst data', '\t\t\tconst data'], ['整張空白的也改混色', SPRITE, 'for (let i = 0; i < rows.length; i += 24) {', '_blendOne = false;\n\t\tfor (let i = 0; i < rows.length; i += 24) {'], ['先後沒往下數', SPRITE, 'data[o + 3] = this.zIndex++;', 'data[o + 3] = this.zIndex;'], ['遠近用舊的', SPRITE, 'data[o + 17] = this.depth;\n\t\t\tdata[o + 18] = this.shadow;\n\t\t}', 'data[o + 18] = this.shadow;\n\t\t}'], ['位置用舊的', SPRITE, 'data[o] = this.position[0];\n\t\t\tdata[o + 1] = this.position[1];\n\t\t\tdata[o + 2] = this.position[2];\n\t\t\tdata[o + 3] = this.zIndex++;\n\t\t\tdata[o + 17]', 'data[o + 3] = this.zIndex++;\n\t\t\tdata[o + 17]'],
    ['少抄色盤列', SPRITE, 'k < 23', 'k < 22'], ['掉在地上的東西也寫深度', SPRITE, 'false, true, depthMask, false', 'false, true, true, false'], ['怪的深度給錯', RENDER, 'g8lAgain(self, true)', 'g8lAgain(self, false)'], ['沒有告訴它一張幾毫秒', RENDER, 'g8lPace(delay);', ''],
  ]) await caught(name, { still: STILL, patch: (f, c) => (f === file ? swap(c, from, to) : c) });
  for (const f of Object.keys(ACTOR_STILL_SWAPS)) assert.throws(() => actorStillFill(f, V(f).replaceAll('static', 'stat').replaceAll('delay', 'wait')), /anchor moved/);
});
