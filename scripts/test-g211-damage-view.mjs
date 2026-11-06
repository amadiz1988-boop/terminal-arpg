import assert from 'node:assert/strict';
import test from 'node:test';
import { createDamageFxView } from '../ops/ro-stack/dashboard/damage-fx-view.mjs';
import { attackActCues } from '../ops/ro-stack/dashboard/combat-timeline.mjs';
import { item } from './fixtures/g285-combat-frame.mjs';

class Node {
  children = []; dataset = {}; style = {}; clientWidth = 400; clientHeight = 300;
  set textContent(value) { this.text = value; this.children = []; }
  get textContent() { return this.text; }
  append(node) { node.parent = this; this.children.push(node); }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  setAttribute(name, value) { this[name] = value; }
}
function fixture() {
  const log = new Node(), eye = new Node(), frames = [], projections = [], observers = new Map();
  let time = 1000, flags = { log: true, eye: true }, prefs = {};
  const view = createDamageFxView({ document: { createElement: () => new Node() }, now: () => time,
    requestFrame: callback => frames.push(callback), logLayer: () => log, eyeLayer: () => eye,
    settings: () => prefs, layers: () => flags,
    observeResize: (element, callback) => { observers.set(element, callback); return () => observers.delete(element); },
    project: (entity, position) => { projections.push([entity, position]); return entity === 99 ? null : { x: 100, y: 200 }; } });
  return { view, log, eye, frames, projections, observers, flags: value => { flags = value; }, prefs: value => { prefs = value; },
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

test('view: LOG and eye share three independent RBL arc samples, eye ignores LOG preferences', () => {
  const f = fixture();
  f.prefs({ damageFloatScale: 200, damageFloatOpacity: 50, damageFloatArc: 50, damageFloatWeight: 300 });
  f.view.onCue(hit());
  assert.equal(f.frames.length, 1);
  const log = f.log.children[0], eye = f.eye.children[0];
  // Hand-computed from Damage.js:588-615 at 1 cell = 35 px, camera rotateX 230 deg: [p=0, 1/3, 2/3], y-up factors .6428/.7660.
  for (const [t, dx, dy, logDy, scale, opacity] of [[1000, 0, -44.9951, 0, 4, 1], [1500, 46.6667, -121.734, -76.739, 8 / 3, 2 / 3], [2000, 93.3333, 26.4985, 71.4936, 4 / 3, 1 / 3]]) {
    f.at(t);
    near(parseFloat(log.style.left), 200 + dx / 2);
    near(parseFloat(log.style.top), 150 + logDy / 2);
    near(parseFloat(eye.style.left), 100 + dx);
    near(parseFloat(eye.style.top), 200 + dy);
    close(Number(log.style.opacity), opacity / 2);
    close(Number(eye.style.opacity), opacity);
    close(Number(log.dataset.damageScale), scale);
    close(Number(log.style.transform.match(/scale\(([^)]+)\)/)[1]), scale * 200 / 500);
    close(Number(eye.style.transform.match(/scale\(([^)]+)\)/)[1]), scale);
  }
  assert.equal(eye.style.fontWeight, '800');
  assert.equal(log.style.fontWeight, '300');
  assert.equal(log.style.fontFamily, 'var(--damage-float-family, Tahoma, Arial, sans-serif)');
  assert.equal(eye.style.fontFamily, 'Tahoma, Arial, sans-serif');
  assert.deepEqual(f.projections, Array(4).fill([2, [0, 0, 0]]), 'the eye supplies only the anchor');
  f.at(2501);
  assert.equal(f.view.size(), 0); assert.equal(f.frames.length, 0);
  assert.equal(f.log.children.length, 0); assert.equal(f.eye.children.length, 0);
});

test('view: LOG keeps configured scale but fits large native digits inside the panel; eye remains original size', () => {
  const f = fixture(); f.prefs({ damageFloatScale: 1000, damageFloatPositionX: 95, damageFloatPositionY: 95 });
  f.view.onCue(hit());
  const log = f.log.children[0], eye = f.eye.children[0];
  loadDigits(log, 8, 13); loadDigits(eye, 8, 13); // 3 digits x (8 + 2 padding) = 30 x 13, the box the old test set by hand
  for (const time of [1000, 1500, 2000]) {
    f.at(time);
    const scale = Number(log.style.transform.match(/scale\(([^)]+)\)/)[1]);
    const x = parseFloat(log.style.left), y = parseFloat(log.style.top);
    assert.ok(x - 30 * scale / 2 >= 5 && x + 30 * scale / 2 <= 395);
    assert.ok(y - 13 * scale / 2 >= 5 && y + 13 * scale / 2 <= 295);
    close(Number(eye.style.transform.match(/scale\(([^)]+)\)/)[1]), Number(eye.dataset.damageScale));
  }
});

test('view: the eye keeps RBL size and slides the whole number inside its window', () => {
  const f = fixture(); f.flags({ log: false, eye: true });
  f.view.onCue(hit({ entity: 2 }));
  const eye = f.eye.children[0];
  loadDigits(eye, 8, 13);
  for (const time of [1000, 1500, 2000]) {
    f.at(time);
    const scale = Number(eye.style.transform.match(/scale\(([^)]+)\)/)[1]), x = parseFloat(eye.style.left);
    close(scale, Number(eye.dataset.damageScale));
    assert.ok(x - 15 * scale >= 5 && x + 15 * scale <= 395, eye.style.left);
    assert.ok(parseFloat(eye.style.top) - 6.5 * scale >= 5, eye.style.top);
  }
  f.resize(f.eye, 150); f.at(1000);
  near(parseFloat(eye.style.left), 145 - 15 * 4);
  f.resize(f.eye, 100); f.at(1000);
  close(Number(eye.style.transform.match(/scale\(([^)]+)\)/)[1]), 4); // a window narrower than the number never shrinks it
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
  assert.ok(parseFloat(number.style.left) + 30 * scale / 2 <= 395, 'digit load re-sizes the box');
  bg.naturalWidth = 70; bg.naturalHeight = 60; bg.onload();
  assert.equal(f.frames.length, 1, 'asset completion does not allocate another RAF');
  f.at(1000);
  scale = Number(number.style.transform.match(/scale\(([^)]+)\)/)[1]);
  const x = parseFloat(number.style.left), y = parseFloat(number.style.top);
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
  assert.equal(bg.src, '/ro/client/damage/critical-bg.png');
  bg.naturalWidth = 100; bg.naturalHeight = 50; bg.onload();
  f.at(1000);
  assert.equal(bg.style.width, '60px'); assert.equal(bg.style.height, '30px');
  // SpriteRenderer.js:86-87 does not scale the offset: -6 screen px whatever the number's own scale is.
  const local = Number(bg.style.transform.match(/translate\(0px,(-[\d.]+)px\)/)[1]), shown = Number(number.style.transform.match(/scale\(([^)]+)\)/)[1]);
  near(local * shown, -6);
  const digitError = number.children[0].children[0].onerror;
  bg.onerror(); assert.equal(number.dataset.damageFallback, 'msg:3'); assert.equal(number.textContent, '123');
  digitError();
  assert.equal(number.textContent, '123'); assert.equal(number.dataset.damageFallback, 'number:1');
  for (const [cue, missing, text] of [[hit({ damage: 0 }), 'msg:0', 'MISS'],
    [{ kind: 'lucky', t: 1000, entity: 2 }, 'msg:4,5', 'LUCKY'],
    [{ kind: 'combo', t: 1000, entity: 2, damage: 55, blue: true, final: true }, 'bluemsg:3', '55']]) {
    f.view.onCue(cue);
    const node = f.log.children.at(-1);
    assert.equal(node.dataset.damageFallback, missing);
    assert.equal(node.dataset.damageText, text);
    if (missing === 'bluemsg:3') assert.equal(node.textContent, text);
  }
});

test('view: flags, missing projections, historical/late cues, bounded cleanup and one RAF', () => {
  const f = fixture();
  for (const cue of [hit({ historical: true }), hit({ late: true }), { kind: 'sound' }]) f.view.onCue(cue);
  assert.equal(f.view.size(), 0); assert.equal(f.frames.length, 0);
  f.flags({ log: false, eye: true }); f.view.onCue(hit({ entity: 99 })); f.at(1000);
  assert.equal(f.log.children.length, 0); assert.equal(f.eye.children[0].style.visibility, 'hidden');
  f.view.clear();
  f.flags({ log: true, eye: true }); f.prefs({ damageFloatsEnabled: false }); f.view.onCue(hit());
  assert.equal(f.log.children.length, 0); assert.equal(f.eye.children.length, 1);
  f.prefs({});
  for (let i = 0; i < 100; i++) f.view.onCue(hit({ eventId: `fixture:${i}` }));
  assert.equal(f.view.size(), 36); assert.equal(f.frames.length, 1);
  f.flags({ log: false, eye: false }); f.at(1100);
  assert.ok([...f.log.children, ...f.eye.children].every(n => n.style.visibility === 'hidden'));
  f.view.clear(); f.at(1200);
  assert.equal(f.view.size(), 0); assert.equal(f.frames.length, 0);
});

// A layout-aware node: geometry reads and positional style writes land in one ordered log.
function layoutFixture() {
  const events = [], frames = [];
  let prefs = {};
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
  const view = createDamageFxView({ document: { createElement: () => new LayoutNode() }, now: () => 1000,
    requestFrame: callback => frames.push(callback), logLayer: () => log, settings: () => prefs, layers: () => ({ log: true, eye: false }) });
  return { view, log, events, frames, prefs: value => { prefs = value; }, frame() { events.length = 0; for (const callback of frames.splice(0)) callback(); } };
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
  assert.ok(count(f.events, 'write') >= 12);
});

test('M01 zero layout reads over 30 frames while the numbers live, including after an asset load or a font preference change (D1 hot path)', () => {
  const f = layoutFixture();
  f.view.onCue(hit({ eventId: 'a' })); f.view.onCue(hit({ eventId: 'b' }));
  f.events.length = 0;
  const total = { reads: 0, writes: 0 };
  const run = () => { for (let i = 0; i < 30; i++) { f.frame(); total.reads += count(f.events, 'glyph') + count(f.events, 'container');
    total.writes += count(f.events, 'write'); } };
  run();
  assert.equal(f.frames.length, 1, 'still animating');
  assert.equal(total.reads, 0, 'steady frames read no glyph and no layer size');
  assert.equal(total.writes, 30 * 4 * 2, 'and every live number is still written every frame');
  f.events.length = 0;
  const digit = f.log.children[0].children[0].children[0];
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
  const hiddenLeft = parseFloat(log.style.left);
  f.resize(f.log, 200);
  f.at(1000);
  assert.ok(parseFloat(log.style.left) < hiddenLeft, 'the size delivered after the tab opened moves the number inside');
});

test('M01 the layer observer is released with its last number, and the eye layer when the eye closes', () => {
  const f = fixture();
  f.view.onCue(hit());
  assert.equal(f.observers.size, 2, 'LOG and eye layers are observed while they hold numbers');
  f.flags({ log: true, eye: false }); f.at(1100);
  assert.equal(f.observers.size, 1, 'eye closed: its layer is dropped on the next frame');
  assert.equal(f.eye.children.length, 0, 'and its number is not drawn');
  assert.equal(f.view.size(), 1);
  f.at(2501);
  assert.equal(f.observers.size, 0, 'no number left: no observer and no frame');
  assert.equal(f.frames.length, 0);
});

test('M01 eye closed: its numbers are released at once, schedule no more frames and are not drawn again', () => {
  const f = fixture(); f.flags({ log: false, eye: true });
  f.view.onCue(hit()); f.view.onCue(hit({ eventId: 'b' }));
  f.at(1000);
  assert.equal(f.eye.children.length, 2);
  f.flags({ log: false, eye: false }); f.at(1100);
  assert.equal(f.view.size(), 0); assert.equal(f.eye.children.length, 0);
  assert.equal(f.frames.length, 0, 'no animation frame is left behind');
  assert.equal(f.observers.size, 0, 'and no cached layer');
  f.flags({ log: false, eye: true }); f.at(1200);
  assert.equal(f.eye.children.length, 0, 'reopening does not bring the old numbers back');
});

test('font cache invalidation: preferences and loadingdone re-measure text boxes once, never on a steady frame', () => {
  const fonts = new EventTarget(), frames = [], log = new Node();
  let prefs = { damageFloatFont: 'classic', damageFloatPositionX: 100 }, width = 30, reads = 0;
  const view = createDamageFxView({ document: { fonts, createElement: () => new Node() }, now: () => 1075,
    requestFrame: callback => frames.push(callback), logLayer: () => log, settings: () => prefs,
    measureText: () => { reads++; return width; } });
  view.onCue({ kind: 'combo', blue: true, damage: 123456789, entity: 2, t: 1000, final: true });
  assert.ok(reads > 0, 'the text box is decided when the number is built');
  const node = log.children[0], draw = () => { reads = 0; for (const callback of frames.splice(0)) callback(); };
  const bounded = () => {
    const scale = Number(node.style.transform.match(/scale\(([^)]+)\)/)[1]);
    assert.ok(parseFloat(node.style.left) + width * scale / 2 <= 395, 'the new font box stays inside');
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
    const [x, y, z] = node.dataset.damagePosition.split(',').map(Number), p = .05;
    if (motion === 'title') { assert.deepEqual([x, y, z], [0, 0, 7.05]); close(Number(node.dataset.damageScale), 3.5); }
    if (motion === 'arc') { close(x, p * 4); close(y, -p * 4); close(Number(node.dataset.damageScale), (1 - p) * 4); }
    if (motion === 'miss') { assert.deepEqual([x, y], [0, 0]); close(z, 3.5 + p * 7); close(Number(node.dataset.damageScale), .5); }
    assert.equal(node.children.some(n => /(critical-bg|bluemsg-3)\.png$/.test(n.src ?? '')) || node.dataset.damageFallback === 'bluemsg:3', backdrop, 'backdrop');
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
  f.misses = n => { for (let i = 0; i < n; i++) f.view.onCue(hit({ damage: 0, entity: 100 + i, eventId: `miss:${i}` })); };
  return f;
}
test('view R3: the layer and root observers exist only while numbers do, and the eye layer one leaves with the eye', () => {
  const f = mutationFixture(); f.view.onCue(hit());
  const named = [...f.watches].map(w => w.element);
  assert.equal(named.length, 4);
  for (const element of [f.log, f.eye, f.root, f.body]) assert.ok(named.includes(element), 'both layers, html and body are watched');
  for (const w of f.watches) assert.deepEqual(w.options.attributeFilter, ['style', 'class']);
  assert.equal([...f.watches].filter(w => w.options.subtree).length, 2, 'the layers watch their subtree, the roots only themselves');
  f.flags({ log: true, eye: false }); f.at(1100);
  const left = [...f.watches].map(w => w.element);
  assert.equal(left.length, 3);
  assert.ok(!left.includes(f.eye), 'eye closed: its layer observer is disconnected at once');
  f.view.clear();
  assert.equal(f.watches.size, 0, 'nothing is observed once the last number is gone');
  f.at(1200); assert.equal(f.frames.length, 0, "no frame loop survives either");
});
test('view R3: the eye closing with only eye numbers disconnects every observer and clears the dirty set', () => {
  const f = mutationFixture(); f.flags({ log: false, eye: true }); f.misses(2);
  assert.equal(f.watches.size, 3);
  f.deliver(f.eye.children[0], f.eye);
  f.flags({ log: false, eye: false }); f.at(1100);
  assert.equal(f.watches.size, 0, 'eye closed: all observers are disconnected');
  assert.equal(f.view.size(), 0);
  const before = f.measures.length;
  f.flags({ log: true, eye: true }); f.at(1200);
  assert.equal(f.measures.length, before, 'no dirty work survives the close');
});
test('view R3: a marked number is re-measured on the next frame, only that number, and nothing is re-measured otherwise', () => {
  const f = mutationFixture(); f.flags({ log: true, eye: false }); f.misses(3);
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
    const f = mutationFixture(); f.flags({ log: true, eye: true }); f.misses(18); // 18 cues x (LOG + eye) = 36 numbers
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
  const f = mutationFixture(); f.flags({ log: true, eye: false }); f.misses(1);
  const mark = f.drained; f.at(1016);
  assert.ok(f.drained > mark, "the records of the frame's own writes are taken away, never delivered as outside changes");
  const g = createDamageFxView({ document: { createElement: () => new Node() }, now: () => 1000, requestFrame: () => {}, logLayer: () => new Node(),
    settings: () => ({}), layers: () => ({ log: true, eye: false }), observeResize: () => () => {} });
  assert.doesNotThrow(() => { g.onCue(hit({ damage: 0 })); g.render(1100); g.clear(); }, "no MutationObserver in the host: the view falls back to its other events");
  assert.equal(g.size(), 0);
});
