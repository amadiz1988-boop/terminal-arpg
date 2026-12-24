import { describe, expect, it, vi } from 'vitest';
import '../../ops/ro-stack/dashboard/map-zoom.js';

// G8L-212 in-window zoom for the minimap and the 彩虹橋 grid map.
const MapZoom = (globalThis as typeof globalThis & {
  MapZoom: typeof import('../../ops/ro-stack/dashboard/map-zoom.js');
}).MapZoom;

describe('map zoom model', () => {
  const fitted = () => {
    const model = MapZoom.createModel();
    model.setSize(400, 300);
    return model;
  };

  it('starts at fit and cannot zoom out below fit', () => {
    const model = fitted();
    model.zoomOut();
    model.zoomAt(0.1, 10, 10);
    expect(model.state).toMatchObject({ scale: 1, x: 0, y: 0 });
  });

  it('clamps zoom in at 3x', () => {
    const model = fitted();
    for (let i = 0; i < 10; i += 1) model.zoomIn();
    expect(model.state.scale).toBe(3);
    model.zoomAt(5, 0, 0);
    expect(model.state.scale).toBe(3);
  });

  it('keeps the zoom point fixed and bounds drag inside the window', () => {
    const model = fitted();
    model.zoomAt(2, 100, 100);
    expect(model.state).toMatchObject({ scale: 2, x: -100, y: -100 });
    model.panBy(10_000, 10_000);
    expect(model.state).toMatchObject({ x: 0, y: 0 });
    model.panBy(-10_000, -10_000);
    expect(model.state).toMatchObject({ x: -400, y: -300 });
  });

  it('reset and double tap return to fit', () => {
    const model = fitted();
    model.toggleAt(200, 150);
    expect(model.state.scale).toBe(2);
    model.toggleAt(200, 150);
    expect(model.state).toMatchObject({ scale: 1, x: 0, y: 0 });
    model.zoomIn();
    model.panBy(-50, -50);
    model.reset();
    expect(model.state).toMatchObject({ scale: 1, x: 0, y: 0 });
  });

  it('closing (size 0) and reopening returns to fit', () => {
    const model = fitted();
    model.zoomIn();
    model.panBy(-80, -80);
    model.setSize(0, 0);
    model.setSize(400, 300);
    expect(model.state).toMatchObject({ scale: 1, x: 0, y: 0 });
  });

  // The 彩虹橋 map: 800x600 in a 300x400 window whose upper 100 and lower 40 px lie under other things.
  const covering = () => {
    const model = MapZoom.createModel();
    model.setSize(800, 600, { width: 300, height: 400, top: 100, bottom: 40 } as never);
    return model;
  };

  it('a map larger than its window opens on the home point, in the middle of the free part', () => {
    const model = covering();
    model.setHome(0.5, 0.5);
    expect(model.state).toMatchObject({ scale: 1, x: 150 - 400, y: 230 - 300 });
    model.panBy(60, 20);
    model.zoomIn();
    model.reset();
    expect(model.state).toMatchObject({ scale: 1, x: -250, y: -70 });
    model.setHome(0, 1);
    expect(model.state).toMatchObject({ x: 0, y: 360 - 600 });
  });

  it('at fit it drags until each edge reaches the free part, never further', () => {
    const model = covering();
    model.panBy(10_000, 10_000);
    expect(model.state).toMatchObject({ scale: 1, x: 0, y: 100 });
    model.panBy(-10_000, -10_000);
    expect(model.state).toMatchObject({ scale: 1, x: 300 - 800, y: 360 - 600 });
    model.zoomAt(2, 0, 0);
    model.panBy(-10_000, -10_000);
    expect(model.state).toMatchObject({ scale: 2, x: 300 - 1600, y: 360 - 1200 });
  });

  it('the + key zooms about the middle of the window, not of the map', () => {
    const model = covering();
    model.setHome(0.5, 0.5);
    model.zoomIn();
    expect(model.state).toMatchObject({ scale: 1.5, x: 150 - 400 * 1.5, y: 200 - 270 * 1.5 });
  });
});

// Minimal DOM double: enough for attach() buttons, wheel, drag and the hide/show observer.
interface FakeDocument {
  createElement(): FakeElement;
}
interface FakeEvent {
  type: string;
  target: FakeElement;
  preventDefault(): void;
  stopPropagation(): void;
  timeStamp: number;
  pointerId?: number;
  clientX?: number;
  clientY?: number;
  deltaY?: number;
}
class FakeElement {
  children: FakeElement[] = [];
  listeners = new Map<string, ((event: FakeEvent) => void)[]>();
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  attributes: Record<string, string> = {};
  classes = new Set<string>();
  classList = { add: (c: string) => this.classes.add(c) };
  type = '';
  textContent = '';
  className = '';
  parent: FakeElement | null = null;
  offsetWidth = 400;
  offsetHeight = 300;
  constructor(public ownerDocument: FakeDocument) {}
  append(child: FakeElement) {
    child.parent = this;
    this.children.push(child);
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }
  addEventListener(type: string, fn: (event: FakeEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  closest(selector: string): FakeElement | null {
    const cls = selector.replace(/^\./, '');
    if (this.classes.has(cls) || this.className === cls) return this;
    return this.parent?.closest(selector) ?? null;
  }
  getBoundingClientRect() {
    const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(this.style.transform ?? '');
    return { left: m ? Number(m[1]) : 0, top: m ? Number(m[2]) : 0 };
  }
  setPointerCapture() {}
  fire(type: string, init: Partial<FakeEvent> = {}) {
    const event = { type, target: this, preventDefault() {}, stopPropagation() {}, timeStamp: 0, ...init };
    const path: FakeElement[] = [this];
    for (let ancestor = this.parent; ancestor; ancestor = ancestor.parent) path.push(ancestor);
    for (const e of path)
      for (const fn of e.listeners.get(type) ?? []) fn(event);
  }
}

describe('map zoom controller', () => {
  const setup = () => {
    const doc: FakeDocument = { createElement: () => new FakeElement(doc) };
    const viewport = new FakeElement(doc), content = new FakeElement(doc);
    viewport.append(content);
    const observers: (() => void)[] = [];
    vi.stubGlobal('ResizeObserver', class {
      constructor(private fn: () => void) {}
      observe() {
        observers.push(this.fn);
      }
    });
    const zoom = MapZoom.attach({ viewport, content, label: '小地圖' });
    vi.unstubAllGlobals();
    const [plus, minus, reset] = viewport.children.find((c) => c.className === 'map-zoom-controls')!.children;
    return { viewport, content, zoom, plus, minus, reset, resize: () => observers.forEach((fn) => fn()) };
  };

  it('+, - and reset buttons drive the content transform', () => {
    const { viewport, content, plus, minus, reset } = setup();
    expect([plus, minus, reset].map((b) => b.attributes['aria-label'])).toEqual(['小地圖放大', '小地圖縮小', '小地圖重設']);
    plus.fire('click');
    expect(viewport.dataset.mapZoom).toBe('1.50');
    for (let i = 0; i < 5; i += 1) plus.fire('click');
    expect(viewport.dataset.mapZoom).toBe('3.00');
    minus.fire('click');
    expect(viewport.dataset.mapZoom).toBe('2.00');
    reset.fire('click');
    expect(viewport.dataset.mapZoom).toBe('1.00');
    expect(content.style.transform).toBe('');
    for (let i = 0; i < 5; i += 1) minus.fire('click');
    expect(viewport.dataset.mapZoom).toBe('1.00');
  });

  it('cover: the window size and its CSS padding are the free part; home places the map', () => {
    vi.stubGlobal('getComputedStyle', () => ({ paddingTop: '50px', paddingBottom: '30px' }));
    const doc: FakeDocument = { createElement: () => new FakeElement(doc) };
    const viewport = new FakeElement(doc), content = new FakeElement(doc);
    Object.assign(viewport, { clientWidth: 200, clientHeight: 280, offsetWidth: 200, offsetHeight: 280 });
    viewport.append(content);
    const onMove = vi.fn();
    const zoom = MapZoom.attach({ viewport, content, cover: true, onMove });
    zoom.home(0.5, 0.5);
    expect(content.style.transform).toBe('translate(-100px, 0px) scale(1)');
    expect(onMove).toHaveBeenLastCalledWith(zoom.model);
    // The content's top may come 40 px lower than the free part's when a home asks for it.
    zoom.home(0.5, 0, 40);
    vi.unstubAllGlobals();
    expect(content.style.transform).toBe('translate(-100px, 90px) scale(1)');
  });

  it('wheel zooms, drag stays bounded, hide and reopen returns to fit', () => {
    const { viewport, content, zoom, resize } = setup();
    for (let i = 0; i < 20; i += 1) content.fire('wheel', { deltaY: -100, clientX: 200, clientY: 150 });
    expect(viewport.dataset.mapZoom).toBe('3.00');
    content.fire('pointerdown', { pointerId: 1, clientX: 0, clientY: 0 });
    content.fire('pointermove', { pointerId: 1, clientX: 5000, clientY: 5000 });
    content.fire('pointerup', { pointerId: 1, clientX: 5000, clientY: 5000 });
    expect(zoom.model.state).toMatchObject({ x: 0, y: 0 });
    content.fire('pointerdown', { pointerId: 2, clientX: 0, clientY: 0 });
    content.fire('pointermove', { pointerId: 2, clientX: -5000, clientY: -5000 });
    content.fire('pointerup', { pointerId: 2, clientX: -5000, clientY: -5000 });
    expect(zoom.model.state).toMatchObject({ x: -800, y: -600 });
    content.offsetWidth = 0;
    content.offsetHeight = 0;
    resize();
    content.offsetWidth = 400;
    content.offsetHeight = 300;
    resize();
    expect(viewport.dataset.mapZoom).toBe('1.00');
    expect(content.style.transform).toBe('');
  });
});
