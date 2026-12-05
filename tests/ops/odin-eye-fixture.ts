// Bounded DOM/canvas fixture with a manually advanced animation clock (no wall-clock waits).
export type Call = [string, unknown[]];
export class Element {
  children: Element[] = [];
  parentNode: Element | null = null;
  className = ''; textContent = ''; nodeValue: string | null = null;
  dataset: Record<string, string> = {}; attributes = new Map<string, string>();
  listeners = new Map<string, (() => void)[]>();
  hidden = false; disabled = false; width = 0; height = 0; offsetWidth = 390; offsetHeight = 410;
  style: Record<string, unknown> = { removeProperty(k: string) { delete this[k]; }, setProperty(k: string, v: string) { this[k] = v; } };
  constructor(public tagName: string, public calls: Call[]) {}
  get parentElement() { return this.parentNode; }
  get childNodes() { return this.children; }
  get classList() {
    return { contains: (c: string) => this.className.split(' ').includes(c),
      add: (c: string) => { if (!this.classList.contains(c)) this.className += ' ' + c; },
      remove: (c: string) => { this.className = this.className.split(' ').filter(x => x !== c).join(' '); },
      toggle: (c: string, on: boolean) => on ? this.classList.add(c) : this.classList.remove(c) };
  }
  append(...nodes: Element[]) { for (const n of nodes) { n.remove(); n.parentNode = this; this.children.push(n); } }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(n => n !== this); this.parentNode = null; }
  contains(n: Element): boolean { return n === this || this.children.some(c => c.contains(n)); }
  before(n: Element) { const p = this.parentNode!; n.parentNode = p; p.children.splice(p.children.indexOf(this), 0, n); }
  after(n: Element) { const p = this.parentNode!; n.parentNode = p; p.children.splice(p.children.indexOf(this) + 1, 0, n); }
  replaceWith(...nodes: Element[]) { const p = this.parentNode; if (!p) return; const i = p.children.indexOf(this); for (const n of nodes) n.remove(); p.children.splice(i, 1, ...nodes); for (const n of nodes) n.parentNode = p; this.parentNode = null; }
  splitText(i: number) { const n = new Element('#text', this.calls); n.nodeValue = this.nodeValue!.slice(i); this.nodeValue = this.nodeValue!.slice(0, i); this.after(n); return n; }
  normalize() {}
  setAttribute(k: string, v: string) { this.attributes.set(k, v); }
  getAttribute(k: string) { return this.attributes.get(k); }
  addEventListener(k: string, f: () => void) { this.listeners.set(k, [...(this.listeners.get(k) ?? []), f]); }
  click() { for (const f of this.listeners.get('click') ?? []) f(); }
  closest(s: string): Element | null { return this.classList.contains(s.slice(1)) ? this : this.parentNode?.closest(s) ?? null; }
  querySelector(s: string) { return this.children.find(c => c.tagName === s) ?? null; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 390, bottom: 410, width: 390, height: 410 }; }
  toDataURL() { return 'data:image/png;base64,AAAA'; }
  getContext() {
    const calls = this.calls;
    const target: Record<string, unknown> = {
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }),
    };
    return new Proxy(target, { get: (t, k) => k in t ? t[String(k)] : (...a: unknown[]) => { calls.push([String(k), a]); }, set: (t, k, v) => { t[String(k)] = v; return true; } });
  }
}
export function fixture() {
  const calls: Call[] = [], observers: Observer[] = [], listeners = new Map<string, () => void>();
  const element = (tag: string) => new Element(tag, calls);
  const body = element('body'), panel = element('section'), win = element('section'), log = element('div'), button = element('button');
  panel.className = 'panel'; win.className = 'combat-window'; body.append(panel); panel.append(win); win.append(button, log);
  const document = {
    body, visibilityState: 'visible', createElement: element,
    createElementNS: () => { const svg = element('svg'); svg.append(element('feImage')); return svg; },
    addEventListener: (k: string, f: () => void) => listeners.set(k, f),
    createRange: () => ({ setStart() {}, setEnd() {}, getBoundingClientRect: () => ({ left: 0, right: 8, top: 0, bottom: 10, width: 8 }) }),
    createTreeWalker: (row: Element) => { const nodes: Element[] = []; const walk = (e: Element) => { for (const c of e.children) { if (c.nodeValue !== null) nodes.push(c); walk(c); } }; walk(row); return { nextNode: () => nodes.shift() }; },
  };
  class Observer {
    active = true;
    constructor(public callback: (records: unknown[]) => void) { observers.push(this); }
    observe() {} disconnect() { this.active = false; }
  }
  let clock = 1000, id = 0;
  const frames = new Map<number, () => void>();
  const options = {
    document, window: win, log, button, storage: { getItem: () => null, setItem() {} },
    makeCanvas: (w: number, h: number) => { const c = element('canvas'); c.width = w; c.height = h; return c; },
    now: () => clock, requestAnimationFrame: (f: () => void) => { frames.set(++id, f); return id; },
    cancelAnimationFrame: (id: number) => frames.delete(id),
    live: () => ({ map: 'prt_fild08', playerX: 100, playerY: 100, monsters: [], players: [] }),
  };
  const step = (ms = 16) => { clock += ms; const due = [...frames.values()]; frames.clear(); for (const f of due) f(); };
  const kill = () => { const row = element('div'), msg = element('span'); row.className = 'event'; msg.textContent = '[擊倒] 波利'; row.append(msg); for (const o of observers.filter(o => o.active)) o.callback([{ addedNodes: [row] }]); };
  const resize = () => { for (const o of observers.filter(o => o.active)) o.callback([]); };
  const globals = { MutationObserver: Observer, ResizeObserver: Observer, Image: class { onload?: () => void; set src(_src: string) { this.onload?.(); } } };
  const observing = () => observers.filter(o => o.active).map(o => o.callback);
  return { calls, element, body, panel, win, log, button, document, options, step, kill, resize, globals, frames, listeners, observers: observing };
}
