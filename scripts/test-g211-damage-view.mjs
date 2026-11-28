import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createDamageFxView, mountDamageFxGlyphs, damageFx } from '../ops/ro-stack/dashboard/damage-fx-view.mjs';
import { damageFxForCue } from '../ops/ro-stack/dashboard/damage-fx.mjs';
import { attackActCues } from '../ops/ro-stack/dashboard/combat-timeline.mjs';
import { item } from './fixtures/g285-combat-frame.mjs';
import { LegacyEntity, legacyDamageMissing, legacyPaint, legacyTypeOf, loadLegacyDamage, sprFrameSize } from './lib/damage-legacy-oracle.mjs';
import { eyeNumberNodes, fileOf, numberHost, sizeOfFile } from './lib/damage-gl-double.mjs';

class Node {
  children = []; dataset = {}; style = {}; clientWidth = 400; clientHeight = 300;
  set textContent(value) { this.text = value; this.children = []; }
  get textContent() { return this.text; }
  append(node) { node.parent = node.parentNode = this; this.children.push(node); }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  setAttribute(name, value) { this[name] = value; }
}
// Q3: with the eye open a number is a quad in the eye's GL scene (damage-fx-gl.mjs), so the eye layer gets a canvas with a counting
// WebGL2 double. eyeNumbers() presents what that context was last told to draw in the fields the DOM numbers had (left/top = the
// quad's centre, scale = quad px per texture px, opacity = the colour's alpha): the assertions below read the same things as before.
function fixture() {
  const log = new Node(), eye = new Node(), frames = [], projections = [], observers = new Map(), host = numberHost(), images = [];
  let time = 1000, flags = { log: true, eye: true }, prefs = {};
  const createElement = tag => { if (tag === 'canvas') return host.element(tag); const node = new Node(); if (tag === 'img') images.push(node); return node; };
  const view = createDamageFxView({ document: { createElement }, now: () => time,
    requestFrame: callback => frames.push(callback), logLayer: () => log, eyeLayer: () => eye,
    settings: () => prefs, layers: () => flags,
    observeResize: (element, callback) => { observers.set(element, callback); return () => observers.delete(element); },
    project: (entity, position) => { projections.push([entity, position]); return entity === 99 ? null : { x: 100, y: 200 }; } });
  return { view, log, eye, host, frames, projections, observers, flags: value => { flags = value; }, prefs: value => { prefs = value; },
    eyeNumbers: () => eyeNumberNodes(view, host.gpu),
    // The eye's own files (requested once per open eye, never attached to the document) finish decoding at their real sizes.
    loadEye() { for (const image of images.filter(n => !n.parent && n.onload && !n.naturalWidth)) { [image.naturalWidth, image.naturalHeight] = sizeOfFile(fileOf(image.src)); image.onload(); } },
    // a layer resize is delivered through the observer, as ResizeObserver does after layout
    resize(element, width) { element.clientWidth = width; observers.get(element)?.(); },
    at(t) { time = t; for (const callback of frames.splice(0)) callback(t); } };
}
// A digit PNG finishing its decode is the moment its size becomes known (Damage.js:196-247 sizes canvases from the frame).
const loadDigits = (number, w, h) => {
  for (const mask of number.children.filter(n => n.children[0]?.onload)) {
    mask.children[0].naturalWidth = w; mask.children[0].naturalHeight = h; mask.children[0].onload();
  }
};
const hit = (patch = {}) => ({ kind: 'hit', t: 1000, entity: 2, damage: 123, eventId: 'fixture:1', segment: 0,
  facts: { s: 1, t: 2, sk: 'pc', tk: 'mob', ty: 0, skl: 0 }, ...patch });
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const near = (a, b) => assert.ok(Math.abs(a - b) < .01, `${a} != ${b}`);
// B2 (PLAN 4 V1): a LOG number's pose is ONE transform, written only when it changes: left/top stay 0 and the place is
// translate(Lpx,Tpx) translate(-50%,-50%) scale(S). Was: style.left / style.top / the scale of style.transform, read one by one.
const POSE = /^translate\(([-\d.e]+)px,([-\d.e]+)px\) translate\(-50%,-50%\) scale\(([-\d.e]+)\)$/;
const poseOf = node => { const [, left, top, scale] = node.style.transform.match(POSE).map(Number); return { left, top, scale }; };
const placeOf = node => { const { left, top } = poseOf(node); return [`${left}px`, `${top}px`]; };

test('view: LOG and eye share three independent RBL arc samples, eye ignores LOG preferences', () => {
  const f = fixture();
  f.prefs({ damageFloatScale: 200, damageFloatOpacity: 50, damageFloatArc: 50, damageFloatWeight: 300 });
  f.view.onCue(hit());
  assert.equal(f.frames.length, 1);
  const log = f.log.children[0];
  f.loadEye();
  let eye;
  // Hand-computed from Damage.js:588-615 at 1 cell = 35 px, camera rotateX 230 deg: [p=0, 1/3, 2/3], y-up factors .6428/.7660.
  for (const [t, dx, dy, logDy, scale, opacity] of [[1000, 0, -44.9951, 0, 4, 1], [1500, 46.6667, -121.734, -76.739, 8 / 3, 2 / 3], [2000, 93.3333, 26.4985, 71.4936, 4 / 3, 1 / 3]]) {
    f.at(t);
    [eye] = f.eyeNumbers();
    near(poseOf(log).left, 200 + dx / 2);
    near(poseOf(log).top, 150 + logDy / 2);
    near(parseFloat(eye.style.left), 100 + dx);
    near(parseFloat(eye.style.top), 200 + dy);
    close(Number(log.style.opacity), opacity / 2);
    close(Number(eye.style.opacity), opacity);
    close(damageFx(damageFxForCue(hit()), t - 1000).scale, scale); // was close(Number(log.dataset.damageScale), scale), a dataset written on every frame
    close(poseOf(log).scale, scale * 200 / 500);
    near(Number(eye.style.transform.match(/scale\(([^)]+)\)/)[1]), scale); // a GL vertex is float32
  }
  // Q3: the eye's number is the digit frames in one texture (Damage.js:436-469); it has no font to take from the preferences.
  assert.deepEqual(eye.files, ['number-1.png', 'number-2.png', 'number-3.png']);
  assert.equal(log.style.fontWeight, '300');
  assert.equal(log.style.fontFamily, 'var(--damage-float-family, Tahoma, Arial, sans-serif)');
  assert.deepEqual(f.projections, Array(4).fill([2, [0, 0, 0]]), 'the eye supplies only the anchor');
  f.at(2501);
  assert.equal(f.view.size(), 0); assert.equal(f.frames.length, 0);
  assert.equal(f.log.children.length, 0); assert.equal(f.eyeNumbers().length, 0);
});

test('view: LOG keeps configured scale but fits large native digits inside the panel; eye remains original size', () => {
  const f = fixture(); f.prefs({ damageFloatScale: 1000, damageFloatPositionX: 95, damageFloatPositionY: 95 });
  f.view.onCue(hit());
  const log = f.log.children[0];
  loadDigits(log, 8, 13); f.loadEye(); // 3 digits x (8 + 2 padding) = 30 x 13, the box the old test set by hand
  for (const time of [1000, 1500, 2000]) {
    f.at(time);
    const scale = Number(log.style.transform.match(/scale\(([^)]+)\)/)[1]);
    const { left: x, top: y } = poseOf(log);
    assert.ok(x - 30 * scale / 2 >= 5 && x + 30 * scale / 2 <= 395);
    assert.ok(y - 13 * scale / 2 >= 5 && y + 13 * scale / 2 <= 295);
    const [eye] = f.eyeNumbers();
    near(Number(eye.style.transform.match(/scale\(([^)]+)\)/)[1]), damageFx(damageFxForCue(hit()), time - 1000).scale); // this frame's RBL size (was log.dataset.damageScale), whatever the LOG preference is
  }
});

// Q3 (user ruling 11/12; Legacy Damage.js:581-615, SpriteRenderer.js:98): the eye's number stays on its entity at the RBL size. It is
// neither slid inside the window nor shrunk to it; what falls outside the window is not seen. Was: "slides the whole number inside".
test('view: the eye keeps RBL size and never slides the number inside its window', () => {
  const f = fixture(); f.flags({ log: false, eye: true });
  f.view.onCue(hit({ entity: 2 }));
  f.loadEye();
  for (const [time, dx, size] of [[1000, 0, 4], [1500, 46.6667, 8 / 3], [2000, 93.3333, 4 / 3]]) {
    f.at(time);
    const [eye] = f.eyeNumbers(), scale = Number(eye.style.transform.match(/scale\(([^)]+)\)/)[1]), x = parseFloat(eye.style.left);
    near(scale, size);
    near(x, 100 + dx); // the anchor (100) plus the arc's own drift, nothing else
  }
  f.resize(f.eye, 150); f.at(1000);
  near(parseFloat(f.eyeNumbers()[0].style.left), 100); // was 145 - 15 * 4: pushed back inside a 150 px window
  f.resize(f.eye, 100); f.at(1000);
  const [eye] = f.eyeNumbers();
  near(Number(eye.style.transform.match(/scale\(([^)]+)\)/)[1]), 4); // a window narrower than the number never shrinks it
  assert.ok(eye.paint.right > 100 && eye.paint.left < 100, 'the number straddles the window edge its entity stands on');
});

test('view: decoded digit and background sizes are fitted on the next frame without another animation frame', () => {
  const f = fixture(); f.flags({ log: true, eye: false });
  f.prefs({ damageFloatScale: 1000, damageFloatPositionX: 95, damageFloatPositionY: 95 });
  f.view.onCue(hit({ facts: { ty: 13 } }));
  const number = f.log.children[0], digit = number.children[0].children[0], bg = number.children.at(-1);
  assert.equal(typeof digit.onload, 'function');
  loadDigits(number, 8, 13);
  f.at(1000);
  let scale = Number(number.style.transform.match(/scale\(([^)]+)\)/)[1]);
  assert.ok(poseOf(number).left + 30 * scale / 2 <= 395, 'digit load re-sizes the box');
  bg.naturalWidth = 70; bg.naturalHeight = 60; bg.onload();
  assert.equal(f.frames.length, 1, 'asset completion does not allocate another RAF');
  f.at(1000);
  scale = Number(number.style.transform.match(/scale\(([^)]+)\)/)[1]);
  const { left: x, top: y } = poseOf(number);
  assert.ok(x - 42 * scale / 2 >= 5 && x + 42 * scale / 2 <= 395);
  assert.ok(y - 36 * scale / 2 - 6 >= 5 && y + 36 * scale / 2 + 6 <= 295, 'the unscaled background offset stays inside too');
});

test('view: title replacement is per entity/layer, final title lasts 3000 ms', () => {
  const f = fixture();
  const title = (entity, damage, final = false) => ({ kind: 'combo', entity, damage, final, t: 1000 });
  f.view.onCue(title(2, 50)); f.view.onCue(title(3, 40)); f.view.onCue(title(2, 101, true));
  assert.equal(f.view.size(), 4);
  assert.deepEqual(f.log.children.map(n => n.dataset.damageText), ['40', '101']);
  f.at(1451); assert.equal(f.view.size(), 2);
  f.at(3999); assert.equal(f.view.size(), 2);
  f.at(4001); assert.equal(f.view.size(), 0);
});

test('view: original digit masks and critical backdrop, explicit missing-frame fallbacks', () => {
  const f = fixture(); f.flags({ log: true, eye: false });
  f.view.onCue(hit({ facts: { ty: 13 } }));
  const number = f.log.children[0];
  assert.equal(number.style.color, 'rgb(229.5,229.5,38.25)');
  assert.equal(number.children[0].children[0].src, '/ro/client/damage/number-1.png');
  assert.match(number.children[0].style.cssText, /background:currentColor;mask:/);
  const bg = number.children.at(-1);
  assert.equal(bg.src, '/ro/client/damage/msg-3.png');
  bg.naturalWidth = 100; bg.naturalHeight = 50; bg.onload();
  f.at(1000);
  assert.equal(bg.style.width, '60px'); assert.equal(bg.style.height, '30px');
  // SpriteRenderer.js:86-87 does not scale the offset: -6 screen px whatever the number's own scale is.
  const local = Number(bg.style.transform.match(/translate\(0px,(-[\d.]+)px\)/)[1]), shown = Number(number.style.transform.match(/scale\(([^)]+)\)/)[1]);
  near(local * shown, -6);
  const digit = number.children[0].children[0];
  bg.onerror(); assert.equal(number.dataset.damageFallback, 'msg:3'); assert.equal(number.textContent, '123');
  digit.onerror();
  assert.equal(number.textContent, '123'); assert.equal(number.dataset.damageFallback, 'number:1');
  // MISS and the blue title draw their original frames (G1 cases below); only LUCKY, whose frames are not wired, is text from the start.
  for (const [cue, missing, text] of [[hit({ damage: 0 }), undefined, 'MISS'],
    [{ kind: 'lucky', t: 1000, entity: 2 }, 'msg:4,5', 'LUCKY'],
    [{ kind: 'combo', t: 1000, entity: 2, damage: 55, blue: true, final: true }, undefined, '55']]) {
    f.view.onCue(cue);
    const node = f.log.children.at(-1);
    assert.equal(node.dataset.damageFallback, missing);
    assert.equal(node.dataset.damageText, text);
    if (missing) assert.equal(node.textContent, text);
    else assert.ok(node.children.length > 0 && node.children.every(child => child.src || child.children[0]?.src), 'drawn from images, not text');
  }
});

// G1. Sizes are the runtime PNGs (evidence/critbg-pixels.log): msg-0 49x16, msg-3 and bluemsg-3 70x60, digits up to 10x13.
const srcOf = node => node.children.map(child => child.children[0]?.src ?? child.src);
const scaleOf = node => Number(node.style.transform.match(/scale\(([^)]+)\)/)[1]);
for (const [name, cue, color] of [
  ['a player missing a monster is drawn on the player: red', hit({ damage: 0, entity: 1 }), 'rgb(255,0,0)'],
  ['a monster missing a player is drawn on the monster: white', hit({ damage: 0, entity: 1, facts: { s: 1, t: 2, sk: 'mob', tk: 'pc', ty: 0, skl: 0 } }), 'rgb(255,255,255)'],
]) {
  test(`G1 MISS is the msg.spr #0 frame under the number's colour, not text: ${name} (Damage.js:423-430)`, () => {
    const f = fixture(); f.flags({ log: true, eye: false });
    f.prefs({ damageFloatPositionX: 100, damageFloatPositionY: 50 });
    f.view.onCue(cue);
    const node = f.log.children[0], [mask] = node.children;
    assert.deepEqual(srcOf(node), ['/ro/client/damage/msg-0.png'], 'one frame, no digits and no backdrop');
    assert.equal(node.dataset.damageFallback, undefined);
    assert.deepEqual([node.dataset.damageText, node.dataset.damageType, node['aria-label']], ['MISS', 'miss', 'MISS']);
    assert.equal(node.style.color, color);
    // Tinted like a digit: the colour shows through the frame's alpha and the frame multiplies it (Damage.js:343-362, :672).
    assert.match(mask.style.cssText, /background:currentColor;mask:url\("\/ro\/client\/damage\/msg-0\.png"\)/);
    assert.match(mask.children[0].style.cssText, /mix-blend-mode:multiply/);
    assert.match(mask.style.cssText, /margin-right:0px/, 'Damage.js:427: the frame is its own width, PADDING belongs to digits (:438)');
    mask.children[0].naturalWidth = 49; mask.children[0].naturalHeight = 16; mask.children[0].onload();
    // Damage.js:636-640: 800 ms, half size, z = 3.5 + 7p. At the right edge the 49 px frame at .5 keeps 12.25 px inside the 5 px inset.
    for (const [t, z, opacity] of [[1000, 3.5, 1], [1400, 7, .5], [1800, 10.5, 0]]) {
      f.at(t);
      assert.deepEqual(damageFx(damageFxForCue(cue), t - 1000).position, [0, 0, z]); // was node.dataset.damagePosition, written on every frame
      close(scaleOf(node), .5); close(Number(node.style.opacity), opacity);
      close(poseOf(node).left, 395 - 49 * .5 / 2);
    }
    f.at(1801); assert.equal(f.view.size(), 0, 'gone after 800 ms');
  });
}
test('G1 MISS: a msg-0.png that fails to load falls back to the MISS text at the frame height, and says which frame is missing', () => {
  const f = fixture(); f.flags({ log: true, eye: false });
  f.view.onCue(hit({ damage: 0, entity: 1 }));
  const node = f.log.children[0];
  node.children[0].children[0].onerror();
  assert.deepEqual([node.textContent, node.dataset.damageFallback, node.style.fontSize, node.children.length], ['MISS', 'msg:0', '26px', 0]);
  assert.equal(node.style.color, 'rgb(255,0,0)', 'the fallback keeps the colour');
  f.at(1400); close(scaleOf(node), .5); // 26 px text at .5 = the 13 px a digit is
});
for (const [name, cue, asset, missing] of [
  ['critical: msg.spr #3', hit({ facts: { s: 1, t: 2, sk: 'pc', tk: 'mob', ty: 10, skl: 0 } }), 'msg-3.png', 'msg:3'],
  ['blue title: bluemsg.spr #3', { kind: 'combo', t: 1000, entity: 2, damage: 123, blue: true, final: true }, 'bluemsg-3.png', 'bluemsg:3'],
  ['blue single hit: bluemsg.spr #3', hit({ blue: true, final: true, facts: { s: 1, t: 2, sk: 'pc', tk: 'mob', ty: 8, skl: 413 } }), 'bluemsg-3.png', 'bluemsg:3'],
]) {
  test(`G1 backdrop under original digits, darkened exactly once: ${name} (Damage.js:375-385,403-413)`, () => {
    const f = fixture(); f.flags({ log: true, eye: false });
    f.view.onCue(cue);
    const node = f.log.children[0], bg = node.children.at(-1);
    assert.deepEqual(srcOf(node), ['number-1.png', 'number-2.png', 'number-3.png', asset].map(file => `/ro/client/damage/${file}`));
    assert.equal(node.dataset.damageFallback, undefined);
    for (const mask of node.children.slice(0, 3)) assert.match(mask.style.cssText, /margin-right:2px/);
    // One multiplier, the frame's own colour (.66): no second filter, and none baked into the file (test-g211-damage-fx.mjs G1).
    assert.deepEqual(bg.style.cssText.match(/brightness\([^)]*\)/g), ['brightness(0.66)']);
    assert.match(bg.style.cssText, /z-index:-1/);
    bg.naturalWidth = 70; bg.naturalHeight = 60; bg.onload();
    assert.deepEqual([bg.style.width, bg.style.height], ['42px', '36px']);
    f.at(cue.kind === 'combo' || cue.blue ? 1075 : 1000); // a title is size 0 at its first instant (Damage.js:574)
    near(Number(bg.style.transform.match(/translate\(0px,(-[\d.]+)px\)/)[1]) * scaleOf(node), -6);
    bg.onerror();
    assert.deepEqual([node.textContent, node.dataset.damageFallback, node.style.fontSize], ['123', missing, '13px']);
  });
}
test('G1 blue title: the non-final one is cut at perc .15 with its backdrop, a new one replaces the old on the same entity (Damage.js:566-579)', () => {
  const f = fixture(); f.flags({ log: true, eye: false });
  const title = (damage, final) => ({ kind: 'combo', t: 1000, entity: 2, damage, blue: true, final });
  f.view.onCue(title(50, false));
  assert.equal(srcOf(f.log.children[0]).at(-1), '/ro/client/damage/bluemsg-3.png');
  f.at(1225); assert.equal(f.view.size(), 1);
  f.at(1226); assert.equal(f.view.size(), 0, 'the backdrop is a child of the number: it leaves with it');
  f.view.onCue(title(50, false)); f.view.onCue(title(101, true));
  assert.deepEqual(f.log.children.map(n => n.dataset.damageText), ['101']);
  f.at(2500); assert.equal(f.view.size(), 1, 'COMBO_B keeps the 1500 ms delay (Damage.js:407)');
  f.at(2501); assert.equal(f.view.size(), 0);
});

test('view: flags, missing projections, historical/late cues, bounded cleanup and one RAF', () => {
  const f = fixture();
  for (const cue of [hit({ historical: true }), hit({ late: true }), { kind: 'sound' }]) f.view.onCue(cue);
  assert.equal(f.view.size(), 0); assert.equal(f.frames.length, 0);
  f.flags({ log: false, eye: true }); f.view.onCue(hit({ entity: 99 })); f.at(1000);
  assert.equal(f.log.children.length, 0); assert.equal(f.eyeNumbers()[0].style.visibility, 'hidden');
  f.view.clear();
  f.flags({ log: true, eye: true }); f.prefs({ damageFloatsEnabled: false }); f.view.onCue(hit());
  assert.equal(f.log.children.length, 0); assert.equal(f.eyeNumbers().length, 1);
  f.prefs({});
  for (let i = 0; i < 100; i++) f.view.onCue(hit({ eventId: `fixture:${i}` }));
  // Q3: the LOG panel keeps its own 36; the eye's scene has no cap (Legacy Damage.js has none). Was: 36 for both layers together.
  assert.equal(f.log.children.length, 36); assert.equal(f.eyeNumbers().length, 101);
  assert.equal(f.view.size(), 36 + 101); assert.equal(f.frames.length, 1);
  f.flags({ log: false, eye: false }); f.at(1100);
  assert.ok([...f.log.children, ...f.eyeNumbers()].every(n => n.style.visibility === 'hidden'));
  f.view.clear(); f.at(1200);
  assert.equal(f.view.size(), 0); assert.equal(f.frames.length, 0);
});

// A layout-aware node: geometry reads and positional style writes land in one ordered log.
function layoutFixture() {
  const events = [], frames = [];
  let prefs = {}, time = 1000;
  class LayoutNode extends Node {
    constructor() {
      super();
      delete this.clientWidth; delete this.clientHeight;
      this.style = new Proxy({}, { set(target, key, value) {
        if (['left', 'top', 'transform', 'opacity'].includes(key)) events.push('write');
        target[key] = value; return true;
      } });
    }
    get clientWidth() { events.push('container'); return 400; }
    get clientHeight() { events.push('container'); return 300; }
    get offsetWidth() { events.push('glyph'); return 30; }
    get offsetHeight() { events.push('glyph'); return 13; }
  }
  const log = new LayoutNode();
  const view = createDamageFxView({ document: { createElement: () => new LayoutNode() }, now: () => time,
    requestFrame: callback => frames.push(callback), logLayer: () => log, settings: () => prefs, layers: () => ({ log: true, eye: false }) });
  return { view, log, events, frames, prefs: value => { prefs = value; }, time: value => { time = value; }, frame() { events.length = 0; for (const callback of frames.splice(0)) callback(); } };
}
const count = (events, kind) => events.filter(e => e === kind).length;

test('M01 onCue only queues the number; one frame draws them all and reads no layout at all (Damage.js:480-491,543-660)', () => {
  const f = layoutFixture();
  for (let i = 0; i < 3; i++) f.view.onCue(hit({ eventId: `fixture:${i}` }));
  assert.equal(count(f.events, 'glyph'), 0, 'a new number never asks layout for its size: it is decided from the decoded frames');
  assert.equal(count(f.events, 'write'), 0, 'a new number touches no position');
  assert.equal(count(f.events, 'container'), 2, 'the shared layer is sized once (width + height), when its first number arrives');
  assert.equal(f.frames.length, 1, 'three numbers share one frame');
  for (const node of f.log.children) assert.match(node.style.cssText, /visibility:hidden/, 'nothing shows before its first frame');
  f.frame();
  assert.deepEqual(f.log.children.map(n => n.style.visibility), ['', '', '']);
  assert.equal(count(f.events, 'glyph') + count(f.events, 'container'), 0, 'the frame reads no geometry');
  assert.equal(count(f.events, 'write'), 3 * 2, 'B2: each number writes its one transform and its opacity (was left, top, transform and opacity: >= 12)');
});

test('M01 zero layout reads over 30 frames while the numbers live, including after an asset load or a font preference change (D1 hot path)', () => {
  const f = layoutFixture();
  f.view.onCue(hit({ eventId: 'a' })); f.view.onCue(hit({ eventId: 'b' }));
  f.events.length = 0;
  const total = { reads: 0, writes: 0 };
  let clock = 1000;
  const run = () => { for (let i = 0; i < 30; i++) { f.time(clock += 16); f.frame(); total.reads += count(f.events, 'glyph') + count(f.events, 'container');
    total.writes += count(f.events, 'write'); } };
  run();
  assert.equal(f.frames.length, 1, 'still animating');
  assert.equal(total.reads, 0, 'steady frames read no glyph and no layer size');
  assert.equal(total.writes, 30 * 2 * 2, 'and every live number that moves is still written every frame: its transform and its opacity (was 4 properties)');
  f.events.length = 0; f.frame();
  assert.equal(count(f.events, 'write'), 0, 'B2: a frame in which nothing moved writes nothing');
  f.events.length = 0;
  const digit = f.log.children[0].children[0].children[0];
  f.time(clock += 16); // B2: the clock moved since the last frame, so a load that drew at once would now write a new pose (writes are on change only)
  digit.naturalWidth = 10; digit.naturalHeight = 13; digit.onload();
  assert.deepEqual(f.events, [], 'a loaded digit neither draws synchronously nor reads layout');
  f.prefs({ damageFloatWeight: 300 });
  total.reads = 0; run();
  assert.equal(total.reads, 0, 'a font preference change re-sizes images by nothing: no read');
});

test('M01 a layer that is not laid out yet is sized again when its resize arrives, not by polling it every frame', () => {
  const f = fixture(); f.flags({ log: true, eye: false });
  f.prefs({ damageFloatPositionX: 95, damageFloatScale: 1000 });
  f.view.onCue(hit());
  loadDigits(f.log.children[0], 8, 13);
  f.at(1000);
  const log = f.log.children[0];
  const hiddenLeft = poseOf(log).left;
  f.resize(f.log, 200);
  f.at(1000);
  assert.ok(poseOf(log).left < hiddenLeft, 'the size delivered after the tab opened moves the number inside');
});

test('M01 the layer observer is released with its last number, and the eye layer when the eye closes', () => {
  const f = fixture();
  f.view.onCue(hit());
  assert.equal(f.observers.size, 2, 'LOG and eye layers are observed while they hold numbers');
  f.flags({ log: true, eye: false }); f.at(1100);
  assert.equal(f.observers.size, 1, 'eye closed: its layer is dropped on the next frame');
  assert.equal(f.eyeNumbers().length, 0, 'and its number is not drawn');
  assert.equal(f.view.size(), 1);
  f.at(2501);
  assert.equal(f.observers.size, 0, 'no number left: no observer and no frame');
  assert.equal(f.frames.length, 0);
});

test('M01 eye closed: its numbers are released at once, schedule no more frames and are not drawn again', () => {
  const f = fixture(); f.flags({ log: false, eye: true });
  f.view.onCue(hit()); f.view.onCue(hit({ eventId: 'b' }));
  f.at(1000);
  assert.equal(f.eyeNumbers().length, 2);
  f.flags({ log: false, eye: false }); f.at(1100);
  assert.equal(f.view.size(), 0); assert.equal(f.eyeNumbers().length, 0);
  assert.equal(f.frames.length, 0, 'no animation frame is left behind');
  assert.equal(f.observers.size, 0, 'and no cached layer');
  f.flags({ log: false, eye: true }); f.at(1200);
  assert.equal(f.eyeNumbers().length, 0, 'reopening does not bring the old numbers back');
});

test('font cache invalidation: preferences and loadingdone re-measure text boxes once, never on a steady frame', () => {
  const fonts = new EventTarget(), frames = [], log = new Node();
  let prefs = { damageFloatFont: 'classic', damageFloatPositionX: 100 }, width = 30, reads = 0;
  const view = createDamageFxView({ document: { fonts, createElement: () => new Node() }, now: () => 1075,
    requestFrame: callback => frames.push(callback), logLayer: () => log, settings: () => prefs,
    measureText: () => { reads++; return width; } });
  view.onCue({ kind: 'lucky', entity: 2, t: 1000 }); // the number that is still text: MISS and the blue title are images since G1
  assert.ok(reads > 0, 'the text box is decided when the number is built');
  const node = log.children[0], draw = () => { reads = 0; for (const callback of frames.splice(0)) callback(); };
  const bounded = () => {
    const scale = Number(node.style.transform.match(/scale\(([^)]+)\)/)[1]);
    assert.ok(poseOf(node).left + width * scale / 2 <= 395, 'the new font box stays inside');
  };
  draw(); bounded(); draw(); assert.equal(reads, 0);
  width = 60; prefs = { ...prefs, damageFloatFont: 'rounded' };
  draw(); assert.ok(reads > 0, 'preference changes invalidate the box even if CSS tokens are unchanged'); bounded();
  draw(); assert.equal(reads, 0);
  width = 90; reads = 0; fonts.dispatchEvent(new Event('loadingdone'));
  assert.ok(reads > 0, 'font completion re-measures once, in the event');
  draw(); assert.equal(reads, 0, 'and the frame after it measures nothing'); bounded();
  draw(); assert.equal(reads, 0);
  view.clear();
});

// Hand table from Damage.js:338-341 (ENEMY is OR-ed on), :353-420 (colour, delay, backdrop), :566-588,:634 (motion by type bit).
const WHITE = [1, 1, 1], RED = [1, 0, 0], YELLOW = [.9, .9, .15];
const attack = facts => item(1, { eventType: 'ATTACK_ACT', source: facts.skl ? 'rathena.clif.skill_damage' : 'rathena.clif.damage',
  facts: { s: 2000001, t: 2000002, sk: 'pc', tk: 'mob', sc: 0, tc: 1002, amo: 500, dmo: 288, dmg: 60, dmg2: 0, div: 1, ty: 0, skl: 0, lv: 1, ...facts } });
const cueOf = (facts, kind = 'hit') => attackActCues(attack(facts), 1000).cues.find(c => c.kind === kind);
const toPc = { sk: 'pc', tk: 'pc', tc: 0 };
for (const [name, cue, duration, motion, color, backdrop] of [
  ['blue skill on a monster', () => cueOf({ ty: 8, skl: 413 }), 1500, 'title', WHITE, true],
  ['blue skill on a player', () => cueOf({ ty: 8, skl: 413, ...toPc }), 1500, 'title', RED, false],
  ['plain hit on a monster', () => cueOf({}), 1500, 'arc', WHITE, false],
  ['plain hit on a player', () => cueOf(toPc), 1500, 'arc', RED, false],
  ['critical on a monster', () => cueOf({ ty: 10 }), 1500, 'arc', YELLOW, true],
  ['critical on a player', () => cueOf({ ty: 10, ...toPc }), 1500, 'arc', RED, false],
  ['MISS by a player', () => cueOf({ dmg: 0 }), 800, 'miss', RED, false],
  ['MISS by a monster', () => cueOf({ dmg: 0, s: 110000123, t: 2000001, sk: 'mob', tk: 'pc', sc: 1002, tc: 0 }), 800, 'miss', WHITE, false],
  ['yellow total on a monster', () => cueOf({ ty: 8, div: 2 }, 'combo'), 3000, 'title', YELLOW, false],
  ['Lucky on a player is an attachment, not a Damage.add', () => cueOf({ ty: 11, dmg: 0, ...toPc }, 'lucky'), 800, 'miss', WHITE, false],
]) {
  test(`M03 ATTACK_ACT -> view, colour and motion are orthogonal: ${String(name)}`, () => {
    const f = fixture(); f.flags({ log: true, eye: false });
    const c = cue();
    assert.ok(c, 'the real timeline emits this cue');
    f.view.onCue({ ...c, t: 1000, final: true });
    const node = f.log.children[0];
    assert.equal(node.style.color, `rgb(${color.map(v => v * 255).join(',')})`);
    f.at(1000 + duration * .05);
    // B2: the frame's RBL position and size were read back from node.dataset (written every frame); they are now the pure motion the view draws,
    // and the node must show exactly that frame (scale of its one transform, the 500/500 default size preference).
    const frame = damageFx(damageFxForCue({ ...c, t: 1000, final: true }), duration * .05), [x, y, z] = frame.position, p = .05;
    if (motion === 'title') { assert.deepEqual([x, y, z], [0, 0, 7.05]); close(frame.scale, 3.5); }
    if (motion === 'arc') { close(x, p * 4); close(y, -p * 4); close(frame.scale, (1 - p) * 4); }
    if (motion === 'miss') { assert.deepEqual([x, y], [0, 0]); close(z, 3.5 + p * 7); close(frame.scale, .5); }
    close(poseOf(node).scale, frame.scale);
    assert.equal(node.children.some(n => /(msg-3|bluemsg-3)\.png$/.test(n.src ?? '')), backdrop, 'backdrop');
    f.at(1000 + duration); assert.equal(f.view.size(), 1, 'still alive at its last moment');
    f.at(1001 + duration); assert.equal(f.view.size(), 0, `gone after ${String(duration)} ms`);
  });
}

test('M03 a player hit by a blue skill keeps original digits: no blue backdrop means no missing asset', () => {
  const f = fixture(); f.flags({ log: true, eye: false });
  f.view.onCue({ ...cueOf({ ty: 8, skl: 413, ...toPc }), t: 1000 });
  const node = f.log.children[0];
  assert.equal(node.dataset.damageFallback, undefined);
  assert.deepEqual(node.children.map(n => n.children[0]?.src), ['/ro/client/damage/number-6.png', '/ro/client/damage/number-0.png']);
  assert.equal(node.dataset.damageType, 'blueCombo');
});

test('M03 a player hit by a multi-hit blue skill cuts intermediate titles like any COMBO_B', () => {
  const f = fixture(); f.flags({ log: true, eye: false });
  const cues = attackActCues(attack({ ty: 8, skl: 413, div: 2, ...toPc }), 1000).cues.filter(c => c.kind === 'hit');
  assert.deepEqual(cues.map(c => [c.blue, c.final]), [[true, false], [true, true]]);
  f.view.onCue({ ...cues[0], t: 1000 });
  f.at(1225); assert.equal(f.view.size(), 1, 'perc .15 still shows');
  f.at(1226); assert.equal(f.view.size(), 0, 'Damage.js:577-579 removes a non-final title after perc .15');
});

// R3: outside style changes (inline size, class, ancestor variable) reach the view only as MutationObserver records.
// The observer is injected here; the real Chromium behaviour is in test-g211-damage-bounds-browser.mjs.
function mutationFixture() {
  const f = {}; f.log = new Node(); f.eye = new Node(); f.frames = []; f.watches = new Set(); f.measures = []; f.drained = 0;
  let time = 1000, flags = { log: true, eye: true };
  const root = new Node(), body = new Node();
  f.root = root; f.body = body;
  f.view = createDamageFxView({ document: { createElement: () => new Node(), documentElement: root, body }, now: () => time,
    requestFrame: callback => f.frames.push(callback), logLayer: () => f.log, eyeLayer: () => f.eye,
    settings: () => ({}), layers: () => flags, project: () => ({ x: 100, y: 200 }),
    observeResize: () => () => {}, measureText: text => { f.measures.push(text); return 40; },
    observeMutations: (element, options, callback) => {
      const watch = { element, options, callback, records: () => { f.drained++; return []; }, stop() { f.watches.delete(watch); } };
      f.watches.add(watch); return watch;
    } });
  f.flags = value => { flags = value; };
  f.at = t => { time = t; for (const callback of f.frames.splice(0)) callback(t); };
  f.deliver = (target, element = target) => { for (const watch of [...f.watches]) if (watch.element === element) watch.callback([{ target }]); };
  // Text numbers: only text has a box CSS can change. LUCKY is still text; a MISS is the msg.spr frame since G1.
  f.texts = n => { for (let i = 0; i < n; i++) f.view.onCue({ kind: 'lucky', t: 1000, entity: 100 + i, eventId: `lucky:${i}` }); };
  return f;
}
test('view R3: the layer and root observers exist only while numbers do, and the eye layer one leaves with the eye', () => {
  const f = mutationFixture(); f.view.onCue(hit());
  const named = [...f.watches].map(w => w.element);
  // Q3: the eye's numbers are textures; no style or class can resize them, so the eye layer is not watched. Was 4 (with f.eye), 2 subtrees.
  assert.equal(named.length, 3);
  for (const element of [f.log, f.root, f.body]) assert.ok(named.includes(element), 'the LOG layer, html and body are watched');
  for (const w of f.watches) assert.deepEqual(w.options.attributeFilter, ['style', 'class']);
  assert.equal([...f.watches].filter(w => w.options.subtree).length, 1, 'the layer watches its subtree, the roots only themselves');
  f.flags({ log: true, eye: false }); f.at(1100);
  const left = [...f.watches].map(w => w.element);
  assert.equal(left.length, 3);
  assert.ok(!left.includes(f.eye), 'the eye layer is never observed for style');
  f.view.clear();
  assert.equal(f.watches.size, 0, 'nothing is observed once the last number is gone');
  f.at(1200); assert.equal(f.frames.length, 0, "no frame loop survives either");
});
test('view R3: the eye closing with only eye numbers disconnects every observer and clears the dirty set', () => {
  const f = mutationFixture(); f.flags({ log: false, eye: true }); f.texts(2);
  assert.equal(f.watches.size, 0); // Q3: eye numbers are GL textures, nothing is observed for them. Was 3 (eye layer, html, body).
  assert.equal(f.view.size(), 2);
  f.flags({ log: false, eye: false }); f.at(1100);
  assert.equal(f.watches.size, 0, 'eye closed: all observers are disconnected');
  assert.equal(f.view.size(), 0);
  const before = f.measures.length;
  f.flags({ log: true, eye: true }); f.at(1200);
  assert.equal(f.measures.length, before, 'no dirty work survives the close');
});
test('view R3: a marked number is re-measured on the next frame, only that number, and nothing is re-measured otherwise', () => {
  const f = mutationFixture(); f.flags({ log: true, eye: false }); f.texts(3);
  const nodes = f.log.children;
  f.at(1000);
  const settled = f.measures.length;
  f.at(1016); f.at(1032);
  assert.equal(f.measures.length, settled, 'no mutation, no measurement');
  f.deliver(nodes[1], f.log);
  assert.equal(f.measures.length, settled, 'the callback itself measures nothing');
  f.at(1048);
  assert.equal(f.measures.length, settled + 1, 'one number re-measured');
  f.deliver(nodes[1], f.log); f.deliver(nodes[1], f.log);
  f.at(1064);
  assert.equal(f.measures.length, settled + 2, 'marking an already dirty number twice measures it once');
  f.at(1080);
  assert.equal(f.measures.length, settled + 2);
});
test('view R3: a change outside the numbers marks all of them, and a frame re-measures at most 8', () => {
  for (const [label, pick] of [['layer', f => f.log], ['html', f => f.root], ['body', f => f.body]]) {
    const f = mutationFixture(); f.flags({ log: true, eye: false }); f.texts(36); // Q3: 36 LOG text numbers (was 18 cues x (LOG + eye); the eye's are not DOM any more)
    assert.equal(f.view.size(), 36);
    f.at(1000);
    const settled = f.measures.length, perFrame = [], target = pick(f);
    f.deliver(target, target);
    for (let i = 1; i <= 7; i++) { const mark = f.measures.length; f.at(1000 + i * 16); perFrame.push(f.measures.length - mark); }
    assert.deepEqual(perFrame, [8, 8, 8, 8, 4, 0, 0], `${label}: 36 dirty numbers drain 8 per frame`);
    assert.equal(f.measures.length - settled, 36, `${label}: each exactly once`);
  }
});
test('view R3: the view drops its own style writes after a frame, and without MutationObserver it still works', () => {
  const f = mutationFixture(); f.flags({ log: true, eye: false }); f.texts(1);
  const mark = f.drained; f.at(1016);
  assert.ok(f.drained > mark, "the records of the frame's own writes are taken away, never delivered as outside changes");
  const g = createDamageFxView({ document: { createElement: () => new Node() }, now: () => 1000, requestFrame: () => {}, logLayer: () => new Node(),
    settings: () => ({}), layers: () => ({ log: true, eye: false }), observeResize: () => () => {} });
  assert.doesNotThrow(() => { g.onCue(hit({ damage: 0 })); g.render(1100); g.clear(); }, "no MutationObserver in the host: the view falls back to its other events");
  assert.equal(g.size(), 0);
});

test('G1 glyph box: the tallest digit decides the height, an undecoded digit counts as nothing, and no digit is asked for a non-number', () => {
  const f = fixture(); f.flags({ log: true, eye: false });
  f.prefs({ damageFloatPositionX: 100, damageFloatPositionY: 100 });
  f.view.onCue(hit({ damage: 31 }));
  const node = f.log.children[0], [three, one] = node.children.map(mask => mask.children[0]);
  f.at(1000);
  assert.deepEqual(placeOf(node), ['387px', '295px'], 'nothing decoded yet: only the two paddings (2 x 2 px at size 4) hold it off the edge');
  three.naturalWidth = 10; three.naturalHeight = 13; three.onload();
  one.naturalWidth = 6; one.naturalHeight = 11; one.onload();
  f.at(1000);
  // (10 + 2 + 6 + 2) x 13 at size 4: centre 40 px and 26 px inside the 5 px inset of the 400 x 300 layer.
  assert.deepEqual(placeOf(node), ['355px', '269px']);
  // Damage.js:306 floors the damage before it picks digit frames; a text that is not all digits is never split into number-<char>.png.
  f.view.onCue(hit({ damage: 1.5, eventId: 'float' }));
  const float = f.log.children.at(-1);
  assert.deepEqual([float.textContent, float.children.length, float.style.fontSize], ['1.5', 0, '26px']);
});
test('B6 digit images share callbacks without sharing their index or another number’s state', () => {
  const document = { createElement: () => new Node() };
  const first = new Node(), second = new Node(), track = {}, otherTrack = {};
  let changes = 0, otherChanges = 0;
  mountDamageFxGlyphs(document, first, { type: 'damage', text: '31' }, () => { changes++; }, track);
  mountDamageFxGlyphs(document, second, { type: 'damage', text: '80' }, () => { otherChanges++; }, otherTrack);
  const [three, one] = first.children.map(mask => mask.children[0]);
  assert.equal(three.onload, one.onload);
  assert.equal(three.onerror, one.onerror);
  one.naturalWidth = 6; one.naturalHeight = 11; one.onload();
  assert.deepEqual([track.digits, otherTrack.digits, changes, otherChanges], [[null, [6, 11]], [null, null], 1, 0]);
  three.onerror();
  assert.deepEqual([first.dataset.damageFallback, second.dataset.damageFallback, otherChanges], ['number:3', undefined, 0]);
});

test('G1 missing frames: each image reports its own frame, a digit keeps the digit height, and a late decode after the fallback changes nothing', () => {
  const f = fixture(); f.flags({ log: true, eye: false });
  f.view.onCue(hit({ damage: 31 }));
  const node = f.log.children[0], [three, one] = node.children.map(mask => mask.children[0]);
  assert.deepEqual([typeof three.onerror, typeof one.onerror], ['function', 'function']);
  one.onerror();
  assert.deepEqual([node.textContent, node.dataset.damageFallback, node.style.fontSize], ['31', 'number:1', '13px']);
  f.at(1000);
  const placed = placeOf(node);
  three.naturalWidth = 10; three.naturalHeight = 13;
  assert.doesNotThrow(() => three.onload(), 'the other digit finishing after the number became text');
  f.at(1000);
  assert.deepEqual(placeOf(node), placed);
  for (const cue of [hit({ damage: 0, eventId: 'miss' }), hit({ eventId: 'crit', facts: { s: 1, t: 2, sk: 'pc', tk: 'mob', ty: 10, skl: 0 } })]) {
    f.view.onCue(cue);
    for (const image of f.log.children.at(-1).children.flatMap(child => child.src ? [child] : child.children)) assert.equal(typeof image.onerror, 'function', image.src);
  }
});
test('G1 the settings preview mounts the same glyphs without a size track (app.js preview.mount)', () => {
  const document = { createElement: () => new Node() };
  const mount = effect => { const node = new Node(); let changes = 0; return { node, back: mountDamageFxGlyphs(document, node, effect, () => { changes++; }), changes: () => changes }; };
  assert.doesNotThrow(() => {
    const number = mount({ type: 'critical', text: '60', entity: 2 });
    assert.deepEqual(srcOf(number.node), ['number-6.png', 'number-0.png', 'msg-3.png'].map(file => `/ro/client/damage/${file}`));
    const [six, zero, bg] = number.node.children.map(child => child.children[0] ?? child);
    six.naturalWidth = 10; six.naturalHeight = 13; six.onload();
    bg.naturalWidth = 70; bg.naturalHeight = 60; bg.onload();
    assert.deepEqual([number.changes(), number.back.image, number.back.offset, number.node.dataset.damageBackgroundWidth], [2, bg, [0, -6], '42']);
    zero.onerror();
    assert.deepEqual([number.node.textContent, number.node.dataset.damageFallback, number.changes()], ['60', 'number:0', 3]);
    const miss = mount({ type: 'miss', text: 'MISS', entity: 1 });
    assert.deepEqual([srcOf(miss.node), miss.back], [['/ro/client/damage/msg-0.png'], null]);
    const lucky = mount({ type: 'lucky', text: 'LUCKY', entity: 1 });
    assert.deepEqual([lucky.node.textContent, lucky.node.dataset.damageFallback, lucky.back, lucky.changes()], ['LUCKY', 'msg:4,5', null, 1]);
  });
});
// Every outcome a mount can reach through the public view: each kind of number x (nothing decoded, all decoded, one image failed, failed then
// the rest decoded). The box is always decided: a number is never left without both its glyph sizes and its text.
test('G1 every mount outcome leaves a decided, finite box', () => {
  const cues = [hit({ damage: 31 }), hit({ damage: 0, entity: 1 }), hit({ damage: 31, facts: { s: 1, t: 2, sk: 'pc', tk: 'mob', ty: 10, skl: 0 } }),
    { kind: 'combo', t: 1000, entity: 2, damage: 31, blue: true, final: true }, { kind: 'combo', t: 1000, entity: 2, damage: 31, final: true },
    { kind: 'lucky', t: 1000, entity: 2 }, { kind: 'heal', t: 1000, entity: 2, damage: 31 }];
  const imagesOf = node => node.children.flatMap(child => child.src ? [child] : child.children).filter(image => image.onload);
  const decode = image => { image.naturalWidth = 10; image.naturalHeight = 13; image.onload(); };
  const outcomes = { 'nothing decoded': () => {}, 'all decoded': images => images.forEach(decode), 'one failed': images => images.at(-1)?.onerror(),
    'failed, then the rest decoded': images => { images.at(-1)?.onerror(); images.slice(0, -1).forEach(decode); },
    'decoded, then one failed': images => { images.forEach(decode); images[0]?.onerror(); } };
  for (const cue of cues) for (const [name, settle] of Object.entries(outcomes)) {
    const f = fixture();
    assert.doesNotThrow(() => {
      f.view.onCue({ ...cue, eventId: name });
      for (const layer of [f.log]) settle(imagesOf(layer.children[0])); // Q3: the eye's outcomes are test-g211-damage-gl.mjs "every build outcome"
      f.at(1075);
    }, `${cue.kind} ${cue.damage ?? ''} ${name}`);
    for (const node of [f.log.children[0]]) {
      assert.ok(Number.isFinite(poseOf(node).left) && Number.isFinite(poseOf(node).top), `${cue.kind} ${cue.damage ?? ''} ${name}: ${node.style.transform}`);
    }
  }
});

// ---- G1 (M71): the view against the REAL Legacy Damage.add + Damage.render, frame by frame (scripts/lib/damage-legacy-oracle.mjs) ----------
// What each side paints must agree: which .spr frames, where each digit starts, the size multiplier, the world offset, the screen offset,
// the colour multiplier and the alpha. Ours is read off the node tree the public view built, after its own render(t).
if (legacyDamageMissing) console.log(`SKIP ${legacyDamageMissing}`);
const assetRecord = JSON.parse(readFileSync(new URL('../docs/project-control/odin-damage-v1-private-assets.json', import.meta.url), 'utf8'));
const recordedAsset = url => {
  const entry = assetRecord.files.find(file => file.path === url.split('/').pop());
  assert.ok(entry, `${url} is not a recorded runtime asset`);
  return entry;
};
const bakedInto = entry => entry.transform ? entry.transform.match(/[\d.]+/g).map(Number) : [1, 1, 1]; // a colour already multiplied into the file
const frameTag = url => { const entry = recordedAsset(url); return [entry.sourceGrfPath, entry.frame]; };
function ourNumber(cue) {
  const layer = new Node(), frames = [];
  layer.clientWidth = 100000; layer.clientHeight = 100000; // far larger than any number: the panel guard is idle
  let time = cue.t;
  const view = createDamageFxView({ document: { createElement: () => new Node() }, now: () => time, requestFrame: callback => frames.push(callback),
    logLayer: () => layer, settings: () => ({}), layers: () => ({ log: true, eye: false }), observeResize: () => () => {} });
  view.onCue(cue);
  const node = layer.children[0];
  for (const image of node.children.flatMap(child => child.src ? [child] : child.children)) { // every frame finishes decoding, as the browser reports it
    const entry = recordedAsset(image.src);
    [image.naturalWidth, image.naturalHeight] = sprFrameSize(entry.sourceGrfPath, entry.frame);
    image.onload();
  }
  return { node, layer, at(t) { time = t; for (const callback of frames.splice(0)) callback(t); } };
}
function ourPaints({ node, layer }) {
  if (!layer.children.includes(node) || node.style.visibility === 'hidden') return [];
  assert.equal(node.dataset.damageFallback, undefined, 'every frame loaded: nothing may fall back to text');
  const scale = scaleOf(node), alpha = Number(node.style.opacity), rgb = node.style.color.match(/[\d.]+/g).map(value => value / 255);
  const masks = node.children.filter(child => !child.src), bg = node.children.find(child => child.src), paints = [], xs = [];
  let x = 0;
  for (const mask of masks) { xs.push(x); x += mask.children[0].naturalWidth + parseFloat(mask.style.cssText.match(/margin-right:([\d.]+)px/)[1]); }
  if (bg) {
    const [, dx, dy] = bg.style.transform.match(/translate\(-50%,-50%\) translate\(([-\d.e]+)px,([-\d.e]+)px\)/).map(Number);
    const grey = bg.style.cssText.match(/brightness\(([\d.]+)\)/g).reduce((product, filter) => product * parseFloat(filter.slice(11)), 1); // every filter counts
    paints.push({ frames: [frameTag(bg.src)], xs: [0], scale: parseFloat(bg.style.width) / bg.naturalWidth * scale, scaleY: parseFloat(bg.style.height) / bg.naturalHeight * scale,
      offset: [dx * scale, dy * scale], rgb: bakedInto(recordedAsset(bg.src)).map(value => value * grey), alpha });
  }
  // A glyph image multiplies the number's colour (mix-blend-mode), so what is painted is that colour x whatever the file already holds.
  const tint = bakedInto(recordedAsset(masks[0].children[0].src));
  paints.push({ frames: masks.map(mask => frameTag(mask.children[0].src)), xs, scale, scaleY: scale, offset: [0, 0], rgb: rgb.map((value, i) => value * tint[i]), alpha });
  return paints;
}
const micro = value => Math.round(value * 1e6) / 1e6 + 0;
const flatPaint = paint => ({ frames: paint.frames.map(([spr, frame]) => `${spr.split('/').pop()}#${frame}`).join(' '), xs: paint.xs.map(micro),
  scale: micro(paint.scale), scaleY: micro(paint.scaleY), offset: paint.offset.map(micro), rgb: paint.rgb.map(micro), alpha: micro(paint.alpha) });

const PC_ID = 2000001, MOB_ID = 110000123, mobHitsPc = { s: MOB_ID, t: PC_ID, sk: 'mob', tk: 'pc' };
const factsOf = (patch = {}) => ({ s: PC_ID, t: MOB_ID, sk: 'pc', tk: 'mob', ty: 0, skl: 0, ...patch });
const LEGACY_CASES = [];
for (const damage of [7, 1234567890]) {
  for (const ty of [0, 4, 8, 9, 10, 13]) {
    LEGACY_CASES.push([`hit ty ${ty} for ${damage} on a monster`, { kind: 'hit', damage, entity: MOB_ID, facts: factsOf({ ty }) }, 'mob']);
    LEGACY_CASES.push([`hit ty ${ty} for ${damage} on a player`, { kind: 'hit', damage, entity: PC_ID, facts: factsOf({ ty, ...mobHitsPc }) }, 'pc']);
  }
  LEGACY_CASES.push([`skill hit for ${damage} on a monster`, { kind: 'hit', damage, entity: MOB_ID, facts: factsOf({ ty: 8, skl: 19 }) }, 'mob']);
  LEGACY_CASES.push([`skill hit for ${damage} on a player`, { kind: 'hit', damage, entity: PC_ID, facts: factsOf({ ty: 8, skl: 19, ...mobHitsPc }) }, 'pc']);
  for (const final of [true, false]) {
    LEGACY_CASES.push([`blue skill hit for ${damage} on a monster, final ${final}`, { kind: 'hit', damage, blue: true, final, entity: MOB_ID, facts: factsOf({ ty: 8, skl: 413 }) }, 'mob']);
    LEGACY_CASES.push([`blue skill hit for ${damage} on a player, final ${final}`, { kind: 'hit', damage, blue: true, final, entity: PC_ID, facts: factsOf({ ty: 8, skl: 413, ...mobHitsPc }) }, 'pc']);
    LEGACY_CASES.push([`yellow total ${damage} on a monster, final ${final}`, { kind: 'combo', damage, final, entity: MOB_ID, facts: factsOf({ ty: 8 }) }, 'mob']);
    LEGACY_CASES.push([`blue total ${damage} on a monster, final ${final}`, { kind: 'combo', damage, blue: true, final, entity: MOB_ID, facts: factsOf({ ty: 8, skl: 413 }) }, 'mob']);
  }
}
// A miss is drawn on the attacker (Entity.js:716): a player missing is red, a monster missing is white.
for (const ty of [0, 4, 8, 9, 10, 13]) { // Q3: 10 and 13 keep TYPE.CRIT with 0 damage (Entity.js:737-741,754-755)
  LEGACY_CASES.push([`MISS ty ${ty} by a player`, { kind: 'hit', damage: 0, entity: PC_ID, facts: factsOf({ ty }) }, 'pc']);
  LEGACY_CASES.push([`MISS ty ${ty} by a monster`, { kind: 'hit', damage: 0, entity: MOB_ID, facts: factsOf({ ty, ...mobHitsPc }) }, 'mob']);
}
const FRAME_MS = 16, LAST_MS = 3040; // every 16 ms frame from the cue to past the longest delay (3000 ms)

test('G1 Legacy differential: every number paints the same frames, digit layout, size, offsets, colour and alpha as the real Damage.add + Damage.render (Damage.js:270-495,522-681)',
  { skip: legacyDamageMissing, timeout: 60000 }, async () => {
    const { Damage, gl, world } = await loadLegacyDamage();
    let compared = 0, gid = 1;
    const seen = new Set();
    for (const [name, cue, on] of LEGACY_CASES) {
      const T0 = 100000, entity = new LegacyEntity();
      Object.assign(entity, { GID: gid++, objecttype: on === 'pc' ? LegacyEntity.TYPE_PC : LegacyEntity.TYPE_MOB, position: [150, 160, 3], _job: 0 });
      Damage.free(gl);
      Damage.add(cue.damage, entity, T0, 0, legacyTypeOf(cue, Damage.TYPE) || undefined);
      const ours = ourNumber({ ...cue, t: T0, eventId: name, segment: 0 });
      // Damage.js:363-368: only a yellow total lasts 3000 ms (every total here is on a monster); every other number 1500.
      const title = cue.kind === 'combo' || cue.blue === true, delay = cue.kind === 'combo' && !cue.blue ? 3000 : 1500;
      let cutFrame = null;
      for (let elapsed = 0; elapsed <= LAST_MS; elapsed += FRAME_MS) {
        world.clock = T0 + elapsed; world.drawn.length = 0;
        Damage.render(gl, null, null, null, world.clock);
        ours.at(T0 + elapsed);
        // Alpha is 1 - perc (Damage.js:660): at or below 0 nothing reaches the screen (a MISS keeps its list slot to 1500 ms with a negative alpha).
        // A title starts at size 0 (Damage.js:574): a quad without area is no paint either.
        const theirs = world.drawn.filter(draw => draw.color[3] > 0 && draw.size[0] > 0), mine = ourPaints(ours).filter(paint => paint.alpha > 0 && paint.scale > 0);
        // Declared one-frame difference, older than G1 (damage-fx.mjs visible; test-g211-damage-fx.mjs "intermediate cutoff"): Legacy paints a
        // non-final title once more on the frame that finds perc > .15 and removes it on the next (Damage.js:577-579,553); ours is gone on that frame.
        if (theirs.length && !mine.length && cutFrame === null && title && !cue.final) {
          assert.ok(elapsed / delay > .15 && (elapsed - FRAME_MS) / delay <= .15, `${name}: the only frame Legacy may paint alone is the first one past perc .15, not ${elapsed} ms`);
          cutFrame = elapsed; continue;
        }
        assert.equal(mine.length, theirs.length, `${name} at ${elapsed} ms: ${mine.length} of our paints against ${theirs.length} of Legacy's`);
        if (!theirs.length) continue;
        assert.deepEqual(mine.map(flatPaint), theirs.map(legacyPaint).map(flatPaint), `${name} at ${elapsed} ms`);
        const at = theirs.at(-1).position;
        assert.deepEqual(damageFx(damageFxForCue({ ...cue, t: T0 }), elapsed).position.map(micro), [at[0] - 150, at[1] - 160, at[2] - 3].map(micro), `${name} at ${elapsed} ms: world offset from the entity`);
        for (const draw of theirs) assert.deepEqual(draw.position, at, `${name}: the backdrop travels with its number`);
        compared += theirs.length;
        for (const paint of mine.map(flatPaint)) seen.add(/^(?:blue)?msg/.test(paint.frames) ? paint.frames : 'digits');
      }
      if (title && !cue.final) assert.notEqual(cutFrame, null, `${name}: the non-final title is cut`);
    }
    console.log(`LEGACY_DIFF cases=${LEGACY_CASES.length} frames=${LAST_MS / FRAME_MS + 1} paints_compared=${compared} textures=${[...seen].sort().join(',')}`);
    // Of the twelve msg/bluemsg frames Legacy loads (Damage.js:192-256) it draws three, and all three were exercised.
    assert.deepEqual([...seen].sort(), ['bluemsg.spr#3', 'digits', 'msg.spr#0', 'msg.spr#3']);
    assert.ok(compared >= 4500, `the grid really ran: ${compared} paints`);
  });

// A critical that deals 0 (Entity.js:737-741 passes TYPE.CRIT with damage 0). Legacy keeps the CRIT type, so the MISS frame is yellow, has
// the critical backdrop and flies the damage arc for 1500 ms (Damage.js:369-387,424-430,587). G1 declared this as a difference and pinned
// "a plain MISS here"; Q3 (G1 review MINOR) follows Legacy (damage-fx.mjs damageFxForCue), so both sides now paint the same.
test('G1 Legacy differential: a 0-damage critical is a yellow arcing MISS with a backdrop, in Legacy and here', { skip: legacyDamageMissing }, async () => {
  const { Damage, gl, world } = await loadLegacyDamage();
  const entity = Object.assign(new LegacyEntity(), { GID: 999001, objecttype: LegacyEntity.TYPE_MOB, position: [0, 0, 0] });
  Damage.free(gl);
  Damage.add(0, entity, 5000, 0, Damage.TYPE.CRIT);
  world.clock = 5000; world.drawn.length = 0;
  Damage.render(gl, null, null, null, 5000);
  assert.deepEqual(world.drawn.map(legacyPaint).map(flatPaint).map(p => [p.frames, p.scale, p.rgb]), [['msg.spr#3', 2.4, [.66, .66, .66]], ['msg.spr#0', 4, [.9, .9, .15]]]);
  const ours = ourNumber({ kind: 'hit', damage: 0, entity: MOB_ID, t: 5000, eventId: 'crit-miss', segment: 0, facts: factsOf({ ty: 10, ...mobHitsPc }) });
  ours.at(5000);
  assert.deepEqual(ourPaints(ours).map(flatPaint).map(p => [p.frames, p.scale, p.rgb]), [['msg.spr#3', 2.4, [.66, .66, .66]], ['msg.spr#0', 4, [.9, .9, .15]]]);
});
