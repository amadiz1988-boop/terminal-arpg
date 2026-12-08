// G8L-211 對焦鐵律 (user 12/09, g211-odin-cinema/B-MODE-SPEC.md 末段): depth of field only one way. Focus far: everything beyond the focus and the sky
// sharp, only the near side soft; focus near: the near side sharp, only the far side (and the sky) soft; racking keeps the one side; the tilt look
// softens only the near side of the screen (below its band). Never a sharp middle with both ends soft (the user's screenshot, 12/09).
// Measured on the shipped odin-dof.mjs in real Chromium (WebGL2, SwiftShader) on Legacy's own PostProcess.createFramebuffer / beforeRenderPass and
// WebGL.createShaderProgram: a scene of one-pixel stripes whose depth grows up the screen (near at the bottom, the sky at the top, as Legacy's camera
// looks down), sharpness = mean neighbour difference of a band of rows, compared with the same band with no depth of field.
// Expected values from the rule's text: a sharp band keeps >= 95 % of its sharpness (the task's bar), a soft one keeps < 50 %.
// Mutants: the old two-sided formulas (abs) and a dropped direction turn the cases red.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const DASH = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const SOURCE = readFileSync(new URL('odin-dof.mjs', DASH), 'utf8');
const ORIGIN = 'http://dof.test';
const SIZE = 64;

// The page: the scene, then one frame of the pass for each look; returns each band's sharpness for each look.
async function measure(dofSource, looks) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage();
    await page.route(`${ORIGIN}/**`, route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><canvas></canvas>' });
      if (path === '/odin-dof.mjs') return route.fulfill({ contentType: 'text/javascript', body: dofSource });
      try { return route.fulfill({ contentType: 'text/javascript', body: readFileSync(new URL(`.${path}`, DASH)) }); } catch { return route.fulfill({ status: 404, body: '' }); }
    });
    await page.goto(`${ORIGIN}/`);
    return await page.evaluate(async ({ size, looks }) => {
      const { installDof } = await import('/odin-dof.mjs');
      const { default: PostProcess } = await import('/vendor/rbl/Renderer/Effects/PostProcess.js');
      const { createShaderProgram } = await import('/vendor/rbl/Utils/WebGL.js');
      const canvas = document.querySelector('canvas'); canvas.width = canvas.height = size;
      const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
      let pass = null; const register = PostProcess.register;
      PostProcess.register = (m, g) => { pass = m; return register.call(PostProcess, m, g); };
      const dof = installDof({ gl, PostProcess, createProgram: createShaderProgram });
      PostProcess.register = register;
      const fbo = PostProcess.createFramebuffer(gl, size, size, null); // through the wrapper: a depth texture
      // The scene: one-pixel stripes; distance 5 -> 200 up to 85 % of the height (lin(d) of odin-dof, near 1 far 1000), the sky (depth 1) above.
      const scene = createShaderProgram(gl, '#version 300 es\nin vec2 aPosition; out vec2 vUv; void main() { vUv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }',
        ['#version 300 es', 'precision highp float; in vec2 vUv; out vec4 o;',
          'void main() { float v = mod(floor(gl_FragCoord.x), 2.0); o = vec4(v, v, v, 1.0);',
          '  if (vUv.y >= 0.85) { gl_FragDepth = 1.0; return; }',
          '  float dist = 5.0 * pow(40.0, vUv.y / 0.85), z = (1001.0 - 2000.0 / dist) / 999.0; gl_FragDepth = (z + 1.0) / 2.0; }'].join('\n'));
      const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo.framebuffer); gl.viewport(0, 0, size, size);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.ALWAYS); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(scene); gl.enableVertexAttribArray(scene.attribute.aPosition); gl.vertexAttribPointer(scene.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.disable(gl.DEPTH_TEST); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const sharpness = () => { // per row: mean |p[x] - p[x+1]| of red, 0..1
        const px = new Uint8Array(size * size * 4); gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, px);
        return Array.from({ length: size }, (_, y) => { let s = 0; for (let x = 0; x < size - 1; x++) s += Math.abs(px[(y * size + x) * 4] - px[(y * size + x + 1) * 4]); return s / (size - 1) / 255; });
      };
      dof.set(true);
      return looks.map(look => { dof.aim(look); pass.render(gl, fbo.texture, null); return sharpness(); });
    }, { size: SIZE, looks });
  } finally { await browser.close(); }
}

// Bands of rows (canvas uv, y up) and focus points (uv): near ground, the far ground before the horizon, the sky.
const BAND = { near: [0.02, 0.12], horizon: [0.75, 0.83], sky: [0.88, 0.98] };
const NEAR = [0.5, 0.15], FAR = [0.5, 0.7]; // distance about 9.6 and 104 of the scene's 5 -> 200
const band = (rows, [a, b]) => { const r = rows.slice(Math.ceil(a * SIZE), Math.floor(b * SIZE) + 1); return r.reduce((s, v) => s + v, 0) / r.length; };
const OFF = { mode: 0, strength: 0 };
const depth = (dir, a, b = a, rack = 0) => ({ mode: 2, strength: 1, range: 0.16, dir, rack, focusA: a, focusB: b });
const CASES = /** @type {[string, object, Record<string, 'sharp' | 'soft'>][]} */ ([ // [name, look, { band: 'sharp' | 'soft' }]
  // first, before any look names a dir: the default (aim() keeps what it is not given)
  ['no dir given: near (every product shot focuses a subject)', { mode: 2, strength: 1, range: 0.16, rack: 0, focusA: NEAR, focusB: NEAR }, { near: 'sharp', horizon: 'soft', sky: 'soft' }],
  ['focus far: beyond and the sky sharp, near soft', depth('far', FAR), { near: 'soft', horizon: 'sharp', sky: 'sharp' }],
  ['focus near: near sharp, far and the sky soft', depth('near', NEAR), { near: 'sharp', horizon: 'soft', sky: 'soft' }],
  ...[0, 0.5, 1].map(rack => [`rack near -> far at ${rack}, dir far: the far side stays sharp`, depth('far', NEAR, FAR, rack), { horizon: 'sharp', sky: 'sharp' }]),
  ...[0, 0.5, 1].map(rack => [`rack near -> far at ${rack}, dir near: the near side stays sharp`, depth('near', NEAR, FAR, rack), { near: 'sharp', sky: 'soft' }]),
  ['rack near -> far at 1, dir far: near soft at the far focus', depth('far', NEAR, FAR, 1), { near: 'soft' }],
  ['tilt: only below the band (the near side) soft', { mode: 1, strength: 1, focusY: 0.5, band: 0.1, feather: 0.22 }, { near: 'soft', horizon: 'sharp', sky: 'sharp' }],
]);

function check(rows, base) {
  const bad = [];
  CASES.forEach(([name, , want], i) => {
    for (const [b, kind] of Object.entries(want)) {
      const k = band(rows[i], BAND[b]) / band(base, BAND[b]);
      if (kind === 'sharp' ? !(k >= 0.95) : !(k < 0.5)) bad.push(`${name}: ${b} keeps ${(k * 100).toFixed(1)} % (want ${kind})`);
    }
  });
  return bad;
}
const run = async source => { const [base, ...rows] = await measure(source, [OFF, ...CASES.map(c => c[1])]); return { base, rows }; };

void test('odin-dof 對焦鐵律: one way only — focus far keeps the far side and the sky sharp, focus near the near side; racking and tilt too', { timeout: 120000 }, async () => {
  const { base, rows } = await run(SOURCE);
  for (const b of Object.keys(BAND)) assert.ok(band(base, BAND[b]) > 0.9, `the scene's stripes are sharp with no depth of field (${b})`);
  assert.deepEqual(check(rows, base), []);
});

// Each mutant is one exact text of odin-dof.mjs replaced; it must be found once and must turn some case red.
const MUTANTS = {
  depthBothSides: ['uDir * (f - lin(d))', 'abs(f - lin(d))'],
  depthOldWithSky: ['m = smoothstep(0.0, uRange, uDir * (f - lin(d)) / f);', 'm = d >= 0.99999 ? 1.0 : smoothstep(0.0, uRange, abs(lin(d) - f) / f);'],
  depthDirIgnored: ['uDir * (f - lin(d))', '(f - lin(d))'],
  dirAlwaysNear: ["want.dir === 'far' ? 1 : -1", '-1'],
  dirDefaultFar: ["dir: 'near',", "dir: 'far',"],
  tiltBothSides: ['uFocusY - vUv.y);', 'abs(vUv.y - uFocusY));'],
  tiltFarSide: ['uFocusY - vUv.y);', 'vUv.y - uFocusY);'],
};
void test('odin-dof 對焦鐵律: every mutant (the old two-sided formulas, a lost direction) turns a case red', { timeout: 600000 }, async t => {
  for (const [name, [from, to]] of Object.entries(MUTANTS)) {
    assert.equal(SOURCE.split(from).length - 1, 1, `${name}: its text is in odin-dof.mjs once`);
    const { base, rows } = await run(SOURCE.replace(from, to));
    const bad = check(rows, base); assert.ok(bad.length > 0, `${name}: survived`); t.diagnostic(`${name}: red (${bad.length}) ${bad[0]}`);
  }
});
