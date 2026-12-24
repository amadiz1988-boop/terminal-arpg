// G8L-211 裝備 page, turning the character (user, iPhone, 12/25): from the side and from the back only two shoes were left at the top of the frame, because a hat's
// transparent layer 300px under the feet counted as part of the character. Here every step between two events is looked at, not only the picture it settles on: after the
// first picture the stage is never empty, never holds half a character, the character is always whole inside it, and the soles stand on one line in all eight directions.
// The real controller and the real paperdoll-fit.js, on a canvas that keeps the boxes drawn on it. Then each mutant (in memory) must fail an assertion.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const DASH = new URL('../ops/ro-stack/dashboard/', import.meta.url), read = file => fs.readFileSync(new URL(file, DASH), 'utf8');
const STAGE = {width: 209, height: 179}; // the stage of a 393 wide phone
const SOLES = [5, 5, 1, -5, -2, -5, 1, 5]; // a real body stands up to 7px (10 authored) lower from the front than from the back
const layer = (idx, x, y, alpha = 255) => [idx, 0, x, y, 0, 1, 1, 0, [255, 255, 255, alpha]];
const pack = (name, sizes, layersAt) => ({status: 'ready', entry: {}, objects: [{images: sizes.map((_, i) => `${name}${i}`), sprite: {indexedCount: sizes.length, frames: sizes.map(([width, height]) => ({width, height}))},
  meta: {v: 1, groups: {stand: {d: Array.from({length: 8}, (_, dir) => ({iv: 4, f: [{a: null, l: layersAt(dir)}]}))}}}}]});
const PACKS = {
  body: pack('body', [[40, 60]], dir => [layer(0, 0, SOLES[dir] - 30)]),
  hair: pack('hair', [[28, 24]], dir => [layer(0, 0, SOLES[dir] - 68)]),
  // A clown nose: only seen from the front; from the side and the back its picture is parked under the feet with alpha 0.
  1649: pack('nose', [[6, 6]], dir => [dir > 1 && dir < 7 ? layer(0, 0, 300, 0) : layer(0, 0, -66)]),
  // A wide pair of wings: narrower from the side.
  1638: pack('wings', [[90, 20], [30, 26]], dir => [layer(dir % 4 === 2 ? 1 : 0, 0, -88)]),
};
const root = {schema: 'ro-appearance-root-v2', jobMap: {1: 'swordman'}, hairMap: {M: {2: 1}, F: {2: 1}}, shards: {jobsex: {'swordman-female': 'js'}, hair: [['hair', 1, 6]], head: [['head', 1600, 1700]]},
  profile: {id: 'rbl-compat-1', msPerTick: 25, order: ['headBack', 'robe:B', 'body', 'hair', 'headMid', 'headTop', 'headBottom', 'robe:F', 'weapon', 'shield']}};
const lookApi = {lookAsset: (kind, value) => ({found: true, valid: true, spriteId: kind === 'sex' ? 0 : value, assetKind: kind})};
const LOOK = {job: 1, hair: 2, weapon: 0, shield: 0, headBottom: 1649, headTop: 0, headMid: 0, hairColor: 0, clothesColor: 0, robe: 0, sex: 0, body: 0};

function stage() {
  let at = [0, 0, 1, 1, 1], drawn = []; const kept = [];
  const ctx = {save: () => kept.push([...at]), restore: () => { at = kept.pop(); }, rotate() {}, clearRect() { drawn = []; },
    translate(x, y) { at[0] += x * at[2]; at[1] += y * at[3]; }, scale(x, y) { at[2] *= x; at[3] *= y; }, set globalAlpha(v) { at[4] = v; },
    drawImage(name, x, y) { if (!at[4]) return; const [, w, h] = SIZE[name], edges = [at[0] + x * at[2], at[0] + (x + w) * at[2]]; drawn.push({name, left: Math.min(...edges), right: Math.max(...edges), top: at[1] + y * at[3], bottom: at[1] + (y + h) * at[3]}); }};
  const canvas = {...STAGE, clientWidth: STAGE.width, clientHeight: STAGE.height, dataset: {}, getContext: () => ctx};
  return {canvas, seen: () => drawn};
}
const SIZE = Object.fromEntries(Object.values(PACKS).flatMap(({objects: [o]}) => o.images.map((name, i) => [name, [name, o.sprite.frames[i].width, o.sprite.frames[i].height]])));

// As the real loader: a view belongs to one direction, is announced one by one, and every need of a request takes a few turns even when its file is already here.
function fakeLoader() {
  let tell, live = 0; const views = new Map();
  return {snapshot: () => ({root}), release() { live++; views.clear(); }, subscribe(changed) { tell = changed; return () => {}; }, peek: need => views.get(JSON.stringify(need)),
    async request(consumer, needs, generation) {
      const mine = ++live; views.clear();
      for (const need of needs) {
        for (let i = 0; i < 3; i++) await null;
        if (mine !== live) return;
        views.set(JSON.stringify(need), PACKS[need.kind] ?? PACKS[need.id]); tell({consumer, generation, key: '', value: null});
      }
    }};
}

async function checks(swap = {}) {
  const text = file => (swap[file] ?? (body => body))(read(file)), module = {exports: {}};
  new Function('module', text('paperdoll-fit.js'))(module);
  const code = text('appearance-paperdoll.mjs').replace(/from '\.\/([^']+)'/g, (_, file) => `from '${new URL(file, DASH).href}'`);
  const {createAppearancePaperdoll} = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  globalThis.matchMedia = () => ({matches: true});
  const {canvas, seen} = stage(), raf = new Map(); let id = 0, now = 0, started = false, looked = 0, feet = null, bad = [];
  const doll = createAppearancePaperdoll({loader: fakeLoader(), lookApi, canvas, fit: module.exports, turn: true, requestFrame: cb => { raf.set(++id, cb); return id; }, cancelFrame: n => raf.delete(n)});
  const look = {...LOOK}; let hats = 1;
  const inspect = why => {
    const drawn = seen(), body = drawn.find(d => d.name === 'body0'), hair = drawn.find(d => d.name === 'hair0'); started ||= Boolean(body && hair);
    if (!started) return;
    looked++;
    if (!drawn.length) return void bad.push(`${why}: empty`);
    if (!body || !hair) return void bad.push(`${why}: half a character`);
    for (const d of drawn) if (d.left < -1 || d.right > STAGE.width + 1 || d.top < -1 || d.bottom > STAGE.height + 1) bad.push(`${why}: ${d.name} outside ${JSON.stringify(d)}`);
    feet ??= body.bottom;
    if (Math.abs(body.bottom - feet) > 1) bad.push(`${why}: soles at ${body.bottom}, not ${feet}`);
    if (body.bottom - body.top < 60) bad.push(`${why}: the character shrank to ${body.bottom - body.top}`);
  };
  // `steps` microtasks, a look after each one, then a drawn frame.
  const run = async (why, steps) => { for (let i = 0; i < steps; i++) { await null; inspect(why); } now += 16; const due = [...raf.values()]; raf.clear(); for (const cb of due) cb(now); inspect(why); };
  const settle = async why => { for (let i = 0; i < 6; i++) await run(why, 12); };
  await doll.setVisible(true); void doll.update({look, dir: 0}); await settle('open'); assert.ok(started, 'the first picture is there');
  const eight = [];
  for (const [name, steps] of [['slow', 40], ['quick', 9], ['a tap before the last one is ready', 2], ['drag, one direction a frame', 1]])
    for (let i = 1; i <= 17; i++) { const dir = (name === 'quick' ? 80 - i : i) % 8; void doll.update({look, dir}); await run(`${name}, direction ${dir}`, steps); if (name === 'slow') eight[dir] = seen().find(d => d.name === 'body0'); }
  await settle('after the drag');
  assert.equal(new Set(eight.map(b => Math.round(b.bottom))).size, 1, `soles on one line: ${eight.map(b => b.bottom)}`); assert.equal(new Set(eight.map(b => (b.bottom - b.top).toFixed(3))).size, 1, 'one size in all eight directions');
  void doll.update({showEquipment: false}); await settle('外觀 off'); assert.ok(!seen().some(d => d.name.startsWith('nose')));
  for (let dir = 0; dir < 8; dir++) { void doll.update({dir}); await run(`外觀 off, direction ${dir}`, 9); }
  void doll.update({showEquipment: true}); await settle('外觀 on');
  // Another hat (穿上／換上): the old picture stays until the new one is whole; the size may change with the hat, the floor line may not jump away.
  feet = null; const worn = {...look, headTop: 1638}; void doll.update({look: worn, dir: 3}); await run('another hat, on its way', 2);
  assert.ok(!seen().some(d => d.name.startsWith('wings')) || seen().some(d => d.name === 'hair0')); feet = null; for (let i = 0; i < 12 && !seen().some(d => d.name.startsWith('wings')); i++) { feet = null; await run('another hat', 6); }
  assert.ok(seen().some(d => d.name.startsWith('wings')), 'the new hat is drawn'); feet = null;
  for (let i = 0; i < 9; i++) { void doll.update({look: worn, dir: i % 8}); await run(`the new hat, direction ${i % 8}`, 9); hats++; }
  // 服飾 and back, or another page and back: the stage is hidden (nothing to see), then it starts again with a whole character.
  void doll.setVisible(false); await null; assert.equal(seen().length, 0, 'nothing stays behind on a hidden stage'); started = false; void doll.setVisible(true); await settle('back on the page'); assert.ok(started);
  doll.destroy();
  assert.ok(looked > 400 && hats > 8, `${looked} steps looked at`); assert.deepEqual([...new Set(bad)].slice(0, 6), [], `${bad.length} bad steps of ${looked}`);
}

test('every step of a turn shows the whole character on one floor line', () => checks());

const MUTANTS = [
  ['a transparent layer takes room', 'appearance-paperdoll.mjs', 'if (c && c.color[3] !== 0) growBounds', 'if (c) growBounds'],
  ['the stage is wiped at every turn', 'appearance-paperdoll.mjs', 'plan = []; bounds = null; pending = true;', 'plan = []; bounds = null; clear(); pending = true;'],
  ['parts are shown as they come in', 'appearance-paperdoll.mjs', 'const waiting = () => pending && painted;', 'const waiting = () => false;'],
  ['each direction has its own size', 'appearance-paperdoll.mjs', '(turn ? measureTurnBounds : measureAppearanceBounds)', '(measureAppearanceBounds)'],
  ['the soles follow the drawing', 'appearance-paperdoll.mjs', '- Math.round((bounds.feet?.[state.dir] ?? 0) * layout.scale)', ''],
  ['a hidden stage keeps the last picture', 'appearance-paperdoll.mjs', "generation++; loader.release('paperdoll'); plan=[];bounds=null;clear();", "generation++; loader.release('paperdoll'); plan=[];bounds=null;"],
  ['a wide hat halves the character', 'paperdoll-fit.js', "phone === 'turn' ? TURN_SCALES : PHONE_SCALES", 'PHONE_SCALES.slice(0, 1)'],
];
for (const [name, file, from, to] of MUTANTS) test(`mutant killed: ${name}`, () => {
  assert.equal(read(file).split(from).length, 2, `mutation anchor: ${from}`);
  return assert.rejects(() => checks({[file]: body => body.replace(from, () => to)}), assert.AssertionError);
});
