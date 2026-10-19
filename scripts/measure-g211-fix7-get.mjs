// G8L-211 fix7: same real auction GET entry, N=1000, synthetic clock/HTTP only.
import {execFileSync} from 'node:child_process';
import {registerHooks} from 'node:module';
import {performance} from 'node:perf_hooks';
import {freemem} from 'node:os';
if (freemem() < 6.4 * 2 ** 30) throw new Error('STOP: available memory below 6.4 GiB');
const baseline = process.argv.includes('--baseline');
const auctionUrl = new URL('../ops/ro-stack/dashboard/auction-client.mjs', import.meta.url).href;
if (baseline) {
  const source = execFileSync('git', ['show', 'b76d10517:ops/ro-stack/dashboard/auction-client.mjs'], {encoding: 'utf8', windowsHide: true, timeout: 10000});
  registerHooks({load(url, context, next) { const value = next(url, context); return url === auctionUrl ? {...value, source} : value; }});
}
const {createAuctionClient} = await import(auctionUrl);
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(setImmediate); };
const oldSet = globalThis.setTimeout, oldClear = globalThis.clearTimeout;
try {
  for (const stage of ['fetch', 'body']) {
    const timers = new Map(); let serial = 0, reads = 0, aborts = 0, settled = 0, errors = 0;
    globalThis.setTimeout = (fn, ms) => { const id = ++serial; timers.set(id, {fn, ms}); return id; };
    globalThis.clearTimeout = id => timers.delete(id);
    const clients = [], start = performance.now();
    for (let i = 0; i < 1000; i++) {
      const client = createAuctionClient({storage: {}, fetcher: async (url, options) => {
        reads++; options.signal?.addEventListener('abort', () => { aborts++; }, {once: true});
        if (stage === 'fetch') return new Promise(() => {});
        return {ok: true, json: () => new Promise(() => {})};
      }});
      clients.push(client);
      void client.refresh().catch(error => { if (error.code === 'READ_TIMEOUT') errors++; }).finally(() => { settled++; });
    }
    await flush(); const timerPeak = timers.size;
    for (const [id, timer] of [...timers]) { timers.delete(id); timer.fn(); }
    await flush();
    console.log(JSON.stringify({baseline, stage, clients: 1000, httpReads: reads, writes: 0, sqlExecuted: 0, syntheticDeadlineMs: 12000, settled, timeoutErrors: errors, aborts, timerPeak, timersAfter: timers.size, additionalReadsAfterDeadline: reads - 1000, fixtureElapsedMs: performance.now() - start, runtime: false, db: false, browser: false}));
    clients.forEach(client => client.detach());
  }
} finally { globalThis.setTimeout = oldSet; globalThis.clearTimeout = oldClear; }
