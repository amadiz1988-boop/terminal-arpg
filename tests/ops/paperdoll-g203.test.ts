import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { dashboardAssetUrl, generatedDashboardHtml } from '../../scripts/lib/dashboard-asset-version-test.mjs';

// G8L-203: equipment-window paper doll (job body, integer fit) and pet display setting.
const dashboard = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
// Sources are compared by line, so normalise CRLF checkouts (core.autocrlf) to LF.
const read = (name: string) => readFileSync(new URL(name, dashboard), 'utf8').replace(/\r\n/g, '\n');
// oxlint-disable-next-line no-explicit-any
type Any = any;

function loadBrowserScript(name: string, globalName: string): Any {
  const window: Record<string, unknown> = {};
  vm.runInNewContext(read(name), { window });
  return window[globalName];
}

// Top-level app.js functions end with a column-0 closing brace.
function extractFunction(source: string, name: string): string {
  const start = source.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  if (start < 0) throw new Error(`missing ${name}`);
  const end = source.indexOf('\n}\n', start);
  return source.slice(start, end + 2);
}

const manifest = JSON.parse(
  readFileSync(new URL('../../public/ro/client/showcase/manifest.json', import.meta.url), 'utf8'),
);

describe('G8L-203 paper doll job body', () => {
  const resolver = loadBrowserScript('ro-asset-resolver.js', 'roAssetResolver');
  const bodyFor = (classId: number, sex: string) =>
    resolver.resolvePaperDoll({ character: { classId, sex, hair: 1 }, equipment: [] }, manifest).layers.body;

  it.each([
    [1, 'swordsman'], [2, 'mage'], [3, 'archer'], [4, 'acolyte'], [5, 'merchant'], [6, 'thief'],
    [7, 'knight'], [4046, 'taekwon'], [23, 'supernovice'], [24, 'gunslinger'], [25, 'ninja'],
  ])('job %i resolves the %s body for both sexes, never the novice body', (classId, key) => {
    for (const [sex, suffix] of [['M', 'male'], ['F', 'female']]) {
      expect(bodyFor(classId, sex)).toBe(manifest.body[`${key}-${suffix}`]);
      expect(bodyFor(classId, sex)).not.toBe(manifest.body[`novice-${suffix}`]);
    }
  });

  it('every manifest body is reachable from a job id', () => {
    const reachable = new Set<unknown>();
    // G8L-211 job-appearance-3rd: rAthena e_job rebirth 4001-4022, 4047/4049 and third 4054-4087 joined the body table.
    for (const classId of [0, ...Array.from({ length: 26 }, (_, i) => i), ...Array.from({ length: 22 }, (_, i) => 4001 + i),
      4046, 4047, 4049, ...Array.from({ length: 34 }, (_, i) => 4054 + i)])
      for (const sex of ['M', 'F']) reachable.add(bodyFor(classId, sex));
    for (const body of Object.values(manifest.body)) expect(reachable.has(body)).toBe(true);
  });

  it.each([
    [8, 'priest'], [9, 'wizard'], [10, 'blacksmith'], [11, 'hunter'], [12, 'assassin'], [14, 'crusader'],
    [15, 'monk'], [16, 'sage'], [17, 'rogue'], [18, 'alchemist'], [19, 'bard'], [20, 'dancer'],
  ])('2nd job %i maps to its own %s body key (null until the asset exists), never another job', (classId, key) => {
    for (const [sex, suffix] of [['M', 'male'], ['F', 'female']])
      expect(bodyFor(classId, sex) ?? null).toBe(manifest.body[`${key}-${suffix}`] ?? null);
  });

  it('live derived.jobId overrides the stale SQL snapshot classId', () => {
    const fit = loadBrowserScript('paperdoll-fit.js', 'RoPaperdollFit');
    const stale = { charId: 9, classId: 0, sex: 'F', hair: 3 };
    expect(fit.liveCharacter(stale, { jobId: 1 })).toEqual({ ...stale, classId: 1 });
    expect(fit.liveCharacter({ ...stale, classId: 1 }, { jobId: 7 }).classId).toBe(7);
    for (const derived of [{}, null, { jobId: null }, { jobId: 0 }, { jobId: 'x' }])
      expect(fit.liveCharacter(stale, derived)).toBe(stale);
    // A live-only merge (combat stream / event poll) that carries a new job re-syncs the doll.
    expect(fit.jobChanged({ charId: 9, classId: 0 }, stale, { jobId: 1 })).toBe(true);
    expect(fit.jobChanged({ charId: 9, classId: 1 }, stale, { jobId: 1 })).toBe(false);
    expect(fit.jobChanged({ charId: 8, classId: 0 }, stale, { jobId: 1 })).toBe(false);
    expect(fit.jobChanged(null, stale, { jobId: 1 })).toBe(false);
    const app = read('app.js');
    expect(extractFunction(app, 'setEquipment')).toContain('c = window.RoPaperdollFit?.liveCharacter(c, derived) ?? c;');
    expect(extractFunction(app, 'setCharacterHeader')).toContain(
      'if (window.RoPaperdollFit?.jobChanged(characterShowcase.character, c, derived)) setEquipment(c, characterShowcase.equipment, derived);',
    );
    // G8L-211 controller D31: the cache key follows the actual asset bytes.
    expect(generatedDashboardHtml()).toContain(`<script src="${dashboardAssetUrl('paperdoll-fit.js')}" defer></script>`);
  });

  it('a missing optional sheet does not block the body+hair rig', () => {
    const fit = loadBrowserScript('paperdoll-fit.js', 'RoPaperdollFit');
    const assetFor = (layer: Any) => layer?.stand ?? null;
    const layers = { body: { stand: { src: 'b.png' } }, hair: { stand: { backSrc: 'hb.png', frontSrc: 'hf.png' } }, weapon: { stand: { src: 'w.png' } } };
    expect(fit.rigLoaded(layers, new Set(['w.png']), assetFor)).toBe(true);
    expect(fit.rigLoaded(layers, new Set(['hf.png']), assetFor)).toBe(false);
    expect(fit.rigLoaded({ hair: layers.hair }, new Set(), assetFor)).toBe(false);
  });

  it('loadRig settles every sheet, requires body+hair and drops superseded preloads', async () => {
    const fit = loadBrowserScript('paperdoll-fit.js', 'RoPaperdollFit');
    const layers = { body: { stand: { src: 'b.png' } }, hair: { stand: { src: 'h.png' } }, weapon: { stand: { src: 'w.png' } } };
    const rig = (missing: string[], isCurrent = () => true) => fit.loadRig({
      sources: ['b.png', 'h.png', 'w.png'], layers, actions: [], frameWidth: 96, frameHeight: 160, isCurrent,
      assetFor: (layer: Any) => layer?.stand ?? null, anchorOffset: () => ({ x: 0, y: 0 }),
      loadImage: (src: string) => (missing.includes(src) ? Promise.reject(new Error(src)) : Promise.resolve({})),
    });
    expect(await rig(['w.png'])).toEqual({ ready: true, fitBounds: null });
    expect(await rig(['h.png'])).toEqual({ ready: false, fitBounds: null });
    expect(await rig([], () => false)).toBeNull();
  });

  it('setFallbackBody shows the novice bitmap only when allowed', () => {
    const fit = loadBrowserScript('paperdoll-fit.js', 'RoPaperdollFit');
    const image = () => ({ src: '', onerror: null as null | (() => void), removeAttribute(name: string) { if (name === 'src') this.src = ''; } });
    const novice = image(), knight = image();
    fit.setFallbackBody(novice, { sex: 'F', hair: 7, hairColor: 0 }, true, (sex: string, hair: number) => `default-${sex}-${hair}.png`);
    expect(novice.src).toBe('/ro/client/paperdoll/hair-color/novice-female-hair-7-c0.png');
    novice.onerror?.();
    expect(novice.src).toBe('default-F-7.png');
    knight.src = 'stale.png';
    fit.setFallbackBody(knight, { sex: 'M', hair: 1, hairColor: 0 }, false, () => 'default.png');
    expect(knight.src).toBe('');
    knight.onerror?.();
    expect(knight.src).toBe('');
  });
});

describe('G8L-203 integer paper doll fit', () => {
  const fit = loadBrowserScript('paperdoll-fit.js', 'RoPaperdollFit');

  it('measures opaque bounds per frame cell', () => {
    const width = 192, height = 320, rgba = new Uint8ClampedArray(width * height * 4);
    const paint = (x: number, y: number) => { rgba[(y * width + x) * 4 + 3] = 255; };
    paint(10, 20); paint(30, 90);
    paint(96 + 40, 160 + 5);
    const cells = fit.cellBounds(rgba, width, height, 96, 160);
    expect(cells[0][0]).toEqual({ left: 10, top: 20, right: 31, bottom: 91 });
    expect(cells[0][1]).toBeNull();
    expect(cells[1][1]).toEqual({ left: 40, top: 5, right: 41, bottom: 6 });
    expect(fit.unionBounds(cells[0][0], cells[1][1], 2, -10)).toEqual({ left: 10, top: -5, right: 43, bottom: 91 });
  });

  it.each([
    // [bounds w x h, frame w x h, expected scale, fits]
    [30, 60, 190, 280, 4, true], // small female swordsman: capped at 4
    [40, 80, 190, 280, 3, true], // floor(min(4.75, 3.5)) = 3
    [40, 80, 160, 330, 4, true],
    [40, 80, 390, 170, 2, true], // mobile frame: 3x does not fit -> 2x, no 3x floor
    [60, 100, 190, 280, 2, true], // floor(min(3.17, 2.8)) = 2
    [80, 150, 190, 280, 1, true], // floor(min(2.38, 1.87)) = 1
    [100, 150, 96, 160, 1, false], // wider than the frame even at 1x -> overflow flag
  ])('bounds %ix%i in frame %ix%i -> %ix (fits=%s)', (w, h, fw, fh, scale, fits) => {
    const result = fit.fitScale({ left: 0, top: 0, right: w, bottom: h }, fw, fh);
    expect(result.scale).toBe(scale);
    expect(Number.isInteger(result.scale)).toBe(true);
    expect(result.fits).toBe(fits);
  });

  it.each([
    [60, 100, 2],
    [80, 150, 1],
  ])('bounds %ix%i drop to %ix inside an unchanged 190x280 frame (no cropping)', (w, h, scale) => {
    const bounds = { left: 48 - w / 2, top: 108 - h, right: 48 + w / 2, bottom: 108 };
    const frame = { width: 190, height: 280 };
    const result = fit.fitScale(bounds, frame.width, frame.height);
    expect(result).toMatchObject({ scale, fits: true });
    expect(fit.MIN_SCALE).toBe(1);
    const { left, top } = fit.placement(bounds, result.scale, frame.width, frame.height, { x: 48, y: 108 });
    expect(left + bounds.left * scale).toBeGreaterThanOrEqual(0);
    expect(left + bounds.right * scale).toBeLessThanOrEqual(frame.width);
    expect(top + bounds.top * scale).toBeGreaterThanOrEqual(0);
    expect(top + bounds.bottom * scale).toBeLessThanOrEqual(frame.height);
    expect(frame).toEqual({ width: 190, height: 280 });
  });

  it('places feet on the floor line and keeps fitting bounds inside the frame', () => {
    const bounds = { left: 30, top: 30, right: 66, bottom: 108 };
    const { left, top } = fit.placement(bounds, 3, 190, 280, { x: 48, y: 108 });
    expect(left + 48 * 3).toBe(95);
    expect(left + bounds.left * 3).toBeGreaterThanOrEqual(0);
    expect(left + bounds.right * 3).toBeLessThanOrEqual(190);
    expect(top + bounds.top * 3).toBeGreaterThanOrEqual(0);
    expect(top + bounds.bottom * 3).toBeLessThanOrEqual(280);
  });
});

describe('G8L-203 paper doll ground shadow', () => {
  const fit = loadBrowserScript('paperdoll-fit.js', 'RoPaperdollFit');
  const origin = { x: 48, y: 108 };
  // Feet on the origin, standing character of w x h unscaled pixels.
  const standing = (w: number, h: number) => ({ left: 48 - w / 2, top: 108 - h, right: 48 + w / 2, bottom: 108 });

  it('reserves the shadow overhang below the feet in the fit', () => {
    const half = fit.SHADOW.height / 2;
    expect(fit.shadowBounds(standing(30, 60), origin)).toEqual({ left: 33, top: 48, right: 63, bottom: 108 + half });
    // 60px tall + 3px shadow overhang = 63: 4x needs 252 > 250, so the reserved fit drops to 3x.
    expect(fit.fitScale(standing(30, 60), 200, 250).scale).toBe(4);
    expect(fit.fitLayout(standing(30, 60), 200, 250, origin).scale).toBe(3);
  });

  it.each([
    // [label, frame w x h, bounds w x h, expected scale]
    ['phone 390x844 frame', 390, 844, 28, 64, 4],
    ['phone 390x844 frame', 390, 844, 95, 100, 4],
    ['desktop 1280x800 frame', 1280, 800, 48, 96, 4],
    ['desktop equipment 190x280', 190, 280, 36, 80, 3],
    ['desktop equipment 190x280', 190, 280, 48, 96, 2],
    ['phone equipment 350x170', 350, 170, 36, 80, 2],
    ['phone equipment 350x170', 350, 170, 48, 96, 1],
    ['phone equipment 350x170', 350, 170, 95, 160, 1],
  ])('%s, bounds %ix%i -> %ix with the shadow under the feet', (_label, fw, fh, w, h, scale) => {
    const bounds = standing(w, h);
    const layout = fit.fitLayout(bounds, fw, fh, origin);
    const reserved = fit.shadowBounds(bounds, origin);
    expect(layout.scale).toBe(scale);
    expect(layout.scale).toBe(Math.max(1, Math.min(4, Math.floor(Math.min(fw / (reserved.right - reserved.left), fh / (reserved.bottom - reserved.top))))));
    expect(layout).toMatchObject({ width: w, height: h });
    const { shadow } = layout;
    // Centred on the scaled feet (origin), scaled with the character.
    expect(shadow.centerX).toBe(layout.left + origin.x * scale);
    expect(shadow.centerY).toBe(layout.top + origin.y * scale);
    expect(shadow.centerY).toBe(layout.top + bounds.bottom * scale);
    expect(shadow).toMatchObject({ width: fit.SHADOW.width * scale, height: fit.SHADOW.height * scale });
    expect(shadow.left + shadow.width / 2).toBe(shadow.centerX);
    expect(shadow.top + shadow.height / 2).toBe(shadow.centerY);
    if (fh - h * scale - (fit.SHADOW.height / 2) * scale < 0) return; // only 1x overflow may leave the frame
    // Character and shadow both inside the unchanged frame (no cropping).
    expect(layout.top + bounds.top * scale).toBeGreaterThanOrEqual(0);
    expect(shadow.left).toBeGreaterThanOrEqual(0);
    expect(shadow.left + shadow.width).toBeLessThanOrEqual(fw);
    expect(shadow.top + shadow.height).toBeLessThanOrEqual(fh);
  });

  it('keeps the shadow on the feet when the floor line is clamped (short phone frame)', () => {
    // Floor line 0.82 * 170 = 139.4 would push the 2x shadow out; clamp lifts sprite and shadow together.
    const layout = fit.fitLayout(standing(36, 80), 350, 170, origin);
    expect(layout.scale).toBe(2);
    expect(layout.shadow.top + layout.shadow.height).toBeLessThanOrEqual(170);
    expect(layout.shadow.centerY).toBe(layout.top + 108 * 2);
  });
});

describe('G8L-203 phone fractional paper doll scale', () => {
  const fit = loadBrowserScript('paperdoll-fit.js', 'RoPaperdollFit');
  const origin = { x: 48, y: 108 };
  const standing = (w: number, h: number) => ({ left: 48 - w / 2, top: 108 - h, right: 48 + w / 2, bottom: 108 });
  const phone = { width: 352, height: 168 };
  const desktop = { width: 188, height: 248 };

  it('phone rule mirrors the stacked equipment layout breakpoint of game-glass.css', () => {
    expect(fit.PHONE_QUERY).toBe('(max-width: 720px)');
    expect([...fit.PHONE_SCALES]).toEqual([1.7, 1.6, 1.5]);
    expect(read('game-glass.css')).toContain(`@media ${fit.PHONE_QUERY} {
  #game .ro-status-window .status-layout`);
    expect(read('paperdoll-fit.js')).toContain('global.matchMedia?.(PHONE_QUERY).matches');
  });

  it.each([
    // [bounds w x h, expected phone scale, mode]
    [28, 64, 1.7, 'phone'],
    [36, 80, 1.7, 'phone'],
    [48, 96, 1.6, 'phone'], // reserved 99px tall: 1.7 needs 168.3 > 168
    [95, 100, 1.6, 'phone'],
    [48, 102, 1.5, 'phone'], // 1.6 leaves no whole-pixel position inside the frame
    [48, 110, 1, 'integer'], // 1.5 does not fit -> existing integer fallback
    [236, 60, 1, 'integer'], // 236 * 1.5 = 354 > 352 wide
  ])('phone 352x168, bounds %ix%i -> %sx, never cropped, shadow under the feet', (w, h, scale, mode) => {
    const bounds = standing(w, h);
    const layout = fit.fitLayout(bounds, phone.width, phone.height, origin, fit.SHADOW, true);
    expect(layout).toMatchObject({ scale, mode, fits: true });
    const reserved = fit.shadowBounds(bounds, origin);
    // Whole character and shadow inside the unchanged frame at whole-pixel positions.
    expect(Number.isInteger(layout.left) && Number.isInteger(layout.top)).toBe(true);
    expect(layout.left + reserved.left * scale).toBeGreaterThanOrEqual(0);
    expect(layout.left + reserved.right * scale).toBeLessThanOrEqual(phone.width + 1e-9);
    expect(layout.top + reserved.top * scale).toBeGreaterThanOrEqual(0);
    expect(layout.top + reserved.bottom * scale).toBeLessThanOrEqual(phone.height + 1e-9);
    const { shadow } = layout;
    expect(shadow.centerX).toBeCloseTo(layout.left + origin.x * scale, 9);
    expect(shadow.centerY).toBeCloseTo(layout.top + bounds.bottom * scale, 9);
    expect(shadow.width).toBeCloseTo(fit.SHADOW.width * scale, 9);
    expect(shadow.height).toBeCloseTo(fit.SHADOW.height * scale, 9);
    expect(shadow.top + shadow.height).toBeLessThanOrEqual(phone.height + 1e-9);
  });

  it.each([
    // [bounds w x h, scale, top headroom px, gap under the shadow px]: frame 352x168.
    [28, 64, 1.7, 48.8, 5.3],
    [36, 80, 1.7, 21.6, 5.3],
    [36, 84, 1.7, 14.8, 5.3],
    [48, 96, 1.6, 5.2, 4.4],
    [95, 100, 1.6, 0.8, 2.4], // too tall for the floor: lifted only as far as the top needs (fallback)
  ])('phone 352x168, bounds %ix%i bottom-anchors the feet at %sx: %spx headroom, %spx under the shadow', (w, h, scale, headroom, gap) => {
    const bounds = standing(w, h);
    const layout = fit.fitLayout(bounds, phone.width, phone.height, origin, fit.SHADOW, true);
    expect(layout.scale).toBe(scale);
    // Floor line = one scaled shadow height above the frame bottom: half for the
    // shadow overhang below the feet, half as clearance under the ellipse.
    const floorY = fit.phoneFloorY(phone.height, scale);
    expect(floorY).toBeCloseTo(phone.height - fit.SHADOW.height * scale, 9);
    const top = layout.top + bounds.top * scale;
    expect(top).toBeCloseTo(headroom, 9);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(phone.height - layout.shadow.top - layout.shadow.height).toBeCloseTo(gap, 9);
    expect(layout.shadow.top + layout.shadow.height).toBeLessThanOrEqual(phone.height);
    if (top >= 1) expect(Math.abs(layout.shadow.centerY - floorY)).toBeLessThanOrEqual(0.5); // whole-pixel rounding only
    else expect(layout.top).toBe(Math.ceil(-bounds.top * scale - 1e-9)); // clamp keeps the head inside
    // The old vertically centred floor (82%) left less room above the head.
    const centred = fit.placement(fit.shadowBounds(bounds, origin), scale, phone.width, phone.height, origin);
    expect(layout.top).toBeGreaterThanOrEqual(centred.top);
  });

  it.each([
    // [body w x h, hat px above the head]: the hat fits in the bottom-anchored headroom.
    [36, 80, 12],
    [28, 64, 20],
  ])('phone tall-headgear stand-in: body %ix%i with a %ipx hat keeps 1.7x and fits uncropped', (w, h, hat) => {
    const body = standing(w, h);
    const hatted = { ...body, left: 48 - 6, right: 48 + 6, top: body.top - hat };
    const bounds = fit.unionBounds(body, hatted);
    const bare = fit.fitLayout(body, phone.width, phone.height, origin, fit.SHADOW, true);
    const layout = fit.fitLayout(bounds, phone.width, phone.height, origin, fit.SHADOW, true);
    expect(layout).toMatchObject({ scale: 1.7, mode: 'phone', fits: true, top: bare.top });
    expect(hat * 1.7).toBeLessThanOrEqual(bare.top + body.top * 1.7); // hat height within the bare headroom
    expect(layout.top + bounds.top * 1.7).toBeGreaterThanOrEqual(0);
    expect(layout.shadow.top + layout.shadow.height).toBeLessThanOrEqual(phone.height);
    expect(layout.shadow.centerY).toBeCloseTo(layout.top + 108 * 1.7, 9);
  });

  it('a larger phone scale is never chosen when a smaller one is the first that fits', () => {
    for (let h = 40; h <= 112; h += 1) {
      const reserved = fit.shadowBounds(standing(48, h), origin);
      const scale = fit.phoneScale(reserved, phone.width, phone.height);
      if (scale === null) continue;
      for (const larger of fit.PHONE_SCALES.filter((s: number) => s > scale))
        expect(Math.ceil(-reserved.top * larger - 1e-9)).toBeGreaterThan(Math.floor(phone.height - reserved.bottom * larger + 1e-9));
    }
  });

  it.each([[28, 64], [36, 80], [48, 96], [95, 100], [60, 100], [80, 150]])(
    'desktop 188x248, bounds %ix%i keeps the integer fit exactly',
    (w, h) => {
      const bounds = standing(w, h);
      const legacy = fit.fitLayout(bounds, desktop.width, desktop.height, origin);
      expect(fit.fitLayout(bounds, desktop.width, desktop.height, origin, fit.SHADOW, false)).toEqual(legacy);
      const reserved = fit.shadowBounds(bounds, origin);
      const integer = Math.max(1, Math.min(4, Math.floor(Math.min(desktop.width / (reserved.right - reserved.left), desktop.height / (reserved.bottom - reserved.top)))));
      expect(legacy).toMatchObject({ scale: integer, mode: 'integer' });
    },
  );

  it('desktop 188x248 keeps 2x for a knight-sized rig', () => {
    expect(fit.fitLayout(standing(48, 96), desktop.width, desktop.height, origin).scale).toBe(2);
  });
});

describe('G8L-203 pet display setting', () => {
  it('pet companion consumes pet_companion_enabled and hides its layer', () => {
    const source = read('pet-companion.js');
    expect(source).toContain("settings?.changeEvent ?? 'petcompanion:settingschange'");
    expect(source).toContain('layer.hidden = !enabled;');
    expect(source).toMatch(/function follow\(fastScroll = false\) \{\s+if \(!enabled \|\|/);
  });
});

describe('G8L-211 R2 character-select portrait fine scale', () => {
  const fit = loadBrowserScript('paperdoll-fit.js', 'RoPaperdollFit');
  const origin = { x: 0, y: 0 };
  const frames = [{ name: 'phone 94x170', width: 94, height: 170 }, { name: 'desktop 126x170', width: 126, height: 170 }];
  // [bounds w, bounds h]: novice, gunslinger (weapon), reborn with headgear; character-only height
  const bodies = [[33, 80], [52, 92], [54, 96]];

  it.each(frames.flatMap((f) => bodies.map((b) => [f.name, f.width, f.height, b[0], b[1]] as const)))(
    '%s, body %ix%i: character fills >=80%% of frame height, inside the frame, feet near the bottom',
    (_name, fw, fh, w, h) => {
      const bounds = { left: -w / 2, right: w / 2, top: -h, bottom: 0 };
      const layout = fit.fitLayout(bounds, fw, fh, origin, fit.SHADOW, 'fine');
      expect(layout.fits).toBe(true);
      expect((h * layout.scale) / fh).toBeGreaterThanOrEqual(0.8);
      const reserved = fit.shadowBounds(bounds, origin);
      expect(((reserved.bottom - reserved.top) * layout.scale) / fh).toBeLessThanOrEqual(0.9 + 1e-9);
      expect(layout.left + reserved.left * layout.scale).toBeGreaterThanOrEqual(0);
      expect(layout.left + reserved.right * layout.scale).toBeLessThanOrEqual(fw + 1e-9);
      expect(layout.top + reserved.top * layout.scale).toBeGreaterThanOrEqual(0);
      expect(layout.top + reserved.bottom * layout.scale).toBeLessThanOrEqual(fh + 1e-9);
      expect(fh - (layout.top + bounds.bottom * layout.scale)).toBeLessThanOrEqual(fit.SHADOW.height * layout.scale + 1);
    },
  );

  it('fine stays opt-in: plain/phone callers keep integer / 1.7-1.5 scales', () => {
    const bounds = { left: -26, right: 26, top: -92, bottom: 0 };
    expect(fit.fitLayout(bounds, 126, 170, origin).scale).toBe(1);
    expect([1.7, 1.6, 1.5]).toContain(fit.fitLayout(bounds, 94, 170, origin, fit.SHADOW, true).scale);
    // R3: fine also caps the doll at 90% of the frame, so the 'finer than 1.7' check uses a shorter body.
    expect(fit.fitLayout({ ...bounds, top: -70 }, 94, 170, origin, fit.SHADOW, 'fine').scale).toBeGreaterThan(1.7);
  });

  it('character-select mount asks for fine and the paperdoll forwards it to fitLayout', () => {
    expect(read('app.js')).toContain("canvasSelector: '#selectAppearance', unavailableMessage: '紙娃娃素材尚未就緒', fine: true");
    expect(read('appearance-paperdoll.mjs')).toContain("fine ? 'fine' :");
  });
});
