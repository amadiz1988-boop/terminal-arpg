// G8L-211 g211-fps-main（12/24）：打怪時少從 2D 畫布上傳貼圖（odin-rbl-uploads.mjs；打包時接進原廠檔，gen-odin-rbl-bundle.mjs damageNumber）。拿原廠真的原始碼，改前、改後各跑一份來比。
// 傷害數字：Renderer/Effects/Damage.js 切出「算框 → 拼 → 上傳」那一段。貼圖大小、每一點的顏色、濾鏡設定都要一樣；同一串數字共用一張、最後一個放掉才刪。
// 附改壞。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DAMAGE_NUMBER_SWAPS, damageBoxFill, damageNumber, damageNumberFill } from './gen-odin-rbl-bundle.mjs';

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
let seq = 0; const module_ = code => { assert.doesNotMatch(code, /^import /m, '這個檔不匯入別人'); return import(`data:text/javascript;base64,${Buffer.from(`${code}\n// ${seq++}`).toString('base64')}`); };
// 原廠 Damage.add 算框到把貼圖掛上數字物件的那一段
const add = (code, env) => { const a = code.indexOf('// Calculate canvas width and height'), b = code.indexOf('let hitSound;', a); assert.ok(a > 0 && b > a); return new Function(...Object.keys(env), 'numbers', `const obj = {}, PADDING = 2; let i, count, frame, width = 0, height = 0;\n${code.slice(a, b)}\nreturn obj;`).bind(null, ...Object.values(env)); };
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
const MUTANTS = [
  ['沒清乾淨', 'else sheet.fill(0, 0, size);', ''], ['字距少一點', 'x += f.width + gap;', 'x += f.width + gap - 1;'], ['矮的字沒置中', 'top = y + ((tall - f.height) >> 1)', 'top = y'], ['少一列', 'r < f.height; r++) sheet', 'r < f.height - 1; r++) sheet'],
  ['每次都建', 'if (of[kind]) { users.get(of[kind]).n++; return of[kind]; }', ''], ['沒加人數', 'users.get(of[kind]).n++; ', ''], ['放掉沒扣', 'if (u && --u.n > 0) return;', 'if (u && u.n > 1) return;'], ['每次都讀畫布', 'if (!d) dots.set(canvas, d =', 'if (d || !d) dots.set(canvas, d ='], ['沒設放大濾鏡', 'gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);\n', 'gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);\n'],
  ['縮圖鏈漏了', 'if (mips) gl.generateMipmap(gl.TEXTURE_2D);', ''], ['不分哪一套圖', 'strings.get(frames)', 'strings.get(gl)'],
];
test('改壞的都要紅', async () => {
  const survived = [];
  for (const [name, from, to] of MUTANTS) { const code = swap(UPLOADS, from, to); try { await numberRules(code); await numberRules(code, true); survived.push(name); } catch (error) { if (!(error instanceof assert.AssertionError || error instanceof TypeError || error instanceof RangeError)) survived.push(`${name}（${error.message}）`); } }
  console.log(`sprite-uploads 改壞 ${MUTANTS.length}，沒抓到 ${survived.length}`); assert.deepEqual(survived, []);
});
