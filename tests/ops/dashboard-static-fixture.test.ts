import {expect, it} from 'vitest';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {copyDashboardStaticFixture} from './dashboard-static-fixture';

const source = fileURLToPath(new URL('../../', import.meta.url));

it('keeps concurrent static HTTP fixtures independent without changing dashboard entry bytes', () => {
  const roots = Array.from({length: 2}, () => mkdtempSync(join(
    process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'static-fixture-')));
  const relative = 'ops/ro-stack/dashboard/static-fixture-isolation-marker.mjs';
  try {
    for (const root of roots) copyDashboardStaticFixture(source, root);
    writeFileSync(join(roots[0], relative), 'first fixture only', {flag: 'wx'});
    writeFileSync(join(roots[0], '.local/ro-stack/secrets.json'), '{"databasePassword":"first-only"}');
    expect(existsSync(join(roots[1], relative))).toBe(false);
    expect(existsSync(join(source, relative))).toBe(false);
    expect(readFileSync(join(roots[1], '.local/ro-stack/secrets.json'), 'utf8'))
      .toBe('{"databasePassword":"fixture"}');
    for (const root of roots) expect(readFileSync(join(root, 'ops/ro-stack/dashboard.mjs')))
      .toEqual(readFileSync(join(source, 'ops/ro-stack/dashboard.mjs')));
  } finally {
    for (const root of roots) rmSync(root, {recursive: true, force: true});
  }
});
