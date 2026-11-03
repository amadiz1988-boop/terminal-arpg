// Lobby batch 2 (11/02): 七大罪 x7 on new 16:9 material (女武神 was postponed by the user and is not in this package). Every one loads from the private tree, sits in its group in the decided order, carries its own breakout cutout, has no chest-tap reaction
// (the chest-tap clip is a separate package), and its framing converts right on a desktop and a phone portrait screen at 1672x941 / 1280x720. film-stage is replaced by a recorder
// (the real one is covered by film-stage / lobby-reactions tests); fetch serves the real private-tree files and our real layout. Rules that need a different shape of data are fed as data.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const calls = vi.hoisted(() => ({film: [] as Array<[unknown, Record<string, unknown>]>}));
vi.mock('../../ops/ro-stack/dashboard/film-stage.mjs', async importOriginal => ({...(await importOriginal<object>()), filmStage: (...args: [unknown, Record<string, unknown>]) => { calls.film.push(args); return {video: {}, shock: vi.fn(), react: vi.fn(() => false), dispose: vi.fn()}; }}));

const DASHBOARD = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
const ROOT = '/api/auction/assets/', MANIFEST_URL = ROOT + 'npcs/lobby-batch2-manifest.json', BATCH25_URL = ROOT + 'npcs/lobby-batch25-manifest-r2.json', SINS_URL = ROOT + 'manifest.json', LAYOUT_URL = '/lobby-showcase-layout.json';
const tree = (await import('../../scripts/lib/auction-asset-root.mjs')).resolveAuctionAssetRoot();
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
type Rect = number[];
type Side = {face: Rect; box: Rect; sourceSha256: string};
type Layout = {lobbyGroupsBatch2: Array<{id: string; label: string; replaces?: string; members: string[]}>; lobbyGroups: Array<{id: string; label: string; members: string[]}>; npcManifestBatch2Sha256: string; npcs: Record<string, {shockCutout: string; idle: Side; shock: Side; reactions: unknown[]}>};
type ManifestNpc = {id: string; name: string; video: string; poster: string; timeline: Record<string, number>; idleFocus: number[]; shockFocus: number[]; reactions: unknown[]} & Record<string, unknown>;
const layoutFile = JSON.parse(readFileSync(new URL('lobby-showcase-layout.json', DASHBOARD), 'utf8')) as Layout;
const manifestBytes = readFileSync(join(tree, 'npcs/lobby-batch2-manifest.json'));
const manifestFile = JSON.parse(String(manifestBytes)) as {npcs: ManifestNpc[]};
const record = JSON.parse(readFileSync(new URL('../../docs/project-control/world-tree-auction-v1-private-assets.json', import.meta.url), 'utf8')) as {files: Array<{path: string; sha256: string; bytes: number; measurementFrames?: Array<{showcaseId: string; state: string; atSeconds: number; frameIndex: number; sha256: string}>}>};

// The decision (user 11/02, the front desk's batch.json of 2026-11-02-lobby-batch2): one group, characters in this order. Written out here, not read from the layout.
const DECIDED: Array<[group: string, groupId: string, members: Array<[id: string, name: string]>]> = [
  ['七大罪', 'seven-sins', [['pride', '傲慢'], ['wrath', '憤怒'], ['envy', '嫉妒'], ['greed', '貪婪'], ['lust', '色慾'], ['gluttony', '暴食'], ['sloth', '懶惰']]],
];
const ROWS = DECIDED.flatMap(([group, , members]) => members.map(([id, name]) => ({id, name, group, showId: id + ':v1'})));
// The camera pivot film.py really used (the delivery's shockFocus; measured against the video frames in the REPORT: best pivot within 0.01 of it). Independent source: the delivery's manifest-draft.json.
const PIVOT: Record<string, number[]> = {pride: [0.735, 0.33], wrath: [0.675, 0.37], envy: [0.69, 0.362], greed: [0.82, 0.33], lust: [0.714, 0.376], gluttony: [0.812, 0.342], sloth: [1.035, 0.33]};

type Group = {id: string; label: string; tag?: string; versions: Array<{id: string; label: string; poster?: string}>; groups?: Group[]};
type Show = {id: string; kind: string; label: string; poster?: string; mount: (scene: unknown) => Promise<Record<string, unknown> | null>};
type Registry = {LOBBY_LIST: Array<{id: string}>; listGroups: (list?: Array<{id: string}>) => Promise<Group[]>; pick: (id: string) => Promise<Show | null>};
let served: Record<string, unknown>, fetched: string[];
beforeEach(() => {
  calls.film.length = 0; fetched = [];
  served = {[MANIFEST_URL]: structuredClone(manifestFile), [LAYOUT_URL]: structuredClone(layoutFile)};
  vi.stubGlobal('document', {querySelector: () => ({content: ROOT})});
  vi.stubGlobal('fetch', async (url: string) => { fetched.push(url); const body = served[url]; return body === undefined ? {ok: false, status: 404, json: async () => null} : {ok: true, status: 200, json: async () => structuredClone(body)}; });
});
afterEach(() => vi.unstubAllGlobals());
const temp: string[] = [];
afterEach(() => { for (const dir of temp.splice(0)) rmSync(dir, {recursive: true, force: true}); });
// The real registry, or a copy with one changed line (negative controls): its relative imports are made absolute so the film-stage recorder above still stands in.
async function registry(mutation?: [from: string, to: string]): Promise<Registry> {
  vi.resetModules();
  if (!mutation) return await import('../../ops/ro-stack/dashboard/lobby-npc-registry.mjs') as unknown as Registry;
  const source = readFileSync(new URL('lobby-npc-registry.mjs', DASHBOARD), 'utf8');
  assert.ok(source.includes(mutation[0]), 'mutation anchor exists: ' + mutation[0]);
  const text = source.replace(/from '\.\/([^']+)'/g, (_m, file) => `from '${DASHBOARD.href}${file}'`).replace(mutation[0], () => mutation[1]);
  const dir = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT || tmpdir(), 'registry-mutant-')); temp.push(dir);
  writeFileSync(join(dir, 'registry.mjs'), text);
  return await import(/* @vite-ignore */ join(dir, 'registry.mjs')) as unknown as Registry;
}
const scene = () => ({classList: {add() {}}, prepend() {}, addEventListener() {}, removeEventListener() {}});
const mountOptions = async (reg: Registry, id: string) => { const show = await reg.pick(id); assert.ok(show, id + ' loads'); await show.mount(scene()); return calls.film.at(-1)![1]; };
const png = (path: string) => { const bytes = readFileSync(join(tree, path)); const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); return {bytes, width: view.getUint32(16), height: view.getUint32(20), colorType: bytes[25]}; };
// The video's own frame size: the width/height (16.16 fixed point) at the end of the video track's tkhd box.
const videoSize = (path: string) => {
  const bytes = readFileSync(join(tree, path)), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), text = new TextDecoder('latin1').decode(bytes);
  for (let at = text.indexOf('tkhd'); at >= 0; at = text.indexOf('tkhd', at + 4)) {
    const start = at - 4, width = view.getUint32(start + 84) >>> 16, height = view.getUint32(start + 88) >>> 16;
    if (width > 0) return [width, height];
  }
  return null;
};
const idsOf = (groups: Group[]) => groups.map(group => [group.id, group.versions.map(version => version.id)] as const);
const withLegacy = () => { served[SINS_URL] = JSON.parse(readFileSync(join(tree, 'manifest.json'), 'utf8')); };

describe('the list', () => {
  it('七大罪 heads the list with its characters in the decided order; the legacy sins group is not listed beside the new one', async () => {
    withLegacy(); served[BATCH25_URL] = JSON.parse(readFileSync(join(tree, 'npcs/lobby-batch25-manifest-r2.json'), 'utf8'));
    const reg = await registry(), roots = await reg.listGroups();
    expect(roots.map(group => group.id)).toEqual(['guardians']);
    const groups = roots[0].groups!;
    expect(groups.slice(0, 1).map(group => group.id)).toEqual(DECIDED.map(([, id]) => 'culture:' + id));
    for (const [group, groupId, members] of DECIDED) {
      const got = groups.find(item => item.id === 'culture:' + groupId)!;
      expect(got.versions.map(version => [version.id, version.label]), group).toEqual(members.map(([id, name]) => [id + ':v1', name]));
      expect(got.label).toBe(group); expect(got.tag).toBeUndefined();
      expect(got.versions.every(version => version.poster === ROOT + `npcs/${version.id.split(':')[0]}/v2/poster.jpg`), group).toBe(true);
    }
    expect(groups.some(group => group.id === 'sins')).toBe(false);
    expect(groups.slice(1).map(group => group.id)).toEqual(['culture:norse', 'culture:east', 'culture:egypt', 'culture:three-kingdoms', 'culture:sengoku', 'culture:mesopotamia', 'culture:hero-myth', 'culture:angel-demon']); // batch 25 as delivered, behind them
    expect(groups.flatMap(group => group.versions)).toHaveLength(7 + 25);
  });

  it('while the new films are not in the tree (not deployed yet) the legacy 七大罪 group stays', async () => {
    withLegacy(); delete served[MANIFEST_URL];
    const groups = await (await registry()).listGroups();
    expect(groups.map(group => group.id)).toEqual(['guardians']);
    expect(idsOf(groups[0].groups!)).toEqual([['sins', ['pride', 'wrath', 'envy', 'greed', 'lust', 'gluttony', 'sloth']]]);
  });

  it('no default is added: the layout default stays Draconia v3 and "rotate" still resolves to it, not to one of the 7', async () => {
    expect(layoutFile).toMatchObject({defaultShowcase: 'draconia:v3'});
    served[ROOT + 'npcs/draconia-manifest.json'] = {npcs: [{id: 'draconia:v3', name: 'Draconia', video: 'npcs/makeup-v3/draconia.mp4', poster: 'npcs/makeup-v3/draconia-poster.jpg', timeline: {shockAt: 5, shockHit: 5.18, returnAt: 7.35}, idleFocus: [0.5, 0.4], shockFocus: [0.5, 0.4]}]};
    expect((await (await registry()).pick('rotate'))?.id).toBe('draconia:v3');
  });

  it('the new manifest is asked once per page life, and not having it is an answer, not an error', async () => {
    delete served[MANIFEST_URL];
    const reg = await registry();
    expect(await reg.listGroups()).toEqual([]);
    await reg.listGroups(); await reg.pick('pride:v1');
    expect(fetched.filter(url => url === MANIFEST_URL)).toHaveLength(1);
  });
});

describe.each(ROWS)('$name ($id, $group)', ({id, name, showId, group}) => {
  it('loads with its name, thumbnail, timing, framing taken from the measured face and the breakout cutout (the new one of this batch, not the legacy sin cutout)', async () => {
    const options = await mountOptions(await registry(), showId) as {film: {id: string; src: string; poster: string}; timing: Record<string, number>; cutout?: {src: string}; focus: {idle: number[]; shock: number[]}; subject: {idle: {point: number[]}; shock: {point: number[]}}; focusMode: string; ambient: string};
    expect(options.film).toEqual({id: showId, src: ROOT + `npcs/${id}/v2/anim.mp4`, poster: ROOT + `npcs/${id}/v2/poster.jpg`});
    expect(options.timing).toEqual({shockAt: 5, hitAt: 5.18, shockEnd: 7.35});
    expect(options.focusMode).toBe('subject'); expect(options.ambient).toBe('full-loop');
    const entry = layoutFile.npcs[showId], centre = (face: Rect) => [(face[0] + face[2]) / 2, (face[1] + face[3]) / 2];
    expect(options.subject.idle.point).toEqual(centre(entry.idle.face));
    expect(options.subject.shock.point).toEqual(centre(entry.shock.face));
    expect(options.focus.shock).toEqual(PIVOT[id]);
    expect(options.cutout).toEqual({src: ROOT + `npcs/${id}/shock-cutout.png`});
    expect(options.cutout!.src).not.toMatch(/-v3\.png$/);
    expect((await (await registry()).pick(showId))!.label).toBe(name);
    expect(group).toBe('七大罪');
  });

  it('every file is 16:9: stills 1672x941, the cutout RGBA of the shock still\'s size, the film 1280x720; the cutout covers the film frame to within 2 px on a 1440x900 screen', () => {
    const idle = png(`npcs/${id}/idle.png`), shock = png(`npcs/${id}/shock.png`), cutout = png(`npcs/${id}/shock-cutout.png`);
    expect([idle.width, idle.height, shock.width, shock.height]).toEqual([1672, 941, 1672, 941]);
    expect([cutout.colorType, cutout.width, cutout.height]).toEqual([6, 1672, 941]);
    expect(videoSize(`npcs/${id}/anim.mp4`)).toEqual([1280, 720]);
    // the film is cover-fitted into the box and the cutout is stretched to that very rectangle (film-stage placeFront): the 1672x941 PNG is 16:9 to 0.06%
    const box = {w: 1440, h: 900}, k = Math.max(box.w / 1280, box.h / 720), film = {w: 1280 * k, h: 720 * k};
    expect(Math.abs(film.w * (cutout.height / cutout.width) - film.h)).toBeLessThan(2);
  });

  it('the measured numbers belong to the stills in the tree, and the face sits inside the body box width in its upper part', () => {
    const entry = layoutFile.npcs[showId];
    if (id === 'envy') {
      // v4 keeps the immutable delivery's /v2/ filename; its measured idle is frame 0, not idle.png.
      const video = manifestFile.npcs.find(npc => npc.id === showId)!.video;
      const source = record.files.find(file => file.path === video);
      expect(source, 'envy idle: source video has an inventory row').toBeDefined();
      expect(source!.sha256, 'envy idle: source video bytes match the inventory').toBe(sha(readFileSync(join(tree, video))));
      const frames = source!.measurementFrames?.filter(frame => frame.showcaseId === showId && frame.state === 'idle');
      expect(frames, 'envy idle: exactly one representative frame is recorded').toHaveLength(1);
      // Independent source: the v4 measurement delivery selected t=0 (zero-based frame 0).
      expect(frames![0], 'envy idle: representative frame location').toMatchObject({atSeconds: 0, frameIndex: 0});
      expect(frames![0].sha256, 'envy idle: representative frame SHA-256 is present').toBeTypeOf('string');
      expect(frames![0].sha256, 'envy idle: representative frame SHA-256').toMatch(/^[a-f0-9]{64}$/);
      expect(entry.idle.sourceSha256).toBe(frames![0].sha256);
    } else expect(entry.idle.sourceSha256).toBe(sha(png(`npcs/${id}/idle.png`).bytes));
    expect(entry.shock.sourceSha256).toBe(sha(png(`npcs/${id}/shock.png`).bytes));
    expect(entry.shockCutout).toBe(`npcs/${id}/shock-cutout.png`);
    for (const state of ['idle', 'shock'] as const) {
      const {face, box} = entry[state];
      expect(face.every(v => v >= 0 && v <= 1) && face[0] < face[2] && face[1] < face[3], `${state} face`).toBe(true);
      expect(box.every(v => v >= 0 && v <= 1) && box[0] < box[2] && box[1] < box[3], `${state} box`).toBe(true);
      const cx = (face[0] + face[2]) / 2, cy = (face[1] + face[3]) / 2;
      expect(cx > box[0] && cx < box[2], `${state}: face centre x ${cx} inside box ${box[0]}..${box[2]}`).toBe(true);
      expect(cy >= box[1] && cy < box[1] + 0.5 * (box[3] - box[1]), `${state}: face centre y ${cy} in the upper half of the box`).toBe(true);
      expect(face[2] - face[0]).toBeGreaterThan(0.03); expect(face[2] - face[0]).toBeLessThan(0.14);
    }
  });

  it('has the approved chest-tap clip, exact region and startAt in the manifest, layout and mounted film', async () => {
    const expected = {clip: `npcs/${id}/v2/wobble-bust-shy.mp4`, region: ({pride: [0.621, 0.316, 0.77, 0.446], wrath: [0.486, 0.343, 0.653, 0.503], envy: [0.447, 0.425, 0.52, 0.617], greed: [0.634, 0.41, 0.794, 0.588], lust: [0.624, 0.404, 0.789, 0.565], gluttony: [0.581, 0.371, 0.768, 0.545], sloth: [0.657, 0.458, 0.808, 0.608]} as Record<string, number[]>)[id], startAt: 0}, options = await mountOptions(await registry(), showId) as {reactions: unknown[]};
    expect(options.reactions).toEqual([{...expected, clip: {src: ROOT + expected.clip}}]);
    expect(manifestFile.npcs.find(npc => npc.id === showId)!.reactions).toEqual([expected]);
    expect(layoutFile.npcs[showId].reactions).toEqual([expected]);
    expect(record.files.some(file => file.path === expected.clip)).toBe(true);
  });
});

describe('framing on screen (the film is 1280x720, object-fit: cover, the face held on the screen middle as the lobby does)', () => {
  const FILM = {w: 1280, h: 720};
  const SCREENS = [['desktop 1440x900', {w: 1440, h: 900}], ['phone portrait 393x805', {w: 393, h: 805}]] as const;
  type Stage = typeof import('../../ops/ro-stack/dashboard/film-stage.mjs');
  // Forward map written out here from the CSS rule (not the inverse the product uses): the frame is scaled by max(box/frame), then shifted by p of its overflow.
  const toScreen = ([fx, fy]: number[], screen: {w: number; h: number}, [px, py]: number[]) => {
    const k = Math.max(screen.w / FILM.w, screen.h / FILM.h), w = FILM.w * k, h = FILM.h * k;
    return [(screen.w - w) * px / 100 + fx * w, (screen.h - h) * py / 100 + fy * h];
  };
  it.each(SCREENS.flatMap(([label, screen]) => ROWS.map(row => ({label, screen, id: row.id, showId: row.showId}))))('$label: $id', async ({screen, showId}) => {
    const {coverFocusPosition, frameFractionAt} = await import('../../ops/ro-stack/dashboard/film-stage.mjs') as unknown as Stage;
    const entry = layoutFile.npcs[showId];
    for (const state of ['idle', 'shock'] as const) {
      const face = entry[state].face, subject: [number, number] = [(face[0] + face[2]) / 2, (face[1] + face[3]) / 2];
      const position = coverFocusPosition(subject, {w: screen.w, h: screen.h}, FILM) as [number, number];
      const at = toScreen(subject, screen, position), overflowX = FILM.w * Math.max(screen.w / FILM.w, screen.h / FILM.h) - screen.w;
      // where the frame can move far enough the face is held on the screen middle; at the end of its range (position 0 or 100) it is as near as the edge allows, and still wholly on screen
      if (position[0] > 0.01 && position[0] < 99.99) expect(Math.abs(at[0] - screen.w / 2), `${state}: the subject is on the screen middle`).toBeLessThan(0.6);
      else expect(overflowX > 0.5 || position[0] === 50, `${state}: held at an end only when the frame overflows`).toBe(true);
      const left = toScreen([face[0], face[1]], screen, position), right = toScreen([face[2], face[3]], screen, position);
      expect(left[0] >= 0 && right[0] <= screen.w && left[1] >= 0 && right[1] <= screen.h, `${state}: the whole face is on screen (${left.map(Math.round).join(',')} to ${right.map(Math.round).join(',')})`).toBe(true);
      // the inverse the product uses brings the face centre back to the same fraction
      const back = frameFractionAt(at as [number, number], {left: 0, top: 0, width: screen.w, height: screen.h}, FILM, position)!;
      expect(back[0]).toBeCloseTo(subject[0], 6); expect(back[1]).toBeCloseTo(subject[1], 6);
    }
  });
});

describe('what the registry does with data that does not fit (fed as data)', () => {
  const batch = async () => idsOf(await (await registry()).listGroups([{id: 'cultures'}]));
  it('a member the manifest does not have is left out; a group left with nobody is left out', async () => {
    (served[MANIFEST_URL] as {npcs: ManifestNpc[]}).npcs = manifestFile.npcs.filter(npc => npc.id !== 'wrath:v1');
    expect((await batch()).find(([id]) => id === 'culture:seven-sins')![1]).toEqual(['pride:v1', 'envy:v1', 'greed:v1', 'lust:v1', 'gluttony:v1', 'sloth:v1']);
    (served[MANIFEST_URL] as {npcs: ManifestNpc[]}).npcs = [];
    expect((await batch()).some(([id]) => id === 'culture:seven-sins')).toBe(false);
  });
  it('a member the layout has no faces for is dropped (no stand-in framing)', async () => {
    Reflect.deleteProperty((served[LAYOUT_URL] as Layout).npcs['envy:v1'], 'shock');
    expect((await batch()).find(([id]) => id === 'culture:seven-sins')![1]).not.toContain('envy:v1');
  });
  it.each([
    ['sloth\'s pivot 0.035 past the right edge is kept (film.py zoomed about it)', [1.035, 0.33], true],
    ['a pivot 0.2 past the edge is dropped', [1.2, 0.33], false],
    ['a pivot far outside is dropped', [1.5, 0.5], false],
    ['a negative pivot beyond the room is dropped', [-0.2, 0.5], false],
    ['a pivot that is not a pair is dropped', [0.5], false],
  ] as const)('%s', async (_label, pivot, kept) => {
    (served[MANIFEST_URL] as {npcs: ManifestNpc[]}).npcs.find(npc => npc.id === 'sloth:v1')!.shockFocus = [...pivot];
    expect(((await batch()).find(([id]) => id === 'culture:seven-sins')![1]).includes('sloth:v1')).toBe(kept);
  });
  it('the idle focus keeps its 0..1 rule (only the pivot gets room)', async () => {
    (served[MANIFEST_URL] as {npcs: ManifestNpc[]}).npcs.find(npc => npc.id === 'pride:v1')!.idleFocus = [1.05, 0.3];
    expect(((await batch()).find(([id]) => id === 'culture:seven-sins')![1]).includes('pride:v1')).toBe(false);
  });
  it('a malformed batch-2 group is dropped alone, and a member listed in two groups stays in the first', async () => {
    const layout = served[LAYOUT_URL] as Layout;
    layout.lobbyGroupsBatch2.push({id: 'bad', label: '', members: ['pride:v1']}, {id: 'dup', label: '重複', members: ['pride:v1']});
    const groups = await batch();
    expect(groups.find(([id]) => id === 'culture:seven-sins')![1]).toContain('pride:v1');
    expect(groups.map(([id]) => id)).toEqual(['culture:seven-sins']);
  });
  it('a layout without the batch-2 groups lists nobody of them, and the characters are not pickable', async () => {
    delete (served[LAYOUT_URL] as Partial<Layout>).lobbyGroupsBatch2;
    const reg = await registry();
    expect(await reg.listGroups([{id: 'cultures'}])).toEqual([]);
    expect(await reg.pick('pride:v1')).toBeNull();
  });
  it('an id both this batch and another manifest define is dropped, not chosen', async () => {
    served[ROOT + 'npcs/draconia-manifest.json'] = {npcs: [structuredClone(manifestFile.npcs[0])]};
    expect(await (await registry()).pick('pride:v1')).toBeNull();
  });
  it('the legacy sin ids still resolve for a choice saved earlier (they are just not listed)', async () => {
    withLegacy();
    expect((await (await registry()).pick('pride'))?.kind).toBe('sin');
  });
});

describe('negative controls: each line of the registry change matters (a copy with the line broken fails the rule it serves)', () => {
  const listRule = async (reg: Registry) => {
    withLegacy();
    const groups = await reg.listGroups();
    expect(groups.map(group => group.id)).toEqual(['guardians']);
    expect(groups[0].groups!.map(group => group.id)).toEqual(['culture:seven-sins']);
  };
  const fallbackRule = async (reg: Registry) => {
    withLegacy(); delete served[MANIFEST_URL];
    const groups = await reg.listGroups();
    expect(groups.map(group => group.id)).toEqual(['guardians']);
    expect(groups[0].groups!.map(group => group.id)).toEqual(['sins']);
  };
  const pivotRule = async (reg: Registry) => { expect(((await reg.listGroups([{id: 'cultures'}])).find(group => group.id === 'culture:seven-sins')!.versions).map(v => v.id)).toContain('sloth:v1'); };
  const roomRule = async (reg: Registry) => {
    (served[MANIFEST_URL] as {npcs: ManifestNpc[]}).npcs.find(npc => npc.id === 'sloth:v1')!.shockFocus = [1.5, 0.5];
    expect(((await reg.listGroups([{id: 'cultures'}])).find(group => group.id === 'culture:seven-sins')!.versions).map(v => v.id)).not.toContain('sloth:v1');
  };
  const orderRule = async (reg: Registry) => {
    served[BATCH25_URL] = JSON.parse(readFileSync(join(tree, 'npcs/lobby-batch25-manifest-r2.json'), 'utf8'));
    expect((await reg.listGroups([{id: 'cultures'}])).slice(0, 1).map(group => group.id)).toEqual(['culture:seven-sins']);
  };
  it.each([
    ['the legacy group is not stepped aside', "if (cultureGroups(layout).some(group => group.replaces === 'sins' && group.members.some(id => shows.has(id)))) return null;", '', listRule],
    ['the legacy group steps aside even when nothing replaces it', "group.replaces === 'sins' && group.members.some(id => shows.has(id))", "group.replaces === 'sins'", fallbackRule],
    ['the replaces name is not carried from the layout', "...(typeof group.replaces === 'string' ? {replaces: group.replaces} : {}), ", '', listRule],
    ['the new manifest is never read', '[batch, batch2].flatMap', '[batch].flatMap', listRule],
    ['the pivot has no room outside the frame', 'v >= -0.1 && v <= 1.1', 'v >= 0 && v <= 1', pivotRule],
    ['the pivot has unlimited room', 'v >= -0.1 && v <= 1.1', 'true', roomRule],
    ['the batch-2 groups are read after the cultures', '[layout?.lobbyGroupsBatch2, layout?.lobbyGroups]', '[layout?.lobbyGroups, layout?.lobbyGroupsBatch2]', orderRule],
  ] as const)('%s', async (_name, from, to, rule) => {
    await rule(await registry());   // the real registry passes the rule
    beforeEachReset();
    await expect(rule(await registry([from, to]))).rejects.toHaveProperty('name', 'AssertionError');   // the rule fails on an assertion, not on a crash
  });
  const beforeEachReset = () => {
    calls.film.length = 0; fetched = [];
    served = {[MANIFEST_URL]: structuredClone(manifestFile), [LAYOUT_URL]: structuredClone(layoutFile)};
  };
});

describe('the tree and the layout agree', () => {
  it('the inventory has the five files of each of the 7 and the manifest, the bytes the tree holds; the sins\' reaction clip and the legacy sin cutouts are as before', () => {
    for (const {id} of ROWS) for (const file of ['anim.mp4', 'idle.png', 'poster.jpg', 'shock-cutout.png', 'shock.png']) {
      const row = record.files.find(item => item.path === `npcs/${id}/${file}`);
      expect(row, `${id}/${file} has an inventory row`).toBeTruthy();
      const bytes = readFileSync(join(tree, row!.path));
      expect([bytes.length, sha(bytes)]).toEqual([row!.bytes, row!.sha256]);
    }
    expect(record.files.filter(row => ROWS.some(({id}) => row.path.startsWith(`npcs/${id}/`)))).toHaveLength(57);
    expect(record.files.filter(row => /^frames\/.*-shock-cutout-v3\.png$/.test(row.path))).toHaveLength(7);   // the legacy sins' own cutouts stay: the auction and the fallback group still use them
  });
  it('the layout pins the private manifest it was written against, and the inventory has the same file; its ids are the decided 7, and no 女武神 id is in the inventory, manifest or layout', () => {
    const row = record.files.find(file => file.path === 'npcs/lobby-batch2-manifest.json')!;
    expect(layoutFile.npcManifestBatch2Sha256).toBe(sha(manifestBytes));
    expect([row.sha256, row.bytes]).toEqual([sha(manifestBytes), manifestBytes.length]);
    expect(manifestFile.npcs.map(npc => npc.id)).toEqual(ROWS.map(item => item.showId));
    expect(JSON.stringify([record.files.map(file => file.path), manifestFile, Object.keys(layoutFile.npcs), layoutFile.lobbyGroupsBatch2])).not.toMatch(/npcs\/valk\d\/|"valk\d:v1"|"valk\d"/);
    expect(layoutFile.lobbyGroupsBatch2.map(group => [group.id, group.label, group.members])).toEqual(DECIDED.map(([group, id, members]) => [id, group, members.map(([m]) => m + ':v1')]));
    expect(layoutFile.lobbyGroupsBatch2.map(group => group.replaces)).toEqual(['sins']);
  });
  it('the manifest\'s focus numbers are the delivery\'s (the film\'s own pivot) and its timeline is the shared one', () => {
    for (const npc of manifestFile.npcs) {
      expect(npc.shockFocus, npc.id).toEqual(PIVOT[npc.id.split(':')[0]]);
      expect(npc.timeline).toEqual({shockAt: 5, shockHit: 5.18, returnAt: 7.35});
    }
  });
});
