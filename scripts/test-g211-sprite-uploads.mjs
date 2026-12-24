// G8L-211 g211-fps-main（12/24）：打怪時少從 2D 畫布上傳貼圖（odin-rbl-uploads.mjs；打包時接進原廠檔，gen-odin-rbl-bundle.mjs damageNumber、composerStack）。都拿原廠真的原始碼，改前、改後各跑一份來比。
// 傷害數字：Renderer/Effects/Damage.js 切出「算框 → 拼 → 上傳」那一段。貼圖大小、每一點的顏色、濾鏡設定都要一樣；同一串數字共用一張、最後一個放掉才刪。
// 玩家疊好的圖：Renderer/Entity/EntityComposer.js 整支。每一層都是整數位移、沒旋轉、沒縮放的，在陣列裡疊出來要和畫布逐點相同；不符合的照舊用畫布疊一次，同一組再出現就用留著的點陣。附改壞。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { COMPOSER_STACK_SWAPS, DAMAGE_NUMBER_SWAPS, composerCanvas, composerStack, composerStackFill, damageBoxFill, damageNumber, damageNumberFill } from './gen-odin-rbl-bundle.mjs';
import { tightSide } from '../ops/ro-stack/dashboard/odin-rbl-worker-loads.mjs'; // 數字框的算式（damageBox 換進去的那一行會叫它）

const read = file => readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const OLD = damageBoxFill(read('vendor/rbl/Renderer/Effects/Damage.js')), NEW = damageNumberFill(OLD), UPLOADS = read('odin-rbl-uploads.mjs');
const swap = (code, from, to) => { assert.equal(code.split(from).length, 2, `改壞的錨點：${from}`); return code.replace(from, () => to); };

// 軟體畫布：原廠這一段只用到改尺寸、清空、整數位置貼圖、讀點陣
class Canvas {
  #w = 0; #h = 0; data = new Uint8ClampedArray(0); reads = 0;
  constructor(w = 0, h = 0) { this.width = w; this.height = h; }
  get width() { return this.#w; } set width(v) { this.#w = v; this.data = new Uint8ClampedArray(this.#w * this.#h * 4); }
  get height() { return this.#h; } set height(v) { this.#h = v; this.data = new Uint8ClampedArray(this.#w * this.#h * 4); }
  getContext() {
    return { clearRect: () => this.data.fill(0), getImageData: () => { this.reads++; return { data: this.data.slice() }; },
      drawImage: (src, x, y) => { assert.ok(Number.isInteger(x) && Number.isInteger(y), '整數位置'); for (let r = 0; r < src.height; r++) for (let c = 0; c < src.width; c++) { const s = (r * src.width + c) * 4, d = ((y + r) * this.width + x + c) * 4; if (src.data[s + 3]) this.data.set(src.data.subarray(s, s + 4), d); } } };
  }
}
const SIZES = [[8, 11], [6, 11], [8, 11], [10, 13], [10, 13], [10, 13], [10, 13], [10, 13], [10, 13], [10, 13], [9, 7], [11, 14]]; // 숫자.spr 第 0～9 張（同 test-g211-frame-waste.mjs），後兩張＝K、M
const digits = () => { let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647; return SIZES.map(([w, h]) => { const c = new Canvas(w, h); for (let i = 0; i < c.data.length; i += 4) if (rnd() < 0.6) c.data.set([rnd() * 256, rnd() * 256, rnd() * 256, 255], i); return c; }); };
const WebGL = { toPowerOfTwo: n => { let p = 1; while (p < n) p *= 2; return p; } };
function fakeGl() {
  const live = new Map(), gl = { TEXTURE_2D: 1, RGBA: 2, UNSIGNED_BYTE: 3, LINEAR: 4, TEXTURE_MAG_FILTER: 5, TEXTURE_MIN_FILTER: 6, live, made: 0, deleted: 0, bound: null,
    createTexture() { const t = { id: ++gl.made }; live.set(t, { set: {} }); return t; }, deleteTexture(t) { assert.ok(live.delete(t), '同一張刪兩次'); gl.deleted++; }, bindTexture(_, t) { gl.bound = t; }, texParameteri(_, k, v) { live.get(gl.bound).set[k] = v; }, generateMipmap() { live.get(gl.bound).mips = true; },
    texImage2D(...a) { const canvas = a.length === 6 ? a[5] : null, [w, h] = canvas ? [canvas.width, canvas.height] : [a[3], a[4]], px = canvas ? canvas.data : a[8]; assert.equal(px.length, w * h * 4); Object.assign(live.get(gl.bound), { w, h, px: Buffer.from(px) }); } };
  return gl;
}
const browser = vendor => Object.defineProperty(globalThis, 'navigator', { value: { vendor }, configurable: true }); browser('Apple Computer, Inc.'); // 模組載入時看一次是哪一種瀏覽器
let seq = 0; const module_ = code => { assert.doesNotMatch(code, /^import /m, '這個檔不匯入別人'); return import(`data:text/javascript;base64,${Buffer.from(`${code}\n// ${seq++}`).toString('base64')}`); };
// 原廠 Damage.add 算框到把貼圖掛上數字物件的那一段
const add = (code, env) => { const a = code.indexOf('// Calculate canvas width and height'), b = code.indexOf('let hitSound;', a); assert.ok(a > 0 && b > a); return new Function('g8lTight', ...Object.keys(env), 'numbers', `const obj = {}, PADDING = 2; let i, count, frame, width = 0, height = 0;\n${code.slice(a, b)}\nreturn obj;`).bind(null, tightSide, ...Object.values(env)); };
const LIST = [0, 1, 7, 10, 11, 39, 111, 317, 999, 1000, 1234, 9999, 10203, 88888, 123456, 7654321, 99999999].map(n => String(n).split('')).concat([[...'1234', 10], [...'100', 11]]);

async function numberRules(code = UPLOADS, mips = false) {
  const Configs = { get: key => (key === 'enableMipmap' ? mips : undefined) }, { digitDots, numberTexture, releaseNumber } = await module_(code), frames = digits();
  const was = fakeGl(), now = fakeGl(), procCanvas = new Canvas(), old = add(OLD, { WebGL, Configs, dpr: 3, gl: was, numbersData: frames, procCanvas, procCtx: procCanvas.getContext() }), make = add(NEW, { WebGL, Configs, dpr: 3, gl: now, numbersData: frames, procCanvas: null, procCtx: null, g8lNumberTexture: numberTexture });
  frames.forEach(digitDots); const reads = frames.map(f => f.reads);
  for (const n of LIST) {
    const a = old(n), b = make(n), A = was.live.get(a.texture), B = now.live.get(b.texture), name = n.join('');
    assert.deepEqual([b.width, b.height, b.isDisposable, B.w, B.h, B.set, B.mips], [a.width, a.height, a.isDisposable, A.w, A.h, A.set, A.mips], `${name}：大小與設定`); assert.ok(A.px.equals(B.px), `${name}：每一點都一樣`); assert.ok(A.px.some(v => v), `${name}：有畫東西`);
  }
  assert.deepEqual(frames.map(f => f.reads), reads, '打怪途中不再讀畫布'); assert.deepEqual(reads, frames.map(() => 1), '每個字只讀一次');
  // 共用與放掉
  const gl = fakeGl(), pics = digits(), one = add(NEW, { WebGL, Configs, dpr: 3, gl, numbersData: pics, procCanvas: null, procCtx: null, g8lNumberTexture: numberTexture }), [a, b, c] = [one([...'317']), one([...'317']), one([...'318'])].map(o => o.texture);
  assert.ok(a === b && a !== c && gl.made === 2, '同一串數字同一張'); releaseNumber(gl, a); assert.equal(gl.deleted, 0, '還有一個在畫面上'); releaseNumber(gl, b); assert.deepEqual([gl.deleted, gl.live.has(a), gl.live.has(c)], [1, false, true], '最後一個放掉才刪');
  const d = one([...'317']).texture; assert.ok(d !== a && gl.live.has(d), '刪了之後再出現：重建'); const before = gl.deleted; releaseNumber(gl, gl.createTexture()); assert.equal(gl.deleted, before + 1, '不是這裡建的：照刪');
  const other = digits(), [x, y] = [pics, other].map(numbersData => add(NEW, { WebGL, Configs, dpr: 3, gl, numbersData, procCanvas: null, procCtx: null, g8lNumberTexture: numberTexture })([...'55']).texture); assert.notEqual(x, y, '另一套數字圖不共用');
}
test('傷害數字：和原廠用畫布拼的逐點相同；同一串共用一張、最後一個放掉才刪', async () => { await numberRules(); await numberRules(UPLOADS, true); });
test('傷害數字替換的地方：Damage.js 四處都換到、別的檔不動、錨點對不上就丟錯；載入時就把 0～9 讀好', () => {
  assert.equal(NEW.match(/g8lReleaseNumber\(gl, /g)?.length, 2); assert.doesNotMatch(NEW, /procCtx\.drawImage|gl\.deleteTexture\(/); assert.match(NEW, /g8lDigitDots\(skinData\.numbers\[i\] = sprNumbers\.getCanvasFromFrame\(i\)\);/);
  assert.equal(damageNumber.transform(OLD, 'E:/x/vendor/rbl/Renderer/EffectManager.js'), null); assert.equal(damageNumber.transform(OLD, 'E:/x/ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Damage.js'), NEW);
  for (const [anchor] of DAMAGE_NUMBER_SWAPS) assert.throws(() => damageNumberFill(OLD.replace(new RegExp(anchor.source), 'X')), /anchor moved/, String(anchor));
  const list = /publicDir: false, plugins: \[([^\]]+)\]/.exec(readFileSync(new URL('./gen-odin-rbl-bundle.mjs', import.meta.url), 'utf8'))[1].split(', '); assert.ok(list.indexOf('damageNumber') > list.indexOf('damageBox') && list.includes('damageBox'), '接在 damageBox 後面');
});
// ---- 玩家疊好的圖
const RAW = composerCanvas.transform(read('vendor/rbl/Renderer/Entity/EntityComposer.js'), 'x/vendor/rbl/Renderer/Entity/EntityComposer.js'), STACK = composerStackFill(RAW);
const FRAME_CANVAS = (() => { const src = read('vendor/rbl/Renderer/SpriteRenderer.js'), a = src.indexOf('function fillImageData('), b = src.indexOf('/**', src.indexOf('export function getFrameCanvas(')); assert.ok(a > 0 && b > a); return src.slice(a, b).replace('export function', 'function'); })(); // 原廠把一張圖轉成畫布的那兩支
const div = (a, b) => Math.round(a * b / 255), straight = px => { const out = new Uint8ClampedArray(px.length); for (let i = 0; i < px.length; i += 4) { const a = px[i + 3]; out[i + 3] = a; for (let k = 0; k < 3; k++) out[i + k] = a ? Math.min(255, Math.round(px[i + k] * 255 / a)) : 0; } return out; };
// 8 位元預乘的畫布：移動、左右上下翻照做；轉、縮放只記下「用到了」。reads：讀回幾次（每一次都要停下來等）
class Layered {
  static reads = 0; #w = 300; #h = 150; px = new Uint8Array(this.#w * this.#h * 4); used = 0;
  get width() { return this.#w; } set width(v) { this.#w = v; this.px = new Uint8Array(v * this.#h * 4); } get height() { return this.#h; } set height(v) { this.#h = v; this.px = new Uint8Array(v * this.#w * 4); }
  getContext() {
    const me = this; let m = [0, 0, 1, 1, 0], kept = [];
    return { save: () => kept.push([...m]), restore: () => { m = kept.pop(); }, translate(x, y) { m[0] += x; m[1] += y; }, rotate(r) { m[4] += r; }, scale(x, y) { m[2] *= x; m[3] *= y; }, clearRect: () => me.px.fill(0), getImageData(x, y, w, h) { assert.deepEqual([x, y, w, h], [0, 0, me.width, me.height]); Layered.reads++; return { data: straight(me.px) }; }, createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData(img) { for (let i = 0; i < img.data.length; i += 4) { const a = img.data[i + 3]; for (let k = 0; k < 3; k++) me.px[i + k] = div(img.data[i + k], a); me.px[i + 3] = a; } },
      drawImage(src, x, y, w, h) { me.used++; const left = m[0] + (m[2] < 0 ? -(x + w) : x), top = m[1] + (m[3] < 0 ? -(y + h) : y); if (m[4] || w !== src.width || h !== src.height || !Number.isInteger(left) || !Number.isInteger(top)) return;
        for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) { const s = ((m[3] < 0 ? h - 1 - r : r) * w + (m[2] < 0 ? w - 1 - c : c)) * 4, d = ((top + r) * me.width + left + c) * 4, rest = 255 - src.px[s + 3]; for (let k = 0; k < 4; k++) me.px[d + k] = src.px[s + k] + div(me.px[d + k], rest); } } };
  }
}
function composerGl() {
  const live = new Map(), gl = { TEXTURE_2D: 1, RGBA: 2, UNSIGNED_BYTE: 3, LINEAR: 4, NEAREST: 9, live, bound: null, canvas: 0, plain: 0, createTexture() { const t = {}; live.set(t, {}); return t; }, deleteTexture(t) { live.delete(t); }, bindTexture(_, t) { gl.bound = t; }, texParameteri() {}, pixelStorei(k, v) { gl.unpack = v; },
    texImage2D(...a) { const c = a.length === 6 ? a[5] : null, out = live.get(gl.bound); assert.equal(gl.unpack, false); if (!c) { gl.plain++; assert.equal(a[8].length, a[3] * a[4] * 4); Object.assign(out, { w: a[3], h: a[4], px: Buffer.from(a[8]) }); return; }
      gl.canvas++; Object.assign(out, { w: c.width, h: c.height, px: Buffer.from(straight(c.px)) }); } };
  return gl;
}
async function composer(code, uploads) { // 原廠整支照跑：begin → capture（每一層）→ end
  const gl = composerGl(), drawn = [], S = globalThis.__g8lSprite = { gl, is2D: false, size: [0, 0], offset: [0, 0], color: [1, 1, 1, 1], angle: 0, image: { size: [0, 0] }, renderCanvas: () => false, render() { drawn.push({ ...gl.live.get(S.image.texture), tex: S.image.texture, at: [...S.offset], size: [...S.size] }); } }; S.color.set = v => { for (let i = 0; i < 4; i++) S.color[i] = v[i]; };
  globalThis.__g8lDoc = { createElement: () => new Layered() }; globalThis.__g8lUploads = uploads;
  const body = code.replace(/^import .*$/gm, ''), { default: EntityComposer } = await import(`data:text/javascript;base64,${Buffer.from(`const SpriteRenderer = globalThis.__g8lSprite, SpriteBatch = { active: false }, GraphicsSettings = {}, document = globalThis.__g8lDoc, MAX_COLORS_PER_PALETTE = 4, { keepStack: g8lKeepStack, keptStack: g8lKeptStack, readsBack: g8lReadsBack, stackLayers: g8lStackLayers, TURNS: g8lTurns } = globalThis.__g8lUploads ?? {};\n${FRAME_CANVAS}\n${body}\n// ${seq++}`).toString('base64')}`);
  const paint = (who, layers) => { EntityComposer.begin(who); for (const l of layers) { Object.assign(S, { angle: l.angle ?? 0 }); S.size[0] = l.w; S.size[1] = l.h; S.color.set(l.color ?? [1, 1, 1, 1]); EntityComposer.capture(who, l.frame, l.palette, [l.x, l.y]); } EntityComposer.end(); return drawn.at(-1); };
  return { paint, gl, EntityComposer };
}
let seed = 11; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647, int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const palette = () => Uint8Array.from({ length: 1024 }, (_, i) => (i % 4 === 3 ? 0 : int(0, 255))), indexed = (w, h) => ({ type: 0, width: w, height: h, data: Uint8Array.from({ length: w * h }, () => (rnd() < 0.35 ? 0 : int(1, 255))) });
const rgba = (w, h, soft) => { const d = new Uint8Array(w * h * 4); for (let i = 0; i < d.length; i += 4) if (rnd() < 0.6) d.set([int(0, 255), int(0, 255), int(0, 255), soft ? int(1, 255) : 255], i); return { type: 1, width: w, height: h, data: d }; };
const layer = (frame, pal, x, y, more = {}) => ({ frame, palette: pal, w: frame.width * (more.flip ? -1 : 1), h: frame.height * (more.upside ? -1 : 1), x: x + (frame.width % 2 ? 0.5 : 0), y: y + (frame.height % 2 ? 0.5 : 0), ...more });
async function stackRules(code = UPLOADS, stack = STACK) {
  const uploads = await module_(code), was = await composer(RAW), now = await composer(stack, uploads), P = [palette(), palette(), palette()];
  const same = (layers, name, slack = 0) => { const who = {}, a = was.paint(who, layers), b = now.paint(who, layers); assert.deepEqual([b.w, b.h, b.at, b.size], [a.w, a.h, a.at, a.size], `${name}：大小與位置`); let most = 0; for (let i = 0; i < a.px.length; i++) most = Math.max(most, Math.abs(a.px[i] - b.px[i])); assert.ok(most <= slack, `${name}：最多差 ${most}`); };
  for (let k = 0; k < 40; k++) { // 身體、頭、頭飾、武器：大小、位置、翻面都隨機
    const layers = [layer(indexed(int(20, 70), int(30, 80)), P[k % 3], int(-6, 6), int(-20, -10), { flip: rnd() < 0.4 }), layer(indexed(int(16, 33), int(16, 33)), P[(k + 1) % 3], int(-9, 9), int(-60, -45), { flip: rnd() < 0.4, upside: rnd() < 0.1 })];
    if (k % 2) layers.push(layer(indexed(int(8, 40), int(8, 30)), P[2], int(-12, 12), int(-70, -55))); if (k % 3 === 0) layers.push(layer(rgba(int(16, 48), int(16, 48), false), undefined, int(-30, 30), int(-40, 0), { flip: rnd() < 0.5 }));
    const c = Layered.reads; same(layers, `第 ${k} 組`); assert.equal(Layered.reads, c, `第 ${k} 組沒用到畫布`);
  }
  for (let k = 0; k < 12; k++) same([layer(indexed(40, 60), P[0], 0, -20), layer(rgba(32, 32, true), undefined, int(-20, 20), int(-40, 0), { flip: k % 2 === 1 }), layer(rgba(24, 20, true), undefined, int(-20, 20), int(-40, 0))], `刀光 ${k}`);
  for (let k = 0; k < 16; k++) { // 染色、淡出（每格透明度都在變）、兩樣一起；底下是不透明的、或已經半透明的
    const tint = [[1, 1, 1, 0.98 - k * 0.06], [0.7, 1, 0.55, 1], [0.9, 0.8, 0.7, 0.5]][k % 3]; same([layer(indexed(40, 60), P[0], 0, -20, { color: tint }), layer(indexed(24, 24), P[1], 2, -50, { color: k % 2 ? tint : [1, 1, 1, 1] }), layer(rgba(30, 30, true), undefined, -5, -20, { color: tint })], `染色 ${k}`);
  }
  same([layer(indexed(20, 30), P[0], 0, -20, { color: [0.5, 1, 1, 1] }), layer(indexed(40, 60), P[0], 0, -50)], '同一個調色盤染完馬上回到原色');
  // 不能精確疊的：照舊用畫布疊，讀回來和直接上傳一樣；同一組圖層再出現（換一個人也算）就不再碰畫布
  const body = layer(indexed(32, 48), P[0], 0, -20), trail = layer(indexed(16, 16), P[1], 3, -30), touch = (layers, name) => { const c = Layered.reads; same(layers, name); return Layered.reads - c; };
  for (const [name, odd] of [['轉了', { angle: 356 }], ['放大', { w: 35.5, h: 17.7 }], ['差半格', { x: 3.5 }], ['上下差半格', { y: 3.5 }]]) { assert.equal(touch([body, { ...trail, ...odd }], name), 1, `${name}：整張用畫布`); assert.equal(touch([body, { ...trail, ...odd }], `${name}第二次`), 0, `${name}：同一組不再碰畫布`); }
  const spin = { ...trail, angle: 356 }; for (const [name, layers] of [['換調色盤', [{ ...body, palette: P[2] }, spin]], ['換一張圖', [{ ...body, frame: indexed(32, 48) }, spin]], ['染色', [{ ...body, color: [1, 1, 1, 0.5] }, spin]], ['移一格', [{ ...body, x: 1 }, spin]], ['轉的角度', [body, { ...spin, angle: 4 }]]]) assert.equal(touch(layers, name), 1, `${name}：不是同一組`);
  { const at = k => [body, { ...spin, color: [1 - k / 999, 1, 1, 1] }], fit = Math.floor(uploads.KEPT / now.paint({}, at(0)).px.length); assert.ok(uploads.KEPT <= 1 << 20 && fit > 20 && fit < 900, `最多 1 MB，這種大小的留得下 ${fit} 張`);
    for (let k = 0; k < fit; k++) touch(at(k), `第 ${k} 種`); assert.equal(touch(at(0), '最早那種'), 0, '1 MB 裡都留著'); assert.equal(touch(at(fit), '多一種'), 1); assert.equal(touch(at(0), '剛用過的'), 0, '滿了先丟最久沒用的，剛用過的還在'); assert.equal(touch(at(1), '最久沒用的'), 1, '丟掉的重新疊'); assert.equal(touch(at(3), '還在的'), 0, '一次只丟夠用的'); }
  assert.equal(now.gl.canvas, 0, '不再把畫布直接當貼圖上傳');
  { const who = {}, c = now.gl.plain; now.paint(who, [body]); now.paint(who, [body]); assert.equal(now.gl.plain, c + 1, '沒換就不重傳（原廠本來就這樣）'); }
  // 換動作時兩張輪流：這一格開頭人物影子已經用過上一格那張（odin-actor-shadow.mjs paint），改同一張會把 iPhone 正在畫的那一趟切斷
  { const who = {}, had = now.gl.live.size, tex = [0, 1, 2, 3, 4].map(k => now.paint(who, [{ ...body, x: k }]).tex); assert.ok(tex.every((t, k) => !k || t !== tex[k - 1]), '不改上一格畫過的那張'); assert.equal(new Set(tex).size, 2, '一個人兩張輪流'); assert.equal(now.paint(who, [{ ...body, x: 4 }]).tex, tex[4], '沒換動作就還是同一張'); uploads.TURNS.on = false; assert.deepEqual([5, 6].map(k => now.paint(who, [{ ...body, x: k }]).tex), [tex[4], tex[4]], '手機一鍵量關掉時：照原廠改同一張'); uploads.TURNS.on = true; assert.notEqual(now.paint(who, [{ ...body, x: 7 }]).tex, tex[4]);
    assert.equal(now.gl.live.size, had + 2); now.EntityComposer.remove(who); assert.equal(now.gl.live.size, had, '離開時兩張一起放掉'); now.paint(who, [body]); assert.equal(now.gl.live.size, had + 1, '只站著的人一張就夠'); now.EntityComposer.remove(who); assert.equal(now.gl.live.size, had); }
  { const pal = palette(), f = indexed(20, 20), a = now.paint({}, [layer(f, pal, 0, 0)]).px, b = now.paint({}, [layer(f, P[1], 0, 0)]).px; assert.ok(!a.equals(b), '換調色盤顏色就換'); same([layer(f, pal, 0, 0)], '再換回來'); }
}
// Chrome：陣列疊不了的整張照原廠（畫布直接上傳、不讀回、不留）
async function chromeRules(code = UPLOADS) {
  browser('Google Inc.'); try {
    const uploads = await module_(code), was = await composer(RAW), now = await composer(STACK, uploads), P = [palette(), palette()], reads = Layered.reads, body = layer(indexed(32, 48), P[0], 0, -20), spin = { ...layer(indexed(16, 16), P[1], 3, -30), angle: 356 };
    for (let k = 0; k < 2; k++) { const a = was.paint({}, [body, spin]), b = now.paint({}, [body, spin]); assert.ok(a.px.equals(b.px)); } assert.deepEqual([now.gl.canvas, now.gl.plain, Layered.reads - reads], [2, 0, 0], '每次都用畫布上傳、一次都不讀回'); now.paint({}, [body]); assert.deepEqual([now.gl.canvas, now.gl.plain], [2, 1], '疊得了的照樣用陣列');
  } finally { browser('Apple Computer, Inc.'); }
}
test('玩家疊好的圖：在陣列裡疊的和畫布逐點相同（翻面、半透明、染色、淡出）；轉的、縮放的照舊用畫布，iPhone 的引擎讀回來留著、Chrome 不讀回', async () => { await stackRules(); await chromeRules(); });
test('玩家疊好的圖替換的地方：三處都換到、別的檔不動、錨點對不上就丟錯', () => {
  assert.equal(composerStack.transform(RAW, 'E:/x/ops/ro-stack/dashboard/vendor/rbl/Renderer/Entity/EntityComposer.js'), STACK); assert.equal(composerStack.transform(RAW, 'E:/x/vendor/rbl/Renderer/Entity/EntityRender.js'), null);
  for (const [anchor] of COMPOSER_STACK_SWAPS) assert.throws(() => composerStackFill(RAW.replace(new RegExp(anchor.source), 'X')), /anchor moved/, String(anchor));
  assert.match(readFileSync(new URL('./gen-odin-rbl-bundle.mjs', import.meta.url), 'utf8'), /plugins: \[composerCanvas, composerStack,/, '接在 composerCanvas 後面');
});

const MUTANTS = [
  ['沒清乾淨', 'else sheet.fill(0, 0, size);', ''], ['字距少一點', 'x += f.width + gap;', 'x += f.width + gap - 1;'], ['矮的字沒置中', 'top = y + ((tall - f.height) >> 1)', 'top = y'], ['少一列', 'r < f.height; r++) sheet', 'r < f.height - 1; r++) sheet'],
  ['每次都建', 'if (same) { users.get(same).n++; return same; }', ''], ['沒加人數', 'users.get(same).n++; ', ''], ['放掉沒扣', 'if (u && --u.n > 0) return;', 'if (u && u.n > 1) return;'], ['每次都讀畫布', 'if (!d) dots.set(canvas, d =', 'if (d || !d) dots.set(canvas, d ='], ['沒設放大濾鏡', 'gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);\n', 'gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);\n'],
  ['疊之前沒清', 'else stack.fill(0, 0, size);', ''], ['翻面沒翻', 'step = w < 0 ? -1 : 1', 'step = 1'], ['翻面差一點', '(w < 0 ? f.width - 1 : 0)', '(w < 0 ? f.width : 0)'], ['上下翻漏了', '(h < 0 ? f.height - 1 - r : r)', 'r'], ['調色盤不換', '!(plain && inks === palette)', '!(plain && inks)'], ['染過沒換回來', 'inks = plain ? palette : null;', 'inks = palette;'], ['紅藍反了', '| (b << 16) | (g << 8) | r', '| (r << 16) | (g << 8) | b'],
  ['透明的也蓋', 'if (data[from]) stack[to]', 'stack[to]'], ['轉了也疊', 'if (angle || ', 'if ('], ['放大也疊', 'Math.abs(w) !== f.width || Math.abs(h) !== f.height || ', ''], ['淡出沒算', '255 * c[3]', '255'], ['染色沒算', 'palette[i * 4 + 1] * c[1]', 'palette[i * 4 + 1]'], ['刀光的染色沒算', 'data[o + 2] * c[2]', 'data[o + 2]'], ['差半格也疊', 'if (!Number.isInteger(x - minX - f.width / 2)', 'if (!Number.isInteger(y - minY - f.height / 2)'],
  ['半透明當不透明', 'if (a === 255) { stack[to] = px; continue; }', 'if (a) { stack[to] = px; continue; }'], ['底下的沒淡', 'over(over((under >>> k) & 255, ua), rest)', 'over((under >>> k) & 255, ua)'],
  ['每種瀏覽器都讀回', "globalThis.navigator?.vendor === 'Apple Computer, Inc.'", 'true'], ['都不讀回', "globalThis.navigator?.vendor === 'Apple Computer, Inc.'", 'false'], ['留著的沒拿來用', 'if (!px) return null; kept', 'if (px || !px) return null; kept'], ['換了圖也當同一組', 'return `#${n}`;', "return '#';"], ['先進先出', 'kept.delete(name); kept.set(name, px); return px;', 'return px;'], ['滿了不丟', 'if (held <= KEPT) break;', 'break;'], ['丟了沒扣', ' held -= old.length;', ''], ['多一張就全丟', 'if (held <= KEPT) break; ', ''], ['每次都是新編號', 'if (!n) ids.set', 'if (n || !n) ids.set'],
  ['放掉沒從清單拿掉', 'u.of.delete(u.kind); ', ''], ['縮圖鏈漏了', 'if (mips) gl.generateMipmap(gl.TEXTURE_2D);', ''], ['不分哪一套圖', 'strings.get(frames)', 'strings.get(gl)'],
];
test('改壞的都要紅', async () => {
  const survived = [];
  for (const [name, from, to] of [['改這格畫過的那張', 'if (gl && g8lTurns.on) [entry.texture, entry.g8lOther] = [entry.g8lOther ?? gl.createTexture(), entry.texture];', ''], ['每次都建新的', 'entry.g8lOther ?? gl.createTexture()', 'gl.createTexture()'], ['另一張沒放掉', 'if (entry.g8lOther) ctx.deleteTexture(entry.g8lOther);', '']]) try { await stackRules(UPLOADS, swap(STACK, from, to)); survived.push(name); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push(`${name}（${error.message}）`); }
  for (const [name, from, to] of MUTANTS) { const code = swap(UPLOADS, from, to); try { await numberRules(code); await numberRules(code, true); await stackRules(code); await chromeRules(code); survived.push(name); } catch (error) { if (!(error instanceof assert.AssertionError || error instanceof TypeError || error instanceof RangeError)) survived.push(`${name}（${error.message}）`); } }
  console.log(`sprite-uploads 改壞 ${MUTANTS.length + 3}，沒抓到 ${survived.length}`); assert.deepEqual(survived, []);
});
