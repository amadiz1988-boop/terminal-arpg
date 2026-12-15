// G8L-211 奧丁之眼全開時的延遲 ms（log-ping.js）：RTT 計算、顏色分界、在途保護、離開全開後回來的舊回應不寫。
// 期望值出處：工作單 g211-eye-hud（<100 綠、100～250 黃、>250 紅；沒資料 -- ms）；Legacy MapEngine.js:225（上一個沒回不再送）、
// NetworkManager.js:644（10 秒）。
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

type Ping = {
  rtt: (a: number, b: number) => number | null; level: (ms: number | null) => string; label: (ms: number | null) => string; INTERVAL_MS: number;
  mount: (o: object) => { sync: () => void; destroy: () => void } | null;
};
const load = (): Ping => {
  const ctx = vm.createContext({});
  vm.runInContext(readFileSync(new URL('../../ops/ro-stack/dashboard/log-ping.js', import.meta.url), 'utf8'), ctx);
  return ctx.roLogPing as Ping;
};

describe('RTT 與顯示', () => {
  const ping = load();
  it('RTT＝收到時間 − 送出時間，四捨五入；負值或非數字＝沒資料', () => {
    expect(ping.rtt(1000, 1042.4)).toBe(42);
    expect(ping.rtt(1000, 1042.6)).toBe(43);
    expect(ping.rtt(1000, 1000)).toBe(0);
    expect(ping.rtt(1000, 999)).toBeNull();
    expect(ping.rtt(Number.NaN, 5)).toBeNull();
    expect(ping.rtt(0, Number.POSITIVE_INFINITY)).toBeNull();
  });
  it('顏色分界：<100 綠、100～250 黃、>250 紅；沒資料 none', () => {
    expect([0, 99, 100, 250, 251, 5000].map(ping.level)).toEqual(['good', 'good', 'warn', 'warn', 'bad', 'bad']);
    expect([null, Number.NaN, undefined as unknown as number].map(ping.level)).toEqual(['none', 'none', 'none']);
  });
  it('文字：NN ms；沒資料 -- ms', () => {
    expect(ping.label(87)).toBe('87 ms');
    expect(ping.label(null)).toBe('-- ms');
  });
  it('週期照 Legacy 10 秒', () => expect(ping.INTERVAL_MS).toBe(10000));
});

describe('全開才量、同時一個在途', () => {
  function harness(hidden = false) {
    const classes = new Set<string>();
    const el = { textContent: '', dataset: {} as Record<string, string> };
    const win = { classList: { contains: (c: string) => classes.has(c) } };
    let observer: (() => void) | null = null, clock = 0, timer: (() => void) | null = null;
    const pending: Array<(r: { ok: boolean }) => void> = [];
    const fetches: string[] = [];
    const api = load().mount({
      document: { hidden }, element: el, window: win, now: () => clock,
      MutationObserver: class { constructor(cb: () => void) { observer = cb; } observe() {} disconnect() {} },
      fetch: (url: string) => { fetches.push(url); return new Promise(r => pending.push(r)); },
      setInterval: (fn: () => void) => { timer = fn; return 1; }, clearInterval: () => { timer = null; },
    });
    const set = (full: boolean) => { if (full) classes.add('odin-eye-full'); else classes.delete('odin-eye-full'); observer?.(); };
    const flush = () => new Promise(r => setTimeout(r, 0));
    return { api, el, set, fetches, pending, tick: () => timer?.(), hasTimer: () => timer !== null, advance: (ms: number) => { clock += ms; }, flush };
  }
  it('全開：立刻送一次 GET /api/probe，回來寫 ms 與顏色', async () => {
    const h = harness();
    expect(h.el.textContent).toBe('-- ms');
    h.set(true);
    expect(h.fetches).toEqual(['/api/probe']);
    h.advance(180); h.pending.shift()!({ ok: true }); await h.flush();
    expect(h.el).toMatchObject({ textContent: '180 ms', dataset: { level: 'warn' } });
  });
  it('上一個沒回不再送；回了才送下一個', async () => {
    const h = harness();
    h.set(true); h.tick(); h.tick();
    expect(h.fetches.length).toBe(1);
    h.pending.shift()!({ ok: true }); await h.flush();
    h.tick();
    expect(h.fetches.length).toBe(2);
  });
  it('離開全開：停計時、回 -- ms；之後才回來的舊回應不寫', async () => {
    const h = harness();
    h.set(true); h.set(false);
    expect(h.hasTimer()).toBe(false);
    expect(h.el.textContent).toBe('-- ms');
    h.advance(30); h.pending.shift()!({ ok: true }); await h.flush();
    expect(h.el.textContent).toBe('-- ms');
  });
  it('已顯示數字時離開全開：回 -- ms（下次全開不帶舊值）', async () => {
    const h = harness();
    h.set(true); h.advance(40); h.pending.shift()!({ ok: true }); await h.flush();
    expect(h.el.textContent).toBe('40 ms');
    h.set(false);
    expect(h.el).toMatchObject({ textContent: '-- ms', dataset: { level: 'none' } });
  });
  it('失敗回應顯示 -- ms；背景頁不送', async () => {
    const h = harness();
    h.set(true); h.pending.shift()!({ ok: false }); await h.flush();
    expect(h.el).toMatchObject({ textContent: '-- ms', dataset: { level: 'none' } });
    const hidden = harness(true);
    hidden.set(true); hidden.tick();
    expect(hidden.fetches.length).toBe(0);
  });
});

// 12/06 iPhone 實測 300～400 ms：顯示改成真正的網路往返（Resource Timing requestStart→responseStart），主執行緒忙的時間不算進去（記在 data-wall）。
// 期望值出處：工作單 g211-fs-ios E（PerformanceResourceTiming 量真正網路時間）；W3C Resource Timing（requestStart、responseStart、duration）。
describe('網路往返＝Resource Timing，不含主執行緒', () => {
  const SRC = readFileSync(new URL('../../ops/ro-stack/dashboard/log-ping.js', import.meta.url), 'utf8');
  const loadSrc = (src: string): Ping & { net: (e: object | null) => number | null } => {
    const ctx = vm.createContext({ URL });
    vm.runInContext(src, ctx);
    return ctx.roLogPing as Ping & { net: (e: object | null) => number | null };
  };
  const PROBE = 'https://game.example/api/probe';
  // 頁面：fetch 回來前牆鐘已過 wall ms（手機忙）；瀏覽器那一筆 timing 由 deliver 送給 PerformanceObserver。
  function timedHarness(src = SRC, { types = ['resource'] as string[] } = {}) {
    const el = { textContent: '', dataset: {} as Record<string, string> };
    const classes = new Set<string>(), win = { classList: { contains: (c: string) => classes.has(c) } };
    let observer: (() => void) | null = null, clock = 0;
    const timers: Array<() => void> = [], observers: Array<{ cb: (l: object) => void; live: boolean }> = [];
    const pending: Array<(r: object) => void> = [];
    class Timing {
      static supportedEntryTypes = types;
      o: { cb: (l: object) => void; live: boolean };
      constructor(cb: (l: object) => void) { this.o = { cb, live: false }; observers.push(this.o); }
      observe() { this.o.live = true; }
      disconnect() { this.o.live = false; }
    }
    const api = loadSrc(src).mount({
      document: { hidden: false, baseURI: 'https://game.example/play' }, element: el, window: win, now: () => clock,
      MutationObserver: class { constructor(cb: () => void) { observer = cb; } observe() {} disconnect() {} },
      PerformanceObserver: Timing, fetch: () => new Promise(r => pending.push(r)),
      setInterval: () => 1, clearInterval: () => {}, setTimeout: (fn: () => void) => { timers.push(fn); return 1; },
    });
    const deliver = (...entries: object[]) => { for (const o of observers.filter(x => x.live)) o.cb({ getEntries: () => entries, getEntriesByName: (n: string) => entries.filter(e => (e as { name: string }).name === n) }); };
    const open = () => { classes.add('odin-eye-full'); observer?.(); };
    const answer = (wall: number, ok = true) => { clock += wall; pending.shift()!({ ok, arrayBuffer: () => Promise.resolve(new ArrayBuffer(2)) }); };
    const flush = () => new Promise(r => setTimeout(r, 0));
    return { api, el, open, answer, deliver, flush, timers, observers };
  }
  const entry = (requestStart: number, responseStart: number, duration = 999, name = PROBE) => ({ name, requestStart, responseStart, duration });

  it('net：requestStart→responseStart；requestStart 隱藏（0）或倒序用 duration', () => {
    const { net } = loadSrc(SRC);
    expect(net(entry(100, 138.4))).toBe(38);
    expect(net(entry(0, 0, 61.6))).toBe(62);
    expect(net(entry(100, 0, 75))).toBe(75);
    expect(net(null)).toBeNull();
  });
  it('手機忙 380 ms、網路 42 ms：顯示 42 ms 綠，data-wall 記 380', async () => {
    const h = timedHarness();
    h.open(); h.answer(380); h.deliver(entry(1000, 1042)); await h.flush(); await h.flush();
    expect(h.el).toMatchObject({ textContent: '42 ms', dataset: { level: 'good', wall: '380' } });
  });
  it('只認 /api/probe 那一筆（同批的別的資源不算）', async () => {
    const h = timedHarness();
    h.open(); h.answer(300);
    h.deliver(entry(1000, 1290, 999, 'https://game.example/app.js')); h.deliver(entry(1000, 1020)); await h.flush(); await h.flush();
    expect(h.el.textContent).toBe('20 ms');
  });
  it('瀏覽器不支援 resource 類別：退回舊算法（牆鐘）', async () => {
    const h = timedHarness(SRC, { types: [] });
    h.open(); h.answer(120); await h.flush();
    expect(h.el.textContent).toBe('120 ms');
  });
  it('timing 一直沒來：3 秒後退回牆鐘，不卡住下一次', async () => {
    const h = timedHarness();
    h.open(); h.answer(150); await h.flush(); await h.flush();
    expect(h.el.textContent).toBe('-- ms');
    for (const fn of h.timers) fn();
    await h.flush(); await h.flush();
    expect(h.el.textContent).toBe('150 ms');
    expect(h.observers.every(o => !o.live)).toBe(true);
  });
  it('失敗回應：-- ms，不等 timing', async () => {
    const h = timedHarness();
    h.open(); h.answer(50, false); await h.flush();
    expect(h.el).toMatchObject({ textContent: '-- ms', dataset: { level: 'none' } });
  });

  // 變異：每個判斷點一個，必須讓上面某一條變紅。
  const MUTANTS: Array<[string, string, string, string]> = [
    ['顯示牆鐘', 'ms = net(await watch.entry) ?? wall;', 'ms = wall;', '手機忙 380 ms'],
    ['net 只用 duration', 'entry.requestStart > 0 && entry.responseStart >= entry.requestStart ?', 'false ?', 'net：'],
    ['net 不看 requestStart', 'entry.requestStart > 0 && entry.responseStart', 'entry.responseStart', 'net：'],
    ['net 不看倒序', ' && entry.responseStart >= entry.requestStart ?', ' ?', 'net：'],
    ['不查支援類別', "typeof Timing === 'function' && (Timing.supportedEntryTypes ?? []).includes('resource')", "typeof Timing === 'function'", '瀏覽器不支援'],
    ['不篩名稱', 'list.getEntriesByName(probeUrl).at(-1)', 'list.getEntries().at(0)', '只認 /api/probe'],
    ['沒有 3 秒退路', 'later?.(() => resolve(null), 3000);', '', 'timing 一直沒來'],
    ['不記 data-wall', 'if (wall !== null) el.dataset.wall = String(wall);', '', '手機忙 380 ms'],
    ['不收 observer', 'finally { watch.stop(); inFlight = false; }', 'finally { inFlight = false; }', 'timing 一直沒來'],
  ];
  const CASES: Record<string, (src: string) => Promise<void>> = {
    '手機忙 380 ms': async src => { const h = timedHarness(src); h.open(); h.answer(380); h.deliver(entry(1000, 1042)); await h.flush(); await h.flush(); expect(h.el).toMatchObject({ textContent: '42 ms', dataset: { wall: '380' } }); },
    'net：': async src => { const { net } = loadSrc(src); expect([net(entry(100, 138.4)), net(entry(0, 0, 61.6)), net(entry(100, 0, 75))]).toEqual([38, 62, 75]); },
    '瀏覽器不支援': async src => { const h = timedHarness(src, { types: [] }); h.open(); h.answer(120); await h.flush(); expect(h.el.textContent).toBe('120 ms'); },
    '只認 /api/probe': async src => { const h = timedHarness(src); h.open(); h.answer(300); h.deliver(entry(1000, 1290, 999, 'https://game.example/app.js'), entry(1000, 1020)); await h.flush(); await h.flush(); expect(h.el.textContent).toBe('20 ms'); },
    'timing 一直沒來': async src => { const h = timedHarness(src); h.open(); h.answer(150); await h.flush(); await h.flush(); for (const fn of h.timers) fn(); await h.flush(); await h.flush(); expect(h.el.textContent).toBe('150 ms'); expect(h.observers.every(o => !o.live)).toBe(true); },
  };
  for (const [name, from, to, key] of MUTANTS) it(`變異被殺：${name}`, async () => {
    expect(SRC.includes(from), `錨點不在：${from}`).toBe(true);
    await expect(CASES[key](SRC.replace(from, to))).rejects.toThrow();
  });
});
