import { it, expect } from 'vitest';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixture } from '../../scripts/lib/ro-appearance-contract-case.mjs';
import { selectRobeAssets, runInventoryBuild } from '../../scripts/lib/ro-appearance-inventory.mjs';
import { buildAppearance, makeWriter, sha256 } from '../../scripts/lib/ro-appearance-pack.mjs';
import { readAppearance } from '../../scripts/lib/ro-appearance-consumer.mjs';

it('jobsex robe selection preserves job SPR, shared fallback, pass and original topLayer', async () => {
  const root = mkdtempSync(join(tmpdir(), 'rap-robe-'));
  try {
    const input = fixture(), shared = Buffer.from(input.spr); shared[shared.length - 1020] ^= 7;
    const files: Record<string, Buffer> = { 'job.spr': input.spr, 'shared.spr': shared, 'job.act': input.act };
    const records = [28, 16, 999].map(view => ({ view, jobKey: 'knight:normal-mount', sex: 'male', complete: view !== 999,
      files: ['job.act'], jobSprCandidate: view === 28 ? 'job.spr' : 'absent.spr', sharedSprCandidate: 'shared.spr' }));
    const assets = selectRobeAssets(records, (p: string) => files[p] ?? null, new Set([28]));
    const built = buildAppearance({ out: root, assets, client: sha256('robe selection') });
    if (!('rootRel' in built)) throw Error('Expected indexed generation');
    const loaded = await readAppearance(root, built.rootRel), shard = [...loaded.shards.values()][0];
    expect(shard.key).toBe('knight_normal_mount-male');
    expect(shard.robe['28'].spr).toBe('job');
    expect(shard.robe['16'].spr).toBe('shared');
    expect(shard.robe['28'].obj).not.toBe(shard.robe['16'].obj);
    expect(shard.robe['28'].topLayer).toBe(1);
    expect(shard.robe['16'].topLayer).toBe(0);
    expect(shard.robe['28'].pass).toEqual({ stand: 'BBBFFFBB', walk: 'BBBFFFBB', sit: 'BBBFFFBB', attack: 'BBBFFFBB', attack2: 'BBBFFFBB', attack3: 'BBBFFFBB' });
    expect(shard.robe['999']).toBeUndefined();
    expect(built.missing).toEqual([{ key: 'robe:knight_normal_mount:999:male', code: 'MISSING_RO_ASSET' }]);
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 60000);

it('rejects a case-alias repository output before reading inputs', async () => {
  const out = process.platform === 'win32' ? join(process.cwd().toLowerCase(), 'forbidden-output') : join(process.cwd(), 'forbidden-output');
  await expect(runInventoryBuild({ out, inventory: 'missing-inventory.json', shard: 'head:1-1' })).rejects.toThrow('Build output must be outside the repository');
});

const guardMutations = [
  ['inventory', 'if (target === repo || target.startsWith(repo + sep))', 'if (false)'],
  ['pack', "if (rel.startsWith('obj/')) check(encoded.length <= LIMITS.objEncMax, 'CAP_EXCEEDED encoded object');", ''],
] as const;
for (const [file, from, to] of guardMutations) it(`kills the ${file} output-guard mutation`, () => {
  const hook = `import {registerHooks} from 'node:module'; registerHooks({load(url,context,next){const r=next(url,context);if(!url.endsWith('/ro-appearance-${file}.mjs'))return r;const s=String(r.source).replaceAll('\\r\\n','\\n'),from=${JSON.stringify(from)};if(s.split(from).length!==2)throw Error('MUTATION_ANCHOR_INVALID');console.error('MUTATION_APPLIED');return {...r,source:s.replace(from,()=>${JSON.stringify(to)})};}});`;
  const inventory = new URL('../../scripts/lib/ro-appearance-inventory.mjs', import.meta.url).href;
  const pack = new URL('../../scripts/lib/ro-appearance-pack.mjs', import.meta.url).href;
  const probe = `import assert from 'node:assert/strict'; import {mkdtempSync,rmSync} from 'node:fs';import {join} from 'node:path';import {tmpdir} from 'node:os';import {randomBytes} from 'node:crypto';
import {runInventoryBuild} from ${JSON.stringify(inventory)};import {makeWriter,sha256} from ${JSON.stringify(pack)};
await assert.rejects(runInventoryBuild({out:process.cwd(),inventory:'missing-inventory.json',shard:'head:1-1'}),/Build output must be outside the repository/);
const out=mkdtempSync(join(tmpdir(),'rap-guard-mutant-'));try{const b=randomBytes(300000);assert.throws(()=>makeWriter({out}).put('obj/'+sha256(b).slice(0,16)+'.rap',b),/CAP_EXCEEDED encoded object/);}finally{rmSync(out,{recursive:true,force:true});}`;
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', `data:text/javascript,${encodeURIComponent(hook)}`, '--input-type=module', '-e', probe], { encoding: 'utf8', timeout: 60000 });
  expect(result.error).toBeUndefined(); expect(result.stderr).toContain('MUTATION_APPLIED');
  expect(result.stderr).not.toMatch(/MUTATION_ANCHOR_INVALID|SyntaxError|ERR_MODULE_NOT_FOUND/);
  expect(result.status).not.toBe(0);
}, 65000);

it('rejects an oversized object before writing any store file', () => {
  const out = mkdtempSync(join(tmpdir(), 'rap-oversize-'));
  try {
    const bytes = randomBytes(300000), writer = makeWriter({ out });
    expect(() => writer.put(`obj/${sha256(bytes).slice(0, 16)}.rap`, bytes)).toThrow('CAP_EXCEEDED encoded object');
    expect(readdirSync(out, { recursive: true })).toEqual([]);
    expect(writer.state.files).toBe(0);
  } finally { rmSync(out, { recursive: true, force: true }); }
});
