import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { planJobExtension } from '../../scripts/lib/ro-appearance-job-ext.mjs';
import { resolveAppearance, resolveJobKey } from '../../ops/ro-stack/dashboard/appearance-paperdoll.mjs';

type Job = { id: number; key: string; kind: string; base?: number };
const jobs: Job[] = JSON.parse(readFileSync(new URL('../../scripts/data/ro-job-table.json', import.meta.url), 'utf8')).jobs;
const universe: { jobs: { id: number; key: string }[] } = JSON.parse(readFileSync(new URL('../../scripts/data/ro-player-job-universe.json', import.meta.url), 'utf8'));
// The deployed A0 root today: Native job universe (24 base jobs + 2 riding bodies + taekwon), key normalized like jobKey().
const deployedJobMap: Record<number, string> = Object.fromEntries(universe.jobs.map((j) => [j.id, j.key.replaceAll(':', '_').replaceAll('-', '_')]));
const profile = { id: 'rbl-compat-1', msPerTick: 25, order: ['headBack', 'robe:B', 'body', 'hair', 'headMid', 'headTop', 'headBottom', 'robe:F', 'weapon', 'shield'] };
const rootWith = (jobMap: Record<number, string>) => ({ schema: 'ro-appearance-root-v3', jobMap, hairMap: { M: { 2: 1 }, F: { 2: 4 } }, profile, shards: { jobsex: {}, hair: [], head: [] } });
const lookApi = { lookAsset: (kind: string, value: number) => ({ found: true, valid: true, spriteId: value, invisible: false, assetKind: kind }) };
const look = (job: number, sex = 1) => ({ job, hair: 2, weapon: 0, shield: 0, headBottom: 0, headTop: 1658, headMid: 0, hairColor: 3, clothesColor: 0, robe: 16, sex, body: 0 });
const bodyOf = (r: ReturnType<typeof resolveAppearance>) => r.needs.find((n: { kind: string }) => n.kind === 'body');
const robeOf = (r: ReturnType<typeof resolveAppearance>) => r.needs.find((n: { kind: string }) => n.kind === 'robe');

describe('A0 fallback: a job the root has no body for draws its lineage job, never a floating hat', () => {
  it.each([[4059, 'assassin'], [4008, 'knight'], [4001, 'novice'], [4065, 'assassin'], [4014, 'knight'], [4080, 'knight'], [4070, 'monk'], [4049, 'taekwon']])(
    'job %i on the deployed root (no trans/third entries) draws the %s body and the garment', (id, key) => {
      for (const sex of [1, 0]) {
        const r = resolveAppearance(look(id, sex), rootWith(deployedJobMap), lookApi);
        expect(bodyOf(r)).toMatchObject({ kind: 'body', id: key });
        expect(robeOf(r)).toMatchObject({ kind: 'robe', job: key, id: 16 });
        expect(r.missing.find((m: { role: string }) => m.role === 'body')).toBeUndefined();
      }
    });

  it('every job-table class has a body and a garment on the deployed root (fallback) and on the extended root (own key)', () => {
    const extended = { ...deployedJobMap, ...planJobExtension({ jobs, baseJobMap: deployedJobMap }).jobMap };
    for (const job of jobs) {
      for (const jobMap of [deployedJobMap, extended]) {
        const r = resolveAppearance(look(job.id), rootWith(jobMap), lookApi);
        expect(bodyOf(r), `${job.id} ${job.key}`).toBeTruthy();
        expect(robeOf(r), `${job.id} ${job.key}`).toBeTruthy();
      }
    }
    // Extended root: non-mount classes draw their own body key; mounts still fall back to their lineage job.
    expect(bodyOf(resolveAppearance(look(4059), rootWith(extended), lookApi)).id).toBe('guillotinecross');
    expect(bodyOf(resolveAppearance(look(4008), rootWith(extended), lookApi)).id).toBe('lordknight');
    expect(bodyOf(resolveAppearance(look(4001), rootWith(extended), lookApi)).id).toBe('novice');
    expect(bodyOf(resolveAppearance(look(4080), rootWith(extended), lookApi)).id).toBe('knight');
  });

  it('every fallback target is a job the deployed root carries; an own jobMap entry always wins', () => {
    for (const job of jobs.filter((j) => j.base !== undefined)) expect(deployedJobMap, `${job.id} base ${job.base}`).toHaveProperty(String(job.base));
    expect(resolveJobKey(rootWith({ ...deployedJobMap, 4059: 'guillotinecross' }), 4059)).toBe('guillotinecross');
    expect(resolveJobKey(rootWith(deployedJobMap), 4059)).toBe('assassin');
  });

  it('ids outside the job table, prototype keys and invalid ids still have no body (no invented class)', () => {
    for (const id of [9999, 4252, -1, 1.5]) expect(resolveJobKey(rootWith(deployedJobMap), id as number)).toBeUndefined();
    for (const id of ['toString', '__proto__', 'constructor', null, undefined, '4059']) expect(resolveJobKey(rootWith(deployedJobMap), id as unknown as number)).toBeUndefined();
    expect(resolveJobKey(undefined, 4059)).toBeUndefined();
    expect(resolveJobKey({}, 4059)).toBeUndefined();
    expect(resolveJobKey(rootWith({}), 4059)).toBeUndefined();
    expect(bodyOf(resolveAppearance(look(9999), rootWith(deployedJobMap), lookApi))).toBeUndefined();
  });
});

describe('planJobExtension', () => {
  it('maps every non-mount class the root lacks; only keys without a raw family need new assets', () => {
    const plan = planJobExtension({ jobs, baseJobMap: deployedJobMap });
    const map = plan.jobMap as Record<number, string>;
    expect(map[4059]).toBe('guillotinecross');
    expect(map[4001]).toBe('novice');
    expect(map[4013]).toBe('assassincross');
    expect(Object.hasOwn(plan.jobMap, 4014)).toBe(false);
    expect(Object.keys(plan.jobMap).map(Number).filter((id) => Object.hasOwn(deployedJobMap, id))).toEqual([]); // never overrides a carried id
    expect(plan.mounts).toEqual(expect.arrayContaining([4014, 4022, 4080, 4087]));
    expect([...plan.keys.keys()]).toContain('guillotinecross');
    expect([...plan.keys.keys()]).not.toContain('novice');
    expect(plan.keys.get('runeknight')).toEqual([4054, 4060]);
    expect(planJobExtension({ jobs, baseJobMap: { ...deployedJobMap, ...plan.jobMap } }).keys.size).toBe(0);
  });
});
