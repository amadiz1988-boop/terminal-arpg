import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, cpSync, readFileSync, readdirSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { buildAppearance, sha256 } from '../../scripts/lib/ro-appearance-pack.mjs';
import { fixture } from '../../scripts/lib/ro-appearance-contract-case.mjs';
import { buildRawAppearance } from '../../scripts/lib/ro-appearance-raw-build.mjs';
import { readAppearance } from '../../scripts/lib/ro-appearance-consumer.mjs';
import { legacyParts, extendAppearance, checkPartsMatchPlan } from '../../scripts/lib/ro-appearance-job-ext.mjs';

type Ctx = { dir: string; old: string; rootRel: string; legacy: string };
type Parts = ReturnType<typeof legacyParts>;
const data = fixture();
// What `build-ro-appearance.mjs --shard js:<key>-<sex>` leaves behind: checkpoint json + object store, no indexes.
const family = (dir: string, key: string, sex: string) => {
  const client = sha256(`${key}-${sex}`);
  const part = buildAppearance({ out: join(dir, 'legacy/store'), assets: [{ kind: 'body', job: key, sex, ...data }], client, deferIndexes: true, deferOversize: true });
  mkdirSync(join(dir, 'legacy/checkpoints'), { recursive: true });
  writeFileSync(join(dir, `legacy/checkpoints/js_${key}-${sex}.json`), JSON.stringify({ client, shards: part.shards, missing: part.missing }));
};
const withStore = async (v3: boolean, run: (ctx: Ctx) => Promise<void>) => {
  const dir = mkdtempSync(join(tmpdir(), 'a0-trans-jobs-'));
  try {
    const old = buildAppearance({ out: join(dir, 'old'), assets: [{ kind: 'body', job: 'novice', sex: 'male', ...data }], client: sha256('trans jobs fixture'), hairMap: { M: { 0: 1 }, F: {} } });
    if (!('rootRel' in old)) throw Error('fixture');
    let rootRel = old.rootRel;
    if (v3) { // the deployed shape: legacy store + raw descriptors
      const raw = await buildRawAppearance({ store: join(dir, 'old'), baseRoot: old.rootRel, out: join(dir, 'v3'), assets: [{ family: 'js-novice-male', key: 'body', sort: -1, ...data }] });
      cpSync(join(dir, 'v3'), join(dir, 'old'), { recursive: true }); rootRel = raw.rootRel;
    }
    family(dir, 'lordknight', 'male'); family(dir, 'sorcerer', 'female');
    await run({ dir, old: join(dir, 'old'), rootRel, legacy: join(dir, 'legacy') });
  } finally { rmSync(dir, { recursive: true, force: true }); }
};
const parts = (c: Ctx): Parts => legacyParts({ checkpoints: join(c.legacy, 'checkpoints'), store: join(c.legacy, 'store') });
const filesOf = (root: string) => readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(root.length + 1).replaceAll('\\', '/')).sort();
const jobsexOf = (root: { shards: { jobsex: unknown } }) => root.shards.jobsex as Record<string, string>;
const deploy = (c: Ctx, store: string, ext: string, into: string) => { cpSync(store, join(c.dir, into), { recursive: true }); cpSync(join(c.dir, ext), join(c.dir, into), { recursive: true }); return join(c.dir, into); };

describe('append-only legacy extension of an existing store', () => {
  it.each([[false, 'ro-appearance-root-v2'], [true, 'ro-appearance-root-v3']])('v3=%s base: writes only new files, the old store is untouched, the deployed tree validates (assetSet over old + new)', async (v3, schema) => {
    await withStore(v3, async (c) => {
      const before = filesOf(c.old), p = parts(c);
      const built = await extendAppearance({ store: c.old, baseRoot: c.rootRel, out: join(c.dir, 'ext'), jobMap: { 4008: 'lordknight', 4067: 'sorcerer' }, parts: p });
      expect(filesOf(c.old)).toEqual(before);
      const fresh = [...p.files.keys()].map((r) => `${r}.br`).filter((r) => !before.includes(r));   // objects the store already has are reused, not rewritten
      expect(fresh.length).toBeLessThan(p.files.size); expect(fresh).toContain(`${(p.jobsex as Record<string, string>)['lordknight-male']}.br`);
      expect(filesOf(join(c.dir, 'ext'))).toEqual([...fresh, `${built.rootRel}.br`].sort());
      expect(built.state.baseFiles).toBe(before.length);
      const loaded = await readAppearance(deploy(c, c.old, 'ext', 'deployed'), built.rootRel);  // every shard, object, assetSet, (v3) raw entry
      const was = await readAppearance(c.old, c.rootRel);
      expect(loaded.root.schema).toBe(schema);
      expect(loaded.root.jobMap).toMatchObject({ 4008: 'lordknight', 4067: 'sorcerer' });
      expect(loaded.root.jobs).toEqual(expect.arrayContaining(['novice', 'lordknight', 'sorcerer']));
      expect(jobsexOf(loaded.root)).toMatchObject({ 'lordknight-male': (p.jobsex as Record<string, string>)['lordknight-male'], 'sorcerer-female': (p.jobsex as Record<string, string>)['sorcerer-female'], 'novice-male': jobsexOf(was.root)['novice-male'] });
      expect(loaded.shards.size).toBe(was.shards.size + 2);
      expect(loaded.root.assetSet).not.toBe(was.root.assetSet); expect(loaded.root.client).not.toBe(was.root.client);
      expect(loaded.root.hairMap).toEqual(was.root.hairMap);
      if (v3) expect((loaded.root as { raw: unknown[] }).raw).toEqual((was.root as { raw: unknown[] }).raw); // raw descriptors carried over untouched
    });
  }, 60000);

  it('is reproducible, reuses identical objects the store already holds, and stacks on its own output', async () => {
    await withStore(false, async (c) => {
      const sorcerer = join(c.legacy, 'checkpoints/js_sorcerer-female.json'), saved = readFileSync(sorcerer);
      rmSync(sorcerer);                                                         // first extension adds only the lordknight family
      const first = await extendAppearance({ store: c.old, baseRoot: c.rootRel, out: join(c.dir, 'ext1'), jobMap: { 4008: 'lordknight' }, parts: parts(c) });
      const again = await extendAppearance({ store: c.old, baseRoot: c.rootRel, out: join(c.dir, 'ext1'), jobMap: { 4008: 'lordknight' }, parts: parts(c) });
      expect(again.rootRel).toBe(first.rootRel); expect(again.state.written).toBe(0);
      const deployed = deploy(c, c.old, 'ext1', 'deployed');
      writeFileSync(sorcerer, saved); rmSync(join(c.legacy, 'checkpoints/js_lordknight-male.json')); // second extension adds only the sorcerer family
      const second = await extendAppearance({ store: deployed, baseRoot: first.rootRel, out: join(c.dir, 'ext2'), jobMap: { 4067: 'sorcerer' }, parts: parts(c) });
      expect(second.state.reused).toBeGreaterThan(0);                           // same fixture bytes => objects already in the store
      const loaded = await readAppearance(deploy(c, deployed, 'ext2', 'deployed2'), second.rootRel);
      expect(loaded.root.jobMap).toMatchObject({ 4008: 'lordknight', 4067: 'sorcerer' });
      expect(Object.keys(jobsexOf(loaded.root))).toEqual(expect.arrayContaining(['lordknight-male', 'sorcerer-female', 'novice-male']));
    });
  }, 60000);

  it('refuses a carried or invalid job id, a jobsex already in the root, an output inside the store, and different bytes under an existing name', async () => {
    await withStore(false, async (c) => {
      const run = (over: Record<string, unknown>) => extendAppearance({ store: c.old, baseRoot: c.rootRel, out: join(c.dir, 'x'), jobMap: { 4008: 'lordknight' }, parts: parts(c), ...over });
      await expect(run({ jobMap: { 4008: 'lordknight', 4067: 'Sorcerer!' } })).rejects.toThrow(/already carried or invalid/);
      await expect(run({ out: join(c.old, 'inside') })).rejects.toThrow(/separate from the store/);
      expect(existsSync(join(c.old, 'inside'))).toBe(false);
      const first = await run({ out: join(c.dir, 'ext') });
      const deployed = deploy(c, c.old, 'ext', 'deployed');
      await expect(extendAppearance({ store: deployed, baseRoot: first.rootRel, out: join(c.dir, 'y'), jobMap: { 4008: 'knight' }, parts: parts(c) })).rejects.toThrow(/already carried or invalid/);
      await expect(extendAppearance({ store: deployed, baseRoot: first.rootRel, out: join(c.dir, 'y'), jobMap: { 4067: 'sorcerer' }, parts: parts(c) })).rejects.toThrow(/already in root/);
      // Same name, other bytes: an object the store already holds must not be silently accepted.
      const p = parts(c), shared = [...p.files.keys()].find((r) => r.startsWith('obj/'))!;
      const fresh = join(c.dir, 'fresh'); cpSync(c.old, fresh, { recursive: true });
      mkdirSync(join(fresh, 'obj'), { recursive: true }); writeFileSync(join(fresh, `${shared}.br`), Buffer.from('not what the root says'));
      await expect(extendAppearance({ store: fresh, baseRoot: c.rootRel, out: join(c.dir, 'z'), jobMap: { 4008: 'lordknight' }, parts: p })).rejects.toThrow(/store bytes differ/);
    });
  }, 60000);

  it('the built families must be exactly the keys the plan needs', async () => {
    await withStore(false, async (c) => {
      const has = (...keys: string[]) => ({ keys: new Map(keys.map((k) => [k, [1]])) });
      expect(() => checkPartsMatchPlan(has('lordknight', 'sorcerer'), parts(c))).not.toThrow();
      expect(() => checkPartsMatchPlan(has('lordknight', 'sorcerer', 'sura'), parts(c))).toThrow(/missing sura/);
      expect(() => checkPartsMatchPlan(has('lordknight'), parts(c))).toThrow(/extra sorcerer/);
    });
  }, 60000);

  it('writes the same shard bytes whatever key order the checkpoint carries (canonical order)', async () => {
    await withStore(false, async (c) => {
      const file = join(c.legacy, 'checkpoints/js_lordknight-male.json'), part = JSON.parse(readFileSync(file, 'utf8'));
      const ref = part.shards[0].body['0'].stand;
      const relOf = (robe: Record<string, unknown>) => { part.shards[0].robe = robe; writeFileSync(file, JSON.stringify(part)); return (parts(c).jobsex as Record<string, string>)['lordknight-male']; };
      expect(relOf({ b: ref, a: ref, 10: ref, 2: ref })).toBe(relOf({ 2: ref, 10: ref, a: ref, b: ref }));
      expect(relOf({ b: ref, a: ref })).not.toBe(relOf({ b: ref }));
    });
  }, 60000);

  it('refuses a tampered checkpoint object: wrong size, then right size but other content under the same name', async () => {
    await withStore(false, async (c) => {
      const obj = [...parts(c).files].find(([r]) => r.startsWith('obj/'))!;
      const objFile = join(c.legacy, 'store', `${obj[0]}.br`), good = readFileSync(objFile);
      writeFileSync(objFile, Buffer.from('tampered')); expect(() => parts(c)).toThrow(/object enc mismatch/);
      const other = brotliCompressSync(Buffer.from('some other pack')); writeFileSync(objFile, other);
      for (const name of readdirSync(join(c.legacy, 'checkpoints'))) {
        const f = join(c.legacy, 'checkpoints', name); writeFileSync(f, readFileSync(f, 'utf8').replaceAll(`"enc":${obj[1].length}`, `"enc":${other.length}`));
      }
      expect(() => parts(c)).toThrow(/object hash mismatch/);
      writeFileSync(objFile, good);
    });
  }, 60000);
});
