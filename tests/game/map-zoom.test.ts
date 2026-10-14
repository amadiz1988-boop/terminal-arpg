/* oxlint-disable typescript/no-explicit-any, typescript/no-this-alias -- test doubles for browser globals */
import { describe, expect, it } from 'vitest';
import '../../ops/ro-stack/dashboard/map-zoom.js';

// G8L-212 in-window zoom for the minimap and the 彩虹橋 grid map.
const MapZoom = (globalThis as any).MapZoom;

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
});

// Minimal DOM double: enough for attach() buttons, wheel, drag and the hide/show observer.
class FakeElement {
  children: FakeElement[] = [];
  listeners = new Map<string, ((event: any) => void)[]>();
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
  constructor(public ownerDocument: any) {}
  append(child: FakeElement) {
    child.parent = this;
    this.children.push(child);
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }
  addEventListener(type: string, fn: (event: any) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  closest(selector: string): FakeElement | null {
    const cls = selector.replace(/^\./, '');
    for (let e: FakeElement | null = this; e; e = e.parent)
      if (e.classes.has(cls) || e.className === cls) return e;
    return null;
  }
  getBoundingClientRect() {
    const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(this.style.transform ?? '');
    return { left: m ? Number(m[1]) : 0, top: m ? Number(m[2]) : 0 };
  }
  setPointerCapture() {}
  fire(type: string, init: Record<string, unknown> = {}) {
    const event = { type, target: this, preventDefault() {}, stopPropagation() {}, timeStamp: 0, ...init };
    for (let e: FakeElement | null = this; e; e = e.parent)
      for (const fn of e.listeners.get(type) ?? []) fn(event);
  }
}

describe('map zoom controller', () => {
  const setup = () => {
    const doc = { createElement: () => new FakeElement(doc) };
    const viewport = new FakeElement(doc), content = new FakeElement(doc);
    viewport.append(content);
    const observers: (() => void)[] = [];
    (globalThis as any).ResizeObserver = class {
      constructor(private fn: () => void) {}
      observe() {
        observers.push(this.fn);
      }
    };
    const zoom = MapZoom.attach({ viewport, content, label: '小地圖' });
    delete (globalThis as any).ResizeObserver;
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
