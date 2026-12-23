// G8L-211 odin-eye-text: one capture pass reads up to 120 glyphs over several frames (<= 40 rect reads per frame).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SRC = readFileSync(new URL('../ops/ro-stack/dashboard/odin-eye-text.js', import.meta.url), 'utf8');
export function load(src = SRC) { const root = {}; vm.runInNewContext(src, { globalThis: root }); return root.roOdinEyeText; }

function rig(create, { rows = 4, chars = 78 } = {}) {
  const rect = { left: 0, right: 8, top: 0, bottom: 10, width: 8 };
  const kids = [], reads = { n: 0, rows: 0 };
  for (let r = 0; r < rows; r++) {
    const node = { nodeValue: '戰'.repeat(chars), parentElement: null };
    kids.push({ node, contains: n => n === node, getBoundingClientRect: () => { reads.rows++; return { left: 0, right: 100, top: r * 10, bottom: r * 10 + 10 }; } });
  }
  const log = { children: kids, getBoundingClientRect: () => ({ left: 0, top: 0 }), addEventListener() {} };
  const range = { setStart() {}, setEnd() {}, getBoundingClientRect: () => { reads.n++; return rect; } };
  const doc = { createRange: () => range, createElement: () => ({}), createTreeWalker: () => { const q = kids.map(k => k.node); return { nextNode: () => q.shift() ?? null }; } };
  const st = { opened: true, taken: [], flyers: [], field: { beams: [{ x: 4, y: 20, I: 1 }], S: () => -1 } }; // S < 0: nothing is taken, only read
  const eye = create({ doc, log, st, dir: { x: 1, y: 0 }, normal: { x: 0, y: 1 }, sm: x => x });
  eye.measureRows();
  return { eye, st, reads, log, kids };
}
// frames at 16 ms; returns reads per frame
function frames(h, n, t0 = 0) {
  const out = [];
  for (let i = 0; i < n; i++) { const before = h.reads.n; h.eye.grab(t0 + i * 16); out.push(h.reads.n - before); }
  return out;
}

test('a pass reads 120 glyphs over 3 frames, at most 40 a frame, then waits >= 100 ms', () => {
  const h = rig(load().create), per = frames(h, 6);
  assert.deepEqual(per.slice(0, 3), [40, 40, 40]);
  assert.equal(per.slice(0, 3).reduce((a, b) => a + b), 120);
  assert.deepEqual(per.slice(3, 6), [0, 0, 0], 'pass over: idle until EVERY_MS (48 ms < 100 ms)');
  assert.ok(Math.max(...frames(h, 20, 96)) <= 40);
});

test('closing the eye stops a pass in flight and the next pass starts over', () => {
  const h = rig(load().create);
  assert.deepEqual(frames(h, 2), [40, 40]);
  h.st.opened = false;
  assert.deepEqual(frames(h, 3, 32), [0, 0, 0]);
  h.st.opened = true;
  assert.deepEqual(frames(h, 4, 200), [40, 40, 40, 0], 'full 120 again, cursor was dropped');
});

test('scroll / content change (measureRows) restarts the pass', () => {
  const h = rig(load().create);
  assert.deepEqual(frames(h, 2), [40, 40]);
  h.eye.measureRows(); // what onScroll / onRows / ResizeObserver call
  assert.deepEqual(frames(h, 2, 32), [0, 0], 'dropped; the 100 ms throttle still holds');
  assert.deepEqual(frames(h, 4, 200), [40, 40, 40, 0], 'restarted from 0: exactly one fresh 120-read pass');
});

// g211-fps-main: a batch of combat rows moved every row twice (append + scroll) and each time all of up to 220 rows were measured; the eye that is fully open captures nothing.
const lazily = h => {
  h.st.field.beams[0].I = 0; for (let i = 0; i < 5; i++) { h.eye.measureRows(); h.eye.measureRows(); frames(h, 2, i * 200); }
  assert.equal(h.reads.rows, 0, 'no beam is pulsing: nothing to capture, nothing measured');
  h.st.field.beams[0].I = 1; frames(h, 8, 2000); assert.equal(h.reads.rows, 4, 'the pass that captures measures each of the four rows once');
  frames(h, 8, 2400); assert.equal(h.reads.rows, 4, 'nothing moved since'); h.eye.measureRows(); frames(h, 8, 2800); assert.equal(h.reads.rows, 8, 'moved: measured again');
};
test('rows are measured by the pass that needs them, once per move', () => lazily(rig(load().create)));

test('a taken-full state ends the pass', () => {
  const h = rig(load().create);
  frames(h, 1);
  h.st.taken.length = 16;
  assert.deepEqual(frames(h, 2, 16), [0, 0]);
});

test('mutants are killed', () => {
  const mutants = [
    ['no cursor reset on gen', 'if (pass && pass.gen !== gen) pass = null;', ''],
    ['per-frame cap removed', 'if (frameReads >= READS) return;', ''],
    ['pass cap 600', 'PASS_READS = 120', 'PASS_READS = 600'],
    ['pass cap 40', 'PASS_READS = 120', 'PASS_READS = 40'],
    ['close keeps pass', 'if (!st.opened || !f || !log.getBoundingClientRect || !doc.createRange) { pass = null; return; }', 'if (!st.opened || !f || !log.getBoundingClientRect || !doc.createRange) return;'],
    ['measureRows keeps gen', 'moved = true; gen++; }', 'moved = true; }'],
    ['measured at each move', 'moved = true; gen++; }', 'moved = true; gen++; measure(); }'],
    ['measured once for good', 'if (moved) measure();', 'if (!rowCount) measure();'],
    ['measured at each pass', 'if (moved) measure();', 'measure();'],
  ];
  const suite = [
    h => { const p = frames(h, 3); assert.deepEqual(p, [40, 40, 40]); },
    h => { frames(h, 2); h.st.opened = false; frames(h, 1, 32); h.st.opened = true; assert.deepEqual(frames(h, 4, 200), [40, 40, 40, 0]); },
    h => { frames(h, 2); h.eye.measureRows(); assert.deepEqual(frames(h, 4, 200), [40, 40, 40, 0]); },
    lazily,
  ];
  for (const [name, from, to] of mutants) {
    assert.ok(SRC.includes(from), `anchor: ${name}`);
    const create = load(SRC.replace(from, to)).create;
    const survived = suite.every(s => { try { s(rig(create)); return true; } catch { return false; } });
    assert.equal(survived, false, `mutant survived: ${name}`);
  }
});
