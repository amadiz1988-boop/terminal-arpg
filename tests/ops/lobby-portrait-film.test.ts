// Portrait lobby films in the shared film stage, without a browser: the shake is the same share of the frame on any film, each sin runs on its own timeline, idleEnd narrows reactions, idlePan
// frames the idle part, and a portrait film without a cutout gets from the stage what film_lobby.py burns into a landscape file (UI signal, camera, flash, motes, rays, burst) while a landscape
// or cutout film keeps its old output. Only the DOM/media sink is fake; filmStage and the registry run for real. Time is driven by setting video.currentTime and running the
// requestAnimationFrame callback by hand (no sleeping). The real page, its pixels and rectangles are in lobby-portrait-browser.test.ts.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {COVER_REST, FX_THEME, WHOLE_REST, drawFilmFx, filmStage, portraitCamera, portraitPosition, shockCamera, shockWeight, subjectAt, coverFocusPosition} from '../../ops/ro-stack/dashboard/film-stage.mjs';

type Ctx = Record<string, unknown> & {counts: Record<string, number>; fills: string[]};
const recorder = (): Ctx => {
  const ctx = {counts: {} as Record<string, number>, fills: [] as string[], globalAlpha: 1, globalCompositeOperation: 'source-over'} as Ctx;
  for (const name of ['drawImage', 'arc', 'ellipse', 'fill', 'beginPath', 'moveTo', 'closePath', 'clearRect', 'fillRect', 'setTransform']) ctx[name] = () => { ctx.counts[name] = (ctx.counts[name] ?? 0) + 1; };
  ctx.createRadialGradient = () => ({addColorStop: (_at: number, colour: string) => { ctx.fills.push(colour); }});
  Object.defineProperty(ctx, 'fillStyle', {set(value: unknown) { if (typeof value === 'string') ctx.fills.push(value); }});
  return ctx;
};
interface Fake {
  tag: string; className: string; dataset: Record<string, string>; attrs: Record<string, string>; children: Fake[]; hidden?: boolean; isConnected: boolean; src?: string; parent?: Fake; ctx?: Ctx; width: number; height: number;
  style: Record<string, string> & {setProperty(k: string, v: string): void; removeProperty(k: string): void};
  listeners: Record<string, Array<(e?: unknown) => void>>; readyState: number; currentTime: number; duration: number; videoWidth: number; videoHeight: number; clientWidth: number; clientHeight: number; paused: boolean; seeking: boolean; offsetWidth: number;
  classList: {add(...c: string[]): void; remove(...c: string[]): void; contains(c: string): boolean; toggle(c: string, on?: boolean): void};
  setAttribute(k: string, v: string): void; removeAttribute(): void; append(...x: Fake[]): void; prepend(...x: Fake[]): void; before(x: Fake): void; remove(): void;
  addEventListener(t: string, f: (e?: unknown) => void, o?: unknown): void; removeEventListener(): void; play(): Promise<void>; pause(): void; load(): void;
  getBoundingClientRect(): {left: number; top: number; width: number; height: number}; getContext(): Ctx; requestVideoFrameCallback?: (f: (now: number, meta: {mediaTime: number}) => void) => number; cancelVideoFrameCallback?: () => void;
}
let frameCallback = false, onFrame: (now: number, meta: {mediaTime: number}) => void = () => {};
const created: Fake[] = [];
const node = (tag: string): Fake => {
  const classes = new Set<string>();
  const n = {
    tag, className: '', dataset: {}, attrs: {}, children: [] as Fake[], isConnected: true, width: 0, height: 0, listeners: {} as Record<string, Array<(e?: unknown) => void>>, readyState: 0, currentTime: 0, duration: 0, videoWidth: 0, videoHeight: 0, clientWidth: 0, clientHeight: 0, paused: true, seeking: false, offsetWidth: 0,
    style: {setProperty() {}, removeProperty() {}} as unknown as Fake['style'],
    classList: {add: (...c: string[]) => c.forEach(x => classes.add(x)), remove: (...c: string[]) => c.forEach(x => classes.delete(x)), contains: (c: string) => classes.has(c) || n.className.split(' ').includes(c), toggle: (c: string, on?: boolean) => void (on ?? !classes.has(c) ? classes.add(c) : classes.delete(c))},
    setAttribute(k: string, v: string) { n.attrs[k] = v; }, removeAttribute() {}, append(...x: Fake[]) { n.children.push(...x); x.forEach(c => { c.parent = n; }); }, prepend(...x: Fake[]) { n.children.unshift(...x); x.forEach(c => { c.parent = n; }); },
    before(x: Fake) { const list = n.parent!.children; list.splice(list.indexOf(n), 0, x); x.parent = n.parent; }, remove() { n.isConnected = false; },
    addEventListener(t: string, f: (e?: unknown) => void) { (n.listeners[t] ??= []).push(f); }, removeEventListener() {}, play() { n.paused = false; return Promise.resolve(); }, pause() { n.paused = true; }, load() {},
    getBoundingClientRect: () => ({left: 0, top: 0, width: n.clientWidth, height: n.clientHeight}), getContext: () => (n.ctx ??= recorder()),
  } as unknown as Fake;
  if (tag === 'video' && frameCallback) n.requestVideoFrameCallback = f => { onFrame = f; return 1; };
  created.push(n);
  return n;
};
let frame: (() => void) | null = null, reduced = false;
beforeEach(() => {
  created.length = 0; reduced = false; frameCallback = false;
  vi.stubGlobal('document', {createElement: node, addEventListener() {}, removeEventListener() {}, hidden: false, body: node('body'), querySelector: (selector: string) => selector === 'meta[name="auction-asset-root"]' ? {content: '/assets/'} : null});
  vi.stubGlobal('window', {matchMedia: () => ({matches: reduced})});
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => { frame = f; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => { frame = null; });
});
afterEach(() => vi.unstubAllGlobals());

const TIMING = {shockAt: 12, hitAt: 12.2, shockEnd: 18.2, idleEnd: 6};
const FOCUS = {idle: [0.4, 0.3], shock: [0.55, 0.28]}, SUBJECT = {idle: {point: [0.4, 0.3]}, shock: {point: [0.55, 0.28]}};
const FILM = {id: 'x', src: '/film.mp4', poster: '/poster.jpg'};
const PORTRAIT = {w: 720, h: 1246}, PHONE = {w: 390, h: 844};
type Stage = {video: Fake; shock(): void; react(x: number, y: number): boolean; dispose(): void};
type StageOptions = Record<string, unknown> & {size?: [number, number]; box?: [number, number]};
function mount({size = [720, 1246], box = [390, 844], ...options}: StageOptions = {}) {
  const scene = node('div');
  scene.clientWidth = box[0]; scene.clientHeight = box[1];
  const calls: unknown[][] = [];
  const stage = (filmStage as unknown as (s: Fake, o: Record<string, unknown>) => Stage)(scene, {film: FILM, timing: TIMING, ambient: 'full-loop', music: false, className: 'lobby', focus: FOCUS, focusMode: 'subject', subject: SUBJECT, onShockWindow: (...a: unknown[]) => calls.push(a), ...options});
  const {video} = stage;
  Object.assign(video, {videoWidth: size[0], videoHeight: size[1], clientWidth: box[0], clientHeight: box[1], readyState: 2, duration: 19});
  const refit = () => { for (const listener of video.listeners.loadedmetadata ?? []) listener(); };
  refit();
  const at = (t: number) => { video.currentTime = t; for (const listener of video.listeners.timeupdate ?? []) listener(); frame!(); };
  const part = (cls: string) => scene.children.find(child => child.className === cls);
  return {scene, stage, video, calls, at, part, refit};
}
const scaleOf = (video: Fake) => Number(/scale\(([\d.]+)\)/.exec(video.style.transform ?? '')?.[1] ?? 1);
const shiftOf = (video: Fake) => /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\)/.exec(video.style.transform ?? '')!.slice(1).map(Number);
const xOf = (video: Fake) => parseFloat(video.style.objectPosition);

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
    frameCallback = true;
    const seen = ([[1280, 854], [720, 1246]] as Array<[number, number]>).map(size => {
      mount({size, box: [1000, 1000], cutout: {src: '/c.png', host: node('div')}});
      onFrame(0, {mediaTime: 12.3});
      const front = created.filter(n => n.tag === 'img').at(-1)!, width = parseFloat(front.style.width);
      const [dx, dy] = /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\)/.exec(front.style.transform)!.slice(1).map(Number);
      return [dx / width, dy / width];
    });
    expect(seen[0][0]).toBeCloseTo(seen[1][0], 10);
    expect(seen[0][1]).toBeCloseTo(seen[1][1], 10);
    expect(Math.abs(seen[0][0])).toBeGreaterThan(0);
  });
});

describe('portraitCamera', () => {
  it('idle: film_lobby.py idle_cam, 1.02 +- 0.012, x 4 and y 3 of 1280', () => {
    expect(portraitCamera(0, TIMING).scale).toBeCloseTo(1.02, 9);
    expect(portraitCamera(3, TIMING).scale).toBeCloseTo(1.032, 9);
    expect(portraitCamera(9, TIMING).scale).toBeCloseTo(1.008, 9);
    expect(portraitCamera(3, TIMING).dx).toBeCloseTo(4 / 1280, 9);
    expect(portraitCamera(1.5, TIMING).dy).toBeCloseTo(-3 / 1280, 9);
    expect(portraitCamera(3, TIMING).flash).toBe(0);
  });
  it('a whole frame breathes at or under 1: it is never cropped', () => {
    for (let t = 0; t < 12; t += 0.25) expect(portraitCamera(t, TIMING, WHOLE_REST).scale).toBeLessThanOrEqual(1 + 1e-9);
  });
  it('the push-in starts from rest and stays within 8%', () => {
    expect(portraitCamera(12, TIMING).scale).toBeCloseTo(COVER_REST, 9);
    expect(portraitCamera(12.1, TIMING).scale).toBeCloseTo(1.05, 9);
    expect(portraitCamera(12.1999, TIMING).scale).toBeLessThanOrEqual(1.08);
    expect(portraitCamera(12.1, TIMING).dx).toBe(0);
    expect(portraitCamera(12.1, TIMING).flash).toBe(0);
  });
  it('the punch: 1 + 0.16 e^-7u over the 1.07 drift at the hit, flash 0.9, gone after 0.28 s', () => {
    const hit = portraitCamera(12.2, TIMING);
    expect(hit.scale).toBeCloseTo(1.07 * 1.16, 3);
    expect(hit.flash).toBeCloseTo(0.9, 6);
    expect(portraitCamera(12.2 + 0.14, TIMING).flash).toBeCloseTo(0.45, 6);
    expect(portraitCamera(12.2 + 0.28, TIMING).flash).toBeCloseTo(0, 6);
    expect(portraitCamera(12.5, TIMING).scale).toBeLessThan(hit.scale);
    expect(portraitCamera(13.2, TIMING).scale).toBeLessThan(1.11);
    expect(portraitCamera(13.2, TIMING).scale).toBeGreaterThan(1.06);
  });
  it('the shake is shockCamera\'s and settled by the return; the scale is back at rest SETTLE s after, where the idle part starts', () => {
    const cam = shockCamera(0.1, 1);
    expect(portraitCamera(12.3, TIMING).dx).toBeCloseTo(cam.dx, 9);
    expect(Math.abs(portraitCamera(18.2, TIMING).dx)).toBeLessThan(1e-9);
    expect(portraitCamera(18.7999, TIMING).scale).toBeCloseTo(COVER_REST, 3);
    expect(portraitCamera(18.8, TIMING).scale).toBe(COVER_REST);
    expect(portraitCamera(18.9, TIMING, WHOLE_REST).scale).toBe(WHOLE_REST);
  });
});

describe('idlePan', () => {
  it('shockWeight: 0 until the hit, eased to 1 over 0.35 s, back over the end of the file', () => {
    expect(shockWeight(12.19, TIMING, 19)).toBe(0);
    expect(shockWeight(12.2 + 0.175, TIMING, 19)).toBeCloseTo(0.5, 9);
    expect(shockWeight(12.55, TIMING, 19)).toBe(1);
    expect(shockWeight(18.19, TIMING, 19)).toBe(1);
    expect(shockWeight(18.6, TIMING, 19)).toBeCloseTo(0.5, 9);
    expect(shockWeight(19, TIMING, 19)).toBe(0);
    expect(shockWeight(18.5, TIMING, 18.2)).toBe(0);
  });
  const at = (t: number, pan?: number, box = PHONE) => portraitPosition(SUBJECT, TIMING, 19, t, box, PORTRAIT, pan);
  it('with a pan the idle part is framed there: object-position is the pan itself (0 the left edge, 1 the right)', () => {
    expect(at(1, 0.65)[0]).toBeCloseTo(65, 9);
    expect(at(1, 0)[0]).toBe(0);
    expect(at(1, 1)[0]).toBe(100);
    expect(at(8, 0.65)[0]).toBeCloseTo(65, 9);   // the greeting too
  });
  it('a bigger pan moves the character left on the screen', () => {
    const screenX = (pan: number) => { const w = 844 * 720 / 1246; return (390 - w) * pan + 0.4 * w; };
    expect(screenX(0.65)).toBeLessThan(screenX(0.3));
  });
  it('without a pan the idle face is centred; the shock face is centred either way', () => {
    const centred = coverFocusPosition(SUBJECT.idle.point as [number, number], PHONE, PORTRAIT), shock = coverFocusPosition(SUBJECT.shock.point as [number, number], PHONE, PORTRAIT);
    expect(at(1)[0]).toBeCloseTo(centred[0], 9);
    expect(at(13)[0]).toBeCloseTo(shock[0], 9);
    expect(at(13, 0.65)[0]).toBeCloseTo(shock[0], 9);
    expect(at(12.375, 0.65)[0]).toBeCloseTo((65 + shock[0]) / 2, 9);
  });
  it('a whole frame has nothing to pan', () => {
    expect(at(1, 0.65, {w: 1280, h: 720})[0]).toBe(50);
  });
  it('the stage uses it, and so does the reaction clip it starts', () => {
    const {video, at: go, stage, part} = mount({idlePan: 0.65, reactions: [{region: [0, 0, 1, 1], clip: {src: '/a.mp4'}, startAt: 0}]});
    go(1);
    expect(xOf(video)).toBeCloseTo(65, 1);
    const clip = part('lobby-film lobby-film-reaction')!;
    Object.assign(clip, {readyState: 1, duration: 2});
    expect(stage.react(100, 100)).toBe(true);
    expect(clip.style.objectPosition).toBe(video.style.objectPosition);
    expect(clip.style.transform).toBe(video.style.transform);
    expect(clip.style.transformOrigin).toBe(video.style.transformOrigin);
  });
  it('under a reaction the camera stands still', () => {
    const {video, at, stage, part} = mount({reactions: [{region: [0, 0, 1, 1], clip: {src: '/a.mp4'}, startAt: 0}]});
    at(1);
    Object.assign(part('lobby-film lobby-film-reaction')!, {readyState: 1, duration: 2});
    stage.react(100, 100);
    const held = video.style.transform;
    at(2);
    expect(video.style.transform).toBe(held);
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
  it('the video breathes, gets the push-in, then the punch that decays, then back to rest', () => {
    const {video, at} = mount();
    at(3); expect(scaleOf(video)).toBeCloseTo(1.032, 3);
    at(12.1); const push = scaleOf(video);
    expect(push).toBeGreaterThan(1.03); expect(push).toBeLessThanOrEqual(1.08);
    at(12.2); const hit = scaleOf(video);
    expect(hit).toBeCloseTo(1.241, 2);
    at(12.4); const later = scaleOf(video);
    expect(later).toBeLessThan(hit); expect(later).toBeGreaterThan(1.07);
    at(13.2); expect(scaleOf(video)).toBeLessThan(later);
    at(18.9); expect(scaleOf(video)).toBeCloseTo(COVER_REST, 6);
  });
  it('the pivot moves with the framing from the idle focus to the shock focus', () => {
    const {video, at} = mount({box: [390, 844]});
    at(1);
    expect(parseFloat(video.style.transformOrigin.split(' ')[1])).toBeCloseTo(0.3 * 844, 3);
    at(14);
    expect(parseFloat(video.style.transformOrigin.split(' ')[1])).toBeCloseTo(0.28 * 844, 3);
  });
  it('the shake moves the element and never bares a covering edge', () => {
    const {video, at} = mount();
    for (const t of [3, 6, 9, 11.9, 12.21, 12.25, 12.3, 13, 13.5, 14, 16, 18.1, 18.5, 18.9]) {
      at(t);
      const [dx, dy] = shiftOf(video), s = scaleOf(video);
      expect((s - 1) * 390 / 2).toBeGreaterThanOrEqual(Math.abs(dx) - 1e-9);
      expect((s - 1) * 844 / 2).toBeGreaterThanOrEqual(Math.abs(dy) - 1e-9);
    }
    at(12.21); expect(Math.hypot(...shiftOf(video))).toBeGreaterThan(1);
  });
  it('the flash fades out over 0.28 s; the quake fires on the hit frame', () => {
    const {scene, at, part} = mount();
    at(12.1);
    const flash = part('lobby-film-flash')!;
    expect(Number(flash.style.opacity)).toBe(0);
    expect(scene.classList.contains('lobby-quake')).toBe(false);
    at(12.2); expect(Number(flash.style.opacity)).toBeCloseTo(0.9, 3);
    expect(scene.classList.contains('lobby-quake')).toBe(true);
    at(12.34); expect(Number(flash.style.opacity)).toBeCloseTo(0.45, 2);
    at(12.6); expect(Number(flash.style.opacity)).toBe(0);
    expect(scene.classList.contains('lobby-film-impact')).toBe(true);
  });
  it('reduced motion: the UI still hides; no camera, flash, quake or canvas work, also if it turns on later', () => {
    reduced = true;
    const {video, calls, scene, at, part} = mount();
    at(3); at(12.1); at(12.2); at(13);
    expect(calls).toEqual([[true], [true, true]]);
    expect(video.style.transform ?? '').toBe('');
    expect(part('lobby-film-flash')?.style.opacity ?? '0').toBe('0');
    expect(scene.classList.contains('lobby-quake')).toBe(false);
    const ctx = part('lobby-film-fx')!.ctx!;
    expect(ctx.counts.drawImage ?? 0).toBe(0); expect(ctx.counts.arc ?? 0).toBe(0);
    at(18.3); expect(calls.at(-1)).toEqual([false, false]);
    reduced = false; at(3); expect(video.style.transform).not.toBe('');
    const before = ctx.counts.clearRect;
    reduced = true; at(4);
    expect(video.style.transform).toBe(''); expect(video.style.transformOrigin).toBe('');
    expect(ctx.counts.clearRect).toBe(before + 1);   // what the last frame drew is wiped once
    const clears = ctx.counts.clearRect, draws = ctx.counts.drawImage;
    at(5); expect(ctx.counts.clearRect).toBe(clears); expect(ctx.counts.drawImage).toBe(draws);
  });
});

// #552: an obstructed lobby does not shock. The film plays idle and greeting and turns back before shockAt; the portrait effects read the same clock.
describe('a window over the lobby: no part of the shock', () => {
  it('crossing shockAt with a window open: back to 0, no UI hiding, no zoom, no flash, no rays or burst, the motes go on', () => {
    const {calls, at, video, part, scene} = mount({shockPolicy: () => false});
    at(8);
    const fx = part('lobby-film-fx')!.ctx!, motes = fx.counts.drawImage;
    expect(motes).toBe(80);
    for (const t of [11.9, 12, 12.1, 12.2, 12.3, 13, 15]) {
      at(t);
      expect(video.currentTime).toBe(0);
      expect(scaleOf(video)).toBeLessThan(1.04);
      expect(Number(part('lobby-film-flash')!.style.opacity)).toBe(0);
    }
    expect(calls).toEqual([]);
    expect(scene.classList.contains('lobby-quake')).toBe(false);
    expect(fx.counts.arc ?? 0).toBe(0); expect(fx.counts.ellipse ?? 0).toBe(0);
    expect(fx.counts.drawImage).toBeGreaterThan(motes);
  });
  it('the window opens in the middle of the shock: all of it stops and the UI comes back', () => {
    let allowed = true;
    const {calls, at, video, part} = mount({shockPolicy: () => allowed});
    at(12.1); at(12.3);
    expect(calls).toEqual([[true], [true, true]]);
    allowed = false; at(12.4);
    expect(video.currentTime).toBe(0);
    expect(calls.at(-1)).toEqual([false]);
    expect(Number(part('lobby-film-flash')!.style.opacity)).toBe(0);
    allowed = true; at(1);
    expect(calls.at(-1)).toEqual([false]);
    at(12.3); expect(calls.slice(-2)).toEqual([[true], [true, true]]);
  });
});

describe('drawFilmFx: film_lobby.py on one canvas, with a ceiling on one frame\'s work', () => {
  const sprites = {main: {}, white: {}};
  const frameAt = (t: number, theme = FX_THEME) => { const ctx = recorder(); drawFilmFx(ctx, {W: 390, H: 844, t, T: TIMING, cx: 195, cy: 250, theme, sprites}); return ctx; };
  const work = (ctx: Ctx) => (ctx.counts.drawImage ?? 0) + (ctx.counts.arc ?? 0) + (ctx.counts.ellipse ?? 0);
  it.each([[1, 80, 0, 0], [8, 80, 0, 0], [12.1, 0, 0, 0], [12.3, 0, 16 + 180, 40], [13.9, 0, 16 + 180, 40], [14.1, 0, 16, 0], [17, 0, 16, 0], [18.4, 80, 16, 0], [18.81, 80, 0, 0]])('t = %s: %s motes, %s arcs, %s petals', (t, motes, arcs, petals) => {
    const ctx = frameAt(t);
    expect(ctx.counts.drawImage ?? 0).toBe(motes);
    expect(ctx.counts.arc ?? 0).toBe(arcs);
    expect(ctx.counts.ellipse ?? 0).toBe(petals);
  });
  it('never more than 80 motes or 220 burst pieces plus the 16 rays in one frame', () => {
    for (let t = 0; t < 19; t += 0.1) {
      const ctx = frameAt(t);
      expect(ctx.counts.drawImage ?? 0).toBeLessThanOrEqual(80);
      expect(work(ctx)).toBeLessThanOrEqual(80 + 220 + 16);
    }
  });
  it('the colours are the theme\'s: rays main and main-accent, burst main and accent, petals main lightened', () => {
    const theme = {main: [10, 20, 30], accent: [200, 100, 50]};
    const fills = frameAt(12.3, theme).fills.join(' ');
    expect(fills).toContain('rgba(10,20,30,');
    expect(fills).toContain('rgba(200,100,50,');
    expect(fills).toContain('rgba(' + [10 * 0.45 + 200 * 0.55, 20 * 0.45 + 100 * 0.55, 30 * 0.45 + 50 * 0.55].map(Math.round) + ',');   // main and accent mixed
    expect(fills).toContain('rgba(' + [10 * 0.6 + 255 * 0.4, 20 * 0.6 + 255 * 0.4, 30 * 0.6 + 255 * 0.4].map(Math.round) + ',');   // the petals
    expect(fills).not.toContain('235,240,255');
  });
  it('the default is the pale white of R0h', () => {
    expect(FX_THEME).toEqual({main: [235, 240, 255], accent: [255, 245, 230]});
    expect(frameAt(12.3).fills.join(' ')).toContain('rgba(235,240,255,');
  });
  it('70% of the motes are the main colour, the rest white', () => {
    const used = {main: 0, white: 0}, ctx = recorder();
    ctx.drawImage = (image: unknown) => { used[image === sprites.main ? 'main' : 'white']++; };
    drawFilmFx(ctx, {W: 390, H: 844, t: 1, T: TIMING, cx: 0, cy: 0, theme: FX_THEME, sprites});
    expect(used.main + used.white).toBe(80);
    expect(used.main / 80).toBeGreaterThan(0.55); expect(used.main / 80).toBeLessThan(0.85);
  });
  it('the motes fade out over the 0.4 s before the shock and back in after the return', () => {
    const alphaAt = (t: number) => { const ctx = recorder(); let alpha = 0; ctx.drawImage = () => { alpha = ctx.globalAlpha as number; }; drawFilmFx(ctx, {W: 390, H: 844, t, T: TIMING, cx: 0, cy: 0, theme: FX_THEME, sprites}); return alpha; };
    expect(alphaAt(11)).toBe(1);
    expect(alphaAt(11.8)).toBeCloseTo(0.5, 9);
    expect(alphaAt(18.5)).toBeCloseTo(0.5, 9);
    expect(alphaAt(18.8)).toBe(1);
  });
  it('the stage colours its sprite from fxTheme and leaves the old films alone', () => {
    const {part} = mount({fxTheme: {main: [1, 2, 3], accent: [4, 5, 6]}});
    const sprite = created.find(n => n.tag === 'canvas' && n.ctx?.fills.some(fill => fill.startsWith('rgba(1,2,3,')));
    expect(sprite).toBeTruthy();
    expect(part('lobby-film-fx')).toBeTruthy();
  });
});

describe('every other film keeps its old output', () => {
  const OLD = {shockAt: 5, hitAt: 5.18, shockEnd: 7.35};
  const untouched = (video: Fake, part: (c: string) => Fake | undefined) => {
    expect(video.style.transform ?? '').toBe('');
    expect(video.style.width ?? '').toBe('');
    for (const name of ['lobby-film-flash', 'lobby-film-backdrop', 'lobby-film-fx']) expect(part(name)).toBeUndefined();
    expect(created.some(n => n.tag === 'canvas')).toBe(false);
  };
  it('landscape without a cutout: the plain signal and nothing added', () => {
    const {video, calls, at, part, scene} = mount({size: [1280, 854], box: [1440, 900], timing: OLD});
    at(1); at(5.1); at(5.2); at(6); at(7.4);
    expect(calls).toEqual([[true], [false]]);
    untouched(video, part);
    expect(scene.classList.contains('lobby-film-impact')).toBe(false);
  });
  it('landscape on a phone: cover, nothing added', () => {
    const {video, part, at} = mount({size: [1280, 720], box: [390, 844], timing: OLD});
    at(5.2); untouched(video, part);
  });
  it('landscape with a cutout: the plain signal, no stage camera', () => {
    const {video, calls, at, part} = mount({size: [1280, 854], box: [1440, 900], timing: OLD, cutout: {src: '/c.png', host: node('div')}});
    at(5.1); at(5.2); at(7.4);
    expect(calls).toEqual([[true], [false]]);
    untouched(video, part);
  });
  it('idlePan and fxTheme mean nothing to a landscape film', () => {
    const plain = mount({size: [1280, 854], box: [390, 844], timing: OLD}), panned = mount({size: [1280, 854], box: [390, 844], timing: OLD, idlePan: 0.65, fxTheme: {main: [1, 2, 3], accent: [4, 5, 6]}});
    plain.at(1); panned.at(1);
    expect(panned.video.style.objectPosition).toBe(plain.video.style.objectPosition);
    expect(created.some(n => n.tag === 'canvas')).toBe(false);
  });
  it('portrait with a cutout: the cutout path, no stage camera, no flash, the plain signal', () => {
    const {video, calls, at, part} = mount({cutout: {src: '/c.png', host: node('div')}});
    at(12.1); at(12.2); at(18.3);
    expect(calls).toEqual([[true], [false]]);
    expect(video.style.transform ?? '').toBe('');
    expect(part('lobby-film-flash')).toBeUndefined();
    expect(part('lobby-film-fx')).toBeUndefined();
  });
  it('a service film (focusMode cover) is never touched, portrait or not', () => {
    const {video, part, at} = mount({focusMode: 'cover', subject: undefined, size: [720, 1246], box: [1280, 720]});
    at(12.3); untouched(video, part);
  });
  it('subjectAt is the old formula', () => {
    const T = {hitAt: 5, shockEnd: 7}, pivot = [0.7, 0.45], subject = {idle: {point: [0.3, 0.5]}, shock: {point: [0.72, 0.4]}}, cam = shockCamera(0.1);
    const got = subjectAt(subject, pivot, T, 8, 5.1, 720 / 1280);
    expect(got[0]).toBeCloseTo(0.7 + cam.scale * 0.02 + cam.dx / 1280, 12);
    expect(got[1]).toBeCloseTo(0.45 + cam.scale * -0.05 + cam.dy / 720, 12);
  });
});

describe('fit: the whole frame in a box wider than it, cover otherwise', () => {
  it('1280x720: the frame rectangle, centred, on the film and on every clip; the backdrop behind the film, effects and flash above it', () => {
    const {video, scene, part} = mount({box: [1280, 720], reactions: [{region: [0, 0, 0.1, 0.1], clip: {src: '/a.mp4'}, startAt: 0}]});
    const w = 720 * 720 / 1246;
    expect(parseFloat(video.style.width)).toBeCloseTo(w, 6);
    expect(parseFloat(video.style.height)).toBe(720);
    expect(parseFloat(video.style.left)).toBeCloseTo((1280 - w) / 2, 6);
    expect(video.style.top).toBe('0px');
    const clip = part('lobby-film lobby-film-reaction')!;
    expect(clip.style.width).toBe(video.style.width); expect(clip.style.left).toBe(video.style.left);
    const backdrop = part('lobby-film-backdrop')!, order = (n: Fake) => scene.children.indexOf(n);
    expect(backdrop.hidden).toBe(false);
    expect(order(backdrop)).toBeLessThan(order(video));
    expect(order(part('lobby-film-fx')!)).toBeGreaterThan(order(clip));
    expect(order(part('lobby-film-flash')!)).toBeGreaterThan(order(part('lobby-film-fx')!));
  });
  it('a box exactly as wide as the frame, or narrower: cover', () => {
    for (const box of [[720, 1246], [390, 844]] as Array<[number, number]>) {
      const {video, part} = mount({box});
      expect(video.style.width ?? '').toBe('');
      expect(part('lobby-film-backdrop')).toBeUndefined();
    }
  });
  it('a turn switches at once, both ways; the effects canvas follows the stage', () => {
    const {video, scene, part, refit} = mount({box: [844, 390]});
    const run = (w: number, h: number) => { scene.clientWidth = w; scene.clientHeight = h; refit(); };
    expect(part('lobby-film-backdrop')!.hidden).toBe(false);
    run(390, 844);
    expect(video.style.width).toBe('');
    expect(part('lobby-film-backdrop')!.hidden).toBe(true);
    expect(part('lobby-film-fx')!.width).toBe(390); expect(part('lobby-film-fx')!.height).toBe(844);
    run(844, 390);
    expect(parseFloat(video.style.width)).toBeCloseTo(390 * 720 / 1246, 6);
    expect(part('lobby-film-backdrop')!.hidden).toBe(false);
  });
  it('the effects canvas is at most 2 device pixels per CSS pixel', () => {
    vi.stubGlobal('devicePixelRatio', 3);
    const {part} = mount();
    expect(part('lobby-film-fx')!.width).toBe(780);
  });
  it('a whole frame rests at or under 1 in the idle part', () => {
    const {video, at} = mount({box: [1280, 720]});
    at(3); expect(scaleOf(video)).toBeLessThanOrEqual(1);
    at(9); expect(scaleOf(video)).toBeLessThanOrEqual(1);
  });
  it('the backdrop draws when the clock moves, and not while the film stands still (under a reaction)', () => {
    const {at, part} = mount({box: [1280, 720]});
    const count = () => part('lobby-film-backdrop')!.ctx?.counts.drawImage ?? 0;
    at(2); expect(count()).toBe(1);
    at(2); expect(count()).toBe(1);
    at(2.1); expect(count()).toBe(2);
  });
  it('a turn under a playing reaction: the clip takes the film\'s rectangle and position', () => {
    const {video, stage, scene, part, refit} = mount({box: [844, 390], reactions: [{region: [0, 0, 1, 1], clip: {src: '/a.mp4'}, startAt: 0}]});
    const clip = part('lobby-film lobby-film-reaction')!;
    Object.assign(clip, {readyState: 1, duration: 2});
    video.getBoundingClientRect = () => ({left: 200, top: 0, width: 225, height: 390});
    expect(stage.react(300, 100)).toBe(true);
    scene.clientWidth = 390; scene.clientHeight = 844; video.clientWidth = 390; video.clientHeight = 844;
    refit();
    expect(clip.style.width).toBe('');
    expect(video.style.objectPosition).toBeTruthy();
    expect(clip.style.objectPosition).toBe(video.style.objectPosition);
  });
  it('dispose takes the backdrop, the effects and the flash with it', () => {
    const {stage, part} = mount({box: [1280, 720]});
    const nodes = ['lobby-film-backdrop', 'lobby-film-flash', 'lobby-film-fx'].map(name => part(name)!);
    stage.dispose();
    for (const n of nodes) expect(n.isConnected).toBe(false);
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
const serve = () => vi.stubGlobal('fetch', async (url: string) => url === '/assets/manifest.json' ? {ok: true, json: async () => structuredClone(manifest)} : {ok: false, status: 404, json: async () => null});
const registry = async () => {
  vi.resetModules();
  serve();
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
// The options the registry hands the stage for one sin.
async function optionsFor(patch: Record<string, unknown>) {
  const seen: Array<Record<string, unknown>> = [];
  vi.resetModules();
  vi.doMock('../../ops/ro-stack/dashboard/film-stage.mjs', () => ({filmStage: (_scene: Fake, options: Record<string, unknown>) => { seen.push(options); return {video: {}, shock() {}, dispose() {}}; }}));
  manifest = {weekdayTimezone: 'Asia/Taipei', sins: SINS.map((_, i) => sin(i, {timeline: LONG, ...patch}))};
  serve();
  try {
    const reg = await import('../../ops/ro-stack/dashboard/lobby-npc-registry.mjs') as unknown as Registry;
    await (await reg.pick('pride', {now: DAY(0)}))!.mount(node('div'));
  } finally { vi.doUnmock('../../ops/ro-stack/dashboard/film-stage.mjs'); vi.resetModules(); }
  expect(seen).toHaveLength(1);
  return seen[0];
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
    const {timing} = await optionsFor({timeline: {...LONG, idleEnd}}) as {timing: Record<string, number>};
    expect(timing.idleEnd).toBe(want);
    expect(timing.shockAt).toBe(12);
  });
  it('a bad idleEnd keeps the showcase', async () => {
    manifest = {weekdayTimezone: 'Asia/Taipei', sins: SINS.map((_, i) => sin(i, {timeline: {...LONG, idleEnd: 99}}))};
    expect(await (await registry()).pick('pride', {now: DAY(0)})).toBeTruthy();
  });
});

describe('the manifest\'s idlePan and fxTheme (optional; malformed means the default, the showcase stays)', () => {
  it.each([[0.65, 0.65], [0, 0], [1, 1], [1.01, undefined], [-0.1, undefined], ['0.65', undefined], [null, undefined], [undefined, undefined]])('idlePan %s reaches the stage as %s', async (idlePan, want) => {
    expect((await optionsFor({idlePan})).idlePan).toBe(want);
  });
  const GOOD = {main: [210, 225, 255], accent: [255, 240, 220]};
  it('a full theme reaches the stage', async () => {
    expect((await optionsFor({fxTheme: GOOD})).fxTheme).toEqual(GOOD);
  });
  it.each([
    ['no accent', {main: [1, 2, 3]}],
    ['no main', {accent: [1, 2, 3]}],
    ['two channels', {main: [1, 2], accent: [1, 2, 3]}],
    ['over 255', {main: [1, 2, 256], accent: [1, 2, 3]}],
    ['negative', {main: [1, 2, 3], accent: [-1, 2, 3]}],
    ['a string', {main: '1,2,3', accent: [1, 2, 3]}],
    ['not a theme', 'blue'],
    ['null', null],
  ])('%s: the default colours', async (_label, fxTheme) => {
    expect((await optionsFor({fxTheme})).fxTheme).toBeUndefined();
  });
});
