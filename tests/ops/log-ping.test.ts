// G8L-211 奧丁之眼全開時的延遲 ms（log-ping.js）。12/15 統推掃尾 V5：延遲由既有 SSE 心跳的伺服器時間戳算，不發請求、不排計時器。
// 期望值出處：中控 12/15 裁定 V5（拿掉每 10 秒 GET /api/probe，改用既有 SSE 心跳／推送時間戳，不新增請求）；
// 顏色分界與沒資料 -- ms 沿用工作單 g211-eye-hud（<100 綠、100～250 黃、>250 紅）；原廠 roBrowserLegacy 的 ping 走同一條遊戲連線（NetworkManager.js:639-644）。
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

type Handle = { paint: () => void; destroy: () => void };
type Ping = {
  delay: (a: number, b: number) => number | null; level: (ms: number | null) => string; label: (ms: number | null) => string;
  heartbeat: (ts: unknown, o?: { wall?: number; now?: number }) => number | null; mount: (o: object) => Handle | null; FRESH_MS: number;
};
const SRC = readFileSync(new URL('../../ops/ro-stack/dashboard/log-ping.js', import.meta.url), 'utf8');
const load = (src = SRC): Ping => {
  const ctx = vm.createContext({ Date: { now: () => 0 }, performance: { now: () => 0 } });
  vm.runInContext(src, ctx);
  return ctx.roLogPing as Ping;
};

describe('延遲與顯示', () => {
  const ping = load();
  it('延遲＝收到時間 − 伺服器送出時間，四捨五入；負值（時鐘不準）或非數字＝沒資料', () => {
    expect(ping.delay(1000, 1042.4)).toBe(42);
    expect(ping.delay(1000, 1042.6)).toBe(43);
    expect(ping.delay(1000, 1000)).toBe(0);
    expect(ping.delay(1000, 999)).toBeNull();
    expect(ping.delay(Number.NaN, 5)).toBeNull();
    expect(ping.delay(0, Number.POSITIVE_INFINITY)).toBeNull();
  });
  it('顏色分界：<100 綠、100～250 黃、>250 紅；沒資料 none', () => {
    expect([0, 99, 100, 250, 251, 5000].map(ping.level)).toEqual(['good', 'good', 'warn', 'warn', 'bad', 'bad']);
    expect([null, Number.NaN, undefined as unknown as number].map(ping.level)).toEqual(['none', 'none', 'none']);
  });
  it('文字：NN ms；沒資料 -- ms', () => {
    expect(ping.label(87)).toBe('87 ms');
    expect(ping.label(null)).toBe('-- ms');
  });
});

describe('心跳驅動：全開才顯示，0 請求、0 計時器', () => {
  function harness() {
    const api = load();
    const classes = new Set<string>();
    const el = { textContent: '', dataset: {} as Record<string, string> };
    const win = { classList: { contains: (c: string) => classes.has(c) } };
    let observer: (() => void) | null = null, clock = 0;
    const touched: string[] = [];
    // 任何請求或計時器入口被碰就記下來（行為證據：這支檔不該碰）。
    const trap = (name: string) => () => { touched.push(name); return 1; };
    const handle = api.mount({
      document: { hidden: false }, element: el, window: win, now: () => clock,
      MutationObserver: class { constructor(cb: () => void) { observer = cb; } observe() {} disconnect() {} },
      fetch: trap('fetch'), setInterval: trap('setInterval'), setTimeout: trap('setTimeout'), PerformanceObserver: trap('PerformanceObserver'),
    });
    const set = (full: boolean) => { if (full) classes.add('odin-eye-full'); else classes.delete('odin-eye-full'); observer?.(); };
    return { api, handle, el, set, touched, advance: (ms: number) => { clock += ms; },
      beat: (serverAt: number, wallAt: number) => api.heartbeat(serverAt, { wall: wallAt, now: clock }) };
  }
  it('全開時一拍心跳就寫 ms 與顏色', () => {
    const h = harness();
    expect(h.el.textContent).toBe('-- ms');
    h.set(true);
    h.beat(10000, 10180);
    expect(h.el).toMatchObject({ textContent: '180 ms', dataset: { level: 'warn' } });
    h.beat(20000, 20030);
    expect(h.el).toMatchObject({ textContent: '30 ms', dataset: { level: 'good' } });
  });
  it('沒全開（半開、關眼）心跳不寫畫面；進全開時帶入 30 秒內最近一拍', () => {
    const h = harness();
    h.beat(10000, 10040);
    expect(h.el.textContent).toBe('-- ms');
    h.advance(5000); h.set(true);
    expect(h.el).toMatchObject({ textContent: '40 ms', dataset: { level: 'good' } });
  });
  it('超過 30 秒沒新心跳的舊值不顯示', () => {
    const h = harness();
    h.beat(10000, 10040);
    h.advance(h.api.FRESH_MS + 1); h.set(true);
    expect(h.el.textContent).toBe('-- ms');
  });
  it('離開全開：回 -- ms（下次全開不帶舊的顯示）', () => {
    const h = harness();
    h.set(true); h.beat(1000, 1040);
    expect(h.el.textContent).toBe('40 ms');
    h.set(false);
    expect(h.el).toMatchObject({ textContent: '-- ms', dataset: { level: 'none' } });
  });
  it('時鐘差讓心跳算出負值或心跳沒帶時間戳：-- ms，不猜', () => {
    const h = harness();
    h.set(true);
    h.beat(5000, 4900);
    expect(h.el.textContent).toBe('-- ms');
    for (const bad of [undefined, null, '12', Number.NaN]) { h.api.heartbeat(bad, { wall: 99, now: 0 }); expect(h.el.textContent).toBe('-- ms'); }
  });
  it('整個過程沒有 fetch、setInterval、setTimeout、PerformanceObserver（V5：不新增請求）', () => {
    const h = harness();
    h.set(true); h.beat(1000, 1050); h.set(false); h.set(true); h.beat(2000, 2060); h.handle?.destroy();
    expect(h.touched).toEqual([]);
    expect(/\bfetch\b|setInterval|setTimeout|api\/probe|PerformanceObserver/.test(SRC.replace(/\/\/.*$/gm, ''))).toBe(false);
  });
  it('destroy 後心跳不再寫畫面', () => {
    const h = harness();
    h.set(true); h.handle?.destroy();
    h.beat(1000, 1090);
    expect(h.el.textContent).toBe('-- ms');
  });

  // 變異：每個判斷點一個，必須讓上面某一條變紅。
  const MUTANTS: Array<[string, string, string]> = [
    ['負值也顯示', 'Number.isFinite(ms) && ms >= 0 ? Math.round(ms) : null', 'Number.isFinite(ms) ? Math.round(ms) : null'],
    ['不四捨五入', 'Math.round(ms) : null', 'ms : null'],
    ['非數字時間戳也算', 'Number.isFinite(timestamp) ? delay(timestamp, options.wall ?? wall()) : null', 'delay(timestamp, options.wall ?? wall())'],
    ['沒全開也顯示', 'if (!isFull()) return show(null);', ''],
    ['舊值永不過期', 'latest && now() - latest.at <= FRESH_MS ? latest.ms : null', 'latest ? latest.ms : null'],
    ['心跳不重畫', 'mounted?.paint();', ''],
    ['destroy 不解除', 'if (mounted === handle) mounted = null;', ''],
    ['顏色分界 100', 'ms < 100 ?', 'ms < 101 ?'],
  ];
  const run = async (src: string) => {
    const ping = load(src);
    expect([ping.delay(1000, 1042.6), ping.delay(1000, 999), ping.delay(0, Number.POSITIVE_INFINITY)]).toEqual([43, null, null]);
    expect(ping.level(100)).toBe('warn');
    const h = (() => {
      const classes = new Set<string>(); const el = { textContent: '', dataset: {} as Record<string, string> };
      let obs: (() => void) | null = null, clock = 0;
      const handle = ping.mount({ document: {}, element: el, window: { classList: { contains: (c: string) => classes.has(c) } }, now: () => clock,
        MutationObserver: class { constructor(cb: () => void) { obs = cb; } observe() {} disconnect() {} } });
      return { el, handle, full: (on: boolean) => { if (on) classes.add('odin-eye-full'); else classes.delete('odin-eye-full'); obs?.(); }, tick: (ms: number) => { clock += ms; } };
    })();
    ping.heartbeat(10000, 10040, { now: 0 } as never);
    ping.heartbeat(10000, { wall: 10040, now: 0 } as never);
    expect(h.el.textContent).toBe('-- ms'); // 沒全開
    h.full(true); expect(h.el.textContent).toBe('40 ms');
    ping.heartbeat(Number.NaN, { wall: 1, now: 0 }); expect(h.el.textContent).toBe('-- ms');
    ping.heartbeat(10000, { wall: 10040, now: 0 });
    for (const bad of [null, '12', undefined]) { ping.heartbeat(bad, { wall: 10040, now: 0 }); expect(h.el.textContent, String(bad)).toBe('-- ms'); }
    ping.heartbeat(10000, { wall: 10040, now: 0 }); expect(h.el.textContent).toBe('40 ms');
    h.tick(ping.FRESH_MS + 1); h.full(false); h.full(true); expect(h.el.textContent).toBe('-- ms');
    ping.heartbeat(10000, { wall: 10040, now: 0 }); h.handle!.destroy(); h.el.textContent = 'untouched';
    ping.heartbeat(5000, { wall: 5090, now: 0 }); expect(h.el.textContent).toBe('untouched');
  };
  it('基準（未變異）通過', async () => { await run(SRC); });
  for (const [name, from, to] of MUTANTS) it(`變異被殺：${name}`, async () => {
    expect(SRC.includes(from), `錨點不在：${from}`).toBe(true);
    await expect(run(SRC.replace(from, to))).rejects.toThrow();
  });
});
