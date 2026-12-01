// A0 job extension (G8L-211 a0-trans-jobs): add jobMap entries and legacy RAP jobsex shards for jobs the deployed root has
// no body for (rebirth / third / expanded classes) WITHOUT rebuilding or touching the deployed store.
// The shard/object bytes come from the same code that built the deployed store (`build-ro-appearance.mjs --shard js:<key>-<sex>`);
// this module only merges them into the existing root, append-only: every old file stays byte-identical, only new files and the new root land in `out`.
import { readFileSync, readdirSync, statSync, existsSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import { join, dirname, resolve, sep } from 'node:path';
import { sha256 } from './ro-appearance-pack.mjs';
import { jobKey } from './ro-appearance-inventory.mjs';
import { references } from './ro-appearance-shards.mjs';
import { readAppearance } from './ro-appearance-consumer.mjs';
import { validateAppearanceRoot } from '../../ops/ro-stack/dashboard/appearance-pack.mjs';

const MAX_FILES = 80000, MAX_BYTES = 1024 ** 3, OBJ_MAX = 524288, SHARD_MAX = 8192, ROOT_MAX = 16384;
const check = (ok, message) => { if (!ok) throw new Error(`Appearance job extension: ${message}`); };
const encode = bytes => brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Which job-table ids need a jobMap entry, and which body keys the root has no jobsex shard for.
 * Mount ids are not built: A0 has no riding entry, the resolver falls back to the lineage job (job-table `base`). */
export function planJobExtension({ jobs, baseJobMap }) {
  const have = new Set(Object.values(baseJobMap)), jobMap = {}, keys = new Map(), mounts = [];
  for (const job of jobs) {
    if (Object.hasOwn(baseJobMap, job.id)) continue;
    if (job.kind === 'mount') { mounts.push(job.id); continue; }
    const key = jobKey(job.key); jobMap[job.id] = key;
    if (!have.has(key)) keys.set(key, [...(keys.get(key) ?? []), job.id]);
  }
  return { jobMap, keys, mounts };
}

/** Every body key the plan needs must have been built, no more and no fewer. */
export function checkPartsMatchPlan(plan, parts) {
  const built = new Set(Object.keys(parts.jobsex).map(k => k.replace(/-(male|female)$/, '')));
  const gaps = [...plan.keys.keys()].filter(k => !built.has(k)), extra = [...built].filter(k => !plan.keys.has(k));
  check(!gaps.length && !extra.length, `legacy parts do not match the plan: missing ${gaps.join()} extra ${extra.join()}`);
}

/** Per-family checkpoints of `build-ro-appearance.mjs --shard js:<key>-<sex>` -> already-encoded jobsex shards + objects. */
export function legacyParts({ checkpoints, store }) {
  const files = new Map(), jobsex = {}, clients = new Set(), missing = [];
  for (const name of readdirSync(checkpoints).filter(f => f.endsWith('.json')).sort(byName)) {
    const part = JSON.parse(readFileSync(join(checkpoints, name), 'utf8')); clients.add(part.client); missing.push(...part.missing);
    for (const shard of part.shards) {
      check(shard.kind === 'jobsex' && !Object.hasOwn(jobsex, shard.key), `unexpected legacy shard ${shard.kind}:${shard.key}`);
      for (const field of ['body', 'robe']) shard[field] = Object.fromEntries(Object.entries(shard[field]).sort(([a], [b]) => a.localeCompare(b, 'en')));
      const bytes = Buffer.from(JSON.stringify(shard)), rel = `shard/js-${shard.key}.${sha256(bytes).slice(0, 16)}.json`;
      files.set(rel, encode(bytes)); jobsex[shard.key] = rel;
      for (const entry of references(shard)) {
        if (files.has(entry.obj)) continue;
        const encoded = readFileSync(join(store, `${entry.obj}.br`));
        check(encoded.length === entry.enc, `object enc mismatch ${entry.obj}`);
        check(entry.obj === `obj/${sha256(brotliDecompressSync(encoded)).slice(0, 16)}.rap`, `object hash mismatch ${entry.obj}`);
        files.set(entry.obj, encoded);
      }
    }
  }
  return { files, jobsex, clients: [...clients].sort(byName), missing };
}

const physical = path => { let p = resolve(path); const rest = []; while (!existsSync(p)) { rest.unshift(p.slice(dirname(p).length)); p = dirname(p); } return (realpathSync.native(p) + rest.join('')).toLowerCase(); };

/** Append-only: writes new files + the new root into `out`; the store is only read. v2 root stays v2, v3 stays v3 (raw descriptors kept). */
export async function extendAppearance({ store, baseRoot, out, jobMap, parts }) {
  const source = physical(store), target = physical(out);
  check(target !== source && !target.startsWith(source + sep) && !source.startsWith(target + sep), 'output must be separate from the store');
  const base = await readAppearance(store, baseRoot, { shardRels: [], raw: false });
  const old = base.root;
  for (const [id, key] of Object.entries(jobMap)) check(!Object.hasOwn(old.jobMap, id) && /^[a-z0-9_-]+$/.test(key), `jobMap id ${id} already carried or invalid`);
  for (const key of Object.keys(parts.jobsex)) check(!Object.hasOwn(old.shards.jobsex, key), `jobsex ${key} already in root`);
  let baseFiles = 0, baseBytes = 0;
  for (const entry of readdirSync(store, { recursive: true, withFileTypes: true })) if (entry.isFile()) { baseFiles++; baseBytes += statSync(join(entry.parentPath, entry.name)).size; }
  const state = { written: 0, reused: 0, bytes: 0, baseFiles, baseBytes };
  const put = (rel, encoded, max) => {
    check(encoded.length > 0 && encoded.length <= max, `encoded budget ${rel}`);
    const present = join(store, `${rel}.br`);
    if (existsSync(present)) { check(readFileSync(present).equals(encoded), `store bytes differ ${rel}`); state.reused++; return; }
    const file = join(out, `${rel}.br`);
    check(state.written + 1 + baseFiles <= MAX_FILES && state.bytes + encoded.length + baseBytes <= MAX_BYTES, 'generation budget exceeded');
    mkdirSync(dirname(file), { recursive: true });
    if (existsSync(file)) check(readFileSync(file).equals(encoded), `existing bytes differ ${rel}`);
    else { writeFileSync(file, encoded, { flag: 'wx' }); state.written++; state.bytes += encoded.length; }
  };
  for (const [rel, encoded] of parts.files) put(rel, encoded, rel.startsWith('obj/') ? OBJ_MAX : SHARD_MAX);
  // readAppearance checks assetSet = sha256 of every legacy shard + object path, so it is recomputed over old + new.
  const all = new Set();
  for (const [rel, shard] of base.shards) { all.add(rel); for (const entry of references(shard)) all.add(entry.obj); }
  for (const rel of parts.files.keys()) all.add(rel);
  const root = { ...old, assetSet: sha256([...all].sort(byName).join('\n')), client: sha256([old.client, ...parts.clients].join('\n')),
    jobs: [...new Set([...old.jobs, ...Object.keys(parts.jobsex).map(k => k.replace(/-(male|female)$/, ''))])].sort(byName),
    jobMap: { ...old.jobMap, ...jobMap }, shards: { ...old.shards, jobsex: Object.fromEntries(Object.entries({ ...old.shards.jobsex, ...parts.jobsex }).sort(([a], [b]) => byName(a, b))) } };
  validateAppearanceRoot(root);
  const bytes = Buffer.from(JSON.stringify(root)), rootRel = `root.${sha256(bytes).slice(0, 16)}.json`, encodedRoot = encode(bytes);
  put(rootRel, encodedRoot, ROOT_MAX);
  return { rootRel, state: { ...state, rootEncoded: encodedRoot.length } };
}
