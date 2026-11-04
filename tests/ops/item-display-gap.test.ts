import {it, expect} from 'vitest';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const runner = fileURLToPath(new URL('../../scripts/lib/item-display-check-runner.mjs', import.meta.url));
const run = (scenario: string, mutant?: string) => spawnSync(process.execPath,
  ['--max-old-space-size=1024', runner, scenario, ...(mutant ? [mutant] : [])],
  {encoding: 'utf8', timeout: 120000, windowsHide: true});

it('unknown equipment displays a Chinese id fallback and records the missing name', () => {
  const result = run('missing');
  expect(result.stdout + result.stderr).toContain('PASS item display missing normal');
  expect(result.status, result.stdout + result.stderr).toBe(0);
}, 130000);

it('an indexed item without a Chinese name also records the name miss', () => {
  const result = run('untranslated');
  expect(result.status, result.stdout + result.stderr).toBe(0);
}, 130000);

it('missing-catalog equipment remains equipment in the inventory with an explicit icon placeholder', () => {
  const result = run('inventory');
  expect(result.status, result.stdout + result.stderr).toBe(0);
}, 130000);

it('four inserted cards retain their Chinese name and count in equipment and inventory', () => {
  const result = run('cards');
  expect(result.status, result.stdout + result.stderr).toBe(0);
}, 130000);

it('equipment 1264 displays its Chinese client name and catalog icon', () => {
  const result = run('known');
  expect(result.status, result.stdout + result.stderr).toBe(0);
}, 130000);

it.each([['cards', 'cards'], ['inventory', 'classification']])('removing %s display wiring is killed', (scenario, mutant) => {
  const result = run(scenario, mutant);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('AssertionError');
  expect(result.stderr).not.toContain('mutation anchor');
}, 130000);

it('removing the equipment fallback is killed by the same public UI check', () => {
  const result = run('missing', 'fallback');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('AssertionError');
  expect(result.stderr).toContain('+10 undefined');
  expect(result.stderr).not.toContain('mutation anchor');
}, 130000);
