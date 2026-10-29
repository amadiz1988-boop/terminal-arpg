// Playback core shared by the Valkyrie film and the lobby NPC films. Only the DOM/media sink and
// serviceMusic are fake; filmStage and valkyrieStage themselves run for real. Time is driven by
// setting video.currentTime and running the requestAnimationFrame callback by hand (no sleeping).
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const music = vi.hoisted(() => ({calls: [] as unknown[][], disposed: 0}));
vi.mock('../../ops/ro-stack/dashboard/service-audio.mjs', () => ({
  serviceMusic: (...args: unknown[]) => { music.calls.push(args); return {dispose: () => { music.disposed++; }}; },
}));

interface Fake {
  tag: string; className: string; textContent?: string; dataset: Record<string, string>; attrs: Record<string, string>; children: Fake[];
  style: {props: Record<string, string>; objectPosition?: string; setProperty(k: string, v: string): void};
  listeners: Record<string, Array<(e: unknown) => void>>; readyState: number; currentTime: number; loop: boolean; offsetWidth: number; paused: boolean;
  classList: {add(c: string): void; remove(c: string): void; contains(c: string): boolean};
  setAttribute(k: string, v: string): void; removeAttribute(): void; append(...x: Fake[]): void; prepend(...x: Fake[]): void;
  addEventListener(t: string, f: (e: unknown) => void): void; play(): Promise<void>; pause(): void; load(): void;
}
const node = (tag: string): Fake => {
  const classes = new Set<string>();
  const n: Fake = {
    tag, className: '', dataset: {}, attrs: {}, children: [], style: {props: {} as Record<string, string>, setProperty(k: string, v: string) { this.props[k] = v; }},
    listeners: {} as Record<string, Array<(e: unknown) => void>>, readyState: 0, currentTime: 0, loop: false, offsetWidth: 0, paused: true,
    classList: {add: (c: string) => void classes.add(c), remove: (c: string) => void classes.delete(c), contains: (c: string) => classes.has(c)},
    setAttribute(k: string, v: string) { this.attrs[k] = v; }, removeAttribute() {}, append(...x: Fake[]) { this.children.push(...x); },
    prepend(...x: Fake[]) { this.children.unshift(...x); },
    addEventListener(t: string, f: (e: unknown) => void) { (this.listeners[t] ??= []).push(f); },
    play() { this.paused = false; return Promise.resolve(); }, pause() { this.paused = true; }, load() {},
  };
  return n;
};
let frame: (() => void) | null = null;
beforeEach(() => {
  music.calls.length = 0; music.disposed = 0; frame = null;
  vi.stubGlobal('document', {createElement: node, addEventListener() {}, removeEventListener() {}, hidden: false});
  vi.stubGlobal('window', {matchMedia: () => ({matches: false})});
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => { frame = f; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => { frame = null; });
});
afterEach(() => vi.unstubAllGlobals());

const TIMING = {loopEnd: 4.92, shockAt: 5.0, hitAt: 5.18, shockEnd: 7.35};
const FILM = {id: 'x1', src: '/film.mp4', poster: '/poster.jpg'};
const BGM = {src: '/bgm.mp3', fadeMs: 1500};
const tick = (video: Fake, time: number) => { video.currentTime = time; frame!(); };
const quaking = (scene: Fake) => scene.classList.contains('lobby-quake');
const loaded = async () => {
  const {filmStage} = await import('../../ops/ro-stack/dashboard/film-stage.mjs');
  return filmStage as unknown as (scene: Fake, opts: Record<string, unknown>) => {video: Fake; shock(): void; dispose(): void; pick: unknown};
};

describe('filmStage ambient modes', () => {
  it("defaults to pre-shock: opens on the shock segment, then loops 0 to loopEnd", async () => {
    const filmStage = await loaded(), scene = node('div');
    const stage = filmStage(scene, {film: FILM, timing: TIMING, className: 'lobby'});
    expect(stage.video.loop).toBe(false);
    stage.video.readyState = 1; stage.video.listeners.loadedmetadata[0]({});
    expect(stage.video.currentTime).toBe(TIMING.shockAt);
    stage.video.listeners.ended[0]({});
    expect(stage.video.currentTime).toBe(0);
    tick(stage.video, 4.95);
    expect(stage.video.currentTime).toBe(0);
  });

  it("full-loop: the file loops natively, never cuts at loopEnd, shock() seeks to shockAt", async () => {
    const filmStage = await loaded(), scene = node('div');
    const stage = filmStage(scene, {film: FILM, timing: TIMING, ambient: 'full-loop', music: false, className: 'lobby'});
    expect(stage.video.loop).toBe(true);
    expect(stage.video.listeners.ended).toBeUndefined();
    tick(stage.video, 4.95);
    expect(stage.video.currentTime).toBe(4.95);
    tick(stage.video, 6.0);
    expect(stage.video.currentTime).toBe(6.0);
    stage.video.readyState = 1; stage.shock();
    expect(stage.video.currentTime).toBe(TIMING.shockAt);
  });

  it("full-loop quakes once each time a lap crosses the hit frame, not before it", async () => {
    const filmStage = await loaded(), scene = node('div');
    const stage = filmStage(scene, {film: FILM, timing: TIMING, ambient: 'full-loop', music: false, className: 'lobby'});
    tick(stage.video, 5.1);
    expect(quaking(scene)).toBe(false);
    tick(stage.video, 5.2);
    expect(quaking(scene)).toBe(true);
    scene.listeners.animationend[0]({target: scene});
    tick(stage.video, 5.3);
    expect(quaking(scene)).toBe(false);
  });
});

describe('filmStage music', () => {
  it('music:false never calls a music function, music:true opens the BGM and dispose closes it', async () => {
    const filmStage = await loaded();
    const silent = filmStage(node('div'), {film: FILM, timing: TIMING, bgm: BGM, music: false, className: 'lobby'});
    silent.dispose();
    expect(music.calls).toHaveLength(0);
    expect(music.disposed).toBe(0);
    const loud = filmStage(node('div'), {film: FILM, timing: TIMING, bgm: BGM, className: 'lobby'});
    expect(music.calls).toHaveLength(1);
    expect(music.calls[0][1]).toEqual({src: '/bgm.mp3', fadeMs: 1500, className: 'lobby-bgm'});
    loud.dispose();
    expect(music.disposed).toBe(1);
  });
});

describe('valkyrieStage keeps its behavior on the shared core', () => {
  it('pre-shock timeline, BGM on, valkyrie classes and banner', async () => {
    const {valkyrieStage, VALKYRIE_FILMS, VALKYRIE_BGM} = await import('../../ops/ro-stack/dashboard/valkyrie-film.mjs');
    const scene = node('div'), pick = VALKYRIE_FILMS[2];
    const stage = valkyrieStage(scene as never, {pick});
    expect(stage.pick).toBe(pick);
    expect(stage.video.loop).toBe(false);
    expect(stage.video.className).toBe('valkyrie-film');
    expect(stage.video.dataset.film).toBe('v3');
    expect(scene.dataset.valkyrie).toBe('v3');
    expect(scene.classList.contains('valkyrie-scene')).toBe(true);
    expect(scene.style.props['--valkyrie-accent']).toBe(pick.accent);
    expect(scene.style.props['--valkyrie-poster']).toBe('url("' + pick.poster + '")');
    const banner = scene.children[1];
    expect(banner.className).toBe('valkyrie-banner');
    expect(banner.children.map((c: Fake) => [c.tag, c.className, c.textContent]))
      .toEqual([['span', 'valkyrie-role', '轉職導師'], ['strong', 'valkyrie-name', '女武神'], ['span', 'valkyrie-style', '朱雀']]);
    expect(music.calls).toHaveLength(1);
    expect(music.calls[0][1]).toEqual({src: VALKYRIE_BGM.src, fadeMs: VALKYRIE_BGM.fadeMs, className: 'valkyrie-bgm'});
    tick(stage.video, 5.2);
    expect(scene.classList.contains('valkyrie-quake')).toBe(true);
    stage.shock();
    stage.video.readyState = 1; stage.shock();
    expect(stage.video.currentTime).toBe(5.0);
    stage.dispose();
    expect(music.disposed).toBe(1);
  });
});

describe('filmStage focus (character centred by the video clock)', () => {
  const FOCUS = {idle: [0.3, 0.5], shock: [0.7, 0.5]};
  const sized = (video: Fake, w: number, h: number) => Object.assign(video, {clientWidth: w, clientHeight: h, videoWidth: 1280, videoHeight: 720});
  const open = async (extra: Record<string, unknown> = {}) => {
    const filmStage = await loaded(), scene = node('div');
    const stage = filmStage(scene, {film: FILM, timing: TIMING, ambient: 'full-loop', music: false, className: 'lobby', focus: FOCUS, ...extra});
    return stage;
  };

  it('centres the idle point on a portrait phone box and moves to the shock point from shockAt until shockEnd', async () => {
    const {coverFocusPosition} = await import('../../ops/ro-stack/dashboard/film-stage.mjs');
    const stage = await open();
    sized(stage.video, 393, 852);
    stage.video.listeners.loadedmetadata[0]({});
    // 1280x720 covers 393x852 at scale 852/720; the frame is 1514x852. x=0.3 into the middle of the box:
    // (0.3*1514.7 - 196.5) / (1514.7 - 393) = 0.2299 -> 22.99 percent.
    const [ix] = coverFocusPosition(FOCUS.idle as [number, number], {w: 393, h: 852}, {w: 1280, h: 720});
    expect(ix).toBeCloseTo(22.99, 1);
    expect(stage.video.style.objectPosition).toBe(ix.toFixed(2) + '% 50.00%');
    const at = (time: number) => { stage.video.currentTime = time; stage.video.listeners.timeupdate[0]({}); return stage.video.style.objectPosition; };
    const idle = stage.video.style.objectPosition;
    expect(at(4.99)).toBe(idle);
    const shock = at(5.0);
    expect(shock).not.toBe(idle);
    expect(shock!.startsWith(coverFocusPosition(FOCUS.shock as [number, number], {w: 393, h: 852}, {w: 1280, h: 720})[0].toFixed(2))).toBe(true);
    expect(at(7.34)).toBe(shock);
    expect(at(7.35)).toBe(idle);
    expect(at(0.5)).toBe(idle);
  });

  it('follows the frame clock when requestVideoFrameCallback exists (no timeupdate listener, no timer)', async () => {
    const filmStage = await loaded();
    const queued: Array<(now: number, meta: {mediaTime: number}) => void> = [];
    const video = node('video') as Fake & {requestVideoFrameCallback?: unknown; cancelVideoFrameCallback?: unknown};
    video.requestVideoFrameCallback = (cb: (now: number, meta: {mediaTime: number}) => void) => { queued.push(cb); return queued.length; };
    video.cancelVideoFrameCallback = () => {};
    sized(video, 393, 852);
    vi.stubGlobal('document', {createElement: (tag: string) => tag === 'video' ? video : node(tag), addEventListener() {}, removeEventListener() {}, hidden: false});
    const stage = filmStage(node('div'), {film: FILM, timing: TIMING, ambient: 'full-loop', music: false, className: 'lobby', focus: FOCUS});
    const position = () => stage.video.style.objectPosition!;
    expect(stage.video.listeners.timeupdate).toBeUndefined();
    const idle = position();
    queued.shift()!(0, {mediaTime: 5.4});
    expect(position()).not.toBe(idle);
    queued.shift()!(0, {mediaTime: 7.6});
    expect(position()).toBe(idle);
  });

  it('without focus the video keeps whatever object-position the CSS gives it (Valkyrie unchanged)', async () => {
    const filmStage = await loaded(), scene = node('div');
    const stage = filmStage(scene, {film: FILM, timing: TIMING, className: 'lobby'});
    stage.video.readyState = 1; stage.video.listeners.loadedmetadata[0]({});
    expect(stage.video.style.objectPosition).toBeUndefined();
    expect(stage.video.listeners.timeupdate).toBeUndefined();
  });
});

describe('coverFocusPosition (object-position that centres a point of a cover-fitted frame)', () => {
  // frame 1280x720, rendered at scale k = max(box.w/1280, box.h/720); p = (f*rendered - box/2) / (rendered - box) on the overflowing axis.
  it.each([
    ['portrait phone: x overflows, y does not', {w: 393, h: 852}, [0.3, 0.55], [22.99, 50]],
    ['short wide box: y overflows, x does not', {w: 1440, h: 500}, [0.3, 0.55], [50, 63.06]],
    ['both axes exactly fit: nothing to shift', {w: 640, h: 360}, [0.1, 0.9], [50, 50]],
    ['focus near the left edge clamps to 0', {w: 393, h: 852}, [0.05, 0.5], [0, 50]],
    ['focus near the right edge clamps to 100', {w: 393, h: 852}, [0.97, 0.5], [100, 50]],
    ['frame centre stays at 50', {w: 393, h: 852}, [0.5, 0.5], [50, 50]],
  ])('%s', async (_name, box, focus, expected) => {
    const {coverFocusPosition} = await import('../../ops/ro-stack/dashboard/film-stage.mjs');
    const [x, y] = coverFocusPosition(focus as [number, number], box, {w: 1280, h: 720});
    expect(x).toBeCloseTo(expected[0], 1);
    expect(y).toBeCloseTo(expected[1], 1);
  });

  it('before layout (zero box or no video size yet) falls back to the plain fractions', async () => {
    const {coverFocusPosition} = await import('../../ops/ro-stack/dashboard/film-stage.mjs');
    const [x, y] = coverFocusPosition([0.3, 0.55], {w: 0, h: 0}, {w: 0, h: 0});
    expect([x, y]).toEqual([30, expect.closeTo(55, 5)]);
  });
});

describe('filmStage onShockWindow (the lobby steps its UI back while a sin film is in its shock segment)', () => {
  const open = async (extra: Record<string, unknown> = {}) => {
    const filmStage = await loaded(), seen: boolean[] = [];
    const stage = filmStage(node('div'), {film: FILM, timing: TIMING, ambient: 'full-loop', music: false, className: 'lobby', onShockWindow: (active: boolean) => seen.push(active), ...extra});
    return {stage, seen};
  };

  it('reports entering at shockAt and leaving at shockEnd from the video clock, once per crossing', async () => {
    const {stage, seen} = await open();
    const at = (time: number) => { stage.video.currentTime = time; stage.video.listeners.timeupdate[0]({}); };
    at(0.5); at(4.99);
    expect(seen).toEqual([]);
    at(5.0); at(6.2); at(7.34);
    expect(seen).toEqual([true]);
    at(7.35); at(7.9); at(0.2);
    expect(seen).toEqual([true, false]);
    at(5.4);
    expect(seen).toEqual([true, false, true]);
  });

  it('reports a seek into the shock segment (a click calls shock())', async () => {
    const {stage, seen} = await open();
    stage.video.readyState = 1; stage.shock();
    stage.video.listeners.seeked[0]({});
    expect(seen).toEqual([true]);
  });

  it('needs no focus, and without the option nothing is watched (Valkyrie unchanged)', async () => {
    const {stage, seen} = await open({focus: undefined});
    stage.video.currentTime = 6; stage.video.listeners.timeupdate[0]({});
    expect(seen).toEqual([true]);
    const filmStage = await loaded();
    const plain = filmStage(node('div'), {film: FILM, timing: TIMING, className: 'lobby'});
    expect(plain.video.listeners.timeupdate).toBeUndefined();
    expect(plain.video.listeners.seeked).toBeUndefined();
  });
});
