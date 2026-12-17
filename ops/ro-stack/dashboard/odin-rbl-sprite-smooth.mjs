// G8L-211 mem-budget B（12/17 使用者：壓記憶體）：怪物與 NPC 的身體圖由 Worker 保留成 8-bit 索引（odin-rbl-worker-loads.mjs indexedLooks，標 g211Smooth），
// 圖集與每格貼圖都只佔 RGBA 的 1/4。Legacy 轉 RGBA 是為了讓它們走 LINEAR（Core/Client.js:320-324、Renderer/SpriteAtlas.js:104-108），玩家的索引圖則走
// 另一種「半格內插」（SpriteRenderer.fs、SpriteBatch.fs bilinearSample）。這裡讓 g211Smooth 的圖在著色器裡先查調色盤、再照 GPU 的 LINEAR 內插
// （格心在 +0.5、CLAMP_TO_EDGE、權重 1/256 四捨五入：tools/lin-probe 量 d3d11 與 RGBA LINEAR 差 ≤1/255），畫出來和 RGBA 一樣。
// 標記：批次（SpriteBatch.js:335 record）把那一筆的調色盤列 +0.25（原文 int(z + 0.5)、z > -0.5、abs(z + 1) > 0.5 的判斷都不變）；
// 單畫（SpriteRenderer.js:29 RenderCanvas3D）用 uniform uG211Smooth。注入照 odin-gfx.mjs:241 的寫法包 WebGL.createShaderProgram，但比對內容（odin-gfx 的注入可能先套）。
// shortcut: pixelPerfectSprites（Preferences/Graphics.js:52，本產品沒有開關）開著時這些圖仍是 LINEAR；要開放該設定時再加 NEAREST 分支。

const NL = JSON.parse('"\\n"'); // 不寫字面換行（String.fromCharCode 也會被折疊）：打包器會把模板字串裡的換行展開成真的行，生成束行數就長（check-structure-budget R5）
export const MARK = 0.25;
const MAIN = 'void main(void) {';
const BATCH_AT = 'if (abs(vSource.z + 1.0) > 0.5) { // a palette: not -1';
const RENDERER_AT = 'textureSample = bilinearSample( vTextureCoord, uDiffuse, uPalette );';
// 一格：索引 0＝透明（Client.js 轉 RGBA 時 alpha 0、Sprite.js compile 全 0），其餘＝調色盤色、alpha 1。k 不繞回（RGBA 版 255 號就是 255 號色）。
const LINEAR = (texel, size) => [
  `vec4 g211Linear(vec2 uv) { // G8L-211 mem-budget B: LINEAR + CLAMP_TO_EDGE on the frame, after the palette`,
  `    ${size}`,
  '    vec2 p = uv * size - 0.5, f = floor(fract(p) * 256.0 + 0.5) / 256.0;',
  '    ivec2 i = ivec2(floor(p)), n = ivec2(size);',
  `    return mix(mix(${texel('i')}, ${texel('i + ivec2(1, 0)')}, f.x), mix(${texel('i + ivec2(0, 1)')}, ${texel('i + ivec2(1, 1)')}, f.x), f.y);`,
  '}',
].join(NL);
const BATCH_FN = [
  'vec4 g211Texel(ivec2 t, ivec2 n, ivec2 o) {',
  '    t = o + clamp(t, ivec2(0), n - ivec2(1));',
  '    float i = vSource.x > 0.5 ? texelFetch(uIndexAtlas, ivec3(t, int(vSource.y + 0.5)), 0).x : texelFetch(uDiffuse, t, 0).x;',
  '    int k = int(i * 255.0 + 0.5);',
  '    if (k == 0) return vec4(0.0);',
  '    return vec4((vSource.z > -0.5 ? texelFetch(uPaletteAtlas, ivec2(k, int(vSource.z + 0.5)), 0) : texelFetch(uPalette, ivec2(k, 0), 0)).rgb, 1.0);',
  '}',
  LINEAR(t => `g211Texel(${t}, n, o)`, 'vec2 atlasSize = vSource.x > 0.5 ? uIndexAtlasSize : vec2(textureSize(uDiffuse, 0)); vec2 size = floor((vUV.zw - vUV.xy) * atlasSize + 0.5); ivec2 o = ivec2(floor(vUV.xy * atlasSize + 0.5));'),
].join(NL);
const RENDERER_FN = [
  'uniform bool uG211Smooth;',
  'vec4 g211Texel(ivec2 t, ivec2 n) {',
  '    int k = int(texelFetch(uDiffuse, clamp(t, ivec2(0), n - ivec2(1)), 0).x * 255.0 + 0.5);',
  '    return k == 0 ? vec4(0.0) : vec4(texelFetch(uPalette, ivec2(k, 0), 0).rgb, 1.0);',
  '}',
  LINEAR(t => `g211Texel(${t}, n)`, 'vec2 size = vec2(textureSize(uDiffuse, 0));'),
].join(NL);

const before = (src, at, add) => { const i = src.indexOf(at); return i < 0 ? null : src.slice(0, i) + add + src.slice(i); };
// SpriteBatch.fs（odin-gfx 注入後也認得）；不是就 null
export function injectBatch(fs) {
  if (typeof fs !== 'string' || !fs.includes('uniform sampler2DArray uIndexAtlas;') || !fs.includes(BATCH_AT) || fs.includes('g211Linear')) return null;
  const x = before(fs, MAIN, BATCH_FN + NL + NL);
  return x && x.replace(BATCH_AT, `if (abs(fract(vSource.z) - ${MARK.toFixed(2)}) < 0.01) { // G8L-211 mem-budget B: g211Smooth${NL}        textureSample = g211Linear( vTextureCoord );${NL}    }${NL}    else ${BATCH_AT}`);
}
export function injectRenderer(fs) {
  if (typeof fs !== 'string' || !fs.includes('uniform bool uUsePal;') || !fs.includes(RENDERER_AT) || fs.includes('g211Linear')) return null;
  const x = before(fs, MAIN, RENDERER_FN + NL + NL);
  return x && x.replace(RENDERER_AT, `textureSample = uG211Smooth ? g211Linear( vTextureCoord ) : bilinearSample( vTextureCoord, uDiffuse, uPalette );`);
}

// 裝一次（舞台模組載入時，odin-rbl-stage.mjs:43；要在 odin-gfx installGfx 之前，讓它的身分比對看到原文）。api＝Utils/WebGL.js、Batch＝SpriteBatch、
// Renderer＝SpriteRenderer。回傳診斷（也放在 spriteSmooth）。
export let spriteSmooth = null;
export function installSpriteSmooth({ api, Batch, Renderer }) {
  if (spriteSmooth) return spriteSmooth;
  const state = spriteSmooth = { batch: false, renderer: null, marked: 0, direct: 0 };
  const create = api.createShaderProgram;
  api.createShaderProgram = function (g, vs, fs, ...rest) {
    const b = injectBatch(fs), r = b ? null : injectRenderer(fs);
    if (b || r) {
      try {
        const p = create.call(this, g, vs, b || r, ...rest);
        if (b) state.batch = true; else state.renderer = p;
        return p;
      } catch { /* 注入版編不過：照原文（這些圖退回 Legacy 的半格內插，顏色仍對） */ }
    }
    return create.call(this, g, vs, fs, ...rest);
  };
  let last = null;
  const record = Batch.record;
  Batch.record = function (...args) { const data = record.apply(this, args); last = { data, at: Batch.offset }; return data; };
  const smoothing = new WeakMap();
  const wrap = inner => {
    let w = smoothing.get(inner);
    if (!w) smoothing.set(inner, (w = function (...args) {
      const img = this.image;
      if (!img.palette || img.spr?.g211Smooth !== true || !img.frame || img.frame.texture !== img.texture) return inner.apply(this, args);
      if (Batch.active) {
        last = null;
        const out = inner.apply(this, args);
        const z = last ? last.data[last.at + 22] : -1; // 第 23 個 float＝調色盤列（SpriteRenderer.js:199）
        if (z >= 0 || z === -2) { last.data[last.at + 22] = z + MARK; state.marked++; }
        last = null;
        return out;
      }
      const loc = state.renderer?.uniform?.uG211Smooth, gl = this.gl;
      if (!loc || !gl) return inner.apply(this, args);
      gl.uniform1i(loc, 1); state.direct++;
      try { return inner.apply(this, args); } finally { gl.uniform1i(loc, 0); }
    }));
    return w;
  };
  const bind3D = Renderer.bind3DContext;
  Renderer.bind3DContext = function (...args) { const out = bind3D.apply(this, args); if (typeof this.render === 'function') this.render = wrap(this.render); return out; };
  return state;
}
