// G8L-211 記憶體第三批 5：打包時 EntityComposer 的 GL 條目共用一張合成畫布（scripts/gen-odin-rbl-bundle.mjs composerCanvas）。
// 原廠檔用替身載入（SpriteRenderer、SpriteBatch、Graphics 換成假物件），跑打包轉換後的程式：一百個實體各合成一次、再換幀重合成，
// 數建立的畫布與存活像素；每次上傳的內容必須是那個實體自己的圖層（共用畫布不能串圖）。沒有 gl 時照原廠各建一張。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { composerCanvas } from './gen-odin-rbl-bundle.mjs';

const ID = 'E:/x/ops/ro-stack/dashboard/vendor/rbl/Renderer/Entity/EntityComposer.js';
const SOURCE = readFileSync(new URL('../ops/ro-stack/dashboard/vendor/rbl/Renderer/Entity/EntityComposer.js', import.meta.url), 'utf8');

let loads = 0;
async function load(code) {
  const body = `// ${loads++}
${code}`.replace(/^import .*$/gm, '')
    .replace('class EntityComposer', 'const { SpriteRenderer, SpriteBatch, GraphicsSettings, getFrameCanvas } = globalThis.__composerRig;\nclass EntityComposer');
  return (await import(`data:text/javascript;base64,${Buffer.from(body).toString('base64')}`)).default;
}

function rig(gl) {
  const canvases = [], uploads = [];
  const canvas = () => {
    const c = { width: 300, height: 150, drawn: [] };
    c.getContext = () => ({ clearRect: () => { c.drawn = []; }, save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, drawImage: source => c.drawn.push(source.id) });
    canvases.push(c);
    return c;
  };
  globalThis.document = { createElement: () => canvas() };
  const SpriteRenderer = { gl, is2D: false, size: [64, 96], angle: 0, color: new Float32Array([1, 1, 1, 1]), offset: [0, 0],
    image: { size: [0, 0] }, renderCanvas: () => false, render() {} };
  globalThis.__composerRig = { SpriteRenderer, SpriteBatch: { active: false }, GraphicsSettings: { pixelPerfectSprites: false },
    getFrameCanvas: (cache, frame) => ({ id: frame.id }) };
  if (gl) gl.texImage2D = (...args) => { const c = args.at(-1); uploads.push({ size: [c.width, c.height], drawn: [...c.drawn] }); };
  return { canvases, uploads, SpriteRenderer };
}
const fakeGL = () => ({ TEXTURE_2D: 1, NEAREST: 2, LINEAR: 3, createTexture: () => ({}), deleteTexture() {}, bindTexture() {}, texParameteri() {}, pixelStorei() {} });

async function compose(code, gl = fakeGL()) {
  const r = rig(gl), Composer = await load(code);
  const entities = Array.from({ length: 100 }, (_, i) => ({ i }));
  for (const step of [0, 1]) for (const e of entities) {
    r.SpriteRenderer.is2D = false; Composer.begin(e);
    const layer = () => r.SpriteRenderer.size.splice(0, 2, 64, 96); // 原廠每層畫之前設自己的尺寸
    layer(); Composer.capture(e, { id: `body${e.i}-${step}`, width: 10, height: 10 }, null, [0, 0]);
    layer(); Composer.capture(e, { id: `head${e.i}-${step}`, width: 10, height: 10 }, null, [0, -20]);
    Composer.end();
  }
  const pixels = r.canvases.reduce((n, c) => n + c.width * c.height * 4, 0);
  return { ...r, pixels };
}
const transformed = () => composerCanvas.transform(SOURCE, ID);

test('GL：一百個實體共用一張合成畫布，每次上傳是自己的圖層', async () => {
  const before = await compose(SOURCE), after = await compose(transformed());
  console.log(`合成畫布：改前 ${before.canvases.length} 張 ${before.pixels} B，改後 ${after.canvases.length} 張 ${after.pixels} B（每實體 64×116）`);
  assert.equal(before.canvases.length, 100);
  assert.equal(after.canvases.length, 1, 'GL 只建一張');
  assert.deepEqual(after.uploads, before.uploads, '上傳的尺寸與圖層和原廠逐次相同');
  assert.deepEqual(after.uploads[150].drawn, ['body50-1', 'head50-1']);
});
test('沒有 gl：照原廠每個條目各建（2D 分支不動）', async () => {
  const code = transformed();
  assert.match(code, /canvas: gl \? \(g8lComposeCanvas \?\?= document\.createElement\('canvas'\)\) : document\.createElement\('canvas'\),/);
  assert.equal(composerCanvas.transform(SOURCE, 'E:/x/other.js'), null, '只動 EntityComposer.js');
});
test('變異：轉換沒接上（plugins 漏掉）會轉紅', async () => {
  const gen = readFileSync(new URL('./gen-odin-rbl-bundle.mjs', import.meta.url), 'utf8');
  assert.match(gen, /plugins: \[[^\]]*\bcomposerCanvas\b/, '打包有用到轉換');
  const after = await compose(SOURCE);
  assert.notEqual(after.canvases.length, 1);
});
test('變異：錨點對不上要丟錯，不默默略過', () => {
  assert.throws(() => composerCanvas.transform(SOURCE.replace("canvas: document.createElement('canvas'),", "canvas: document.createElement( 'canvas'),"), ID), /anchor moved/);
});
