import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { runInNewContext } from 'node:vm';
import '../../ops/ro-stack/dashboard/map-zoom.js';
import '../../ops/ro-stack/dashboard/world-map-grid.js';
import { playerPageSource } from '../../scripts/lib/player-page-source.mjs';

// G8L-212 M1: real 彩虹橋 grid cells + real MapZoom on the stage, with the panel making the
// stage inert like app.js showWorldMapDetail. Taps follow browser hit testing: an inert
// stage never receives them.
const browser = globalThis as typeof globalThis & {
  MapZoom: typeof import('../../ops/ro-stack/dashboard/map-zoom.js');
  RainbowWorldMap: typeof import('../../ops/ro-stack/dashboard/world-map-grid.js');
};
const { MapZoom, RainbowWorldMap } = browser;

interface FakeDocument {
  createElement(tag: string): El;
}
interface FakeEvent {
  type: string;
  target: El;
  stopPropagation(): void;
  preventDefault(): void;
  pointerId?: number;
  clientX?: number;
  clientY?: number;
  timeStamp?: number;
  detail?: number;
}
type Listener = (event: FakeEvent) => void;
class El {
  children: El[] = [];
  parent: El | null = null;
  listeners: { type: string; fn: Listener; capture: boolean }[] = [];
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  attributes: Record<string, string> = {};
  classes = new Set<string>();
  classList = {
    add: (...c: string[]) => c.forEach((x) => this.classes.add(x)),
    remove: (...c: string[]) => c.forEach((x) => this.classes.delete(x)),
    contains: (c: string) => this.classes.has(c),
  };
  onclick: Listener | null = null;
  inert = false;
  type = '';
  id = '';
  title = '';
  textContent = '';
  offsetWidth = 500;
  offsetHeight = 400;
  constructor(public ownerDocument: FakeDocument, public tagName = 'div') {}
  set className(value: string) {
    this.classes = new Set(value.split(/\s+/).filter(Boolean));
  }
  get className() {
    return [...this.classes].join(' ');
  }
  append(...kids: El[]) {
    for (const kid of kids) {
      kid.parent = this;
      this.children.push(kid);
    }
  }
  replaceChildren(...kids: El[]) {
    this.children = [];
    this.append(...kids);
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }
  addEventListener(type: string, fn: Listener, options?: boolean | { capture?: boolean }) {
    const capture = options === true || (typeof options === 'object' && !!options.capture);
    this.listeners.push({ type, fn, capture });
  }
  matches(selector: string) {
    return selector.startsWith('.') ? this.classes.has(selector.slice(1)) : this.tagName === selector;
  }
  closest(selector: string): El | null {
    if (this.matches(selector)) return this;
    return this.parent?.closest(selector) ?? null;
  }
  querySelector(selector: string): El | null {
    for (const kid of this.children) {
      if (kid.matches(selector)) return kid;
      const found = kid.querySelector(selector);
      if (found) return found;
    }
    return null;
  }
  getBoundingClientRect() {
    const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(this.style.transform ?? '');
    return { left: m ? Number(m[1]) : 0, top: m ? Number(m[2]) : 0 };
  }
  setPointerCapture() {}
  focus() {}
  // Capture from the root down, then target and bubble, honouring stopPropagation.
  dispatch(type: string, init: Partial<FakeEvent>) {
    let stopped = false;
    const event = { type, target: this, stopPropagation: () => { stopped = true; }, preventDefault() {}, ...init };
    const path: El[] = [this];
    for (let ancestor = this.parent; ancestor; ancestor = ancestor.parent) path.push(ancestor);
    for (const e of [...path].reverse()) {
      for (const l of e.listeners) if (l.type === type && l.capture && !stopped) l.fn(event);
      if (stopped) return;
    }
    for (const e of path) {
      for (const l of e.listeners) if (l.type === type && !l.capture) l.fn(event);
      if (type === 'click' && e.onclick) e.onclick(event);
      if (stopped) return;
    }
  }
}

const config = (() => {
  const context: { RainbowWorldMapConfig?: unknown } = {};
  runInNewContext(fs.readFileSync('ops/ro-stack/dashboard/world-map-grid-config.js', 'utf8'), context);
  return context.RainbowWorldMapConfig;
})();
const data = JSON.parse(fs.readFileSync('public/ro/data/map-info.json', 'utf8'));

describe('彩虹橋 grid cell tap vs double tap', () => {
  let doc: FakeDocument;
  beforeEach(() => {
    vi.useFakeTimers();
    doc = { createElement: (tag: string) => new El(doc, tag) };
    vi.stubGlobal('document', doc);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const setup = () => {
    const layout = new El(doc), stage = new El(doc), canvas = new El(doc), nodes = new El(doc), detail = new El(doc);
    stage.className = 'world-map-stage';
    detail.className = 'world-map-detail hidden';
    canvas.append(nodes);
    stage.append(canvas);
    layout.append(stage, detail);
    // Same wiring as app.js worldMapZoom.
    const zoom = MapZoom.attach({
      viewport: stage, content: canvas, label: '彩虹橋地圖',
      onGesture: () => RainbowWorldMap.cancelPendingTap(),
    });
    const show = () => { detail.classList.remove('hidden'); stage.inert = true; };
    const close = () => { detail.classList.add('hidden'); stage.inert = false; };
    const mount = () => RainbowWorldMap.mount({
      view: { ...data.worldMap, maps: data.maps }, config, nodes, detail,
      image: { complete: true, naturalWidth: 1280 }, select: () => undefined, show, close,
    });
    mount();
    const cell = nodes.children[0];
    expect(cell.classes.has('rainbow-cell')).toBe(true);
    // A real tap: pointerdown/pointerup then click (detail 1) on whatever hit testing reaches.
    const tap = (target: El, x = 100, y = 100) => {
      if (target.closest('.world-map-stage')?.inert) return;
      const at = { pointerId: 1, clientX: x, clientY: y, timeStamp: Date.now() };
      target.dispatch('pointerdown', at);
      target.dispatch('pointerup', at);
      target.dispatch('click', { ...at, detail: 1 });
    };
    const panelOpen = () => !detail.classes.has('hidden');
    return { stage, canvas, cell, detail, zoom, tap, panelOpen, mount };
  };

  it('double tap on a cell zooms in, double tap again returns to fit, panel never opens', () => {
    const { stage, cell, tap, panelOpen } = setup();
    tap(cell);
    vi.advanceTimersByTime(120);
    tap(cell);
    expect(stage.dataset.mapZoom).toBe('2.00');
    vi.advanceTimersByTime(1000);
    expect(panelOpen()).toBe(false);
    expect(stage.inert).toBe(false);
    tap(cell);
    vi.advanceTimersByTime(120);
    tap(cell);
    expect(stage.dataset.mapZoom).toBe('1.00');
    vi.advanceTimersByTime(1000);
    expect(panelOpen()).toBe(false);
  });

  it('single tap opens the panel after the double-tap window without zooming', () => {
    const { stage, cell, tap, panelOpen } = setup();
    tap(cell);
    vi.advanceTimersByTime(MapZoom.TAP_MS - 1);
    expect(panelOpen()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(panelOpen()).toBe(true);
    expect(stage.inert).toBe(true);
    expect(stage.dataset.mapZoom).toBe('1.00');
  });

  it('a drag across a cell never opens the panel', () => {
    const { stage, cell, panelOpen } = setup();
    cell.dispatch('pointerdown', { pointerId: 1, clientX: 100, clientY: 100, timeStamp: Date.now() });
    cell.dispatch('pointermove', { pointerId: 1, clientX: 160, clientY: 100 });
    cell.dispatch('pointerup', { pointerId: 1, clientX: 160, clientY: 100, timeStamp: Date.now() });
    cell.dispatch('click', { clientX: 160, clientY: 100, timeStamp: Date.now(), detail: 1 });
    vi.advanceTimersByTime(1000);
    expect(panelOpen()).toBe(false);
    expect(stage.dataset.mapZoom).toBe('1.00');
  });

  it('a pending single tap is cancelled by closing, reopening, redrawing or dragging the map', () => {
    // Normalize CRLF checkouts, then take only the brace-matched block after the marker.
    const app = playerPageSource().replace(/\r\n?/g, '\n');
    const block = (marker: string) => {
      const at = app.indexOf(marker);
      expect(at).toBeGreaterThanOrEqual(0);
      const open = app.indexOf('{', at + marker.length);
      let depth = 0;
      for (let i = open; i < app.length; i += 1) {
        if (app[i] === '{') depth += 1;
        else if (app[i] === '}' && --depth === 0) return app.slice(open, i + 1);
      }
      throw new Error(`unbalanced block after ${marker}`);
    };
    expect(block('\nfunction closeWorldMap() ')).toContain('RainbowWorldMap.cancelPendingTap()');
    expect(block('\nasync function openWorldMap() ')).toContain('RainbowWorldMap.cancelPendingTap()');
    const worldMapZoom = block('\nconst worldMapZoom = globalThis.MapZoom?.attach(');
    expect(worldMapZoom).toContain("content: $('#worldMapCanvas'),");
    expect(worldMapZoom).toContain('onGesture: () => RainbowWorldMap.cancelPendingTap(),');
    const { stage, cell, tap, panelOpen, mount } = setup();
    const cases: [string, () => void][] = [
      ['close or reopen', () => RainbowWorldMap.cancelPendingTap()],
      ['redraw', () => mount()],
      ['drag', () => {
        stage.dispatch('pointerdown', { pointerId: 2, clientX: 300, clientY: 200, timeStamp: Date.now() });
        stage.dispatch('pointermove', { pointerId: 2, clientX: 340, clientY: 200 });
        stage.dispatch('pointerup', { pointerId: 2, clientX: 340, clientY: 200, timeStamp: Date.now() });
        stage.dispatch('click', { clientX: 340, clientY: 200, timeStamp: Date.now(), detail: 1 });
      }],
    ];
    for (const [, interrupt] of cases) {
      tap(cell);
      vi.advanceTimersByTime(150);
      interrupt();
      vi.advanceTimersByTime(1000);
      expect(panelOpen()).toBe(false);
      expect(stage.inert).toBe(false);
    }
  });

  it('double tap from a cell edge onto the background zooms and never opens the panel', () => {
    const { stage, canvas, cell, tap, panelOpen } = setup();
    tap(cell, 100, 100);
    vi.advanceTimersByTime(220);
    tap(canvas, 106, 100);
    expect(stage.dataset.mapZoom).toBe('2.00');
    vi.advanceTimersByTime(1000);
    expect(panelOpen()).toBe(false);
    expect(stage.inert).toBe(false);
  });

  it('keyboard activation opens the panel at once', () => {
    const { cell, panelOpen } = setup();
    cell.dispatch('click', { clientX: 0, clientY: 0, timeStamp: Date.now(), detail: 0 });
    expect(panelOpen()).toBe(true);
  });
});
