// G8L-211 畫面增強 第三段「鏡頭玻璃層」G1：在真的 Chromium（WebGL2，SwiftShader）上，用 Legacy 自己的 PostProcess（prepare／render／beforeRenderPass）
// 和 WebGL.createShaderProgram 跑出貨的 odin-glass.mjs：
// - 著色器在手機同級的 GLSL ES 3.00 編得過、連得起來（安裝時就建好）；
// - 下雨時畫面邊緣被水滴改變，中央角色區明顯比邊緣少（PLAN §5：中央水滴 50%、折射 30%）；
// - 傷害數字（Legacy 的 Damage.render，在後製之前畫）不被玻璃改到：同一幀玻璃開／關，那一塊像素完全相同（PLAN §5「UI 文字不受影響」）；
// - 乾玻璃（晴天）不跑後製：畫面和沒有玻璃層逐像素相同（PLAN §0 成本 0）；
// - 擦／轉（使用者 12/09 ①）：odin-explore 的 wipe(x, y) 回 true 時那根手指不轉鏡頭，false 時照原廠（Mobile.js:349，超過 10 px 才轉）。
// 每條規則下面都有變異，各自要讓某一條變紅。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const DASH = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const SOURCE = readFileSync(new URL('odin-glass.mjs', DASH), 'utf8'), EXPLORE = readFileSync(new URL('odin-explore.mjs', DASH), 'utf8');
const ORIGIN = 'http://glass.test', CW = 120, CH = 200;

async function measure(glassSource = SOURCE, exploreSource = EXPLORE) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 400, height: 700 } });
    const errors = []; page.on('pageerror', e => errors.push(String(e)));
    await page.route(`${ORIGIN}/**`, route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html class="odin-fs"><body style="margin:0"><canvas></canvas><section id="win" style="position:absolute;left:0;top:0;width:400px;height:700px"><div class="console" style="position:absolute;inset:0"></div></section></body></html>' });
      if (path === '/odin-glass.mjs') return route.fulfill({ contentType: 'text/javascript', body: glassSource });
      if (path === '/odin-explore.mjs') return route.fulfill({ contentType: 'text/javascript', body: exploreSource });
      try { return route.fulfill({ contentType: 'text/javascript', body: readFileSync(new URL(`.${path}`, DASH)) }); } catch { return route.fulfill({ status: 404, body: '' }); }
    });
    await page.goto(`${ORIGIN}/`);
    const out = await page.evaluate(async ({ CW, CH }) => {
      const { installGlass } = await import('/odin-glass.mjs');
      const { default: PostProcess } = await import('/vendor/rbl/Renderer/Effects/PostProcess.js');
      const { createShaderProgram } = await import('/vendor/rbl/Utils/WebGL.js');
      const canvas = document.querySelector('canvas'); canvas.width = CW; canvas.height = CH;
      const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
      // 傷害數字的替身：在「目前綁著的畫布」畫一塊洋紅（Legacy 的 Damage.render 也是畫進當下的目標）
      const BOX = [6, 160, 30, 30]; // 畫面邊緣（怪物在邊上也會跳數字；邊緣的水滴最多）
      const Damage = { render() { gl.enable(gl.SCISSOR_TEST); gl.scissor(...BOX); gl.clearColor(1, 0, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.SCISSOR_TEST); } };
      let on = true;
      const glass = installGlass({ gl, PostProcess, Damage, createProgram: createShaderProgram, enabled: () => on, map: () => 'prontera', now: () => 37300, hero: () => [0.5, 0.5] });
      const scene = createShaderProgram(gl, '#version 300 es\nin vec2 aPosition; out vec2 vUv; void main() { vUv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }',
        '#version 300 es\nprecision highp float; in vec2 vUv; out vec4 o; void main() { vec2 c = floor(vUv * vec2(12.0, 20.0)); float k = mod(c.x + c.y, 2.0); o = vec4(0.2 + 0.6 * k, 0.3 + 0.5 * vUv.y, 0.8 - 0.6 * vUv.x, 1.0); }');
      const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
      const frame = () => { // Legacy 的一幀（MapRenderer.js：prepare → 場景 → Damage.render :406 → PostProcess.render :427）
        PostProcess.prepare(gl);
        gl.useProgram(scene); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(scene.attribute.aPosition); gl.vertexAttribPointer(scene.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6);
        Damage.render(); PostProcess.render(gl);
        const px = new Uint8Array(CW * CH * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, CW, CH, gl.RGBA, gl.UNSIGNED_BYTE, px); return px;
      };
      const shot = (o, w) => { on = o; glass.force({ weather: w, wet: w === 'rain' ? 1 : 0 }); frame(); frame(); return { px: Array.from(frame()), active: glass.diagnostics().active }; };
      const res = { off: shot(false, 'rain'), rain: shot(true, 'rain'), dry: shot(true, 'clear'), box: BOX };
      // 擦／轉：odin-explore 的鏡頭拖曳
      const { createOdinExplore } = await import('/odin-explore.mjs');
      const looks = []; let wipe = false;
      createOdinExplore({ win: document.getElementById('win'), charId: () => 7, viewerToken: () => 't', storage: null, look: (x, y) => looks.push(x === null ? null : [x, y]), wipe: () => wipe,
        post: () => Promise.resolve({}), commands: { subscribe() { return () => {}; } } });
      window.__wipe = v => { wipe = v; looks.length = 0; };
      window.__looks = () => looks.slice();
      return res;
    }, { CW, CH });
    const drag = async wipe => { // 右半邊（不是搖桿區）、離邊 >20 px：按下、拖 60 px、放開
      await page.evaluate(v => window.__wipe(v), wipe);
      await page.mouse.move(300, 300); await page.mouse.down(); await page.mouse.move(330, 300, { steps: 3 }); await page.mouse.move(360, 300, { steps: 3 }); await page.mouse.up();
      return page.evaluate(() => window.__looks());
    };
    out.turnFree = await drag(false); out.turnWipe = await drag(true);
    out.errors = errors;
    return out;
  } finally { await browser.close(); }
}

// 區域平均差（0～255）：fn(x, y) 為真的像素，a 和 b 的 RGB 平均絕對差
const diff = (a, b, fn) => { let s = 0, n = 0; for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) if (fn(x, y)) { const i = (y * CW + x) * 4; s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n++; } return s / n / 3; };
const centre = (x, y) => Math.hypot((x / CW - 0.5) * (CW / CH), (y / CH - 0.5) * 1.25) < 0.1;
const edge = (x, y) => Math.hypot((x / CW - 0.5) * (CW / CH), (y / CH - 0.5) * 1.25) > 0.32;
function check(r) {
  const bad = [];
  if (r.errors.length) bad.push(`page errors: ${r.errors[0]}`);
  const [bx, by, bw, bh] = r.box, inBox = (x, y) => x >= bx && x < bx + bw && y >= by && y < by + bh;
  const e = diff(r.rain.px, r.off.px, edge), c = diff(r.rain.px, r.off.px, (x, y) => centre(x, y) && !inBox(x, y));
  if (!r.rain.active) bad.push('rain: the glass is not active');
  if (!(e > 3)) bad.push(`rain: the edge is not changed by the drops (${e.toFixed(2)})`);
  if (!(c < e * 0.6)) bad.push(`rain: the centre is not weaker than the edge (centre ${c.toFixed(2)} edge ${e.toFixed(2)})`);
  const d = diff(r.rain.px, r.off.px, inBox);
  if (d !== 0) bad.push(`rain: the damage numbers' box changed (${d.toFixed(2)})`);
  if (r.dry.active) bad.push('dry: the glass pass runs');
  if (diff(r.dry.px, r.off.px, () => true) !== 0) bad.push('dry: the picture differs from no glass');
  if (!r.turnFree.some(p => p !== null)) bad.push('wipe false: the drag did not turn the camera');
  if (r.turnWipe.some(p => p !== null)) bad.push('wipe true: the drag turned the camera');
  return bad;
}

void test('odin-glass G1：真 WebGL 上編得過；下雨邊緣有水滴、中央減弱；傷害數字不被改；乾玻璃逐像素原樣；wipe 時不轉鏡頭', { timeout: 180000 }, async t => {
  const r = await measure();
  t.diagnostic(`edge ${diff(r.rain.px, r.off.px, edge).toFixed(2)} centre ${diff(r.rain.px, r.off.px, centre).toFixed(2)} looks free ${r.turnFree.length} wipe ${r.turnWipe.length}`);
  assert.deepEqual(check(r), []);
});

// 每個變異：odin-glass.mjs／odin-explore.mjs 裡一段原文換掉（原文必須剛好出現一次），要讓上面某一條變紅。
const MUTANTS = {
  damageNotDeferred: ['glass', 'if (active && registered) { deferred = args; return undefined; }', ''],
  centreNotReduced: ['glass', 'centre: 0.5, centreRefract: 0.3,', 'centre: 1, centreRefract: 1,'],
  dryStillRuns: ['glass', '&& params.on &&', '&&'],
  wipeIgnored: ['explore', '    if (wipe(event.clientX, event.clientY)) return; // the glass\'s finger: no turn\n', ''],
  wipeAlways: ['explore', 'if (wipe(event.clientX, event.clientY)) return;', 'if (true) return;'],
};
void test('odin-glass G1：每個變異都讓某一條變紅', { timeout: 900000 }, async t => {
  for (const [name, [file, from, to]] of Object.entries(MUTANTS)) {
    const src = file === 'glass' ? SOURCE : EXPLORE;
    assert.equal(src.split(from).length - 1, 1, `${name}: its text is in the file once`);
    const r = await (file === 'glass' ? measure(src.replace(from, to)) : measure(SOURCE, src.replace(from, to)));
    const bad = check(r); assert.ok(bad.length > 0, `${name}: survived`); t.diagnostic(`${name}: red (${bad.length}) ${bad[0]}`);
  }
});
