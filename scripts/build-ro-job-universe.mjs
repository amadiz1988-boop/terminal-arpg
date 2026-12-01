// World Tree open subset of player job identities for the A0 appearance store (jobMap source). Not the completeness reference:
// every Native-pushable look value (all e_job ids, weapon/shield views, ...) is scripts/data/look-universe.json (build-look-universe.mjs).
// Player job identity universe for the A0 appearance store (jobMap source). Derived, never hand-listed:
// Native World Tree rules (open jobs), the retired academy route (legacy first jobs still on old characters),
// rAthena riding bodies (status_set_viewdata) and the Web consumer's body keys. --check verifies the committed file.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const UNIVERSE_PATH = join(repo, 'scripts/data/ro-player-job-universe.json');
const RESOLVER = 'ops/ro-stack/dashboard/ro-asset-resolver.js';
const NATIVE = {
  enum: 'src/common/mmo.hpp', rules: 'conf/world_tree_job_change.json', runtime: 'src/map/world_tree_job_change_runtime.hpp',
  academy: 'npc/custom/terminal_academy_job_change.txt', riding: 'src/map/status.cpp',
};
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const lineOf = (text, index) => text.slice(0, index).split('\n').length;

export function parseJobEnum(text) {
  const body = /enum e_job \{([\s\S]*?)\n\};/.exec(text);
  if (!body) throw Error('e_job enum not found');
  const ids = new Map(); let next = 0;
  for (const m of body[1].matchAll(/^\s*(JOB_\w+)(?:\s*=\s*(\d+))?\s*,/gm)) {
    if (m[2] !== undefined) next = Number(m[2]);
    if (!ids.has(m[1])) ids.set(m[1], next);
    next++;
  }
  return ids;
}

// rAthena pc_mapid2jobid(MAPID_BARDDANCER, sex) yields Bard for male and Dancer for female.
const SEX_BRANCH = { JOB_BARD: ['JOB_DANCER', 'male', 'female'], JOB_DANCER: ['JOB_BARD', 'female', 'male'] };

export function deriveUniverse(native, resolverText) {
  const ids = parseJobEnum(native.enum);
  const constOf = id => [...ids].find(([, v]) => v === id)?.[0];
  const jobs = new Map();
  const add = (id, row) => {
    const name = constOf(id); if (!name) throw Error(`Unknown job id ${id}`);
    const prior = jobs.get(id);
    jobs.set(id, prior ? { ...prior, evidence: [...prior.evidence, ...row.evidence] } : { id, const: name, sexes: ['male', 'female'], ...row });
  };
  const rules = JSON.parse(native.rules).rules, at = [...native.rules.matchAll(/"currentJob":/g)].map(m => m.index);
  if (at.length !== rules.length) throw Error('World Tree rule layout changed');
  rules.forEach((rule, i) => { for (const id of [rule.currentJob, rule.nextJob])
    add(id, { kind: 'base', status: 'open', evidence: [`${NATIVE.rules}:${lineOf(native.rules, at[i])}`] }); });
  if (!/pc_mapid2jobid\(map_job, sd\.status\.sex\)/.test(native.runtime)) throw Error('World Tree sex branch rule changed');
  for (const job of Array.from(jobs.values())) { // copied: add() inserts the other branch
    const branch = SEX_BRANCH[job.const]; if (!branch) continue;
    const other = ids.get(branch[0]);
    job.sexes = [branch[1]];
    add(other, { kind: 'base', status: 'open', evidence: [`${NATIVE.runtime}:${lineOf(native.runtime, native.runtime.indexOf('pc_mapid2jobid'))}`] });
    jobs.get(other).sexes = [branch[2]];
  }
  for (const m of native.academy.matchAll(/\.@job = (Job_\w+);/g)) {
    const name = 'JOB_' + m[1].slice(4).toUpperCase(), id = ids.get(name);
    if (id === undefined) throw Error(`Academy job ${m[1]} not in e_job`);
    if (!jobs.has(id)) add(id, { kind: 'base', status: 'legacy', evidence: [`${NATIVE.academy}:${lineOf(native.academy, m.index)}`] });
  }
  for (const m of native.riding.matchAll(/case (JOB_\w+):\s*\n\s*class_ = (JOB_\w+);/g)) {
    const base = ids.get(m[1]);
    if (!jobs.has(base) || jobs.get(base).kind !== 'base') continue;
    add(ids.get(m[2]), { kind: 'normal-mount', status: 'mount', baseId: base, sexes: jobs.get(base).sexes,
      evidence: [`${NATIVE.riding}:${lineOf(native.riding, m.index)}`] });
  }
  // #468 stores body keys in frozen jobBodyKeys. A literal `const jobs = { ... }` remains valid input.
  const table = /const jobBodyKeys = Object\.freeze\(\{([\s\S]*?)\}\)/.exec(resolverText)
    ?? /const jobs = \{([\s\S]*?)\};/.exec(resolverText);
  if (!table) throw Error('Web body key table not found');
  const keys = new Map([...table[1].matchAll(/(\d+): '([a-z]+)'/g)].map(m => [Number(m[1]), m[2]]));
  const tableLine = lineOf(resolverText, table.index);
  const rows = [...jobs.values()].sort((a, b) => a.id - b.id).map(job => {
    const baseKey = keys.get(job.kind === 'base' ? job.id : job.baseId);
    if (!baseKey) throw Error(`Web body key missing for job ${job.id}`);
    return { ...job, key: job.kind === 'base' ? baseKey : `${baseKey}:${job.kind}`, evidence: [...new Set(job.evidence)].sort((a, b) => a.localeCompare(b, 'en')).concat(`${RESOLVER}:${tableLine}`) };
  });
  if (new Set(rows.map(r => r.key)).size !== rows.length) throw Error('Duplicate job key');
  // Web keys whose id is not a player body (e.g. a mounted id keyed as a base job) are reported, not used.
  const ignoredWebIds = [...keys].filter(([id, key]) => !jobs.has(id) || rows.find(r => r.id === id).key !== key).map(([id, key]) => ({ id, key }));
  return { rows, ignoredWebIds };
}

export function buildUniverse(nativeRoot, commit) {
  const native = Object.fromEntries(Object.entries(NATIVE).map(([k, p]) => [k, readFileSync(join(nativeRoot, p), 'utf8').replaceAll('\r\n', '\n')]));
  const resolverText = readFileSync(join(repo, RESOLVER), 'utf8').replaceAll('\r\n', '\n');
  const { rows, ignoredWebIds } = deriveUniverse(native, resolverText);
  return { schema: 'ro-player-job-universe-v1',
    sources: { native: { commit, files: Object.fromEntries(Object.entries(NATIVE).map(([k, p]) => [p, sha256(native[k])])) },
      web: { [RESOLVER]: sha256(resolverText) } },
    rule: 'open = World Tree rules (current/next, sex branch via pc_mapid2jobid); legacy = retired academy first-job targets; mount = rAthena status_set_viewdata riding body of a listed base job; key = Web body key',
    ignoredWebIds, jobs: rows };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map(s => s.trim().split(/\s+(.*)/s)));
  if (!args.native || !args.commit) throw Error('--native <rathena root> --commit <sha> required');
  const text = JSON.stringify(buildUniverse(resolve(args.native), args.commit), null, 2) + '\n';
  if ('check' in args) {
    if (readFileSync(UNIVERSE_PATH, 'utf8').replaceAll('\r\n', '\n') !== text) { console.error('ro-player-job-universe.json is stale'); process.exit(1); }
    console.log('ro-player-job-universe.json up to date');
  } else { writeFileSync(UNIVERSE_PATH, text); console.log(`wrote ${UNIVERSE_PATH}`); }
}
