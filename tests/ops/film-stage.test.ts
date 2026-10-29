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

// Subject framing (the lobby): film.py's camera moves the subject, the frame follows it, nothing scales up for the action.
describe('subjectAt (where the character is on the film at a media time)', () => {
  const SUBJECT = {idle: {point: [0.6, 0.3], box: [0.5, 0.05, 0.7, 1]}, shock: {point: [0.4, 0.4], box: [0.3, 0.2, 0.5, 1]}};
  const PIVOT = [0.45, 0.15], T = {shockAt: 5, hitAt: 5.18, shockEnd: 7.35}, ASPECT = 0.5625;
  const at = async (t: number, duration = 8) => (await import('../../ops/ro-stack/dashboard/film-stage.mjs')).subjectAt(SUBJECT, PIVOT, T, duration, t, ASPECT);

  it('idle image until the hit frame, including the windup after shockAt', async () => {
    expect(await at(2)).toBe(SUBJECT.idle);
    expect(await at(5.1)).toBe(SUBJECT.idle);
  });
  it("after the hit it is film.py's camera about the pivot: scale 1.16 right at the hit, settling onto the plain shock point", async () => {
    const hit = await at(5.18), settled = await at(7.0);
    // u=0: scale 1.16 (sin 0 = 0), shake 18 px along (0, 1) in 1280-wide pixels: dy = 18 / (1280 * ASPECT) of the frame height.
    expect(hit.point[0]).toBeCloseTo(0.45 + 1.16 * (0.4 - 0.45), 6);
    expect(hit.point[1]).toBeCloseTo(0.15 + 1.16 * (0.4 - 0.15) + 18 / 720, 6);
    expect(settled.point[0]).toBeCloseTo(0.4, 2);
    expect(settled.point[1]).toBeCloseTo(0.4, 2);
  });
  it('the shock box moves with the same camera (both corners)', async () => {
    const hit = await at(5.18);
    expect(hit.box[0]).toBeCloseTo(0.45 + 1.16 * (0.3 - 0.45), 6);
    expect(hit.box[2]).toBeCloseTo(0.45 + 1.16 * (0.5 - 0.45), 6);
  });
  it("crossfades back to idle by film.py's ease over returnAt..end of file, without a jump at returnAt or at the loop point", async () => {
    const before = await at(7.3499), start = await at(7.35), mid = await at(7.675), end = await at(7.9999);
    expect(Math.abs(start.point[0] - before.point[0])).toBeLessThan(1e-3);
    expect(mid.point[0]).toBeCloseTo((start.point[0] + SUBJECT.idle.point[0]) / 2, 3);   // ease(0.5) = 0.5
    expect(end.point[0]).toBeCloseTo(SUBJECT.idle.point[0], 2);
  });
  it('without a known duration the return is the idle subject at once', async () => {
    expect(await at(7.5, Number.NaN)).toBe(SUBJECT.idle);
  });
});

describe('clearRegion (the part of the screen the body may use)', () => {
  const SIZE = {w: 393, h: 852};
  const CHROME = [
    {left: 0, top: 754, right: 393, bottom: 852},      // bottom bar
    {left: 4, top: 111, right: 188, bottom: 163},      // mode pill, top left
    {left: 331, top: 111, right: 389, bottom: 273},    // right rail
    {left: 4, top: 167, right: 69, bottom: 259},       // left column
    {left: 337, top: 698, right: 385, bottom: 746},    // more button
    {left: 56, top: 66, right: 268, bottom: 116},      // top bar capsules
  ];
  const touch = (a: {x0: number; y0: number; x1: number; y1: number}, r: {left: number; top: number; right: number; bottom: number}) =>
    Math.min(a.x1, r.right) > Math.max(a.x0, r.left) && Math.min(a.y1, r.bottom) > Math.max(a.y0, r.top);
  it('touches no avoided rectangle, whatever order they come in, and keeps the margin', async () => {
    const {clearRegion} = await import('../../ops/ro-stack/dashboard/film-stage.mjs');
    for (const order of [CHROME, [...CHROME].reverse(), [CHROME[3], CHROME[0], CHROME[5], CHROME[2], CHROME[4], CHROME[1]]]) {
      const region = clearRegion(SIZE, order, 8);
      for (const r of CHROME) expect(touch(region, {left: r.left - 7.9, top: r.top - 7.9, right: r.right + 7.9, bottom: r.bottom + 7.9}), JSON.stringify([region, r])).toBe(false);
      expect(region.x1 - region.x0).toBeGreaterThan(200);
      expect(region.y1 - region.y0).toBeGreaterThan(300);
    }
  });
  it('a side column is left out by its side when that is the cheaper cut', async () => {
    const {clearRegion} = await import('../../ops/ro-stack/dashboard/film-stage.mjs');
    expect(clearRegion({w: 360, h: 640}, [{left: 4, top: 76, right: 70, bottom: 500}], 8)).toEqual({x0: 78, y0: 0, x1: 360, y1: 640});
  });
  it('the score picks the rectangle (here: the widest, so the body may run under the rail instead of beside it); ties go to the bigger one', async () => {
    const {clearRegion} = await import('../../ops/ro-stack/dashboard/film-stage.mjs');
    expect(clearRegion(SIZE, [{left: 331, top: 111, right: 389, bottom: 273}], 8, r => r.x1 - r.x0)).toEqual({x0: 0, y0: 281, x1: 393, y1: 852});
    expect(clearRegion(SIZE, [{left: 331, top: 111, right: 389, bottom: 273}], 8, r => r.y1 - r.y0)).toEqual({x0: 0, y0: 0, x1: 323, y1: 852});
  });
  it('no rectangle at all is the whole scene; a scene that would be eaten up is also the whole scene', async () => {
    const {clearRegion} = await import('../../ops/ro-stack/dashboard/film-stage.mjs');
    expect(clearRegion(SIZE, [])).toEqual({x0: 0, y0: 0, x1: 393, y1: 852});
    expect(clearRegion({w: 100, h: 100}, [{left: 0, top: 0, right: 100, bottom: 100}], 8)).toEqual({x0: 0, y0: 0, x1: 100, y1: 100});
  });
});

describe('subjectScale / subjectCenterY / subjectPlacement (the portrait fit)', () => {
  const FILM = {w: 1280, h: 720}, SCENE = {w: 393, h: 852}, REGION = {x0: 8, y0: 200, x1: 385, y1: 700};
  const SUBJECT = {idle: {point: [0.6, 0.3], box: [0.5, 0.05, 0.7, 1]}, shock: {point: [0.55, 0.4], box: [0.4, 0.2, 0.65, 1]}};
  const lib = async () => import('../../ops/ro-stack/dashboard/film-stage.mjs');
  it('is never above cover, fits each side of the point on its own side, and never passes 70 percent of the width', async () => {
    const {subjectScale} = await lib();
    const s = subjectScale(SCENE, REGION, FILM, SUBJECT, 196.5);
    expect(s).toBeLessThan(Math.max(393 / 1280, 852 / 720));
    expect(196.5 - 0.15 * 1280 * s).toBeGreaterThanOrEqual(REGION.x0 - 1e-6);   // widest reach left of the point: shock 0.55 - 0.4
    expect(196.5 + 0.15 * 1280 * s).toBeLessThanOrEqual(REGION.x1 + 1e-6);
    expect(0.25 * 1280 * s).toBeLessThanOrEqual(0.7 * 393 + 1e-6);              // widest box: shock 0.25
  });
  it('is one number for the whole film: swapping the two segments changes nothing', async () => {
    const {subjectScale} = await lib();
    expect(subjectScale(SCENE, REGION, FILM, SUBJECT, 196.5)).toBe(subjectScale(SCENE, REGION, FILM, {idle: SUBJECT.shock, shock: SUBJECT.idle}, 196.5));
  });
  it('puts the point on the middle column and on one row in both segments, the body centred down the region', async () => {
    const {subjectScale, subjectCenterY, subjectPlacement} = await lib();
    const s = subjectScale(SCENE, REGION, FILM, SUBJECT, 196.5), cy = subjectCenterY(REGION, FILM, s, SUBJECT);
    for (const seg of [SUBJECT.idle, SUBJECT.shock]) {
      const [left, top] = subjectPlacement(seg, FILM, s, 196.5, cy);
      expect(left + seg.point[0] * 1280 * s).toBeCloseTo(196.5, 6);
      expect(top + seg.point[1] * 720 * s).toBeCloseTo(cy, 6);
    }
    const up = Math.max(0.3 - 0.05, 0.4 - 0.2) * 720 * s, down = Math.max(1 - 0.3, 1 - 0.4) * 720 * s;
    expect(cy - up - REGION.y0).toBeCloseTo(REGION.y1 - (cy + down), 6);
  });
});

describe('filmStage focusMode subject, and what it leaves alone', () => {
  const SUBJECT = {idle: {point: [0.6, 0.3], box: [0.5, 0.05, 0.7, 1]}, shock: {point: [0.55, 0.4], box: [0.4, 0.2, 0.65, 1]}};
  it('without focusMode (the service pages) a subject is ignored: the shock focus is followed as before and no backdrop is made', async () => {
    const filmStage = await loaded(), scene = node('div');
    const stage = filmStage(scene, {film: FILM, timing: TIMING, ambient: 'full-loop', music: false, className: 'lobby', focus: {idle: [0.3, 0.55], shock: [0.7, 0.45]}, subject: SUBJECT, avoid: '#x'});
    expect(scene.children.map(c => c.tag)).toEqual(['video']);
    Object.assign(stage.video, {clientWidth: 393, clientHeight: 852, videoWidth: 1280, videoHeight: 720});
    stage.video.listeners.loadedmetadata[0]({});
    const idle = stage.video.style.objectPosition;
    stage.video.currentTime = 6; stage.video.listeners.seeked[0]({});
    expect(stage.video.style.objectPosition).not.toBe(idle);
    expect((stage.video.style as unknown as Record<string, unknown>).width).toBeUndefined();
  });
  it('focusMode subject without a subject (older manifest) is the focus behaviour too', async () => {
    const filmStage = await loaded(), scene = node('div');
    const stage = filmStage(scene, {film: FILM, timing: TIMING, ambient: 'full-loop', music: false, className: 'lobby', focus: {idle: [0.3, 0.55], shock: [0.7, 0.45]}, focusMode: 'subject'});
    expect(scene.children.map(c => c.tag)).toEqual(['video']);
    Object.assign(stage.video, {clientWidth: 393, clientHeight: 852, videoWidth: 1280, videoHeight: 720});
    stage.video.listeners.loadedmetadata[0]({});
    expect(stage.video.style.objectPosition).toMatch(/%/);
  });
});
