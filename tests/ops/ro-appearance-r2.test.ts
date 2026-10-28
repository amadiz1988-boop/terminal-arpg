import { it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { splitCase, invalidSplitCase, rgbaCase, indexedPaletteCase } from './fixtures/ro-appearance-r2-case.mjs';

it('r2 splits only oversized head/robe packs by action, preserves small single objects and assembles every reference', splitCase, 60000);
for (const mode of ['missing', 'swapped', 'flags', 'extra']) {
  it(`r2 rejects ${mode} group references even with freshly hashed indexes`, () => invalidSplitCase(mode), 60000);
}
it('r2 reads RGBA-only SPR to its actual length, with or without an unused palette', rgbaCase);
it('r2 still rejects indexed SPR without its full 1024-byte palette', indexedPaletteCase);

const mutations = [
  ['writer skips split preflight', 'pack', 'if (split) for (const pack of packs)', 'if (false) for (const pack of packs)', 'split'],
  ['producer drops walk', 'pack', 'available.map(g => makePack(spr, asset.act, [g], asset.palette))', "available.filter(g => g !== 'walk').map(g => makePack(spr, asset.act, [g], asset.palette))", 'split'],
  ['producer swaps group keys', 'pack', 'grouped.objects[groups[0]] =', "grouped.objects[({stand:'walk',walk:'stand'})[groups[0]] ?? groups[0]] =", 'split'],
  ['consumer ignores missing group', 'consumer', "keys(entry.objects, names, [], 'group objects');\n      for (const group of names)", "keys(entry.objects, Object.keys(entry.objects), [], 'group objects');\n      for (const group of names.filter(g => own(entry.objects, g)))", 'missing'],
  ['consumer ignores key to pack group', 'consumer', "check(actual.length === names.length && actual.every((name, i) => name === [...names].sort()[i]), 'reference groups do not match pack');", "check(true, 'reference groups do not match pack');", 'swapped'],
  ['writer truncates RGBA at palette boundary', 'pack', 'count > 0 ? b.length - 1024 : b.length', 'b.length - 1024', 'rgba'],
  ['consumer truncates RGBA at palette boundary', 'consumer', 'indexedCount > 0 ? bytes.length - 1024 : bytes.length', 'bytes.length - 1024', 'rgba'],
  ['writer allows indexed without palette', 'pack', 'count > 0 ? b.length - 1024 : b.length', 'b.length', 'indexed'],
  ['consumer allows indexed without palette', 'consumer', 'indexedCount > 0 ? bytes.length - 1024 : bytes.length', 'bytes.length', 'indexed'],
] as const;
for (const [label, file, from, to, mode] of mutations) it(`r2 kills ${label}`, () => {
  const hook = `import {registerHooks} from 'node:module'; registerHooks({load(url,context,next){const r=next(url,context);if(!url.endsWith('/ro-appearance-${file}.mjs'))return r;const s=String(r.source).replaceAll('\\r\\n','\\n'),from=${JSON.stringify(from)};if(s.split(from).length!==2)throw Error('MUTATION_ANCHOR_INVALID');console.error('MUTATION_APPLIED');return {...r,source:s.replace(from,()=>${JSON.stringify(to)})};}});`;
  const probe = fileURLToPath(new URL('./fixtures/ro-appearance-r2-case.mjs', import.meta.url));
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', `data:text/javascript,${encodeURIComponent(hook)}`, probe, mode], { encoding: 'utf8', timeout: 60000 });
  expect(result.error).toBeUndefined(); expect(result.signal).toBeNull();
  expect(result.stderr).toContain('MUTATION_APPLIED');
  expect(result.stderr).not.toMatch(/MUTATION_ANCHOR_INVALID|SyntaxError|ERR_MODULE_NOT_FOUND/);
  expect(result.status, label).not.toBe(0);
}, 65000);
