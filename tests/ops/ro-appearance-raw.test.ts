import { it, expect } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildAppearance, sha256 } from '../../scripts/lib/ro-appearance-pack.mjs';
import { fixture } from '../../scripts/lib/ro-appearance-contract-case.mjs';
import { rawCase, budgetsCase, equipmentCase, sourceCase } from './fixtures/ro-appearance-raw-case.mjs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

it('raw v3 appends original SPR/ACT, resolves them and preserves every legacy byte', async () => {
  const dir = mkdtempSync('E:/codex-task-data/g211-odin-a0v3/pipeline-fixture-');
  try {
    const data = fixture();
    const old = buildAppearance({ out: join(dir, 'old'), assets: [{ kind: 'body', job: 'novice', sex: 'male', ...data }], client: sha256('raw fixture'), hairMap: { M: { 0: 1 }, F: {} } });
    const snapshot = (root: string) => readdirSync(root, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => [join(e.parentPath, e.name).slice(root.length), sha256(readFileSync(join(e.parentPath, e.name)))]).sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'en'));
    expect('rootRel' in old).toBe(true);
    if (!('rootRel' in old)) throw Error('Legacy fixture did not produce root');
    const before = snapshot(join(dir, 'old'));
    const { buildRawAppearance } = await import('../../scripts/lib/ro-appearance-raw-build.mjs');
    const { readRawAppearance, resolveRawAsset } = await import('../../scripts/lib/ro-appearance-raw-consumer.mjs');
    const built = await buildRawAppearance({ store: join(dir, 'old'), baseRoot: old.rootRel, out: join(dir, 'new'), assets: [{ family: 'js-novice-male', key: 'body', ...data }] });
    const loaded = await readRawAppearance(join(dir, 'new'), built.rootRel);
    const result = resolveRawAsset(loaded, { kind: 'body', job: 'novice', sex: 'male' });
    expect(result.spr).toEqual(data.spr); expect(result.act).toEqual(data.act);
    expect(snapshot(join(dir, 'old'))).toEqual(before);
    for (const [rel, hash] of before) expect(sha256(readFileSync(join(dir, 'new', String(rel))))).toBe(hash);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 60000);

it('raw v3 numeric equipment endpoints follow serialized key order and reverse deterministically', async () => {
  const dir = mkdtempSync('E:/codex-task-data/g211-odin-a0v3/pipeline-numeric-fixture-');
  try {
    const data = fixture();
    const old = buildAppearance({ out: join(dir, 'old'), assets: [{ kind: 'body', job: 'novice', sex: 'male', ...data }], client: sha256('numeric equipment endpoint'), hairMap: { M: { 0: 1 }, F: {} } });
    if (!('rootRel' in old)) throw Error('Legacy fixture did not produce root');
    const { buildRawAppearance } = await import('../../scripts/lib/ro-appearance-raw-build.mjs');
    const { readRawAppearance, resolveRawAsset } = await import('../../scripts/lib/ro-appearance-raw-consumer.mjs');
    const names = ['10', '2', '1', '001', 'a'];
    const assets = names.map(key => ({ family: 'weapon-novice-male', key, sort: key, ...data }));
    const first = await buildRawAppearance({ store: join(dir, 'old'), baseRoot: old.rootRel, out: join(dir, 'new'), assets });
    const loaded = await readRawAppearance(join(dir, 'new'), first.rootRel);
    for (const name of names) expect(resolveRawAsset(loaded, { kind: 'weapon', job: 'novice', sex: 'male', name }).spr).toEqual(data.spr);
    const reversed = await buildRawAppearance({ store: join(dir, 'old'), baseRoot: old.rootRel, out: join(dir, 'new'), assets: [...assets].reverse() });
    expect(reversed.rootRel).toBe(first.rootRel); expect(reversed.state.written).toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 60000);

for (const mode of ['roundtrip', 'missing', 'hash', 'size', 'extra', 'endpoint', 'path', 'duplicate', 'shard-missing', 'defer']) {
  it(`raw v3 ${mode} via public producer/consumer`, () => rawCase(mode), 60000);
}
it('raw limits admit only the four authorized SPR exceptions', budgetsCase);
it('raw equipment follows upstream directory/stem, not a last-write-wins suffix', equipmentCase);
it('raw sources use G1 primary/archive precedence and verify provenance SHA', sourceCase);
it('raw CLI flag dispatches to the explicit raw build contract', () => {
  const cli = fileURLToPath(new URL('../../scripts/build-ro-appearance.mjs', import.meta.url));
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', cli, '--raw-v3'], { encoding: 'utf8', timeout: 60000, windowsHide: true });
  expect(result.error).toBeUndefined(); expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('--store required');
}, 65000);

const mutations = [
  ['resolver call deleted', 'consumer', 'const reference = resolveRawReference(loaded.rawShards, need);', 'const reference = resolveRawReference(loaded.rawShards, { ...need, color: 0 });', 'roundtrip'],
  ['resolver palette lookup deleted', 'schema', "palette = find(kind === 'body' ? `p${color}` : `${key}-p${color}`);", '', 'roundtrip'],
  ['resolver object validation deleted', 'consumer', 'rawCheck(loaded.rawObjects.has(rel), `missing raw object ${rel}`);', '', 'roundtrip'],
  ['producer oversized SPR deferral deleted', 'build', "if (type === 'spr' && encoded.length > 524288)", 'if (false)', 'defer'],
  ['resolver drops weapon trail mapping', 'schema', "kind === 'weapon_trail' ? 'trail' : kind", 'kind', 'roundtrip'],
  ['resolver ignores equipment name', 'schema', ': name;', ": 'wrong';", 'roundtrip'],
  ['raw hash validation deleted', 'consumer', 'rawCheck(sha(bytes).slice(0, 16) === expectedHash, `hash mismatch ${rel}`);', '', 'hash'],
  ['raw size validation deleted', 'consumer', 'rawCheck(expected === undefined || stat.size === expected, `encoded size mismatch ${rel}`);', '', 'size'],
  ['entry field validation deleted', 'schema', "fields(entry, palette ? ['p', 'e'] : ['s', 'se', 'a', 'ae'], robe ? ['spr', 'topLayer'] : []);", '', 'extra'],
  ['endpoint binding deleted', 'schema', "rawCheck(keys.length > 0 && keys[0] === descriptor.lo && keys.at(-1) === descriptor.hi, 'shard endpoint mismatch');", '', 'endpoint'],
  ['SPR exception allowlist bypassed', 'schema', 'enc <= rawEncodedLimit(entry[h], type)', 'enc <= 524288', 'budgets'],
  ['equipment directory check deleted', 'source', 'return path.endsWith(`/data/sprite/${prefix}/${dir}/${stem}.${type}`.toLowerCase());', 'return true;', 'equipment'],
  ['source SHA validation deleted', 'source', 'rawCheck(sha256(bytes) === hash, `source SHA256 mismatch ${file}`);', '', 'source'],
] as const;
for (const [label, file, from, to, mode] of mutations) it(`raw kills ${label}`, () => {
  const hook = `import {registerHooks} from 'node:module';registerHooks({load(url,ctx,next){const r=next(url,ctx);if(!url.endsWith(${JSON.stringify(file === 'schema' ? '/appearance-raw-schema.mjs' : `/ro-appearance-raw-${file}.mjs`)}))return r;const s=String(r.source).replaceAll('\\r\\n','\\n'),from=${JSON.stringify(from)};if(s.split(from).length!==2)throw Error('MUTATION_ANCHOR_INVALID');console.error('MUTATION_APPLIED');return {...r,source:s.replace(from,()=>${JSON.stringify(to)})};}});`;
  const probe = fileURLToPath(new URL('./fixtures/ro-appearance-raw-case.mjs', import.meta.url));
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', `data:text/javascript,${encodeURIComponent(hook)}`, probe, mode], { encoding: 'utf8', timeout: 60000, windowsHide: true });
  expect(result.error).toBeUndefined(); expect(result.signal).toBeNull();
  expect(result.stderr).toContain('MUTATION_APPLIED');
  expect(result.stderr).not.toMatch(/MUTATION_ANCHOR_INVALID|SyntaxError|ERR_MODULE_NOT_FOUND|ReferenceError|TypeError/);
  expect(result.status, label).not.toBe(0);
  console.log(`RAW_MUTANT_KILLED ${label} applied=true rc=${result.status}`);
}, 65000);
