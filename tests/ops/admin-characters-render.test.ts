import { it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const fixture = fileURLToPath(new URL('./fixtures/admin-characters-page.mjs', import.meta.url));

it('loads the actual characters page and renders all six status chip tones without exceptions', () => {
  const output = execFileSync(process.execPath, ['--max-old-space-size=512', fixture, 'tones'], {
    encoding: 'utf8', timeout: 10_000, windowsHide: true,
  });
  expect(JSON.parse(output)).toMatchObject({ scenario: 'tones', characters: 6, requests: 3, result: 'PASS' });
});

it('renders missing movement/combat records and unavailable activity sources without exceptions', () => {
  const output = execFileSync(process.execPath, ['--max-old-space-size=512', fixture, 'empty-activity'], {
    encoding: 'utf8', timeout: 10_000, windowsHide: true,
  });
  expect(JSON.parse(output)).toMatchObject({ scenario: 'empty-activity', characters: 2, requests: 3, result: 'PASS' });
});
