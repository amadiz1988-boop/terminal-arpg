import { it, expect } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deriveUniverse, UNIVERSE_PATH } from '../../scripts/build-ro-job-universe.mjs';
import { inventoryMaps, jobUniverseGaps, jobKey, runInventoryBuild } from '../../scripts/lib/ro-appearance-inventory.mjs';

const universe = JSON.parse(readFileSync(UNIVERSE_PATH, 'utf8'));
const web = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const inventoryFor = (jobs: typeof universe.jobs) => ({
  categories: { hair: { records: [] }, body: { records: jobs.flatMap((j: { id: number; key: string; sexes: string[] }) => j.sexes.map(sex => ({ jobId: j.id, jobKey: j.key, sex }))) } },
  hairMap: { male: [], female: [] }, });
const identities = universe.jobs.flatMap((j: { id: number; key: string; sexes: string[] }) => j.sexes.map(sex => ({ ...j, sex })));

it('job universe covers every job the Web job change surface and body key table name', () => {
  const ids = new Set(universe.jobs.map((j: { id: number }) => j.id));
  const changeIds = [...web('ops/ro-stack/dashboard/job-change-ui.mjs').match(/JOB_NAMES = Object\.freeze\(\{([\s\S]*?)\}\)/)![1].matchAll(/(\d+): '/g)].map(m => Number(m[1]));
  expect(changeIds.length).toBeGreaterThan(19);
  for (const id of changeIds) expect(ids.has(id), `job ${id}`).toBe(true);
  const keys = [...web('ops/ro-stack/dashboard/ro-asset-resolver.js').match(/const jobs = \{([\s\S]*?)\};/)![1].matchAll(/(\d+): '([a-z]+)'/g)].map(m => [Number(m[1]), m[2]]);
  const ignored = universe.ignoredWebIds.map((r: { id: number }) => r.id);
  for (const [id, key] of keys) if (!ignored.includes(id)) expect(universe.jobs.find((j: { id: number }) => j.id === id)?.key, `job ${id}`).toBe(key);
  expect(new Set(universe.jobs.map((j: { key: string }) => jobKey(j.key))).size).toBe(universe.jobs.length);
  expect(universe.jobs.every((j: { sexes: string[] }) => j.sexes.length > 0)).toBe(true);
});

it('jobMap covers the whole universe and removing any identity is reported', () => {
  const full = inventoryFor(universe.jobs);
  expect(jobUniverseGaps(universe, full)).toEqual([]);
  const { jobMap } = inventoryMaps(full);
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
    const inventory = inventoryFor(universe.jobs.filter((j: { id: number }) => j.id !== 20));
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
