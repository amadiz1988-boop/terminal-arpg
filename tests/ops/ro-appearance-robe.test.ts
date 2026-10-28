import { it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixture } from '../../scripts/lib/ro-appearance-contract-case.mjs';
import { selectRobeAssets } from '../../scripts/lib/ro-appearance-inventory.mjs';
import { buildAppearance, sha256 } from '../../scripts/lib/ro-appearance-pack.mjs';
import { readAppearance } from '../../scripts/lib/ro-appearance-consumer.mjs';

it('jobsex robe selection preserves job SPR, shared fallback, pass and original topLayer', async () => {
  const root = mkdtempSync(join(tmpdir(), 'rap-robe-'));
  try {
    const input = fixture(), shared = Buffer.from(input.spr); shared[shared.length - 1020] ^= 7;
    const files = { 'job.spr': input.spr, 'shared.spr': shared, 'job.act': input.act };
    const records = [28, 16, 999].map(view => ({ view, jobKey: 'knight:normal-mount', sex: 'male', complete: view !== 999,
      files: ['job.act'], jobSprCandidate: view === 28 ? 'job.spr' : 'absent.spr', sharedSprCandidate: 'shared.spr' }));
    const assets = selectRobeAssets(records, (p: string) => files[p] ?? null, new Set([28]));
    const built = buildAppearance({ out: root, assets, client: sha256('robe selection') });
    const loaded = await readAppearance(root, built.rootRel), shard = [...loaded.shards.values()][0];
    expect(shard.key).toBe('knight_normal_mount-male');
    expect(shard.robe['28'].spr).toBe('job');
    expect(shard.robe['16'].spr).toBe('shared');
    expect(shard.robe['28'].obj).not.toBe(shard.robe['16'].obj);
    expect(shard.robe['28'].topLayer).toBe(1);
    expect(shard.robe['16'].topLayer).toBe(0);
    expect(shard.robe['28'].pass).toEqual({ stand: 'BBBFFFBB', walk: 'BBBFFFBB', sit: 'BBBFFFBB', attack: 'BBBFFFBB' });
    expect(shard.robe['999']).toBeUndefined();
    expect(built.missing).toEqual([{ key: 'robe:knight_normal_mount:999:male', code: 'MISSING_RO_ASSET' }]);
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 60000);
