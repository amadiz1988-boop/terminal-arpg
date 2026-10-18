// G8L-211 fix7: bounded in-memory mutation of actual auction/mail modules.
import {spawnSync} from 'node:child_process';
import {readFileSync, writeFileSync, mkdtempSync, rmSync} from 'node:fs';
import {freemem} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
const args = process.argv.slice(2), option = name => args[args.indexOf(name) + 1];
const scratchpad = option('--scratchpad');
if (!args.includes('--scratchpad') || !scratchpad) throw new Error('--scratchpad required');
const root = fileURLToPath(new URL('..', import.meta.url));
const directory = mkdtempSync(join(scratchpad, 'auction-get-mutations-'));
const auction = new URL('../ops/ro-stack/dashboard/auction-client.mjs', import.meta.url).href;
const mail = new URL('../ops/ro-stack/dashboard/mail-panel.mjs', import.meta.url).href;
const mutants = [
  ['unbounded-get', auction, 'else ({response, data} = await readResponseJson(fetcher, url, {signal: signal ?? readSignal()}));', 'else { response = await fetcher(url, {}); data = await response.json(); }'],
  ['detach-leaks-get', auction, 'reads?.abort(); reads = null;', 'reads = null;'],
  ['result-signal-lost', auction, 'null, scope.signal);', 'null);'],
  ['timeout-code-leaks', mail, "READ_TIMEOUT: '讀取逾時，請按「重新整理」手動再讀一次。',", "READ_TIMEOUT: 'READ_TIMEOUT',"],
  ['http-code-lost', auction, 'data.code || data.error || `HTTP_${response.status}`', 'data.error || `HTTP_${response.status}`'],
];
const hook = join(directory, 'hook.mjs');
writeFileSync(hook, `import {registerHooks} from 'node:module';
registerHooks({load(url, context, next) { const result = next(url, context); if (url !== process.env.MUTATION_URL) return result; const source = String(result.source), from = process.env.MUTATION_FROM; if (source.split(from).length !== 2) throw new Error('anchor not unique'); return {...result, source: source.replace(from, () => process.env.MUTATION_TO)}; }});\n`);
function run(mutant) {
  if (freemem() < 6.4 * 2 ** 30) throw new Error('STOP: available memory below 6.4 GiB');
  const env = {...process.env, NODE_OPTIONS: '--max-old-space-size=2048'};
  if (mutant) Object.assign(env, {MUTATION_URL: mutant[1], MUTATION_FROM: mutant[2], MUTATION_TO: mutant[3]});
  const result = spawnSync(process.execPath, ['--max-old-space-size=2048', ...(mutant ? ['--import', pathToFileURL(hook).href] : []), '--test', '--test-timeout=10000', 'scripts/test-g211-fix7-auction-get.mjs'], {cwd: root, env, encoding: 'utf8', timeout: 20000, maxBuffer: 1024 * 1024, windowsHide: true});
  if (result.error || result.signal) throw new Error('child infrastructure failure: ' + (result.error?.message ?? result.signal));
  if (freemem() < 6.4 * 2 ** 30) throw new Error('STOP: available memory below 6.4 GiB');
  return {...result, text: result.stdout + result.stderr};
}
try {
  const baseline = run();
  if (baseline.status !== 0) { console.log(baseline.text); throw new Error('unmutated baseline failed'); }
  console.log('baseline PASS');
  for (const mutant of mutants) {
    const source = readFileSync(fileURLToPath(mutant[1]), 'utf8');
    if (source.split(mutant[2]).length !== 2) throw new Error('anchor not unique: ' + mutant[0]);
    const result = run(mutant);
    if (result.status !== 1 || !result.text.includes('AssertionError') || /SyntaxError|ReferenceError|testTimeoutFailure/.test(result.text)) {
      console.log(result.text); throw new Error('SURVIVED/INVALID ' + mutant[0]);
    }
    console.log('KILLED assertion ' + mutant[0]);
  }
  console.log(`mutants=${mutants.length} killed=${mutants.length} survived=0`);
} finally { rmSync(directory, {recursive: true, force: true}); }
