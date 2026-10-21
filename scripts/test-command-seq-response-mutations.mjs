#!/usr/bin/env node
// G8L-211 W-RESULT-a server sequence/intent mutations. Memory-only module/read seams; never modify production files.
// Baseline and every mutant run only test-command-seq-response, sequentially, with bounded heap and wall-clock time.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { freemem } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const target = 'scripts/test-command-seq-response.mjs';
const WRITER = 'command-queue-writer.mjs', PUSH = 'command-result-push.mjs', DASH = 'dashboard.mjs';
const mutants = [
  ['same-batch seq omitted', WRITER, "resultSeq ? ' SELECT ROW_COUNT(), LAST_INSERT_ID();'", "resultSeq ? ' SELECT ROW_COUNT();'"],
  ['Dashboard must opt in to the same-batch result', DASH, 'escapeSql, resultSeq: true, escapePayload:', 'escapeSql, resultSeq: false, escapePayload:'],
  ['first acceptance seq comes from inserted ID, not revision', DASH, 'const seq = Number(insertedSeq);', 'const seq = Number(expectedRevision);'],
  ['read seq comes from command_seq, not expected_revision', PUSH, 'seq: Number(c[9]), payload', 'seq: Number(c[3]), payload'],
  ['view seq is not a revision alias', PUSH, '{ seq: row.seq }', '{ seq: row.expectedRevision }'],
  ['IGNORE=0 must ignore stale LAST_INSERT_ID', DASH, "if (affected === '1' && Number.isSafeInteger(seq) && seq > 0)", 'if (Number.isSafeInteger(seq) && seq > 0)'],
  ['IGNORE=0 must not wake Native', DASH, "if (affected === '1') {", "if (affected === '1' || affected === '0') {"],
  ['view must retain minimal intent', PUSH, '...(payload ? { payload } : {})', '...{}'],
  ['farm intent requires the precise action', PUSH, "row.action === 'world_map_teleport' && intent.kind === 'farm'", "intent.kind === 'farm'"],
  ['farm intent requires farm kind', PUSH, "row.action === 'world_map_teleport' && intent.kind === 'farm'", "row.action === 'world_map_teleport'"],
  ['intent must be v2, not v1', PUSH, 'intent.intentVersion === 2', 'Number(intent.intentVersion) >= 1'],
  ['farm intent must not expose private route/policy', PUSH, "payload = { intentVersion: 2, kind: 'farm' };", "payload = { ...intent, intentVersion: 2, kind: 'farm' };"],
  ['stop intent must not expose private account/rules', PUSH, 'payload = { intentVersion: 2, nextFarmMap: intent.nextFarmMap };', 'payload = { ...intent, intentVersion: 2, nextFarmMap: intent.nextFarmMap };'],
  ['SQL must not select full private payload', PUSH,
    "`HEX(COALESCE(CASE WHEN c.action IN ('world_map_teleport','stop_farm') THEN ` +\n    `JSON_OBJECT('intentVersion',JSON_EXTRACT(c.payload,'$.intentVersion'),'kind',JSON_EXTRACT(c.payload,'$.kind'),` +\n    `'nextFarmMap',JSON_EXTRACT(c.payload,'$.nextFarmMap')) ELSE NULL END,''))`",
    '`HEX(c.payload)`'],
  ['receipt stays at its original offset', PUSH, "raw: c[8] ? Buffer.from(c[8], 'hex').toString('utf8') : ''", "raw: c[9] ? Buffer.from(c[9], 'hex').toString('utf8') : ''"],
  ['admission still checks account', PUSH, 'Number(columns[12]) !== Number(account.accountId)', 'false'],
  ['admission still checks request hash', PUSH, 'columns[11] !== expectedHash', 'false'],
  ['response readback must not drop seq', DASH, 'return command;\n}\n\nfunction buildAgentCommandInsertSql(', 'return { ...command, seq: undefined };\n}\n\nfunction buildAgentCommandInsertSql('],
  ['parser retains minimal intent column', PUSH, "if (c[10]) payload = JSON.parse(Buffer.from(c[10], 'hex').toString('utf8'));", "if (c[9]) payload = JSON.parse(Buffer.from(c[9], 'hex').toString('utf8'));"],
  ['seq must remain a positive safe integer', PUSH, 'Number.isSafeInteger(row.seq) && row.seq > 0', 'row.seq > 0'],
];

function run(hook = null) {
  const free = freemem() / 2 ** 30;
  if (free < 6.4) throw Error(`STOP: available memory ${free.toFixed(2)} GiB below 6.4 GiB`);
  return spawnSync(process.execPath, ['--max-old-space-size=1024',
    ...(hook ? ['--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64')] : []),
    '--test', '--test-reporter=tap', '--test-concurrency=1', '--test-timeout=10000', target],
    { cwd: root, encoding: 'utf8', timeout: 30000, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
}
function mutationHook(file, from, to) {
  return `import fs from 'node:fs';
    import {registerHooks,syncBuiltinESMExports} from 'node:module';
    import {fileURLToPath} from 'node:url';import {resolve} from 'node:path';
    const file=${JSON.stringify(file)},from=${JSON.stringify(from)},to=${JSON.stringify(to)};
    const own=path=>{try{return resolve(path instanceof URL?fileURLToPath(path):path)===file;}catch{return false;}};
    const mutate=source=>{const text=String(source).replaceAll('\\r\\n','\\n');if(text.split(from).length!==2)throw Error('mutation anchor drift');return text.replace(from,()=>to);};
    const read=fs.readFileSync;fs.readFileSync=function(path,...args){const value=read.call(this,path,...args);if(!own(path))return value;const changed=mutate(value);return Buffer.isBuffer(value)?Buffer.from(changed):changed;};
    syncBuiltinESMExports();
    registerHooks({load(url,context,next){const result=next(url,context);return own(new URL(url))?{...result,source:mutate(result.source)}:result;}});`;
}
const baseline = run();
console.log(`baseline ${baseline.status === 0 && !baseline.error ? 'PASS' : 'FAIL'}; heap=1024MiB; child timeout=30000ms; test timeout=10000ms`);
console.log((baseline.stdout ?? '').split('\n').filter(line => /^# (tests|pass|fail|duration_ms) /.test(line)).join('\n'));
if (baseline.status !== 0 || baseline.error) {
  console.log(baseline.stdout ?? '', baseline.stderr ?? '', baseline.error ?? '');
  process.exit(1);
}
let survived = 0;
for (const [name, relative, from, to] of mutants) {
  const file = resolve(root, 'ops/ro-stack', relative), text = readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
  if (text.split(from).length !== 2) throw Error(`mutation anchor not unique: ${name}`);
  const child = run(mutationHook(file, from, to));
  const output = (child.stdout ?? '') + (child.stderr ?? '');
  const invalid = child.error || child.signal || /SyntaxError|ReferenceError|TypeError|RangeError|mutation anchor|test timed out|testTimeoutFailure|ERR_TEST_TIMEOUT|cancelledByParent|ERR_WORKER_OUT_OF_MEMORY|heap out of memory/.test(output);
  const killed = !invalid && child.status !== 0 && /ERR_ASSERTION|AssertionError/.test(output);
  if (!killed) { survived++; console.log(output.slice(-5000)); }
  const firstFailure = output.split('\n').find(line => line.startsWith('not ok ')) ?? '';
  console.log(`${killed ? 'KILLED' : 'SURVIVED'} ${name} (${relative}) ${firstFailure}`);
}
console.log(`mutants ${mutants.length}; killed ${mutants.length - survived}; survived ${survived}; infrastructure failures never count as kills`);
process.exit(survived ? 1 : 0);
