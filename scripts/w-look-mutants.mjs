// W-LOOK: mutate imports and VM fixture reads in memory; never write mutant product files.
import fs from 'node:fs';
import {registerHooks, syncBuiltinESMExports} from 'node:module';
import {spawnSync, execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..',import.meta.url));
const self = fileURLToPath(import.meta.url);
const spec = process.env.W_LOOK_MUTANT ? JSON.parse(process.env.W_LOOK_MUTANT) : null;
const mutants = [
  ['tuple length', 'dashboard/state-delta.js', 'value.length !== 12', 'value.length !== 11'],
  ['tuple integers', 'dashboard/state-delta.js', '!Array.from(value).every(Number.isInteger)', 'false'],
  ['tuple field order', 'dashboard/state-delta.js', "'job', 'hair', 'weapon', 'shield'", "'job', 'weapon', 'hair', 'shield'"],
  ['client projection', 'dashboard/state-delta.js', 'if (look) character.look = look;', 'if (false) character.look = look;'],
  ['server retains invalid', 'dashboard-push-read-model.mjs', 'if (look) entry.look = look;', 'entry.look = look;'],
  ['server projection', 'dashboard-push-read-model.mjs', 'if (look) result.look = look;', 'if (false) result.look = look;'],
  ['API assembly', 'state-route.mjs', '...(derived.look ? {look: derived.look} : {}),', '...{},'],
  ['browser authoritative look', 'dashboard/ro-asset-resolver.js', 'if (character.look && lookQueries)', 'if (false)'],
  ['authored weapon asset', 'dashboard/ro-asset-resolver.js', 'asset?.key ?? weaponKeys[result.spriteId]', 'weaponKeys[result.spriteId]'],
  ['small shield', 'dashboard/ro-asset-resolver.js', "const shieldKeys = {1:'guard'", "const shieldKeys = {1:'dagger'"],
  ['Native sex', 'dashboard/ro-asset-resolver.js', "query('sex').spriteId === 0", "query('sex').spriteId !== 0"],
  ['look preload identity', 'dashboard/player-showcase.js', '${JSON.stringify(c.look)}', 'cold'],
  ['hair zero rig', 'dashboard/paperdoll-fit.js', 'look?.hair === 0', 'false'],
  ['hair zero passed to rig', 'dashboard/player-showcase.js', 'look: c.look, sources:', 'sources:'],
  ['hair zero renderer', 'dashboard/player-showcase.js', ') || c.look?.hair === 0;', ');'],
  ['cancel pending rig on cache hit', 'dashboard/player-showcase.js', 'const generation = ++characterShowcase.preloadGeneration;', 'const generation = characterShowcase.preloadGeneration;'],
  ['hidden full stage', 'dashboard/player-showcase.js', "stage.style.visibility = c.look?.job === 32767 ? 'hidden' : '';", "stage.style.visibility = '';"],
];
if (spec) {
  const originalRead = fs.readFileSync;
  function transform(source, path) {
    if (!String(path).replaceAll('\\','/').endsWith('/ops/ro-stack/' + spec.file)) return source;
    const text = String(source);
    if (spec.baseline) return execFileSync('git',['show','0186df3524820f08fc73fddd9caa094434c48a46:ops/ro-stack/'+spec.file],{cwd:root,encoding:'utf8'});
    if (!text.includes(spec.from)) throw new Error('W_LOOK_MUTANT_ANCHOR: '+spec.file);
    return text.replace(spec.from,spec.to);
  }
  fs.readFileSync = function(path,options) {
    const result = originalRead.call(this,path,options);
    const changed = transform(result,path instanceof URL ? fileURLToPath(path) : path);
    return Buffer.isBuffer(result) ? Buffer.from(changed) : changed;
  };
  syncBuiltinESMExports();
  registerHooks({load(url,context,next) {
    const result = next(url,context);
    if (url.startsWith('file:') && result.source != null)
      return {...result,source:transform(result.source,fileURLToPath(url))};
    return result;
  }});
} else {
  const results = [];
  for (const [name,file,from,to] of mutants) {
    const result = spawnSync(process.execPath,['--import',self,'--test','--test-timeout=120000','scripts/test-g211-w-look.mjs'],{
      cwd:root,encoding:'utf8',windowsHide:true,timeout:130000,env:{...process.env,W_LOOK_MUTANT:JSON.stringify({file,from,to})},
    });
    const output = result.stdout + result.stderr;
    const killed = result.status === 1 && /fail [1-9]/.test(output) && !/W_LOOK_MUTANT_ANCHOR|SyntaxError|ERR_MODULE_NOT_FOUND/.test(output);
    results.push({name,killed,status:result.status});
    console.log(JSON.stringify(results.at(-1)));
    if (!killed) console.log(output);
  }
  console.log(JSON.stringify({total:results.length,killed:results.filter(r=>r.killed).length,survived:results.filter(r=>!r.killed)}));
  process.exitCode = results.every(r=>r.killed) ? 0 : 1;
}
