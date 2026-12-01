// Draconia v4 / Dracolina shock cutout (the transparent break-out frame film-stage lays over the UI at shock): the layout hands it to the film, a missing one leaves the film as it was.
// film-stage is replaced by a recorder (tests/ops/lobby-stage.test.ts and draconia-breakout.test.ts run the real overlay); fetch serves the manifest and the real layout.
import {readFileSync} from 'node:fs';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const calls = vi.hoisted(() => ({film: [] as Array<[unknown, Record<string, unknown>]>}));
vi.mock('../../ops/ro-stack/dashboard/film-stage.mjs', () => ({filmStage: (...args: [unknown, Record<string, unknown>]) => { calls.film.push(args); return {video: {}, shock: vi.fn(), react: vi.fn(() => false), dispose: vi.fn()}; }}));

const DASHBOARD = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
const ROOT = '/api/auction/assets/', NPC_URL = ROOT + 'npcs/draconia-manifest.json', R4_URL = ROOT + 'npcs/draconia-manifest-r4.json', SINS_URL = ROOT + 'manifest.json', LAYOUT_URL = '/lobby-showcase-layout.json';
type Layout = {npcs: Record<string, {shockCutout?: unknown}>};
const REAL_LAYOUT = JSON.parse(readFileSync(new URL('lobby-showcase-layout.json', DASHBOARD), 'utf8')) as Layout;
const RECORD = JSON.parse(readFileSync(new URL('../../docs/project-control/world-tree-auction-v1-private-assets.json', import.meta.url), 'utf8')) as {files: Array<{path: string}>};
const TL = {shockAt: 5, shockHit: 5.18, returnAt: 7.35};
const npc = (id: string, dir: string) => ({id, name: id.startsWith('dracolina') ? 'Dracolina' : 'Draconia', video: `npcs/${dir}/anim.mp4`, poster: `npcs/${dir}/poster.jpg`, timeline: TL, idleFocus: [0.5, 0.42], shockFocus: [0.5, 0.4]});
let layout: Layout;
beforeEach(() => {
  calls.film.length = 0; layout = structuredClone(REAL_LAYOUT);
  const served: Record<string, unknown> = {[NPC_URL]: {npcs: [npc('draconia:v2', 'makeup-v2'), npc('draconia:v3', 'makeup-v3')]}, [R4_URL]: {npcs: [npc('draconia:v4', 'makeup-v4'), npc('dracolina:v1', 'dracolina')]}, [SINS_URL]: {weekdayTimezone: 'Asia/Taipei', timeline: TL, sins: []}};
  vi.stubGlobal('document', {querySelector: () => ({content: ROOT})});
  vi.stubGlobal('fetch', async (url: string) => { const body = url === LAYOUT_URL ? layout : served[url]; return body === undefined ? {ok: false, json: async () => null} : {ok: true, json: async () => structuredClone(body)}; });
});
afterEach(() => vi.unstubAllGlobals());

const scene = () => ({classList: {add() {}}, prepend() {}, addEventListener() {}, removeEventListener() {}});
async function mountOptions(id: string) {
  vi.resetModules();
  const {pick} = await import('../../ops/ro-stack/dashboard/lobby-npc-registry.mjs') as unknown as {pick: (id: string) => Promise<{mount: (scene: unknown) => Promise<unknown>} | null>};
  const show = await pick(id); expect(show, id).not.toBeNull(); await show!.mount(scene());
  return calls.film.at(-1)![1];
}

describe.each([['draconia:v4', 'npcs/makeup-v4/shock-cutout.png'], ['dracolina:v1', 'npcs/dracolina/shock-cutout.png']])('%s shock cutout', (id, path) => {
  it('the film gets the layout cutout under the asset root, and that file is in the private asset record', async () => {
    expect((await mountOptions(id)).cutout).toEqual({src: ROOT + path});
    expect(RECORD.files.some(row => row.path === path)).toBe(true);
  });
  it('without a layout shockCutout the film mounts as before: no cutout, same focus and timing', async () => {
    const withCutout = await mountOptions(id);
    delete layout.npcs[id].shockCutout; calls.film.length = 0;
    const without = await mountOptions(id);
    expect(without.cutout).toBeUndefined();
    expect({...withCutout, cutout: undefined}).toEqual({...without, cutout: undefined});
  });
  it.each([['a climbing path', '../secret.png'], ['an absolute path', '/etc/passwd'], ['not a string', 7]])('%s: no cutout, the film still mounts', async (_label, bad) => {
    layout.npcs[id].shockCutout = bad;
    const options = await mountOptions(id);
    expect(options.cutout).toBeUndefined(); expect(options.focus).toBeDefined();
  });
});
