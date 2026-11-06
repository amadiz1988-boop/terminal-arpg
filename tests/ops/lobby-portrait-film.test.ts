// Portrait lobby films in the shared film stage, without a browser: the shake is the same share of the frame on any film, each sin runs on its own timeline, idleEnd narrows reactions,
// and a portrait film without a cutout gets its shock from the stage (UI signal, camera, flash) while a landscape or cutout film keeps its old output. Only the DOM/media sink is fake;
// filmStage and the registry run for real. Time is driven by setting video.currentTime and running the requestAnimationFrame callback by hand (no sleeping).
// The real page, its pixels and rectangles are in lobby-portrait-browser.test.ts.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {impactCamera, shockCamera, subjectAt, filmStage} from '../../ops/ro-stack/dashboard/film-stage.mjs';

interface Fake {
  tag: string; className: string; dataset: Record<string, string>; attrs: Record<string, string>; children: Fake[]; hidden?: boolean; isConnected: boolean; src?: string; parent?: Fake;
  style: Record<string, string> & {setProperty(k: string, v: string): void; removeProperty(k: string): void};
  listeners: Record<string, Array<(e?: unknown) => void>>; readyState: number; currentTime: number; duration: number; videoWidth: number; videoHeight: number; clientWidth: number; clientHeight: number; paused: boolean; seeking: boolean; offsetWidth: number;
  classList: {add(...c: string[]): void; remove(...c: string[]): void; contains(c: string): boolean; toggle(c: string, on?: boolean): void};
  setAttribute(k: string, v: string): void; removeAttribute(): void; append(...x: Fake[]): void; prepend(...x: Fake[]): void; before(x: Fake): void; remove(): void;
  addEventListener(t: string, f: (e?: unknown) => void, o?: unknown): void; removeEventListener(): void; play(): Promise<void>; pause(): void; load(): void;
  getBoundingClientRect(): {left: number; top: number; width: number; height: number}; getContext(): {drawImage: () => void}; requestVideoFrameCallback?: (f: (now: number, meta: {mediaTime: number}) => void) => number; cancelVideoFrameCallback?: () => void;
}
const created: Fake[] = [];
const node = (tag: string): Fake => {
  const classes = new Set<string>();
  const n = {
    tag, className: '', dataset: {}, attrs: {}, children: [] as Fake[], isConnected: true, listeners: {} as Record<string, Array<(e?: unknown) => void>>, readyState: 0, currentTime: 0, duration: 0, videoWidth: 0, videoHeight: 0, clientWidth: 0, clientHeight: 0, paused: true, seeking: false, offsetWidth: 0,
    style: {setProperty() {}, removeProperty() {}} as unknown as Fake['style'],
    classList: {add: (...c: string[]) => c.forEach(x => classes.add(x)), remove: (...c: string[]) => c.forEach(x => classes.delete(x)), contains: (c: string) => classes.has(c) || n.className.split(' ').includes(c), toggle: (c: string, on?: boolean) => void (on ?? !classes.has(c) ? classes.add(c) : classes.delete(c))},
    setAttribute(k: string, v: string) { n.attrs[k] = v; }, removeAttribute() {}, append(...x: Fake[]) { n.children.push(...x); x.forEach(c => { c.parent = n; }); }, prepend(...x: Fake[]) { n.children.unshift(...x); x.forEach(c => { c.parent = n; }); },
    before(x: Fake) { const list = n.parent!.children; list.splice(list.indexOf(n), 0, x); x.parent = n.parent; }, remove() { n.isConnected = false; },
    addEventListener(t: string, f: (e?: unknown) => void) { (n.listeners[t] ??= []).push(f); }, removeEventListener() {}, play() { n.paused = false; return Promise.resolve(); }, pause() { n.paused = true; }, load() {},
    getBoundingClientRect: () => ({left: 0, top: 0, width: n.clientWidth, height: n.clientHeight}), getContext: () => ({drawImage: draws}),
  } as unknown as Fake;
  created.push(n);
  return n;
};
const draws = vi.fn();
let frame: (() => void) | null = null, reduced = false;
const quakes: string[] = [];
const META = (root: string) => ({querySelector: (selector: string) => selector === 'meta[name="auction-asset-root"]' ? {content: root} : null});
beforeEach(() => {
  created.length = 0; quakes.length = 0; reduced = false; draws.mockClear();
  vi.stubGlobal('document', {createElement: node, addEventListener() {}, removeEventListener() {}, hidden: false, body: node('body'), ...META('/assets/')});
  vi.stubGlobal('window', {matchMedia: () => ({matches: reduced})});
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => { frame = f; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => { frame = null; });
});
afterEach(() => vi.unstubAllGlobals());

const TIMING = {shockAt: 12, hitAt: 12.2, shockEnd: 18.2, idleEnd: 6};
const FOCUS = {idle: [0.4, 0.3], shock: [0.55, 0.28]}, SUBJECT = {idle: {point: [0.4, 0.3]}, shock: {point: [0.55, 0.28]}};
const FILM = {id: 'x', src: '/film.mp4', poster: '/poster.jpg'};
type Stage = {video: Fake; shock(): void; react(x: number, y: number): boolean; dispose(): void};
type StageOptions = Record<string, unknown> & {size?: [number, number]; box?: [number, number]};
function mount({size = [720, 1246], box = [390, 844], ...options}: StageOptions = {}) {
  const scene = node('div');
  scene.clientWidth = box[0]; scene.clientHeight = box[1];
  const calls: unknown[][] = [];
  const stage = (filmStage as unknown as (s: Fake, o: Record<string, unknown>) => Stage)(scene, {film: FILM, timing: TIMING, ambient: 'full-loop', music: false, className: 'lobby', focus: FOCUS, focusMode: 'subject', subject: SUBJECT, onShockWindow: (...a: unknown[]) => calls.push(a), ...options});
  const {video} = stage;
  Object.assign(video, {videoWidth: size[0], videoHeight: size[1], clientWidth: box[0], clientHeight: box[1], readyState: 2, duration: 19});
  for (const listener of video.listeners.loadedmetadata ?? []) listener();
  const at = (t: number) => { video.currentTime = t; for (const listener of video.listeners.timeupdate ?? []) listener(); frame!(); };
  const part = (cls: string) => scene.children.find(child => child.className === cls);
  return {scene, stage, video, calls, at, part};
}
const scaleOf = (video: Fake) => Number(/scale\(([\d.]+)\)/.exec(video.style.transform ?? '')?.[1] ?? 1);
const shiftOf = (video: Fake) => /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\)/.exec(video.style.transform ?? '')!.slice(1).map(Number);

describe('the shock camera is a share of the frame, not 1280 film pixels', () => {
  // Before this change: dx / 1280 of the frame width, written with the fixed 1280. The 1280x854 column is that number; the 720x1246 film must give the same share.
  it.each([0, 0.01, 0.05, 0.1, 0.2, 0.5, 1])('u = %s: 1280x854 and 720x1246 move by the same share of the frame width', u => {
    const wide = shockCamera(u, 1280), tall = shockCamera(u, 720), old = shockCamera(u);
    expect(wide).toEqual(old);
    expect(tall.dx / 720).toBeCloseTo(wide.dx / 1280, 12);
    expect(tall.dy / 720).toBeCloseTo(wide.dy / 1280, 12);
    expect(tall.scale).toBe(wide.scale);
  });
  it('hand-worked: 0.1 s after the hit on a 720 wide film', () => {
    const shake = 18 * Math.exp(-0.45);   // 11.477 at 1280 wide
    expect(shockCamera(0.1, 720).dx).toBeCloseTo(shake * Math.sin(6.3) * 720 / 1280, 10);
    expect(shockCamera(0.1, 720).dy).toBeCloseTo(shake * Math.cos(5.1) * 720 / 1280, 10);
  });
  it('subjectAt: the shift on x is the same share on both films, on y the same pixels of each film', () => {
    const pivot = [0.5, 0.5], flat = {idle: {point: [0.5, 0.5]}, shock: {point: [0.5, 0.5]}}, T = {hitAt: 5, shockEnd: 7};   // the subject on the pivot: scale does nothing, only the shake is left
    const wide = subjectAt(flat, pivot, T, 8, 5.1, 854 / 1280), tall = subjectAt(flat, pivot, T, 19, 5.1, 1246 / 720);
    expect(wide[0] - 0.5).toBeCloseTo(tall[0] - 0.5, 12);
    expect((wide[1] - 0.5) * 854 / 1280).toBeCloseTo((tall[1] - 0.5) * 1246 / 720, 12);
  });
  it('the cutout: the same share of its rendered width on both films', () => {
    const shift = (size: [number, number]) => {
      const scene = node('div');
      scene.clientWidth = 1000; scene.clientHeight = 1000;
      const stage = (filmStage as unknown as (s: Fake, o: Record<string, unknown>) => Stage & {video: Fake})(scene, {film: FILM, timing: TIMING, ambient: 'full-loop', music: false, className: 'lobby', focus: FOCUS, focusMode: 'subject', subject: SUBJECT, cutout: {src: '/c.png', host: node('div')}});
      return {stage, scene, size};
    };
    const seen = ([[1280, 854], [720, 1246]] as Array<[number, number]>).map(size => {
      let onFrame: (now: number, meta: {mediaTime: number}) => void = () => {};
      const realCreate = (document as unknown as {createElement: typeof node}).createElement;
      (document as unknown as {createElement: typeof node}).createElement = (tag: string) => { const n = realCreate(tag); if (tag === 'video') n.requestVideoFrameCallback = f => { onFrame = f; return 1; }; return n; };
      const {stage} = shift(size);
      (document as unknown as {createElement: typeof node}).createElement = realCreate;
      Object.assign(stage.video, {videoWidth: size[0], videoHeight: size[1], clientWidth: 1000, clientHeight: 1000, readyState: 2, duration: 19});
      stage.video.getBoundingClientRect = () => ({left: 0, top: 0, width: 1000, height: 1000});
      for (const listener of stage.video.listeners.loadedmetadata ?? []) listener();
      onFrame(0, {mediaTime: 12.3});
      const front = created.find(n => n.tag === 'img' && n.style.transform)!;
      const width = parseFloat(front.style.width), [dx, dy] = /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\)/.exec(front.style.transform)!.slice(1).map(Number);
      front.style.transform = '';
      return [dx / width, dy / width];
    });
    expect(seen[0][0]).toBeCloseTo(seen[1][0], 10);
    expect(seen[0][1]).toBeCloseTo(seen[1][1], 10);
    expect(Math.abs(seen[0][0])).toBeGreaterThan(0);
  });
});

describe('impactCamera', () => {
  it('nothing outside the shock segment', () => {
    for (const t of [0, 11.99, 18.2, 18.9]) expect(impactCamera(t, TIMING)).toBeNull();
  });
  it('the push-in stays within 8% and rises to the hit', () => {
    const at = (t: number) => impactCamera(t, TIMING)!;
    expect(at(12).scale).toBe(1);
    expect(at(12.1).scale).toBeCloseTo(1.04, 6);
    expect(at(12.1999).scale).toBeLessThanOrEqual(1.08);
    expect(at(12.1).dx).toBe(0);
    expect(at(12.1).flash).toBe(0);
  });
  it('the punch is film.py: 1.16 at the hit, flash 0.9, gone after 0.28 s, the shake settled before the return', () => {
    const hit = impactCamera(12.2, TIMING)!;
    expect(hit.scale).toBeCloseTo(1.16, 6);
    expect(hit.flash).toBeCloseTo(0.9, 6);
    expect(impactCamera(12.2 + 0.14, TIMING)!.flash).toBeCloseTo(0.45, 6);
    expect(impactCamera(12.2 + 0.28, TIMING)!.flash).toBeCloseTo(0, 6);
    expect(impactCamera(12.5, TIMING)!.scale).toBeLessThan(hit.scale);
    const last = impactCamera(18.1999, TIMING)!;
    expect(Math.abs(last.scale - 1)).toBeLessThan(0.0001);
    expect(Math.abs(last.dx)).toBeLessThan(1e-6);
  });
});

describe('a portrait film without a cutout: the shock comes from the stage', () => {
  it('the UI is hidden from the hit to the return, on the one onShockWindow signal', () => {
    const {calls, at} = mount();
    at(11); expect(calls).toEqual([]);
    at(12.1); expect(calls).toEqual([[true]]);
    at(12.2); expect(calls).toEqual([[true], [true, true]]);
    at(15); expect(calls).toHaveLength(2);
    at(18.2); expect(calls).toEqual([[true], [true, true], [false], [false, false]]);
  });
  it('the video gets the push-in, then the punch scale that decays, then nothing', () => {
    const {video, at} = mount();
    at(5); expect(video.style.transform ?? '').toBe('');
    at(12.1); const push = scaleOf(video);
    expect(push).toBeGreaterThan(1.02); expect(push).toBeLessThanOrEqual(1.08);
    at(12.2); const hit = scaleOf(video);
    expect(hit).toBeCloseTo(1.16, 2);
    at(12.4); const later = scaleOf(video);
    expect(later).toBeLessThan(hit); expect(later).toBeGreaterThan(1);
    at(13); expect(scaleOf(video)).toBeLessThan(later);
    at(18.3); expect(video.style.transform).toBe(''); expect(video.style.transformOrigin).toBe('');
  });
  it('the pivot is the shock focus on the frame as drawn', () => {
    const {video, at} = mount({box: [390, 844]});
    at(12.2);
    const [, y] = video.style.transformOrigin.split(' ').map(parseFloat);
    expect(y).toBeCloseTo(0.28 * 844, 3);   // full height: the frame does not overflow on y
  });
  it('the shake moves the element and never bares a covering edge', () => {
    const {video, at} = mount();
    for (const t of [12.21, 12.25, 12.3, 13, 13.5, 14, 16]) {
      at(t);
      const [dx, dy] = shiftOf(video), s = scaleOf(video);
      expect((s - 1) * 390 / 2).toBeGreaterThanOrEqual(Math.abs(dx) - 1e-9);
      expect((s - 1) * 844 / 2).toBeGreaterThanOrEqual(Math.abs(dy) - 1e-9);
    }
    at(12.21); expect(Math.hypot(...shiftOf(video))).toBeGreaterThan(1);
  });
  it('the flash fades out over 0.28 s and is off by the return; the quake fires on the hit frame', () => {
    const {scene, at, part} = mount();
    at(12.1);
    const flash = part('lobby-film-flash')!;
    expect(flash).toBeTruthy(); expect(Number(flash.style.opacity)).toBe(0);
    expect(scene.classList.contains('lobby-quake')).toBe(false);
    at(12.2); expect(Number(flash.style.opacity)).toBeCloseTo(0.9, 3);
    expect(scene.classList.contains('lobby-quake')).toBe(true);
    at(12.34); expect(Number(flash.style.opacity)).toBeCloseTo(0.45, 2);
    at(12.6); expect(Number(flash.style.opacity)).toBe(0);
    at(18.3); expect(flash.style.opacity).toBe('0');
    expect(scene.classList.contains('lobby-film-impact')).toBe(true);
  });
  it('reduced motion: the UI still hides, no camera, no flash, no quake', () => {
    reduced = true;
    const {video, calls, scene, at, part} = mount();
    at(12.1); at(12.2); at(13);
    expect(calls).toEqual([[true], [true, true]]);
    expect(video.style.transform ?? '').toBe('');
    expect(part('lobby-film-flash')?.style.opacity ?? '0').toBe('0');
    expect(scene.classList.contains('lobby-quake')).toBe(false);
    at(18.3); expect(calls.at(-1)).toEqual([false, false]);
  });
  it('a covered film turned back before the shock leaves no hidden UI behind', () => {
    let allowed = true;
    const {calls, at, video} = mount({shockPolicy: () => allowed});
    at(12.1); at(12.3);
    allowed = false; at(12.4);
    expect(video.currentTime).toBe(0);
    expect(calls.at(-1)).toEqual([false]);
    allowed = true; at(1);
    expect(calls.at(-1)).toEqual([false]);
    at(12.3); expect(calls.slice(-2)).toEqual([[true], [true, true]]);
  });
  it('the subject point is not chased by the film.py camera: the element carries it', () => {
    const {video, at} = mount();
    at(13);
    const steady = video.style.objectPosition;
    at(12.21);
    expect(video.style.objectPosition).toBe(steady);
  });
});

describe('every other film keeps its old output', () => {
  const OLD = {shockAt: 5, hitAt: 5.18, shockEnd: 7.35};
  it('landscape without a cutout: the plain signal, no transform, no flash, no backdrop, no class', () => {
    const {video, calls, at, part, scene} = mount({size: [1280, 854], box: [1440, 900], timing: OLD});
    at(1); at(5.1); at(5.2); at(6); at(7.4);
    expect(calls).toEqual([[true], [false]]);
    expect(video.style.transform ?? '').toBe('');
    expect(part('lobby-film-flash')).toBeUndefined();
    expect(part('lobby-film-backdrop')).toBeUndefined();
    expect(video.style.width ?? '').toBe('');
    expect(scene.classList.contains('lobby-film-impact')).toBe(false);
    expect(draws).not.toHaveBeenCalled();
  });
  it('landscape on a phone: cover, nothing added', () => {
    const {video, part} = mount({size: [1280, 720], box: [390, 844], timing: OLD});
    expect(video.style.width ?? '').toBe('');
    expect(part('lobby-film-backdrop')).toBeUndefined();
  });
  it('landscape with a cutout: the plain signal, no stage camera', () => {
    const {video, calls, at, part} = mount({size: [1280, 854], box: [1440, 900], timing: OLD, cutout: {src: '/c.png', host: node('div')}});
    at(5.1); at(5.2); at(7.4);
    expect(calls).toEqual([[true], [false]]);
    expect(video.style.transform ?? '').toBe('');
    expect(part('lobby-film-flash')).toBeUndefined();
  });
  it('portrait with a cutout: the cutout path, no stage camera, no flash, the plain signal', () => {
    const {video, calls, at, part} = mount({cutout: {src: '/c.png', host: node('div')}});
    at(12.1); at(12.2); at(18.3);
    expect(calls).toEqual([[true], [false]]);
    expect(video.style.transform ?? '').toBe('');
    expect(part('lobby-film-flash')).toBeUndefined();
  });
  it('a service film (focusMode cover) is never touched, portrait or not', () => {
    const {video, part} = mount({focusMode: 'cover', subject: undefined, size: [720, 1246], box: [1280, 720]});
    expect(video.style.width ?? '').toBe('');
    expect(part('lobby-film-backdrop')).toBeUndefined();
  });
  it('subjectAt with the default argument is the old formula', () => {
    const T = {hitAt: 5, shockEnd: 7}, pivot = [0.7, 0.45], subject = {idle: {point: [0.3, 0.5]}, shock: {point: [0.72, 0.4]}}, cam = shockCamera(0.1);
    const got = subjectAt(subject, pivot, T, 8, 5.1, 720 / 1280);
    expect(got[0]).toBeCloseTo(0.7 + cam.scale * 0.02 + cam.dx / 1280, 12);
    expect(got[1]).toBeCloseTo(0.45 + cam.scale * -0.05 + cam.dy / 720, 12);
  });
});

describe('fit: the whole frame in a box wider than it, cover otherwise', () => {
  it('1280x720: the frame rectangle, centred, on the film and on every clip; the backdrop sits behind the film', () => {
    const {video, scene, part} = mount({box: [1280, 720], reactions: [{region: [0, 0, 0.1, 0.1], clip: {src: '/a.mp4'}, startAt: 0}]});
    const w = 720 * 720 / 1246;
    expect(parseFloat(video.style.width)).toBeCloseTo(w, 6);
    expect(parseFloat(video.style.height)).toBe(720);
    expect(parseFloat(video.style.left)).toBeCloseTo((1280 - w) / 2, 6);
    expect(video.style.top).toBe('0px');
    const clip = part('lobby-film lobby-film-reaction')!;
    expect(clip.style.width).toBe(video.style.width); expect(clip.style.left).toBe(video.style.left);
    const backdrop = part('lobby-film-backdrop')!;
    expect(backdrop.hidden).toBe(false);
    expect(scene.children.indexOf(backdrop)).toBeLessThan(scene.children.indexOf(video));
  });
  it('a box exactly as wide as the frame, or narrower: cover', () => {
    for (const box of [[720, 1246], [390, 844]] as Array<[number, number]>) {
      const {video, part} = mount({box});
      expect(video.style.width ?? '').toBe('');
      expect(part('lobby-film-backdrop')).toBeUndefined();
    }
  });
  it('a turn switches at once, both ways', () => {
    const {video, scene, part} = mount({box: [844, 390]});
    const run = (w: number, h: number) => { scene.clientWidth = w; scene.clientHeight = h; for (const listener of video.listeners.loadedmetadata ?? []) listener(); };
    expect(part('lobby-film-backdrop')!.hidden).toBe(false);
    run(390, 844);
    expect(video.style.width).toBe('');
    expect(part('lobby-film-backdrop')!.hidden).toBe(true);
    run(844, 390);
    expect(parseFloat(video.style.width)).toBeCloseTo(390 * 720 / 1246, 6);
    expect(part('lobby-film-backdrop')!.hidden).toBe(false);
  });
  it('the backdrop draws when the clock moves, and not while the film stands still (under a reaction)', () => {
    const {at} = mount({box: [1280, 720]});
    at(2); expect(draws).toHaveBeenCalledTimes(1);
    at(2); expect(draws).toHaveBeenCalledTimes(1);
    at(2.1); expect(draws).toHaveBeenCalledTimes(2);
  });
  it('a turn under a playing reaction: the clip takes the film\'s rectangle and position', () => {
    const {video, stage, scene, part} = mount({box: [844, 390], reactions: [{region: [0, 0, 1, 1], clip: {src: '/a.mp4'}, startAt: 0}]});
    const clip = part('lobby-film lobby-film-reaction')!;
    Object.assign(clip, {readyState: 1, duration: 2});
    video.getBoundingClientRect = () => ({left: 200, top: 0, width: 225, height: 390});
    expect(stage.react(300, 100)).toBe(true);
    scene.clientWidth = 390; scene.clientHeight = 844; video.clientWidth = 390; video.clientHeight = 844;
    for (const listener of video.listeners.loadedmetadata ?? []) listener();
    expect(clip.style.width).toBe('');
    expect(video.style.objectPosition).toBeTruthy();
    expect(clip.style.objectPosition).toBe(video.style.objectPosition);
  });
  it('dispose takes the backdrop and the flash with it', () => {
    const {stage, part} = mount({box: [1280, 720]});
    const backdrop = part('lobby-film-backdrop')!, flash = part('lobby-film-flash')!;
    stage.dispose();
    expect(backdrop.isConnected).toBe(false); expect(flash.isConnected).toBe(false);
  });
});

// The registry and the stage together: what a manifest says is what the film does.
type Handle = Stage & {video: Fake};
type Show = {mount: (scene: Fake, options?: Record<string, unknown>) => Promise<Handle | null>};
type Registry = {pick: (id: string, options?: {now?: Date}) => Promise<Show | null>};
const SINS = ['pride', 'wrath', 'envy', 'greed', 'lust', 'gluttony', 'sloth'];
const sin = (i: number, patch: Record<string, unknown> = {}) => ({weekday: i + 1, id: SINS[i], name: 'n' + i, video: `films/${i}.mp4`, poster: `films/${i}.jpg`, idleFocus: [0.3, 0.5], shockFocus: [0.7, 0.4], ...patch});
const SHARED = {shockAt: 5, shockHit: 5.18, returnAt: 7.35}, LONG = {shockAt: 12, shockHit: 12.2, returnAt: 18.2};
let manifest: Record<string, unknown> = {};
const registry = async () => {
  vi.resetModules();
  vi.stubGlobal('fetch', async (url: string) => url === '/assets/manifest.json' ? {ok: true, json: async () => structuredClone(manifest)} : {ok: false, status: 404, json: async () => null});
  return await import('../../ops/ro-stack/dashboard/lobby-npc-registry.mjs') as unknown as Registry;
};
const DAY = (i: number) => new Date(Date.parse('2026-10-26T04:00:00Z') + i * 864e5);   // a Monday in Taipei, plus i days: sin i is that day's
async function drive(id: string, reg: Registry, i: number) {
  const show = await reg.pick(id, {now: DAY(i)});
  if (!show) return null;
  const scene = node('div'), windows: unknown[][] = [];
  const handle = (await show.mount(scene, {onShockWindow: (...a: unknown[]) => windows.push(a)}))!;
  Object.assign(handle.video, {videoWidth: 1280, videoHeight: 720, clientWidth: 1440, clientHeight: 900, readyState: 2, duration: 19});
  const at = (t: number) => { handle.video.currentTime = t; for (const listener of handle.video.listeners.timeupdate ?? []) listener(); frame!(); };
  return {handle, at, windows, scene};
}

describe('each sin on its own timeline (manifest.timeline is the fallback)', () => {
  it('8 s and 19 s sins shock on their own clocks; a shock click seeks to its own shockAt', async () => {
    manifest = {weekdayTimezone: 'Asia/Taipei', timeline: SHARED, sins: SINS.map((_, i) => sin(i, i === 1 ? {timeline: LONG} : {}))};
    const reg = await registry();
    const short = (await drive('pride', reg, 0))!, long = (await drive('wrath', reg, 1))!;
    short.at(5.1); long.at(5.1);
    expect(short.windows).toEqual([[true]]);
    expect(long.windows).toEqual([]);
    short.at(7.4); long.at(11.9);
    expect(short.windows).toEqual([[true], [false]]);
    expect(long.windows).toEqual([]);
    long.at(12.1); expect(long.windows).toEqual([[true]]);
    long.at(18.1); expect(long.windows).toEqual([[true]]);
    long.at(18.3); expect(long.windows).toEqual([[true], [false]]);
    short.at(1); short.handle.shock(); expect(short.handle.video.currentTime).toBe(5);
    long.at(1); long.handle.shock(); expect(long.handle.video.currentTime).toBe(12);
  });
  it('the quake is on each one\'s own hit frame', async () => {
    manifest = {weekdayTimezone: 'Asia/Taipei', timeline: SHARED, sins: SINS.map((_, i) => sin(i, i === 1 ? {timeline: LONG} : {}))};
    const long = (await drive('wrath', await registry(), 1))!;
    long.at(5.1); long.at(5.2);
    expect(long.scene.classList.contains('lobby-quake')).toBe(false);
    long.at(12.1); long.at(12.2);
    expect(long.scene.classList.contains('lobby-quake')).toBe(true);
  });
  it('without a shared timeline a sin with its own still plays and one without is dropped', async () => {
    manifest = {weekdayTimezone: 'Asia/Taipei', sins: SINS.map((_, i) => sin(i, i === 1 ? {timeline: LONG} : {}))};
    const reg = await registry();
    expect(await reg.pick('wrath', {now: DAY(1)})).toBeTruthy();
    expect((await drive('wrath', reg, 1))).toBeTruthy();
    expect(await drive('pride', reg, 0)).toBeNull();
  });
  it.each([
    ['shockAt not a number', {shockAt: '5', shockHit: 5.18, returnAt: 7.35}],
    ['shockAt 0', {shockAt: 0, shockHit: 5.18, returnAt: 7.35}],
    ['hit before shockAt', {shockAt: 5, shockHit: 4, returnAt: 7.35}],
    ['return before hit', {shockAt: 5, shockHit: 5.18, returnAt: 5.1}],
    ['null', null],
  ])('a malformed own timeline (%s) drops that sin alone, with no fallback to the shared one', async (_label, timeline) => {
    manifest = {weekdayTimezone: 'Asia/Taipei', timeline: SHARED, sins: SINS.map((_, i) => sin(i, i === 1 ? {timeline} : {}))};
    const reg = await registry();
    expect(await drive('wrath', reg, 1)).toBeNull();
    expect(await drive('pride', reg, 0)).toBeTruthy();
  });
  it('a malformed shared timeline still drops all seven, even a sin with its own', async () => {
    manifest = {weekdayTimezone: 'Asia/Taipei', timeline: {shockAt: 'x'}, sins: SINS.map((_, i) => sin(i, i === 1 ? {timeline: LONG} : {}))};
    expect(await drive('wrath', await registry(), 1)).toBeNull();
  });
});

describe('idleEnd: reactions only in the idle part', () => {
  const tap = async (idleEnd: unknown, time: number) => {
    manifest = {weekdayTimezone: 'Asia/Taipei', sins: SINS.map((_, i) => sin(i, {timeline: {...LONG, idleEnd}, reactions: i === 0 ? [{clip: 'c.mp4', region: [0, 0, 1, 1], startAt: 0}] : undefined}))};
    const {handle, at, scene} = (await drive('pride', await registry(), 0))!;
    const clip = scene.children.find(child => child.className.includes('lobby-film-reaction'))!;
    Object.assign(clip, {readyState: 1, duration: 2});
    handle.video.getBoundingClientRect = () => ({left: 0, top: 0, width: 1440, height: 900});
    at(time);
    return handle.react(700, 400);
  };
  it.each([
    ['6: before it', 6, 5.9, true],
    ['6: at it', 6, 6, false],
    ['6: the greeting', 6, 8, false],
    ['equal to shockAt is valid', 12, 11, true],
    ['absent: to shockAt, as before', undefined, 11, true],
    ['absent: not past shockAt', undefined, 12, false],
    ['0 is ignored', 0, 11, true],
    ['negative is ignored', -1, 11, true],
    ['past shockAt is ignored', 13, 11, true],
    ['past shockAt is ignored, shockAt still holds', 13, 12.5, false],
    ['a string is ignored', '6', 11, true],
    ['null is ignored', null, 11, true],
  ])('%s', async (_label, idleEnd, time, want) => {
    expect(await tap(idleEnd, time)).toBe(want);
  });
  // What reaches the stage: react() cannot tell an idleEnd past shockAt from none, the timing it was given can.
  it.each([[6, 6], [12, 12], [12.01, undefined], [0, undefined], [-1, undefined], ['6', undefined], [null, undefined], [undefined, undefined]])('idleEnd %s reaches the stage as %s', async (idleEnd, want) => {
    const seen: Array<Record<string, number>> = [];
    vi.resetModules();
    vi.doMock('../../ops/ro-stack/dashboard/film-stage.mjs', () => ({filmStage: (_scene: Fake, options: {timing: Record<string, number>}) => { seen.push(options.timing); return {video: {}, shock() {}, dispose() {}}; }}));
    manifest = {weekdayTimezone: 'Asia/Taipei', sins: SINS.map((_, i) => sin(i, {timeline: {...LONG, idleEnd}}))};
    vi.stubGlobal('fetch', async (url: string) => url === '/assets/manifest.json' ? {ok: true, json: async () => structuredClone(manifest)} : {ok: false, status: 404, json: async () => null});
    try {
      const reg = await import('../../ops/ro-stack/dashboard/lobby-npc-registry.mjs') as unknown as Registry;
      await (await reg.pick('pride', {now: DAY(0)}))!.mount(node('div'));
    } finally { vi.doUnmock('../../ops/ro-stack/dashboard/film-stage.mjs'); vi.resetModules(); }
    expect(seen).toHaveLength(1);
    expect(seen[0].idleEnd).toBe(want);
    expect(seen[0].shockAt).toBe(12);
  });
  it('a bad idleEnd keeps the showcase', async () => {
    manifest = {weekdayTimezone: 'Asia/Taipei', sins: SINS.map((_, i) => sin(i, {timeline: {...LONG, idleEnd: 99}}))};
    expect(await (await registry()).pick('pride', {now: DAY(0)})).toBeTruthy();
  });
});
