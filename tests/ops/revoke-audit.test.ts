import {expect, it} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

const run = promisify(execFile);
const fixture = fileURLToPath(new URL('./fixtures/revoke-audit.mjs', import.meta.url));

// SPEC-S2b §4 C2: audit failure must never leave a revoked warm grant usable.
it('admin revoke denies warmed support cookies even when audit INSERT fails, and logs the failure', async () => {
  const {stdout} = await run(process.execPath, ['--max-old-space-size=512', fixture, 'audit-failure'],
    {timeout: 30000, maxBuffer: 1024 * 1024});
  expect(stdout).toContain('REVOKE_AUDIT_PASS audit-failure');
}, 40000);
