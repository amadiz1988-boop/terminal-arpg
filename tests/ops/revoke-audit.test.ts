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

it.each(['reconnect-during-update', 'audit-success', 'already-revoked', 'not-found', 'unauthorized'])(
  'admin revoke preserves existing behavior: %s', async scenario => {
    const {stdout} = await run(process.execPath, ['--max-old-space-size=512', fixture, scenario],
      {timeout: 30000, maxBuffer: 1024 * 1024});
    expect(stdout).toContain('REVOKE_AUDIT_PASS ' + scenario);
  }, 40000);

it.each(['audit-first', 'audit-failure-return', 'skip-invalidate'])(
  'kills in-memory mutation by the public cookie-refusal assertion: %s', async mutation => {
    const result = await run(process.execPath, ['--max-old-space-size=512', fixture, 'audit-failure', mutation],
      {timeout: 30000, maxBuffer: 1024 * 1024}).then(
      value => ({code: 0, ...value}),
      error => ({code: error.code, stdout: String(error.stdout), stderr: String(error.stderr)}));
    expect(result.stdout).toContain('MUTATION_APPLIED ' + mutation);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('AssertionError [ERR_ASSERTION]: revoked support cookie must be refused after audit failure');
    expect(result.stderr).toContain('200 !== 401');
    expect(result.stderr).not.toMatch(/ReferenceError|SyntaxError|TypeError|MUTATION_TARGET/);
  }, 40000);
