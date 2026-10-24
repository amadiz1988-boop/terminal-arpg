import {test, expect} from 'vitest';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// Existing npm test discovers this bridge; the ops behaviour contract stays in node:test.
test('one-shot boot ops suite (offline fixtures only)', () => {
  const suite = fileURLToPath(new URL('../../ops/ro-stack/tests/test-boot-autostart.mjs', import.meta.url));
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', '--test', '--test-timeout=30000', suite], {
    encoding: 'utf8', timeout: 110000, windowsHide: true,
  });
  expect(result.status, `${result.stdout}\n${result.stderr}\n${result.error ?? ''}`).toBe(0);
}, 120000);
