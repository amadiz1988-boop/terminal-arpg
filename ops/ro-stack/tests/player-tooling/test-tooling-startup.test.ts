import { it, expect } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

it('rejects an incomplete production-gate command without loading the unrelated source compiler', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'g211-tooling-startup-'));
  try {
    const loader = path.join(dir, 'unavailable-compiler.mjs');
    await writeFile(loader, `import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === 'typescript') throw new Error('AST_COMPILER_UNAVAILABLE');
  return nextResolve(specifier, context);
} });
`);
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(loader).href,
      'ops/ro-stack/tests/player-tooling/test-tooling.mjs', 'production-gate'],
    { cwd: process.cwd(), encoding: 'utf8', windowsHide: true, timeout: 5000 });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stderr)).toMatchObject({ result: 'BLOCKED', productionWrites: 0,
      reason: 'PRODUCTION_ROOT_REQUIRED: production-gate --root <path>' });
  } finally { await rm(dir, { recursive: true, force: true }); }
});
