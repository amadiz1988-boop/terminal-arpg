// asset-sw.js 的假環境（test-g211-asset-cache.mjs、test-g211-asset-one-source.mjs 共用）。
import fs from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash, webcrypto } from 'node:crypto';

export const SW = fs.readFileSync(new URL('../../ops/ro-stack/dashboard/asset-sw.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
// sweep() 在背景跑、每個檔算一次雜湊（執行緒池，機器忙時會慢）：還有雜湊在算就重數，30 輪都沒有才算停了。
let digesting = 0;
export const countedCrypto = { subtle: { digest: async (...args) => { digesting += 1; try { return await webcrypto.subtle.digest(...args); } finally { digesting -= 1; } } } };
export const settle = async () => { for (let idle = 0; idle < 30; idle = digesting ? 0 : idle + 1) await new Promise(resolve => setImmediate(resolve)); };

// ── Service Worker（vm 裡跑真的 asset-sw.js，假的 caches／fetch）────────────
export const ORIGIN = 'https://play.example';
export function fakeCaches() {
  const stores = new Map();
  const keyOf = request => { const url = new URL(typeof request === 'string' ? request : request.url, ORIGIN); return url.pathname + url.search; };
  const open = async name => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return {
      match: async request => { const hit = store.get(keyOf(request)); return hit ? hit.clone() : undefined; },
      put: async (request, response) => { const bytes = new Uint8Array(await response.arrayBuffer()); store.delete(keyOf(request)); store.set(keyOf(request), new Response(bytes, { status: response.status, headers: response.headers })); },
      delete: async request => store.delete(keyOf(request)),
      keys: async () => [...store.keys()].map(key => new Request(ORIGIN + key)),
    };
  };
  return { stores, open, delete: async name => stores.delete(name), match: async () => undefined };
}
export function swWorld(net, source = SW, hold = null) {
  const handlers = {}, calls = [], caches = fakeCaches();
  const fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, ORIGIN);
    const range = typeof input === 'string' ? init.headers?.range : input.headers?.get?.('range');
    calls.push({ path: url.pathname + url.search, cache: init.cache, range: range ?? null });
    if (hold) await hold(url);
    const answer = net(url, range);
    return answer instanceof Response ? answer : new Response(null, { status: 404 });
  };
  const self = { addEventListener: (type, fn) => { handlers[type] = fn; }, location: { origin: ORIGIN }, skipWaiting() {}, clients: { claim: async () => {} } };
  runInNewContext(source, { self, caches, fetch, crypto: countedCrypto, TextEncoder, ReadableStream, Response, Request, Headers, URL, Uint8Array, JSON, Object, Map, Set, Promise, String, Number, Math, Error, decodeURIComponent, console });
  const waits = [];
  async function request(pathname, { mode = 'cors', method = 'GET', range = null } = {}) {
    const headers = new Headers(range ? { range } : {});
    let responded = Promise.resolve(null);
    const event = { request: { url: ORIGIN + pathname, method, mode, headers, signal: undefined }, respondWith: p => { responded = p; }, waitUntil: p => waits.push(p) };
    handlers.fetch(event);
    await Promise.all(waits.splice(0)); // the navigation's root load
    const response = await responded;
    await Promise.all(waits.splice(0)); await settle();
    return response;
  }
  function raw(pathname, range) {
    let responded = null;
    handlers.fetch({ request: { url: ORIGIN + pathname, method: 'GET', mode: 'no-cors', headers: new Headers(range ? { range } : {}), signal: undefined }, respondWith: p => { responded = p; }, waitUntil: p => waits.push(p) });
    return responded;
  }
  const stored = async () => { await Promise.all(waits.splice(0)); await settle(); };
  async function message(data) { await handlers.message({ data, waitUntil: p => waits.push(p) }); await Promise.all(waits.splice(0)); await settle(); }
  return { request, raw, stored, calls, caches, handlers, message };
}
// 一台假的伺服器：table = { key: 內容 }，版本＝內容的 sha 前 16；?v= 對才帶 x-asset-v。
export function fakeServer(contents, { untracked = new Set(), redirected = new Set() } = {}) {
  const table = () => { const shards = {}; for (const [key, text] of Object.entries(contents)) { if (untracked.has(key)) continue; const id = /^\/api\/(auction|gacha)\/assets\//.exec(key)?.[1] ?? createHash('sha256').update(key, 'utf8').digest('hex').slice(0, 2); (shards[id] ??= {})[key] = sha(text).slice(0, 16); } return shards; };
  const shardHash = body => sha(JSON.stringify(body)).slice(0, 16);
  return (url, range) => {
    const shards = table();
    if (url.pathname === '/ro/asset-versions.json') return Response.json({ schema: 'g8-asset-versions/1', shards: Object.fromEntries(Object.entries(shards).map(([id, body]) => [id, shardHash(body)])) });
    const piece = /^\/ro\/asset-versions\/([0-9a-f]{2}|auction|gacha)\.([0-9a-f]{16})\.json$/.exec(url.pathname);
    if (piece) return shards[piece[1]] && shardHash(shards[piece[1]]) === piece[2] ? Response.json(shards[piece[1]]) : null;
    const decoded = decodeURIComponent(url.pathname), key = decoded.startsWith('/ro/client/rbl/') ? decoded.toLowerCase() : decoded, text = contents[key];
    if (text === undefined) return null;
    const v = url.searchParams.get('v'), ok = v === sha(text).slice(0, 16);
    if (range) { const [, a, b] = /bytes=(\d+)-(\d*)/.exec(range), part = text.slice(Number(a), b ? Number(b) + 1 : undefined); // 同 asset-versions.mjs:145：?v= 對的 206 也帶 x-asset-v
      return new Response(part, { status: 206, headers: { 'content-range': `bytes ${a}-${Number(a) + part.length - 1}/${text.length}`, ...(ok ? { 'x-asset-v': v } : {}) } }); }
    const response = new Response(text, { status: 200, headers: { 'content-type': 'application/octet-stream', 'content-encoding': 'br', 'content-length': String(Buffer.byteLength(text)), ...(ok ? { 'x-asset-v': v } : {}) } });
    if (redirected.has(key)) Object.defineProperty(response, 'redirected', { value: true });
    return response;
  };
}
