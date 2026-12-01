// Lobby NPC registry: weekday rotation, pinning, fail-closed manifest handling, music off, shock on click.
// The stages themselves are replaced by recorders (film-stage has its own tests); fetch serves fake manifests.
import {readFileSync} from 'node:fs';
import {parse, type DefaultTreeAdapterTypes} from 'parse5';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {serveStaticContent} from '../../ops/ro-stack/dashboard/static-content.mjs';

const calls = vi.hoisted(() => ({film: [] as Array<[unknown, Record<string, unknown>]>, valkyrie: [] as unknown[][], alchemist: [] as unknown[][], kafra: [] as unknown[][], merchant: [] as unknown[][]}));
const stub = (name: string) => (...args: unknown[]) => {
  (calls as Record<string, unknown[][]>)[name].push(args);
  return {video: {pause() {}, removeAttribute() {}, load() {}, kafraShock() {}, merchantCleanup() {}}, shock: vi.fn(), dispose: vi.fn()};
};
vi.mock('../../ops/ro-stack/dashboard/film-stage.mjs', () => ({filmStage: (...args: [unknown, Record<string, unknown>]) => { calls.film.push(args); return {video: {}, shock: vi.fn(), dispose: vi.fn()}; }}));
vi.mock('../../ops/ro-stack/dashboard/valkyrie-film.mjs', async importOriginal => ({...(await importOriginal<object>()), valkyrieStage: stub('valkyrie')})); // the real film list (codes v1-v5), a stub stage
vi.mock('../../ops/ro-stack/dashboard/card-alchemist-film.mjs', async importOriginal => ({...(await importOriginal<object>()), cardAlchemistStage: stub('alchemist')}));
vi.mock('../../ops/ro-stack/dashboard/kafra-film.mjs', async importOriginal => ({...(await importOriginal<object>()), kafraFilm: stub('kafra')}));
vi.mock('../../ops/ro-stack/dashboard/krm-frozen-shared.mjs', () => ({merchantFilm: stub('merchant'), merchantCheer: vi.fn()}));

const NAMES = ['傲慢', '憤怒', '嫉妒', '貪婪', '色慾', '暴食', '怠惰'], IDS = ['pride', 'wrath', 'envy', 'greed', 'lust', 'gluttony', 'sloth'];
const GROUPS_WITHOUT_SINS = ['kafra', 'card-alchemist', 'valkyrie', 'merchant']; // the groups the menu offers when the sin manifest is unusable (the Kafra stub manifest has one film)
const NPC_VERSIONS = ['kafra:k1', 'card-alchemist', 'valkyrie:v1', 'valkyrie:v2', 'valkyrie:v3', 'valkyrie:v4', 'valkyrie:v5', 'merchant'];
type Group = {id: string; label: string; versions: Array<{id: string; label: string; poster?: string}>; groups?: Group[]; pending?: boolean; ready?: Promise<Group | null>};
const versionIds = (groups: Group[]) => groups.flatMap(group => group.versions.map(version => version.id));
const WEDNESDAY = new Date('2026-10-28T15:59:59Z'); // Taipei Wednesday 23:59:59 = weekday 3 = envy
type Sin = {weekday?: number; id?: string; name?: string; video?: string; poster?: string; idleFocus?: number[]; shockFocus?: number[]};
type Manifest = {weekdayTimezone?: string; timeline?: {greetFrom?: number; greetTo?: number; shockAt?: number | string; shockHit?: number; returnAt?: number}; sins: Sin[]};
const sinEntry = (i: number): Sin => ({weekday: i + 1, id: IDS[i], name: NAMES[i], video: `films/sin-${i + 1}-${IDS[i]}.mp4`, poster: `films/sin-${i + 1}-${IDS[i]}-poster.jpg`, idleFocus: [0.2 + i * 0.05, 0.5], shockFocus: [0.6, 0.45]});
const manifest = (patch: Partial<Manifest> = {}): Manifest => ({weekdayTimezone: 'Asia/Taipei', timeline: {greetFrom: 1.6, greetTo: 4.1, shockAt: 5, shockHit: 5.18, returnAt: 7.35}, sins: [0, 1, 2, 3, 4, 5, 6].map(sinEntry), ...patch});
const KAFRA = {defaultTheme: 'jensen', themes: [{id: 'jensen', kind: 'film', films: [{id: 'k1', file: 'k1.mp4', poster: 'k1.jpg'}]}]};
const SINS_URL = '/api/auction/assets/manifest.json';

// Read only HEAD metadata, just as a browser does; the default fixture goes through the
// real static HTML delivery, so its configuration must come from the server's injector.
const INDEX_HTML = '<!doctype html><html data-pets-enabled="false"><head><title>Lobby fixture</title></head><body></body></html>';
function servedIndexHtml() {
  let html = '';
  serveStaticContent('/', 'index.html', Buffer.from(INDEX_HTML), {
    writeHead() {}, end(body?: Buffer) { html = body?.toString() ?? ''; },
  }, {method: 'GET', headers: {}}, {'.html': 'text/html'}, {});
  return html;
}
function documentFixture(html: string) {
  const element = (name: string) => (node: DefaultTreeAdapterTypes.ChildNode): node is DefaultTreeAdapterTypes.Element => 'tagName' in node && node.tagName === name;
  const head = parse(html).childNodes.find(element('html'))?.childNodes.find(element('head'));
  const meta = head?.childNodes.filter(element('meta')).find(node => node.attrs.some(attr => attr.name === 'name' && attr.value === 'auction-asset-root'));
  return {querySelector(selector: string) {
    if (selector !== 'meta[name="auction-asset-root"]' || !meta) return null;
    return {content: meta.attrs.find(attr => attr.name === 'content')?.value ?? '', getAttribute: (name: string) => meta.attrs.find(attr => attr.name === name)?.value ?? null};
  }};
}

let served: Record<string, unknown>, fetches: string[];
type Handle = {shock: () => void; dispose: () => void};
type Show = {id: string; kind: string; label: string; mount: (scene: never) => Promise<Handle | null>};
const ALL = ['sins', 'kafra', 'card-alchemist', 'valkyrie', 'merchant'].map(id => ({id})); // every group the registry can build (the lobby lists only LOBBY_LIST)
type Registry = {LOBBY_LIST: Array<{id: string; versions?: string[]}>; pick: (id: string, options?: {now?: Date}) => Promise<Show | null>; listGroups: (list?: Array<{id: string}>, options?: {deferKafra?: boolean}) => Promise<Group[]>};
const registry = async () => { vi.resetModules(); return await import('../../ops/ro-stack/dashboard/lobby-npc-registry.mjs') as unknown as Registry; };
const scene = () => {
  const handlers: Record<string, Array<(e: unknown) => void>> = {};
  return {handlers, classList: {add() {}}, prepend() {}, addEventListener: (t: string, f: (e: unknown) => void) => (handlers[t] ??= []).push(f), removeEventListener: (t: string, f: (e: unknown) => void) => { handlers[t] = (handlers[t] ?? []).filter(h => h !== f); }};
};
beforeEach(() => {
  for (const list of Object.values(calls)) list.length = 0;
  served = {[SINS_URL]: manifest(), '/kafra-themes-manifest.json': KAFRA}; fetches = [];
  vi.stubGlobal('document', documentFixture(servedIndexHtml()));
  vi.stubGlobal('fetch', async (url: string) => { fetches.push(url); const body = served[url]; return body === undefined ? {ok: false, json: async () => null} : {ok: true, json: async () => structuredClone(body)}; });
});
afterEach(() => vi.unstubAllGlobals());

describe('server-provided auction asset configuration (r3f §3)', () => {
  it('static index delivery puts the unchanged asset route in HEAD before the registry loads', async () => {
    expect(document.querySelector('meta[name="auction-asset-root"]')?.getAttribute('content')).toBe('/api/auction/assets/');
    const {pick} = await registry();
    expect((await pick('rotate', {now: WEDNESDAY}))?.id).toBe('envy');
    expect(fetches.filter(url => url === SINS_URL)).toEqual([SINS_URL]);
  });

  it('uses a non-default configured root for the manifest, thumbnails and mounted video, never the old route', async () => {
    const root = '/fixture/sin-media/';
    vi.stubGlobal('document', documentFixture(INDEX_HTML.replace('</head>', `<meta name="auction-asset-root" content="${root}"></head>`)));
    // Keep the old manifest available: a hard-coded fallback must not silently pass.
    served[root + 'manifest.json'] = manifest();
    const {pick, listGroups} = await registry();
    const groups = await listGroups();
    expect(fetches).toContain(root + 'manifest.json');
    expect(fetches).not.toContain(SINS_URL);
    expect(groups[0].groups![0].versions.map(version => version.poster)).toEqual(IDS.map((id, i) => root + `films/sin-${i + 1}-${id}-poster.jpg`));
    const show = await pick('envy');
    expect(show?.id).toBe('envy');
    await show!.mount(scene() as never);
    expect(calls.film[0][1].film).toEqual({id: 'envy', src: root + 'films/sin-3-envy.mp4', poster: root + 'films/sin-3-envy-poster.jpg'});
  });

  it('missing configuration fails closed for sins without a URL fallback, while every other NPC still mounts', async () => {
    vi.stubGlobal('document', documentFixture(INDEX_HTML));
    const {pick, listGroups} = await registry();
    expect(await pick('rotate', {now: WEDNESDAY})).toBeNull();
    expect(await pick('pride')).toBeNull();
    expect((await listGroups(ALL)).map(group => group.id)).toEqual(GROUPS_WITHOUT_SINS);
    for (const id of ['kafra:k1', 'card-alchemist', 'valkyrie:v1', 'merchant']) {
      const show = await pick(id);
      expect(show, id).not.toBeNull();
      expect(await show!.mount(scene() as never), id).not.toBeNull();
    }
    expect(calls.film).toHaveLength(0);
    expect(calls.kafra).toHaveLength(1);
    expect(calls.alchemist).toHaveLength(1);
    expect(calls.valkyrie).toHaveLength(1);
    expect(calls.merchant).toHaveLength(1);
    expect(fetches).not.toContain(SINS_URL);
    expect(fetches.filter(url => url.endsWith('manifest.json'))).toEqual(['/kafra-themes-manifest.json']);
  });
});

describe('today rotation follows the manifest weekday zone', () => {
  // Taipei is UTC+8: 16:00Z is Taipei midnight, so the day changes exactly there.
  it.each([
    ['2026-11-01T15:59:59Z', 7], ['2026-11-01T16:00:00Z', 1], ['2026-10-28T15:59:59Z', 3], ['2026-10-28T16:00:00Z', 4], ['2026-10-31T16:00:00Z', 7],
  ])('%s is weekday %i in Taipei', async (instant, weekday) => {
    const {pick} = await registry();
    const today = await pick('rotate', {now: new Date(instant)});
    expect(today?.id).toBe(IDS[weekday - 1]);
    expect(today?.label).toBe(NAMES[weekday - 1]);
  });

  it('uses the zone written in the manifest, not a hard-coded one', async () => {
    served[SINS_URL] = manifest({weekdayTimezone: 'America/Los_Angeles'});
    const {pick} = await registry();
    // 2026-11-01T16:00Z is Sunday 08:00 in Los Angeles (DST ended that morning) but Monday in Taipei.
    expect((await pick('rotate', {now: new Date('2026-11-01T16:00:00Z')}))?.id).toBe('sloth');
  });
});

describe('pinning and the list', () => {
  it('pick(id) returns that showcase whatever the day; unknown ids give null', async () => {
    const {pick} = await registry();
    expect((await pick('greed', {now: new Date('2026-11-01T16:00:00Z')}))?.label).toBe('貪婪');
    expect((await pick('valkyrie:v1'))?.kind).toBe('npc');
    expect(await pick('refine-brothers')).toBeNull();
    expect(await pick('heimdall')).toBeNull();
    expect(await pick('nope')).toBeNull();
  });

  it('lists the groups in menu order: the seven sins in weekday order, Kafra, 五疼遊戲, the valkyries, 川普; there is no 今日輪替 row', async () => {
    const {listGroups} = await registry();
    const groups = await listGroups(ALL);
    expect(groups.map(group => group.id)).toEqual(['sins', ...GROUPS_WITHOUT_SINS]);
    expect(groups.map(group => group.label)).toEqual(['七大罪', '卡普拉', '五疼遊戲', '女武神', '川普']);
    expect(groups[0].versions.map(version => version.id)).toEqual(IDS);
    expect(groups[0].versions.map(version => version.label)).toEqual(NAMES);
    expect(versionIds(groups)).toEqual([...IDS, ...NPC_VERSIONS]);
    expect(versionIds(groups)).not.toContain('rotate');
  });

  it('the lobby lists the approved category folders without Kafra (user 11/05); missing Draconia and culture assets leave their groups out; other shows keep their ids', async () => {
    const {LOBBY_LIST, listGroups, pick} = await registry();
    expect(LOBBY_LIST).toEqual([{id: 'draconia', versions: ['draconia:v2', 'draconia:v3', 'draconia:v4']}, {id: 'dracolina'}, {id: 'guardians'}]);
    const groups = await listGroups();
    expect(groups.map(group => group.id)).toEqual(['guardians']);
    expect(groups[0].groups!.map(group => group.id)).toEqual(['sins']);
    expect(versionIds(await listGroups())).toEqual(IDS);
    for (const id of ['kafra:k1', 'card-alchemist', 'valkyrie:v1', 'merchant']) expect(await pick(id), id).not.toBeNull(); // original pick ids remain playable
    expect(await pick('draconia:v2')).toBeNull();
  });

  it('a list can narrow a group to the versions it names', async () => {
    const {listGroups} = await registry();
    const groups = await listGroups([{id: 'valkyrie', versions: ['valkyrie:v2', 'valkyrie:v4']} as never]);
    expect(groups.map(group => group.versions.map(version => version.id))).toEqual([['valkyrie:v2', 'valkyrie:v4']]);
  });

  it.each([
    {films: [null]}, {films: [{}]}, {films: [{id: 'k1', file: 'k1.mp4'}]},
    {films: [{id: 'k1', file: '../bad.mp4', poster: 'k1.jpg'}]},
    {films: [null, ...KAFRA.themes[0].films]},
  ])('a malformed Kafra film fails closed without blocking the other guardian categories: %j', async ({films}) => {
    served['/kafra-themes-manifest.json'] = {defaultTheme: 'jensen', themes: [{id: 'jensen', kind: 'film', films}]};
    const {LOBBY_LIST, listGroups, pick} = await registry();
    const groups = await listGroups([...LOBBY_LIST, {id: 'kafra'}]);
    expect(groups.map(group => group.id)).toEqual(['guardians']);
    expect(groups[0].groups!.map(group => group.id)).toEqual(['sins']);
    expect(versionIds(groups)).toEqual(IDS);
    expect(await pick('kafra:k1')).toBeNull();
    expect((await pick('pride'))?.id).toBe('pride');
  });

  it('deferred Kafra metadata exposes its own readiness without blocking the other validated versions', async () => {
    const originalFetch = globalThis.fetch;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    vi.stubGlobal('fetch', async (url: string) => {
      if (url === '/kafra-themes-manifest.json') await held;
      return originalFetch(url);
    });
    try {
      const {LOBBY_LIST, listGroups, pick} = await registry();
      const groups = await listGroups([...LOBBY_LIST, {id: 'kafra'}], {deferKafra: true});
      expect(groups[1].pending).toBe(true);
      expect(versionIds(groups)).toEqual(IDS);
      expect((await pick('pride'))?.id).toBe('pride');
      const waiting = groups.find(group => group.id === 'kafra')!;
      expect(waiting.pending).toBe(true);
      expect(waiting.versions).toEqual([]);
      release();
      expect((await waiting.ready)?.versions.map(version => version.id)).toEqual(['kafra:k1']);
      expect(versionIds(await listGroups())).toEqual(IDS);
    } finally { release(); }
  });

  it('standalone folders resolve while the optional layout is still pending (no layout barrier outside guardians and cultures)', async () => {
    const originalFetch = globalThis.fetch;
    let release!: () => void, layoutAsked = false;
    const held = new Promise<void>(resolve => { release = resolve; });
    vi.stubGlobal('fetch', async (url: string) => {
      if (url === '/lobby-showcase-layout.json') { layoutAsked = true; await held; }
      return originalFetch(url);
    });
    try {
      const {listGroups} = await registry();
      for (const id of ['valkyrie', 'merchant', 'card-alchemist']) {
        const groups = await listGroups([{id} as never]);
        expect(groups.map(group => group.id), id).toEqual([id]);
      }
      expect(layoutAsked).toBe(false);
    } finally { release(); }
  });

  it('narrowing a parent filters its single descendant folder and the aggregated random versions', async () => {
    const {listGroups} = await registry();
    const groups = await listGroups([{id: 'guardians', versions: ['wrath', 'kafra:k1']} as never]);
    expect(versionIds(groups)).toEqual(['wrath']);
    expect(groups[0].groups!.map(group => [group.id, group.versions.map(version => version.id)])).toEqual([['sins', ['wrath']]]);
    const narrowed = await listGroups([{id: 'guardians', versions: ['wrath']} as never]);
    expect(narrowed[0].groups!.map(group => group.id)).toEqual(['sins']);
    expect(await listGroups([{id: 'guardians', versions: ['missing']} as never])).toEqual([]);
  });

  it('versions without a name of their own are labelled by their code (the manifest id), never an invented name; each has a poster for the thumbnail', async () => {
    served['/kafra-themes-manifest.json'] = {defaultTheme: 'jensen', webRoot: '/assets/ui-themes/kafra', themes: [{id: 'jensen', kind: 'film', films: [{id: 'k01', label: 'x', file: 'a.mp4', poster: 'a.jpg'}, {id: 'k02', label: 'y', file: 'b.mp4', poster: 'b.jpg'}]}]};
    const {listGroups} = await registry();
    const groups = await listGroups(ALL), by = (id: string) => groups.find(group => group.id === id)!;
    expect(by('kafra').versions.map(version => [version.id, version.label])).toEqual([['kafra:k01', 'k01'], ['kafra:k02', 'k02']]);
    expect(by('kafra').versions.map(version => version.poster)).toEqual(['/assets/ui-themes/kafra/jensen/a.jpg', '/assets/ui-themes/kafra/jensen/b.jpg']);
    expect(by('valkyrie').versions.map(version => version.label)).toEqual(['v1', 'v2', 'v3', 'v4', 'v5']);
    expect(by('valkyrie').versions.every(version => /^\/assets\/ui-themes\/valkyrie\/valkyrie-v\d-poster\./.test(version.poster ?? ''))).toBe(true);
    expect(by('sins').versions.map(version => version.poster)).toEqual(IDS.map((id, i) => `/api/auction/assets/films/sin-${i + 1}-${id}-poster.jpg`));
    expect(by('card-alchemist').versions).toHaveLength(1);
    expect(by('merchant').versions).toHaveLength(1);
  });

  it('reads the sin manifest once per page life, however many calls', async () => {
    const {listGroups, pick} = await registry();
    await listGroups(); await pick('rotate'); await pick('pride'); await listGroups();
    expect(fetches.filter(url => url === SINS_URL)).toHaveLength(1);
  });

  it('a failed read is not kept: the next call tries again', async () => {
    delete served[SINS_URL];
    const {listGroups} = await registry();
    expect((await listGroups(ALL)).map(group => group.id)).toEqual(GROUPS_WITHOUT_SINS);
    served[SINS_URL] = manifest();
    expect((await listGroups(ALL))[0].id).toBe('sins');
  });
});

describe('fail closed on a damaged manifest', () => {
  const broken = (label: string, patch: (m: Manifest) => void) => [label, patch] as const;
  it.each([
    broken('no video', m => delete m.sins[2].video), broken('no poster', m => delete m.sins[2].poster),
    broken('video climbs out of the asset root', m => { m.sins[2].video = '../secret.mp4'; }),
    broken('absolute video url', m => { m.sins[2].video = 'https://evil.example/x.mp4'; }),
    broken('no idleFocus', m => delete m.sins[2].idleFocus), broken('no shockFocus', m => delete m.sins[2].shockFocus),
    broken('focus outside 0..1', m => { m.sins[2].shockFocus = [1.5, 0.5]; }), broken('focus not a pair', m => { m.sins[2].idleFocus = [0.5]; }),
    broken('no name', m => delete m.sins[2].name), broken('weekday missing', m => delete m.sins[2].weekday),
    broken('weekday duplicated', m => { m.sins[3].weekday = 3; }),
  ])('%s: that sin is gone and its day shows nothing (no stand-in), the others stay', async (_label, patch) => {
    const m = manifest(); patch(m); served[SINS_URL] = m;
    const {pick, listGroups} = await registry();
    expect(await pick('rotate', {now: WEDNESDAY})).toBeNull();
    const ids = versionIds(await listGroups());
    expect(ids).not.toContain('envy');
    expect(ids).toContain('pride');
    expect(ids).toContain('sloth');
  });

  it.each([
    broken('no timeline', m => delete m.timeline), broken('shockAt missing', m => delete m.timeline!.shockAt),
    broken('returnAt before shockHit', m => { m.timeline!.returnAt = 5; }), broken('timeline value is a string', m => { m.timeline!.shockAt = '5'; }),
    broken('no weekdayTimezone', m => delete m.weekdayTimezone), broken('unknown time zone', m => { m.weekdayTimezone = 'Mars/Base'; }),
    broken('sins is not a list', m => { m.sins = {} as never; }),
  ])('%s: no sin at all, no 七大罪 group, rotate is null', async (_label, patch) => {
    const m = manifest(); patch(m); served[SINS_URL] = m;
    const {pick, listGroups} = await registry();
    expect(await pick('rotate', {now: WEDNESDAY})).toBeNull();
    expect(await pick('pride')).toBeNull();
    expect((await listGroups(ALL)).map(group => group.id)).toEqual(GROUPS_WITHOUT_SINS);
  });
});

describe('subject (the character the lobby holds in the middle; our layout file, the manifest is never edited)', () => {
  const LAYOUT_URL = '/lobby-showcase-layout.json';
  type Segment = {face?: number[]; box?: number[]};   // the box is in the file for later; the registry hands on the face centre only
  type Layout = {sins: Record<string, {idle?: Segment; shock?: Segment}>};
  const idle = {face: [0.5, 0.25, 0.75, 0.5], box: [0.4, 0.05, 0.8, 1]}, shock = {face: [0.25, 0.25, 0.5, 0.75], box: [0.2, 0.2, 0.65, 1]}, only = (s: Segment) => ({point: [(s.face![0] + s.face![2]) / 2, (s.face![1] + s.face![3]) / 2]});
  const layout = (): Layout => ({sins: Object.fromEntries(IDS.map(id => [id, {idle: structuredClone(idle), shock: structuredClone(shock)}]))});
  it('hands the face centres of the layout to filmStage as focusMode subject (no box, no chrome list: the frame is always cover), and keeps the manifest focus as the camera pivot', async () => {
    const m = manifest(); served[SINS_URL] = m; served[LAYOUT_URL] = layout();
    const {pick} = await registry();
    await (await pick('lust'))!.mount(scene() as never);
    const [, opts] = calls.film[0];
    expect(opts).toMatchObject({focusMode: 'subject', focus: {idle: m.sins[4].idleFocus, shock: m.sins[4].shockFocus}, subject: {idle: only(idle), shock: only(shock)}});
    expect(opts).not.toHaveProperty('avoid');
  });
  it("the manifest's own subject-looking fields are ignored: only the layout counts", async () => {
    const m = manifest({sins: [0, 1, 2, 3, 4, 5, 6].map(i => ({...sinEntry(i), idleSubject: [0.1, 0.1], idleSubjectBox: [0, 0, 0.2, 0.2], shockSubject: [0.1, 0.1], shockSubjectBox: [0, 0, 0.2, 0.2]} as Sin))});
    served[SINS_URL] = m; served[LAYOUT_URL] = layout();
    const {pick} = await registry();
    await (await pick('lust'))!.mount(scene() as never);
    expect(calls.film[0][1].subject).toEqual({idle: only(idle), shock: only(shock)});
  });
  it.each([['no layout file', () => { delete served[LAYOUT_URL]; }], ['a layout without this sin', () => { delete (served[LAYOUT_URL] as Layout).sins.lust; }]])('%s: the sin still plays on the focus alone', async (_label, patch) => {
    served[LAYOUT_URL] = layout(); patch();
    const {pick} = await registry();
    await (await pick('lust'))!.mount(scene() as never);
    expect(calls.film[0][1].subject).toBeUndefined();
    expect(calls.film[0][1].focus).toBeDefined();
  });
  it.each([
    ['one segment missing', (s: Layout['sins'][string]) => { delete s.shock; }], ['a face outside 0..1', (s: Layout['sins'][string]) => { s.idle!.face = [0.5, 0.3, 1.2, 0.6]; }],
    ['a face that is not four numbers', (s: Layout['sins'][string]) => { s.shock!.face = [0.5, 0.3, 0.6]; }],
    ['a face turned inside out', (s: Layout['sins'][string]) => { s.shock!.face = [0.6, 0.3, 0.5, 0.6]; }],
    ['the old body point and no face', (s: Layout['sins'][string]) => { delete s.idle!.face; (s.idle as Record<string, unknown>).point = [0.6, 0.3]; }],
  ])('%s: that sin is dropped, never half-framed', async (_label, patch) => {
    const l = layout(); patch(l.sins.envy); served[LAYOUT_URL] = l;
    const {pick, listGroups} = await registry();
    expect(await pick('rotate', {now: WEDNESDAY})).toBeNull();
    expect(versionIds(await listGroups())).toContain('pride');
  });
});

describe('shockCutout (the transparent shock frame laid over the UI; in our layout file, the manifest is never edited)', () => {
  const LAYOUT_URL = '/lobby-showcase-layout.json';
  const layoutWith = (cutout: unknown) => ({sins: Object.fromEntries(IDS.map(id => [id, {idle: {face: [0.59, 0.29, 0.61, 0.31]}, shock: {face: [0.54, 0.39, 0.56, 0.41]}, ...(id === 'lust' ? {shockCutout: cutout} : {})}]))});
  const cutoutOf = async () => { const {pick} = await registry(); await (await pick('lust'))!.mount(scene() as never); return calls.film[0][1].cutout; };
  it('hands the layout path to filmStage under the asset root', async () => {
    served[SINS_URL] = manifest(); served[LAYOUT_URL] = layoutWith('frames/lust-shock-cutout.png');
    expect(await cutoutOf()).toEqual({src: '/api/auction/assets/frames/lust-shock-cutout.png'});
  });
  it("ignores a manifest shockCutout: only the layout counts", async () => {
    served[SINS_URL] = manifest({sins: [0, 1, 2, 3, 4, 5, 6].map(i => ({...sinEntry(i), shockCutout: 'frames/x.png'} as Sin))}); served[LAYOUT_URL] = layoutWith(undefined);
    expect(await cutoutOf()).toBeUndefined();
  });
  it.each([['a path that climbs out', '../secret.png'], ['not a string', 7], ['an absolute path', '/etc/passwd']])('%s: no cutout, the sin still mounts', async (_label, bad) => {
    served[SINS_URL] = manifest(); served[LAYOUT_URL] = layoutWith(bad);
    expect(await cutoutOf()).toBeUndefined();
    expect(calls.film[0][1].focus).toBeDefined();
  });
});

describe('the shipped layout file', () => {
  const read = (path: string) => JSON.parse(readFileSync(new URL('../../' + path, import.meta.url), 'utf8'));
  const shipped = read('ops/ro-stack/dashboard/lobby-showcase-layout.json'), record = read('docs/project-control/world-tree-auction-v1-private-assets.json');
  it('was measured against the manifest the private asset record holds (a new manifest means measure again)', () => {
    expect(shipped.manifestSha256).toBe(record.manifestSha256);
    expect(record.files.find((f: {path: string}) => f.path === 'manifest.json').sha256).toBe(shipped.manifestSha256);
  });
  it('gives each of the seven sins its own cutout: a safe relative path, frames/<id>-shock-cutout*.png', () => {
    const SAFE_PATH = /^(?!.*\.\.)[A-Za-z0-9_][A-Za-z0-9_./-]*$/;
    for (const id of IDS) {
      const path = shipped.sins[id].shockCutout;
      expect(typeof path, id).toBe('string');
      expect(SAFE_PATH.test(path), id).toBe(true);
      expect(path, id).toMatch(new RegExp('^frames/' + id + '-shock-cutout[A-Za-z0-9_-]*\\.png$'));
    }
    expect(shipped.sins.pride.shockCutout).toBe('frames/pride-shock-cutout-v3.png');   // SAM-gated redo; v1 / v2 files stay untouched
  });
  it('has a valid idle and shock face and box (and no second copy of the point) for each of the seven sins, and nothing else', () => {
    expect(Object.keys(shipped.sins)).toEqual(IDS);
    for (const id of IDS) for (const seg of ['idle', 'shock']) {
      const {face, box, ...rest} = shipped.sins[id][seg];
      expect(Object.keys(rest)).toEqual([]);
      expect(face).toHaveLength(4); expect(box).toHaveLength(4);
      for (const v of [...face, ...box]) expect(v >= 0 && v <= 1).toBe(true);
      expect(face[0] < face[2] && face[1] < face[3]).toBe(true);
      const [cx, cy] = [(face[0] + face[2]) / 2, (face[1] + face[3]) / 2];
      expect(box[0] < cx && cx < box[2] && box[1] < cy && cy < box[3]).toBe(true);
    }
  });
});

describe('mounting', () => {
  it('a sin mounts filmStage from the manifest values: ambient full-loop, music off, focus and timeline from the manifest', async () => {
    const m = manifest({timeline: {shockAt: 4.5, shockHit: 4.7, returnAt: 6.9}}); served[SINS_URL] = m;
    const {pick} = await registry();
    await (await pick('lust'))!.mount(scene() as never);
    const [, opts] = calls.film[0];
    expect(opts).toMatchObject({ambient: 'full-loop', music: false, timing: {shockAt: 4.5, hitAt: 4.7, shockEnd: 6.9}, focus: {idle: m.sins[4].idleFocus, shock: m.sins[4].shockFocus}});
    expect(opts.film).toEqual({id: 'lust', src: '/api/auction/assets/films/sin-5-lust.mp4', poster: '/api/auction/assets/films/sin-5-lust-poster.jpg'});
    expect(opts.bgm).toBeUndefined();
  });

  it('every NPC mounts on its existing stage with music off', async () => {
    const {pick} = await registry();
    for (const id of ['kafra:k1', 'card-alchemist', 'valkyrie:v1', 'merchant']) await (await pick(id))!.mount(scene() as never);
    expect(calls.kafra[0][2]).toEqual({music: false, shockPolicy: expect.any(Function)});
    expect(calls.alchemist[0][1]).toEqual({music: false, shockPolicy: expect.any(Function)});
    expect(calls.valkyrie[0][1]).toEqual({music: false, shockPolicy: expect.any(Function), pick: expect.objectContaining({id: 'v1'})}); // the version asked for, not a random one
    expect(calls.merchant[0][0]).toEqual({music: false, shockPolicy: expect.any(Function)});
  });

  it('kafra with no usable film theme mounts nothing', async () => {
    served['/kafra-themes-manifest.json'] = {defaultTheme: 'x', themes: []};
    const {pick} = await registry();
    expect(await pick('kafra:k1')).toBeNull(); // not a version any more
    expect(calls.kafra).toHaveLength(0);
  });

  it('a click on the stage shocks at once; a click on a control does not; dispose unhooks and disposes the stage', async () => {
    const {pick} = await registry();
    const target = scene(), handle = (await (await pick('valkyrie:v1'))!.mount(target as never))!;
    const click = target.handlers.click[0];
    click({target: {closest: () => null}});
    expect(handle.shock).toHaveBeenCalledTimes(1);
    click({target: {closest: () => ({})}});
    expect(handle.shock).toHaveBeenCalledTimes(1);
    handle.dispose();
    expect(target.handlers.click).toHaveLength(0);
  });
});
