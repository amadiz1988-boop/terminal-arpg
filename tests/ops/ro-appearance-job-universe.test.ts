import { it, expect } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fixture } from '../../scripts/lib/ro-appearance-contract-case.mjs';
import { sha256 } from '../../scripts/lib/ro-appearance-pack.mjs';
import { readAppearance } from '../../scripts/lib/ro-appearance-consumer.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deriveUniverse, UNIVERSE_PATH } from '../../scripts/build-ro-job-universe.mjs';
import { inventoryMaps, jobUniverseGaps, jobKey, runInventoryBuild } from '../../scripts/lib/ro-appearance-inventory.mjs';

type Job = { id: number; key: string; sexes: string[]; kind: string };
type Body = { jobId: number; jobKey: string; sex: string };
const universe: { jobs: Job[]; ignoredWebIds: { id: number }[] } = JSON.parse(readFileSync(UNIVERSE_PATH, 'utf8'));
const web = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const inventoryFor = (jobs: Job[]): { hairMap: object; categories: { hair: { records: never[] }; body: { records: Body[] } } } => ({
  categories: { hair: { records: [] }, body: { records: jobs.flatMap((j: Job) => j.sexes.map(sex => ({ jobId: j.id, jobKey: j.key, sex }))) } },
  hairMap: { male: [], female: [] }, });
const identities = universe.jobs.flatMap((j: Job) => j.sexes.map(sex => ({ ...j, sex })));

it('job universe covers every job the Web job change surface and body key table name', () => {
  const ids = new Set(universe.jobs.map((j: Job) => j.id));
  // JOB_NAMES also names rebirth/third classes (display only, job table kind trans/third/expanded and their mounts);
  // the Native job change route (open/legacy and their riding bodies) is what the universe must cover.
  const table: { id: number; key: string; kind: string }[] = JSON.parse(web('scripts/data/ro-job-table.json')).jobs;
  const routeKeys = new Set(table.filter(j => j.kind === 'open' || j.kind === 'legacy').map(j => j.key));
  const route = new Set(table.filter(j => j.kind === 'open' || j.kind === 'legacy' || (j.kind === 'mount' && routeKeys.has(j.key))).map(j => j.id));
  const changeIds = [...web('ops/ro-stack/dashboard/job-change-ui.mjs').match(/JOB_NAMES = Object\.freeze\(\{([\s\S]*?)\}\)/)![1].matchAll(/(\d+): '/g)].map(m => Number(m[1])).filter(id => route.has(id));
  expect(changeIds.length).toBeGreaterThan(19);
  for (const id of changeIds) expect(ids.has(id), `job ${id}`).toBe(true);
  const keys = [...web('ops/ro-stack/dashboard/ro-asset-resolver.js').match(/const jobBodyKeys = Object\.freeze\(\{([\s\S]*?)\}\)/)![1].matchAll(/(\d+): '([a-z]+)'/g)].map(m => [Number(m[1]), m[2]] as [number, string]);
  const ignored = universe.ignoredWebIds.map((r: { id: number }) => r.id);
  for (const [id, key] of keys) if (!ignored.includes(id)) expect(universe.jobs.find((j: Job) => j.id === id)?.key, `job ${id}`).toBe(key);
  expect(new Set(universe.jobs.map((j: Job) => jobKey(j.key))).size).toBe(universe.jobs.length);
  expect(universe.jobs.every((j: Job) => j.sexes.length > 0)).toBe(true);
});

it('jobMap covers the whole universe and removing any identity is reported', () => {
  const full = inventoryFor(universe.jobs);
  expect(jobUniverseGaps(universe, full)).toEqual([]);
  const { jobMap } = inventoryMaps(full) as unknown as { jobMap: Record<number, string> };
  for (const job of universe.jobs) expect(jobMap[job.id], `job ${job.id}`).toBe(jobKey(job.key));
  for (const gone of identities) {
    const inventory = { ...full, categories: { ...full.categories, body: { records: full.categories.body.records.filter(r => !(r.jobId === gone.id && r.sex === gone.sex)) } } };
    expect(jobUniverseGaps(universe, inventory), `${gone.key}:${gone.sex}`).toEqual([`${gone.id}:${gone.key}:${gone.sex}`]);
  }
  const wrongKey = { ...full, categories: { ...full.categories, body: { records: full.categories.body.records.map(r => r.jobId === 8 ? { ...r, jobKey: 'acolyte' } : r) } } };
  expect(jobUniverseGaps(universe, wrongKey)).toEqual(['8:priest:male', '8:priest:female']);
});

it('inventory build refuses an inventory that misses a universe identity', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rap-jobs-'));
  try {
    const inventory = inventoryFor(universe.jobs.filter((j: Job) => j.id !== 20));
    writeFileSync(join(dir, 'inventory.json'), JSON.stringify(inventory));
    await expect(runInventoryBuild({ inventory: join(dir, 'inventory.json'), out: join(dir, 'out'), assemble: 'true', 'job-universe': UNIVERSE_PATH }))
      .rejects.toThrow('JOB_UNIVERSE_UNCOVERED 20:dancer:female');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30000);

it('universe is derived from Native rules, the retired academy route and riding bodies', () => {
  const native = {
    enum: 'enum e_job {\n\tJOB_NOVICE,\n\tJOB_SWORDMAN,\n\tJOB_KNIGHT,\n\tJOB_KNIGHT2,\n\tJOB_BARD,\n\tJOB_DANCER,\n\tJOB_NINJA,\n\tJOB_LORD_KNIGHT = 4008,\n\tJOB_LORD_KNIGHT2,\n};',
    rules: JSON.stringify({ rules: [{ currentJob: 0, nextJob: 1 }, { currentJob: 1, nextJob: 2 }, { currentJob: 0, nextJob: 4 }] }, null, 1),
    runtime: 'row.next_job = map_job == uint64(-1) ? -1 : pc_mapid2jobid(map_job, sd.status.sex);',
    academy: '\t.@job = Job_Swordman;\n\t.@job = Job_Ninja;\n',
    riding: 'case JOB_KNIGHT:\n\t\tclass_ = JOB_KNIGHT2;\ncase JOB_LORD_KNIGHT:\n\t\tclass_ = JOB_LORD_KNIGHT2;\n',
  };
  const resolver = "const jobs = {\n 0: 'novice', 1: 'swordsman', 2: 'knight', 4: 'bard', 5: 'dancer', 6: 'ninja', 3: 'ninja' };";
  const { rows, ignoredWebIds } = deriveUniverse(native, resolver);
  expect(rows.map(r => [r.id, r.key, r.status, r.sexes.join('/')])).toEqual([
    [0, 'novice', 'open', 'male/female'], [1, 'swordsman', 'open', 'male/female'], [2, 'knight', 'open', 'male/female'],
    [3, 'knight:normal-mount', 'mount', 'male/female'], [4, 'bard', 'open', 'male'], [5, 'dancer', 'open', 'female'], [6, 'ninja', 'legacy', 'male/female']]);
  expect(ignoredWebIds).toEqual([{ id: 3, key: 'ninja' }]);
  expect(() => deriveUniverse({ ...native, runtime: 'row.next_job = row.next_job;' }, resolver)).toThrow(/sex branch/);
});

it('oracle acceptance selection builds robes for a riding body key', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rap-jobs-sel-'));
  try {
    const raw = join(dir, 'raw'), data = fixture(); mkdirSync(join(raw, 'fixture'), { recursive: true });
    const files: Record<string, unknown> = {};
    for (const [path, bytes] of Object.entries({ 'robe.spr': data.spr, 'robe.act': data.act })) {
      writeFileSync(join(raw, 'fixture', path), bytes); files[path] = { variants: [{ source: 'fixture.grf', safePath: path, sha256: sha256(bytes) }] };
    }
    const robe = { view: 16, sex: 'male', jobId: 21, jobKey: 'crusader:normal-mount', complete: true, files: ['robe.spr', 'robe.act'], jobSprCandidate: 'robe.spr', sharedSprCandidate: 'shared.spr' };
    writeFileSync(join(dir, 'inventory.json'), JSON.stringify({ files, categories: { head: { records: [] }, hair: { records: [] }, body: { records: [] }, robe: { records: [robe] } }, paletteCounts: {} }));
    writeFileSync(join(dir, 'selection.json'), JSON.stringify({ robe: { jobs: ['crusader:normal-mount'], ids: [16] }, jobMap: { 21: 'crusader_normal_mount' } }));
    const cli = fileURLToPath(new URL('../../scripts/build-ro-appearance.mjs', import.meta.url)), oracle = fileURLToPath(new URL('../../scripts/lib/ro-client-image.mjs', import.meta.url));
    const r = spawnSync(process.execPath, ['--max-old-space-size=512', cli, '--inventory', join(dir, 'inventory.json'), '--raw', raw, '--selection', join(dir, 'selection.json'), '--oracle', oracle, '--out', join(dir, 'out')], { encoding: 'utf8', timeout: 60000 });
    expect(r.error).toBeUndefined();
    expect(r.status, r.stderr).toBe(0);
    const result = JSON.parse(r.stdout);
    expect(result.entries).toBe(1);
    expect(result.goldenDirections).toBeGreaterThan(0);
    const { root, shards } = await readAppearance(join(dir, 'out', 'store-a'), result.rootRel);
    expect(shards.get(root.shards.jobsex['crusader_normal_mount-male']).robe['16'].spr).toBe('job');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 65000);
