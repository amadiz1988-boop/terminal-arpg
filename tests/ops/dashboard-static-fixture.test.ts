import {afterAll, beforeAll, expect, it} from 'vitest';
import {Buffer} from 'node:buffer';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {copyDashboardStaticFixture} from './dashboard-static-fixture';

const source = fileURLToPath(new URL('../../', import.meta.url));
const roots: string[] = [];

beforeAll(() => {
  for (let index = 0; index < 2; index++) {
    const root = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'static-fixture-'));
    roots.push(root);
    copyDashboardStaticFixture(source, root);
  }
});

afterAll(() => {
  for (const root of roots) rmSync(root, {recursive: true, force: true});
});

it('keeps concurrent static HTTP fixtures independent without changing dashboard entry bytes', () => {
  const relative = 'ops/ro-stack/dashboard/static-fixture-isolation-marker.mjs';
  writeFileSync(join(roots[0], relative), 'first fixture only', {flag: 'wx'});
  writeFileSync(join(roots[0], '.local/ro-stack/secrets.json'), '{"databasePassword":"first-only"}');
  expect(existsSync(join(roots[1], relative))).toBe(false);
  expect(existsSync(join(source, relative))).toBe(false);
  expect(readFileSync(join(roots[1], '.local/ro-stack/secrets.json'), 'utf8'))
    .toBe('{"databasePassword":"fixture"}');
  const entry = readFileSync(join(source, 'ops/ro-stack/dashboard.mjs'));
  for (const root of roots) expect(Buffer.compare(readFileSync(join(root, 'ops/ro-stack/dashboard.mjs')), entry), root)
    .toBe(0);
});
