import { it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { deferredCase, cliCase } from './fixtures/ro-appearance-r6-case.mjs';
it('r6 defers a whole oversized view-sex before any writes, preserves siblings and reports every direction', deferredCase, 60000);
it('r6 shard CLI continues, checkpoints and assembles the deferred list without residual objects', cliCase, 120000);
const mutations = [
  ['omitted deferred view', 'pack', 'oversizeDeferred.push(', 'false && oversizeDeferred.push(', 'deferred'],
  ['omitted checkpoint diagnostic', 'inventory', 'oversizeDeferred: built.oversizeDeferred,', 'oversizeDeferred: [],', 'cli'],
  ['omitted assembled diagnostic', 'inventory', 'oversizeDeferred: parts.flatMap(p => p.oversizeDeferred ?? []),', 'oversizeDeferred: [],', 'cli'],
  ['writes deferred view', 'pack', 'if (deferOversize && oversized.length)', 'if (false && oversized.length)', 'deferred'],
] as const;
for (const [label, file, from, to, mode] of mutations) it(`r6 kills ${label}`, () => {
  const hook = `import {registerHooks} from 'node:module';registerHooks({load(url,c,next){const r=next(url,c);if(!url.endsWith('/ro-appearance-${file}.mjs'))return r;let s=String(r.source).replaceAll('\\r\\n','\\n');const f=${JSON.stringify(from)};if(s.split(f).length!==2)throw Error('MUTATION_ANCHOR_INVALID');s=s.replace(f,()=>${JSON.stringify(to)});console.error('MUTATION_APPLIED');return {...r,source:s};}});`;
  const hookUrl = `data:text/javascript,${encodeURIComponent(hook)}`;
  const probe = fileURLToPath(new URL('./fixtures/ro-appearance-r6-case.mjs', import.meta.url));
  const r = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', hookUrl, probe, mode], {
    encoding: 'utf8', timeout: 120000, env: { ...process.env, NODE_OPTIONS: `--import=${hookUrl}` },
  });
  expect(r.error).toBeUndefined(); expect(r.signal).toBeNull(); expect(r.stderr).toContain('MUTATION_APPLIED');
  expect(r.stderr).not.toMatch(/MUTATION_ANCHOR_INVALID|SyntaxError|ERR_MODULE_NOT_FOUND|ReferenceError|TypeError/);
  expect(r.status, label).not.toBe(0); console.log(`R6_MUTANT_KILLED ${label} rc=${r.status}`);
}, 125000);
