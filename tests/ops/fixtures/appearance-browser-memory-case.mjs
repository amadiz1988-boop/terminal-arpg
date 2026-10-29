import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { store, need } from './appearance-browser-store.mjs';

const [mode, mutation = 'baseline'] = process.argv.slice(2);
const changes = {
  colors: ["k.color, k.group", "0, k.group"],
  priority: ["paperdoll: 5, creator: 4, selection: 3, ranking: 2, odin: 1", "paperdoll: 1, creator: 4, selection: 3, ranking: 2, odin: 5"],
  lru: ['decodedBytes -= o.entry.dec;', 'decodedBytes -= 0;'],
  reserve: ['reservedBytes += entry.dec;', 'reservedBytes += 0;'],
  close: ['image?.close?.();', 'void image;'],
  duplicate: ['let o = objects.get(rel);', 'let o = undefined;'],
  pin: ["const victim = [...objects.values()].filter(o => objectPriority(o) < PRIORITY[s.consumer])", "const victim = [...objects.values()].filter(o => false)"],
};
if (mutation !== 'baseline') registerHooks({ load(url, context, next) {
  const result = next(url, context);
  if (!url.endsWith('/dashboard/appearance-loader.mjs')) return result;
  const [from, to] = changes[mutation], source = String(result.source);
  assert(source.includes(from), 'MUTATION_ANCHOR_NOT_FOUND');
  console.log('MUTATION_APPLIED ' + mutation);
  return { ...result, source: source.replace(from, to) };
} });
const { createAppearanceLoader } = await import('../../../ops/ro-stack/dashboard/appearance-loader.mjs');
const f = store();
try {
  if (mode === 'colors' || mode === 'duplicate') {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch });
    if (mode === 'colors') {
      await loader.request('paperdoll', [need('hair', 0), need('hair', 1)], 1);
      assert.equal(loader.snapshot().totalBytes, 32);
      assert.notEqual(loader.peek(need('hair', 0)).objects[0], loader.peek(need('hair', 1)).objects[0]);
    } else {
      await loader.request('paperdoll', [need()], 1);
      const first = loader.peek(need()).objects[0]; await loader.request('creator', [need()], 1);
      assert.equal(loader.snapshot().totalBytes, 16); assert.equal(loader.peek(need()).objects[0], first);
      assert.equal(f.calls.filter(x => x.startsWith('obj/')).length, 1);
    }
  } else if (mode === 'priority') {
    const events = [], loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch, budgetBytes: 16 });
    loader.subscribe(undefined, event => events.push(event.consumer));
    await loader.request('odin', [need('hair', 1)], 1);
    await loader.request('paperdoll', [need('hair', 0)], 1);
    assert.deepEqual(events, ['odin']); assert.equal(loader.peek(need('hair', 0)).status, 'ready');
  } else if (mode === 'lru') {
    const closed = [], loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch, budgetBytes: 32, decode: () => ({ close: () => closed.push(1) }) });
    await loader.request('paperdoll', [need('hair', 0)], 1); loader.release('paperdoll');
    await loader.request('creator', [need('hair', 1)], 1);
    assert.equal(loader.peek(need('hair', 1)).status, 'ready'); assert.equal(loader.snapshot().totalBytes, 16); assert.equal(closed.length, 2);
  } else if (mode === 'reserve') {
    let unblock, started, decodes = 0;
    const barrier = new Promise(resolve => { unblock = resolve; }), gate = new Promise(resolve => { started = resolve; });
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, budgetBytes: 16,
      fetch: async url => { if (String(url).includes('/obj/')) { started(); await barrier; } return f.fetch(url); }, decode: () => { decodes++; } });
    const p = loader.request('paperdoll', [need()], 1); await gate;
    assert.equal(loader.snapshot().reservedBytes, 16); assert.equal(loader.snapshot().decodedBytes, 0);
    loader.release('paperdoll'); unblock(); await p;
    assert.equal(decodes, 0); assert.equal(loader.snapshot().totalBytes, 0); assert.equal(loader.peek(need()), undefined);
  } else throw new Error('unknown mode');
  console.log('BROWSER_MEMORY_CASE_PASS ' + mode);
} finally { f.cleanup(); }
