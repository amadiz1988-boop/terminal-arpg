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
