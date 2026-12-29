// G8L-211 櫻吹雪、落葉互動的畫面（tools/weather-interact/drift.html，軟體繪圖）：一次繪製畫完、花瓣繞開人、停久了身上有花、最強那一刻變多、葉堆踢得散、第 4 級不畫、狀態還原。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { FLAKE_FS } from '../ops/ro-stack/dashboard/odin-gfx-weather.mjs';
import { LIT_FS, LIT_VS } from '../ops/ro-stack/dashboard/odin-gfx-foliage.mjs';
import { BROWSER, serve } from '../tools/weather-interact/serve.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
// 真的跑 leafLit：回 [沒接光影, 曬得到, 影子裡, 影子裡又沒天光, 沒有光影檔＋雲影]，每個是紅綠藍 0～255
const litColors = lit => { const gl = document.createElement('canvas').getContext('webgl2'), p = gl.createProgram(), sh = (type, src) => { const x = gl.createShader(type); gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); };
  sh(gl.VERTEX_SHADER, '#version 300 es\nout vec3 vG211Pos; void main() { vG211Pos = vec3(0.5); gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }'); sh(gl.FRAGMENT_SHADER, `#version 300 es\nprecision highp float; out vec4 o; ${lit}\nvoid main() { o = vec4(leafLit(), 1.0); }`); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); gl.useProgram(p);
  const U = n => gl.getUniformLocation(p, n), tex = (unit, c) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([...c, 255])); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); };
  gl.uniform1i(U('uG211Bake'), 3); gl.uniform1i(U('uG211Noise'), 4); gl.uniform4f(U('uG211Rect'), 0, 0, 1, 1); gl.uniform3f(U('uG211Sun'), 1.06, 0.86, 0.58); gl.uniform3f(U('uG211Sky'), 0.38, 0.46, 0.6); tex(4, [255, 0, 0]);
  return [[0, 1, [0, 0, 0], 0], [1, 1, [255, 255, 128], 0], [1, 1, [0, 255, 128], 0], [1, 1, [0, 0, 128], 0], [1, 0, [0, 0, 0], 0.5]].map(([on, bake, c, cloud]) => { gl.uniform1f(U('uG211On'), on); gl.uniform1f(U('uG211HasBake'), bake); gl.uniform4f(U('uG211Cloud'), cloud, 0, 0, 0); tex(3, c); gl.drawArrays(gl.TRIANGLES, 0, 3); const px = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return [...px].slice(0, 3); }); };
test('花葉吃地面同一份陰影：曬得到不變色，影子裡變暗、偏冷、不會全黑；雪和霧不乘；改壞就紅', async () => {
  assert.equal(FLAKE_FS.split('if (vKind != 0 && vKind != 3) col = foliageLit(col, k, vKind == 2 || vKind == 6);').length, 2);
  const browser = await chromium.launch(BROWSER); try { const page = await browser.newPage(), check = ([off, sun, shade, black, cloud]) => { assert.deepEqual([off, sun], [[255, 255, 255], [255, 255, 255]]); assert.ok(shade[1] < 110 && shade[2] > shade[0] + 25, `影子 ${shade}`); assert.ok(black.every(c => c > 80 && c < 100), `最暗 ${black}`); assert.ok(cloud.every(c => Math.abs(c - 255 * 0.7) < 2), `雲影 ${cloud}`); };
    check(await page.evaluate(litColors, LIT_FS)); for (const [from, to] of [['s.r * cl', 'cl'], ['0.35, 1.0', '0.0, 1.0'], ['mix(1.0, cl, 0.6)', '1.0'], ['uG211On < 0.5', 'uG211On < 2.0']]) { assert.equal(LIT_FS.split(from).length, 2, from); const bad = await page.evaluate(litColors, LIT_FS.replace(from, to)); assert.throws(() => check(bad), from); }
  } finally { await browser.close(); }
});
// 真的跑 litAt：花瓣在 (2, 高 3, 4)、腳下的地高 1、影子每高一格往 x 移半格。回問的那一點 [x, y, z]（除以 10 存進顏色）
const litSpot = ([vs, world, fs]) => { const gl = document.createElement('canvas').getContext('webgl2'), p = gl.createProgram(), sh = (type, src) => { const x = gl.createShader(type); gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); };
  sh(gl.VERTEX_SHADER, `#version 300 es\nprecision highp float; ${vs}\nvoid main() { litAt(vec3(2.0, 3.0, 4.0), 1.0); gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }`); sh(gl.FRAGMENT_SHADER, fs ?? '#version 300 es\nprecision highp float; in vec3 vG211Pos; out vec4 o; void main() { o = vec4(abs(vG211Pos) / 10.0, 1.0); }'); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); gl.useProgram(p);
  gl.uniform2f(gl.getUniformLocation(p, 'uSunWay'), 0.5, 0); gl.uniform1f(gl.getUniformLocation(p, 'uG211World'), world); gl.drawArrays(gl.TRIANGLES, 0, 3); const px = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return [...px].slice(0, 3).map(c => Math.round(c / 2.55) / 10); };
test('空中的花瓣問哪一點：平面光影檔問地上的影子、立體光影包問自己（不會埋進山坡變全黑）；改壞就紅', async () => {
  const browser = await chromium.launch(BROWSER); try { const page = await browser.newPage(), spot = (vs, world) => page.evaluate(litSpot, [vs, world]); assert.deepEqual(await spot(LIT_VS, 0), [3, 1, 4]); assert.deepEqual(await spot(LIT_VS, 1), [2, 3, 4]);
    const from = 'if (uG211World > 0.5)'; assert.equal(LIT_VS.split(from).length, 2); assert.notDeepEqual(await spot(LIT_VS.replace(from, 'if (uG211World > 9.0)'), 1), [2, 3, 4]); } finally { await browser.close(); }
});
test('花瓣翻面又在樹影裡：最暗也有六成、偏粉不偏藍；葉子照舊會暗；改壞就紅', async () => { // k 0.22＝以前翻面 0.78 × 樹影 0.35 × 明暗 0.8 疊乘出來的；litSpot 回的是 0～10
  const browser = await chromium.launch(BROWSER); try { const page = await browser.newPage(), look = (leaf, lit = LIT_FS) => page.evaluate(litSpot, [LIT_VS, 0, `#version 300 es\nprecision highp float; ${lit}\nout vec4 o; void main() { o = vec4(foliageLit(vec3(0.78, 0.80, 0.84), vec3(0.22), ${leaf}), 1.0); }`]);
    const [r, g, b] = await look(false); assert.ok(r >= 5 && g >= 5 && r >= b && b >= g, `${[r, g, b]}`); assert.ok(Math.max(...await look(true)) <= 2); const from = 'max(k, vec3(0.64, 0.58, 0.60))'; assert.equal(LIT_FS.split(from).length, 2); assert.ok((await look(false, LIT_FS.replace(from, 'k')))[0] < 3); } finally { await browser.close(); }
});
test('櫻吹雪、落葉測試頁', async t => {
  const site = await serve(), browser = await chromium.launch(BROWSER), errors = [];
  try {
    const open = async kind => { const page = await browser.newPage({ viewport: { width: 390, height: 844 } }); page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); await page.goto(`${site.page('drift')}?still=1&dpr=1&n=24&kind=${kind}`); await page.waitForFunction('window.lab?.ready', null, { timeout: 15000 }); return page; };
    for (const kind of ['petals', 'leaves']) {
      const page = await open(kind), probe = (after, more = {}) => page.evaluate(([d, o]) => { const { lab } = window; lab.go({ view: 'near', n: 24, level: 1, calm: false, ...o }); lab.state.ms = lab.marks.gust + d; return lab.probe(); }, [after, more]);
      const quiet = await probe(-9000), big = await probe(2500);
      await t.test(`${kind}：24 人也只畫一次，畫完還原`, () => { for (const r of [quiet, big]) { assert.equal(r.draws, 1); assert.deepEqual(r.leaks, []); assert.equal(r.glError, 0); assert.ok(r.changed > 0.004 && r.changed < 0.4, JSON.stringify(r)); } });
      await t.test(`${kind}：最強那一刻明顯變多，減少動態不變多`, async () => { assert.ok(big.changed > quiet.changed * 1.25, `${quiet.changed} → ${big.changed}`); const calm = await probe(2500, { calm: true }); assert.ok(calm.changed < big.changed * 0.7); });
      await t.test(`${kind}：等級越低越少，第 4 級不畫`, async () => { const three = await probe(-9000, { level: 3 }), four = await probe(-9000, { level: 4 }); assert.ok(three.changed < quiet.changed); assert.equal(four.draws, 0); assert.equal(four.changed, 0); });
      if (kind === 'petals') await t.test('停 30 秒身上有花', async () => { const r = await page.evaluate(() => { const { lab } = window; lab.go({ n: 1, view: 'near', level: 1, calm: false }); lab.state.ms = lab.marks.gust - 60e3; const a = lab.probe().changed, ms = lab.state.ms; lab.run(ms + 31e3); lab.state.ms = ms; return { a, b: lab.probe().changed, load: lab.memory().of(1).load }; }); assert.ok(r.load >= 11); assert.ok(r.b > r.a, JSON.stringify(r)); });
      else await t.test('衝過葉堆會炸開', async () => { const r = await page.evaluate(() => { const { lab } = window; lab.go({ n: 5, view: 'near', level: 1, calm: false }); const find = () => lab.memory().heaps.filter(h => h.full < 0.5).length, was = find(); lab.dash(); lab.run(lab.state.ms + 1200, 16); return { was, now: find() }; }); assert.deepEqual(r, { was: 0, now: 1 }); });
      await page.close();
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await site.close(); }
});
