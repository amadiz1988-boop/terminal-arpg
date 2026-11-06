// The two stage abilities 董卓 brought, without a browser: idleCamera (a wide clip lined up with a pan baked into the film) and the click-only shock sound. Only the DOM/media sink is fake; filmStage and the registry run for
// real. Every rule below is one row of CASES, and every decision of the new code has one row of MUTANTS: the source is changed in memory (a temp copy, the tree is never touched) and CASES must go red.
// Oracles: the window's left edge 292 at t = 0 and 721 at t = 6.04 was read from the delivered frames (中控 11/07); the rest of the pixel numbers are worked by hand in the comments.
import assert from 'node:assert/strict';
import {appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {filmStage as realStage} from '../../ops/ro-stack/dashboard/film-stage.mjs';
import {frame, installFakes, node} from '../fixtures/lobby-portrait-fake';
import type {Fake} from '../fixtures/lobby-portrait-fake';

installFakes();

type Stage = {video: Fake & {muted: boolean; volume: number}; shock(options?: {audible?: boolean}): void; react(x: number, y: number): boolean; syncPlayback(): boolean; dispose(): void};
type StageFn = (scene: Fake, options: Record<string, unknown>) => Stage;
type Prefs = Record<string, unknown>;
const T = {shockAt: 12.08, hitAt: 12.26, shockEnd: 18.3, idleEnd: 6.04};
const CAMERA = {sourceWidth: 2432, from: 0.1202, span: 0.1763, until: 6.04, ease: 'smoothstep'};
const CHEST = [0.241, 0.601, 0.374, 0.768], HIP = [0.485, 0.251, 0.703, 0.398];
const REACTIONS = [{region: CHEST, clip: {src: '/chest.mp4'}, startAt: 0}, {region: HIP, clip: {src: '/hip.mp4'}, startAt: 0}];
// By hand: 844 / 1870 = 0.45134 scale, so the film is 487.44 wide and the wide clip 1097.66 on a 390x844 phone; smoothstep(0.5) = 0.5, so at t = 3.02 the window starts at (0.1202 + 0.08815) * 2432 = 506.71.
const FILM_W = 487.44, CLIP_W = 1097.66, PAN = {0: 292.33, 3.02: 506.71} as const;
const screenX = (wideU: number, t: keyof typeof PAN) => (wideU * 2432 - PAN[t]) / 1080 * FILM_W;

let audio: Prefs = {};
function setup(stageFn: StageFn, {idleCamera = CAMERA as unknown, shockSound = true as unknown, reactions = REACTIONS as unknown, box = [390, 844], size = [1080, 1870], clipSize = [2432, 1870], ...rest}: Record<string, unknown> & {box?: number[]; size?: number[]; clipSize?: number[]} = {}) {
  audio = {};
  (window as unknown as {roAudio: unknown}).roAudio = {get: () => audio};
  const scene = node('div');
  [scene.clientWidth, scene.clientHeight] = box;
  const stage = stageFn(scene, {film: {id: 'x', src: '/film.mp4', poster: '/poster.jpg'}, timing: T, ambient: 'full-loop', music: false, className: 'lobby', focus: {idle: [0.2698, 0.4325], shock: [0.5, 0.155]}, focusMode: 'subject', idlePan: 0, reactions, idleCamera, shockSound, ...rest});
  const {video} = stage;
  Object.assign(video, {videoWidth: size[0], videoHeight: size[1], clientWidth: box[0], clientHeight: box[1], readyState: 2, duration: 18.87});
  const clip = (src: string) => scene.children.find(child => child.src === src)!;
  for (const src of ['/chest.mp4', '/hip.mp4']) if (clip(src)) Object.assign(clip(src), {videoWidth: clipSize[0], videoHeight: clipSize[1], clientWidth: box[0], clientHeight: box[1], readyState: 1, duration: 2.5});
  const refit = () => { for (const listener of video.listeners.loadedmetadata ?? []) listener(); };
  refit();
  const at = (t: number) => { video.currentTime = t; frame!(); };
  const fire = (target: Fake, type: string) => { for (const listener of target.listeners[type] ?? []) listener(); };
  const clipLeft = (target: Fake, width: number) => (target.clientWidth - width) * parseFloat(target.style.objectPosition) / 100;
  return {scene, stage, video, clip, refit, at, fire, clipLeft};
}
const near = (actual: number, expected: number, tolerance = 0.5) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

type Case = (stageFn: StageFn) => void | Promise<void>;
const CASES: Record<string, Case> = {
  // --- idleCamera ---
  'at t = 0 a tap on the chest in the wide picture plays the chest clip': stageFn => {
    const {stage, clip} = setup(stageFn);
    assert.equal(stage.react(screenX(0.3075, 0), 0.6845 * 844), true);
    assert.equal(clip('/chest.mp4').currentTime, 0);
    assert.ok(clip('/chest.mp4').listeners.seeked?.length, 'the chest clip was started');
    assert.ok(!clip('/hip.mp4').listeners.seeked?.length, 'the hip clip was not');
  },
  'the same screen point stops being the chest as the pan moves on': stageFn => {
    const {stage, at} = setup(stageFn);
    at(3.02);
    assert.equal(stage.react(screenX(0.3075, 0), 0.6845 * 844), false);   // (205.6 / 487.44 * 1080 + 506.71) / 2432 = 0.396, right of the chest's 0.374
  },
  'a point that is the hip at t = 3.02 is nothing at t = 0': stageFn => {
    const first = setup(stageFn);
    first.at(3.02);
    assert.equal(first.stage.react(screenX(0.52, 3.02), 0.3245 * 844), true);   // 342 px
    assert.ok(first.clip('/hip.mp4').listeners.seeked?.length);
    const second = setup(stageFn);
    assert.equal(second.stage.react(screenX(0.52, 3.02), 0.3245 * 844), false);   // (342 / 487.44 * 1080 + 292.33) / 2432 = 0.4318, left of the hip's 0.485
  },
  'the pan eases: a quarter of the way in time is less than a quarter of the way across': stageFn => {
    // smoothstep(0.25) = 0.15625: at t = 1.51 the window starts at (0.1202 + 0.1763 * 0.15625) * 2432 = 359.3, where a linear pan would be at 399.5; so this point is wide 0.37 (the chest) and not 0.3865.
    const {stage, at} = setup(stageFn);
    at(1.51);
    assert.equal(stage.react((0.37 * 2432 - 359.3) / 1080 * FILM_W, 0.6845 * 844), true);
  },
  'past the camera\'s end the window stays where it stopped': stageFn => {
    const {stage, at} = setup(stageFn, {timing: {...T, idleEnd: 8}, idleCamera: {...CAMERA, until: 4}});
    at(6);
    assert.equal(stage.react((0.4 * 2432 - 721.1) / 1080 * FILM_W, 0.6845 * 844), false, 'left of the hip at the stopped pan');
    assert.equal(stage.react((0.5 * 2432 - 721.1) / 1080 * FILM_W, 0.3245 * 844), true, 'the hip at the stopped pan 721');
  },
  'a half-size film of a half-size picture hits the same region': stageFn => {
    const {stage, clip} = setup(stageFn, {size: [540, 935], idleCamera: {...CAMERA, sourceWidth: 1216}});
    assert.equal(stage.react(screenX(0.3075, 0), 0.6845 * 844), true);
    assert.ok(clip('/chest.mp4').listeners.seeked?.length);
  },
  'the wide clip lies on the film at the tap: its left edge is the pan left of the film': stageFn => {
    const {stage, at, clip, clipLeft} = setup(stageFn);
    at(3.02);
    stage.react(screenX(0.52, 3.02), 0.3245 * 844);
    near(clipLeft(clip('/hip.mp4'), CLIP_W), -PAN[3.02] / 1080 * FILM_W);   // -228.7 px
  },
  'an idlePan off the left edge moves the clip with the film': stageFn => {
    const {stage, clip, clipLeft} = setup(stageFn, {idlePan: 1});
    // The film's left edge is now 390 - 487.44 = -97.44 on the screen, so the hit point moves that much too.
    stage.react(screenX(0.3075, 0) - 97.44, 0.6845 * 844);
    near(clipLeft(clip('/chest.mp4'), CLIP_W), -97.44 - PAN[0] / 1080 * FILM_W);
  },
  'a screen wider than the frame: the clip in the film\'s own rectangle, at the same pan': stageFn => {
    // The stage gives the film its exact rectangle: 720 * 1080 / 1870 = 415.83 wide; the clip is 936.4 wide in it.
    const {stage, video, clip, clipLeft, refit, scene} = setup(stageFn, {box: [1280, 720]});
    Object.assign(video, {clientWidth: 415.83}); Object.assign(clip('/chest.mp4'), {clientWidth: 415.83}); refit();
    assert.equal(scene.clientWidth, 1280);
    assert.equal(video.style.width, 415.8288770053476 + 'px');
    video.getBoundingClientRect = () => ({left: 432.08, top: 0, width: 415.83, height: 720});
    assert.equal(stage.react(432.08 + (0.3075 * 2432 - PAN[0]) / 1080 * 415.83, 0.6845 * 720), true);
    near(clipLeft(clip('/chest.mp4'), 936.4), -PAN[0] / 1080 * 415.83);
  },
  'a resize under a playing clip keeps it on the film, at the pan of the tap': stageFn => {
    const {stage, at, video, clip, clipLeft, refit, scene} = setup(stageFn);
    at(3.02);
    stage.react(screenX(0.52, 3.02), 0.3245 * 844);
    video.currentTime = 3.2;   // the film ran on until the clip was ready
    scene.clientWidth = 360; video.clientWidth = 360; clip('/hip.mp4').clientWidth = 360;
    refit();
    near(clipLeft(clip('/hip.mp4'), CLIP_W), -PAN[3.02] / 1080 * FILM_W);
  },
  'the clip over, the film goes on from the tap, not from 0': stageFn => {
    const {stage, at, video, clip, fire} = setup(stageFn);
    at(3.02);
    stage.react(screenX(0.52, 3.02), 0.3245 * 844);
    video.currentTime = 3.2;
    fire(clip('/hip.mp4'), 'seeked');
    fire(clip('/hip.mp4'), 'ended');
    assert.equal(video.currentTime, 3.02);
    assert.equal(video.paused, false);
  },
  'a clip that cannot play gives the film back at the tap too': async stageFn => {
    const {stage, at, video, clip, fire} = setup(stageFn);
    at(3.02);
    clip('/hip.mp4').play = () => Promise.reject(new Error('no'));
    stage.react(screenX(0.52, 3.02), 0.3245 * 844);
    fire(clip('/hip.mp4'), 'seeked');
    await flush();
    assert.equal(video.currentTime, 3.02);
  },
  'without a camera the old rules hold: film fractions, the film\'s own position, back to 0': stageFn => {
    const {stage, at, video, clip, fire} = setup(stageFn, {idleCamera: null});
    at(3.02);
    assert.equal(stage.react(0.3 * FILM_W, 0.7 * 844), true, 'x 0.3 of the film is inside the chest region only as a film fraction');
    assert.equal(clip('/chest.mp4').style.objectPosition, video.style.objectPosition);
    fire(clip('/chest.mp4'), 'seeked');
    fire(clip('/chest.mp4'), 'ended');
    assert.equal(video.currentTime, 0);
  },
  // --- the shock sound ---
  'an audible shock unmutes in the same call, at the shared level': stageFn => {
    const {stage, video} = setup(stageFn);
    assert.equal(video.muted, true);
    stage.shock({audible: true});
    assert.equal(video.muted, false);
    assert.equal(video.currentTime, T.shockAt);
    assert.equal(video.volume, 0.25 * 70 / 35);   // applySoundVolume: base 0.25, sound volume 70 against its reference 35, master 100
  },
  'the master volume scales it': stageFn => {
    const {stage, video} = setup(stageFn);
    audio = {masterVolume: 50};
    stage.shock({audible: true});
    assert.equal(video.volume, 0.25);
  },
  'a plain shock stays muted, and a plain shock after an audible one mutes': stageFn => {
    const {stage, video} = setup(stageFn);
    stage.shock();
    assert.equal(video.muted, true);
    stage.shock({audible: true});
    stage.shock();
    assert.equal(video.muted, true);
  },
  'a film without shockSound never unmutes': stageFn => {
    const {stage, video} = setup(stageFn, {shockSound: false});
    stage.shock({audible: true});
    assert.equal(video.muted, true);
  },
  'a film that is not loaded yet does not unmute (the seek did not happen)': stageFn => {
    const {stage, video} = setup(stageFn);
    video.readyState = 0;
    stage.shock({audible: true});
    assert.equal(video.muted, true);
  },
  'a shock the stage refuses does not unmute: under a reaction, disposed, covered': stageFn => {
    const first = setup(stageFn);
    first.stage.react(screenX(0.3075, 0), 0.6845 * 844);
    first.stage.shock({audible: true});
    assert.equal(first.video.muted, true, 'reacting');
    const second = setup(stageFn);
    second.stage.dispose();
    second.stage.shock({audible: true});
    assert.equal(second.video.muted, true, 'disposed');
    const third = setup(stageFn, {shockPolicy: () => false});
    third.stage.shock({audible: true});
    assert.equal(third.video.muted, true, 'covered');
  },
  'the film running into its shock by itself stays muted': stageFn => {
    const {at, video} = setup(stageFn);
    for (const t of [12.1, 12.5, 15, 18.4]) { at(t); assert.equal(video.muted, true, String(t)); }
  },
  'the sound lasts to 0.7 s after the return and no further': stageFn => {
    const {stage, at, video} = setup(stageFn);
    stage.shock({audible: true});
    for (const t of [12.5, 15, 18.3, 18.99]) { at(t); assert.equal(video.muted, false, String(t)); }
    at(19.0);
    assert.equal(video.muted, true);
    at(15);
    assert.equal(video.muted, true, 'it does not come back without a new tap');
  },
  'the film back in its idle part is muted': stageFn => {
    const {stage, at, video} = setup(stageFn);
    stage.shock({audible: true});
    at(0.2);
    assert.equal(video.muted, true);
  },
  'the seek landing a frame before shockAt is not the film going back': stageFn => {
    const {stage, at, video} = setup(stageFn);
    stage.shock({audible: true});
    at(T.shockAt - 0.03);
    assert.equal(video.muted, false);
    at(T.shockAt - 0.51);
    assert.equal(video.muted, true);
  },
  'a clip starting mutes the film': stageFn => {
    const {stage, video} = setup(stageFn);
    stage.shock({audible: true});
    video.currentTime = 1;
    assert.equal(stage.react((0.5 * 2432 - 310) / 1080 * FILM_W, 0.3245 * 844), true);
    assert.equal(video.muted, true);
  },
  'each muted preference keeps it silent': stageFn => {
    for (const prefs of [{muted: true}, {soundEnabled: false}, {soundVolume: 0}]) {
      const {stage, video} = setup(stageFn);
      audio = prefs;
      stage.shock({audible: true});
      assert.equal(video.muted, true, JSON.stringify(prefs));
      assert.equal(video.currentTime, T.shockAt, 'the shock itself still plays');
    }
  },
  'a muted tap is over: unmuting the game before the next frame does not start the sound outside the gesture': stageFn => {
    const {stage, at, video} = setup(stageFn);
    audio = {muted: true};
    stage.shock({audible: true});
    audio = {};
    at(13);
    assert.equal(video.muted, true);
  },
  'music preferences are not the sound preference': stageFn => {
    const {stage, video} = setup(stageFn);
    audio = {musicEnabled: false, musicVolume: 0};
    stage.shock({audible: true});
    assert.equal(video.muted, false);
  },
  'muting the game during the sound silences it on the next frame, and unmuting does not bring it back': stageFn => {
    const {stage, at, video} = setup(stageFn);
    stage.shock({audible: true});
    audio = {muted: true};
    at(13);
    assert.equal(video.muted, true);
    audio = {};
    at(13.1);
    assert.equal(video.muted, true);
  },
  'a volume change during the sound follows on the next frame': stageFn => {
    const {stage, at, video} = setup(stageFn);
    stage.shock({audible: true});
    audio = {masterVolume: 20};
    at(13);
    assert.equal(video.volume, 0.1);
  },
  'hiding the page mutes, so the play on return is one no gesture has to allow': stageFn => {
    const handlers: Array<() => void> = [];
    (document as unknown as {addEventListener: unknown}).addEventListener = (type: string, listener: () => void) => { if (type === 'visibilitychange') handlers.push(listener); };
    const {stage, video} = setup(stageFn);
    stage.shock({audible: true});
    (document as unknown as {hidden: boolean}).hidden = true;
    for (const handler of handlers) handler();
    assert.equal(video.muted, true);
  },
  'a window opening turns the film back and mutes at once': stageFn => {
    let allowed = true;
    const {stage, video} = setup(stageFn, {shockPolicy: () => allowed});
    stage.shock({audible: true});
    assert.equal(video.muted, false);
    allowed = false;
    stage.syncPlayback();
    assert.equal(video.muted, true);
  },
  'a stage that never spoke leaves a muted flag someone else set alone': stageFn => {
    const {stage, at, video} = setup(stageFn, {shockSound: false});
    video.muted = false;
    at(0.2); at(19);
    stage.syncPlayback();
    stage.shock();
    assert.equal(video.muted, false);
  },
  'an unmuted play the browser refuses plays muted instead of stopping the film': async stageFn => {
    const {stage, video} = setup(stageFn);
    const calls: boolean[] = [];
    video.play = () => { calls.push(video.muted); return video.muted ? Promise.resolve() : Promise.reject(new Error('NotAllowedError')); };
    stage.shock({audible: true});
    await flush();
    assert.deepEqual(calls, [false, true]);
    assert.equal(video.muted, true);
  },
  'a refused muted play is not retried': async stageFn => {
    const {stage, video} = setup(stageFn);
    let calls = 0;
    video.play = () => { calls++; return Promise.reject(new Error('no')); };
    stage.shock();
    await flush();
    assert.equal(calls, 1);
  },
};

const DASHBOARD = new URL('../../ops/ro-stack/dashboard/', import.meta.url).href;
const temp: string[] = [];
afterEach(() => { for (const dir of temp.splice(0)) rmSync(dir, {recursive: true, force: true}); });
// A copy with one line changed: its relative imports are made absolute so everything else is the real module.
async function mutated(file: string, [from, to]: [string, string]) {
  const source = readFileSync(new URL(file, DASHBOARD), 'utf8');
  assert.equal(source.split(from).length, 2, 'mutation anchor is unique: ' + from);
  const text = source.replace(/from '\.\/([^']+)'/g, (_m, name) => `from '${DASHBOARD}${name}'`).replace(from, () => to);
  const dir = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT || tmpdir(), 'dongzhuo2-mutant-')); temp.push(dir);
  writeFileSync(join(dir, file), text);
  return await import(/* @vite-ignore */ join(dir, file));
}

describe('the rules', () => {
  it.each(Object.keys(CASES))('%s', async name => { await CASES[name](realStage as unknown as StageFn); });
});

// --- The registry and the stage together: what the manifest says, and what one click event does before its handler returns. ---
const ID = 'dongzhuo2:v1', ROOT = '/assets/', FILE = 'npcs/lobby-dongzhuo2-manifest.json';
const ENTRY = {id: ID, name: '董卓', video: 'npcs/dongzhuo2/anim.mp4', poster: 'npcs/dongzhuo2/poster.jpg', regionsSpace: 'wide', idleCamera: CAMERA, shockAudio: true,
  reactions: [{clip: 'npcs/dongzhuo2/react-chest-wide.mp4', region: CHEST, startAt: 0}, {clip: 'npcs/dongzhuo2/react-hip-wide.mp4', region: HIP, startAt: 0}],
  timeline: {idleEnd: 6.04, shockAt: 12.08, shockHit: 12.26, returnAt: 18.3}, idleFocus: [0.2698, 0.4325], shockFocus: [0.5, 0.155], idlePan: 0};
const LAYOUT = {lobbyGroups: [{id: 'three-kingdoms', label: '三國', members: [ID]}], displayNames: {[ID]: '董卓'}};
type Registry = {pick: (id: string) => Promise<{mount: (scene: Fake, options?: Record<string, unknown>) => Promise<Stage>} | null>};
const realRegistry = async () => { vi.resetModules(); return await import('../../ops/ro-stack/dashboard/lobby-npc-registry.mjs') as unknown as Registry; };
function serve(entry: Record<string, unknown>) {
  vi.stubGlobal('fetch', async (url: string) => {
    const body = url === '/lobby-showcase-layout.json' ? LAYOUT : url === ROOT + FILE ? {npcs: [entry]} : url === ROOT + 'manifest.json' ? {weekdayTimezone: 'Asia/Taipei', sins: []} : null;
    return body ? {ok: true, status: 200, json: async () => structuredClone(body)} : {ok: false, status: 404, json: async () => null};
  });
}
async function shown(load: () => Promise<Registry>, entry: Record<string, unknown> = ENTRY, options: Record<string, unknown> = {}) {
  audio = {};
  (window as unknown as {roAudio: unknown}).roAudio = {get: () => audio};
  serve(entry);
  const show = await (await load()).pick(ID);
  assert.ok(show, 'the showcase mounts');
  const scene = node('div');
  scene.clientWidth = 390; scene.clientHeight = 844;
  const handle = await show.mount(scene, options);
  const {video} = handle;
  Object.assign(video, {videoWidth: 1080, videoHeight: 1870, clientWidth: 390, clientHeight: 844, readyState: 2, duration: 18.87});
  for (const child of scene.children) if (child !== video && child.tag === 'video') Object.assign(child, {videoWidth: 2432, videoHeight: 1870, clientWidth: 390, clientHeight: 844, readyState: 1, duration: 2.5});
  for (const listener of video.listeners.loadedmetadata ?? []) listener();
  const click = (x: number, y: number) => { for (const listener of scene.listeners.click) listener({clientX: x, clientY: y, target: {}}); };
  return {scene, handle, video, click};
}
const clipOf = (scene: Fake, name: string) => scene.children.find(child => child.src?.endsWith(name))!;
const wide = (patch: Record<string, unknown>) => ({...ENTRY, ...patch});
const MIDDLE = 0.5 * 844, NOWHERE = 300;   // a tap that is on neither region at t = 0: x 300 px is wide 0.394, y 0.5 of the height

type RegistryCase = (load: () => Promise<Registry>) => Promise<void>;
const REGISTRY_CASES: Record<string, RegistryCase> = {
  'a tap off the regions: the shock is audible before the event handler returns': async load => {
    const {click, video} = await shown(load);
    click(NOWHERE, MIDDLE);
    assert.equal(video.currentTime, T.shockAt);
    assert.equal(video.muted, false);
  },
  'a tap on the chest plays the clip and stays muted': async load => {
    const {click, video, scene} = await shown(load);
    click(screenX(0.3075, 0), 0.6845 * 844);
    assert.ok(clipOf(scene, 'react-chest-wide.mp4').listeners.seeked?.length);
    assert.equal(video.muted, true);
    assert.notEqual(video.currentTime, T.shockAt);
  },
  'a tap while another window covers the lobby does nothing': async load => {
    const {click, video} = await shown(load, ENTRY, {canShock: () => false});
    click(NOWHERE, MIDDLE);
    assert.equal(video.muted, true);
  },
  'a tap during the shock the film ran into by itself stays muted': async load => {
    const {click, video} = await shown(load);
    video.currentTime = 13;
    click(NOWHERE, MIDDLE);
    assert.equal(video.muted, true);
    assert.equal(video.currentTime, 13);
  },
  'a second tap inside the cooldown stays as it is': async load => {
    const {click, video} = await shown(load);
    click(NOWHERE, MIDDLE);
    video.currentTime = 19; frame!();
    assert.equal(video.muted, true);
    video.currentTime = 1;
    click(NOWHERE, MIDDLE);
    assert.equal(video.muted, true, 'the cooled-down tap is dropped');
    assert.equal(video.currentTime, 1);
  },
  'a manifest without shockAudio never speaks': async load => {
    const {click, video} = await shown(load, wide({shockAudio: undefined}));
    click(NOWHERE, MIDDLE);
    assert.equal(video.muted, true);
  },
  'shockAudio must be the literal true': async load => {
    const {click, video} = await shown(load, wide({shockAudio: 'yes'}));
    click(NOWHERE, MIDDLE);
    assert.equal(video.muted, true);
  },
  'a valid camera with wide regions lines up': async load => {
    const {click, scene} = await shown(load);
    click(screenX(0.3075, 0), 0.6845 * 844);
    assert.ok(clipOf(scene, 'react-chest-wide.mp4').listeners.seeked?.length);
  },
  'wide regions without a camera, or a camera without wide regions, lose the reactions and keep the film': async load => {
    for (const patch of [{idleCamera: undefined}, {regionsSpace: undefined}]) {
      const {scene, click, video} = await shown(load, wide(patch));
      assert.equal(scene.children.filter(child => child.src?.includes('react-')).length, 0, JSON.stringify(Object.keys(patch)));
      click(screenX(0.3075, 0), 0.6845 * 844);
      assert.equal(video.currentTime, T.shockAt, 'the click goes to the shock');
    }
  },
  'each malformed camera loses the reactions and keeps the film': async load => {
    for (const patch of [{sourceWidth: 0}, {sourceWidth: '2432'}, {from: -0.1}, {from: null}, {span: -0.1}, {span: null}, {from: 0.9, span: 0.2}, {until: 0}, {until: '6'}, {ease: 'linear'}]) {
      const {scene} = await shown(load, wide({idleCamera: {...CAMERA, ...patch}}));
      assert.equal(scene.children.filter(child => child.src?.includes('react-')).length, 0, JSON.stringify(patch));
    }
  },
  'the camera spanning the whole picture is valid': async load => {
    const {scene} = await shown(load, wide({idleCamera: {...CAMERA, from: 0, span: 1}}));
    assert.equal(scene.children.filter(child => child.src?.includes('react-')).length, 2);
  },
  'a film with plain regions and no camera keeps them': async load => {
    const {scene, click} = await shown(load, wide({idleCamera: undefined, regionsSpace: undefined, reactions: [{clip: 'npcs/dongzhuo2/react-chest-wide.mp4', region: [0, 0, 1, 1], startAt: 0}]}));
    click(100, 100);
    assert.ok(clipOf(scene, 'react-chest-wide.mp4').listeners.seeked?.length);
  },
};
describe('the manifest through the registry', () => {
  it.each(Object.keys(REGISTRY_CASES))('%s', async name => { await REGISTRY_CASES[name](realRegistry); }, 30000);
});

// [what it breaks, file, from, to]. One row per decision of the new code: delete the line and flip the condition, and the sites that call it.
const STAGE_FILE = 'film-stage.mjs', REG_FILE = 'lobby-npc-registry.mjs';
export const MUTANTS: Array<[label: string, file: string, from: string, to: string]> = [
  // idlePanAt
  ['pan: no easing', STAGE_FILE, 'camera.from + camera.span * ease(t / camera.until)', 'camera.from + camera.span * clamp(t / camera.until, 0, 1)'],
  ['pan: no span', STAGE_FILE, 'camera.from + camera.span * ease(t / camera.until)', 'camera.from'],
  ['pan: no start', STAGE_FILE, 'camera.from + camera.span * ease(t / camera.until)', 'camera.span * ease(t / camera.until)'],
  // react: the wide conversion
  ['react: drop the conversion', STAGE_FILE, 'const at = onFilm && idleCamera ? [onFilm[0] * video.videoWidth / idleCamera.sourceWidth + idlePanAt(idleCamera, time), onFilm[1]] : onFilm;', 'const at = onFilm;'],
  ['react: always convert', STAGE_FILE, 'const at = onFilm && idleCamera ? [onFilm[0] * video.videoWidth / idleCamera.sourceWidth + idlePanAt(idleCamera, time), onFilm[1]] : onFilm;', 'const at = onFilm && [onFilm[0] * 1080 / 2432 + 0.12, onFilm[1]];'],
  ['react: conversion forgets the pan', STAGE_FILE, 'onFilm[0] * video.videoWidth / idleCamera.sourceWidth + idlePanAt(idleCamera, time), onFilm[1]]', 'onFilm[0] * video.videoWidth / idleCamera.sourceWidth, onFilm[1]]'],
  ['react: conversion at t = 0', STAGE_FILE, 'idlePanAt(idleCamera, time), onFilm[1]]', 'idlePanAt(idleCamera, 0), onFilm[1]]'],
  ['react: conversion assumes 1080', STAGE_FILE, 'onFilm[0] * video.videoWidth / idleCamera.sourceWidth', 'onFilm[0] * 1080 / idleCamera.sourceWidth'],
  ['react: tap time not passed', STAGE_FILE, 'beginReaction(hit, node, time);', 'beginReaction(hit, node, 0);'],
  // placeClip
  ['clip: camera branch removed', STAGE_FILE, 'if (!idleCamera) { node.style.objectPosition = video.style.objectPosition; return; }', 'node.style.objectPosition = video.style.objectPosition; return;'],
  ['clip: camera branch always', STAGE_FILE, 'if (!idleCamera) { node.style.objectPosition = video.style.objectPosition; return; }', 'if (false) return;'],
  ['clip: pan of the current film time', STAGE_FILE, 'idlePanAt(idleCamera, reactionTime) * clipW', 'idlePanAt(idleCamera, video.currentTime) * clipW'],
  ['clip: no pan', STAGE_FILE, 'idlePanAt(idleCamera, reactionTime) * clipW', '0'],
  ['clip: forgets the film offset', STAGE_FILE, '(filmLeft - idlePanAt', '(-idlePanAt'],
  ['clip: the film\'s position', STAGE_FILE, 'placeClip(node);   // framed', 'node.style.objectPosition = video.style.objectPosition;   // framed'],
  ['clip: resize leaves the film\'s position', STAGE_FILE, 'if (playing) placeClip(playing);', 'if (playing) playing.style.objectPosition = video.style.objectPosition;'],
  ['clip: resize does nothing', STAGE_FILE, 'if (playing) placeClip(playing);', ''],
  // beginReaction / endReaction
  ['reaction: tap time not kept', STAGE_FILE, 'reactionTime = time;', ''],
  ['end: always from 0', STAGE_FILE, 'if (idleCamera) video.currentTime = reactionTime; else video.currentTime = 0;', 'video.currentTime = 0;'],
  ['end: always from the tap', STAGE_FILE, 'if (idleCamera) video.currentTime = reactionTime; else video.currentTime = 0;', 'video.currentTime = reactionTime;'],
  ['end: no seek for a panning film', STAGE_FILE, 'if (idleCamera) video.currentTime = reactionTime; else video.currentTime = 0;', 'if (!idleCamera) video.currentTime = 0;'],
  // speak
  ['speak: ignores shockSound', STAGE_FILE, 'if (!shockSound) return;', ''],
  ['speak: always refuses', STAGE_FILE, 'if (!shockSound) return;', 'return;'],
  ['speak: ignores the shared preferences', STAGE_FILE, 'const speak = () => { if (!shockSound) return; applySoundVolume(video, SHOCK_SOUND_BASE); soundOn = !video.muted; };', 'const speak = () => { if (!shockSound) return; video.muted = false; video.volume = 0.5; soundOn = true; };'],
  ['speak: soundOn not kept', STAGE_FILE, 'SHOCK_SOUND_BASE); soundOn = !video.muted; };', 'SHOCK_SOUND_BASE); };'],
  ['speak: a muted preference still counts as on', STAGE_FILE, 'SHOCK_SOUND_BASE); soundOn = !video.muted; };', 'SHOCK_SOUND_BASE); soundOn = true; };'],
  ['speak: another level', STAGE_FILE, 'SHOCK_SOUND_BASE = 0.25', 'SHOCK_SOUND_BASE = 0.35'],
  // silence
  ['silence: writes for every stage', STAGE_FILE, 'const silence = () => { if (!soundOn) return;', 'const silence = () => {'],
  ['silence: does nothing', STAGE_FILE, 'const silence = () => { if (!soundOn) return;', 'const silence = () => { return;'],
  ['silence: leaves muted alone', STAGE_FILE, 'soundOn = false; video.muted = true; };', 'soundOn = false; };'],
  ['silence: keeps soundOn', STAGE_FILE, 'soundOn = false; video.muted = true; };', 'video.muted = true; };'],
  // settleSound and its call
  ['settle: the call removed', STAGE_FILE, '    settleSound(now);\n', ''],
  ['settle: acts when silent', STAGE_FILE, 'const settleSound = now => {\n    if (!soundOn) return;', 'const settleSound = now => {'],
  ['settle: never mutes for the idle part', STAGE_FILE, 'if (now < T.shockAt - SEEK_SLACK || now >= T.shockEnd + SHOCK_SOUND_TAIL)', 'if (now >= T.shockEnd + SHOCK_SOUND_TAIL)'],
  ['settle: never mutes after the return', STAGE_FILE, 'if (now < T.shockAt - SEEK_SLACK || now >= T.shockEnd + SHOCK_SOUND_TAIL)', 'if (now < T.shockAt - SEEK_SLACK)'],
  ['settle: no slack for the seek', STAGE_FILE, 'SEEK_SLACK = 0.5', 'SEEK_SLACK = 0'],
  ['settle: slack too wide', STAGE_FILE, 'SEEK_SLACK = 0.5', 'SEEK_SLACK = 1'],
  ['settle: boundary moved to the return', STAGE_FILE, 'SHOCK_SOUND_TAIL = 0.7', 'SHOCK_SOUND_TAIL = 0'],
  ['settle: a later boundary', STAGE_FILE, 'SHOCK_SOUND_TAIL = 0.7', 'SHOCK_SOUND_TAIL = 0.71'],
  ['settle: strict boundary', STAGE_FILE, 'now >= T.shockEnd + SHOCK_SOUND_TAIL', 'now > T.shockEnd + SHOCK_SOUND_TAIL + 0.001'],
  ['settle: preferences not followed', STAGE_FILE, '    applySoundVolume(video, SHOCK_SOUND_BASE); soundOn = !video.muted;\n  };', '  };'],
  ['settle: comes back after a mute', STAGE_FILE, '    applySoundVolume(video, SHOCK_SOUND_BASE); soundOn = !video.muted;\n  };', '    applySoundVolume(video, SHOCK_SOUND_BASE);\n  };'],
  // shock
  ['shock: audible ignored', STAGE_FILE, 'if (audible && video.readyState >= 1) speak(); else silence();', 'silence();'],
  ['shock: always speaks', STAGE_FILE, 'if (audible && video.readyState >= 1) speak(); else silence();', 'speak();'],
  ['shock: speaks before metadata', STAGE_FILE, 'if (audible && video.readyState >= 1) speak(); else silence();', 'if (audible) speak(); else silence();'],
  ['shock: a plain shock leaves the sound', STAGE_FILE, 'if (audible && video.readyState >= 1) speak(); else silence();', 'if (audible && video.readyState >= 1) speak();'],
  ['shock: not in the same call', STAGE_FILE, 'if (audible && video.readyState >= 1) speak(); else silence();', 'if (audible && video.readyState >= 1) setTimeout(speak); else silence();'],
  ['shock: a microtask later', STAGE_FILE, 'if (audible && video.readyState >= 1) speak(); else silence();', 'if (audible && video.readyState >= 1) void Promise.resolve().then(speak); else silence();'],
  // the other silence sites
  ['reaction start does not mute', STAGE_FILE, 'reacting = true; playing = node; silence();', 'reacting = true; playing = node;'],
  ['hiding the page does not mute', STAGE_FILE, 'playing?.pause(); silence(); }', 'playing?.pause(); }'],
  ['the turn back does not mute', STAGE_FILE, 'uiHidden = false;\n      silence();', 'uiHidden = false;'],
  // play
  ['play: no muted retry', STAGE_FILE, 'if (!soundOn) return; silence(); void video.play().catch(() => {});', ''],
  ['play: retries a muted refusal', STAGE_FILE, 'if (!soundOn) return; silence(); void video.play().catch(() => {});', 'silence(); void video.play().catch(() => {});'],
  ['play: retries still unmuted', STAGE_FILE, 'if (!soundOn) return; silence(); void video.play().catch(() => {});', 'if (!soundOn) return; void video.play().catch(() => {});'],
];
export const REGISTRY_MUTANTS: Array<[label: string, file: string, from: string, to: string]> = [
  ['click: not audible', REG_FILE, 'shock: () => handle.shock({audible: true})', 'shock: () => handle.shock()'],
  ['click: not in the same event', REG_FILE, 'shock: () => handle.shock({audible: true})', 'shock: () => { setTimeout(() => handle.shock({audible: true})); }'],
  ['click: a microtask later', REG_FILE, 'shock: () => handle.shock({audible: true})', 'shock: () => { void Promise.resolve().then(() => handle.shock({audible: true})); }'],
  ['click: the plain handle', REG_FILE, 'policy.click(clicked);', 'policy.click(handle);'],
  ['manifest: shockAudio not read', REG_FILE, "...(item.shockAudio === true ? {shockSound: true} : {})", ''],
  ['manifest: any shockAudio', REG_FILE, 'item.shockAudio === true ?', 'item.shockAudio ?'],
  ['manifest: shockAudio for all', REG_FILE, 'item.shockAudio === true ?', 'true ?'],
  ['manifest: camera not handed on', REG_FILE, '...(idleCamera ? {idleCamera} : {})', ''],
  ['manifest: unaligned keeps the reactions', REG_FILE, 'const reactions = aligned ? reactionsOf(item, layout?.sins?.[id]?.reactions, ASSET_ROOT) : [];', 'const reactions = reactionsOf(item, layout?.sins?.[id]?.reactions, ASSET_ROOT);'],
  ['manifest: never aligned', REG_FILE, "const aligned = (item.regionsSpace === 'wide') === Boolean(idleCamera);", 'const aligned = false;'],
  ['manifest: always aligned', REG_FILE, "const aligned = (item.regionsSpace === 'wide') === Boolean(idleCamera);", 'const aligned = true;'],
  ['camera: no validation', REG_FILE, 'isIdleCamera(item.idleCamera) ? item.idleCamera : undefined', 'item.idleCamera'],
  ['camera: sourceWidth type', REG_FILE, 'finite(v?.sourceWidth) && v.sourceWidth > 0', 'v.sourceWidth > 0'],
  ['camera: sourceWidth zero', REG_FILE, 'finite(v?.sourceWidth) && v.sourceWidth > 0', 'finite(v?.sourceWidth)'],
  ['camera: from type', REG_FILE, 'finite(v.from) && v.from >= 0', 'v.from >= 0'],
  ['camera: from negative', REG_FILE, 'finite(v.from) && v.from >= 0', 'finite(v.from)'],
  ['camera: span type', REG_FILE, 'finite(v.span) && v.span >= 0', 'v.span >= 0'],
  ['camera: span negative', REG_FILE, 'finite(v.span) && v.span >= 0', 'finite(v.span)'],
  ['camera: past the picture', REG_FILE, 'v.from + v.span <= 1', 'true'],
  ['camera: the whole picture refused', REG_FILE, 'v.from + v.span <= 1', 'v.from + v.span < 1'],
  ['camera: until type', REG_FILE, 'finite(v.until) && v.until > 0', 'v.until > 0'],
  ['camera: until zero', REG_FILE, 'finite(v.until) && v.until > 0', 'finite(v.until)'],
  ['camera: any ease', REG_FILE, "v.ease === 'smoothstep'", 'true'],
];

describe('every decision has a case that sees it broken', () => {
  it.each(MUTANTS)('%s', async (_label, file, from, to) => {
    const {filmStage} = await mutated(file, [from, to]);
    const failed: string[] = [];
    for (const [name, run] of Object.entries(CASES)) {
      try { await run(filmStage); } catch { failed.push(name); }
    }
    expect(failed.length, 'a surviving mutant').toBeGreaterThan(0);
    if (process.env.LOBBY_MUTANT_LOG) appendFileSync(process.env.LOBBY_MUTANT_LOG, `KILLED ${_label}: ${failed.slice(0, 3).join(' | ')}\n`);
  }, 60000);
  it.each(REGISTRY_MUTANTS)('%s', async (_label, file, from, to) => {
    const load = async () => { vi.resetModules(); return await mutated(file, [from, to]) as unknown as Registry; };
    const failed: string[] = [];
    for (const [name, run] of Object.entries(REGISTRY_CASES)) {
      try { await run(load); } catch { failed.push(name); }
    }
    expect(failed.length, 'a surviving mutant').toBeGreaterThan(0);
    if (process.env.LOBBY_MUTANT_LOG) appendFileSync(process.env.LOBBY_MUTANT_LOG, `KILLED ${_label}: ${failed.slice(0, 3).join(' | ')}\n`);
  }, 120000);
  it('the baseline of the mutant runs is green: a red baseline would kill everything', async () => {
    for (const run of Object.values(CASES)) await run(realStage as unknown as StageFn);
    for (const run of Object.values(REGISTRY_CASES)) await run(realRegistry);
  }, 120000);
});
