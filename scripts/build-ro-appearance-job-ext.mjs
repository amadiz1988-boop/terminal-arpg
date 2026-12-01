// Append-only A0 job extension (G8L-211 a0-trans-jobs): jobMap entries + legacy RAP jobsex shards for the rebirth / third /
// expanded jobs the deployed root has no body for. Reads the store, never writes it: only NEW content-addressed files and the
// new root land in --out (copy them next to the store to deploy).
//   1. per family: node scripts/build-ro-appearance.mjs --inventory <inv> --metadata <inv0> --out <legacy> --job-universe <u> --raw <raw> --shard js:<key>-<sex>
//   2. node scripts/build-ro-appearance-job-ext.mjs --store <appearance dir> --base-root root.<h>.json --legacy <legacy> --out <dir>
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { brotliDecompressSync } from 'node:zlib';
import { planJobExtension, legacyParts, extendAppearance, checkPartsMatchPlan } from './lib/ro-appearance-job-ext.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
export async function runJobExtension({ store, baseRoot, out, legacy }) {
  const base = JSON.parse(brotliDecompressSync(readFileSync(join(store, `${baseRoot}.br`))).toString());
  const jobs = JSON.parse(readFileSync(join(repo, 'scripts/data/ro-job-table.json'), 'utf8')).jobs;
  const plan = planJobExtension({ jobs, baseJobMap: base.jobMap });
  const parts = legacyParts({ checkpoints: join(legacy, 'checkpoints'), store: join(legacy, 'store') });
  checkPartsMatchPlan(plan, parts);
  const result = await extendAppearance({ store, baseRoot, out, jobMap: plan.jobMap, parts });
  return { ...result, newKeys: [...plan.keys.keys()], jobsexShards: Object.keys(parts.jobsex).length, jobMapAdded: Object.keys(plan.jobMap).length, mountsFallback: plan.mounts, missingViews: parts.missing.length };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { store: { type: 'string' }, 'base-root': { type: 'string' }, out: { type: 'string' }, legacy: { type: 'string' } } });
  for (const k of ['store', 'base-root', 'out', 'legacy']) if (!values[k]) throw new Error(`--${k} required`);
  console.log(JSON.stringify(await runJobExtension({ store: values.store, baseRoot: values['base-root'], out: values.out, legacy: values.legacy })));
}
