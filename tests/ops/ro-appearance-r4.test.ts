import { it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { exceptionCase, coloredDirectionCase, rootCase, g5Case, cliCase } from './fixtures/ro-appearance-r4-case.mjs';
it('r4 body/hair directions retain unique accounting and reject disguised or misbound exceptions', coloredDirectionCase, 60000);
it('G5 existing CLI builds hair and corrected mounted jobsex, assembles v2, preserves missing colour and resumes', cliCase, 65000);
it('r4 limits exceptions to metadata-v2 directions and reports bytes/splits through assembly', exceptionCase, 60000);
it('root v2 strictly validates both sex tables, preserves numeric v1 and resolves G1 look IDs', rootCase, 60000);
it('G5 selects 84 style-sex × 9 colours, mounted body PAL identity and decoded accounting', g5Case, 60000);
const mutations = [
  ['blanket 512 KiB', 'pack', 'return directional ? 524288 : LIMITS.objEncMax;', 'return 524288;', 'exception'],
  ['no direction exception', 'pack', 'return directional ? 524288 : LIMITS.objEncMax;', 'return LIMITS.objEncMax;', 'exception'],
  ['unbounded direction exception', 'pack', 'return directional ? 524288 : LIMITS.objEncMax;', 'return directional ? 1048576 : LIMITS.objEncMax;', 'exception'],
  ['lost exception report', 'pack', 'exceptions.push({ key:', 'false && exceptions.push({ key:', 'exception'],
  ['skips exception preflight', 'pack', 'if (split) for (const pack of packs)', 'if (false) for (const pack of packs)', 'exception'],
  ['ignore female table', 'consumer', 'for (const table of Object.values(root.hairMap)) validateHairMap(table);', 'validateHairMap(root.hairMap.M);', 'root'],
  ['wrong sex lookup', 'consumer', "sex === 'male' ? 'M' : 'F'", "sex === 'male' ? 'M' : 'M'", 'root'],
  ['flattened writer schema', 'pack', "if (hairMap.M && hairMap.F) root.schema = 'ro-appearance-root-v2';", "/* no schema migration */", 'root'],
  ['wrong PAL colour', 'inventory', 'endsWith(`_${color}.pal`)', 'endsWith(`_0.pal`)', 'g5'],
  ['external colour zero', 'inventory', 'color === 0 ? undefined :', 'false ? undefined :', 'g5'],
  ['missing ninth colour', 'inventory', 'palette?.colors ?? [0]', '(palette?.colors ?? [0]).filter(c => c !== 8)', 'g5'],
  ['merge decoded colour identities', 'consumer', 'decodedBytes += object.dec;', 'decodedBytes = object.dec;', 'g5'],
] as const;
for(const [label,file,from,to,mode] of mutations) it(`r4 kills ${label}`,()=>{
 const hook=`import {registerHooks} from 'node:module';registerHooks({load(url,c,next){const r=next(url,c);if(!url.endsWith('/ro-appearance-${file}.mjs'))return r;let s=String(r.source).replaceAll('\\r\\n','\\n');const f=${JSON.stringify(from)};if(s.split(f).length!==2)throw Error('MUTATION_ANCHOR_INVALID');s=s.replace(f,()=>${JSON.stringify(to)});console.error('MUTATION_APPLIED');return {...r,source:s};}});`;
 const probe=fileURLToPath(new URL('./fixtures/ro-appearance-r4-case.mjs',import.meta.url));
 const r=spawnSync(process.execPath,['--max-old-space-size=512','--import',`data:text/javascript,${encodeURIComponent(hook)}`,probe,mode],{encoding:'utf8',timeout:60000});
 expect(r.error).toBeUndefined();expect(r.signal).toBeNull();expect(r.stderr).toContain('MUTATION_APPLIED');expect(r.stderr).not.toMatch(/MUTATION_ANCHOR_INVALID|SyntaxError|ERR_MODULE_NOT_FOUND|ReferenceError|TypeError/);expect(r.status,label).not.toBe(0);console.log(`R4_MUTANT_KILLED ${label} rc=${r.status}`);
},65000);
