// G8L-211 P-RENDER: resolveItem used to re-normalize all 5,558 item/equipment aliases on every name miss
// (170-200 ms per pushed frame, setLoot placeholder). The index must return exactly what the linear scan did,
// and a lookup must cost O(1) normalizations, not O(catalog).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const catalog = (file) => JSON.parse(read(`../docs/ro-asset-index/${file}`)).entries;
const payload = { version: 'test', indexes: { items: catalog('items.json'), equipment: catalog('equipment.json') } };
const catalogSize = payload.indexes.items.length + payload.indexes.equipment.length;
const newSource = read('../ops/ro-stack/dashboard/ro-asset-resolver.js');
const baselineSource = read('./fixtures/ro-asset-resolver.linear-baseline.js');

// Loads a resolver in a page-like context; count() reports the ICU lowercase calls (what the old scan paid per alias).
async function load(source, data = payload) {
  let current = data;
  const context = vm.createContext({
    window: {}, console: { debug() {} }, AbortController, setTimeout, clearTimeout,
    fetch: async () => ({ ok: true, status: 200, json: async () => structuredClone(current) }),
  });
  loadDashboardCore({files: ['command-tracking'], context: context});
  vm.runInContext(source, context);
  const stringProto = vm.runInContext('String.prototype', context); // the page's own realm
  const original = stringProto.toLocaleLowerCase;
  const resolver = context.window.roAssetResolver;
  await resolver.load(true);
  return {
    resolver, context,
    setPayload(next) { current = next; },
    count(fn) {
      let icu = 0;
      stringProto.toLocaleLowerCase = function (...args) { icu++; return original.apply(this, args); };
      try { return { result: fn(), icu }; } finally { stringProto.toLocaleLowerCase = original; }
    },
  };
}

const aliasesOf = (entry) => [entry.zhHantName, entry.canonicalZhHant, entry.enName, entry.aegisName, ...(entry.aliases ?? [])]
  .filter((value) => typeof value === 'string' && value);
const every = (list, step, offset = 0) => list.filter((_, index) => index % step === offset);
const samples = [];
for (const entry of [...every(payload.indexes.items, 400), ...every(payload.indexes.equipment, 400, 3)]) {
  for (const name of aliasesOf(entry).slice(0, 2)) {
    samples.push(name, `  ${name.toUpperCase()}  `, name.replace(/\s+/gu, '_'), `${name} [${Number(entry.slots ?? 0)}]`, { name });
  }
}
// Names only the fallback can resolve or that must miss, including separator-only and empty edge cases.
samples.push(
  'Orange Potion', 'orange-potion', "Orange'Potion", 'orange_potion [0]', '赤色藥水', '赤色藥水 [3]',
  'Sword [4]', 'sword[4]', 'Knife [4]', 'Novice Poring Card', '尚未撿取物品', '不存在的物品', 'No Such Item [2]',
  '-', '_', "'", '  ', '', ' [1]', '[2]', '0', '501', 501, 502, undefined,
  { name: '尚未撿取物品' }, { name: '' }, { name: 'Red Herb', itemId: 999999 }, { itemId: 501, name: 'x' },
  { aegisName: 'Red_Herb' }, { aegisName: 'LegacyOnlyIcon' }, { name: 'LegacyOnlyIcon' }, 'LegacyOnlyIcon',
);

test('indexed resolveItem returns exactly what the linear scan returned', async () => {
  const baseline = await load(baselineSource);
  const indexed = await load(newSource);
  assert.ok(catalogSize >= 5000, `catalog ${catalogSize}`);
  assert.ok(samples.length > 100, `samples ${samples.length}`);
  let resolved = 0;
  const expectedJson = [];
  for (const sample of samples) {
    const expected = baseline.resolver.resolveItemAsset(sample);
    const actual = indexed.resolver.resolveItemAsset(sample);
    assert.equal(JSON.stringify(actual), JSON.stringify(expected), `sample ${JSON.stringify(sample)}`);
    expectedJson.push(JSON.stringify(expected));
    if (expected.assetStatus !== 'missing') resolved++;
  }
  assert.ok(resolved > 50, `only ${resolved} resolved samples`);
  // Repeating (negative cache and warm paths) changes nothing.
  samples.forEach((sample, index) => assert.equal(JSON.stringify(indexed.resolver.resolveItemAsset(sample)), expectedJson[index]));
});

const missQueries = Array.from({ length: 200 }, (_, index) => ({ name: index % 2 ? '尚未撿取物品' : `Unknown Item ${index % 10}` }));
const perLookupBound = 40; // an indexed lookup needs a handful of normalizations; the scan needed >5,000

test('a name lookup costs O(1) normalizations and finishes far under the old 170 ms per call', async () => {
  const indexed = await load(newSource);
  const { icu } = indexed.count(() => missQueries.forEach((query) => indexed.resolver.resolveItemAsset(query)));
  assert.ok(icu <= missQueries.length * perLookupBound, `icu=${icu} for ${missQueries.length} misses`);
  const started = performance.now();
  for (const query of missQueries) indexed.resolver.resolveItemAsset(query);
  assert.ok(performance.now() - started < 200, 'two hundred repeated misses must stay far below one old scan');
  const hit = indexed.count(() => indexed.resolver.resolveItemAsset({ name: 'Orange Potion' }));
  assert.ok(hit.icu <= perLookupBound, `hit icu=${hit.icu}`);
});

test('the bound fails on the linear scan (before) and on an index-less mutation (mutant)', async () => {
  const baseline = await load(baselineSource);
  const before = baseline.count(() => baseline.resolver.resolveItemAsset({ name: 'Unknown Item 1' }));
  assert.ok(before.icu > catalogSize, `linear scan icu=${before.icu}`);
  // Mutant: the same new resolver with the index lookup replaced by the old linear filter.
  const anchor = 'const exact = names.exact.get(normalizedBase) ?? [];';
  assert.ok(newSource.includes(anchor), 'mutation anchor');
  const mutant = await load(newSource.replace(anchor, `return [...(state.indexes.items ?? []), ...(state.indexes.equipment ?? [])]
      .filter((entry) => aliases(entry).some((value) => normalize(value) === normalizedBase));
    const exact = [];`));
  const after = mutant.count(() => mutant.resolver.resolveItemAsset({ name: 'Unknown Item 1' }));
  assert.ok(after.icu > perLookupBound, `mutant icu=${after.icu}`);
});

test('setLoot never looks up the empty-list placeholder as an item name', () => {
  const app = playerPageSource();
  const body = app.slice(app.indexOf('const lootEmptyPlaceholder'), app.indexOf('\n}\n', app.indexOf('function setLoot(')) + 3);
  assert.ok(body.includes('function setLoot'), 'setLoot source slice');
  const run = (source, items) => {
    const lookups = [];
    const texts = [];
    const element = () => ({ append() {}, set textContent(value) { texts.push(value); } });
    const context = vm.createContext({
      $: () => ({ set textContent(value) { texts.push(value); }, replaceChildren() {} }),
      document: { createElement: element },
      bindItemName: (node, item) => { lookups.push(item.name); node.textContent = `L:${item.name}`; },
    });
    vm.runInContext(`${source}; setLoot(${JSON.stringify(items)})`, context);
    return { lookups, texts };
  };
  const empty = run(body, []);
  assert.deepEqual(empty.lookups, [], 'placeholder must not reach the resolver');
  assert.ok(empty.texts.includes('尚未撿取物品'));
  const full = run(body, [{ name: 'Red Herb', amount: 3 }]);
  assert.deepEqual(full.lookups, ['Red Herb']);
  // Mutant: the placeholder goes through the lookup again.
  const guard = 'if (item === lootEmptyPlaceholder) name.textContent = item.name;\n        else ';
  assert.ok(body.includes(guard), 'mutation anchor');
  const mutant = run(body.replace(guard, ''), []);
  assert.deepEqual(mutant.lookups, ['尚未撿取物品']);
});

const tiny = (items) => ({ version: 'tiny', indexes: { items, equipment: [] } });
const fresh = (source, items) => load(source, tiny(items));

// Observes the negative cache through Set.prototype.add (the only post-load Set with bare-name keys).
function trackMissSets(loaded) {
  const proto = vm.runInContext('Set.prototype', loaded.context);
  const originalAdd = proto.add;
  const sets = new Set();
  proto.add = function (value) {
    if (typeof value === 'string' && !value.includes(':')) sets.add(this);
    return originalAdd.call(this, value);
  };
  return { maxSize: () => Math.max(0, ...[...sets].map((set) => set.size)), stop() { proto.add = originalAdd; } };
}

const missCapMutants = {
  'cap clear removed': (source) => source.replace('if (state.missNames.size >= missNamesCap) state.missNames.clear();', ''),
};

test('the negative cache stays within 512 entries over many distinct misses', async () => {
  const run = async (source) => {
    const loaded = await fresh(source, [{ itemId: 1, aegisName: 'Real', zhHantName: 'Real' }]);
    const tracker = trackMissSets(loaded);
    try {
      for (let index = 0; index < 1300; index++) loaded.resolver.resolveItemAsset({ name: `zz-miss-${index}` });
      return tracker.maxSize();
    } finally { tracker.stop(); }
  };
  const size = await run(newSource);
  assert.ok(size > 0 && size <= 512, `negative cache size ${size}`);
  const mutantSource = missCapMutants['cap clear removed'](newSource);
  assert.notEqual(mutantSource, newSource, 'mutation anchor');
  assert.ok(await run(mutantSource) > 512, 'mutant without the cap must be detected');
});

test('a miss before the item exists does not stay missed after the payload is reloaded', async () => {
  const run = async (source) => {
    const loaded = await fresh(source, []);
    assert.equal(loaded.resolver.resolveItemAsset({ name: 'Late Item [1]' }).assetStatus, 'missing');
    loaded.setPayload(tiny([{ itemId: 7, aegisName: 'Late_Item', zhHantName: 'Late Item' }]));
    await loaded.resolver.load(true);
    // Slot suffix defeats the direct lookup, so only the name fallback (and its negative cache) decides.
    return loaded.resolver.resolveItemAsset({ name: 'Late Item [1]' }).assetStatus !== 'missing';
  };
  assert.equal(await run(newSource), true);
  const anchor = 'missNames: new Set(),';
  assert.ok(newSource.includes(anchor), 'mutation anchor');
  assert.equal(await run(newSource.replace(anchor, 'missNames: state.missNames,')), false, 'mutant keeping misses across rebuild must be detected');
});

test('the fallback keeps catalog order when a loose match precedes an exact one', async () => {
  const items = [
    { itemId: 1, aegisName: 'First', zhHantName: 'First', aliases: ['a-b'] },
    { itemId: 2, aegisName: 'Second', zhHantName: 'Second', aliases: ['ab'] },
  ];
  const run = async (source) => {
    const loaded = await fresh(source, items);
    return loaded.resolver.resolveItemAsset({ name: 'ab [1]' });
  };
  const good = await run(newSource);
  const expected = (await run(baselineSource));
  assert.equal(JSON.stringify(good), JSON.stringify(expected), 'matches linear scan');
  const anchor = '.sort((a, b) => a.order - b.order)';
  assert.ok(newSource.includes(anchor), 'mutation anchor');
  const mutant = await run(newSource.replace(anchor, ''));
  assert.notEqual(JSON.stringify(mutant), JSON.stringify(expected), 'mutant without the sort must be detected');
});
