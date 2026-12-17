#!/usr/bin/env node
// G8L-211 M43：換 WebGL 環境（odin-rbl-context.mjs watchContext）後，SpriteRenderer 單畫路徑（不經批次：傷害數字 Damage.js:529-675、雲 Sky.js:160-207、
// 2D 技能特效 TwoDEffect.js:685-738、天氣、中毒、畫面特效、台怪傷害數字 odin-tw-damage.mjs:116-130）要和換之前畫得一樣。
// 這些呼叫每幀設 angle 0、shadow 1；RenderCanvas3D 只在值變了才上傳（SpriteRenderer.js:64、:83、:105、:119），新環境的 program 卻全是 0。
// 頁面：真的殼＋watchContext＋vendor SpriteRenderer（伺服器送檔時套打包的 spriteRestore 轉換＝正式打包檔的樣子；?raw=1 送原檔＝修之前）。
// 同一組單畫（RGBA 圖、調色盤圖，各帶 depth／shadow／angle）在換前、換後各畫一次：像素相同、有圖、四個 uniform 的值相同、0 個 GL 錯誤。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { spriteRestore } from './gen-odin-rbl-bundle.mjs';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard');
const TIMEOUT = { timeout: 120000 };
const BUNDLER = readFileSync(join(import.meta.dirname, 'gen-odin-rbl-bundle.mjs'), 'utf8');
const STAGE = readFileSync(join(DASH, 'odin-rbl-bundle/odin-rbl-stage.js'), 'utf8');
const CONTEXT = readFileSync(join(DASH, 'odin-rbl-context.mjs'), 'utf8');

const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
const out = window.__out = { done: false };
try {
  const V = '/vendor/rbl';
  const [{ default: SpriteRenderer }, { default: glMatrix }, ctxMod] = await Promise.all([V + '/Renderer/SpriteRenderer.js', V + '/Utils/gl-matrix.js', '/odin-rbl-context.mjs'].map(u => import(u)));
  const canvas = Object.assign(document.createElement('canvas'), { width: 128, height: 128 }); document.body.append(canvas);
  const opts = { preserveDrawingBuffer: true, antialias: false, premultipliedAlpha: false, depth: true };
  const gl = ctxMod.shellGl(canvas.getContext('webgl2', opts)); // 舞台同一個順序：殼 → init（boot）→ watchContext
  SpriteRenderer.init(gl);
  let renewed; const isRenewed = new Promise(r => { renewed = r; });
  ctxMod.watchContext({ Renderer: { gl, canvas }, getContext: c => c.getContext('webgl2', opts), on: kind => { if (kind !== 'lost') renewed(kind); } });
  let tex, pal, idx;
  const upload = () => { // 換環境後圖照 Legacy 重新上傳（MemoryManager.forceClean 之後）
    const t = (w, h, fmt, data, filter) => { const x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, fmt, w, h, 0, fmt, gl.UNSIGNED_BYTE, data);
      for (const [k, v] of [[gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return x; };
    tex = t(8, 8, gl.RGBA, Uint8Array.from({ length: 256 }, (_, i) => (i & 3) === 3 ? 255 : 40 + (i * 7) % 200), gl.NEAREST);
    idx = t(8, 8, gl.LUMINANCE, Uint8Array.from({ length: 64 }, (_, i) => 1 + (i % 5)), gl.NEAREST);
    pal = t(256, 1, gl.RGBA, Uint8Array.from({ length: 1024 }, (_, i) => (i & 3) === 3 ? 255 : (i * 13) % 251), gl.NEAREST);
  };
  const mv = glMatrix.mat4.create(), pr = glMatrix.mat4.create(); glMatrix.mat4.ortho(pr, -2, 2, -2, 2, -50, 50);
  const fog = { use: false, exist: false, far: 30, near: 180, factor: 1, color: [1, 1, 1] };
  // Damage.js:529-533＋:675 的順序：bind3DContext、shadow／angle、render
  const frame = () => {
    gl.viewport(0, 0, 128, 128); gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const R = SpriteRenderer; R.bind3DContext(gl, mv, pr, fog);
    for (const [x, usePal, depth, shadow] of [[-1.2, true, 0.25, 0.7], [0, false, 0.25, 0.7], [1.2, true, 0.25, 0.7]]) { // 換前最後一張、換後第一張都是調色盤圖
      R.shadow = shadow; R.angle = 0; R.depth = depth; R.color.set([1, 1, 1, 1]); R.size[0] = R.size[1] = 70; R.offset[0] = R.offset[1] = 0;
      R.position[0] = x; R.position[1] = 0; R.position[2] = 0; R.zIndex = 0; R.disableDepthCorrection = true; R.xSize = R.ySize = 5;
      R.sprite = { type: usePal ? 0 : 1 }; R.image.texture = usePal ? idx : tex; R.image.palette = usePal ? pal : null; R.image.size[0] = R.image.size[1] = 16;
      R.render(false);
    }
    const prog = gl.getParameter(gl.CURRENT_PROGRAM), u = n => { const v = gl.getUniform(prog, gl.getUniformLocation(prog, n)); return v && typeof v === 'object' ? Array.from(v) : v; };
    const px = new Uint8Array(128 * 128 * 4); gl.readPixels(0, 0, 128, 128, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let lit = 0; for (let i = 0; i < px.length; i += 4) if (px[i] || px[i + 1] || px[i + 2]) lit++;
    return { px: Array.from(px), lit, uniforms: { shadow: u('uShadow'), depth: u('uSpriteRendererDepth'), usePal: u('uUsePal'), angle: u('uSpriteRendererAngle') }, err: gl.getError() };
  };
  upload(); frame(); out.before = frame();
  gl.getExtension('WEBGL_lose_context').loseContext(); out.renewed = await isRenewed;
  while (gl.getError() !== gl.NO_ERROR) { /* renew 之前的 */ }
  upload(); out.after = frame();
} catch (e) { out.error = String(e?.stack || e); }
out.done = true;
</script>`;

let server, browser, base, restore = spriteRestore, contextSource = null;
before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x'), path = decodeURIComponent(url.pathname);
    if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const file = normalize(join(DASH, path));
    if (!file.startsWith(DASH)) { res.writeHead(403); res.end(); return; }
    try {
      let body = readFileSync(file);
      if (file.endsWith(join('Renderer', 'SpriteRenderer.js')) && !(req.headers.referer ?? '').includes('raw=1')) body = restore.transform(body.toString('utf8'), file) ?? body; // 正式打包檔的樣子
      if (contextSource && file.endsWith('odin-rbl-context.mjs')) body = contextSource;
      res.writeHead(200, { 'content-type': ['.js', '.mjs'].includes(extname(file)) ? 'text/javascript' : 'application/octet-stream', 'cache-control': 'no-store' }); res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await new Promise(resolve => server?.close(resolve)); });

async function run(query = '') {
  const context = await browser.newContext(), page = await context.newPage(); // 新 context：不吃上一次的模組快取
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + query);
  await page.waitForFunction(() => window.__out?.done, null, { timeout: 90000 });
  const out = await page.evaluate(() => window.__out);
  await context.close();
  assert.equal(out.error, undefined, out.error); assert.deepEqual(errors, []); assert.equal(out.renewed, 'renewed');
  return out;
}
function rules(out) {
  assert.ok(out.before.lit > 500, `換之前有圖（lit ${out.before.lit}）`);
  assert.equal(out.before.err, 0); assert.equal(out.after.err, 0, '換之後 0 個 GL 錯誤');
  assert.deepEqual(out.after.uniforms, out.before.uniforms, 'M43 換之後單畫的 shadow／depth／usePal／angle 和換之前一樣');
  assert.equal(out.after.lit, out.before.lit, 'M43 換之後單畫有圖');
  assert.ok(out.after.px.every((v, i) => v === out.before.px[i]), 'M43 換之後逐像素和換之前相同');
}

test('M43 換 WebGL 環境後，單畫路徑（傷害數字、雲、2D 特效、天氣…）和換之前逐像素相同', TIMEOUT, async () => { rules(await run()); });
test('M43 對照：原檔（修之前）換環境後單畫畫不出來（測試比得出差）', TIMEOUT, async () => {
  const out = await run('?raw=1');
  assert.throws(() => rules(out), assert.AssertionError);
  assert.equal(out.after.lit, 0, `修之前換環境後沒有圖（lit ${out.after.lit}）`);
});
test('M43 打包：舞台檔帶 contextRestored，watchContext 換環境時呼叫', () => {
  assert.match(BUNDLER, /plugins: \[composerCanvas, damageMsgCanvas, spriteRestore\]/);
  assert.match(STAGE, /static contextRestored\(\)\{\w+=\w+=\w+=\w+=null\}static init\(/, 'regenerate: node scripts/gen-odin-rbl-bundle.mjs --write');
  assert.match(CONTEXT, /SpriteBatch\.contextRestored\(\);\n\s+SpriteRenderer\.contextRestored\?\.\(\);/);
  for (const bad of ['', 'x', null, undefined]) assert.equal(spriteRestore.transform('class A {}', bad ?? ''), null);
  assert.throws(() => spriteRestore.transform('class A {}', 'a/vendor/rbl/Renderer/SpriteRenderer.js'), /init anchor moved/);
});
// 變異：轉換少清任何一個快取 → 第一支紅
const KEEP = ['_shadow', '_angle', '_depth', '_usepal'];
test('M43 mutants', TIMEOUT, async () => {
  const survived = [];
  for (const name of KEEP) {
    const all = '_shadow = _angle = _depth = _usepal = null;', one = all.replace(`${name} = `, '');
    restore = { transform: (code, id) => { const t = spriteRestore.transform(code, id); assert.equal(t.split(all).length, 2, 'mutation anchor'); return t.replace(all, one); } };
    try { rules(await run()); survived.push(name); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push(`${name} (${error.message})`); }
  }
  restore = spriteRestore;
  contextSource = CONTEXT.replace('    SpriteRenderer.contextRestored?.(); //', '    //'); assert.notEqual(contextSource, CONTEXT, 'mutation anchor');
  try { rules(await run()); survived.push('watchContext does not call it'); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push(`call (${error.message})`); }
  contextSource = null;
  console.log(`sprite-renew mutants: ${KEEP.length + 1}, survived ${survived.length}: ${survived.join(', ')}`);
  assert.deepEqual(survived, []);
});
