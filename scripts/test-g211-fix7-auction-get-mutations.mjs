// G8L-211 fix7: bounded in-memory mutation of actual auction/mail modules.
import {spawnSync} from 'node:child_process';
import {readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync} from 'node:fs';
import {freemem} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
const args = process.argv.slice(2), option = name => args[args.indexOf(name) + 1];
const scratchpad = option('--scratchpad');
const evidence = args.includes('--evidence') ? option('--evidence') : null;
if (evidence) mkdirSync(evidence, {recursive: true});
if (!args.includes('--scratchpad') || !scratchpad) throw new Error('--scratchpad required');
const root = fileURLToPath(new URL('..', import.meta.url));
const directory = mkdtempSync(join(scratchpad, 'auction-get-mutations-'));
const auction = new URL('../ops/ro-stack/dashboard/auction-client.mjs', import.meta.url).href;
const mail = new URL('../ops/ro-stack/dashboard/mail-panel.mjs', import.meta.url).href;
const bootstrap = new URL('../ops/ro-stack/dashboard/poc/auction-v1/live-bootstrap.mjs', import.meta.url).href;
const mutants = [
  ['unbounded-get', auction, 'else ({response, data} = await readResponseJson(fetcher, url, {signal: signal ?? readSignal()}));', 'else { response = await fetcher(url, {}); data = await response.json(); }'],
  ['detach-leaks-get', auction, 'reads?.abort(); reads = null;', 'reads = null;'],
  ['result-signal-lost', auction, 'null, scope.signal);', 'null);'],
  ['timeout-code-leaks', mail, "ReasonText.display(code, 'mail', ReasonText.GENERIC) || ReasonText.GENERIC", 'code'],
  ['http-code-lost', auction, 'data.code || data.error || `HTTP_${response.status}`', 'data.error || `HTTP_${response.status}`'],
  ['readback-timeout-no-update', auction, 'result.reason = error.message; update(result);', 'result.reason = error.message;'],
  ['readback-canceled-generation-emits', auction, 'if (!current()) return null;\n      result.reason = error.message;', 'result.reason = error.message;'],
  ['readback-timeout-clears-pending', auction, 'result.reason = error.message; update(result);', 'storage.removeItem(pendingKey); result.reason = error.message; update(result);'],
  ['opening-timeout-no-manual-button', bootstrap, "if (error.code === 'READ_TIMEOUT') {", 'if (false) {'],
  ['opening-clicks-not-coalesced', bootstrap, 'if (opening || !current()) return;', 'if (!current()) return;'],
  ['opening-busy-not-visible', bootstrap, 'if (retryButton) retryButton.disabled = true;', 'if (retryButton) retryButton.disabled = false;'],
  ['opening-timeout-keeps-busy', bootstrap, '} finally { if (lifetime === origin) opening = false; }', '} finally { if (lifetime === origin) opening = true; }'],
  ['opening-cancel-redraws-error', bootstrap, 'catch (error) {\n    if (!owns()) return;', 'catch (error) {'],
  ['opening-close-can-reenter', bootstrap, "const close = () => { suspend();", 'const close = () => {'],
  ['opening-timeout-code-leaks', bootstrap, "READ_TIMEOUT: '讀取逾時，請按「重新整理」手動再讀一次。',", "READ_TIMEOUT: 'READ_TIMEOUT',"],
];
const hook = join(directory, 'hook.mjs');
writeFileSync(hook, `import {registerHooks} from 'node:module';
registerHooks({load(url, context, next) { const result = next(url, context); if (url.split('?')[0] !== process.env.MUTATION_URL) return result; const source = String(result.source).replaceAll('\\r\\n', '\\n'), from = process.env.MUTATION_FROM; if (source.split(from).length !== 2) throw new Error('anchor not unique'); return {...result, source: source.replace(from, () => process.env.MUTATION_TO)}; }});\n`);
function run(mutant) {
  if (freemem() < 4 * 2 ** 30) throw new Error('STOP: available memory below 6.4 GiB');
  const env = {...process.env, NODE_OPTIONS: '--max-old-space-size=2048'};
  if (mutant) Object.assign(env, {MUTATION_URL: mutant[1], MUTATION_FROM: mutant[2], MUTATION_TO: mutant[3]});
  const result = spawnSync(process.execPath, ['--max-old-space-size=2048', ...(mutant ? ['--import', pathToFileURL(hook).href] : []), '--test', '--test-concurrency=1', '--test-timeout=10000', 'scripts/test-g211-fix7-auction-get.mjs', 'scripts/test-g211-fix7-auction-bootstrap.mjs'], {cwd: root, env, encoding: 'utf8', timeout: 20000, maxBuffer: 1024 * 1024, windowsHide: true});
  const text = result.stdout + result.stderr;
  if (evidence) writeFileSync(join(evidence, `auction-followup-mutation-${mutant?.[0] ?? 'baseline'}.log`), text);
  if (result.error || result.signal) throw new Error('child infrastructure failure: ' + (result.error?.message ?? result.signal));
  if (freemem() < 4 * 2 ** 30) throw new Error('STOP: available memory below 6.4 GiB');
  return {...result, text};
}
try {
  const baseline = run();
  if (baseline.status !== 0) { console.log(baseline.text); throw new Error('unmutated baseline failed'); }
  console.log('baseline PASS');
  for (const mutant of mutants) {
    const source = readFileSync(fileURLToPath(mutant[1]), 'utf8').replaceAll('\r\n', '\n');
    if (source.split(mutant[2]).length !== 2) throw new Error('anchor not unique: ' + mutant[0]);
    const result = run(mutant);
    if (result.status !== 1 || !result.text.includes('AssertionError') || /SyntaxError|ReferenceError|testTimeoutFailure/.test(result.text)) {
      console.log(result.text); throw new Error('SURVIVED/INVALID ' + mutant[0]);
    }
    console.log('KILLED assertion ' + mutant[0]);
  }
  console.log(`mutants=${mutants.length} killed=${mutants.length} survived=0`);
} finally { rmSync(directory, {recursive: true, force: true}); }
