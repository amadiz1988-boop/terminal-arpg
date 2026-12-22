// G8L-211 liquid glass: every rule of the core and of its login wiring, broken on purpose, must turn its check red (scripts/lib/liquid-glass-checks.mjs).
// The broken copy is served from memory; nothing is written to the product files. An anchor that no longer occurs exactly once is itself a failure.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { CHECKS, close, launch, read } from './lib/liquid-glass-checks.mjs';

const CORE = '/liquid-glass.mjs', LOGIN = '/liquid-login.mjs', SKIN = '/liquid-glass.css', CARD = '/login-register.css', BRANDS = '/character-create-glass.css', LAYER = '/login-ambient.js';
const find = start => { const name = Object.keys(CHECKS).find(k => k.startsWith(start)); assert.ok(name, start); return name; };
const NUMBERS = find('numbers'), PLACE = find('every piece'), BEHIND = find('the glass shows'), READS = find('white text'), PACE = find('at most 30'), STILL = find('a still backdrop'),
  LEAVE = find('leave and come back'), NONE = find('no canvas'), SWITCH = find('the switch'), FAILS = find('a lost context'), SKINS = find('glass on other DOM');

// [what is broken, file, from, to, the check that must see it]
export const MUTANTS = [
  // where a piece is
  ['radius not capped at half the short side', CORE, 'Math.min(Number.parseFloat(radius) || 0, short)', '(Number.parseFloat(radius) || 0)', NUMBERS],
  ['no radius is not zero', CORE, 'Number.parseFloat(radius) || 0, short', 'Number.parseFloat(radius), short', NUMBERS],
  ['host left ignored', CORE, 'x: rect.left - host.left', 'x: rect.left', NUMBERS],
  ['host top ignored', CORE, 'y: rect.top - host.top', 'y: rect.top', NUMBERS],
  ['a hidden piece still counts', CORE, 'if (!rect.width || !rect.height) continue; // hidden', '', PLACE],
  ['canvas not moved with the scroll', CORE, 'Math.floor(top + host.scrollTop) - 1', 'Math.floor(top) - 1', PLACE],
  ['drawn without the scroll', CORE, 'y - host.scrollTop];', 'y];', PLACE],
  ['canvas place kept after a change', CORE, 'if (x !== spot[0] || y !== spot[1]) {', 'if (!spot.length) {', STILL],
  ['canvas size kept after a change', CORE, 'if (w !== spot[2] || h !== spot[3] || scale !== spot[4]) {', 'if (!spot.length) {', PLACE],
  ['no pixel budget', CORE, ', Math.sqrt(MAX_PIXELS / (w * h))', '', PLACE],
  ['budget wins over the screen\'s own pixels', CORE, 'const scale = Math.max(1, ', 'const scale = Math.max(0, ', PLACE, s => s.replace('const MAX_PIXELS = 560_000', 'const MAX_PIXELS = 300_000')],
  ['no upper limit on the pixel ratio', CORE, 'devicePixelRatio || 1, MAX_DPR, ', 'devicePixelRatio || 1, ', PLACE, s => s.replace('const MAX_PIXELS = 560_000', 'const MAX_PIXELS = 1_500_000')],
  ['a large screen gets a large backdrop', CORE, 'Math.min(0.5, Math.sqrt(MAX_BACKDROP / (w * h)))', '0.5', PLACE],
  ['right edge of the common box lost', CORE, 'right = Math.max(right, x + w)', 'right = Math.max(right, x)', PLACE],
  ['bottom edge of the common box lost', CORE, 'bottom = Math.max(bottom, y + h)', 'bottom = Math.max(bottom, y)', PLACE],
  ['scene textures kept after a resize', CORE, 'if (host.clientWidth === W && host.clientHeight === H) return;', 'if (W) return;', BEHIND],
  // what is seen through it
  ['picture not centred', LOGIN, 'return [(w - iw * s) / 2,', 'return [0,', NUMBERS],
  ['phone picture drawn as cover', LOGIN, ': h / ih;', ': w / iw;', NUMBERS],
  ['desktop picture drawn by height only', LOGIN, 'cover ? Math.max(w / iw, h / ih)', 'cover ? h / ih', NUMBERS],
  ['phone picture placed like the desktop one', LOGIN, 'bitmap.height, w, h, cover));', 'bitmap.height, w, h, true));', BEHIND],
  ['the moving layer not seen through the glass', LOGIN, 'if (moving?.width) pen.drawImage(moving, 0, 0, w, h);', '', BEHIND],
  ['the bare edge beside the picture not painted', LOGIN, 'pen.fillStyle = bare; pen.fillRect(0, 0, w, h);', '', BEHIND],
  ['scene read at the wrong scale', CORE, 'vec3 at(vec2 q,float f){q/=V;', 'vec3 at(vec2 q,float f){q/=V*1.1;', BEHIND],
  ['frosted copy never drawn', CORE, 'for (const [from, to, x, y] of [[tex.scene, tex.across, 1, 0], [tex.across, tex.frost, 0, 1]]) {', 'for (const [from, to, x, y] of [[tex.scene, tex.across, 1, 0]]) {', BEHIND],
  ['#931: a pass leaves its textures on one unit', CORE, 'gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });', 'gl.bindTexture(gl.TEXTURE_2D, t); });', BEHIND],
  ['no knee: bright light passes', CORE, 'r*=pow(1.+pow(light(r)/t,4.),-.125);', '', READS],
  ['no exposure: a bright scene is one flat sheet', CORE, '*sqrt(mix(min(1.,D.x/max(light(textureLod(F,(A.xy+h)/V,log2(min(A.z,A.w)*.25)).rgb),1e-3)),1.,w))', '', READS],
  ['mean light never measured', CORE, 'gl.generateMipmap(gl.TEXTURE_2D); // of frost, bound last', '', READS],
  ['panel lets too much light through', CORE, 'mix: 0.14, top: 0.16,', 'mix: 0.14, top: 0.24,', READS],
  ['press does not light the key', CORE, "(Number.parseFloat(style.getPropertyValue('--lg-lit')) || 0)", '0', SKINS],
  ['the light jumps', CORE, 'Math.abs(gap) < 0.01 ? gap', 'gap ? gap', SKINS],
  ['the light never settles', CORE, 'Math.abs(gap) < 0.01 ? gap : gap', 'gap', STILL],
  // when it draws
  ['no 30 a second limit', CORE, 'if (now - last < FRAME_MS - 4 || dead) return;', 'if (dead) return;', STILL],
  ['a spring adds its own draws', CORE, 'if (now - last >= FRAME_MS) draw(now, false);', 'draw(now, false);', PACE],
  ['the DOM is read in every frame', CORE, 'rest < REST_LOOKS && look(now);', 'look(now);', PACE],
  ['the moving layer does not tell', LAYER, 'canvas.painted?.(now);', '', PACE],
  ['draws at rest', CORE, 'if (!boxes.length || !(moving || changed)) return;', 'if (!boxes.length) return;', STILL],
  ['shown again without a draw', CORE, 'if (seen === was) {', 'if (!boxes.length) { seen = was; canvas.hidden = true; } if (seen === was) {', STILL],
  ['looking ends in the middle of a motion', CORE, '    rest = 0;\n    canvas.hidden', '    rest++;\n    canvas.hidden', STILL],
  ['never stops looking', CORE, 'if (rest < REST_LOOKS && !dead) raf', 'raf', STILL],
  ['transitions not followed', CORE, "'scroll', 'transitionstart', 'animationstart'", "'scroll', 'animationstart'", STILL],
  ['animations not followed', CORE, "'transitionstart', 'animationstart', 'focusin'", "'transitionstart', 'focusin'", STILL],
  ['scrolling not followed', CORE, "'scroll', 'transitionstart', 'animationstart'", "'transitionstart', 'animationstart'", STILL],
  ['a focused field stays dark on a still page', CORE, "'focusin', 'focusout'", "'focusout'", STILL],
  ['a field that was left stays lit on a still page', CORE, "'focusin', 'focusout'", "'focusin'", STILL],
  ['a new or growing piece is not noticed', CORE, 'lit: 0 }); sized.observe(el); }', 'lit: 0 }); }', STILL],
  ['a removed piece stays', CORE, 'pieces.delete(el); sized.unobserve(el);', 'sized.unobserve(el);', STILL],
  ['no piece, the last picture stays', CORE, 'canvas.hidden = !boxes.length;', '', STILL],
  ['ready told on every draw', CORE, 'if (!shown) { shown = true; onReady(); }', 'onReady();', STILL],
  ['a destroyed glass still draws', CORE, 'if (dead || !ready()) return;', 'if (!ready()) return;', STILL, s => s.replace('FRAME_MS - 4 || dead) return;', 'FRAME_MS - 4) return;').replace('sized.disconnect(); pieces.clear();', 'sized.disconnect();')],
  ['a destroyed glass keeps looking', CORE, 'if (rest < REST_LOOKS && !dead) raf', 'if (rest < REST_LOOKS) raf', STILL],
  // what it gives back
  ['textures kept', CORE, '    for (const t of Object.values(tex)) gl.deleteTexture(t);\n    for (const p of programs)', '    for (const p of programs)', LEAVE],
  ['programs kept', CORE, '    for (const p of programs) gl.deleteProgram(p);\n', '', LEAVE],
  ['buffer kept', CORE, 'gl.deleteBuffer(buffer); ', '', LEAVE],
  ['framebuffer kept', CORE, 'gl.deleteFramebuffer(fbo);', '', LEAVE],
  ['context kept', CORE, "    gl.getExtension('WEBGL_lose_context')?.loseContext();\n", '', LEAVE],
  ['canvas left in the page', CORE, 'canvas.remove(); canvas.width', 'canvas.width', LEAVE],
  ['canvas pixels kept', CORE, 'canvas.width = canvas.height = small.width = small.height = 0;', '', LEAVE],
  ['observer kept', CORE, 'sized.disconnect(); pieces.clear();', 'pieces.clear();', LEAVE],
  ['host listeners kept', CORE, '    for (const type of EVENTS) host.removeEventListener(type, invalidate, true);\n', '', LEAVE],
  ['a late picture starts a page that was left', LOGIN, 'if (mine !== turn) { bitmap.close(); return; }', '', LEAVE],
  ['two returns to one picture make two canvases', LOGIN, 'if (mine !== turn) {', 'if (shown !== src) {', LEAVE],
  ['a late picture kept', LOGIN, 'if (mine !== turn) { bitmap.close(); return; }', 'if (mine !== turn) return;', LEAVE],
  ['the picture kept', LOGIN, 'scene?.close(); scene = null;', '', LEAVE],
  ['drawn from a moving layer that gave its pixels back', LOGIN, 'if (moving?.width) pen.drawImage', 'if (moving) pen.drawImage', LEAVE],
  ['not told that the page went away', LOGIN, "attributeFilter: ['class'] }", "attributeFilter: ['id'] }", LEAVE],
  // when there is no canvas
  ['no WebGL2 is an error', CORE, '  if (!gl) return null;\n', '', NONE],
  ['no WebGL2, the picture stays', LOGIN, 'refused = true; sync(); return; }', 'refused = true; return; }', NONE],
  ['reduced motion ignored', LOGIN, ' || still.matches', '', NONE],
  ['the switch ignored', LOGIN, " || page.dataset.liquidGlass !== 'on'", '', NONE],
  ['a missing picture is an error', LOGIN, 'await load(src).catch(() => null)', 'await load(src)', NONE],
  ['a missing picture is used', LOGIN, 'if (!bitmap) return; // no picture', '// no picture', NONE],
  ['the moving layer must exist', LOGIN, 'if (moving) moving.painted = glass.frame;', 'moving.painted = glass.frame;', NONE],
  ['no frosted panel', SKIN, '--lg-dark: rgb(15 24 46 / 64%);', '--lg-dark: rgb(15 24 46 / 20%);', NONE],
  ['the canvas takes the taps', SKIN, 'pointer-events: none; }\n\n:is(.lg-panel', '}\n\n:is(.lg-panel', SKINS],
  ['switch not watched', LOGIN, "attributeFilter: ['data-liquid-glass'] }", "attributeFilter: ['lang'] }", SWITCH],
  ['motion setting not watched', LOGIN, "  still.addEventListener('change', sync);\n", '', SWITCH],
  ['starts while the page is loading', LOGIN, " || document.readyState !== 'complete'", '', SWITCH],
  ['the page is told before the first draw', CORE, '    paint(pen, W, H);', '    if (!shown) { shown = true; onReady(); return; } paint(pen, W, H);', SWITCH],
  ['canvas gone before the frosted glass is back', LOGIN, 'delete auth.dataset.lg; // first', '// first', SWITCH],
  ['turning the phone not noticed', LOGIN, "  addEventListener('resize', sync);", '  ', BEHIND],
  ['a lost context not noticed', CORE, "  canvas.addEventListener('webglcontextlost', lost);\n", '', FAILS],
  ['a slow phone not noticed', CORE, "if (median > SLOW_MS) { fail('slow'); return; }", '', FAILS],
  ['slow judged on the worst frame', CORE, 'gaps.sort((a, b) => a - b)[SLOW_FRAMES / 2]', 'Math.max(...gaps)', FAILS],
  ['slow judged once only', CORE, '      gaps.length = 0;\n', '', FAILS],
  ['a broken shader not noticed', CORE, '{ fail(`shader ${gl.getProgramInfoLog(p)}`); return false; }', ';', FAILS],
  ['tried again after a failure', LOGIN, 'onFail() { refused = true; sync(); }', 'onFail() { sync(); refused = false; shown = \'\'; setTimeout(sync, 0); }', FAILS],
  ['a software GPU is accepted', CORE, 'failIfMajorPerformanceCaveat: true', 'failIfMajorPerformanceCaveat: false', FAILS],
  // the skin
  ['glass on DOM loses its fill under the canvas', SKIN, ':root, .lg-over {', ':root {', SKINS],
  ['a piece over the canvas keeps its blur layer', SKIN, "[data-lg='on'] :is(.lg-panel, .lg-chip, .lg-note, #loginServerStatus, #authAudio) { -webkit-backdrop-filter: none; backdrop-filter: none; }", '', SKINS],
  ['a panel radius of its own', CARD, 'border-radius: var(--lg-r-panel);\n  background: var(--lg-panel);', 'border-radius: 12px;\n  background: var(--lg-panel);', SKINS],
  ['Google\'s stroke changed', BRANDS, 'border: 1px solid #747775;', 'border: 1px solid #fff;', SKINS],
  ['Discord\'s colour changed', BRANDS, 'background: #5865f2;', 'background: rgb(88 101 242 / 90%);', SKINS],
];

before(launch);
after(close);

for (const [what, file, from, to, check, also = s => s] of MUTANTS)
  test(`red when: ${what}`, { timeout: 90000 }, async () => {
    const source = read(file.slice(1));
    assert.equal(source.split(from).length, 2, `MUTANT_ANCHOR ${file}: ${from}`);
    const broken = also(source.replace(from, () => to));
    assert.notEqual(broken, source);
    let seen = null;
    try { await CHECKS[check]({ [file]: broken }); } catch (error) { seen = error; }
    assert.ok(seen, `SURVIVED ${what} (${check})`);
  });
