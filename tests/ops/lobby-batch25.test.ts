// The 25-character lobby batch (11/02): every one loads from the private tree, sits in the decided culture group and order, carries its breakout cutout and chest-tap reaction, and its
// hot region maps right on a desktop and a phone portrait screen. film-stage is replaced by a recorder (the real one is covered by film-stage / lobby-reactions tests); fetch serves
// the real private-tree files (the manifest and the PNG headers are read from the tree the inventory pins) and our real layout. Rules that need a different shape of data are fed as data.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const calls = vi.hoisted(() => ({film: [] as Array<[unknown, Record<string, unknown>]>}));
vi.mock('../../ops/ro-stack/dashboard/film-stage.mjs', async importOriginal => ({...(await importOriginal<object>()), filmStage: (...args: [unknown, Record<string, unknown>]) => { calls.film.push(args); return {video: {}, shock: vi.fn(), react: vi.fn(() => false), dispose: vi.fn()}; }}));

const DASHBOARD = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
const ROOT = '/api/auction/assets/', MANIFEST_URL = ROOT + 'npcs/lobby-batch25-manifest-r2.json', LAYOUT_URL = '/lobby-showcase-layout.json';
const tree = (await import('../../scripts/lib/auction-asset-root.mjs')).resolveAuctionAssetRoot();
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
type Rect = number[];
type Layout = {lobbyGroups: Array<{id: string; label: string; members: string[]}>; npcManifestBatch25Sha256: string; npcs: Record<string, {shockCutout: string; idle: {face: Rect; box: Rect; sourceSha256: string}; shock: {face: Rect; box: Rect; sourceSha256: string}; reactions: Array<{region: Rect; startAt: number}>}>};
type ManifestNpc = {id: string; name: string; video: string; poster: string; timeline: Record<string, number>; reactions: Array<{clip: string; region?: Rect}>} & Record<string, unknown>;
const layoutFile = JSON.parse(readFileSync(new URL('lobby-showcase-layout.json', DASHBOARD), 'utf8')) as Layout;
// The film a page plays: the manifest's own name, or its slimmed copy <name>.<16 hex>.mp4 when layout.films lists it.
const played = (path: string) => { const hash = (layoutFile as {films?: Record<string, string>}).films?.[path]; return hash ? path.replace(/\.mp4$/, `.${hash}.mp4`) : path; };
const manifestBytes = readFileSync(join(tree, 'npcs/lobby-batch25-manifest-r2.json'));
const manifestFile = JSON.parse(String(manifestBytes)) as {npcs: ManifestNpc[]};

// The decision (user 11/01, goddess-support/lobby-groups.md; batch.json of the delivery): culture groups in this order, characters in this order. Written out here, not read from the layout.
const DECIDED: Array<[group: string, groupId: string, members: Array<[id: string, name: string]>]> = [
  ['北歐', 'norse', [['freyja', '芙蕾雅'], ['skadi', '斯卡蒂'], ['idunn', '伊登'], ['hel', '海拉']]],
  ['東方', 'east', [['amaterasu', '天照'], ['otohime', '乙姬'], ['change', '嫦娥'], ['zhinu', '織女']]],
  ['埃及', 'egypt', [['isis', '伊西斯'], ['bastet', '芭絲特'], ['sekhmet', '賽赫邁特'], ['hathor', '哈托爾'], ['maat', '瑪亞特'], ['nephthys', '奈芙蒂斯'], ['anubis', '阿努比斯'], ['horus', '荷魯斯']]],
  ['三國', 'three-kingdoms', [['lubu', '呂布'], ['zhuge', '孔明']]],
  ['戰國', 'sengoku', [['nobunaga', '織田信長'], ['honda', '本多忠勝']]],
  ['美索不達米亞', 'mesopotamia', [['gilgamesh', '吉爾伽美什']]],
  ['英雄神話', 'hero-myth', [['pandora', '潘朵拉'], ['pandora_dark', '暗黑潘朵拉']]],
  ['天使／惡魔', 'angel-demon', [['lucifer_angel', '天使路西法'], ['lucifer_demon', '惡魔路西法']]],
];
// The shock still in the tree is the r2 one (the film's real frame, redone 11/02), and for the nine the front desk re-delivered the same day (r3: new cutout alpha + re-composited still) the r3 one;
// the tree is add-only so the older files stay on disk but are no longer in the inventory.
const R3_IDS = ['freyja', 'amaterasu', 'sekhmet', 'horus', 'gilgamesh', 'lucifer_demon', 'honda', 'change', 'nobunaga'];
// r4 (11/02): seven of them got a newly named cutout again (the front desk re-delivered the alpha under shock-cutout-r4.png; the stills stayed).
const R4_IDS = ['freyja', 'amaterasu', 'sekhmet', 'horus', 'gilgamesh', 'change', 'nobunaga'];
// r2 (11/03): the angel's idle/greeting/shy film, poster and chest-tap clip were re-delivered under new names (the tree is add-only, the user manifest is never edited: the project manifest is npcs/lobby-batch25-manifest-r2.json); the shock still and cutout did not change.
const R2_IDS = ['lucifer_angel'];
const animOf = (id: string) => R2_IDS.includes(id) ? 'anim-r2.mp4' : 'anim.mp4';
const posterOf = (id: string) => R2_IDS.includes(id) ? 'poster-r2.jpg' : 'poster.jpg';
const wobbleOf = (id: string) => R2_IDS.includes(id) ? 'wobble-bust-shy-r2.mp4' : 'wobble-bust-shy.mp4';
const stillOf = (id: string) => R3_IDS.includes(id) ? 'shock-r3.png' : 'shock-r2.png';
const cutoutOf = (id: string) => R4_IDS.includes(id) ? 'shock-cutout-r4.png' : R3_IDS.includes(id) ? 'shock-cutout-r3.png' : 'shock-cutout.png';
// The two chest regions the front desk re-drew (nobunaga 11/02 r2, nephthys again in r3 = side chest; independent source: the delivery's manifest-draft.json), pinned here so the hot-region cases below cannot follow a silent change of the layout.
const REDRAWN_REGIONS: Record<string, number[]> = {nephthys: [0.45, 0.33, 0.56, 0.50], nobunaga: [0.57, 0.16, 0.73, 0.30]};
const ROWS = DECIDED.flatMap(([group, , members]) => members.map(([id, name]) => {
  // Web identity changes; the admitted manifest and its physical source files stay immutable.
  const sourceId = id === 'otohime' ? 'benzaiten' : id;
  return {id, name, group, showId: id + ':v1', sourceId, sourceShowId: sourceId + ':v1'};
}));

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
const registry = async () => { vi.resetModules(); return await import('../../ops/ro-stack/dashboard/lobby-npc-registry.mjs') as unknown as Registry; };
const scene = () => ({classList: {add() {}}, prepend() {}, addEventListener() {}, removeEventListener() {}});
const mountOptions = async (id: string) => { const show = await (await registry()).pick(id); assert.ok(show, id + ' loads'); await show.mount(scene()); return calls.film.at(-1)![1]; };
const png = (path: string) => { const bytes = readFileSync(join(tree, path)); const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); return {bytes, width: view.getUint32(16), height: view.getUint32(20), colorType: bytes[25]}; };

describe('the list', () => {
  it('the culture folders precede Kafra, in the decided order, each with its characters in the decided order', async () => {
    const reg = await registry();
    expect(reg.LOBBY_LIST.at(-1)).toEqual({id: 'guardians'});
    const roots = await reg.listGroups();
    expect(roots.map(group => group.id)).toEqual(['guardians']);
    const groups = roots[0].groups!;
    expect(groups.map(group => group.id)).toEqual(DECIDED.map(([, id]) => 'culture:' + id));
    for (const [group, groupId, members] of DECIDED) {
      const got = groups.find(item => item.id === 'culture:' + groupId)!;
      expect(got.versions.map(version => [version.id, version.label]), group).toEqual(members.map(([id, name]) => [id + ':v1', name]));
      // Every culture is a category folder, including a culture with a single character (user 11/02).
      expect(got.label).toBe(group); expect(got.tag).toBeUndefined();
      expect(got.versions.every(version => { const sourceId = ROWS.find(row => row.showId === version.id)!.sourceId; return version.poster === ROOT + `npcs/${sourceId}/${posterOf(sourceId)}`; }), group).toBe(true);
    }
    expect(groups.flatMap(group => group.versions)).toHaveLength(25);
  });

  it('no default is added: the layout default stays Draconia v2 and "rotate" still resolves to it, not to one of the 25', async () => {
    expect(layoutFile).toMatchObject({defaultShowcase: 'draconia:v2'});
    served[ROOT + 'npcs/draconia-manifest.json'] = {npcs: [{id: 'draconia:v2', name: 'Draconia', video: 'npcs/makeup-v2/glam.mp4', poster: 'npcs/makeup-v2/glam-poster.jpg', timeline: {shockAt: 5, shockHit: 5.18, returnAt: 7.35}, idleFocus: [0.5, 0.4], shockFocus: [0.5, 0.4]}]};
    expect((await (await registry()).pick('rotate'))?.id).toBe('draconia:v2');
  });

  it('the third manifest is asked once per page life, and not having it is an answer, not an error', async () => {
    delete served[MANIFEST_URL];
    const reg = await registry();
    expect(await reg.listGroups()).toEqual([]);
    await reg.listGroups(); await reg.pick('freyja:v1');
    expect(fetched.filter(url => url === MANIFEST_URL)).toHaveLength(1);
  });
});

describe.each(ROWS)('$name ($id, $group)', ({name, showId, sourceId, sourceShowId}) => {
  it('loads with its name, thumbnail, timing, framing taken from the measured face and the breakout cutout', async () => {
    const options = await mountOptions(showId) as {film: {id: string; src: string; poster: string}; timing: Record<string, number>; cutout?: {src: string}; subject: {idle: {point: number[]}; shock: {point: number[]}}; focusMode: string};
    expect(options.film).toEqual({id: showId, src: ROOT + played(`npcs/${sourceId}/${animOf(sourceId)}`), poster: ROOT + `npcs/${sourceId}/${posterOf(sourceId)}`});
    expect(options.timing).toEqual({shockAt: 5, hitAt: 5.18, shockEnd: 7.35});
    expect(options.focusMode).toBe('subject');
    const entry = layoutFile.npcs[showId], centre = (face: Rect) => [(face[0] + face[2]) / 2, (face[1] + face[3]) / 2];
    expect(options.subject.idle.point).toEqual(centre(entry.idle.face));
    expect(options.subject.shock.point).toEqual(centre(entry.shock.face));
    expect(options.cutout).toEqual({src: ROOT + `npcs/${sourceId}/${cutoutOf(sourceId)}`});
    expect((await (await registry()).pick(showId))!.label).toBe(name);
  });

  it('its breakout cutout is an RGBA PNG the size of the shock still, and the measured numbers belong to the stills in the tree', () => {
    const cutout = png(`npcs/${sourceId}/${cutoutOf(sourceId)}`), shock = png(`npcs/${sourceId}/${stillOf(sourceId)}`), entry = layoutFile.npcs[showId];
    expect([cutout.colorType, cutout.width, cutout.height]).toEqual([6, shock.width, shock.height]);
    expect(entry.idle.sourceSha256).toBe(sha(png(`npcs/${sourceId}/idle.png`).bytes));
    expect(entry.shock.sourceSha256).toBe(sha(shock.bytes));
  });

  it('measured face and body box agree with each other: the face is inside the body box width and in its upper part', () => {
    for (const state of ['idle', 'shock'] as const) {
      const {face, box} = layoutFile.npcs[showId][state];
      expect(face.every(v => v >= 0 && v <= 1) && face[0] < face[2] && face[1] < face[3], `${state} face`).toBe(true);
      expect(box.every(v => v >= 0 && v <= 1) && box[0] < box[2] && box[1] < box[3], `${state} box`).toBe(true);
      const cx = (face[0] + face[2]) / 2, cy = (face[1] + face[3]) / 2;
      expect(cx > box[0] && cx < box[2], `${state}: face centre x ${cx} inside box ${box[0]}..${box[2]}`).toBe(true);
      expect(cy >= box[1] && cy < box[1] + 0.5 * (box[3] - box[1]), `${state}: face centre y ${cy} in the upper half of the box`).toBe(true);
      expect(face[2] - face[0]).toBeGreaterThan(0.03); expect(face[2] - face[0]).toBeLessThan(0.14); // a face is 5-14% of the frame width here
    }
  });

  it('has exactly one reaction: the chest-tap clip with the delivery region and startAt, and nothing else moves', async () => {
    const options = await mountOptions(showId) as {reactions: Array<{region: Rect; clip: {src: string}; startAt: number}>};
    const entry = layoutFile.npcs[showId];
    expect(options.reactions).toEqual([{region: entry.reactions[0].region, clip: {src: ROOT + played(`npcs/${sourceId}/${wobbleOf(sourceId)}`)}, startAt: entry.reactions[0].startAt}]);
    const item = manifestFile.npcs.find(npc => npc.id === sourceShowId)!;
    expect(item.reactions).toEqual([{clip: `npcs/${sourceId}/${wobbleOf(sourceId)}`}]); // the manifest names only the clip: no other motion, no region of its own
    const [x0, y0, x1, y1] = entry.reactions[0].region;
    expect(x0 >= 0 && x1 <= 1 && y0 >= 0 && y1 <= 1 && x0 < x1 && y0 < y1 && entry.reactions[0].startAt >= 0).toBe(true);
  });
});

describe('the chest-tap hot regions the front desk re-drew', () => {
  it.each(Object.entries(REDRAWN_REGIONS))('%s: the layout holds the re-drawn region and the old one is gone', (id, region) => {
    expect(layoutFile.npcs[id + ':v1'].reactions[0].region).toEqual(region);
  });
  it('the old tree still of every character is out of the inventory and the current one is in it, with the bytes the layout pins; the cutout row is the one the layout points at', () => {
    const rows = JSON.parse(readFileSync(new URL('../../docs/project-control/world-tree-auction-v1-private-assets.json', import.meta.url), 'utf8')).files as Array<{path: string; sha256: string}>;
    for (const {id, showId, sourceId} of ROWS) {
      const old = [`npcs/${sourceId}/shock.png`, ...(R3_IDS.includes(sourceId) ? [`npcs/${sourceId}/shock-r2.png`, `npcs/${sourceId}/shock-cutout.png`] : []), ...(R4_IDS.includes(sourceId) ? [`npcs/${sourceId}/shock-cutout-r3.png`] : [])];
      for (const path of old) expect(rows.some(row => row.path === path), path + ' left the inventory').toBe(false);
      expect(rows.find(row => row.path === `npcs/${sourceId}/${stillOf(sourceId)}`)?.sha256, id + ' current still row').toBe(layoutFile.npcs[showId].shock.sourceSha256);
      expect(layoutFile.npcs[showId].shockCutout, id + ' layout cutout path').toBe(`npcs/${sourceId}/${cutoutOf(sourceId)}`);
      expect(rows.find(row => row.path === layoutFile.npcs[showId].shockCutout)?.sha256, id + ' cutout row = the file in the tree').toBe(sha(png(layoutFile.npcs[showId].shockCutout).bytes));
    }
  });
});

describe('the chest-tap hot region on screen (the film is 1280x854, object-fit: cover, held on the idle face as the lobby does)', () => {
  const FILM = {w: 1280, h: 854};
  const SCREENS = [['desktop 1440x900', {w: 1440, h: 900}], ['phone portrait 393x805', {w: 393, h: 805}]] as const;
  type Stage = typeof import('../../ops/ro-stack/dashboard/film-stage.mjs');
  // Forward map, written out here from the CSS rule (not the inverse the product uses): the frame is scaled by max(box/frame), then shifted by p of its overflow.
  const toScreen = ([fx, fy]: number[], screen: {w: number; h: number}, [px, py]: number[]) => {
    const k = Math.max(screen.w / FILM.w, screen.h / FILM.h), w = FILM.w * k, h = FILM.h * k;
    return [(screen.w - w) * px / 100 + fx * w, (screen.h - h) * py / 100 + fy * h];
  };
  it.each(SCREENS.flatMap(([label, screen]) => ROWS.map(row => ({label, screen, id: row.id, showId: row.showId}))))('$label: $id', async ({screen, showId}) => {
    const {coverFocusPosition, frameFractionAt} = await import('../../ops/ro-stack/dashboard/film-stage.mjs') as unknown as Stage;
    const entry = layoutFile.npcs[showId], [x0, y0, x1, y1] = entry.reactions[0].region;
    const face = entry.idle.face, subject: [number, number] = [(face[0] + face[2]) / 2, (face[1] + face[3]) / 2];
    const position = coverFocusPosition(subject, {w: screen.w, h: screen.h}, FILM) as [number, number];
    const box = {left: 0, top: 0, width: screen.w, height: screen.h};
    // where the frame overflows sideways (the phone) the face is held on the screen middle; on a wide screen the frame has no room to move and the position is 50%
    const overflowX = FILM.w * Math.max(screen.w / FILM.w, screen.h / FILM.h) - screen.w;
    if (overflowX > 0.5) expect(Math.abs(toScreen(subject, screen, position)[0] - screen.w / 2), 'the subject is on the screen middle').toBeLessThan(0.6);
    const midX = (x0 + x1) / 2, midY = (y0 + y1) / 2;
    const [cx, cy] = toScreen([midX, midY], screen, position);
    const inside = (p: number[] | null) => !!p && p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1;
    const at = (point: number[]) => frameFractionAt(point as [number, number], box, FILM, position);
    // the click at the region centre maps back to the region centre
    expect(at([cx, cy])![0]).toBeCloseTo(midX, 6); expect(at([cx, cy])![1]).toBeCloseTo(midY, 6);
    // 6 px just outside each edge misses, 6 px just inside each edge hits
    const left = toScreen([x0, midY], screen, position)[0], right = toScreen([x1, midY], screen, position)[0];
    const top = toScreen([midX, y0], screen, position)[1], bottom = toScreen([midX, y1], screen, position)[1];
    expect([[left - 6, cy], [right + 6, cy], [cx, top - 6], [cx, bottom + 6]].map(point => inside(at(point))), 'outside the four edges').toEqual([false, false, false, false]);
    expect([[left + 6, cy], [right - 6, cy], [cx, top + 6], [cx, bottom - 6]].map(point => inside(at(point))), 'inside the four edges').toEqual([true, true, true, true]);
    // the hot region has to be reachable: its middle is on the screen
    expect(cx >= 0 && cx <= screen.w && cy >= 0 && cy <= screen.h, `region centre on screen at (${cx.toFixed(0)}, ${cy.toFixed(0)})`).toBe(true);
    // a finger can hit it: on screen the region is at least 44 CSS px each way (the usual minimum touch target) and its centre is inside the visible part
    expect(right - left, 'region width on screen').toBeGreaterThanOrEqual(44); expect(bottom - top, 'region height on screen').toBeGreaterThanOrEqual(44);
  });
});

describe('what the registry does with data that does not fit (fed as data)', () => {
  const groupsOf = async () => (await (await registry()).listGroups([{id: 'cultures'}])).map(group => [group.id, group.versions.map(version => version.id)] as const);
  it('a member the manifest does not have is left out; a group left with nobody is left out', async () => {
    (served[MANIFEST_URL] as {npcs: ManifestNpc[]}).npcs = manifestFile.npcs.filter(npc => !['hel:v1', 'gilgamesh:v1'].includes(npc.id));
    const groups = await groupsOf();
    expect(groups.find(([id]) => id === 'culture:norse')![1]).toEqual(['freyja:v1', 'skadi:v1', 'idunn:v1']);
    expect(groups.some(([id]) => id === 'culture:mesopotamia')).toBe(false);
  });
  it('a member the layout has no faces for is dropped (no stand-in framing)', async () => {
    Reflect.deleteProperty((served[LAYOUT_URL] as Layout).npcs['maat:v1'], 'shock');
    expect((await groupsOf()).find(([id]) => id === 'culture:egypt')![1]).not.toContain('maat:v1');
  });
  it('a member listed in two groups stays in the first; a malformed group is dropped alone', async () => {
    const layout = served[LAYOUT_URL] as Layout;
    layout.lobbyGroups[2].members.push('freyja:v1');
    layout.lobbyGroups[3].label = '' as string;
    const groups = await groupsOf();
    expect(groups.find(([id]) => id === 'culture:east')![1]).not.toContain('freyja:v1');
    expect(groups.find(([id]) => id === 'culture:norse')![1]).toContain('freyja:v1');
    expect(groups.some(([id]) => id === 'culture:egypt')).toBe(false);
    expect(groups).toHaveLength(7);
  });
  it('a layout without groups lists nobody, and every character is still pickable only when the layout names it', async () => {
    delete (served[LAYOUT_URL] as Partial<Layout>).lobbyGroups;
    const reg = await registry();
    expect(await reg.listGroups([{id: 'cultures'}])).toEqual([]);
    expect(await reg.pick('freyja:v1')).toBeNull();
  });
  it('an id both the batch and another manifest define is dropped, not chosen', async () => {
    served[ROOT + 'npcs/draconia-manifest.json'] = {npcs: [structuredClone(manifestFile.npcs[0])]};
    expect(await (await registry()).pick('freyja:v1')).toBeNull();
  });
});

it('the layout pins the private manifest it was written against, and the inventory has the same file', () => {
  const record = JSON.parse(readFileSync(new URL('../../docs/project-control/world-tree-auction-v1-private-assets.json', import.meta.url), 'utf8')) as {files: Array<{path: string; sha256: string; bytes: number}>};
  const row = record.files.find(file => file.path === 'npcs/lobby-batch25-manifest-r2.json')!;
  expect(layoutFile.npcManifestBatch25Sha256).toBe(sha(manifestBytes));
  expect([row.sha256, row.bytes]).toEqual([sha(manifestBytes), manifestBytes.length]);
  expect(manifestFile.npcs.map(npc => npc.id)).toEqual(ROWS.map(row2 => row2.sourceShowId));
});
