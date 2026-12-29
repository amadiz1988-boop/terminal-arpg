/* eslint-disable no-undef -- page bodies run in the page */
// G8L-211：遮蔽淡化不淡角色腳下的面（使用者 12/26 回報：艾爾貝塔的船，甲板透出海）。真 Chromium WebGL2 跑打包替換過的那段 GLSL，一片面一個答案。
// 期望值：站在原點、鏡頭在斜上方（遊戲平常的角度）。踩的面、下一階、前方高 4 格的船緣都不擋人→0；牆、頭上的屋頂、樹冠會擋→照原廠淡，數字要和原廠一樣。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { WHOLE_VS } from '../ops/ro-stack/dashboard/odin-map-stacks.mjs';
import { modelGlslFill, modelShaders } from './gen-odin-rbl-bundle.mjs';

const NAME = 'Renderer/Effects/Shaders/GLSL/OccluderFade.glsl.raw.js', FILE = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard/vendor/rbl', NAME), RAW = readFileSync(FILE, 'utf8');
const glsl = async code => (await import(`data:text/javascript,${encodeURIComponent(code)}`)).default;
// 中心點（x 右、y 往下為正、z 往鏡頭那邊）、面的朝向：flat 平的、wall 直的
const FLAT = [[1, 0, 0], [0, 0, 1]], WALL = [[1, 0, 0], [0, 1, 0]];
const KEEP = { 腳下的甲板: [[0, 0, 1], FLAT], 前方的甲板: [[0, 0, 3], FLAT], 往下一階: [[0, 0.8, 2], FLAT], 往鏡頭高半階: [[0, -0.4, 2], FLAT], 前方高四格的船緣: [[0, -4, 4.6], FLAT], 腳底以下的牆: [[0, 1, 1], WALL] };
const FADE = { 擋在前面的牆: [[0, -3, 2], WALL], 頭上的屋頂: [[0, -8, 6], FLAT], 樹冠: [[0, -10, 9], FLAT], 比腳低一點看過去的高屋簷: [[0, -7, 6.5], FLAT] };

async function ask(page, code) {
  return page.evaluate(([code, faces]) => {
    const gl = Object.assign(document.createElement('canvas'), { width: 8, height: 8 }).getContext('webgl2', { preserveDrawingBuffer: true }), p = gl.createProgram();
    const add = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); gl.attachShader(p, o); };
    add(gl.VERTEX_SHADER, '#version 300 es\nuniform vec3 c, u, v; out vec3 w; void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0; w = c + (u * q.x + v * q.y) * 0.05; gl_Position = vec4(q, 0.0, 1.0); }');
    add(gl.FRAGMENT_SHADER, `#version 300 es\nprecision highp float; in vec3 w; out vec4 o;\n${code}\nvoid main() { o = vec4(occluderFadeAmount(w), 0.0, 0.0, 1.0); }`);
    gl.linkProgram(p); gl.useProgram(p); const at = n => gl.getUniformLocation(p, n), out = {};
    gl.uniform3f(at('uOccluderFadeEye'), 0, -38, 32); gl.uniform3f(at('uOccluderFadeFocus'), 0, 0, 0); gl.uniform1f(at('uOccluderFadeRadius'), 5); gl.uniform1f(at('uOccluderFadeStrength'), 1);
    for (const [name, [c, [u, v]]] of Object.entries(faces)) { gl.uniform3fv(at('c'), c); gl.uniform3fv(at('u'), u); gl.uniform3fv(at('v'), v); gl.drawArrays(gl.TRIANGLES, 0, 3); const px = new Uint8Array(4); gl.readPixels(4, 4, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); out[name] = px[0] / 255; }
    return out;
  }, [code, { ...KEEP, ...FADE }]);
}

test('踩的面不淡、真的擋住人的照原廠淡；原廠自己會把甲板淡掉', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage(), old = await ask(page, await glsl(RAW)), now = await ask(page, await glsl(modelGlslFill(NAME, RAW)));
    for (const k of Object.keys(KEEP)) assert.ok(now[k] < 0.01, `${k} 不該淡：${now[k]}`);
    for (const k of Object.keys(FADE)) { assert.ok(old[k] > 0.3, `樣本 ${k} 要在原廠會淡的範圍：${old[k]}`); assert.ok(Math.abs(now[k] - old[k]) < 0.01, `${k} 要照原廠淡：${now[k]} / ${old[k]}`); }
    assert.ok(old.前方的甲板 > 0.1 && old.前方高四格的船緣 > 0.5, `量得到問題：${JSON.stringify(old)}`);
  } finally { await browser.close(); }
});
// 小東西（繫船柱、木箱）：答案替整個東西算一次，蓋子和柱身一樣；蓋不到主角的腰就不淡，也不算有東西擋住（中控 12/29：柱身透明、蓋子浮在空中）
test('小東西整個一起淡：蓋到上半身才淡，蓋子和柱身同一個答案；別的東西不受影響', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage(), got = await page.evaluate(([code, whole]) => {
      const gl = Object.assign(document.createElement('canvas'), { width: 8, height: 8 }).getContext('webgl2', { preserveDrawingBuffer: true }), p = gl.createProgram();
      const add = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); gl.attachShader(p, o); };
      add(gl.VERTEX_SHADER, `#version 300 es\n${whole}\nuniform vec3 top, c, u, v; uniform float layer, wide; out vec3 w; out float y; void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0; w = c + (u * q.x + v * q.y) * 0.05; y = layer + (top.y < 50.0 ? g8lWhole(top, wide) : 0.0); gl_Position = vec4(q, 0.0, 1.0); }`);
      add(gl.FRAGMENT_SHADER, `#version 300 es\nprecision highp float; in vec3 w; in float y; out vec4 o;\n${code}\nvoid main() { g8lSmall(y); float a = 1.0; o = vec4(uOccluderFadeMode == 4 ? float(occluderFade(w, a)) : occluderFadeAmount(w), floor(y + 0.5) / 255.0, 0.0, 1.0); }`);
      gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); gl.useProgram(p); const at = n => gl.getUniformLocation(p, n), px = new Uint8Array(4);
      gl.uniform3f(at('uOccluderFadeFocus'), 0, 0, 0); gl.uniform1f(at('uOccluderFadeStrength'), 1);
      const read = (eye, top, c, [u, v], mode = 1, r = 0.9, layer = 254) => { gl.uniform1f(at('wide'), r); gl.uniform3fv(at('uOccluderFadeEye'), eye); gl.uniform1i(at('uOccluderFadeMode'), mode); gl.uniform1f(at('uOccluderFadeRadius'), mode === 4 ? 0.7 : 5); gl.uniform1f(at('layer'), layer); gl.uniform3fv(at('top'), top); gl.uniform3fv(at('c'), c); gl.uniform3fv(at('u'), u); gl.uniform3fv(at('v'), v); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.readPixels(4, 4, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); if (px[1] !== layer) throw new Error(`第幾層變了 ${px[1]}`); return px[0] / 255; };
      const FLAT = [[1, 0, 0], [0, 0, 1]], WALL = [[1, 0, 0], [0, 1, 0]], out = {}; // 柱子：高 tall、中心在 (x, z)，z 往鏡頭；蓋子後緣、前緣，柱身前面上、下
      for (const [name, eye, tall, x, z, r] of [['緊貼在前面的柱子', [0, -38, 32], 2, 0, 1.1], ['隔兩格的矮柱子', [0, -38, 32], 2, 0, 2.6], ['隔兩格的高燈柱', [0, -38, 32], 6, 0, 2.6], ['矮木箱', [0, -38, 32], 0.9, 0, 0.8], ['平視的矮柱子', [0, -12, 48], 2, 0, 1.6], ['平視從旁邊擦過的柱子', [0, -12, 48], 2, 1.1, 1.6], ['平視旁邊的細燈柱', [0, -12, 48], 6, 0.6, 1.6, 0.4], ['平視旁邊的寬木箱', [0, -12, 48], 2.5, 1, 1.9, 1.4], ['人後面的柱子', [0, -38, 32], 3, 0, -1], ['旁邊六格的柱子', [0, -38, 32], 3, 6, 1.5]])
        out[name] = { parts: [[[x, -tall, z - 0.9], FLAT], [[x, -tall, z + 0.9], FLAT], [[x, -tall * 0.8, z + 1], WALL], [[x, -0.1, z + 1], WALL]].map(([c, d]) => read(eye, [x, -tall, z], c, d, 1, r)), ...Object.fromEntries([['asks', [x, -tall, z]], ['bare', [0, 99, 0]]].map(([k, top]) => [k, read(eye, top, [x, Math.max(-tall, eye[1] / eye[2] * (z - 0.2)), z - 0.2], WALL, 4, r)])) }; // asks：原廠問「有沒有擋到」，問視線旁邊那一點；bare：同一點當成別的東西問（證明那一點原廠會算擋住）
      out.牆 = [read([0, -38, 32], [0, 99, 0], [0, -3, 2], WALL), read([0, -38, 32], [0, 99, 0], [0, -1.4, 1.2], WALL, 4)]; return out;
    }, [await glsl(modelGlslFill(NAME, RAW)), WHOLE_VS]);
    const { 牆, ...posts } = got, fades = { 緊貼在前面的柱子: 0 /* 俯視 50 度只蓋到大腿 */, 平視從旁邊擦過的柱子: 0, 平視旁邊的細燈柱: 0, 平視旁邊的寬木箱: 1, 隔兩格的矮柱子: 0, 隔兩格的高燈柱: 1, 矮木箱: 0, 平視的矮柱子: 1, 人後面的柱子: 0, 旁邊六格的柱子: 0 };
    for (const [name, { parts }] of Object.entries(posts)) for (const v of parts) assert.ok(Math.abs(v - fades[name]) < 0.02, `${name}：${parts}`);
    assert.ok(牆[0] > 0.9 && 牆[1] === 1, `別的東西照舊 ${牆}`); assert.deepEqual([posts.隔兩格的矮柱子, posts.隔兩格的高燈柱].map(p => [p.asks, p.bare]), [[0, 1], [1, 1]], '蓋不到腰的不算擋住');
  } finally { await browser.close(); }
});
test('打包時真的換掉，原廠那句變了就報錯', () => {
  assert.notEqual(modelShaders.transform(RAW, FILE), RAW); assert.throws(() => modelGlslFill(NAME, RAW.replace('radial * along', 'radial')));
});
