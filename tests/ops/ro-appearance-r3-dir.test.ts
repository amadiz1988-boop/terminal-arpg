import { it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { directionCase, invalidCase, stopCase, metadataCase, cliCase, allDirectionsCase } from './fixtures/ro-appearance-r3-dir-case.mjs';

it('r3 splits only oversized groups by original ACT direction, preserving mixed group refs and actual h16 accounting', directionCase, 60000);
for (const mode of ['missing', 'swapped', 'mixed', 'group-dir', 'extra', 'wrong-group', 'accounting']) {
  it(`r3 strictly rejects ${mode} direction refs with valid hashes and assetSet`, () => invalidCase(mode), 60000);
}
it('r3 direction identity does not depend on object key order', () => invalidCase('reordered'), 60000);
it('r3 reports every oversized direction and writes nothing even for a late failure', stopCase, 60000);
it('r3 strictly validates direction pack metadata and makePack selection', metadataCase);
it('r3 existing CLI validates every source direction through writer, consumer and golden', cliCase, 65000);
it('r3 accepts an entry containing only explicit group-dir refs', allDirectionsCase, 60000);

const mutations = [
  ['producer omits dir7', 'pack', '(_, dir) => makePack(spr, asset.act, pack.groups, asset.palette, dir)', '(_, dir) => makePack(spr, asset.act, pack.groups, asset.palette, dir === 7 ? 6 : dir)', 'direction'],
  ['producer swaps direction keys', 'pack', 'grouped.objects[`${groups[0]}|${pack.dir}`]', 'grouped.objects[`${groups[0]}|${pack.dir ^ 1}`]', 'direction'],
  ['producer reads wrong source direction', 'pack', '[act.actions[GROUPS[group] + direction]]', '[act.actions[GROUPS[group] + ((direction + 1) % 8)]]', 'direction'],
  ['consumer ignores missing direction', 'consumer', 'for (const key of expected)', 'for (const key of expected.filter(key => own(entry.objects, key)))', 'missing', "keys(entry.objects, expected, [], 'direction group objects');"],
  ['consumer ignores direction binding', 'consumer', "check(dir === undefined ? meta.v === 1 : meta.v === 2 && meta.dir === dir && meta.group === names[0], 'reference direction does not match pack');", "check(true, 'reference direction does not match pack');", 'swapped'],
  ['consumer misreads group and group-dir mixed refs', 'consumer', "keys(entry.objects, expected, [], 'direction group objects');", '/* accepts mixed reference keys */', 'mixed'],
  ['writer skips all direction preflight', 'pack', 'if (split) for (const pack of packs)', 'if (false) for (const pack of packs)', 'stop'],
  ['writer splits even small groups', 'pack', 'encode(pack.bytes).length <= LIMITS.objEncMax ? [pack]', 'false ? [pack]', 'direction'],
] as const;
for (const [label, file, from, to, mode, remove] of mutations) it(`r3 kills ${label}`, () => {
  const hook = `import {registerHooks} from 'node:module'; registerHooks({load(url,context,next){const r=next(url,context);if(!url.endsWith('/ro-appearance-${file}.mjs'))return r;let s=String(r.source).replaceAll('\\r\\n','\\n');const from=${JSON.stringify(from)},remove=${JSON.stringify(remove ?? null)};if(s.split(from).length!==2)throw Error('MUTATION_ANCHOR_INVALID');s=s.replace(from,()=>${JSON.stringify(to)});if(remove){if(s.split(remove).length!==2)throw Error('MUTATION_ANCHOR_INVALID');s=s.replace(remove,'');}console.error('MUTATION_APPLIED');return {...r,source:s};}});`;
  const probe = fileURLToPath(new URL('./fixtures/ro-appearance-r3-dir-case.mjs', import.meta.url));
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', `data:text/javascript,${encodeURIComponent(hook)}`, probe, mode], { encoding: 'utf8', timeout: 60000 });
  expect(result.error).toBeUndefined(); expect(result.signal).toBeNull();
  expect(result.stderr).toContain('MUTATION_APPLIED');
  expect(result.stderr).not.toMatch(/MUTATION_ANCHOR_INVALID|SyntaxError|ERR_MODULE_NOT_FOUND|ReferenceError|TypeError/);
  expect(result.status, label).not.toBe(0);
  console.log(`R3_MUTANT_KILLED ${label} applied=true rc=${result.status}`);
}, 65000);
