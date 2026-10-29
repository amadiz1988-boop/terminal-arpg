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
  style: {props: Record<string, string>; setProperty(k: string, v: string): void};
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
