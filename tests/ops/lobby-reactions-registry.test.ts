// Lobby reactions, registry side: which reactions a showcase gets, how a scene click is routed, the Draconia/Dracolina groups.
// film-stage is replaced by a recorder (tests/ops/lobby-reactions.test.ts runs the real one in a real browser); fetch serves the manifests.
// Negative controls: the same assertions run against a copy of the registry text with one line broken in memory (never written to the product tree).
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const calls = vi.hoisted(() => ({film: [] as Array<[unknown, Record<string, unknown>]>}));
vi.mock('../../ops/ro-stack/dashboard/film-stage.mjs', () => ({filmStage: (...args: [unknown, Record<string, unknown>]) => { calls.film.push(args); return {video: {}, shock: vi.fn(), react: vi.fn(() => false), dispose: vi.fn()}; }}));

const DASHBOARD = new URL('../../ops/ro-stack/dashboard/', import.meta.url).href;
const ROOT = '/api/auction/assets/', NPC_URL = ROOT + 'npcs/draconia-manifest.json', R4_URL = ROOT + 'npcs/draconia-manifest-r4.json', BATCH_URL = ROOT + 'npcs/lobby-batch25-manifest-r2.json', BATCH2_URL = ROOT + 'npcs/lobby-batch2-manifest.json', LUCKY_URL = ROOT + 'npcs/lobby-lucky-gods-manifest.json', HEROES_URL = ROOT + 'npcs/lobby-heroes-manifest.json', XIAN_URL = ROOT + 'npcs/lobby-xian-manifest-r2.json', GUIFEI_URL = ROOT + 'npcs/lobby-guifei-manifest.json', SINS_URL = ROOT + 'manifest.json', LAYOUT_URL = '/lobby-showcase-layout.json';
type Reaction = {region: number[]; startAt: number};
type Layout = {npcs: Record<string, {reactions?: Reaction[]; idle: {face: number[]}; shock: {face: number[]}}>; defaultShowcase?: string; films?: Record<string, string>};
// films (the re-encoded names) is left out here so the cases below see the manifest's own paths; it has its own cases.
const REAL_LAYOUT = {...JSON.parse(readFileSync(new URL('lobby-showcase-layout.json', DASHBOARD), 'utf8')), films: {}} as Layout;
type Show = {id: string; kind: string; label: string; poster?: string; mount: (scene: unknown) => Promise<Record<string, unknown> | null>};
type Group = {id: string; label: string; tag?: string; versions: Array<{id: string; label: string; poster?: string}>};
type Registry = {pick: (id: string) => Promise<Show | null>; listGroups: (list?: Array<{id: string; versions?: string[]}>) => Promise<Group[]>};
const TL = {shockAt: 5, shockHit: 5.18, returnAt: 7.35};
type Npc = {id: string; reactions?: Array<Record<string, unknown>>} & Record<string, unknown>;
const npc = (id: string, dir: string, extra: Record<string, unknown> = {}): Npc => ({id, name: id.startsWith('dracolina') ? 'Dracolina' : 'Draconia', video: `npcs/${dir}/film.mp4`, poster: `npcs/${dir}/poster.jpg`, timeline: TL, idleFocus: [0.5, 0.42], shockFocus: [0.5, 0.4], ...extra});
const CLIP = (dir: string) => `npcs/${dir}/wobble-bust-shy.mp4`;
const manifest = () => ({npcs: [npc('draconia:v2', 'makeup-v2'), npc('draconia:v3', 'makeup-v3', {reactions: [{clip: CLIP('makeup-v3')}]}), npc('draconia:v4', 'makeup-v4', {reactions: [{clip: CLIP('makeup-v4')}]}), npc('dracolina:v1', 'dracolina', {reactions: [{clip: CLIP('dracolina')}]})]});
let served: Record<string, unknown>;

beforeEach(() => {
  calls.film.length = 0;
  served = {[NPC_URL]: manifest(), [SINS_URL]: {weekdayTimezone: 'Asia/Taipei', timeline: TL, sins: []}, [LAYOUT_URL]: structuredClone(REAL_LAYOUT)};
  vi.stubGlobal('document', {querySelector: () => ({content: ROOT})});
  vi.stubGlobal('fetch', async (url: string) => { const body = served[url]; return body === undefined ? {ok: false, json: async () => null} : {ok: true, json: async () => structuredClone(body)}; });
});
afterEach(() => vi.unstubAllGlobals());

// The real registry, or a copy with one broken line: its relative imports are made absolute so the film-stage recorder above still stands in.
const temp: string[] = [];
afterEach(() => { for (const dir of temp.splice(0)) rmSync(dir, {recursive: true, force: true}); });
async function registry(mutation?: [from: string, to: string]): Promise<Registry> {
  vi.resetModules();
  if (!mutation) return await import('../../ops/ro-stack/dashboard/lobby-npc-registry.mjs') as unknown as Registry;
  const source = readFileSync(new URL('lobby-npc-registry.mjs', DASHBOARD), 'utf8');
  assert.ok(source.includes(mutation[0]), 'mutation anchor exists: ' + mutation[0]);
  const text = source.replace(/from '\.\/([^']+)'/g, (_m, file) => `from '${DASHBOARD}${file}'`).replace(mutation[0], () => mutation[1]);
  const dir = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT || tmpdir(), 'registry-mutant-')); temp.push(dir);
  writeFileSync(join(dir, 'registry.mjs'), text);
  return await import(/* @vite-ignore */ join(dir, 'registry.mjs')) as unknown as Registry;
}
const scene = () => {
  const handlers: Record<string, Array<(event: unknown) => void>> = {};
  return {handlers, classList: {add() {}}, prepend() {}, addEventListener: (type: string, fn: (event: unknown) => void) => (handlers[type] ??= []).push(fn), removeEventListener() {}};
};
const mountOptions = async (reg: Registry, id: string) => { const show = await reg.pick(id); await show!.mount(scene()); return calls.film.at(-1)![1]; };

// The rules as one table: what the manifest and the layout hold, and what the film gets.
type Case = [label: string, patch: (m: {npcs: Npc[]}, layout: Layout) => void, want: unknown[]];
const v3Region = REAL_LAYOUT.npcs['draconia:v3'].reactions![0].region;
const FULL = [{region: v3Region, clip: {src: ROOT + CLIP('makeup-v3')}, startAt: 0.4}];
const CASES: Case[] = [
  ['the clip is the manifest clip, region and startAt are the layout defaults', () => {}, FULL],
  ['the manifest region wins over the layout default', m => { m.npcs[1].reactions![0].region = [0.1, 0.2, 0.3, 0.4]; }, [{region: [0.1, 0.2, 0.3, 0.4], clip: {src: ROOT + CLIP('makeup-v3')}, startAt: 0.4}]],
  ['the manifest startAt wins over the layout default', m => { m.npcs[1].reactions![0].startAt = 0.9; }, [{region: v3Region, clip: {src: ROOT + CLIP('makeup-v3')}, startAt: 0.9}]],
  ['changing only the layout default changes the startAt the film gets', (_m, l) => { l.npcs['draconia:v3'].reactions![0].startAt = 1.25; }, [{region: v3Region, clip: {src: ROOT + CLIP('makeup-v3')}, startAt: 1.25}]],
  ['no reactions in the manifest: none, whatever the layout says', m => { delete m.npcs[1].reactions; }, []],
  ['no layout default and none in the manifest: dropped (nothing to hit-test)', (_m, l) => { delete l.npcs['draconia:v3'].reactions; }, []],
  ['a region with left >= right is dropped', (_m, l) => { l.npcs['draconia:v3'].reactions![0].region = [0.5, 0.4, 0.4, 0.5]; }, []],
  ['a region outside the frame is dropped', (_m, l) => { l.npcs['draconia:v3'].reactions![0].region = [0.5, 0.4, 1.2, 0.5]; }, []],
  ['a negative startAt is dropped', (_m, l) => { l.npcs['draconia:v3'].reactions![0].startAt = -1; }, []],
  ['a clip that climbs out of the asset root is dropped', m => { m.npcs[1].reactions![0].clip = '../secret.mp4'; }, []],
  ['an absolute clip url is dropped', m => { m.npcs[1].reactions![0].clip = 'https://evil.example/x.mp4'; }, []],
  ['a manifest that names no clip is dropped', m => { delete m.npcs[1].reactions![0].clip; }, []],
  ['layout.films names the re-encoded clip beside the original', (_m, l) => { l.films = {[CLIP('makeup-v3')]: '0123456789abcdef'}; }, [{region: v3Region, clip: {src: ROOT + 'npcs/makeup-v3/wobble-bust-shy.0123456789abcdef.mp4'}, startAt: 0.4}]],
  ['a malformed layout.films entry plays the original', (_m, l) => { l.films = {[CLIP('makeup-v3')]: '../x'}; }, FULL],
  ['one bad reaction does not take the good one with it', (m, l) => { m.npcs[1].reactions!.push({clip: CLIP('makeup-v3')}); l.npcs['draconia:v3'].reactions!.push({region: [2, 2, 3, 3], startAt: 0.4}); }, FULL],
];
const oracle = async (reg: Registry, [, patch, want]: Case) => {
  const m = manifest(), layout = structuredClone(REAL_LAYOUT);
  patch(m, layout); served[NPC_URL] = m; served[LAYOUT_URL] = layout;
  expect((await mountOptions(reg, 'draconia:v3')).reactions).toEqual(want);
};
const isAssertion = (error: unknown) => error instanceof Error && /AssertionError|expected/.test(error.name + error.message);

describe('which reactions a showcase gets', () => {
  it.each(CASES)('%s', async (...row) => { await oracle(await registry(), row as unknown as Case); });

  it('v3, v4 and Dracolina carry the layout default region and startAt; v2 gets none (it has none in the layout either)', async () => {
    const reg = await registry();
    expect(REAL_LAYOUT.npcs['draconia:v2'].reactions).toBeUndefined();
    expect((await mountOptions(reg, 'draconia:v2')).reactions).toEqual([]);
    for (const [id, dir] of [['draconia:v3', 'makeup-v3'], ['draconia:v4', 'makeup-v4'], ['dracolina:v1', 'dracolina']] as const) {
      const {region, startAt} = REAL_LAYOUT.npcs[id].reactions![0];
      expect((await mountOptions(reg, id)).reactions, id).toEqual([{region, clip: {src: ROOT + CLIP(dir)}, startAt}]);
    }
  });
  it('v2 stays without reactions even when the manifest names a clip for it (nothing in the layout gives it a region)', async () => {
    (served[NPC_URL] as {npcs: Npc[]}).npcs[0].reactions = [{clip: CLIP('makeup-v2')}];
    expect((await mountOptions(await registry(), 'draconia:v2')).reactions).toEqual([]);
  });

  // negative controls: each breaks one rule of the table in the registry text; the table must notice
  it.each([
    ['the clip path is not checked', "typeof entry?.clip !== 'string' || !SAFE_PATH.test(entry.clip)", "typeof entry?.clip !== 'string'"],
    ['the region is not checked', '!isRegion(region) || ', ''],
    ['startAt may be negative', '!finite(startAt) || startAt < 0 || ', '!finite(startAt) || '],
    ['the layout default is ignored', 'entry?.region ?? base?.region, startAt = entry?.startAt ?? base?.startAt', 'entry?.region, startAt = entry?.startAt'],
    ['the layout wins over the manifest', 'entry?.region ?? base?.region, startAt = entry?.startAt ?? base?.startAt', 'base?.region ?? entry?.region, startAt = base?.startAt ?? entry?.startAt'],
    ['reactions are never passed to the film', 'subject, reactions, onShockWindow, cutout}', 'subject, onShockWindow, cutout}'],
  ] as const)('negative control: %s', async (_name, from, to) => {
    const reg = await registry([from, to]);
    let failed = 0;
    for (const row of CASES) { try { await oracle(reg, row); } catch (error) { assert.ok(isAssertion(error), String(error)); failed++; } }
    expect(failed, 'the table notices the broken rule').toBeGreaterThan(0);
  });
});

describe('the two manifests (the first is shared and never edited; v4, Dracolina and the v3 clip come in a second file of their own)', () => {
  const split = () => {
    const all = manifest().npcs, base = {npcs: [all[0], {...all[1]}]};
    delete (base.npcs[1] as Npc).reactions;
    return {base, extra: {npcs: [all[2], all[3]], reactions: {'draconia:v3': [{clip: CLIP('makeup-v3')}]}}};
  };
  const ids = async (reg: Registry) => (await reg.listGroups([{id: 'draconia'}, {id: 'dracolina'}])).flatMap(group => group.versions.map(version => version.id));
  const SPLIT_ROWS: Array<[string, (reg: Registry) => Promise<void>]> = [
    ['all four versions show, v3 gets its clip from the second file reactions map', async reg => {
      expect(await ids(reg)).toEqual(['draconia:v2', 'draconia:v3', 'draconia:v4', 'dracolina:v1']);
      expect((await mountOptions(reg, 'draconia:v3')).reactions).toEqual(FULL);
      expect((await mountOptions(reg, 'draconia:v4')).reactions).toHaveLength(1);
    }],
  ];
  it.each(SPLIT_ROWS)('%s', async (_name, check) => { const {base, extra} = split(); served[NPC_URL] = base; served[R4_URL] = extra; await check(await registry()); });
  it('without the second file (not published yet) v2 and v3 show as before, v4 and Dracolina are simply absent, nothing is substituted, v3 has no clip', async () => {
    const {base} = split(); served[NPC_URL] = base; delete served[R4_URL];
    const reg = await registry();
    expect(await ids(reg)).toEqual(['draconia:v2', 'draconia:v3']);
    expect(await reg.pick('draconia:v4')).toBeNull(); expect(await reg.pick('dracolina:v1')).toBeNull();
    expect((await mountOptions(reg, 'draconia:v3')).reactions).toEqual([]);
  });
  it('an id both files define is dropped (never one silently preferred)', async () => {
    const {base, extra} = split(); served[NPC_URL] = base; served[R4_URL] = {...extra, npcs: [...extra.npcs, npc('draconia:v3', 'makeup-v3')]};
    const reg = await registry();
    expect(await ids(reg)).toEqual(['draconia:v2', 'draconia:v4', 'dracolina:v1']);
  });
  it('a clip named in the entry itself wins over the reactions map', async () => {
    const {base, extra} = split(); served[NPC_URL] = {npcs: [base.npcs[0], npc('draconia:v3', 'makeup-v3', {reactions: [{clip: 'npcs/own/clip.mp4'}]})]}; served[R4_URL] = extra;
    expect(((await mountOptions(await registry(), 'draconia:v3')).reactions as Array<{clip: {src: string}}>)[0].clip.src).toBe(ROOT + 'npcs/own/clip.mp4');
  });
  // The second file is optional: not being there is an answer (kept for the page life), server trouble is not (asked again at the next action).
  const OUTCOMES: Array<[string, (url: string) => unknown, number]> = [
    ['a 404', () => ({ok: false, status: 404, json: async () => null}), 1],
    ['a body that is not JSON', () => ({ok: true, status: 200, json: async () => { throw new SyntaxError('not json'); }}), 1],
    ['a 503', () => ({ok: false, status: 503, json: async () => null}), 6],   // asked again by each of the two groups, on each of the three reads
  ];
  const askedHowOften = async (answer: (url: string) => unknown, reg?: Registry) => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => { asked.push(url); if (url === R4_URL) return answer(url); const body = served[url]; return body === undefined ? {ok: false, status: 404, json: async () => null} : {ok: true, status: 200, json: async () => structuredClone(body)}; });
    const registryUnderTest = reg ?? await registry();
    for (let i = 0; i < 3; i++) await registryUnderTest.listGroups([{id: 'draconia'}, {id: 'dracolina'}]);
    return asked.filter(url => url === R4_URL).length;
  };
  it.each(OUTCOMES)('the second file answers %s: it is asked as often as the answer allows over three list reads, and v2/v3 show either way', async (_name, answer, times) => {
    const {base} = split(); served[NPC_URL] = base;
    expect(await askedHowOften(answer)).toBe(times);
    expect(await ids(await registry())).toEqual(['draconia:v2', 'draconia:v3']);
  });
  it.each([
    ['a 404 is forgotten and asked again', 'return response.ok ? response.json().catch(() => null) : null;', 'if (!response.ok) throw new Error(file); return response.json().catch(() => null);', 0],
    ['a body that is not JSON is forgotten and asked again', 'return response.ok ? response.json().catch(() => null) : null;', 'return response.ok ? response.json() : null;', 1],
    ['server trouble is kept as an answer', 'if (response.status >= 500) throw new Error(file);', '', 2],
  ] as const)('negative control: %s', async (_name, from, to, which) => {
    const {base} = split(); served[NPC_URL] = base;
    const reg = await registry([from, to]);
    await assert.rejects(async () => { expect(await askedHowOften(OUTCOMES[which][1], reg)).toBe(OUTCOMES[which][2]); }, isAssertion);
  });
  it.each([
    ['the second file is never read', "[base, extra].flatMap", "[base].flatMap"],
    ['the reactions map is ignored', 'entries[0].reactions ?? extra?.reactions?.[id]', 'entries[0].reactions'],
    ['the reactions map beats the own clip of the entry', 'entries[0].reactions ?? extra?.reactions?.[id]', 'extra?.reactions?.[id] ?? entries[0].reactions'],
    ['an id both files define is kept', 'entries.length === 1 ?', 'entries.length >= 1 ?'],
  ] as const)('negative control: %s', async (_name, from, to) => {
    const reg = await registry([from, to]);
    await assert.rejects(async () => {
      const {base, extra} = split(); served[NPC_URL] = base; served[R4_URL] = extra;
      for (const [, check] of SPLIT_ROWS) await check(reg);
      served[NPC_URL] = {npcs: [base.npcs[0], npc('draconia:v3', 'makeup-v3', {reactions: [{clip: 'npcs/own/clip.mp4'}]})]};
      expect(((await mountOptions(reg, 'draconia:v3')).reactions as Array<{clip: {src: string}}>)[0].clip.src).toBe(ROOT + 'npcs/own/clip.mp4');
      served[NPC_URL] = base; served[R4_URL] = {...extra, npcs: [...extra.npcs, npc('draconia:v3', 'makeup-v3')]};
      expect((await reg.listGroups([{id: 'draconia'}])).flatMap(group => group.versions.map(version => version.id))).toEqual(['draconia:v2', 'draconia:v4']);
    }, isAssertion);
  });
});

describe('a click on the scene', () => {
  const click = (target: ReturnType<typeof scene>, event: Record<string, unknown>) => target.handlers.click[0](event);
  const setup = async (reg: Registry, react: (x: number, y: number) => boolean = () => false) => {
    const show = await reg.pick('draconia:v3'), target = scene(), handle = (await show!.mount(target))!;
    return {target, handle, shock: handle.shock as ReturnType<typeof vi.fn>, react: (handle.react as ReturnType<typeof vi.fn>).mockImplementation(react)};
  };
  const outside = {target: {closest: () => null}, clientX: 11, clientY: 22}, onControl = {target: {closest: () => ({})}, clientX: 1, clientY: 1};
  const scenarios = {
    taken: async (reg: Registry) => { const {target, shock, react} = await setup(reg, () => true); click(target, outside); expect(react).toHaveBeenCalledWith(11, 22); expect(shock).not.toHaveBeenCalled(); },
    declined: async (reg: Registry) => { const {target, shock, react} = await setup(reg, () => false); click(target, outside); expect(react).toHaveBeenCalledTimes(1); expect(shock).toHaveBeenCalledTimes(1); },
    control: async (reg: Registry) => { const {target, shock, react} = await setup(reg); click(target, onControl); expect(react).not.toHaveBeenCalled(); expect(shock).not.toHaveBeenCalled(); },
    plain: async (reg: Registry) => { const {target, shock, handle} = await setup(reg); delete handle.react; click(target, outside); expect(shock).toHaveBeenCalledTimes(1); },
  };
  it('goes to react(x, y) first with the client point of the click; a taken click does not shock', async () => { await scenarios.taken(await registry()); });
  it('shocks when react declines', async () => { await scenarios.declined(await registry()); });
  it('a click on a control is neither a reaction nor a shock', async () => { await scenarios.control(await registry()); });
  it('a stage without react (no reactions at all) still shocks', async () => { await scenarios.plain(await registry()); });
  const REACT = "if (handle.react?.(event.clientX, event.clientY)) { policy.notify('reaction'); return; }";
  it.each([
    ['the click never asks react', REACT, '', 'taken'],
    ['react always wins and never lets a click shock', REACT, 'handle.react?.(event.clientX, event.clientY); return;', 'declined'],
    ['the point is not handed over', 'handle.react?.(event.clientX, event.clientY)', 'handle.react?.()', 'taken'],
    ['controls are not skipped', "if (event.target?.closest?.('button,a,input,select,textarea,[role=button]')) return;", '', 'control'],
  ] as const)('negative control: %s', async (_name, from, to, which) => {
    const reg = await registry([from, to]);
    await assert.rejects(() => scenarios[which](reg), isAssertion);
  });
});

describe('Draconia v4 and Dracolina in the list', () => {
  const LIST = [{id: 'draconia'}, {id: 'dracolina'}, {id: 'sins'}];
  it('美容 holds Draconia v2, v3 and v4 (three different posters); 組隊（即將開放） holds Dracolina', async () => {
    const groups = await (await registry()).listGroups(LIST);
    expect(groups.map(group => group.id)).toEqual(['draconia', 'dracolina']);   // the sins manifest here has no sins: that group is simply absent
    expect(groups.map(group => group.label)).toEqual(['美容', '組隊（即將開放）']);
    expect(groups.map(group => group.tag)).toEqual([undefined, undefined]);
    expect(groups[0].versions.map(version => [version.id, version.label])).toEqual([['draconia:v2', '時裝管理員A'], ['draconia:v3', '時裝管理員B'], ['draconia:v4', '時裝管理員C']]);
    expect(new Set(groups[0].versions.map(version => version.poster)).size).toBe(3);
    expect(groups[1].versions).toEqual([{id: 'dracolina:v1', label: 'Dracolina', poster: ROOT + 'npcs/dracolina/poster.jpg', thumb: ROOT + 'npcs/thumbs/dracolina-v1.webp'}]);
  });
  it('the sins come after Dracolina when they exist', async () => {
    served[SINS_URL] = {weekdayTimezone: 'Asia/Taipei', timeline: TL, sins: [{weekday: 1, id: 'pride', name: '傲慢', video: 'films/a.mp4', poster: 'films/a.jpg', idleFocus: [0.5, 0.5], shockFocus: [0.5, 0.5]}]};
    expect((await (await registry()).listGroups(LIST)).map(group => group.id)).toEqual(['draconia', 'dracolina', 'sins']);
  });
  it('the no-choice default is v2, and Dracolina is not a default', async () => {
    const reg = await registry();
    expect(REAL_LAYOUT.defaultShowcase).toBe('draconia:v2');
    expect((await reg.pick('rotate'))!.id).toBe('draconia:v2');
    delete (served[LAYOUT_URL] as Layout).defaultShowcase;
    expect((await (await registry()).pick('rotate'))?.id ?? null).toBeNull();   // no layout default, no weekday sin here: nothing, and in particular not Dracolina
  });
  it('Dracolina is only a film: picking her mounts the stage and nothing else (no service, no fetch beyond the manifests)', async () => {
    const fetched: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => { fetched.push(url); const body = served[url]; return body === undefined ? {ok: false, json: async () => null} : {ok: true, json: async () => structuredClone(body)}; });
    const reg = await registry(), show = (await reg.pick('dracolina:v1'))!;
    expect(show.kind).toBe('npc');
    const handle = (await show.mount(scene()))!;
    expect(Object.keys(handle).sort()).toEqual(['dispose', 'react', 'shock', 'video']);
    expect(fetched.every(url => [NPC_URL, R4_URL, BATCH_URL, BATCH2_URL, LUCKY_URL, HEROES_URL, XIAN_URL, GUIFEI_URL, SINS_URL, LAYOUT_URL].includes(url)), fetched.join(', ')).toBe(true);
  });
  it('each new showcase frames from its measured layout entry; a missing entry plays on focus alone, a partial one drops the film', async () => {
    const reg = await registry();
    for (const id of ['draconia:v4', 'dracolina:v1']) {
      const options = await mountOptions(reg, id) as {subject: {idle: {point: number[]}; shock: {point: number[]}}};
      const {idle, shock} = REAL_LAYOUT.npcs[id];
      expect(options.subject.idle.point, id).toEqual([(idle.face[0] + idle.face[2]) / 2, (idle.face[1] + idle.face[3]) / 2]);
      expect(options.subject.shock.point, id).toEqual([(shock.face[0] + shock.face[2]) / 2, (shock.face[1] + shock.face[3]) / 2]);
    }
    // the layout is read once per page life, so each change below gets a fresh registry
    delete (served[LAYOUT_URL] as Layout).npcs['dracolina:v1'];   // no entry: the film plays on the manifest focus alone
    expect((await mountOptions(await registry(), 'dracolina:v1')).subject).toBeUndefined();
    (served[LAYOUT_URL] as Layout).npcs['dracolina:v1'] = {idle: REAL_LAYOUT.npcs['dracolina:v1'].idle} as Layout['npcs'][string];   // a partial entry: the film is dropped, nothing substituted
    expect(await (await registry()).pick('dracolina:v1')).toBeNull();
  });
  it.each([
    ['Dracolina is not in the registry', "const DRACOLINA = Object.freeze(['dracolina:v1']);", 'const DRACOLINA = Object.freeze([]);'],
    ['v4 is not in the registry', "'draconia:v3', 'draconia:v4']);", "'draconia:v3']);"],
    ['the group has no category label', "label: '組隊（即將開放）'", "label: 'Dracolina'"],
  ] as const)('negative control: %s', async (_name, from, to) => {
    const reg = await registry([from, to]);
    await assert.rejects(async () => {
      const groups = await reg.listGroups(LIST);
      expect(groups.map(group => group.id)).toEqual(['draconia', 'dracolina']);
      expect(groups[1].label).toBe('組隊（即將開放）');
      expect(groups[0].versions.map(version => version.id)).toEqual(['draconia:v2', 'draconia:v3', 'draconia:v4']);
    }, isAssertion);
  });
});
