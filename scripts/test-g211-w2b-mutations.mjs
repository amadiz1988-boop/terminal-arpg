#!/usr/bin/env node
// G8L-211 W2-B 變異測試：每個關鍵改動各做一個「改壞」版本，對應測試必須 FAIL（killed）；原版必須 PASS。
// 每個子程序以 module hook／readFileSync 攔截改壞記憶體副本，不寫回產品檔；逾時或語法錯誤不算 killed。
//   node scripts/test-g211-w2b-mutations.mjs
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { freemem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dash = (p) => join(root, 'ops/ro-stack/dashboard', p);
const KAFRA = ['scripts/test-kafra-ui-outcome.mjs'], BUS = ['scripts/test-command-bus-rank.mjs'],
  HUB = ['scripts/test-world-tree-return-join.mjs'], ENTRY = ['scripts/test-service-entry-push.mjs'],
  CONSUMER = ['scripts/test-consumer-rejected.mjs'];
const MUTANTS = [
  ['kafra: PENDING reads nothing', 'kafra-ui.mjs', KAFRA, "if (outcome === 'PENDING') { this.emit('WAITING_CONFIRMATION'); return 'wait'; }", "if (outcome === 'PENDING') { await this.readback(); this.emit('WAITING_CONFIRMATION'); return 'wait'; }"],
  ['kafra: UNKNOWN_CLOSED clears (F18)', 'kafra-ui.mjs', KAFRA, "if (outcome === 'UNKNOWN_CLOSED') { this.clear(); this.emit('CLOSED', COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED); return 'stop'; }", "if (outcome === 'UNKNOWN_CLOSED') { this.emit('UNCERTAIN', COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED); return 'stop'; }"],
  ['kafra: UNCERTAIN keeps an observer', 'kafra-ui.mjs', KAFRA, '    this.observe(intent);\n', ''],
  ['kafra: stripped receipt compares the two slots', 'kafra-contract.mjs', KAFRA, "if (arrays.length === 0) return r;", "if (arrays.length === 0) return null;"],
  ['followCommand uses the POST response (C12)', 'command-wait.mjs', [...KAFRA, ...CONSUMER], 'let row = first?.commandId === commandId ? first : await read(), late = false;', 'let row = await read(), late = false;'],
  ['bus B6 rank', 'state-delta.js', BUS, '        if (prior && rankOf(command) < rankOf(prior)) return false;\n', ''],
  ['bus B2 dedupe', 'state-delta.js', BUS, "        if (prior && prior.status === command.status && (prior.reasonCode ?? null) === (command.reasonCode ?? null) &&\n          (rankOf(command) === 2 || (prior.stage ?? null) === (command.stage ?? null))) {", '        if (false) {'],
  ['bus B3 pending keeps UNCERTAIN', 'state-delta.js', BUS, '&& !isTerminal(seenEntry(id)?.command))', '&& !isSettled(seenEntry(id)?.command))'],
  ['waitJoin re-evaluates on live updates', 'state-delta.js', [...BUS, ...HUB], 'live.set(cid, next); evaluate((join) => join.charId === cid);', 'live.set(cid, next);'],
  ['C8 cr:1 replays', 'state-delta-commands.js', BUS, '        if (data?.cr === 1) return replay();\n', ''],
  ['player hunt stops at UNCERTAIN (B4)', 'state-delta-commands.js', CONSUMER, ': await followResult(command.commandId, {bus, until: bus.isSettled, charId: command.charId,', ': await followResult(command.commandId, {bus, charId: command.charId,'],
  ['hub return needs mode PERSISTENT_IDLE', 'world-tree-return.mjs', HUB, "(live.mode === 'PERSISTENT_IDLE' || (live.mode === undefined", "(true || (live.mode === undefined"],
  ['hub return fails on a REJECTED row', 'world-tree-return.mjs', HUB, "const failed = command => own(command) && ['REJECTED','UNKNOWN_CLOSED'].includes(commandOutcome(command));", 'const failed = () => false;'],
  ['service entry: live verdict refuses a left character', 'service-entry-contract.mjs', ENTRY, "  if (rev !== null && rev > r.resultingRevision && (live.map !== r.targetMap || LEFT_MODES.has(live.mode)))\n    return 'SERVICE_CHARACTER_UNAVAILABLE';\n", ''],
  ['service entry: REJECTED frees the request id', 'service-entry-session.mjs', ENTRY, "        if (outcome === 'REJECTED' || outcome === 'UNKNOWN_CLOSED') {\n          this.storage.removeItem(key(charId));", "        if (outcome === 'REJECTED' || outcome === 'UNKNOWN_CLOSED') {"],
  // PR #372: a new entry emits READY from the confirmed receipt and returns before any service read.
  // Removing that return makes the entry read the service list and carry it, which the push test forbids.
  ['service entry: a new entry opens before any service read', 'service-entry-session.mjs', ENTRY, "this.emit('READY', {receipt: command.receipt, mediaResult, isCurrent:openingCurrent}); return true;", "this.emit('READY', {receipt: command.receipt, mediaResult, isCurrent:openingCurrent});"],
  ['refine: UNKNOWN_CLOSED is not a failure', 'refine-session.mjs', CONSUMER, "if(outcome==='UNKNOWN_CLOSED'){this.finish('CLOSED',COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED);return 'stop';}", ''],
  ['job change takes the POST response', 'job-change-session.mjs', CONSUMER, 'await followCommand({first: posted,', 'await followCommand({first: null,'],
  ['job change: UNKNOWN_CLOSED is CLOSED (b3)', 'job-change-session.mjs', CONSUMER, "notify('CLOSED', COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED);", "notify('REJECTED', {...command, reasonCode: COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED});"],
  ['hunt refusal never shows a raw code (b2)', 'state-delta.js', CONSUMER, 'return !text || ReasonText.codeLike(text) ? AUTOMATION_REASON_FALLBACK : text;', 'return text || AUTOMATION_REASON_FALLBACK;'],
  ['hunt refusal text maps the code (b2)', 'state-delta-commands.js', CONSUMER, 'const text = automationReasonText(settled.reasonCode || settled.status);', 'const text = settled.reasonCode || settled.status;'],
  ['service entry: unknown code shows the generic line (b2)', 'service-entry-messages.mjs', ['scripts/test-service-entry-messages.mjs'], "  console.debug?.('service-entry unknown code', text);", "  return `${FALLBACK}（代碼：${text}）`;"],
  ['gacha: rule A1 (receipt outcome is not a class)', 'poc/gacha-v1/gacha-client.mjs', CONSUMER, "const uncertain = !!pending && commandOutcome(command) === 'UNCERTAIN' && command.commandId === pending.body.commandId;", "const r = command?.receipt;\n      const uncertain = !!pending && command?.status === 'ACCEPTED' && r?.outcome === 'UNCERTAIN' && command.commandId === pending.body.commandId;"],
];
const run = (tests, hook = null) => {
  if (freemem() < 4 * 2 ** 30) throw new Error('STOP: available memory below 4 GiB');
  return spawnSync(process.execPath, ['--max-old-space-size=2048',
    ...(hook ? ['--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64')] : []),
    '--test', '--test-concurrency=1', '--test-timeout=15000', ...tests],
    {cwd: root, encoding: 'utf8', timeout: 180_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true});
};
const all = [...new Set(MUTANTS.flatMap(([, , tests]) => tests))];
const baseline = run(all);
console.log(`baseline (unmutated) ${baseline.status === 0 ? 'PASS' : 'FAIL'}`);
console.log('CHILD_RESULT', JSON.stringify({status:baseline.status, signal:baseline.signal, error:baseline.error?.message ?? ''}));
console.log(baseline.stdout ?? '', baseline.stderr ?? '', baseline.error?.message ?? '');
if (baseline.status !== 0) process.exit(1);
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
  const killed = !child.error && !/SyntaxError|ReferenceError|mutation anchor drift|test timed out|testTimeoutFailure|ERR_TEST_TIMEOUT/.test(output)
    && child.status !== 0 && /AssertionError/.test(output);
  if (!killed) survived += 1;
  console.log(`${killed ? 'KILLED  ' : 'SURVIVED'} ${name} (${rel}) ← ${tests.join(' ')}`);
  // Raw node:test output is evidence, not an extra custom quality classifier.
  console.log('CHILD_RESULT', JSON.stringify({status:child.status, signal:child.signal, error:child.error?.message ?? ''}));
  console.log(output, child.error?.message ?? '');
}
console.log(`mutants ${MUTANTS.length}, survived ${survived}`);
process.exit(survived ? 1 : 0);
