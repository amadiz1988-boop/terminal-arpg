// G8L-211 B2 of test-g211-eye-alloc: the number view's LOG frame, the projection's scratch form, and the scan of exactly those functions.
// The harness is that file's (meter, mounted eye); this holds only the scenarios. Not a test file (LESSONS C8): it has no cases of its own.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { numberHost } from './damage-gl-double.mjs';
import { scanFrameAllocations } from './odin-eye-alloc-lint.mjs';
import { createDamageFxView } from '../../ops/ro-stack/dashboard/damage-fx-view.mjs';
export { registerB3 } from './odin-eye-alloc-b3.mjs'; // B3's cases ride the same entry

const NUMBERS = 36; // the LOG panel's own budget (damage-fx-view.mjs MAX_NUMBERS)
const byText = (a, b) => a.localeCompare(b);

class Node {
  children = []; dataset = {}; style = {}; clientWidth = 400; clientHeight = 300;
  set textContent(value) { this.text = value; this.children = []; }
  get textContent() { return this.text; }
  append(node) { node.parent = this; this.children.push(node); }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  setAttribute(name, value) { this[name] = value; }
}
const hitCue = (patch = {}) => ({ kind: 'hit', t: 1000, entity: 2, damage: 123, eventId: 'fixture:1', segment: 0, facts: { s: 1, t: 2, sk: 'pc', tk: 'mob', ty: 0, skl: 0 }, ...patch });

// PLAN V1-V4 / R8: asserted outright, not ratcheted. A frame builds nothing and writes only what changed:
// one transform and one opacity per number (and a backdrop transform per critical), then one takeRecords for the layer's own writes.
export async function logNumbers(meter) {
  class Observer { observe() {} disconnect() {} takeRecords() { return []; } }
  const log = new Node(), queue = [], images = [];
  let time = 1000;
  const scene = numberHost({ autoLoad: true });
  meter.exempt(scene.gpu.gl);
  const doc = { createElement: tag => { if (tag === 'canvas') return scene.element(tag); const node = new Node(); if (tag === 'img') images.push(node); return node; },
    defaultView: { MutationObserver: Observer }, documentElement: new Node(), body: new Node() };
  meter.watchHost({ document: doc });
  meter.watchCall(Observer.prototype, 'takeRecords', 'MutationObserver.takeRecords', 'array');
  for (const node of [log, doc.documentElement, doc.body]) meter.watchElement(node);
  const view = createDamageFxView({ document: doc, now: () => time, requestFrame: callback => queue.push(callback), logLayer: () => log, eyeLayer: () => null,
    layers: () => ({ log: true, eye: false }), observeResize: () => () => {}, project: () => ({ x: 100, y: 200 }) });
  for (let n = 0; n < NUMBERS; n++) view.onCue(hitCue({ eventId: 'log:' + n, damage: n % 3 ? 123 : 0, facts: { s: 1, t: 2, sk: 'pc', tk: 'mob', ty: n % 5 ? 0 : 10, skl: 0 } }));
  for (const image of images) { image.naturalWidth = 8; image.naturalHeight = 13; image.onload?.(); }
  assert.equal(view.size(), NUMBERS);
  const at = ms => { time = ms; for (const callback of queue.splice(0)) meter.guard(() => callback(ms)); };
  for (let n = 0; n < 3; n++) at(1000 + n * 16);
  const worst = {};
  for (let n = 0; n < 10; n++) {
    meter.reset(); at(1100 + n * 16);
    const counts = meter.snapshot();
    for (const k of Object.keys(counts)) worst[k] = Math.max(worst[k] ?? 0, counts[k]);
  }
  assert.equal(view.size(), NUMBERS, 'numbers stayed live');
  assert.ok(log.children.every(node => typeof node.style.transform === 'string' && node.style.transform.startsWith('translate(')), 'every number really was posed');
  assert.deepEqual(Object.keys(worst).filter(k => k !== 'style.write' && k !== 'MutationObserver.takeRecords'), [],
    'no array, iterator, string builtin, dataset write, hold or typed array on a frame: ' + JSON.stringify(worst));
  const critical = Array.from({ length: NUMBERS }, (_, n) => n).filter(n => !(n % 5)).length; // their backdrop moves with the number's size: one more transform
  assert.ok(worst['style.write'] <= 2 * NUMBERS + critical, 'at most a transform and an opacity per number, and a backdrop transform per critical: ' + worst['style.write']);
  assert.equal(worst['MutationObserver.takeRecords'], 1, 'one layer, its own writes dropped once');
  meter.reset(); at(1100 + 9 * 16); // the clock has not moved: nothing changed, so nothing is written and nothing is taken
  assert.deepEqual(meter.snapshot(), {}, 'a frame in which nothing moved writes nothing and takes no records');
  assert.equal(queue.length, 1, 'and the one rAF keeps running');
}

// PLAN P1/P2: projectDamageInto writes into the caller's own answer and builds nothing, whatever it is asked about,
// and answers exactly like the old entry (projectDamage keeps its shape: sight's answer is one reused object, the old path's a new one).
export function projection(meter, h, position, held) {
  const out = { x: 0, y: 0, held: undefined }, into = (target, entity, n) => { meter.reset(); meter.guard(() => { for (let i = 0; i < n; i++) h.eye.projectDamageInto(target, entity, position); }); return meter.snapshot(); };
  assert.equal(h.eye.projectDamageInto(out, 20, position), out, 'the answer is the caller\'s own object');
  const own = out.held;
  assert.ok(own && own !== held, 'the first answer issues the number\'s own hold');
  assert.deepEqual(into(out, 20, 1000), {}, 'a monster: 1000 calls build no closure, array, iterator or hold, and add nothing to the WeakSet');
  assert.equal(out.held, own, 'the same hold, rewritten in place (Damage.js:346: one entity object for the number\'s life)');
  const asHeld = { x: 0, y: 0, held: undefined };
  assert.equal(h.eye.projectDamageInto(asHeld, held, position), asHeld);
  assert.deepEqual(into(asHeld, held, 1000), {}, 'a held entity: nothing built either');
  assert.equal(asHeld.held, undefined, 'a held entity issues no second hold');
  assert.deepEqual(into({ x: 0, y: 0, held: undefined }, 99999, 1000), {}, 'an unknown id answers null and builds nothing');
  const asks = [[20, [0, 0, 0]], [20, [1, 2, 3]], [held, [0, 0, 0]], [held, [-1, 0.5, 2]], [10, [0, 0, 0]], [99999, [0, 0, 0]], [0, [0, 0, 0]], [-5, [0, 0, 0]], ['abc', [0, 0, 0]], [1.5, [0, 0, 0]],
    [20, [0, 0, 'x']], [20, [0, 0]], [20, null], [null, [0, 0, 0]], [{ x: 1, y: 1 }, [0, 0, 0]]];
  let answered = 0;
  for (const [entity, at] of asks) {
    const shell = h.eye.projectDamage(entity, at), mine = h.eye.projectDamageInto({ x: 0, y: 0, held: undefined }, entity, at), label = JSON.stringify([entity, at]);
    if (shell === null) { assert.equal(mine, null, label); continue; }
    answered++;
    assert.deepEqual([mine.x, mine.y], [shell.x, shell.y], label);
    assert.equal(typeof mine.held, typeof shell.held, label);
    if (shell.held) assert.deepEqual({ ...mine.held }, { ...shell.held }, label + ' hold');
  }
  assert.ok(answered >= 4, 'the table really projects some of them: ' + answered);
  const issued = h.eye.projectDamageInto({ x: 0, y: 0, held: undefined }, 20, position).held;
  assert.equal(h.eye.projectDamage(issued, position).held, undefined, 'a hold the eye issued is a hold (the WeakSet saw it)');
  const kept = h.eye.projectDamage(20, position), keptHold = kept.held;
  assert.ok(keptHold);
  assert.notEqual(h.eye.projectDamage(20, position).held, keptHold, 'the old entry still issues a new hold every call: what it handed out is never rewritten');
  assert.equal(kept.held, keptHold);
}

// PLAN 3 P1/P2, V1-V4, R8: the functions a LOG number's frame and a projection run hold no allocation but the listed ones.
export const B2_SCOPE = [
  { file: 'damage-fx-view.mjs', names: ['render', 'tick', 'schedule', 'removeAt', 'noteFont', 'damageFxPanelPoseInto', 'fitDamageFxPanelInto'] },
  { file: 'damage-fx.mjs', names: ['damageFxMotion', 'damageFxInto', 'damageFxScreenOffsetInto'] },
  { file: 'odin-eye-damage.js', names: ['projectDamageInto', 'projectAt', 'projectPointInto', 'answerSight', 'recordOf', 'actorInto', 'readCell', 'positionOf'] },
];
export const B2_ALLOWED = new Map([
  ['damage-fx-view.mjs#render#Template#1', 'the number\'s one transform string, built only when its pose changed (the CSSOM takes a string)'],
  ['odin-eye-damage.js#projectAt#ObjectLiteral#1', 'the copying entry\'s own answer (projectDamage returned a new object on the old path, and still does)'],
  ['odin-eye-damage.js#projectAt#ObjectLiteral#2', 'a number\'s one hold (Damage.js:346 keeps one entity object): made when it is first placed, rewritten in place after'],
]);
export function scopeContract(base) { // base: the URL of the dashboard directory
  const files = Object.fromEntries(B2_SCOPE.map(r => [r.file, readFileSync(new URL(r.file, base), 'utf8')]));
  const { findings, missing, scanned } = scanFrameAllocations({ files, roots: B2_SCOPE });
  assert.deepEqual(missing, []);
  assert.equal(scanned.length, B2_SCOPE.reduce((n, r) => n + r.names.length, 0));
  assert.deepEqual(findings.map(f => f.key).sort(byText), [...B2_ALLOWED.keys()].sort(byText), 'only the allowed sites: ' + findings.map(f => `${f.key} (${f.text})`).join('; '));
}
