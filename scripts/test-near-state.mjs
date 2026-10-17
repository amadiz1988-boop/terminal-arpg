// G8L-211 W-NEAR WN-1: the shared near reducer (ops/ro-stack/dashboard/near-state.js; nearby DESIGN v4 §3.1/§3.1a/§3.1b).
// The relay mirror, the server read model and the browser all run this one file, so its output shape is the contract:
// S = {u, lost, m:[[id,mobId,x,y,eng]], p:[[cid,x,y,name,fl]]}, and mergeNear(null, S) is S again (also after JSON).
// G211_NEAR_STATE_FILE=<path> loads another near-state.js (mutation runs only; the repo file is never touched).
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import vm from 'node:vm';

const file = process.env.G211_NEAR_STATE_FILE ?? new URL('../ops/ro-stack/dashboard/near-state.js', import.meta.url);
function load() {
  const warnings = [];
  const ctx = vm.createContext({console: {warn: (...args) => warnings.push(args.join(' ')), log() {}, error() {}}});
  if (existsSync(file)) vm.runInContext(readFileSync(file, 'utf8'), ctx);
  return {N: ctx.NearState, warnings};
}
function near() {
  const {N, warnings} = load();
  assert.ok(N && typeof N.mergeNear === 'function', 'near-state.js exposes globalThis.NearState.mergeNear');
  return {N, warnings};
}
const plain = value => JSON.parse(JSON.stringify(value));
const mob = (id, x = 1, y = 1, eng = 0) => [id, 1002, x, y, eng];
const pc = (cid, x = 1, y = 1, name = `p${cid}`, fl = 0) => [cid, x, y, name, fl];
// Native full (relay): {k,r:1,u}, then continuation batches.
function fullThen(N, ...ops) {
  let s = N.mergeNear(null, {k: 1, r: 1, u: 3});
  for (const op of ops) s = N.mergeNear(s, op);
  return s;
}

test('WN-1 shape: emptyNear, constants equal to the wire doc, nearDerived', () => {
  const {N} = near();
  assert.deepEqual(plain(N.emptyNear()), {u: 0, lost: 0, m: [], p: []});
  const doc = readFileSync(new URL('../docs/g211/notify-wire-protocol.md', import.meta.url), 'utf8');
  for (const name of ['NEAR_CAP', 'NEAR_BATCH_MAX_BYTES', 'NEAR_STATE_MAX_BYTES']) {
    const value = Number(new RegExp(`\`${name}\` \\| (\\d+)`).exec(doc)?.[1]);
    assert.equal(N[name], value, `${name} equals notify-wire-protocol.md`);
  }
  assert.equal(N.NEAR_CAP, 48);
  assert.equal(N.NEAR_BATCH_MAX_BYTES, 2048);
  assert.equal(N.NEAR_STATE_MAX_BYTES, 4096);
  const s = fullThen(N, {k: 2, m: [mob(5, 10, 11, 1)], p: [pc(150070, 12, 13, '旅人', 1)]});
  assert.deepEqual(plain(N.nearDerived(s)), {monsters: [{id: 5, mobId: 1002, x: 10, y: 11, engaged: true}],
    players: [{id: 150070, x: 12, y: 13, name: '旅人', flags: 1}], mapPlayerCount: 3});
  assert.deepEqual(plain(N.nearDerived(null)), {monsters: [], players: [], mapPlayerCount: 0});
  assert.deepEqual(plain(N.nearDerived(undefined)), {monsters: [], players: [], mapPlayerCount: 0});
});

test('WN-1 apply order r -> dm/dp -> m/p -> u -> lost: full at 48 with one dm and one m stays 48, lost unchanged', () => {
  const {N, warnings} = near();
  const mobs = Array.from({length: 40}, (_, i) => mob(100 + i));
  const pcs = Array.from({length: 8}, (_, i) => pc(150100 + i));
  let s = fullThen(N, {k: 2, m: mobs, p: pcs});
  assert.equal(s.m.length + s.p.length, 48);
  s = N.mergeNear(s, {k: 3, dm: [100], m: [mob(999)]});
  assert.equal(s.m.length + s.p.length, 48);
  assert.equal(s.lost, 0, 'a dm before the upsert keeps it under the cap (upsert first would drop one and count lost)');
  assert.ok(!s.m.some(t => t[0] === 100) && s.m.some(t => t[0] === 999));
  assert.deepEqual(warnings, []);
  // dm before m: an id deleted and upserted in one batch (Native never sends it, the order still defines it) stays.
  s = N.mergeNear(s, {k: 3, dm: [101], m: [mob(101, 9, 9)], dp: [150100], p: [pc(150100, 8, 8, 'x')]});
  assert.deepEqual(plain(s.m.find(t => t[0] === 101)), mob(101, 9, 9), 'delete runs before upsert');
  assert.deepEqual(plain(s.p.find(t => t[0] === 150100)), pc(150100, 8, 8, 'x'), 'delete runs before upsert (players)');
  // r clears first, then the batch applies; u and lost set after.
  s = N.mergeNear(s, {k: 4, r: 1, m: [mob(7)], u: 9, lost: 2});
  assert.deepEqual(plain(s), {u: 9, lost: 2, m: [mob(7)], p: []});
});

test('WN-1 upsert moves to the end; dm/dp remove; a 3-cell player keeps its name; lost:0 resets', () => {
  const {N} = near();
  let s = fullThen(N, {k: 2, m: [mob(1), mob(2)], p: [pc(10, 1, 1, '甲'), pc(11, 2, 2, '乙')]}, {k: 3, lost: 4});
  s = N.mergeNear(s, {k: 4, m: [mob(1, 5, 5, 1)], p: [[10, 7, 8]]});
  assert.deepEqual(plain(s.m.map(t => t[0])), [2, 1], 'upsert moves the row to the end');
  assert.deepEqual(plain(s.m.at(-1)), [1, 1002, 5, 5, 1]);
  assert.deepEqual(plain(s.p.at(-1)), [10, 7, 8, '甲', 0], '3 cells: name and flags kept from the state');
  s = N.mergeNear(s, {k: 5, dm: [2], dp: [11], lost: 0});
  assert.deepEqual(plain(s), {u: 3, lost: 0, m: [[1, 1002, 5, 5, 1]], p: [[10, 7, 8, '甲', 0]]});
  // m:[] / p:[] in a delta is no upsert, never a clear.
  assert.deepEqual(plain(N.mergeNear(s, {k: 6, m: [], p: []})), plain(s));
});

test('WN-1 contract breaks: 49th entry drops the oldest and counts lost (warn once); unknown keys / extra cells ignored; bad tuples dropped', () => {
  const {N, warnings} = near();
  const pcs = Array.from({length: 48}, (_, i) => pc(150200 + i));
  let s = fullThen(N, {k: 2, p: pcs});
  s = N.mergeNear(s, {k: 3, m: [mob(1)]});
  assert.equal(s.m.length + s.p.length, 48);
  assert.equal(s.lost, 1, 'the dropped entry is counted');
  assert.ok(!s.p.some(t => t[0] === 150200), 'the least recently updated entry is dropped');
  assert.ok(s.m.some(t => t[0] === 1), 'the new entry stays');
  s = N.mergeNear(s, {k: 4, m: [mob(2)]});
  assert.equal(warnings.filter(w => w.includes('NEAR_OVER_CAP')).length, 1, `warn once: ${warnings}`);
  s = N.mergeNear(s, {k: 5, zz: 1, m: [[3, 1002, 4, 4, 0, 'extra', 9]], p: [[150300, 1, 2, '丙', 0, 77]]});
  assert.ok(N.isCanonicalNear(s), 'extra cells are not stored');
  assert.deepEqual(plain(s.m.find(t => t[0] === 3)), [3, 1002, 4, 4, 0]);
  assert.deepEqual(plain(s.p.find(t => t[0] === 150300)), [150300, 1, 2, '丙', 0]);
  assert.ok(!Object.hasOwn(s, 'zz') && !Object.hasOwn(s, 'k') && !Object.hasOwn(s, 'r'));
  const before = plain(s);
  s = N.mergeNear(s, {k: 6, m: [[4, 1002, 1], ['x', 1002, 1, 1, 0], [5, 1002, 1, 1, 2]], p: [[150301, 1], [150302, 'a', 1]]});
  assert.deepEqual(plain(s), before, 'short / mistyped tuples are dropped');
  assert.ok(warnings.some(w => w.includes('NEAR_BAD_TUPLE')));
});

test('WN-1 over the cap drop order: untouched before touched; not engaged monsters, then players, then engaged monsters (wire doc)', () => {
  const {N} = near();
  // 1 engaged monster (oldest) + 47 players, then a new monster: the oldest player goes, the engaged monster stays.
  let s = fullThen(N, {k: 2, m: [mob(1, 1, 1, 1)], p: Array.from({length: 47}, (_, i) => pc(150500 + i))});
  s = N.mergeNear(s, {k: 3, m: [mob(2)]});
  assert.equal(s.m.length + s.p.length, 48);
  assert.equal(s.lost, 1);
  assert.ok(s.m.some(t => t[0] === 1 && t[4] === 1), 'the engaged monster (oldest row) is kept');
  assert.ok(!s.p.some(t => t[0] === 150500), 'the oldest player is dropped instead');
  // A not engaged monster goes before any player, even when it is newer than the players.
  s = fullThen(N, {k: 2, p: Array.from({length: 47}, (_, i) => pc(150600 + i))}, {k: 3, m: [mob(3)]});
  s = N.mergeNear(s, {k: 4, p: [pc(150700)]});
  assert.ok(!s.m.some(t => t[0] === 3), 'the not engaged monster is dropped first');
  assert.equal(s.p.length, 48);
  assert.equal(s.lost, 1);
  // Only engaged monsters: untouched oldest goes, the row this op touched stays.
  s = fullThen(N, {k: 2, m: Array.from({length: 48}, (_, i) => mob(200 + i, 1, 1, 1))});
  s = N.mergeNear(s, {k: 3, m: [mob(300, 1, 1, 1)]});
  assert.ok(!s.m.some(t => t[0] === 200) && s.m.some(t => t[0] === 300), 'oldest engaged monster dropped, new one stays');
  assert.equal(s.lost, 1);
});

test('WN-1 a 3-cell player without a known name is stored as [cid,x,y,"",0] and warned once', () => {
  const {N, warnings} = near();
  let s = fullThen(N, {k: 2, p: [[150400, 5, 6]]});
  assert.deepEqual(plain(s.p), [[150400, 5, 6, '', 0]]);
  s = N.mergeNear(s, {k: 3, p: [[150401, 5, 6]]});
  assert.equal(warnings.filter(w => w.includes('NEAR_NAME_MISSING')).length, 1, `${warnings}`);
  assert.ok(N.isCanonicalNear(s));
});

// §3.1b, one case per row. Full rows go through mergeNear(null, near) (project()/relay full); delta rows through mergeNear(prev, near).
test('WN-1 §3.1b rows: full S / full m:[] / full without near / full null / delta without near / delta m:[] / delta r:1 / delta null', () => {
  const {N, warnings} = near();
  const S = fullThen(N, {k: 2, m: [mob(1), mob(2)], p: [pc(10, 1, 1, '甲')]});
  assert.deepEqual(plain(N.mergeNear(null, S)), plain(S), 'SSE full carrying S: = S');
  assert.deepEqual(plain(N.mergeNear(null, {...plain(S), m: []})), {...plain(S), m: []}, 'full m:[]: monsters cleared');
  assert.deepEqual(plain(N.mergeNear(null, undefined)), plain(N.emptyNear()), 'full without near: cleared');
  // Also over a non-empty prev (relay mergeFields reaches it with an explicit near:undefined): cleared, never kept.
  assert.deepEqual(plain(N.mergeNear(S, undefined)), plain(N.emptyNear()), 'undefined op over a non-empty state: cleared');
  assert.deepEqual(warnings, [], 'an absent near is no warning');
  assert.deepEqual(plain(N.mergeNear(null, null)), plain(N.emptyNear()), 'full near:null: cleared');
  assert.ok(warnings.some(w => w.includes('NEAR_NOT_OBJECT')), 'null is warned');
  // A delta without near never calls mergeNear (project/relay skip it); the state is unchanged.
  assert.deepEqual(plain(N.mergeNear(S, {k: 3, m: []})), plain(S), 'delta m:[]: no clear');
  assert.deepEqual(plain(N.mergeNear(S, {k: 3, r: 1, m: [mob(9)]})), {u: 0, lost: 0, m: [mob(9)], p: []}, 'delta r:1: clear then apply');
  assert.deepEqual(plain(N.mergeNear(S, null)), plain(N.emptyNear()), 'delta near:null: cleared');
  assert.deepEqual(plain(N.mergeNear(S, [1, 2])), plain(N.emptyNear()), 'delta near not an object: cleared');
  assert.deepEqual(plain(S), plain(fullThen(N, {k: 2, m: [mob(1), mob(2)], p: [pc(10, 1, 1, '甲')]})), 'mergeNear never mutates its input');
});

test('WN-1 invariant: 200 random op sequences, every output canonical and mergeNear(null, S) == S (also after JSON)', () => {
  const {N} = near();
  let seed = 211;
  const rand = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let run = 0; run < 200; run += 1) {
    let s = N.mergeNear(null, {k: 1, r: 1, u: rand(50)});
    const known = new Set();
    for (let step = 0; step < 12; step += 1) {
      const op = {k: step + 2};
      if (rand(4) === 0) op.r = 1;
      if (rand(3) === 0) op.dm = [rand(60)];
      if (rand(3) === 0) op.dp = [150000 + rand(60)];
      if (rand(2) === 0) op.m = Array.from({length: rand(8)}, () => mob(rand(60), rand(300), rand(300), rand(2)));
      if (rand(2) === 0) op.p = Array.from({length: rand(5)}, () => {
        const cid = 150000 + rand(60);
        const t = rand(2) && known.has(cid) && !op.r ? [cid, rand(300), rand(300)] : pc(cid, rand(300), rand(300), `名${rand(9)}`, rand(2));
        known.add(cid);
        return t;
      });
      if (rand(3) === 0) op.u = rand(500);
      if (rand(4) === 0) op.lost = rand(3);
      if (op.dm && op.m) op.m = op.m.filter(t => !op.dm.includes(t[0]));
      if (op.dp && op.p) op.p = op.p.filter(t => !op.dp.includes(t[0]));
      s = N.mergeNear(s, op);
      assert.ok(N.isCanonicalNear(s), `run ${run} step ${step}: ${JSON.stringify(s)}`);
      assert.deepEqual(plain(N.mergeNear(null, s)), plain(s), `run ${run} step ${step}: mergeNear(null, S) = S`);
      assert.deepEqual(plain(N.mergeNear(null, plain(s))), plain(s), `run ${run} step ${step}: after JSON`);
      assert.ok(s.p.every(t => t.length === 5) && s.m.every(t => t.length === 5));
    }
  }
});

test('WN-1 isCanonicalNear rejects every other shape', () => {
  const {N} = near();
  const ok = {u: 1, lost: 0, m: [mob(1)], p: [pc(2)]};
  assert.equal(N.isCanonicalNear(ok), true);
  for (const bad of [null, {}, {...ok, k: 1}, {...ok, m: {1: mob(1)}}, {...ok, p: [[2, 1, 1]]}, {...ok, m: [mob(1), mob(1)]},
    {...ok, m: [[1, 1002, 1, 1, 2]]}, {...ok, u: -1}, {...ok, lost: 1.5}, {...ok, p: [[2, 1, 1, 5, 0]]},
    {...ok, m: Array.from({length: 48}, (_, i) => mob(i)), p: [pc(2)]}])
    assert.equal(N.isCanonicalNear(bad), false, JSON.stringify(bad));
});

test('WN-1 near-state.js is a classic script: no DOM, timer, fetch, stream or byte counting on the hot path', () => {
  assert.ok(existsSync(file), 'near-state.js exists');
  const source = readFileSync(file, 'utf8').replace(/\/\/.*$/gm, '');
  for (const word of ['document', 'window', 'fetch(', 'setTimeout', 'setInterval', 'requestAnimationFrame', 'EventSource', 'import ', 'require(', 'JSON.stringify'])
    assert.ok(!source.includes(word), word);
});
