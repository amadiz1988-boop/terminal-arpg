import { it, expect } from 'vitest';
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fixture } from '../../scripts/lib/ro-appearance-contract-case.mjs';
import { buildAppearance, sha256 } from '../../scripts/lib/ro-appearance-pack.mjs';
import { assembleShards } from '../../scripts/lib/ro-appearance-shards.mjs';
import { readAppearance } from '../../scripts/lib/ro-appearance-consumer.mjs';

it('head partitions converge to the same bounded immutable generation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rap-shards-'));
  try {
    const input = fixture(), client = sha256('partition fixture');
    const assets = [1, 2, 3, 4].flatMap(id => ['male', 'female'].map(sex => ({ kind: 'head', id, sex, ...input })));
    const one = buildAppearance({ out: join(dir, 'one'), assets, client, deferIndexes: true });
    const split = [assets.slice(0, 4), assets.slice(4)].map(part => buildAppearance({ out: join(dir, 'split'), assets: part, client, deferIndexes: true }));
    const a = assembleShards({ out: join(dir, 'one'), parts: [one], client });
    const b = assembleShards({ out: join(dir, 'split'), parts: split.reverse(), client });
    expect(a.rootRel).toBe(b.rootRel);
    const snapshot = (root: string) => readdirSync(root, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => [f.name, sha256(readFileSync(join(f.parentPath, f.name)))]).sort(([a], [b]) => a.localeCompare(b, 'en'));
    expect(snapshot(join(dir, 'one'))).toEqual(snapshot(join(dir, 'split')));
    expect((await readAppearance(join(dir, 'one'), a.rootRel)).shards.size).toBe(1);
    expect(assembleShards({ out: join(dir, 'one'), parts: [one], client }).state.written).toBe(0);
    expect(() => assembleShards({ out: join(dir, 'one'), parts: [one, one], client })).toThrow(/Duplicate/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 60000);

it('head shard size mutation is rejected by the independent reader', () => {
  const hook = `import {registerHooks} from 'node:module';registerHooks({load(url,c,next){const r=next(url,c);if(!url.endsWith('/ro-appearance-consumer.mjs'))return r;const from="stored(store, rel, ['weapon', 'shield'].includes(descriptor.kind) ? SPRITE_SHARD_MAX : SHARD_MAX, INDEX_OUTPUT_MAX)",s=String(r.source).replaceAll('\\r\\n','\\n');if(s.split(from).length!==2)throw Error('ANCHOR_ERROR');console.error('APPLIED');return {...r,source:s.replace(from,'stored(store, rel, INDEX_OUTPUT_MAX, INDEX_OUTPUT_MAX)')};}});`;
  const probe = new URL('../../scripts/lib/ro-appearance-invalid-cases.mjs', import.meta.url);
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', `data:text/javascript,${encodeURIComponent(hook)}`, probe.pathname.replace(/^\/(\w:)/, '$1')], { encoding: 'utf8', timeout: 60000 });
  expect(result.error).toBeUndefined();
  expect(result.stderr).toContain('APPLIED');
  expect(result.stderr).not.toMatch(/ANCHOR_ERROR|SyntaxError|ERR_MODULE_NOT_FOUND/);
  expect(result.status).not.toBe(0);
}, 65000);
