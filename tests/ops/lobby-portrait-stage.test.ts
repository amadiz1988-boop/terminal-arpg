// Portrait lobby films in the stage, the second half of lobby-portrait-film.test.ts: the camera and effects worked by hand, a film that cannot go on, what one animation frame may do, the motes across a loop,
// a film the layout does not list. Only the DOM/media sink is fake (tests/fixtures/lobby-portrait-fake.ts); filmStage and the registry run for real.
import {describe, expect, it, vi} from 'vitest';
import {BURST, FX_THEME, MOTES, coverFocusPosition, drawFilmFx, portraitCamera, portraitPosition, shockCamera, shockWeight} from '../../ops/ro-stack/dashboard/film-stage.mjs';
import {installFakes, DAY, FOCUS, LONG, PHONE, PORTRAIT, SINS, SUBJECT, TIMING, drive, frame, mediaQueries, motionListeners, mount, node, optionsFor, recorder, registry, setManifest, setReduced, sin, xOf} from '../fixtures/lobby-portrait-fake';
import type {Ctx, Fake, StageOptions} from '../fixtures/lobby-portrait-fake';

installFakes();
// What the first pass left unwatched: every value here is worked by hand from film_lobby.py's formulas, not read back from the product.
describe('portraitCamera, by hand', () => {
  it('the idle branch ends at shockAt: the breathing shift is gone from the first push-in frame', () => {
    expect(portraitCamera(12.03, TIMING).dx).toBe(0);
    expect(portraitCamera(12.03, TIMING).dy).toBe(0);
  });
  it('after the return the scale eases back and does not jump to rest', () => {
    expect(portraitCamera(18.3, TIMING).scale).toBeCloseTo(1.04332, 4);   // back = 1 - ease(0.9 / 1.4) = 0.291545, 1.02 + 0.08 * back
  });
  it('the drift holds at 1.10 once the shock part is over', () => {
    expect(portraitCamera(18.5, TIMING).scale).toBeCloseTo(1.029446, 4);   // back = 1 - ease(1.1 / 1.4) = 0.118076, 1.02 + 0.08 * back; an unheld drift (1.1015) would give 1.02962
  });
  it('the second beat 2.4 s after the hit', () => {
    expect(portraitCamera(14.6, TIMING).scale).toBeCloseTo(1.090339, 4);   // 1.082 * (1 + 0.008 sin 12 + 0.012)
    expect(portraitCamera(13.6, TIMING).scale).toBeCloseTo((1.07 + 0.03 * 1.4 / 6) * (1 + 0.008 * Math.sin(7) + 0.012 * Math.exp(-7)), 4);
  });
  it('the shake settles over the RECEDE_OUT s before the return', () => {
    const short = {shockAt: 1, hitAt: 1.1, shockEnd: 1.3};   // u = 0.1, halfway through the settling
    expect(portraitCamera(1.2, short).dx).toBeCloseTo(shockCamera(0.1, 1).dx / 2, 12);
    expect(portraitCamera(1.2, short).dy).toBeCloseTo(shockCamera(0.1, 1).dy / 2, 12);
  });
});
describe('the framing weight and the pan, by hand', () => {
  it('the blend starts at the hit and leaves from the return', () => {
    expect(shockWeight(12.25, TIMING, 19)).toBeCloseTo(0.05539, 4);   // ease(0.05 / 0.35)
    expect(shockWeight(18.25, TIMING, 19)).toBeCloseTo(0.98877, 4);   // 1 - ease(0.05 / 0.8)
  });
  it('the pan holds on any overflow from half a pixel up', () => {
    expect(portraitPosition(SUBJECT, TIMING, 19, 1, {w: 480, h: 844}, PORTRAIT, 0.65)[0]).toBeCloseTo(65, 9);   // the frame is 487.7 wide on this box
  });
});

describe('drawFilmFx, what each draw is', () => {
  const fxFrame = (t: number, {W = 390, H = 844, theme = FX_THEME, sprites = {main: {}, white: {}} as Record<string, unknown>, clock}: {W?: number; H?: number; theme?: typeof FX_THEME; sprites?: Record<string, unknown>; clock?: number} = {}) => {
    const ctx = recorder();
    drawFilmFx(ctx, {W, H, t, T: TIMING, cx: 100, cy: 200, theme, sprites, ...(clock === undefined ? {} : {clock})});
    return ctx;
  };
  it('the sizes go by the short side of the stage', () => {
    const big = fxFrame(1).log.drawImage.map(args => args[3] as number), {drawImage} = fxFrame(1, {W: 780, H: 844}).log;
    expect(Math.max(...big)).toBeLessThanOrEqual(2 * 3.2 * 2.2);   // S = 1 on 390 wide
    expect((drawImage[0][3] as number) / (big[0])).toBeCloseTo(2, 9);
  });
  it('the motes and the burst add light, the petals do not', () => {
    const ctx = fxFrame(12.3);
    expect(new Set(ctx.paints.filter(p => p.op === 'fill').slice(0, 196).map(p => p.composite))).toEqual(new Set(['lighter']));
    expect(new Set(ctx.paints.filter(p => p.op === 'fill').slice(196).map(p => p.composite))).toEqual(new Set(['source-over']));
    expect(new Set(fxFrame(1).paints.map(p => p.composite))).toEqual(new Set(['lighter']));
    expect(ctx.globalCompositeOperation).toBe('source-over');
  });
  it('the rays carry the strength as alpha, the burst and what follows do not; every frame leaves alpha at 1', () => {
    const ctx = fxFrame(12.3), fills = ctx.paints.filter(p => p.op === 'fill');
    const strength = 0.6 * Math.exp(-0.1 * 1.6) + 0.12;
    expect(fills.slice(0, 16).every(p => Math.abs(p.alpha - strength) < 1e-9)).toBe(true);
    expect(fills.slice(16).every(p => p.alpha === 1)).toBe(true);
    for (const t of [11.8, 12.3, 15, 18.4, 18.5]) expect(fxFrame(t).globalAlpha).toBe(1);
  });
  it('the rays fade over SETTLE s after the return', () => {
    const alphaAt = (t: number) => fxFrame(t).paints.filter(p => p.op === 'fill')[0].alpha;
    expect(alphaAt(17)).toBeCloseTo(0.6 * Math.exp(-4.8 * 1.6) + 0.12, 9);
    expect(alphaAt(18.5)).toBeCloseTo((0.6 * Math.exp(-6.3 * 1.6) + 0.12) * 0.5, 9);   // halfway: ease(0.5)
    expect(alphaAt(18.79)).toBeLessThan(0.002);
  });
  it('the rays start on the mixed colour and take turns, on gradients centred on the pivot', () => {
    const theme = {main: [10, 20, 30], accent: [200, 100, 50]} as unknown as typeof FX_THEME, ctx = fxFrame(12.3, {theme});
    const stops = ctx.paints.filter(p => p.op === 'fill').slice(0, 2).map(p => (p.style as {stops: string[]}).stops[0]);
    expect(stops).toEqual(['rgba(' + [115, 64, 41] + ',0.55)', 'rgba(10,20,30,0.55)']);   // 45% main + 55% accent, then main
    expect(ctx.log.translate).toEqual([[100, 200], [-100, -200]]);
    expect(ctx.log.moveTo[0]).toEqual([0, 0]);
    expect(ctx.log.arc[0].slice(0, 2)).toEqual([0, 0]);
  });
  it('a ray lights from 20 px out to three quarters of the screen diagonal', () => {
    const [inner, outer] = [fxFrame(12.3).log.createRadialGradient[0][2], fxFrame(12.3).log.createRadialGradient[0][5]] as number[];
    expect(inner).toBe(20);
    expect(outer).toBeCloseTo(Math.hypot(390, 844) * 0.75, 6);
  });
  it('the burst fades with its own time, 1.5 s in at 20%', () => {
    const {fills} = fxFrame(12.2 + 1.5);
    expect(fills.filter(fill => /^rgba\(235,240,255,0\.2\d*\)$/.test(fill)).length).toBe(BURST.filter(piece => piece[3] < 0.65).length);
    expect(fills.filter(fill => /^rgba\(255,245,230,0\.2\d*\)$/.test(fill)).length).toBe(BURST.filter(piece => piece[3] >= 0.65).length);
  });
  it('65% of the burst is the main colour, the rest the accent', () => {
    const theme = {main: [10, 20, 30], accent: [200, 100, 50]} as unknown as typeof FX_THEME, ctx = fxFrame(12.3, {theme});
    const count = (rgb: string) => ctx.fills.filter(fill => fill === 'rgba(' + rgb + ',1)').length;   // alpha 1 this early
    expect(count('10,20,30')).toBe(BURST.filter(piece => piece[3] < 0.65).length);
    expect(count('200,100,50')).toBe(BURST.filter(piece => piece[3] >= 0.65).length);
  });
  it('a burst piece never shrinks under 0.8 px', () => {
    const radii = fxFrame(12.2 + 1.79).log.arc.slice(16).map(args => args[2] as number);
    expect(radii).toHaveLength(180);
    expect(Math.min(...radii)).toBe(0.8);
  });
  // MINOR-4: built once, looked up after.
  it('the ray gradients are made once for a size and a theme, and again only for a new one', () => {
    const sprites: Record<string, unknown> = {main: {}, white: {}}, gradients = (ctx: Ctx) => ctx.counts.createRadialGradient ?? 0;
    expect(gradients(fxFrame(12.3, {sprites}))).toBe(2);
    expect(gradients(fxFrame(12.4, {sprites}))).toBe(0);
    expect(gradients(fxFrame(15, {sprites}))).toBe(0);
    expect(gradients(fxFrame(15, {sprites, W: 844}))).toBe(2);
    expect(gradients(fxFrame(15, {sprites, W: 844, H: 390}))).toBe(2);
    expect(gradients(fxFrame(15, {sprites, W: 844, H: 390, theme: {main: [1, 2, 3], accent: [4, 5, 6]} as unknown as typeof FX_THEME}))).toBe(2);
    expect(gradients(fxFrame(1, {sprites: {main: {}, white: {}}}))).toBe(0);
  });
  // MINOR-5: the motes go by their own clock, not the film's.
  it('where a mote is goes by the drift clock alone', () => {
    const at = (t: number, clock: number) => fxFrame(t, {clock}).log.drawImage.map(args => args.slice(1));
    expect(at(1, 5)).toEqual(at(7, 5));
    expect(at(1, 5)).not.toEqual(at(1, 6));
    expect(at(2, 2)).toEqual(fxFrame(2).log.drawImage.map(args => args.slice(1)));   // without a clock: the film's
  });
  it('a mote drifts up steadily past the end of a lap: no jump where the old phase wrapped', () => {
    const y = (clock: number, i: number) => fxFrame(1, {clock}).log.drawImage[i][2] as number, H = 844;
    for (let i = 0; i < MOTES.length; i++) {
      const step = ((y(11.9, i) - y(12.1, i)) % H + H) % H;   // over one lap's end, modulo the screen's own wrap
      expect(step).toBeLessThan(844 * 0.8 * 0.6 / 12 * 0.2 + 0.01);
    }
  });
});

describe('the stage, what the first pass left unwatched', () => {
  const FRAME_W = 720 * 720 / 1246;
  it('a box a little wider than the frame is already the whole frame', () => {
    const {video} = mount({box: [FRAME_W + 2, 720]});
    expect(parseFloat(video.style.width)).toBeCloseTo(FRAME_W, 6);
  });
  it('the effects canvas is drawn in CSS pixels on any device', () => {
    vi.stubGlobal('devicePixelRatio', 2);
    const {part} = mount();
    expect(part('lobby-film-fx')!.ctx!.log.setTransform.at(-1)).toEqual([2, 0, 0, 2, 0, 0]);
    expect(part('lobby-film-fx')!.width).toBe(780);
  });
  it('the backdrop is drawn only as the whole frame, from a frame that is there', () => {
    const {video, scene, part, refit, at} = mount({box: [844, 390]});
    const count = () => part('lobby-film-backdrop')!.ctx?.counts.drawImage ?? 0;
    video.readyState = 1; at(1); expect(count()).toBe(0);
    video.readyState = 2; video.seeking = true; at(2); expect(count()).toBe(0);
    video.seeking = false; at(3); expect(count()).toBe(1);
    scene.clientWidth = 390; scene.clientHeight = 844; refit();
    at(4); at(5); expect(count()).toBe(1);
  });
  it('reduced motion turning on in the middle of the flash clears it', () => {
    const {at, part} = mount();
    at(12.2);
    expect(Number(part('lobby-film-flash')!.style.opacity)).toBeGreaterThan(0.8);
    setReduced(true); at(12.25);
    expect(part('lobby-film-flash')!.style.opacity).toBe('0');
  });
  it('the camera pivots on the face where the framing has it, idle and shock', () => {
    const {video, at} = mount();
    for (const t of [1, 14]) {
      at(t);
      expect(parseFloat(video.style.transformOrigin)).toBeCloseTo(195, 1);   // the face is centred on the 390 wide box
    }
  });
  it('whole frame: the rays start from the shock face on the stage, the frame\'s offset included', () => {
    const {video, at, part} = mount({box: [1280, 720]});
    Object.assign(video, {clientWidth: FRAME_W, clientHeight: 720});
    at(14);
    const ctx = part('lobby-film-fx')!.ctx!;
    expect(ctx.log.translate[0][0]).toBeCloseTo((1280 - FRAME_W) / 2 + 0.55 * FRAME_W, 6);
    expect(ctx.log.translate[0][1]).toBeCloseTo(0.28 * 720, 6);
  });
  it('a covering frame has no offset of its own: the rays start from the centred shock face', () => {
    const {at, part} = mount();
    at(14);
    expect(part('lobby-film-fx')!.ctx!.log.translate[0][0]).toBeCloseTo(195, 1);
  });
  it('a sub-pixel vertical overflow is counted: the rays stay on the face', () => {
    const point = [0.55, 0.8], W = FRAME_W + 0.4, h = W * 1246 / 720;
    const {at, part} = mount({box: [W, 720], focus: {idle: point, shock: point}, subject: {idle: {point}, shock: {point}}});
    at(14);
    expect(part('lobby-film-fx')!.ctx!.log.translate[0][1]).toBeCloseTo(720 - h + 0.8 * h, 3);   // object-position 100%: the frame's bottom on the box's
  });
  it('the theme reaches the drawing through the stage', () => {
    const {at, part} = mount({fxTheme: {main: [1, 2, 3], accent: [4, 5, 6]}});
    at(12.3);
    const {fills} = part('lobby-film-fx')!.ctx!;
    expect(fills.some(fill => fill.startsWith('rgba(1,2,3,'))).toBe(true);
    expect(fills.some(fill => fill.startsWith('rgba(4,5,6,'))).toBe(true);
    expect(fills.some(fill => fill.startsWith('rgba(235,240,255,'))).toBe(false);
  });
  it('a portrait film with a cutout keeps the old framing: its subject moves with the burnt-in camera and no pan applies', () => {
    const cutout = {src: '/c.png', host: node('div')};
    const {video, at} = mount({cutout, idlePan: 0.65});
    at(1);
    expect(xOf(video)).toBeCloseTo(coverFocusPosition([0.4, 0.3], PHONE, PORTRAIT)[0], 1);
  });
  it('the UI stays hidden right up to the return', () => {
    const {calls, at} = mount();
    at(12.3); at(18.15);
    expect(calls.at(-1)).toEqual([true, true]);
    at(18.2);
    expect(calls.at(-1)).toEqual([false, false]);
  });
});

// MINOR-3: the UI never waits on a film that is not moving.
describe('a film that cannot go on gives the UI back', () => {
  const fire = (video: Fake, type: string) => { for (const listener of video.listeners[type] ?? []) listener(); };
  const hidden = (calls: unknown[][]) => calls.reduce((on, call) => call.length > 1 ? call[1] as boolean : on, false);
  const stepped = (calls: unknown[][]) => calls.reduce((on, call) => call[0] as boolean, false);
  it.each(['waiting', 'stalled', 'error'])('%s in the hidden shock: the UI is back and stays back while the clock stands', type => {
    const {calls, at, video} = mount();
    at(12.1); at(13);
    expect([stepped(calls), hidden(calls)]).toEqual([true, true]);
    fire(video, type);
    expect([stepped(calls), hidden(calls)]).toEqual([false, false]);
    at(13); at(13);
    expect([stepped(calls), hidden(calls)]).toEqual([false, false]);
  });
  it.each(['playing', 'canplay', 'seeked'])('%s: the timeline decides again', type => {
    const {calls, at, video} = mount();
    at(12.1); at(13);
    fire(video, 'waiting');
    fire(video, type);
    expect([stepped(calls), hidden(calls)]).toEqual([true, true]);
  });
  it('the clock moving on takes it back too (a stall with data left to play)', () => {
    const {calls, at, video} = mount();
    at(13);
    fire(video, 'stalled');
    expect(hidden(calls)).toBe(false);
    at(13.04);
    expect([stepped(calls), hidden(calls)]).toEqual([true, true]);
  });
  it('stuck in the push-in, stepped back but not hidden yet: the step back is let go too', () => {
    const {calls, at, video} = mount();
    at(12.1);
    expect(calls).toEqual([[true]]);
    fire(video, 'waiting');
    expect(calls).toEqual([[true], [false]]);
    fire(video, 'playing');
    expect(calls).toEqual([[true], [false], [true]]);
  });
  it('stuck before the hit or in the idle part: nothing to give back, and no signal', () => {
    const {calls, at, video} = mount();
    at(5);
    fire(video, 'waiting');
    expect(calls).toEqual([]);
    fire(video, 'playing');
    at(12.1);
    expect(calls).toEqual([[true]]);
  });
  it('stuck, then it moves to the return: no leftover state', () => {
    const {calls, at, video} = mount();
    at(13); fire(video, 'waiting'); at(18.3);
    expect([stepped(calls), hidden(calls)]).toEqual([false, false]);
    at(13);
    expect([stepped(calls), hidden(calls)]).toEqual([true, true]);
  });
  it.each([['landscape', {size: [1280, 854], box: [1440, 900], timing: {shockAt: 5, hitAt: 5.18, shockEnd: 7.35}}, 6], ['portrait with a cutout', {cutout: {src: '/c.png', host: node('div')}}, 13]] as Array<[string, StageOptions, number]>)('%s: the old signal, a stall changes nothing', (_label, options, t) => {
    const {calls, at, video} = mount(options);
    at(t);
    expect(calls).toEqual([[true]]);
    for (const type of ['waiting', 'stalled', 'error']) fire(video, type);
    at(t);
    expect(calls).toEqual([[true]]);
  });
});

// MINOR-4: what one animation frame may do.
describe('per frame, counted', () => {
  it('matchMedia once for the stage; a change comes by its event, in both directions, and dispose lets go', () => {
    const {at, stage, video, part} = mount();
    at(1);
    const asked = mediaQueries;
    at(2); at(3);
    expect(mediaQueries).toBe(asked);
    expect(asked).toBe(1);
    setReduced(true); at(4);
    expect(video.style.transform).toBe('');
    expect(mediaQueries).toBe(asked);
    setReduced(false); at(5);
    expect(video.style.transform).not.toBe('');
    expect(mediaQueries).toBe(asked);
    expect(part('lobby-film-fx')).toBeTruthy();
    expect(motionListeners.size).toBe(1);
    stage.dispose();
    expect(motionListeners.size).toBe(0);
  });
  it('a stage reads the preference it starts with', () => {
    setReduced(true);
    const {at, video} = mount();
    at(3);
    expect(video.style.transform ?? '').toBe('');
  });
  const drawn = (part: (c: string) => Fake | undefined) => part('lobby-film-fx')!.ctx!.counts.drawImage ?? 0;
  it('a clock standing still paints nothing; a moved one paints once', () => {
    const {video, at, part} = mount();
    at(1);
    expect(drawn(part)).toBe(80);
    const ctx = part('lobby-film-fx')!.ctx!, clears = ctx.counts.clearRect, transform = video.style.transform;
    video.style.transform = 'touched';
    frame!(); frame!(); frame!();
    expect(drawn(part)).toBe(80);
    expect(ctx.counts.clearRect).toBe(clears);
    expect(video.style.transform).toBe('touched');
    video.style.transform = transform;
    at(1.1);
    expect(drawn(part)).toBe(160);
    expect(ctx.counts.clearRect).toBe(clears + 1);
  });
  it('under a reaction the film stands, so the motes are not drawn again', () => {
    const {stage, at, part} = mount({reactions: [{region: [0, 0, 1, 1], clip: {src: '/a.mp4'}, startAt: 0}]});
    at(1);
    Object.assign(part('lobby-film lobby-film-reaction')!, {readyState: 1, duration: 2});
    stage.react(100, 100);
    frame!(); frame!();
    expect(drawn(part)).toBe(80);
  });
  it('a stuck film stands too: the last picture stays, nothing is drawn', () => {
    const {video, at, part} = mount();
    at(1);
    for (const listener of video.listeners.waiting ?? []) listener();
    frame!(); frame!();
    expect(drawn(part)).toBe(80);
  });
  it('the same clock paints again after a new fit (the canvas was emptied), a new framing or a motion change', () => {
    const {video, at, part, refit} = mount();
    at(1);
    refit(); frame!();
    expect(drawn(part)).toBe(160);
    frame!();
    expect(drawn(part)).toBe(160);
    video.style.objectPosition = '10% 10%'; frame!();
    expect(drawn(part)).toBe(240);
    setReduced(true); frame!();
    setReduced(false); frame!();
    expect(drawn(part)).toBe(320);
  });
  it('the stage is not measured per frame, the film only before anything is written', () => {
    const {scene, video, at} = mount();
    at(1);
    let sceneReads = 0, wrote = false, lateReads = 0, transform = '';
    Object.defineProperty(scene, 'clientWidth', {get() { sceneReads++; return 390; }});
    Object.defineProperty(scene, 'clientHeight', {get() { sceneReads++; return 844; }});
    Object.defineProperty(video, 'clientWidth', {get() { if (wrote) lateReads++; return 390; }});
    Object.defineProperty(video.style, 'transform', {configurable: true, get: () => transform, set(value: string) { wrote = true; transform = value; }});
    for (const t of [2, 3, 12.3, 15]) { wrote = false; at(t); }
    expect(wrote).toBe(true);
    expect(lateReads).toBe(0);
    expect(sceneReads).toBe(0);
  });
  it('the ray gradients of a whole shock are made once on the stage', () => {
    const {at, part} = mount();
    at(12.3); at(12.4); at(13); at(15); at(18);
    expect(part('lobby-film-fx')!.ctx!.counts.createRadialGradient).toBe(2);
  });
});

// MINOR-5: a loop is not a jump for the motes.
describe('the motes across a loop', () => {
  const positions = (part: (c: string) => Fake | undefined) => part('lobby-film-fx')!.ctx!.log.drawImage.slice(-80).map(args => args.slice(1, 3) as number[]);
  it('the film wrapping to 0 leaves them where they are; they drift on from there', () => {
    const {at, part} = mount();
    at(18.9); at(18.98);
    const before = positions(part);
    at(0.01);
    expect(positions(part)).toEqual(before);
    at(0.11);
    const moved = positions(part);
    moved.forEach(([x, y], i) => {
      expect(Math.min(Math.abs(x - before[i][0]), 390 - Math.abs(x - before[i][0]))).toBeLessThan(5);
      expect(Math.min(Math.abs(y - before[i][1]), 844 - Math.abs(y - before[i][1]))).toBeLessThan(5);
    });
    expect(moved).not.toEqual(before);
  });
  it('a seek forward is not drift either', () => {
    const {at, part} = mount();
    at(1); at(1.05);
    const before = positions(part);
    at(5);
    expect(positions(part)).toEqual(before);
  });
  it('a turn back under a window leaves them where they are as well', () => {
    const {at, part} = mount({shockPolicy: () => false});
    at(11); at(11.05);
    const before = positions(part);
    at(11.9);   // the seek back: frame painted at 0
    expect(positions(part)).toEqual(before);
  });
});

// MINOR-6: idlePan does not depend on a layout entry.
describe('a portrait film the layout does not list', () => {
  it('idlePan holds in the idle part, the shock face is centred, the taps use that framing', () => {
    const {video, at, stage, part} = mount({subject: undefined, idlePan: 0.65, reactions: [{region: [0, 0, 1, 1], clip: {src: '/a.mp4'}, startAt: 0}]});
    at(1);
    expect(xOf(video)).toBeCloseTo(65, 1);
    const clip = part('lobby-film lobby-film-reaction')!;
    Object.assign(clip, {readyState: 1, duration: 2});
    expect(stage.react(100, 100)).toBe(true);
    expect(clip.style.objectPosition).toBe(video.style.objectPosition);
  });
  it('without a pan: the idle face centred, the shock face centred', () => {
    const {video, at} = mount({subject: undefined});
    at(1);
    expect(xOf(video)).toBeCloseTo(coverFocusPosition(FOCUS.idle as [number, number], PHONE, PORTRAIT)[0], 1);
    at(14);
    expect(xOf(video)).toBeCloseTo(coverFocusPosition(FOCUS.shock as [number, number], PHONE, PORTRAIT)[0], 1);
  });
  it('a resize keeps it', () => {
    const {video, scene, at, refit} = mount({subject: undefined, idlePan: 0.65});
    at(1);
    video.style.objectPosition = '';
    scene.clientWidth = 400; video.clientWidth = 400; refit();
    expect(xOf(video)).toBeCloseTo(65, 1);
  });
  it('a portrait film with no focus at all has nothing to frame on: it plays, with the object-position untouched', () => {
    const {video, at} = mount({subject: undefined, focus: undefined, idlePan: 0.65});
    at(1); at(14);
    expect(video.style.objectPosition ?? '').toBe('');
  });
  it('a landscape film without a layout entry keeps the focus points, with no pan', () => {
    const {video, at} = mount({subject: undefined, idlePan: 0.65, size: [1280, 854], timing: {shockAt: 5, hitAt: 5.18, shockEnd: 7.35}});
    at(1);
    expect(xOf(video)).toBeCloseTo(coverFocusPosition(FOCUS.idle as [number, number], PHONE, {w: 1280, h: 854})[0], 1);
  });
  it('through the registry: a manifest idlePan with no layout file at all', async () => {
    setManifest({weekdayTimezone: 'Asia/Taipei', sins: SINS.map((_, i) => sin(i, {timeline: LONG, idlePan: 0.65}))});
    const {handle, at} = (await drive('pride', await registry(), 0))!;
    Object.assign(handle.video, {videoWidth: 720, videoHeight: 1246, clientWidth: 390, clientHeight: 844});
    for (const listener of handle.video.listeners.loadedmetadata ?? []) listener();
    at(1);
    expect(xOf(handle.video)).toBeCloseTo(65, 1);
  });
});

describe('the shared timeline and the colours, the edge values', () => {
  it('a null shared timeline drops all seven as well', async () => {
    setManifest({weekdayTimezone: 'Asia/Taipei', timeline: null, sins: SINS.map((_, i) => sin(i, i === 1 ? {timeline: LONG} : {}))});
    expect(await drive('wrath', await registry(), 1)).toBeNull();
  });
  it.each([
    ['a three-letter string', {main: 'abc', accent: [1, 2, 3]}],
    ['numbers as strings', {main: ['1', 2, 3], accent: [1, 2, 3]}],
    ['a boolean', {main: [true, 2, 3], accent: [1, 2, 3]}],
  ])('%s: the default colours', async (_label, fxTheme) => {
    expect((await optionsFor({fxTheme})).fxTheme).toBeUndefined();
  });
  it('0 and 255 are colours', async () => {
    const edge = {main: [0, 0, 0], accent: [255, 255, 255]};
    expect((await optionsFor({fxTheme: edge})).fxTheme).toEqual(edge);
  });
});

// The second review: rows once called equivalent or old lines, each told apart from a public entry.
describe('the UI signal when a window opens in the shock', () => {
  it('a window opening in the shock gives the UI back in the same call (lobby-stage calls handle.syncPlayback from its observer)', () => {
    let allowed = true;
    const {stage, at, calls} = mount({shockPolicy: () => allowed});
    at(14);
    expect(calls.at(-1)).toEqual([true, true]);
    allowed = false;
    (stage as unknown as {syncPlayback(): boolean}).syncPlayback();
    expect(calls.at(-1)).toEqual([false]);
  });
  it.each(['seeked', 'canplay', 'playing', 'waiting'])('%s read with the old clock while refused sends no shock signal', type => {
    let allowed = true;
    const {video, at, calls} = mount({shockPolicy: () => allowed});
    at(14);
    allowed = false;
    video.currentTime = 14;
    for (const listener of video.listeners[type] ?? []) listener();
    expect(calls.at(-1)?.[0]).toBe(false);
    expect(calls.at(-1)?.[1]).toBeFalsy();
  });
});
describe('a timeline at its edges', () => {
  const TIMELINES = [TIMING, {shockAt: 5, hitAt: 5.18, shockEnd: 7.35}, {shockAt: 0.5, hitAt: 0.51, shockEnd: 0.52}, {shockAt: 30, hitAt: 40, shockEnd: 90}];
  it('a film that ends on its return is at idle, not NaN', () => {
    expect(shockWeight(19, {...TIMING, shockEnd: 19}, 19)).toBe(0);
    expect(shockWeight(19, {...TIMING, shockEnd: 19}, 18)).toBe(0);
    expect(shockWeight(19, TIMING, NaN)).toBe(0);
  });
  it('through the stage: returnAt on the last frame of the film keeps a valid framing', () => {
    const {video, at} = mount({timing: {...TIMING, shockEnd: 19}, idlePan: 0.65});
    at(19);
    expect(video.style.objectPosition).not.toContain('NaN');
  });
  it('before the hit the framing is idle, whatever else the timeline says', () => {
    for (const tl of TIMELINES) for (let d = 0; d < 400; d++) expect(shockWeight(tl.hitAt * d / 400, tl, tl.shockEnd + 1)).toBe(0);
    expect(shockWeight(3, {shockAt: 1, hitAt: 5, shockEnd: 2}, 19)).toBe(0);   // only this one tells the guard from ease(): a hit after the return, which the registry refuses
  });
  it('past the settle the camera is at rest, whatever else the timeline says', () => {
    for (const tl of TIMELINES) for (const rest of [1.02, 0.988]) for (let d = 0; d < 400; d++) {
      const got = portraitCamera(tl.shockEnd + 0.6 + d * 0.037, tl, rest);
      expect(Math.abs(got.scale - rest)).toBeLessThan(1e-9);
      expect(Math.abs(got.dx)).toBe(0); expect(Math.abs(got.dy)).toBe(0); expect(Math.abs(got.flash)).toBeLessThan(1e-12);
    }
    expect(portraitCamera(5, {shockAt: 1, hitAt: 5, shockEnd: 2}, 1.02)).toEqual({scale: 1.02, dx: 0, dy: 0, flash: 0});   // only this one tells the branch from the formula: a hit after the return, which the registry refuses
  });
  it('reactions that are not a list (the mount guards that) are a shock, not a throw', () => {
    const {stage} = mount({reactions: null});
    expect(stage.react(10, 10)).toBe(false);
  });
});
describe('a malformed shared timeline', () => {
  it.each([
    ['not numbers', {shockAt: '5', shockHit: '6', returnAt: '7'}],
    ['shockAt 0', {shockAt: 0, shockHit: 1, returnAt: 2}],
    ['shockAt below 0', {shockAt: -1, shockHit: 1, returnAt: 2}],
    ['shockAt = shockHit', {shockAt: 5, shockHit: 5, returnAt: 7}],
    ['shockAt > shockHit', {shockAt: 6, shockHit: 5, returnAt: 7}],
    ['shockHit = returnAt', {shockAt: 5, shockHit: 7, returnAt: 7}],
    ['shockHit > returnAt', {shockAt: 5, shockHit: 8, returnAt: 7}],
  ] as Array<[string, Record<string, unknown>]>)('drops all seven even when each sin has its own: %s', async (_label, timeline) => {
    setManifest({weekdayTimezone: 'Asia/Taipei', timeline, sins: SINS.map((_, i) => sin(i, {timeline: LONG}))});
    const reg = await registry();
    expect(await reg.pick('pride', {now: DAY(0)})).toBeNull();
  });
});
describe('the step that counts as drift', () => {
  const positions = (part: (c: string) => Fake | undefined) => part('lobby-film-fx')!.ctx!.log.drawImage.slice(-80).map(args => args.slice(1, 3) as number[]);
  it('a step of exactly 1 s is a jump, not drift', () => {
    const {at, part} = mount();
    at(5);
    const before = positions(part);
    at(6);
    expect(positions(part)).toEqual(before);
  });
  it('the first paint at 0 starts the motes where a clock of 0 has them', () => {
    const {at, part} = mount();
    at(0);
    const ctx = recorder();
    drawFilmFx(ctx as never, {W: 390, H: 844, t: 0, T: TIMING, cx: 195, cy: 200, theme: FX_THEME, sprites: {main: {}, white: {}}, clock: 0});
    expect(positions(part)).toEqual(ctx.log.drawImage.map(args => args.slice(1, 3) as number[]));
  });
});
describe('what one effects frame leaves behind', () => {
  const sprites = {main: {}, white: {}};
  const draw = (start: string, t: number) => {
    const ctx = recorder();
    ctx.globalCompositeOperation = start;
    drawFilmFx(ctx as never, {W: 390, H: 844, t, T: TIMING, cx: 195, cy: 200, theme: FX_THEME, sprites});
    return ctx;
  };
  it.each([1, 11.9, 12.5, 14, 19])('t=%s: draws the same whatever composite the frame before left', t => {
    const paints = (ctx: Ctx) => ctx.paints.map(p => [p.op, p.composite, p.alpha]);
    expect(paints(draw('lighter', t))).toEqual(paints(draw('source-over', t)));
  });
  it.each([1, 14, 19])('t=%s: the canvas is left on its default composite', t => {
    expect(draw('lighter', t).globalCompositeOperation).toBe('source-over');
  });
});
describe('the blur layer', () => {
  const draws = (backdrop: Fake) => backdrop.ctx?.counts.drawImage ?? 0;
  it('a new fit repaints it even with the clock standing still', () => {
    const {at, part, refit} = mount({box: [1280, 720]});
    at(1);
    const backdrop = part('lobby-film-backdrop')!, painted = draws(backdrop);
    frame!();
    expect(draws(backdrop)).toBe(painted);
    refit();
    frame!();
    expect(draws(backdrop)).toBe(painted + 1);
  });
  it('a film that stops being tall (a new resolution mid-stream) stops painting it', () => {
    const {video, at, part} = mount({box: [1280, 720]});
    at(1);
    const backdrop = part('lobby-film-backdrop')!, painted = draws(backdrop);
    Object.assign(video, {videoWidth: 1280, videoHeight: 720});
    at(2);
    expect(draws(backdrop)).toBe(painted);
  });
  it('a canvas that cannot be made: the fit fails, the frames after it paint nothing and do not throw', () => {
    const {video, at, refit} = mount({box: [1280, 720], size: [0, 0]});
    Object.assign(video, {videoWidth: 720, videoHeight: 1246});
    (document as unknown as {createElement: (tag: string) => unknown}).createElement = (tag: string) => { if (tag === 'canvas') throw new Error('no canvas'); return node(tag); };
    expect(refit).toThrow('no canvas');
    expect(() => at(2)).not.toThrow();
  });
});
// Attempts on the rows still called equivalent (M70): each runs under its mutant too, and stays green there. The fit is walked through every order a turn can give, with and without a cutout.
describe('every order of fits', () => {
  const FITS: Array<Array<[number, number]>> = [[[1280, 720], [390, 844], [1280, 720]], [[390, 844], [1280, 720], [390, 844]], [[720, 1246], [721, 1246], [720, 1246]], [[844, 390], [390, 844], [844, 390], [1280, 720]]];
  const walk = (fits: Array<[number, number]>, options: StageOptions, each: (mounted: ReturnType<typeof mount>, whole: boolean) => void) => {
    const mounted = mount({box: fits[0], ...options});
    for (const [w, h] of fits) {
      Object.assign(mounted.scene, {clientWidth: w, clientHeight: h});
      Object.assign(mounted.video, {clientWidth: w, clientHeight: h});
      mounted.refit();
      for (const t of [1, 12.1, 14, 18.5]) { mounted.at(t); each(mounted, w - h * 720 / 1246 > 0.5); }
    }
  };
  it.each(FITS.map(fits => [JSON.stringify(fits), fits] as const))('the blur layer exists whenever the frame is whole: %s', (_label, fits) => {
    walk(fits, {}, ({part}, whole) => {
      const backdrop = part('lobby-film-backdrop');
      if (whole) expect(backdrop!.hidden).toBe(false);
      else if (backdrop) expect(backdrop.hidden).toBe(true);
    });
  });
  it('before the metadata a frame is nothing and the first fit brings the layers', () => {
    const {video, at, part, refit} = mount({box: [1280, 720], size: [0, 0]});
    at(1);
    expect(part('lobby-film-backdrop')).toBeUndefined();
    Object.assign(video, {videoWidth: 720, videoHeight: 1246});
    refit();
    at(2);
    expect(part('lobby-film-backdrop')!.ctx!.counts.drawImage).toBeGreaterThan(0);
  });
  it.each(FITS.map(fits => [JSON.stringify(fits), fits] as const))('a film with a cutout gets no camera, flash or effects: %s', (_label, fits) => {
    walk(fits, {cutout: {src: '/c.png', host: node('div')}}, ({video, part, scene}) => {
      expect(part('lobby-film-flash')).toBeUndefined();
      expect(part('lobby-film-fx')).toBeUndefined();
      expect(video.style.transform ?? '').toBe('');
      expect(scene.classList.contains('lobby-film-impact')).toBe(false);
    });
  });
  it('a film that turns tall later brings the layers, and turning back stops the camera', () => {
    const {video, at, part, refit} = mount({size: [1280, 720]});
    at(1);
    expect(part('lobby-film-flash')).toBeUndefined();
    Object.assign(video, {videoWidth: 720, videoHeight: 1246});
    refit();
    at(2);
    expect(part('lobby-film-flash')).toBeTruthy();
    const moved = video.style.transform;
    Object.assign(video, {videoWidth: 1280, videoHeight: 720});
    at(3);
    expect(video.style.transform).toBe(moved);
  });
});
