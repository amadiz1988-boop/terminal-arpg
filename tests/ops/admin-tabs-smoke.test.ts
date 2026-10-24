import { it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const fixture = fileURLToPath(new URL('./fixtures/admin-tabs-smoke.mjs', import.meta.url));

it('renders every admin tab from the page tab list without an unhandled exception', () => {
  const output = execFileSync(process.execPath, ['--max-old-space-size=512', fixture, '--list'], {
    encoding: 'utf8', timeout: 30_000, windowsHide: true,
  });
  const report = JSON.parse(output);
  expect(report.failed).toBe(0);
  expect(report.tabs.length).toBeGreaterThan(0);
  for (const row of report.results) {
    expect(row.status, row.tab).toBe(0);
    expect(JSON.parse(row.stdout)).toMatchObject({ tab: row.tab, unhandled: 0, result: 'PASS' });
  }
}, 120_000);
