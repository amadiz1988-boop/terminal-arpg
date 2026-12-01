// G8L-211 S16-B in a real browser: the shipped page (index.html, app.js, the eye, the sight link) against a stand-in for Native's sight push
// (no rathena). PLAN §4.4: opt.body freeze tints and stops the body; sc 19 + act (ty 0, damage 0) plays the guard; on:0 stops it; emo;
// in.lv 99 and 98; in.virtue tints on entry (READY:679); T1 after the close. Every wait is a condition with an upper bound that fails by name.
// Load reruns: ODIN_SIGHT_CPU=4 slows the page's CPU (lesson 11/05 #579). Screenshots: ODIN_STATE_SHOT=<dir> (390x844, safe area 59 / 34).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { after, test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { closeSharedBrowser, mob, openSightPage } from './lib/odin-sight-browser.mjs';

after(closeSharedBrowser);
const FREEZE = [0, 102, 204], FREEZE_GRAY = [0, 51, 102], WHITE = [255, 255, 255], GRAY = [128, 128, 128], SPIRITS = [255, 191, 191];

function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) { crc ^= byte; for (let i = 0; i < 8; i++) crc = crc >>> 1 ^ (crc & 1 ? 0xEDB88320 : 0); }
  return ~crc >>> 0;
}
// An 80x40 atlas: stand frame 0 is white, frame 1 gray, so a still body shows one colour and a playing one both.
function atlasPng() {
  const width = 80, height = 40, chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = y * (width * 4 + 1) + 1 + x * 4, v = x < 40 ? 255 : 128;
    raw[o] = raw[o + 1] = raw[o + 2] = v; raw[o + 3] = 255;
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const STAND = [[0, 0, 40, 40, 20, 40], [40, 0, 40, 40, 20, 40]];
const MANIFEST = { monsters: { 1002: { file: 'state-test.png', actions: Object.fromEntries(['stand', 'move', 'attack', 'hurt', 'die'].map(name => [name, { rects: Array(8).fill(STAND), delayMs: Array(8).fill(100) }])) } } };

// standIn: a held effect the engine placed none of (its asset is not in the pack) gets a stand-in token, as an engine with the asset would give;
// its stop is recorded and not passed on. Only the release cases use it; the colour case sees the engine's own counts.
async function openStatePage({ standIn = false } = {}) {
  const s = await openSightPage({ countWork: true, viewport: { width: 390, height: 844 } });
  await s.page.route('**/ro/client/monster-actions/**', route => route.request().url().endsWith('manifest.json')
    ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MANIFEST) })
    : route.fulfill({ status: 200, contentType: 'image/png', body: atlasPng() }));
  // A notched phone: safe area 59 / 34, the way the lobby checks put it (scripts/lib/lobby-nav-glass-check.mjs:30).
  const insets = { top: 59, bottom: 34, left: 0, right: 0 };
  await s.page.route('**/*.css', async route => {
    const response = await route.fetch();
    route.fulfill({ response, body: (await response.text()).replace(/env\(safe-area-inset-(top|bottom|left|right)(?:\s*,[^)]*)?\)/g, (_m, side) => `${insets[side]}px`) });
  });
  await s.enter({});
  // What the lane hands the eye: effect / stop as the eye answers them (the eye controller is app.js's own, odinDamageView).
  await s.evaluate(([standIn]) => {
    const eye = odinDamageView, effect = eye.effect, stop = eye.stop;
    let fake = 0;
    globalThis.__fx = [];
    eye.effect = (...args) => {
      let r = effect(...args);
      if (standIn && typeof r === 'object' && r.count === 0) r = { count: 1, token: -(++fake) };
      __fx.push({ op: 'effect', id: args[0], entity: args[1], last: args[4] ?? null, count: typeof r === 'object' ? r.count : r, token: r?.token ?? null });
      return r;
    };
    eye.stop = token => { __fx.push({ op: 'stop', token }); return token < 0 ? 1 : stop(token); };
  }, [standIn]);
  return s;
}
const cueOf = (s, id) => s.evaluate(n => {
  const entity = globalThis.roOdinSight.view(performance.now())?.entities.find(e => e.id === n);
  const c = entity?.cue;
  return c ? { lv: c.state.lv, tint: c.tint, alpha: c.alpha, visible: c.visible, play: c.pose?.play ?? null, aura: c.state.aura, guards: [...c.state.guards], held: Object.keys(c.held ?? {}) } : null;
}, id);
const fx = s => s.evaluate(() => globalThis.__fx);
// The colours on the eye's world canvas right now (rgb triples present, exact).
const colours = (s, wanted) => s.evaluate(list => {
  const canvas = document.querySelector('.odin-eye-under');
  if (!canvas || canvas.hidden || !canvas.width) return [];
  const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data, seen = new Set();
  for (let i = 0; i < data.length; i += 4) for (const [n, c] of list.entries()) if (data[i] === c[0] && data[i + 1] === c[1] && data[i + 2] === c[2] && data[i + 3] === 255) seen.add(n);
  return [...seen].map(n => list[n]);
}, wanted);
const has = (list, c) => list.some(x => x.join() === c.join());
const eyeFrames = async s => (await s.eyeState()).frames;
const ev = (id, rest) => ({ e: 'opt', id, at: Date.now(), body: 0, health: 0, effect: 0, ...rest });
async function shot(s, name) {
  const dir = process.env.ODIN_STATE_SHOT;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  const head = (() => { try { return execFileSync('git', ['rev-parse', '--short=9', 'HEAD']).toString().trim(); } catch { return '?'; } })();
  await s.evaluate(([label]) => {
    let tag = document.getElementById('__stateShotTag');
    if (!tag) { tag = document.createElement('div'); tag.id = '__stateShotTag'; document.body.append(tag); }
    Object.assign(tag.style, { position: 'fixed', right: '2px', bottom: '36px', font: '10px monospace', color: '#fff', background: 'rgba(0,0,0,.6)', zIndex: 99999, padding: '1px 3px' });
    tag.textContent = label;
  }, [`head ${head} base c55d74489`]);
  await s.page.screenshot({ path: `${dir}/${name}.png` });
}

test('state colours, freeze, guard, emotion and the 99 aura on the shipped page; closing leaves no frame work (T1)', { timeout: 240000 }, async () => {
  const s = await openStatePage();
  try {
    const at = Date.now();
    await s.openEye([
      { ...mob(30, 11), at }, { ...mob(31, 12), at, lv: 99 }, { ...mob(32, 9), at, lv: 98 }, { ...mob(33, 13), at, virtue: 8 },
    ]);
    // in.virtue: the entity is tinted in the very view that first holds it
    const first = await s.until('entity 33 in view', () => cueOf(s, 33));
    assert.equal(first.tint, `rgb(${SPIRITS.join(',')})`, 'tinted on entry (EntityState.js:129-132, Entity.js:756)');
    await s.until('the virtue colour on the canvas', async () => has(await colours(s, [SPIRITS]), SPIRITS));
    // in.lv 99 / 98: EF_LEVEL99_3 asked for 31 only, persistent
    await s.until('aura asked for 31', async () => (await fx(s)).some(c => c.op === 'effect' && c.id === 202 && c.entity === 31));
    const auras = (await fx(s)).filter(c => c.id === 202);
    assert.deepEqual(auras.map(c => [c.entity, c.last]), [[31, { persistent: true }]], '99 holds the aura, 98 does not (EntityAura.js:66)');
    assert.equal((await cueOf(s, 32)).aura, false);
    // the own level is the state push's (the page shows Lv 10), not the base self's in.lv 1 (PLAN 1.12; Main.js:334)
    assert.equal((await cueOf(s, 20)).lv, 10, 'self level from the character state');
    // before the freeze the monster plays both stand frames
    await s.until('30 plays white and gray', async () => {
      globalThis.__seen30 ??= new Set();
      for (const c of await colours(s, [WHITE, GRAY])) globalThis.__seen30.add(c.join());
      return globalThis.__seen30.size === 2;
    });
    await shot(s, 'state-before');
    // opt.body freeze: blue, and the body stays on frame 0
    s.ev(2, ev(30, { body: 2 }));
    await s.until('30 frozen', async () => (await cueOf(s, 30))?.tint === `rgb(${FREEZE.join(',')})`);
    assert.equal((await cueOf(s, 30)).play, false, 'FREEZE2 play:false');
    const samples = [];
    for (let n = 0; n < 4; n++) {
      const from = await eyeFrames(s);
      await s.until(`12 eye frames (${n})`, async () => (await eyeFrames(s)) >= from + 12);
      samples.push(await colours(s, [FREEZE, FREEZE_GRAY]));
    }
    assert.ok(samples.every(list => has(list, FREEZE) && !has(list, FREEZE_GRAY)), `frozen on frame 0 in every sample: ${JSON.stringify(samples)}`);
    await shot(s, 'state-freeze');
    // sc 19 + act (ty 0, damage 0): guard 336 on the target
    s.ev(3, { e: 'sc', id: 30, at: Date.now(), type: 19, on: 1 }, { e: 'act', s: 31, t: 30, at: Date.now(), amo: 400, dmo: 300, dmg: 0, dmg2: 0, div: 1, ty: 0 });
    await s.until('guard 336 on 30', async () => (await fx(s)).some(c => c.op === 'effect' && c.id === 336 && c.entity === 30));
    const guard = (await fx(s)).find(c => c.id === 336);
    assert.ok(guard.count >= 1, `the guard was placed (${guard.count} instances)`);
    await shot(s, 'state-guard');
    // on:0, then the same hit: no second guard. The emotion after it marks that both were applied.
    const before4 = await s.evaluate(() => globalThis.roOdinSight.states());
    s.ev(4, { e: 'sc', id: 30, at: Date.now(), type: 19, on: 0 }, { e: 'act', s: 31, t: 30, at: Date.now(), amo: 400, dmo: 300, dmg: 0, dmg2: 0, div: 1, ty: 0 }, { e: 'emo', id: 30, at: Date.now(), emo: 3 });
    await s.until('on:0, act and emo applied', async () => (await s.evaluate(() => globalThis.roOdinSight.states()))?.applied >= before4.applied + 3);
    assert.equal((await s.evaluate(() => globalThis.roOdinSight.states())).skipped['asset-missing'], (before4.skipped['asset-missing'] ?? 0) + 1, 'the emotion is skipped: no sprite yet');
    assert.deepEqual((await cueOf(s, 30)).guards, [], 'on:0 removed Kyrie');
    assert.equal((await fx(s)).filter(c => c.id === 336).length, 1, 'no guard after on:0');
    assert.equal((await fx(s)).filter(c => c.op === 'effect' && c.id !== 336 && c.id !== 202).length, 0, 'the emotion asks no effect: no sprite yet (asset-missing)');
    // Sight on 31: effect 22 asked held to the end of time (addStateEffect has no endTick). This engine draws none of 22's rows (a shadowTexture
    // row with no file, an SPR spriteName row: missing-asset), so nothing is held and the bit clearing has nothing to stop; the node test
    // (test-g211-odin-state-draw.mjs) covers the stop with a placing eye. Here: the ask, and the honest count.
    const states = () => s.evaluate(() => globalThis.roOdinSight.states());
    const unplaced = (await states()).unplaced;
    s.ev(5, ev(31, { effect: 1 }));
    await s.until('Sight 22 on 31', async () => (await fx(s)).some(c => c.op === 'effect' && c.id === 22 && c.entity === 31));
    const sight = (await fx(s)).find(c => c.id === 22);
    assert.deepEqual([sight.last, sight.count], [{ until: Number.MAX_SAFE_INTEGER }, 0], 'asked open-ended; this engine places none of its rows');
    assert.equal((await states()).unplaced, unplaced + 1, 'counted as unplaced, not as held');
    const stopsBefore = (await fx(s)).filter(c => c.op === 'stop').length, applied5 = (await states()).applied;
    s.ev(6, ev(31, { effect: 0 }));
    await s.until('Sight clear applied', async () => (await states()).applied > applied5);
    assert.equal((await fx(s)).filter(c => c.op === 'stop').length, stopsBefore, 'no token: nothing to stop');
    // thaw: colour back, both frames again
    s.ev(7, ev(30, { body: 0 }));
    await s.until('30 thawed', async () => (await cueOf(s, 30))?.tint === null);
    await s.until('30 plays again', async () => {
      globalThis.__seen30b ??= new Set();
      for (const c of await colours(s, [WHITE, GRAY])) globalThis.__seen30b.add(c.join());
      return globalThis.__seen30b.size === 2;
    });
    assert.deepEqual(s.errors, []);
    // T1: close. The 0.9 s close finishes, then no eye rAF, no lane tick, no state work, nothing placed, the canvases hidden.
    await s.click();
    await s.until('close finished', async () => (await s.eyeState()).phase === 'closed');
    await shot(s, 'state-closed');
    const stopped = await s.probe();
    assert.equal(stopped.eyeLive, 0);
    assert.equal(await s.evaluate(() => globalThis.roOdinSight.states()), null, 'the lane and its states are gone');
    await s.until('other frames pass', async () => {
      await s.evaluate(() => { globalThis.__otherLoop ??= (function loop() { requestAnimationFrame(loop); })(); });
      return (await s.probe()).otherCalls >= stopped.otherCalls + 30;
    });
    const later = await s.probe();
    assert.equal(later.eyeCalls, stopped.eyeCalls, 'no eye rAF callback after the close');
    assert.equal(later.frameTicks, stopped.frameTicks, 'no lane tick');
    assert.deepEqual(later.work.frame, stopped.work.frame, 'no frame-scoped work at all');
    assert.equal((await s.evaluate(() => odinDamageView.fxStats())).active, 0, 'no effect instance left');
    assert.equal(await s.evaluate(() => document.querySelector('.odin-eye-under')?.hidden ?? true), true);
    assert.deepEqual(s.errors, []);
  } finally {
    await s.close();
  }
});

// What the lane holds ends with it (MapRenderer.js:240 frees with the map): Native shutting the eye (the session closes, the page eye may stay)
// and the page closing the eye. The real pack has no drawable held effect yet (22 / 33 / 202 place 0), so a stand-in token stands for one.
for (const [name, end] of [
  ['Native turns the eye off', s => s.eye(false)],
  ['the page closes the eye', s => s.click()],
]) test(`held effects end with the lane: ${name}`, { timeout: 240000 }, async () => {
  const s = await openStatePage({ standIn: true });
  try {
    await s.openEye([{ ...mob(31, 12), at: Date.now(), lv: 99 }]);
    await s.until('aura held for 31', async () => (await fx(s)).some(c => c.op === 'effect' && c.id === 202 && c.token !== null));
    const token = (await fx(s)).find(c => c.id === 202).token;
    await end(s);
    await s.until(`aura token ${token} stopped`, async () => (await fx(s)).some(c => c.op === 'stop' && c.token === token));
    assert.equal((await fx(s)).filter(c => c.op === 'stop' && c.token === token).length, 1, 'stopped once');
    assert.deepEqual(s.errors, []);
  } finally {
    await s.close();
  }
});
