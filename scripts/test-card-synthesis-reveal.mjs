// Presentation-only regression: real approved catalog, real reveal component, no gameplay execution.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {marqueeCards, landingProfile, CardSynthesisReveal} from '../ops/ro-stack/dashboard/card-synthesis-reveal.mjs';
const catalog = JSON.parse(readFileSync(new URL('../ops/ro-stack/dashboard/card-synthesis-pools.json', import.meta.url), 'utf8'));
const group = name => ({pool: name, cards: catalog.pools[name].cards});
const randomFor = seed => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
let checks = 0;
const test = async (name, fn) => { await fn(); checks++; console.log('PASS', name); };

for (const [low, high] of [['NORMAL', 'BOSS'], ['BOSS', 'MVP']]) {
  await test(`${low}/${high}: every decoy block is 7:3 and contains several distinct upper cards`, () => {
    for (let seed = 1; seed <= 200; seed++) {
      const cards = marqueeCards(group(low), group(high), 40, randomFor(seed));
      assert.equal(cards.length, 40);
      for (let i = 0; i < cards.length; i += 10) {
        const block = cards.slice(i, i + 10), upper = block.filter(c => c.pool === high);
        assert.equal(block.filter(c => c.pool === low).length, 7); assert.equal(upper.length, 3);
        assert.equal(new Set(upper.map(c => c.itemId)).size, 3);
        for (const c of block) assert.ok(catalog.pools[c.pool].cards.includes(c.itemId));
      }
    }
  });
}
await test('MVP contains only approved MVP cards; no lower-tier decoys', () => {
  const cards = marqueeCards(group('MVP'), null, 40, randomFor(7));
  assert.ok(cards.every(c => c.pool === 'MVP' && catalog.pools.MVP.cards.includes(c.itemId)));
});
await test('decoy bag avoids repeating a single upper card even if the cache list contains duplicates', () => {
  const upper = {...group('BOSS'), cards: group('BOSS').cards.slice(0, 3).flatMap(id => [id, id])};
  const cards = marqueeCards(group('NORMAL'), upper, 10, randomFor(6));
  assert.equal(new Set(cards.filter(c => c.pool === 'BOSS').map(c => c.itemId)).size, 3);
});

await test('all five motion choices end exactly on the receipt; two include half-card holds', () => {
  const profiles = Array.from({length: 5}, (_, i) => landingProfile(() => (i + 0.1) / 5));
  assert.equal(new Set(profiles.map(p => JSON.stringify(p))).size, 5);
  for (const p of profiles) {
    assert.deepEqual(p.at(-1), [1, 0]);
    for (let i = 1; i < p.length; i++) assert.ok(p[i][0] > p[i - 1][0] && Number.isFinite(p[i][1]));
  }
  assert.ok(profiles.slice(0, 4).every(p => p.some(([, left]) => left < 0)));
  for (const [index, half] of [[2, 0.5], [3, -0.5]]) {
    const p = profiles[index], at = p.findIndex(([, left]) => left === half);
    assert.equal(p[at + 1][1], half); assert.ok(p[at + 1][0] - p[at][0] >= 0.09);
  }
  const clean = profiles[4];
  assert.ok(clean.every(([, left], i) => left >= 0 && (!i || left < clean[i - 1][1])));
});

// Minimal DOM records the component's actual strip, keyframes and state transitions.
class Node {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.dataset = {}; this.parentNode = null;
    this.classes = new Set(); this.style = {setProperty() {}};
    this.classList = {add: (...xs) => xs.forEach(x => this.classes.add(x)), remove: (...xs) => xs.forEach(x => this.classes.delete(x)), contains: x => this.classes.has(x)};
  }
  set className(value) { this.classes = new Set(value.split(' ').filter(Boolean)); }
  get firstChild() { return this.children[0]; }
  append(...nodes) { for (const n of nodes) { n.remove(); n.parentNode = this; this.children.push(n); } }
  replaceChildren(...nodes) { for (const n of this.children) n.parentNode = null; this.children = []; this.append(...nodes); }
  remove() { if (this.parentNode) { const p = this.parentNode; p.children = p.children.filter(n => n !== this); this.parentNode = null; } }
  querySelector(selector) {
    const cls = selector.slice(1);
    for (const n of this.children) { if (n.classList.contains(cls)) return n; const child = n.querySelector(selector); if (child) return child; }
    return null;
  }
  setAttribute() {} addEventListener() {} focus() {}
  getBoundingClientRect() { return {width: this.classList.contains('csr-lane') ? 320 : 84}; }
  animate(keyframes, options) {
    let finish; const finished = new Promise(resolve => { finish = resolve; });
    return {keyframes, options, finished, finish, cancel() {}, pause() {}, play() {}};
  }
}
const savedDocument = globalThis.document, savedWindow = globalThis.window;
class FakeEffects {
  constructor() { this.ready = Promise.resolve(); this.ends = []; }
  start(markers) { this.markers = markers; }
  resetLane() {}
  land(i, target) { return new Promise(resolve => { this.ends.push({i, target, resolve}); }); }
  finish() { for (const end of this.ends) end.resolve(); }
  dispose() { this.disposed = true; this.finish(); }
}
const effectsFactory = () => new FakeEffects();
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
const finishShow = async reveal => {
  reveal.effects.finish(); await flush(); assert.equal(reveal.state, 'SETTLED');
  reveal.skip(); assert.equal(reveal.state, 'SETTLED');
  await new Promise(resolve => setTimeout(resolve, 1050)); assert.equal(reveal.state, 'SHOW');
};
globalThis.document = {createElement: tag => new Node(tag)};
globalThis.window = {roAssetResolver: {resolveItemAsset: ({itemId}) => ({name: `卡片 ${itemId}`}), resolveItemName: ({itemId}) => `卡片 ${itemId}`}};
const withRandom = async (seed, fn) => {
  const previous = Math.random; Math.random = randomFor(seed);
  try { return await fn(); } finally { Math.random = previous; }
};
const render = async (pool, results, fn, seed = 20) => withRandom(seed, async () => {
  const host = new Node('main'), reveal = new CardSynthesisReveal({host, catalog, sourcePool: pool, lanes: results.length, effectsFactory});
  try { await reveal.ready; reveal.startedAt -= 3500; reveal.land(results); return await fn(reveal); } finally { reveal.close(); }
});
try {
  await test('single and capped batch finish within the same fifteen-second reel window', async () => {
    const clock = Date.now;
    let now = 100000; Date.now = () => now;
    try {
      for (const count of [1, 50]) {
        const reveal = new CardSynthesisReveal({host: new Node('main'), catalog, sourcePool: 'NORMAL', lanes: count, effectsFactory});
        try {
          await reveal.ready; const start = now; now += 2000;
          reveal.land(Array.from({length: count}, () => ({itemId: group('NORMAL').cards[0], pool: 'NORMAL'})));
          assert.equal(reveal.state, 'LANDING');
          const stops = reveal.animations.map(a => now - start + a.options.duration);
          assert.equal(Math.max(...stops), 15000);
          assert.ok(stops.every(t => t >= 14300 && t <= 15000));
          const profile = landingProfile(() => 0.9), duration = reveal.animations.at(-1).options.duration;
          let previousSpeed = 20 / (reveal.lanes[0].spin.options.duration / 1000);
          for (let i = 1; i <= 3; i++) {
            const speed = (profile[i - 1][1] - profile[i][1]) / ((profile[i][0] - profile[i - 1][0]) * duration / 1000);
            assert.ok(speed < previousSpeed * (i === 1 ? 0.6 : 1), 'third second slows clearly, subsequent run segments never accelerate');
            previousSpeed = speed;
          }
          for (const a of reveal.animations) assert.ok(a.keyframes.at(-1).transform);
        } finally { reveal.close(); }
      }
    } finally { Date.now = clock; }
  });
  await test('same random seed gives identical decoys for upgraded and plain results', async () => {
    for (const [pool, high] of [['NORMAL', 'BOSS'], ['BOSS', 'MVP']]) {
      const snapshots = [];
      for (const output of [pool, high]) {
        const results = Object.freeze([Object.freeze({itemId: group(output).cards[5], pool: output, upgraded: output !== pool})]);
        await render(pool, results, reveal => {
          const nodes = reveal.lanes[0].strip.children, target = nodes.find(n => n.classList.contains('csr-target'));
          assert.equal(nodes.length, 41); assert.equal(nodes.indexOf(target), 30);
          assert.equal(Number(target.dataset.itemId), results[0].itemId); assert.equal(target.dataset.pool, output);
          assert.equal(reveal.results, results);
          snapshots.push(nodes.filter(n => n !== target).map(n => [n.dataset.itemId, n.dataset.pool]));
          assert.ok(nodes.some(n => n !== target && n.dataset.pool === high && Number(n.dataset.itemId) !== results[0].itemId));
        });
      }
      assert.deepEqual(snapshots[0], snapshots[1]);
    }
  });
  await test('initial fast loop mixes both pools, including when the eventual result stays ordinary', async () => {
    const reveal = new CardSynthesisReveal({host: new Node('main'), catalog, sourcePool: 'NORMAL', lanes: 1, effectsFactory});
    try {
      await reveal.ready;
      const nodes = reveal.lanes[0].strip.children;
      assert.equal(nodes.filter(n => n.dataset.pool === 'NORMAL').length, 28);
      assert.equal(nodes.filter(n => n.dataset.pool === 'BOSS').length, 12);
    } finally { reveal.close(); }
  });
  await test('click skip during landing reveals the original confirmed output', async () => {
    const results = [{itemId: group('BOSS').cards[4], pool: 'BOSS', upgraded: true}];
    await render('NORMAL', results, async reveal => {
      reveal.skip(); await Promise.all(reveal.animations.map(a => a.finished)); await Promise.resolve();
      assert.equal(reveal.state, 'SETTLED'); reveal.skip(); assert.equal(reveal.state, 'SETTLED');
      assert.equal(reveal.effects.ends.length, 1); reveal.hit(0); assert.equal(reveal.effects.ends.length, 1);
      await finishShow(reveal);
      assert.equal(reveal.showBox.dataset.pool, 'BOSS'); assert.equal(reveal.showBox.querySelector('.csr-show-name').textContent, `卡片 ${results[0].itemId}`);
      assert.deepEqual(reveal.results, results);
    });
  });
  await test('early queued skip retains the same receipt and still waits for end rays', async () => {
    const reveal = new CardSynthesisReveal({host: new Node('main'), catalog, sourcePool: 'NORMAL', lanes: 1, effectsFactory});
    try {
      await reveal.ready;
      const results = [{itemId: group('NORMAL').cards[0], pool: 'NORMAL', upgraded: false}];
      reveal.land(results); assert.equal(reveal.state, 'QUEUED'); reveal.skip();
      await flush(); assert.equal(reveal.state, 'SETTLED'); assert.equal(reveal.results, results);
      await finishShow(reveal);
    } finally { reveal.close(); }
    assert.equal(reveal.smokeTimers.length, 0);
  });
  await test('50-result batch caps marquees at eight and preserves every result', async () => {
    const results = Array.from({length: 50}, (_, i) => ({itemId: group('MVP').cards[i], pool: 'MVP', upgraded: false}));
    await render('MVP', results, async reveal => {
      assert.equal(reveal.lanes.length, 8);
      assert.ok(reveal.lanes.every(l => l.strip.children.every(n => n.dataset.pool === 'MVP')));
      reveal.skip(); await Promise.all(reveal.animations.map(a => a.finished)); await Promise.resolve();
      reveal.skip(); assert.equal(reveal.state, 'SETTLED');
      assert.equal(reveal.effects.ends.length, 8);
      for (const end of reveal.effects.ends.slice(0, 7)) end.resolve();
      await flush(); assert.equal(reveal.state, 'SETTLED');
      await finishShow(reveal); reveal.show(49);
      assert.equal(reveal.showBox.querySelector('.csr-show-name').textContent, `卡片 ${results[49].itemId}`);
      assert.equal(reveal.results.length, 50);
    });
  });
  await test('closing during end rays cannot reopen the artwork', async () => {
    await render('NORMAL', [{itemId: group('NORMAL').cards[0], pool: 'NORMAL'}], async reveal => {
      reveal.skip(); await flush(); assert.equal(reveal.state, 'SETTLED');
      reveal.close(); await flush(); assert.equal(reveal.state, 'CLOSED'); assert.equal(reveal.showBox, undefined);
    });
  });
  await test('early skip waits for assets and closing while loading never starts a reel', async () => {
    for (const closeEarly of [false, true]) {
      let ready; const fx = new FakeEffects(); fx.ready = new Promise(resolve => { ready = resolve; });
      const reveal = new CardSynthesisReveal({host: new Node('main'), catalog, sourcePool: 'NORMAL', lanes: 1, effectsFactory: () => fx});
      const results = [{itemId: group('NORMAL').cards[0], pool: 'NORMAL'}];
      reveal.land(results); reveal.skip(); assert.equal(reveal.state, 'PREPARING');
      if (closeEarly) reveal.close(); ready(); await reveal.ready; await flush();
      assert.equal(reveal.state, closeEarly ? 'CLOSED' : 'SETTLED');
      assert.equal(reveal.lanes.length, closeEarly ? 0 : 1); reveal.close();
    }
  });
  await test('missing effects preserve the receipt and permit explicit result viewing', async () => {
    const fx = new FakeEffects(); fx.ready = Promise.reject(Error('missing'));
    const reveal = new CardSynthesisReveal({host: new Node('main'), catalog, sourcePool: 'NORMAL', lanes: 1, effectsFactory: () => fx});
    const results = [{itemId: group('NORMAL').cards[0], pool: 'NORMAL'}];
    reveal.land(results); await reveal.ready;
    assert.equal(reveal.state, 'ASSET_ERROR'); assert.equal(reveal.results, results);
    assert.equal(fx.disposed, true); assert.equal(reveal.lanes.length, 0);
    reveal.show(0); assert.equal(reveal.state, 'SHOW'); reveal.close();
  });
} finally {
  globalThis.document = savedDocument; globalThis.window = savedWindow;
}
console.log(`CARD_SYNTHESIS_REVEAL PASS checks=${checks}`);
