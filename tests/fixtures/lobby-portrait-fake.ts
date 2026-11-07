// The fake DOM and media sink of the portrait film tests (lobby-portrait-film.test.ts, lobby-portrait-stage.test.ts): filmStage and the registry run for real. Time is driven by setting video.currentTime and running the
// requestAnimationFrame callback by hand (no sleeping). The drawing context records every call with its arguments and the alpha, composite and fill it had.
import {afterEach, beforeEach, expect, vi} from 'vitest';
import {filmStage} from '../../ops/ro-stack/dashboard/film-stage.mjs';

export type Paint = {op: string; alpha: number; composite: string; style: unknown};
export type Ctx = Record<string, unknown> & {counts: Record<string, number>; fills: string[]; log: Record<string, unknown[][]>; paints: Paint[]; globalAlpha: number; globalCompositeOperation: string};
export const recorder = (): Ctx => {
  const ctx = {counts: {} as Record<string, number>, fills: [] as string[], log: {} as Record<string, unknown[][]>, paints: [] as Paint[], globalAlpha: 1, globalCompositeOperation: 'source-over'} as Ctx;
  let style: unknown;
  for (const name of ['drawImage', 'arc', 'ellipse', 'fill', 'beginPath', 'moveTo', 'closePath', 'clearRect', 'fillRect', 'setTransform', 'translate']) ctx[name] = (...args: unknown[]) => {
    ctx.counts[name] = (ctx.counts[name] ?? 0) + 1;
    (ctx.log[name] ??= []).push(args);
    if (name === 'drawImage' || name === 'fill') ctx.paints.push({op: name, alpha: ctx.globalAlpha, composite: ctx.globalCompositeOperation, style});
  };
  ctx.createRadialGradient = (...args: unknown[]) => {
    ctx.counts.createRadialGradient = (ctx.counts.createRadialGradient ?? 0) + 1;
    (ctx.log.createRadialGradient ??= []).push(args);
    const stops: string[] = [];
    return {stops, addColorStop: (_at: number, colour: string) => { stops.push(colour); ctx.fills.push(colour); }};
  };
  Object.defineProperty(ctx, 'fillStyle', {get: () => style, set(value: unknown) { style = value; if (typeof value === 'string') ctx.fills.push(value); }});
  return ctx;
};
export interface Fake {
  tag: string; className: string; dataset: Record<string, string>; attrs: Record<string, string>; children: Fake[]; hidden?: boolean; isConnected: boolean; src?: string; parent?: Fake; ctx?: Ctx; width: number; height: number;
  style: Record<string, string> & {setProperty(k: string, v: string): void; removeProperty(k: string): void};
  listeners: Record<string, Array<(e?: unknown) => void>>; readyState: number; currentTime: number; duration: number; videoWidth: number; videoHeight: number; clientWidth: number; clientHeight: number; paused: boolean; seeking: boolean; offsetWidth: number;
  classList: {add(...c: string[]): void; remove(...c: string[]): void; contains(c: string): boolean; toggle(c: string, on?: boolean): void};
  setAttribute(k: string, v: string): void; removeAttribute(): void; append(...x: Fake[]): void; prepend(...x: Fake[]): void; before(x: Fake): void; remove(): void;
  addEventListener(t: string, f: (e?: unknown) => void, o?: unknown): void; removeEventListener(): void; play(): Promise<void>; pause(): void; load(): void;
  getBoundingClientRect(): {left: number; top: number; width: number; height: number}; getContext(): Ctx; requestVideoFrameCallback?: (f: (now: number, meta: {mediaTime: number}) => void) => number; cancelVideoFrameCallback?: () => void;
}
let frameCallback = false;
export let onFrame: (now: number, meta: {mediaTime: number}) => void = () => {};
export const useFrameCallback = () => { frameCallback = true; };
export const created: Fake[] = [];
export const node = (tag: string): Fake => {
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
export let frame: (() => void) | null = null, mediaQueries = 0;
let reduced = false;
export const motionListeners = new Set<(event: {matches: boolean}) => void>();
export const setReduced = (value: boolean) => { reduced = value; for (const listener of motionListeners) listener({matches: value}); };
export const installFakes = () => { beforeEach(() => {
  created.length = 0; reduced = false; frameCallback = false; mediaQueries = 0; motionListeners.clear();
  vi.stubGlobal('document', {createElement: node, addEventListener() {}, removeEventListener() {}, hidden: false, body: node('body'), querySelector: (selector: string) => selector === 'meta[name="auction-asset-root"]' ? {content: '/assets/'} : null});
  vi.stubGlobal('window', {matchMedia: () => { mediaQueries++; return {matches: reduced, addEventListener: (_type: string, listener: (event: {matches: boolean}) => void) => motionListeners.add(listener), removeEventListener: (_type: string, listener: (event: {matches: boolean}) => void) => motionListeners.delete(listener)}; }});
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => { frame = f; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => { frame = null; });
});
afterEach(() => vi.unstubAllGlobals()); };

export const TIMING = {shockAt: 12, hitAt: 12.2, shockEnd: 18.2, idleEnd: 6};
export const FOCUS = {idle: [0.4, 0.3], shock: [0.55, 0.28]}, SUBJECT = {idle: {point: [0.4, 0.3]}, shock: {point: [0.55, 0.28]}};
export const FILM = {id: 'x', src: '/film.mp4', poster: '/poster.jpg'};
export const PORTRAIT = {w: 720, h: 1246}, PHONE = {w: 390, h: 844};
export type Stage = {video: Fake; shock(): void; react(x: number, y: number): boolean; dispose(): void};
export type StageOptions = Record<string, unknown> & {size?: [number, number]; box?: [number, number]};
export function mount({size = [720, 1246], box = [390, 844], ...options}: StageOptions = {}) {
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
export const scaleOf = (video: Fake) => Number(/scale\(([\d.]+)\)/.exec(video.style.transform ?? '')?.[1] ?? 1);
export const shiftOf = (video: Fake) => /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\)/.exec(video.style.transform ?? '')!.slice(1).map(Number);
export const xOf = (video: Fake) => parseFloat(video.style.objectPosition);

// The registry and the stage together: what a manifest says is what the film does.
export type Handle = Stage & {video: Fake};
export type Show = {mount: (scene: Fake, options?: Record<string, unknown>) => Promise<Handle | null>};
export type Registry = {pick: (id: string, options?: {now?: Date}) => Promise<Show | null>};
export const SINS = ['pride', 'wrath', 'envy', 'greed', 'lust', 'gluttony', 'sloth'];
export const sin = (i: number, patch: Record<string, unknown> = {}) => ({weekday: i + 1, id: SINS[i], name: 'n' + i, video: `films/${i}.mp4`, poster: `films/${i}.jpg`, idleFocus: [0.3, 0.5], shockFocus: [0.7, 0.4], ...patch});
export const SHARED = {shockAt: 5, shockHit: 5.18, returnAt: 7.35}, LONG = {shockAt: 12, shockHit: 12.2, returnAt: 18.2};
let manifest: Record<string, unknown> = {};
export const setManifest = (value: Record<string, unknown>) => { manifest = value; };
const serve = () => vi.stubGlobal('fetch', async (url: string) => url === '/assets/manifest.json' ? {ok: true, json: async () => structuredClone(manifest)} : {ok: false, status: 404, json: async () => null});
export const registry = async () => {
  vi.resetModules();
  serve();
  return await import('../../ops/ro-stack/dashboard/lobby-npc-registry.mjs') as unknown as Registry;
};
export const DAY = (i: number) => new Date(Date.parse('2026-10-26T04:00:00Z') + i * 864e5);   // a Monday in Taipei, plus i days: sin i is that day's
export async function drive(id: string, reg: Registry, i: number) {
  const show = await reg.pick(id, {now: DAY(i)});
  if (!show) return null;
  const scene = node('div'), windows: unknown[][] = [];
  const handle = (await show.mount(scene, {onShockWindow: (...a: unknown[]) => windows.push(a)}))!;
  Object.assign(handle.video, {videoWidth: 1280, videoHeight: 720, clientWidth: 1440, clientHeight: 900, readyState: 2, duration: 19});
  const at = (t: number) => { handle.video.currentTime = t; for (const listener of handle.video.listeners.timeupdate ?? []) listener(); frame!(); };
  return {handle, at, windows, scene};
}
// The options the registry hands the stage for one sin.
export async function optionsFor(patch: Record<string, unknown>) {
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
