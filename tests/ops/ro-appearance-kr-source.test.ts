import { it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { precedenceCase, cliCase } from './fixtures/ro-appearance-kr-source-case.mjs';
it('second client root: primary origin always wins, unknown origins and missing roots are refused', precedenceCase);
it('second client root fills only absent paths through the existing CLI and records origin provenance', cliCase, 90000);
const mutations = [
  ['origin order ignored', 'source', 'if (!best || rank < best.rank) best = { variant, rank };', 'if (!best) best = { variant, rank };', 'precedence'],
  ['unknown origin accepted', 'source', 'if (rank < 0) throw', 'if (false) throw', 'precedence'],
  ['provenance drops origin', 'source', 'return { path, origin: originOf(variant), source:', 'return { path, source:', 'precedence'],
  ['second root read from primary root', 'source', 'return join(roots.rawKr, ...parts);', 'return join(roots.raw, ...parts);', 'cli'],
  ['origin counts lose second root', 'source', 'counts[origin] = (counts[origin] ?? 0) + 1;', 'counts.primary = (counts.primary ?? 0) + 1;', 'cli'],
  ['checkpoint drops origins', 'inventory', 'origins.set(path, variant.origin ?? \'primary\');', '', 'cli'],
] as const;
for (const [label, file, from, to, mode] of mutations) it(`kr source kills ${label}`, () => {
  const hook = `import {registerHooks} from 'node:module';registerHooks({load(url,c,next){const r=next(url,c);if(!url.endsWith('/ro-appearance-${file}.mjs'))return r;let s=String(r.source).replaceAll('\\r\\n','\\n');const f=${JSON.stringify(from)};if(s.split(f).length!==2)throw Error('MUTATION_ANCHOR_INVALID');s=s.replace(f,()=>${JSON.stringify(to)});console.error('MUTATION_APPLIED');return {...r,source:s};}});`;
  const probe = fileURLToPath(new URL('./fixtures/ro-appearance-kr-source-case.mjs', import.meta.url));
  const r = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', `data:text/javascript,${encodeURIComponent(hook)}`, probe, mode], { encoding: 'utf8', timeout: 90000 });
  expect(r.error).toBeUndefined(); expect(r.signal).toBeNull();
  expect(r.stderr).toContain('MUTATION_APPLIED');
  expect(r.stderr).not.toMatch(/MUTATION_ANCHOR_INVALID|SyntaxError|ERR_MODULE_NOT_FOUND|ReferenceError/);
  expect(r.status, label).not.toBe(0);
}, 95000);
