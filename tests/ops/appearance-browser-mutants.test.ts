import { it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const child = fileURLToPath(new URL('./fixtures/appearance-browser-memory-case.mjs', import.meta.url));
function run(mode: string, mutation = 'baseline') {
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', child, mode, mutation], { encoding: 'utf8', timeout: 30000 });
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  expect(result.stderr).not.toMatch(/SyntaxError|ERR_MODULE_NOT_FOUND|MUTATION_ANCHOR_NOT_FOUND|ReferenceError|TypeError/);
  return result;
}
it.each(['colors', 'duplicate', 'priority', 'lru', 'reserve', 'root', 'rootcancel', 'overlap', 'overlapcap', 'partial', 'cancelled'])('memory %s child reaches its real public API baseline', mode => {
  const result = run(mode);
  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(result.stdout).toContain('BROWSER_MEMORY_CASE_PASS ' + mode);
}, 30000);
it.each([
  ['colors', 'colors'], ['duplicate', 'duplicate'], ['priority', 'priority'], ['priority', 'pin'],
  ['lru', 'lru'], ['lru', 'close'], ['reserve', 'reserve'],
  ['root', 'root'], ['rootcancel', 'rootcancel'], ['overlap', 'overlap'], ['overlap', 'discard'],
  ['overlapcap', 'overlapcap'], ['partial', 'partial'], ['partial', 'failurecpu'], ['cancelled', 'cancelled'],
])('public %s contract kills in-memory %s mutation with an assertion, not an import or syntax failure', (mode, mutation) => {
  const result = run(mode, mutation);
  expect(result.stdout).toContain('MUTATION_APPLIED ' + mutation);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('AssertionError');
}, 30000);
