#!/usr/bin/env node
// G8L-211 中毒的紫色畫面不再每格問顯示晶片（gen-odin-rbl-bundle.mjs poisonKeep、odin-rbl-context.mjs）：畫出來和原廠逐格逐像素相同，換新繪圖環境後也一樣。
// 頁面：真的轉發殼＋watchContext＋vendor 的 SpriteRenderer、PoisonEffect。伺服器送檔時套打包的轉換＝正式打包檔的樣子；?raw=1 送原廠的 PoisonEffect。
// 每格底色與鏡頭都不同，換環境前 6 格、換環境後 6 格；另外記每格問了幾次 isTexture、建了幾張圖。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { poisonKeep, poisonKeepFill, spriteRestore } from './gen-odin-rbl-bundle.mjs';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard'), TIMEOUT = { timeout: 120000 }, FRAMES = 6;
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');
const POISON = 'vendor/rbl/Renderer/Effects/PoisonEffect.js', CONTEXT = 'odin-rbl-context.mjs';

const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
const out = window.__out = { done: false };
try {
  const V = '/vendor/rbl';
  const [{ default: SpriteRenderer }, { default: Poison }, { default: Session }, { default: glMatrix }, ctxMod] = await Promise.all([V + '/Renderer/SpriteRenderer.js', V + '/Renderer/Effects/PoisonEffect.js', V + '/Engine/SessionStorage.js', V + '/Utils/gl-matrix.js', '/odin-rbl-context.mjs'].map(u => import(u)));
  const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }); document.body.append(canvas);
  const count = { isTexture: 0, createTexture: 0 }, proto = WebGL2RenderingContext.prototype;
  for (const name of Object.keys(count)) { const real = proto[name]; proto[name] = function (...a) { count[name]++; return real.apply(this, a); }; }
  const opts = { preserveDrawingBuffer: true, antialias: false, premultipliedAlpha: false, depth: true };
  const gl = ctxMod.shellGl(canvas.getContext('webgl2', opts)); // 舞台同一個順序：殼 → init（boot）→ watchContext
  SpriteRenderer.init(gl);
  let renewed; const isRenewed = new Promise(r => { renewed = r; });
  ctxMod.watchContext({ Renderer: { gl, canvas }, getContext: c => c.getContext('webgl2', opts), on: kind => { if (kind !== 'lost') renewed(kind); } });
  Session.Entity = { position: [0, 0, 0] };
  const fog = { use: false, exist: false, far: 30, near: 180, factor: 1, color: [1, 1, 1] };
  const frame = n => {
    const mv = glMatrix.mat4.create(), pr = glMatrix.mat4.create(); glMatrix.mat4.ortho(pr, -2 - n, 2 + n, -2, 2, -50, 50);
    Session.Entity.position[0] = n * 0.1;
    gl.viewport(0, 0, 64, 64); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(n / 8, 1 - n / 8, 0.5, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const shot = () => { const px = new Uint8Array(64 * 64 * 4); gl.readPixels(0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, px); return Array.from(px); };
    const plain = shot(), had = { ...count };
    SpriteRenderer.bind3DContext(gl, mv, pr, fog); // ScreenEffectManager.js 的順序
    Object.assign(SpriteRenderer, { shadow: 1, angle: 0, depth: 0, xSize: 5, ySize: 5, zIndex: 0 }); SpriteRenderer.image.palette = null; SpriteRenderer.offset[0] = SpriteRenderer.offset[1] = 0; // 前面畫過的人物、特效留下的狀態
    Poison.render(gl, mv, pr, fog); SpriteRenderer.unbind(gl);
    const asked = count.isTexture - had.isTexture, made = count.createTexture - had.createTexture, px = shot();
    return { px, tinted: px.some((v, i) => v !== plain[i]), asked, made, err: gl.getError() };
  };
  const all = () => Array.from({ length: ${FRAMES} }, (_, n) => frame(n));
  out.off = frame(0); Poison.setActive(true); // 沒中毒：什麼都不畫
  out.before = all();
  gl.getExtension('WEBGL_lose_context').loseContext(); out.renewed = await isRenewed;
  while (gl.getError() !== gl.NO_ERROR) { /* renew 之前的 */ }
  out.after = all();
} catch (e) { out.error = String(e?.stack || e); }
out.done = true;
</script>`;

let server, browser, base, sent = {}; // sent：這一次要換掉的原始碼（變異）
before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x'), path = decodeURIComponent(url.pathname);
    if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const file = normalize(join(DASH, path)), raw = (req.headers.referer ?? '').includes('raw=1');
    if (!file.startsWith(DASH)) { res.writeHead(403); res.end(); return; }
    try {
      let body = readFileSync(file);
      if (path === '/vendor/rbl/Renderer/SpriteRenderer.js') body = spriteRestore.transform(body.toString('utf8'), file);
      if (path === `/${POISON}` && !raw) body = sent[POISON] ?? poisonKeep.transform(body.toString('utf8'), file);
      if (path === `/${CONTEXT}`) body = sent[CONTEXT] ?? body;
      res.writeHead(200, { 'content-type': ['.js', '.mjs'].includes(extname(file)) ? 'text/javascript' : 'application/octet-stream', 'cache-control': 'no-store' }); res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await new Promise(resolve => server?.close(resolve)); });

async function run(query = '') {
  const context = await browser.newContext(), page = await context.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + query, { referer: base + query });
  await page.waitForFunction(() => window.__out?.done, null, { timeout: 90000 });
  const out = await page.evaluate(() => window.__out);
  await context.close();
  assert.equal(out.error, undefined, out.error); assert.deepEqual(errors, []); assert.equal(out.renewed, 'renewed');
  return out;
}
const sum = (list, key) => list.reduce((n, f) => n + f[key], 0);
function rules(out, legacy) {
  assert.equal(out.off.tinted, false, '沒中毒：不畫');
  for (const part of ['before', 'after']) {
    assert.equal(sum(out[part], 'asked'), 0, `${part}：每格都不問顯示晶片`);
    assert.equal(sum(out[part], 'made'), 1, `${part}：白圖只建一次`);
    for (const [n, f] of out[part].entries()) {
      assert.ok(f.tinted, `${part} 第 ${n} 格有染色`); assert.equal(f.err, 0, `${part} 第 ${n} 格 0 個 GL 錯誤`);
      assert.ok(f.px.every((v, i) => v === legacy[part][n].px[i]), `${part} 第 ${n} 格和原廠逐像素相同`);
    }
  }
}

let legacy;
void test('中毒畫面：不問顯示晶片，換新繪圖環境前後每一格都和原廠逐像素相同', TIMEOUT, async () => { legacy = await run('?raw=1'); rules(await run(), legacy); });
void test('對照：原廠寫法每格問一次（測試比得出差）', TIMEOUT, async () => {
  legacy ??= await run('?raw=1');
  assert.equal(sum(legacy.before, 'asked'), FRAMES - 1, '第一格還沒有圖，之後每格一次'); assert.ok(sum(legacy.after, 'asked') >= FRAMES - 1);
  assert.throws(() => rules(legacy, legacy), assert.AssertionError);
});
void test('打包：舞台檔裡的中毒特效不問 isTexture、帶 contextRestored；原廠檔的錨點移動就讓打包失敗', () => {
  const stage = read('odin-rbl-bundle/odin-rbl-stage.js');
  const body = stage.match(/static contextRestored\(\)\{([\w$]+)=null\}static setActive\(/);
  assert.ok(body, '重產：node scripts/gen-odin-rbl-bundle.mjs --write');
  assert.ok(!stage.includes(`isTexture(${body[1]}.texture)`), '舞台檔還在每格問');
  assert.match(readFileSync(join(import.meta.dirname, 'gen-odin-rbl-bundle.mjs'), 'utf8'), /plugins: \[[^\]]*\bpoisonKeep\b/);
  assert.throws(() => poisonKeepFill('class A {}'), /anchor moved/); assert.equal(poisonKeep.transform('class A {}', 'x.js'), null);
});
void test('改壞會紅', TIMEOUT, async () => {
  legacy ??= await run('?raw=1');
  const kept = poisonKeepFill(read(POISON)), context = read(CONTEXT);
  const swap = (text, from, to) => { assert.equal(text.split(from).length, 2, `變異的錨點不是剛好一處：${from}`); return text.replace(from, () => to); };
  const mutants = {
    '換新環境時沒通知': { [CONTEXT]: swap(context, 'Poison.contextRestored?.();', '') },
    '通知了但沒丟掉舊圖': { [POISON]: swap(kept, '\t\t_filterFrame = null;\n', '') },
    '又每格問': { [POISON]: swap(kept, '_filterFrame && _filterFrame.texture)', '_filterFrame && _filterFrame.texture && gl.isTexture(_filterFrame.texture))') },
    '每格重建一張': { [POISON]: swap(kept, 'if (_filterFrame && _filterFrame.texture)', 'if (false)') },
    '顏色不對': { [POISON]: swap(kept, 'SpriteRenderer.color[3] = 0.15', 'SpriteRenderer.color[3] = 0.16') },
  };
  for (const [why, files] of Object.entries(mutants)) {
    sent = files;
    try { const out = await run(); assert.throws(() => rules(out, legacy), assert.AssertionError, `沒抓到：${why}`); } finally { sent = {}; }
  }
});
