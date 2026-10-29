import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { store, need } from './appearance-browser-store.mjs';
import { fixture } from '../../../scripts/lib/ro-appearance-contract-case.mjs';

const [mode, mutation = 'baseline'] = process.argv.slice(2);
const changes = {
  identity: ["const enc = coding === 'br' ? contentLength : expectedEnc;", 'const enc = contentLength;'],
  index: ["check(coding === 'br' || expectedEnc !== undefined, 'Brotli required for index encoded accounting');\n        const enc = coding === 'br' ? contentLength : expectedEnc;", 'const enc = contentLength;'],
  coding: ["check(coding === 'br' || coding === 'identity', 'unsupported Content-Encoding');", 'void coding;'],
  raw: ["if (coding === 'identity') check(length === contentLength, 'raw bytes mismatch');", 'void length;'],
  match: ["if (expectedEnc !== undefined) check(enc === expectedEnc, 'encoded bytes mismatch');", 'void expectedEnc;'],
  budget: ["check(Number.isSafeInteger(enc) && enc > 0 && enc <= encodedMax, 'encoded budget exceeded');", "check(Number.isSafeInteger(enc) && enc > 0, 'encoded budget exceeded');"],
  sum: ["<= 65536, 'root + shards encoded budget exceeded'", "<= 1048576, 'root + shards encoded budget exceeded'"],
  rootabort: ['rootTask = undefined; task.controller.abort();', 'rootTask = undefined;'],
  shardabort: ['shards.delete(rel); row.controller.abort();', 'shards.delete(rel);'],
  rootshared: ['if (!consumers.size && rootTask && !rootTask.done)', 'if (rootTask && !rootTask.done)'],
  shardshared: ['if (!row.done && !shardWanted(rel))', 'if (!row.done)'],
  atomic: ['consumers.set(consumer, s);\n    if (old) unpin(old);', 'if (old) release(consumer); consumers.set(consumer, s);'],
  rootstale: ['if (!task.controller.signal.aborted && rootTask === task) markAbsent(error);', 'markAbsent(error);'],
  shardstale: ['if (!row.controller.signal.aborted && shards.get(rel) === row) markAbsent(error);', 'markAbsent(error);'],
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
const isSum = mode === 'sum', data = fixture();
const f = store(isSum ? { data, assets: Array.from({ length: 7 }, (_, i) => ({ kind: 'body', id: `job${i}`, job: `job${i}`, sex: 'male', ...data })) } : {});
try {
  if (['identity', 'rootindex', 'shardindex', 'coding', 'raw', 'match', 'rootbudget', 'shardbudget', 'sum'].includes(mode)) {
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: async (url, init) => {
      const response = await f.fetch(url, init);
      const object = url.includes('/obj/'), index = url.includes(mode.startsWith('root') ? '/root.' : '/shard/');
      if ((mode === 'identity' || mode === 'raw') && object || mode.endsWith('index') && index) {
        const bytes = await response.arrayBuffer();
        return new Response(bytes, { headers: { 'content-length': String(bytes.byteLength + Number(mode === 'raw')) } });
      }
      if (mode === 'coding' && object) {
        const bytes = await response.arrayBuffer();
        return new Response(bytes, { headers: { 'content-encoding': 'gzip', 'content-length': String(bytes.byteLength) } });
      }
      if (mode === 'match' && object) response.headers.set('content-length', String(Number(response.headers.get('content-length')) + 1));
      if (mode.endsWith('budget') && index) response.headers.set('content-length', mode === 'rootbudget' ? '16385' : '8193');
      if (isSum && !object) response.headers.set('content-length', url.includes('/root.') ? '16384' : '8192');
      return response;
    } });
    const needs = isSum ? Array.from({ length: 7 }, (_, i) => ({ ...need('body'), id: `job${i}` })) : [need()];
    await loader.request('paperdoll', needs, 1);
    if (mode === 'identity') {
      assert.equal(loader.peek(need()).status, 'ready'); assert.equal(loader.snapshot().decodedBytes, 16);
    } else if (mode.endsWith('index') || mode.endsWith('budget') || isSum) {
      assert.equal(loader.snapshot().absent, true); assert.equal(f.calls.filter(url => url.startsWith('obj/')).length, 0);
    } else {
      assert.equal(loader.peek(need()).diagnosticCode, 'INVALID_RO_ASSET'); assert.equal(loader.snapshot().totalBytes, 0);
    }
  } else if (mode.endsWith('stale')) {
    const kind = mode.startsWith('root') ? '/root.' : '/shard/';
    let started, rejectOld, first = true;
    const gate = new Promise(resolve => { started = resolve; }), blocked = new Promise((_, reject) => { rejectOld = reject; });
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: async (url, init) => {
      if (first && url.includes(kind)) { first = false; started(); return blocked; }
      return f.fetch(url, init);
    } });
    const old = loader.request('paperdoll', [need()], 1); await gate; loader.release('paperdoll');
    const fresh = loader.request('paperdoll', [need()], 2); rejectOld(new Error('late abandoned failure'));
    await old; await fresh;
    assert.equal(loader.snapshot().absent, false); assert.equal(loader.peek(need()).status, 'ready');
  } else {
    const kind = mode.startsWith('root') ? '/root.' : '/shard/';
    let started, unblock, signal, first = true;
    const gate = new Promise(resolve => { started = resolve; });
    const loader = createAppearanceLoader({ rootUrl: f.rootUrl, fetch: async (url, init) => {
      const response = await f.fetch(url, init);
      if (!first || !url.includes(kind)) return response;
      first = false; signal = init?.signal;
      const bytes = new Uint8Array(await response.arrayBuffer());
      const body = new ReadableStream({
        start(controller) {
          let ended = false;
          const abort = () => { if (!ended) { ended = true; controller.error(new DOMException('cancelled', 'AbortError')); } };
          signal?.addEventListener('abort', abort, { once: true });
          unblock = () => { signal?.removeEventListener('abort', abort); if (!ended) { ended = true; controller.enqueue(bytes); controller.close(); } };
        },
        pull() { started(); return new Promise(() => {}); },
      }, { highWaterMark: 0 });
      return new Response(body, { headers: response.headers });
    } });
    const requests = [loader.request('paperdoll', [need()], 1)];
    try {
      await gate; assert(signal);
      if (mode.endsWith('shared')) {
        requests.push(loader.request('creator', [need()], 1)); loader.release('paperdoll'); assert.equal(signal.aborted, false);
      } else if (mode.endsWith('atomic')) {
        requests.push(loader.request('paperdoll', [need()], 2)); assert.equal(signal.aborted, false);
      } else {
        loader.release('paperdoll'); assert.equal(signal.aborted, true);
        requests.push(loader.request('paperdoll', [need()], 2));
      }
      unblock(); await Promise.all(requests);
      assert.equal(loader.snapshot().absent, false); assert.equal(loader.peek(need()).status, 'ready');
    } finally { unblock?.(); await Promise.all(requests); }
  }
  console.log('BROWSER_TRANSFER_CASE_PASS ' + mode);
} finally { f.cleanup(); }
