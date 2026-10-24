import { it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const fixture = fileURLToPath(new URL('./fixtures/admin-error-report.mjs', import.meta.url));

it('a thrown error on the admin page sends one web-experience report', () => {
  const output = execFileSync(process.execPath, ['--experimental-vm-modules', '--max-old-space-size=512', fixture, 'page'], {
    encoding: 'utf8', timeout: 30_000, windowsHide: true,
  });
  const report = JSON.parse(output);
  expect(report.result).toBe('PASS');
  expect(report.reports).toBe(1);
  expect(report.event).toMatchObject({ kind: 'WEB_OBSERVABILITY', domain: 'JS_RUNTIME_ERRORS', metric: 'window_error' });
}, 45_000);

it('an admin browser error reaches the observatory without a player session', () => {
  const output = execFileSync(process.execPath, ['--max-old-space-size=1024', fixture, 'server'], {
    encoding: 'utf8', timeout: 60_000, windowsHide: true,
  });
  const report = JSON.parse(output);
  expect(report.result).toBe('PASS');
  expect(report.stored).toBe(1);
  expect(report.playerSession).toBe(false);
}, 90_000);
