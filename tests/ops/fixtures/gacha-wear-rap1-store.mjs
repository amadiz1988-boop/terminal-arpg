// View ids are real small ids of the Web look index (so the CLI, which uses the real look API, resolves them).
// Tiny RAP1 store for the gacha audit check A tests: built with the repo's own writer (buildAppearance) from the small original binary
// fixture, then read back by the real reader (loadRap1Store -> readAppearance). Not client-derived. No env var, no external path.
import { buildAppearance, sha256 } from '../../../scripts/lib/ro-appearance-pack.mjs';
import { fixture } from '../../../scripts/lib/ro-appearance-contract-case.mjs';

export const HEAD_VIEWS = Object.freeze({ headTop: 1, headMid: 3, headBottom: 8 });
export const ROBE_VIEW = 1;
export const FIXTURE_JOBS = Object.freeze([{ id: 0, key: 'novice' }, { id: 7, key: 'knight' }]);
export const SEXES = Object.freeze(['male', 'female']);

/** omitHead: [[view, sex]...] and omitRobe: [[jobKey, sex]...] drop that entry from the store (to prove check A goes red). */
export function buildFixtureStore(out, { omitHead = [], omitRobe = [] } = {}) {
  const { spr, act } = fixture();
  const skipHead = new Set(omitHead.map(([view, sex]) => `${view}:${sex}`));
  const skipRobe = new Set(omitRobe.map(([job, sex]) => `${job}:${sex}`));
  const assets = [];
  for (const view of Object.values(HEAD_VIEWS)) for (const sex of SEXES) {
    if (!skipHead.has(`${view}:${sex}`)) assets.push({ kind: 'head', id: view, sex, key: `head:${view}:${sex}`, spr, act });
  }
  for (const { key: job } of FIXTURE_JOBS) for (const sex of SEXES) {
    if (!skipRobe.has(`${job}:${sex}`)) assets.push({ kind: 'robe', id: ROBE_VIEW, job, sex, key: `robe:${job}:${ROBE_VIEW}:${sex}`, jobSpr: spr, sharedSpr: null, act, topLayer: 0 });
  }
  const jobMap = Object.fromEntries(FIXTURE_JOBS.map((j) => [j.id, j.key]));
  const built = buildAppearance({ out, assets, client: sha256('gacha wear audit fixture store'), jobMap, hairMap: { 2: 5 } });
  if (!('rootRel' in built)) throw new Error('fixture store: expected an indexed generation');
  return built;
}
