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
  root: ['if (absent || !await loadRoot()) return;', 'if (!needs.length || absent || !await loadRoot()) return;'],
  rootcancel: ['if (!file || task.controller.signal.aborted || rootTask !== task) return undefined;', "if (!file || task.controller.signal.aborted || rootTask !== task) { markAbsent(new Error('cancelled root cannot retry')); return undefined; }"],
  overlap: ['o.reserved += entry.dec; reservedBytes += entry.dec;', 'o.reserved += 0; reservedBytes += 0;'],
  discard: ['object.images.push(await decode(frame)); frame.rgba = null;', 'object.images.push(await decode(frame));'],
  overlapcap: ['if (!owner || !admit(entry.dec, owner)) {', 'if (!owner) {'],
  partial: ['for (const image of object.images ?? []) { try { image?.close?.(); } catch { /* finish all partial-image cleanup */ } }', 'for (const image of []) { void image; }'],
  failurecpu: ['for (const frame of object.sprite.frames) frame.rgba = null;', 'void object.sprite.frames;'],
  cancelled: ['if (o.cancelled && o.decoding) { reservedBytes -= o.reserved; o.reserved = 0; o.decoding = false; }', 'if (o.cancelled && o.decoding) { o.decoding = false; }'],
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
  if (mode === 'root') {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch });
    assert.equal(f.calls.length, 0);
    await Promise.all([loader.request('paperdoll', [], 1), loader.request('creator', [], 1)]);
    assert.equal(loader.snapshot().root?.schema, 'ro-appearance-root-v2');
    assert.deepEqual(loader.snapshot().root.hairMap, { M: { 2: 1 }, F: { 2: 4 } });
    assert.deepEqual(f.calls, [f.built.rootRel]);
    assert.equal(loader.snapshot().totalBytes, 0);
  } else if (mode === 'rootcancel') {
    let started, unblock, count = 0;
    const gate = new Promise(r => { started = r; }), barrier = new Promise(r => { unblock = r; });
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: async url => {
      if (++count === 1) { started(); await barrier; }
      return f.fetch(url);
    } });
    const first = loader.request('paperdoll', [], 1); await gate;
    loader.release('paperdoll'); unblock(); await first;
    await loader.request('paperdoll', [], 2);
    assert.equal(loader.snapshot().root?.schema, 'ro-appearance-root-v2');
    assert.equal(f.calls.length, 2);
  } else if (mode === 'overlap') {
    const frames = [], loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch, budgetBytes: 32, decode: frame => {
      frames.push(frame); assert.equal(loader.snapshot().reservedBytes, 32);
      assert.equal(loader.snapshot().decodedBytes, 0); return { close() {} };
    } });
    await loader.request('paperdoll', [need()], 1);
    assert.equal(loader.peek(need()).status, 'ready');
    assert.equal(loader.snapshot().totalBytes, 16); assert.equal(frames.length, 2);
    assert.deepEqual(frames.map(frame => frame.rgba), [null, null]);
  } else if (mode === 'overlapcap') {
    let decodes = 0;
    const dropped = [], loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch, budgetBytes: 16, decode: () => { decodes++; return { close() {} }; } });
    loader.subscribe(undefined, event => dropped.push(event.diagnosticCode));
    await loader.request('paperdoll', [need()], 1);
    assert.equal(decodes, 0); assert.equal(loader.peek(need()).diagnosticCode, 'MEMORY_BUDGET');
    assert.deepEqual(dropped, ['MEMORY_BUDGET']); assert.equal(loader.snapshot().totalBytes, 0);
    assert.equal(loader.snapshot().objects, 0);
    const calls = f.calls.length; await loader.request('paperdoll', [need()], 2);
    assert.equal(f.calls.length, calls); assert.equal(decodes, 0);
  } else if (mode === 'partial') {
    const frames = [], closed = [], loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch, budgetBytes: 32, decode: frame => {
      frames.push(frame); if (frames.length === 2) throw new Error('factory failure');
      return { close() { closed.push(1); throw new Error('close failure'); } };
    } });
    await loader.request('paperdoll', [need()], 1);
    assert.deepEqual(closed, [1]); assert.deepEqual(frames.map(frame => frame.rgba), [null, null]);
    assert.equal(loader.peek(need()).diagnosticCode, 'INVALID_RO_ASSET');
    assert.equal(loader.snapshot().totalBytes, 0); assert.equal(loader.snapshot().objects, 0);
    assert.equal(loader.snapshot().failures, 1);
    const calls = f.calls.length; await loader.request('paperdoll', [need()], 2);
    assert.equal(f.calls.length, calls); assert.equal(frames.length, 2);
  } else if (mode === 'cancelled') {
    let started, unblock;
    const gate = new Promise(r => { started = r; }), barrier = new Promise(r => { unblock = r; });
    const frames = [], closed = [], loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: f.fetch, budgetBytes: 32, decode: async frame => {
      frames.push(frame); started(); await barrier; return { close() { closed.push(1); } };
    } });
    const pending = loader.request('paperdoll', [need()], 1); await gate;
    loader.release('paperdoll'); assert.equal(loader.snapshot().reservedBytes, 32);
    await loader.request('creator', [need('hair', 1)], 1);
    assert.equal(loader.peek(need('hair', 1)).diagnosticCode, 'MEMORY_BUDGET');
    assert.equal(frames.length, 1); assert.equal(loader.snapshot().totalBytes, 32);
    unblock(); await pending;
    assert.deepEqual(closed, [1]); assert.deepEqual(frames.map(frame => frame.rgba), [null]);
    assert.equal(loader.snapshot().totalBytes, 0); assert.equal(loader.snapshot().objects, 0);
    assert.equal(loader.peek(need()), undefined);
  } else if (mode === 'colors' || mode === 'duplicate') {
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
