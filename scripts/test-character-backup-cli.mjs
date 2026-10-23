import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from '../ops/ro-stack/character-backup.mjs';
const args = ['backup', '--host=fixture.invalid', '--port=3307', '--database=fixture', '--user=fixture',
  '--char-id=101', '--account-id=10', '--file=fixture.json', '--confirm-writers-stopped=true'];
for (const key of ['host', 'database', 'user']) test(`CLI never falls back to client defaults when ${key} missing`, () => {
  assert.throws(() => parseArgs(args.filter(arg => !arg.startsWith(`--${key}=`))), /INPUT_TARGET/);
});
test('real CLI rejects before importing mysql2 when no password; emits safe category only', () => {
  const env = { ...process.env }; delete env.RO_DB_PASSWORD;
  const file = fileURLToPath(new URL('../ops/ro-stack/character-backup.mjs', import.meta.url));
  const result = spawnSync(process.execPath, ['--max-old-space-size=2048', file, ...args],
    { encoding: 'utf8', env, timeout: 10000, windowsHide: true });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(JSON.parse(result.stderr).code, 'PASSWORD_ENV_REQUIRED');
  assert.ok(!result.stderr.includes('ERR_MODULE_NOT_FOUND'));
});
