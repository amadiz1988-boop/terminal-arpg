#!/usr/bin/env node
// G8L-211 W-RESULT-a mutation test: each key change gets one broken in-memory copy; the named tests must FAIL (killed), the unmutated run must PASS.
// Child processes intercept fs.readFileSync / the module loader for the mutated file only; nothing is written back. A timeout, a syntax error
// or an anchor drift is not a kill.   node scripts/test-w-result-a-mutations.mjs
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import {ensureFreeMemory} from './lib/resource-wait.mjs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dash = (p) => join(root, 'ops/ro-stack/dashboard', p);
const K1 = ['scripts/test-w-result-a-k1-command-bus.mjs'], K2 = ['scripts/test-w-result-a-k2-stat-accept.mjs'], K3 = ['scripts/test-w-result-a-k3-reset-text.mjs'],
  TEXT = ['scripts/test-w-result-a-reason-text.mjs'], TABLE = ['scripts/test-w-result-a-single-table.mjs'], MINOR = ['scripts/test-w-result-a-minor-fixes.mjs'];
const generated = readFileSync(dash('reason-text.generated.mjs'), 'utf8');
const sortedTail = /"([A-Z_]+)","WORLD_MAP_TELEPORT_RESULT_UNKNOWN"\]/.exec(generated);
if (!sortedTail) throw new Error('uncertain list anchor not found');
// [name, file, tests, find, replace]
const MUTANTS = [
  ['K1: the first terminal no longer wins', 'state-delta.js', K1, 'if (prior && rankOf(prior) === 2) { // K1', 'if (false) { // K1'],
  ['K1: stage is not part of the dedupe key', 'state-delta.js', K1, '(rankOf(command) === 2 || (prior.stage ?? null) === (command.stage ?? null))) {', 'true) {'],
  ['K1: a dropped terminal is not counted', 'state-delta.js', K1, 'conflictCount += 1; conflictLog.push(entry);', 'conflictLog.push(entry);'],
  ['K1: onConflict is never called', 'state-delta.js', K1, '          conflictListener?.(entry);\n', ''],
  ['K1: the conflict log is unbounded', 'state-delta.js', K1, 'if (conflictLog.length > CONFLICT_LOG_MAX) conflictLog.shift();', ''],
  // G8L-211: a 202 accept now marks the intent awaiting the pushed Native result (app.js processStatCommandQueue) instead of
  // setting intent.confirmed. The mutant still treats that accept as the confirmation, which is exactly what K2 forbids.
  ['K2: a 202 accept confirms the stat intent', 'app.js', K2, 'intent.awaitingLive = result?.accepted === true;',
    "intent.awaitingLive = result?.accepted === true; if (result?.accepted === true || result?.command?.status === 'CONFIRMED' || result?.character) settleStatIntent(intent, { accepted: true, commandId: intent.commandId });"],
  ['K3: a refused reset prints the code', 'player-account.js', K3, "globalThis.ReasonText.text(row.reasonCode, 'base')", 'row.reasonCode'],
  ['m6: a reset reads the any chain again', 'player-account.js', K3, "globalThis.ReasonText.text(row.reasonCode, 'base')", 'globalThis.ReasonText.text(row.reasonCode)'],
  ['m1: the hunt button message falls back to the raw code', 'app.js', MINOR, "return !text || /^[A-Za-z0-9_.:= -]+$/.test(text) ? '這次操作沒有完成，請稍後再試' : reason;", 'return reason;'],
  ['m5: a different Native file passes the pin check', '../../../scripts/gen-reason-text.mjs', MINOR, 'return native === pinned ? [] :', 'return true ? [] :'],
  ['m7: the generator --check step is dropped from notify', '../../../scripts/notify-suite.json', MINOR, '"scripts/gen-reason-text.mjs"', '"scripts/check-no-state-polling.mjs"'],
  ['K3: an uncertain closed reset says "failed"', 'player-account.js', K3, "const closed = globalThis.StateDelta.commandOutcome(row) === 'UNKNOWN_CLOSED';", 'const closed = false;'],
  ['K4: the generated UNCERTAIN list loses WORLD_MAP_TELEPORT_RESULT_UNKNOWN', 'reason-text.generated.mjs', TEXT, sortedTail[0], `"${sortedTail[1]}"]`],
  ['K4: command-outcome.mjs keeps a hand list again', 'command-outcome.mjs', TEXT, 'export const UNCERTAIN_REASONS = ReasonText.UNCERTAIN;', "export const UNCERTAIN_REASONS = Object.freeze(new Set(['SERVICE_ENTRY_RESULT_UNKNOWN']));"],
  ['K4: the page keeps a hand list again', 'state-delta.js', TEXT, 'const UNCERTAIN_REASONS = ReasonText.UNCERTAIN, PROGRESS_REASONS = ReasonText.PROGRESS;', "const UNCERTAIN_REASONS = new Set(['SERVICE_ENTRY_RESULT_UNKNOWN']), PROGRESS_REASONS = ReasonText.PROGRESS;"],
  ['K5: an unknown code shows itself', 'reason-text.generated.mjs', [...TEXT, ...TABLE], 'PROGRESS.has(key) ? DATA.progressText : DATA.generic;', 'PROGRESS.has(key) ? DATA.progressText : key;'],
  ['K5: display lets an English message through', 'reason-text.generated.mjs', TABLE, ": /[\\u4e00-\\u9fff]/.test(raw) ? raw : fallback;", ': raw;'],
  ['K5: service entry reads another scope', 'service-entry-messages.mjs', TABLE, "ReasonText.scope('serviceEntry')", "ReasonText.scope('teleport')"],
  ['K5: item refusal skips the item scope', 'state-delta-commands.js', TABLE, "root.ReasonText.known(code, 'item')", "root.ReasonText.known(code, 'base')"],
  ['K5: skill refusal loses the lower-cased lookup', 'app.js', TABLE, " ?? words.known(code.toLowerCase(), 'skill')", ''],
  ['K5: mail shows the code', 'mail-panel.mjs', TABLE, "ReasonText.display(code, 'mail', ReasonText.GENERIC) || ReasonText.GENERIC", 'code'],
];
const run = (tests, hook = null) => {
  ensureFreeMemory(4 * 2 ** 30);
  return spawnSync(process.execPath, ['--max-old-space-size=2048',
    ...(hook ? ['--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64')] : []),
    '--test', '--test-concurrency=1', '--test-timeout=30000', ...tests],
  { cwd: root, encoding: 'utf8', timeout: 180_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
};
const baseline = run([...new Set(MUTANTS.flatMap(([, , tests]) => tests))]);
console.log(`baseline (unmutated) ${baseline.status === 0 ? 'PASS' : 'FAIL'}`);
if (baseline.status !== 0) { console.log((baseline.stdout ?? '').slice(-3000)); process.exit(1); }
let survived = 0;
for (const [name, rel, tests, find, replace] of MUTANTS) {
  const file = dash(rel), text = readFileSync(file, 'utf8');
  if (text.split(find).length !== 2) throw new Error(`mutation anchor not unique: ${name}`);
  const hook = `import fs from 'node:fs';
    import {registerHooks,syncBuiltinESMExports} from 'node:module';
    import {fileURLToPath} from 'node:url';import {resolve} from 'node:path';
    const file=${JSON.stringify(file)},from=${JSON.stringify(find)},to=${JSON.stringify(replace)};
    const own=path=>{try{return resolve(path instanceof URL?fileURLToPath(path):path)===file;}catch{return false;}};
    const mutate=source=>{const value=String(source);if(value.split(from).length!==2)throw Error('mutation anchor drift');return value.replace(from,()=>to);};
    const read=fs.readFileSync;fs.readFileSync=function(path,...args){const value=read.call(this,path,...args);if(!own(path))return value;const changed=mutate(value);return Buffer.isBuffer(value)?Buffer.from(changed):changed;};
    syncBuiltinESMExports();
    registerHooks({load(url,context,next){const result=next(url,context);return own(new URL(url))?{...result,source:mutate(result.source)}:result;}});`;
  const child = run(tests, hook), output = (child.stdout ?? '') + (child.stderr ?? '');
  const killed = !child.error && !child.signal && !/SyntaxError|ReferenceError|TypeError|RangeError|mutation anchor drift|test timed out|testTimeoutFailure|ERR_TEST_TIMEOUT|cancelledByParent/.test(output)
    && child.status === 1 && /AssertionError|ERR_ASSERTION/.test(output);
  if (!killed) { survived += 1; console.log(output.slice(-2000)); }
  console.log(`${killed ? 'KILLED  ' : 'SURVIVED'} ${name} (${rel}) <- ${tests.join(' ')}`);
}
console.log(`mutants ${MUTANTS.length}, survived ${survived}`);
process.exit(survived ? 1 : 0);
