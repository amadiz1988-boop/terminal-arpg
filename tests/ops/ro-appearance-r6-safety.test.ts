import { test, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { emptyCase, aggregateCase, malformedCase } from './fixtures/ro-appearance-empty-actions-case.mjs';
test('empty directions are ACTION_MISSING across all asset kinds', emptyCase, 120000);
test('aggregate decoded cap cannot hide oversize direction deferral', aggregateCase, 120000);
test('invalid transforms are rejected rather than deferred', malformedCase, 120000);
const mutations = [
  ['empty', '[0, 1, 2, 3, 4, 5, 6, 7].every(dir => actions[actionSlot(actions.length, GROUPS[group], dir)].frames.length > 0)', 'true'],
  ['aggregate', "if (!deferOversize || error.message !== 'CAP_EXCEEDED decoded pixels') throw error;", 'throw error;'],
  ['malformed', 'parsePack(directional.bytes);', 'void directional;'],
];
for (const [mode, from, to] of mutations) test(`r6 safety kills ${mode}`, () => {
  const hook = `import {registerHooks} from 'node:module';registerHooks({load(u,c,n){const r=n(u,c);if(!u.endsWith('/ro-appearance-pack.mjs'))return r;let s=String(r.source).replaceAll('\\r\\n','\\n');const a=${JSON.stringify(from)},b=${JSON.stringify(to)};if(s.split(a).length!==2)throw Error('MUTATION_ANCHOR_INVALID');console.error('MUTATION_APPLIED');return {...r,source:s.replace(a,b)};}});`;
  const r = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', `data:text/javascript,${encodeURIComponent(hook)}`, fileURLToPath(new URL('./fixtures/ro-appearance-empty-actions-case.mjs', import.meta.url)), mode], { encoding: 'utf8', timeout: 120000 });
  expect(r.error).toBeUndefined(); expect(r.signal).toBeNull(); expect(r.stderr).toContain('MUTATION_APPLIED');
  expect(r.stderr).not.toMatch(/MUTATION_ANCHOR_INVALID|SyntaxError|ERR_MODULE_NOT_FOUND|ReferenceError|TypeError/);
  expect(r.status).not.toBe(0); console.log(`R6_SAFETY_MUTANT_KILLED ${mode} rc=${r.status}`);
}, 125000);
