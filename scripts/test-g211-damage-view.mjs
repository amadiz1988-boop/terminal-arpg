import assert from 'node:assert/strict';
import test from 'node:test';
import { createDamageFxView } from '../ops/ro-stack/dashboard/damage-fx-view.mjs';

class Node {
  children = []; dataset = {}; style = {}; clientWidth = 400; clientHeight = 300;
  set textContent(value) { this.text = value; this.children = []; }
  get textContent() { return this.text; }
  append(node) { node.parent = this; this.children.push(node); }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  setAttribute(name, value) { this[name] = value; }
}
function fixture() {
  const log = new Node(), eye = new Node(), frames = [], projections = [];
  let time = 1000, flags = { log: true, eye: true }, prefs = {};
  const view = createDamageFxView({ document: { createElement: () => new Node() }, now: () => time,
    requestFrame: callback => frames.push(callback), logLayer: () => log, eyeLayer: () => eye,
    settings: () => prefs, layers: () => flags,
    project: (entity, position) => { projections.push([entity, position]); return entity === 99 ? null : { x: 100, y: 200 }; } });
  return { view, log, eye, frames, projections, flags: value => { flags = value; }, prefs: value => { prefs = value; },
    at(t) { time = t; for (const callback of frames.splice(0)) callback(t); } };
}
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
  log.offsetWidth = eye.offsetWidth = 30; log.offsetHeight = eye.offsetHeight = 13;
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
  eye.offsetWidth = 30; eye.offsetHeight = 13;
  for (const time of [1000, 1500, 2000]) {
    f.at(time);
    const scale = Number(eye.style.transform.match(/scale\(([^)]+)\)/)[1]), x = parseFloat(eye.style.left);
    close(scale, Number(eye.dataset.damageScale));
    assert.ok(x - 15 * scale >= 5 && x + 15 * scale <= 395, eye.style.left);
    assert.ok(parseFloat(eye.style.top) - 6.5 * scale >= 5, eye.style.top);
  }
  f.eye.clientWidth = 150; f.at(1000);
  near(parseFloat(eye.style.left), 145 - 15 * 4);
  f.eye.clientWidth = 100; f.at(1000);
  close(Number(eye.style.transform.match(/scale\(([^)]+)\)/)[1]), 4); // a window narrower than the number never shrinks it
});

test('view: decoded digit and background sizes are fitted immediately without another animation frame', () => {
  const f = fixture(); f.flags({ log: true, eye: false });
  f.prefs({ damageFloatScale: 1000, damageFloatPositionX: 95, damageFloatPositionY: 95 });
  f.view.onCue(hit({ facts: { ty: 13 } }));
  const number = f.log.children[0], digit = number.children[0].children[0], bg = number.children.at(-1);
  assert.equal(typeof digit.onload, 'function');
  number.offsetWidth = 30; number.offsetHeight = 13;
  digit.onload();
  let scale = Number(number.style.transform.match(/scale\(([^)]+)\)/)[1]);
  assert.ok(parseFloat(number.style.left) + 30 * scale / 2 <= 395, 'digit load re-measures the box');
  bg.naturalWidth = 70; bg.naturalHeight = 60; bg.onload();
  scale = Number(number.style.transform.match(/scale\(([^)]+)\)/)[1]);
  const x = parseFloat(number.style.left), y = parseFloat(number.style.top);
  assert.ok(x - 42 * scale / 2 >= 5 && x + 42 * scale / 2 <= 395);
  assert.ok(y - 36 * scale / 2 - 6 >= 5 && y + 36 * scale / 2 + 6 <= 295, 'the unscaled background offset stays inside too');
  assert.equal(f.frames.length, 1, 'asset completion does not allocate another RAF');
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
  f.flags({ log: false, eye: true }); f.view.onCue(hit({ entity: 99 }));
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
