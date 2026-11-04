import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as damageView from '../ops/ro-stack/dashboard/damage-fx-view.mjs';
const { createDamageFxView } = damageView;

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
    project: (entity, position) => { projections.push([entity, position]); return entity === 99 ? null : { x: 100 + position[0], y: 200 - position[2] }; } });
  return { view, log, eye, frames, projections, flags: value => { flags = value; }, prefs: value => { prefs = value; },
    at(t) { time = t; for (const callback of frames.splice(0)) callback(t); } };
}
const hit = (patch = {}) => ({ kind: 'hit', t: 1000, entity: 2, damage: 123, eventId: 'fixture:1', segment: 0,
  facts: { s: 1, t: 2, sk: 'pc', tk: 'mob', ty: 0, skl: 0 }, ...patch });
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('view: LOG and eye share three independent RBL arc samples, eye ignores LOG preferences', () => {
  const f = fixture();
  f.prefs({ damageFloatScale: 200, damageFloatOpacity: 50, damageFloatArc: 50, damageFloatWeight: 300 });
  f.view.onCue(hit());
  assert.equal(f.frames.length, 1);
  const log = f.log.children[0], eye = f.eye.children[0];
  for (const [t, x, z, scale, opacity] of [[1000, 0, 2, 4, 1], [1500, 4 / 3, 7, 8 / 3, 2 / 3], [2000, 8 / 3, 2, 4 / 3, 1 / 3]]) {
    f.at(t);
    close(parseFloat(log.style.left), 200 + x * 8);
    close(parseFloat(log.style.top), 150 - z * 4);
    close(parseFloat(eye.style.left), 100 + x);
    close(parseFloat(eye.style.top), 200 - z);
    close(Number(log.style.opacity), opacity / 2);
    close(Number(eye.style.opacity), opacity);
    close(Number(log.dataset.damageScale), scale);
    close(Number(log.style.transform.match(/scale\(([^)]+)\)/)[1]), scale * 2);
    close(Number(eye.style.transform.match(/scale\(([^)]+)\)/)[1]), scale);
  }
  assert.equal(eye.style.fontWeight, '800');
  assert.equal(log.style.fontWeight, '300');
  assert.equal(log.style.fontFamily, 'var(--damage-float-family, Tahoma, Arial, sans-serif)');
  assert.equal(eye.style.fontFamily, 'Tahoma, Arial, sans-serif');
  assert.deepEqual(f.projections.map(p => p[0]), [2, 2, 2, 2]);
  f.at(2501);
  assert.equal(f.view.size(), 0); assert.equal(f.frames.length, 0);
  assert.equal(f.log.children.length, 0); assert.equal(f.eye.children.length, 0);
});

test('view: LOG keeps configured scale but fits large native digits inside the panel; eye remains original size', () => {
  const f = fixture(); f.prefs({ damageFloatScale: 500, damageFloatPositionX: 95, damageFloatPositionY: 95 });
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

test('view: decoded digit and background sizes are fitted immediately without another animation frame', () => {
  const f = fixture(); f.flags({ log: true, eye: false });
  f.prefs({ damageFloatScale: 500, damageFloatPositionX: 72, damageFloatPositionY: 72 });
  f.view.onCue(hit({ facts: { ty: 13 } }));
  const number = f.log.children[0], digit = number.children[0].children[0], bg = number.children.at(-1);
  assert.equal(typeof digit.onload, 'function');
  number.offsetWidth = 30; number.offsetHeight = 13;
  digit.onload();
  let scale = Number(number.style.transform.match(/scale\(([^)]+)\)/)[1]);
  assert.ok(scale <= 390 / 30);
  bg.naturalWidth = 70; bg.naturalHeight = 60; bg.onload();
  scale = Number(number.style.transform.match(/scale\(([^)]+)\)/)[1]);
  const x = parseFloat(number.style.left), y = parseFloat(number.style.top);
  assert.ok(x - 42 * scale / 2 >= 5 && x + 42 * scale / 2 <= 395);
  assert.ok(y - 48 * scale / 2 >= 5 && y + 48 * scale / 2 <= 295);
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
  assert.match(bg.style.transform, /translate\(0px,-6px\)/);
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

test('settings preview fits every shared-motion keyframe at large scale without changing preferences', () => {
  const app = ts.createSourceFile('app.js', readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const names = ['damageFloatMotion', 'applyDamageFloatMotion', 'layoutDamageFloatPreview'];
  const source = app.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text)).map(node => node.getText(app)).join('\n');
  const background = { offsetWidth: 210, offsetHeight: 240 };
  const sample = { offsetWidth: 150, offsetHeight: 65, querySelector: () => background, style: { setProperty() {} }, classList: { remove() {}, contains: name => name === 'critical' },
    getAnimations: () => [], animate(frames) { this.frames = frames; } };
  const marker = { style: {}, getBoundingClientRect: () => ({ left: 0, right: 50, top: 0, bottom: 50 }) };
  const preview = { clientWidth: 400, clientHeight: 300, querySelectorAll: () => [sample], querySelector: () => marker,
    getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const path = { setAttribute() {}, closest: () => ({ setAttribute() {} }) };
  const prefs = { damageFloatScale: 500, damageFloatPositionX: 95, damageFloatPositionY: 95, damageFloatArc: 100, damageFloatOpacity: 100 };
  const context = vm.createContext({ $: key => key === '#damageFloatPreview' ? preview : key === '#damagePreviewPathLine' ? path : marker,
    audioPrefs: prefs, combatCueSinks: { motion: damageView.damageFx, panel: damageView.fitDamageFxPanel } });
  vm.runInContext(source + '\nlayoutDamageFloatPreview();', context);
  assert.equal(sample.frames.length, 61);
  for (const frame of sample.frames) {
    const values = frame.transform.match(/translate\(([-\d.]+)px,([-\d.]+)px\) scale\(([-\d.]+)\)/);
    assert.ok(values, frame.transform);
    const x = parseFloat(sample.style.left) + Number(values[1]), y = parseFloat(sample.style.top) + Number(values[2]), scale = Number(values[3]);
    assert.ok(x - background.offsetWidth * scale / 2 >= 5 && x + background.offsetWidth * scale / 2 <= 395, frame.transform);
    assert.ok(y - background.offsetHeight * scale / 2 >= 5 && y + background.offsetHeight * scale / 2 <= 295, frame.transform);
  }
  assert.equal(prefs.damageFloatScale, 500); assert.equal(prefs.damageFloatPositionX, 95);
});
