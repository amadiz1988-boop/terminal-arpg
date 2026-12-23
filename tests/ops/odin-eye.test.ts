// G8L-211 奧丁之眼 MVP（ops/ro-stack/dashboard/odin-eye.js）：LOG 標題列 ᛟ 開關的公開行為。
// 期望出處：SPEC g211-odin-eye-ui/SPEC.md 10/28 v8～v10 使用者定案與原型 shatter-v8.html（露出約四成、
// 右上角崩解、關閉反向復原）；派工 prompt「開關只存前端、localStorage 失敗要容錯、沒開眼零成本、沒有資料不丟例外」。
import { beforeEach, describe, expect, it } from 'vitest';
import '../../ops/ro-stack/dashboard/odin-eye-post.js';
import '../../ops/ro-stack/dashboard/odin-eye-damage.js';
import '../../ops/ro-stack/dashboard/odin-eye-text.js';
import '../../ops/ro-stack/dashboard/odin-eye.js';

type Controller = {
  toggle(): void;
  state(): { open: boolean; phase: string; running: boolean; observing: boolean; revealRatio: number; taken: number; frames: number };
  field(): { W: number; H: number; S(x: number, y: number): number; revealRatio: number; beams: { kick: number }[] } | null;
};
type Api = {
  mount(options: Record<string, unknown>): Controller | null;
  buildField(w: number, h: number): { W: number; H: number; S(x: number, y: number): number; revealRatio: number; collapseMs: number; win: { x: number; y: number } };
  STORAGE_KEY: string;
};
const odin = (globalThis as unknown as { roOdinEye: Api }).roOdinEye;

// 2D context 替身：任何方法都吃、任何屬性都能寫；讓繪圖路徑真的跑過一遍（擲例外就會讓測試紅）。
// 每次方法呼叫記在 drawCalls，供「畫了什麼」的斷言使用。
let drawCalls: [string, unknown[]][] = [];
function fakeContext(): unknown {
  const gradient = { addColorStop() {} };
  const target: Record<string, unknown> = {
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    measureText: () => ({ width: 8 }),
  };
  return new Proxy(target, { get: (t, k) => (k in t ? t[k as string] : (...args: unknown[]) => { drawCalls.push([String(k), args]); }), set: (t, k, v) => { t[k as string] = v; return true; } });
}

class FakeElement {
  tagName: string;
  id = '';
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  attributes = new Map<string, string>();
  listeners = new Map<string, (() => void)[]>();
  dataset: Record<string, string> = {};
  style: Record<string, unknown> & { setProperty(k: string, v: string): void; removeProperty(k: string): void };
  classes = new Set<string>();
  hidden = false;
  disabled = false;
  title = '';
  textContent = '';
  width = 0;
  height = 0;
  offsetWidth = 0;
  offsetHeight = 0;
  offsetLeft = 0;
  offsetTop = 0;
  withContext = true;
  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
    const props: Record<string, string> = {};
    this.style = Object.assign(props, {
      setProperty: (k: string, v: string) => { props[k] = v; },
      removeProperty: (k: string) => { delete props[k]; },
    }) as FakeElement['style'];
  }
  get className() { return [...this.classes].join(' '); }
  set className(v: string) { this.classes = new Set(v.split(/\s+/).filter(Boolean)); }
  get classList() {
    const c = this.classes;
    return {
      add: (x: string) => c.add(x), remove: (x: string) => c.delete(x), contains: (x: string) => c.has(x),
      toggle: (x: string, on?: boolean) => { const v = on ?? !c.has(x); if (v) c.add(x); else c.delete(x); return v; },
    };
  }
  setAttribute(k: string, v: string) { this.attributes.set(k, String(v)); }
  getAttribute(k: string) { return this.attributes.get(k) ?? null; }
  addEventListener(type: string, fn: () => void) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
  click() { for (const fn of this.listeners.get('click') ?? []) fn(); }
  append(...nodes: FakeElement[]) { for (const n of nodes) { n.parent = this; this.children.push(n); } }
  before(node: FakeElement) { const p = this.parent!; node.parent = p; p.children.splice(p.children.indexOf(this), 0, node); }
  after(node: FakeElement) { const p = this.parent!; node.parent = p; p.children.splice(p.children.indexOf(this) + 1, 0, node); }
  closest(sel: string): FakeElement | null { return sel.startsWith('.') && this.classes.has(sel.slice(1)) ? this : (this.parent?.closest(sel) ?? null); }
  querySelector(sel: string) { return this.children.find((c) => c.tagName === sel.toUpperCase()) ?? null; }
  getContext() { return this.withContext ? fakeContext() : null; }
  toDataURL() { return 'data:image/png;base64,AAAA'; }
}

class FakeObserver {
  static live: FakeObserver[] = [];
  callback: (records: unknown[]) => void;
  constructor(callback: (records: unknown[]) => void) { this.callback = callback; FakeObserver.live.push(this); }
  observe() {}
  disconnect() { FakeObserver.live = FakeObserver.live.filter((o) => o !== this); }
}

function row(text: string, cls = 'event hurt') {
  const r = new FakeElement('div'), time = new FakeElement('small'), msg = new FakeElement('span');
  r.className = cls; time.textContent = '12:00:00'; msg.textContent = text;
  r.append(time, msg);
  return r;
}

// R4b（12/05 使用者）：過場跑完前按鈕不收（button.disabled）；推假時鐘到解鎖再按下一段。
const settle = (p: { button: { disabled?: boolean }; step(ms: number, count?: number): void }) => { for (let i = 0; i < 2000 && p.button.disabled; i++) p.step(16, 1); };
function page({ width = 390, height = 410, withContext = true } = {}) {
  const win = new FakeElement('section'), bar = new FakeElement('div'), button = new FakeElement('button'), log = new FakeElement('div');
  win.className = 'window combat-window';
  button.id = 'odinEyeToggle';
  log.id = 'log'; log.className = 'console';
  Object.assign(log, { offsetWidth: width, offsetHeight: height, offsetTop: 29 });
  bar.append(button); win.append(bar, log);
  log.append(row('你對 波利 造成 120 點傷害'), row('[拾取] 紅色藥水 × 1'));
  const document = {
    createElement: (tag: string) => { const e = new FakeElement(tag); e.withContext = withContext; return e; },
    getElementById: (id: string) => ({ odinEyeToggle: button, log } as Record<string, FakeElement>)[id] ?? null,
  };
  let clock = 1000;
  const frames: (() => void)[] = [];
  let rafCalls = 0;
  const step = (ms: number, count = 1) => {
    for (let i = 0; i < count; i++) { clock += ms; const due = frames.splice(0); for (const f of due) f(); }
  };
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
  const options = {
    document, button, log, window: win, storage,
    makeCanvas: (w: number, h: number) => { const c = new FakeElement('canvas'); c.width = w; c.height = h; c.withContext = withContext; return c; },
    now: () => clock,
    requestAnimationFrame: (fn: () => void) => { rafCalls += 1; frames.push(fn); return rafCalls; },
  };
  return { win, button, log, options, store, step, frames, rafCalls: () => rafCalls };
}

beforeEach(() => {
  drawCalls = [];
  FakeObserver.live = [];
  Object.assign(globalThis, { MutationObserver: FakeObserver, ResizeObserver: FakeObserver });
});

describe('奧丁之眼開關', () => {
  it('沒開眼時零成本：不排 rAF、不掛觀察者、不加圖層', () => {
    const p = page();
    const eye = odin.mount(p.options)!;
    expect(eye.state()).toMatchObject({ open: false, phase: 'closed', running: false, observing: false });
    expect(p.rafCalls()).toBe(0);
    expect(FakeObserver.live).toHaveLength(0);
    expect(p.win.children.some((c) => c.tagName === 'CANVAS')).toBe(false);
    expect(p.button.getAttribute('aria-pressed')).toBe('false');
  });

  it('按 ᛟ 開眼：按鈕按下、LOG 面板進入開眼狀態、記住開關、開始動畫', () => {
    const p = page();
    const eye = odin.mount(p.options)!;
    p.button.click();
    expect(p.button.getAttribute('aria-pressed')).toBe('true');
    expect(p.button.title).toBe('全開奧丁之眼'); // 三段（12/01）：半開時下一按是全開
    expect(p.win.classList.contains('odin-eye-open')).toBe(true);
    expect(p.store.get(odin.STORAGE_KEY)).toBe('1');
    expect(eye.state()).toMatchObject({ open: true, phase: 'open', running: true });
    const canvases = p.win.children.filter((c) => c.tagName === 'CANVAS');
    expect(canvases.map((c) => c.className).sort()).toEqual(['odin-eye-layer odin-eye-over', 'odin-eye-layer odin-eye-under']);
    // 下層畫布在 #log 前面（遊戲畫面在 LOG 底下），上層在後面
    expect(p.win.children.indexOf(canvases.find((c) => c.classes.has('odin-eye-under'))!)).toBeLessThan(p.win.children.indexOf(p.log));
    p.step(16, 120);
    expect(eye.state().frames).toBeGreaterThan(100);
  });

  it('每幀都問，但按鈕上的字和數字層的遮罩沒變就不重寫；一變就寫（g211-fps-main）', () => {
    const p = page();
    const eye = odin.mount(p.options)!;
    const layer = () => p.win.children.find((c) => c.className === 'odin-eye-damage')!;
    const seen = { button: 0, mask: 0 }, set = p.button.setAttribute.bind(p.button);
    p.button.setAttribute = (k, v) => { seen.button++; set(k, v); };
    p.button.click();
    p.step(16, 10);
    const early = String(layer().style.maskImage);
    expect(early).toContain('radial-gradient'); // 崩解中：數字層跟著震波前沿露出來
    p.step(16, 10);
    expect(String(layer().style.maskImage)).not.toBe(early);
    p.step(16, 200);
    expect(layer().style.maskImage).toBe('');
    let mask: unknown = '';
    Object.defineProperty(layer().style, 'maskImage', { configurable: true, get: () => mask, set: (v: unknown) => { seen.mask++; mask = v; } });
    seen.button = 0;
    p.step(16, 60);
    expect(seen).toEqual({ button: 0, mask: 0 });
    p.button.click(); settle(p);
    expect(p.button.title).toBe('關閉奧丁之眼');
    p.button.click(); // 關：過場中鎖著、寫著下一按是打開；跑完解鎖
    p.step(16, 1);
    expect([p.button.title, p.button.getAttribute('aria-pressed'), p.button.disabled]).toEqual(['打開奧丁之眼', 'false', true]);
    const back = new Set<unknown>(); // 收回時（先收全開那段、再收半開）遮罩又跟著前沿走
    while (p.button.disabled) { p.step(16, 1); back.add(mask); }
    expect([...back].filter((v) => String(v).includes('radial-gradient')).length).toBeGreaterThan(5);
    expect(p.button.disabled).toBe(false);
    expect(eye.state().open).toBe(false);
  });

  it('開眼後 LOG 文字仍在、未被遮的區域看得到；只挖掉右上角約四成', () => {
    const p = page();
    const eye = odin.mount(p.options)!;
    p.button.click();
    p.step(16, 200); // 崩解結束
    expect(p.log.children.map((r) => r.children[1].textContent)).toEqual(['你對 波利 造成 120 點傷害', '[拾取] 紅色藥水 × 1']);
    const mask = String(p.log.style.maskImage);
    expect(mask).toContain('url("data:image/png');
    expect(mask).not.toContain('radial-gradient'); // 崩完：只剩固定的碎片遮罩
    const f = eye.field()!;
    expect(f.revealRatio).toBeGreaterThan(0.33);
    expect(f.revealRatio).toBeLessThan(0.5);
    expect(f.S(f.W - 2, 2)).toBeLessThan(0); // 右上角露出遊戲畫面
    expect(f.S(4, f.H - 4)).toBeGreaterThan(0); // 左下角（最新訊息的開頭）仍是 LOG
    expect(f.S(4, 4)).toBeGreaterThan(0); // 左上角仍是 LOG
  });

  it('崩解中只有震波前沿以內被挖空（前沿從右上角往外擴）', () => {
    const p = page();
    odin.mount(p.options)!.toggle();
    p.step(16, 10);
    const r1 = Number(/transparent ([\d.]+)px/.exec(String(p.log.style.maskImage))?.[1]);
    p.step(16, 10);
    const r2 = Number(/transparent ([\d.]+)px/.exec(String(p.log.style.maskImage))?.[1]);
    expect(String(p.log.style.maskImage)).toContain(`circle at ${390}px 0px`);
    expect(r1).toBeGreaterThan(0);
    expect(r2).toBeGreaterThan(r1);
  });

  it('再按一次關閉：碎片反向復原，結束後狀態全部回到開眼前', () => {
    const p = page();
    const eye = odin.mount(p.options)!;
    p.button.click();
    p.step(16, 150);
    p.button.click(); settle(p); p.button.click(); // 三段（12/01）：半開 → 全開 → 關；R4b（12/05）：每段過場跑完才收下一下
    expect(eye.state().phase).toBe('closing');
    expect(p.button.getAttribute('aria-pressed')).toBe('false');
    expect(p.store.get(odin.STORAGE_KEY)).toBe('0');
    p.step(16, 10);
    expect(String(p.log.style.maskImage)).toContain('radial-gradient'); // 復原中：前沿往右上角收回
    p.step(16, 70);
    expect(eye.state()).toMatchObject({ open: false, phase: 'closed', running: false, observing: false, taken: 0 });
    expect(p.frames).toHaveLength(0);
    expect(p.log.style.maskImage).toBe('');
    expect(p.win.classList.contains('odin-eye-open')).toBe(false);
    expect(p.win.dataset.odinEye).toBeUndefined();
    expect(p.win.children.filter((c) => c.tagName === 'CANVAS').every((c) => c.hidden)).toBe(true);
    expect(p.log.children.map((r) => r.children[1].textContent)).toEqual(['你對 波利 造成 120 點傷害', '[拾取] 紅色藥水 × 1']);
  });

  it('上次開著：重開頁面直接回到開眼後的樣子（不重播震波）', () => {
    const p = page();
    p.store.set(odin.STORAGE_KEY, '1');
    const eye = odin.mount(p.options)!;
    expect(eye.state()).toMatchObject({ open: true, phase: 'open' });
    p.step(16, 1);
    expect(String(p.log.style.maskImage)).not.toContain('radial-gradient');
  });

  it('LOG 還沒排版（在別的分頁）時開關照樣記住，尺寸出現才開始畫', () => {
    const p = page({ width: 0, height: 0 });
    const eye = odin.mount(p.options)!;
    p.button.click();
    expect(p.button.getAttribute('aria-pressed')).toBe('true');
    expect(eye.state().phase).toBe('closed');
    expect(p.rafCalls()).toBe(0);
    Object.assign(p.log, { offsetWidth: 390, offsetHeight: 410 });
    for (const o of FakeObserver.live.slice()) o.callback([]);
    expect(eye.state().phase).toBe('open');
    p.step(400, 1); // R5（中控 12/05 裁定 1b）：距開眼那下未滿 0.4 s 的點擊不算；停手 0.4 s 再按
    p.button.click(); settle(p); p.button.click(); // 三段（12/01）：半開 → 全開 → 關；R4b（12/05）：每段過場跑完才收下一下
    p.step(16, 80);
    expect(eye.state()).toMatchObject({ open: false, phase: 'closed', running: false });
  });

  it('localStorage 讀寫都失敗時照樣能開關', () => {
    const p = page();
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('quota'); } };
    const eye = odin.mount({ ...p.options, storage: broken })!;
    expect(eye.state().open).toBe(false);
    p.button.click();
    expect(eye.state().phase).toBe('open');
    settle(p); p.button.click(); settle(p); p.button.click(); // 三段（12/01）：半開 → 全開 → 關；R4b（12/05）：每段過場跑完才收下一下
    p.step(16, 80);
    expect(eye.state().phase).toBe('closed');
  });

  it('沒有任何資料（角色、地圖、紙娃娃、畫布都沒有）時不丟例外', () => {
    for (const withContext of [true, false]) {
      const p = page({ withContext });
      const eye = odin.mount({ ...p.options, live: () => null, map: () => null, hero: () => null, position: () => null })!;
      expect(() => { p.button.click(); p.step(16, 150); }).not.toThrow();
      const q = page({ withContext });
      const boom = () => { throw new Error('x'); };
      const throwing = odin.mount({ ...q.options, live: boom, observed: boom, map: boom, hero: boom, position: boom })!;
      expect(() => { throwing.toggle(); q.step(16, 150); }).not.toThrow();
      expect(throwing.state().frames).toBeGreaterThan(100);
      expect(eye.state().phase).toBe('open');
    }
    expect(odin.mount({ document: { getElementById: () => null } })).toBeNull();
  });

  it('有角色與附近怪物／玩家時照樣畫得出來（含擊倒觸發光束脈衝）', () => {
    const p = page();
    const live = { map: 'prt_fild08', playerX: 100, playerY: 100, monsters: [{ id: 1, x: 103, y: 101, engaged: true }, { id: 2, x: 400, y: 400 }], players: [{ id: 9, x: 98, y: 102, name: '流浪的騎士' }] };
    const eye = odin.mount({ ...p.options, live: () => live, map: () => ({ width: 400, height: 400, background: { mode: 'COLLISION_MAP' } }), position: () => null })!;
    p.button.click();
    p.step(16, 150);
    const kill = row('[擊倒] 波利');
    expect(() => FakeObserver.live[0].callback([{ addedNodes: [kill] }])).not.toThrow();
    expect(eye.field()!.beams.some((b) => b.kick > 1000)).toBe(true);
    const replay = row('[擊倒] 瘋兔', 'event hurt combat-replay');
    const kicks = eye.field()!.beams.map((b) => b.kick);
    p.step(1000, 1);
    FakeObserver.live[0].callback([{ addedNodes: [replay, row('你對 波利 造成 5 點傷害')] }]);
    expect(eye.field()!.beams.map((b) => b.kick)).toEqual(kicks); // 歷史重播與一般訊息不觸發
  });
});


describe('可逆碎片時間軸', () => {
  it('關眼前沿確實縮回；開眼／關眼過場中再按都不收（R4b）', () => {
    const p = page();
    const eye = odin.mount(p.options)!;
    const radius = () => Number(/transparent ([\d.]+)px/.exec(String(p.log.style.maskImage))?.[1]);
    p.button.click(); p.step(600, 1);
    const forward = radius();
    p.button.click(); p.step(120, 1); // R4b（12/05）：開眼過場中再按不收，前沿照樣向外
    expect(eye.state()).toMatchObject({ open: true, phase: 'open', level: 'half' });
    expect(radius()).toBeGreaterThan(forward);
    settle(p); p.button.click(); settle(p); p.button.click(); p.step(0, 1); // 三段：半開 → 全開 → 關，每段跑完才收
    const closing = radius();
    p.step(180, 1);
    const backward = radius();
    expect(backward).toBeLessThan(closing);
    p.button.click(); p.step(120, 1); // 關眼過場中再按不收（取消 #566 反向），前沿繼續縮回
    expect(eye.state()).toMatchObject({ open: false, phase: 'closing' });
    expect(radius()).toBeLessThan(backward);
  });
});

describe('邊界與高度場（開啟時算一次）', () => {
  it('手機與桌面寬度都露出約四成、主角放在右上側的谷底平台', () => {
    for (const [w, h] of [[360, 300], [390, 410], [900, 520]]) {
      const f = odin.buildField(w, h);
      expect(f.revealRatio).toBeGreaterThan(0.33);
      expect(f.revealRatio).toBeLessThan(0.5);
      expect(f.S(f.win.x, f.win.y)).toBeLessThan(0);
      expect(f.win.x).toBeGreaterThan(w / 2);
      expect(f.win.y).toBeLessThan(h / 2);
      expect(f.collapseMs).toBeLessThan(1800);
    }
  });
});

// R5（中控 12/05 裁定 1b＋B；使用者 12/05 21:55「動畫的時候再按一下，它又關起來了」）：
// 1b 連按不換段——距上一下（含被鎖擋掉的）不到 0.4 s 不算；B 開眼請求還沒開始（LOG 還沒排版）也鎖，頁面不可見或 LOG 沒尺寸不鎖。
// 點按照真瀏覽器：pointerdown 一定冒泡到父層（disabled 也送，odin-eye-lock2 disabled-probe 實測），click 只在沒 disabled 時送到按鈕。
describe('R5 連按不換段（0.4 s）與開眼未開始也鎖', () => {
  const rig = (opts: Parameters<typeof page>[0] = {}) => {
    const p = page(opts), intents: boolean[] = [];
    const bar = p.button.parent!;
    Object.assign(p.button, { parentNode: bar, getBoundingClientRect: () => ({ left: 330, right: 380, top: 0, bottom: 29 }) });
    const eye = odin.mount({ ...p.options, onIntent: (on: boolean) => intents.push(on) }) as unknown as Omit<Controller, 'state'> & { state(): { level: string; phase: string; open: boolean } };
    const down = (x: number, y = 14) => { for (const f of bar.listeners.get('pointerdown') ?? []) (f as unknown as (e: object) => void)({ clientX: x, clientY: y }); };
    const tap = () => { down(350); if (!p.button.disabled) p.button.click(); };
    const at = () => ({ level: eye.state().level, phase: eye.state().phase, intents: intents.join() });
    return { ...p, eye, intents, tap, down, at };
  };

  it('開眼後每 80 ms 再連點 30 下（共 2.4 s，跨過半開解鎖點 2.38 s）：停在半開、只送 1 個 on；停 0.5 s 再點 → 全開', () => {
    const r = rig();
    let unlockedMidway = false;
    for (let i = 0; i <= 30; i++) { if (i > 0) { r.step(16, 5); if (!r.button.disabled) unlockedMidway = true; } r.tap(); }
    expect(unlockedMidway).toBe(true); // 連點確實跨過半開過場結束
    expect(r.at()).toEqual({ level: 'half', phase: 'open', intents: 'true' });
    r.step(16, 31); // 停手約 0.5 s
    r.tap();
    expect(r.at()).toEqual({ level: 'full', phase: 'open', intents: 'true' });
  });

  it('一直快速點 5 s 都停在第一段；停手 0.39 s 不算，滿 0.4 s 算', () => {
    const r = rig();
    for (let i = 0; i < 63; i++) { if (i > 0) r.step(16, 5); r.tap(); }
    expect(r.button.disabled).toBe(false);
    expect(r.at()).toEqual({ level: 'half', phase: 'open', intents: 'true' });
    r.step(390, 1); r.tap();
    expect(r.at().level).toBe('half'); // 0.39 s：仍算連按，而且這一下也重新起算
    r.step(400, 1); r.tap();
    expect(r.at().level).toBe('full');
  });

  it('正常間隔（每段跑完、停 0.4 s 以上）三段循環不變：關 → 半開 → 全開 → 關 → 半開', () => {
    const r = rig();
    const next = () => { settle(r); r.step(16, 30); r.tap(); };
    r.tap(); expect(r.at()).toEqual({ level: 'half', phase: 'open', intents: 'true' });
    next(); expect(r.at()).toEqual({ level: 'full', phase: 'open', intents: 'true' });
    next(); expect(r.at()).toMatchObject({ phase: 'closing', intents: 'true,false' });
    next(); expect(r.at()).toEqual({ level: 'half', phase: 'open', intents: 'true,false,true' });
  });

  it('鎖住時點在按鈕外（左、右、上、下）不算點按鈕：解鎖後第一下照常換段', () => {
    for (const [x, y] of [[300, 14], [390, 14], [350, -5], [350, 40]]) {
      const r = rig();
      r.tap();
      for (let i = 0; i < 400 && r.button.disabled; i++) { r.step(16, 5); r.down(x, y); }
      r.tap();
      expect(r.at().level, `${x},${y}`).toBe('full');
    }
  });

  it('B：開眼請求還沒開始（LOG 排版太小、start 失敗）時鎖住，按了不會取消；LOG 排好就開始並解鎖', () => {
    const r = rig({ width: 30 });
    r.tap();
    expect(r.eye.state()).toMatchObject({ open: true, phase: 'closed' }); // wanted、尚未開始
    expect(r.button.disabled).toBe(true);
    r.step(500, 1); r.tap();
    expect(r.at()).toMatchObject({ phase: 'closed', intents: 'true' }); // 沒被關掉、沒送 off
    r.log.offsetWidth = 390;
    for (const o of FakeObserver.live) o.callback([]);
    r.step(16, 1);
    expect(r.eye.state()).toMatchObject({ open: true, phase: 'open' });
    expect(r.button.disabled).toBe(false);
    r.step(500, 1); r.tap();
    expect(r.at()).toEqual({ level: 'full', phase: 'open', intents: 'true' });
  });

  it('B 上限：LOG 沒有尺寸或頁面隱藏時不鎖（不會永遠鎖住），按了照常取消', () => {
    for (const hide of [false, true]) {
      const r = rig({ width: hide ? 30 : 0 });
      if (hide) (r.options.document as { visibilityState?: string }).visibilityState = 'hidden';
      r.tap();
      expect(r.eye.state()).toMatchObject({ open: true, phase: 'closed' });
      expect(r.button.disabled).toBe(false);
      r.step(500, 1); r.tap();
      expect(r.at()).toMatchObject({ phase: 'closed', intents: 'true,false' });
    }
  });
});
