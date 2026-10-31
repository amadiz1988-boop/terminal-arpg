import { it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const child = fileURLToPath(new URL('./fixtures/appearance-browser-transfer-case.mjs', import.meta.url));
const cases = [
  ['identity', 'identity'], ['rootindex', 'index'], ['shardindex', 'index'], ['coding', 'coding'],
  ['raw', 'raw'], ['match', 'match'], ['rootbudget', 'budget'], ['shardbudget', 'budget'], ['sum', 'sum'],
  ['rootabort', 'rootabort'], ['shardabort', 'shardabort'], ['rootshared', 'rootshared'], ['shardshared', 'shardshared'],
  ['rootatomic', 'atomic'], ['shardatomic', 'atomic'], ['rootstale', 'rootstale'], ['shardstale', 'shardstale'],
];
function run(mode: string, mutation = 'baseline') {
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', child, mode, mutation], { encoding: 'utf8', timeout: 30000 });
  expect(result.error).toBeUndefined(); expect(result.signal).toBeNull();
  expect(result.stderr).not.toMatch(/SyntaxError|ERR_MODULE_NOT_FOUND|MUTATION_ANCHOR_NOT_FOUND|ReferenceError|TypeError/);
  return result;
}
it.each(cases)('transfer %s reaches its real public loader baseline', mode => {
  const result = run(mode);
  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(result.stdout).toContain('BROWSER_TRANSFER_CASE_PASS ' + mode);
}, 30000);
it.each(cases)('transfer %s kills in-memory %s by assertion rather than tool failure', (mode, mutation) => {
  const result = run(mode, mutation);
  expect(result.stdout).toContain('MUTATION_APPLIED ' + mutation);
  expect(result.status, result.stdout + result.stderr).toBe(1);
  expect(result.stderr).toContain('AssertionError');
}, 30000);
