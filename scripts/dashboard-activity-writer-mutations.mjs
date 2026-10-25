// Offline, sequential, memory-only mutations of the production writer and entry.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { freemem } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const writer = fileURLToPath(new URL('../ops/ro-stack/dashboard-write-scheduler.mjs', import.meta.url));
const dashboard = fileURLToPath(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url));
const mutations = [
  ['R1 single flight', writer, 'if (inFlight || pending.size === 0) return;', 'if (pending.size === 0) return;'],
  ['R2 pending cap', writer, 'if (pending.size >= maxPending)', 'if (false)'],
  ['R3 outside request ALS', writer, 'runOutside(() => write(keys))', 'write(keys)'],
  ['R4 pending duplicate order', writer, 'if (pending.has(key)) return;', 'if (pending.has(key)) pending.delete(key);'],
  ['batch limit', writer, 'if (keys.length >= maxBatch) break;', 'if (false) break;'],
  ['drop oldest', writer, 'pending.delete(pending.values().next().value);', 'pending.delete([...pending].at(-1));'],
  ['loss accounting', writer, 'counts.lost += keys.length;', 'counts.lost += 0;'],
  ['failure accounting', writer, 'counts.failedBatches += 1;', 'counts.failedBatches += 0;'],
  ['no automatic retry', writer, 'counts.failedBatches += 1;', 'counts.failedBatches += 1; for (const key of keys) pending.add(key);'],
  ['advance on completion', writer, 'inFlight = false;\n      flush();', 'inFlight = false;'],
  ['30s throttle', dashboard, '(webActivityWriteAt.get(key) ?? 0) > now - 30_000', 'false'],
  ['prune expired throttle entries', dashboard, 'webActivityWriteAt.delete(id);', ';'],
  ['refresh keeps time order', dashboard, 'webActivityWriteAt.delete(key);', ';'],
  ['safe account ID', dashboard, '!Number.isSafeInteger(key)', '!Number.isFinite(key)'],
];
function hook(file, from, to, baselineRef) {
  return `import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {registerHooks,syncBuiltinESMExports} from 'node:module';
import {fileURLToPath} from 'node:url';
const file=${JSON.stringify(file)}, from=${JSON.stringify(from)}, to=${JSON.stringify(to)};
const baselineRef=${JSON.stringify(baselineRef ?? null)};
const entireSource=baselineRef===null?null:execFileSync('git',['show',baselineRef+':ops/ro-stack/dashboard.mjs'],{encoding:'utf8',maxBuffer:4*1024*1024});
const own=url=>{try{return fileURLToPath(url instanceof URL?url:new URL(url))===file;}catch{return String(url)===file;}};
const mutate=value=>{if(entireSource!==null)return entireSource; const text=String(value).replaceAll('\\r\\n','\\n'); if(text.split(from).length!==2)throw Error('mutation anchor drift');return text.replace(from,()=>to);};
const read=fs.readFileSync; fs.readFileSync=function(path,...args){const value=read.call(this,path,...args); if(!own(path))return value;const text=mutate(value);return Buffer.isBuffer(value)?Buffer.from(text):text;};
syncBuiltinESMExports();
registerHooks({load(url,context,next){const result=next(url,context);return own(url)?{...result,source:mutate(result.source)}:result;}});`;
}
function run(preload) {
  const available = freemem() / 2 ** 30;
  if (available < 4) throw Error(`STOP: ${available.toFixed(2)} GiB available (<4)`);
  return spawnSync(process.execPath, ['--max-old-space-size=512',
    ...(preload ? ['--import=data:text/javascript;base64,' + Buffer.from(preload).toString('base64')] : []),
    '--test', '--test-reporter=tap', '--test-timeout=10000', 'scripts/test-dashboard-activity-writer.mjs'],
  { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 20000, maxBuffer: 2 * 1024 * 1024 });
}
if (process.argv[2] === '--baseline-ref') {
  const result = run(hook(dashboard, '', '', process.argv[3]));
  if (result.error || result.signal) {
    console.error('BASELINE_RUNNER_FAILED', result.error ?? result.signal);
    process.exit(2);
  }
  console.log(result.stdout, result.stderr);
  process.exit(result.status ?? 2);
}
const baseline = run();
console.log('baseline', baseline.status === 0 && !baseline.error ? 'PASS' : 'FAIL');
if (baseline.status !== 0 || baseline.error) {
  console.log(baseline.stdout, baseline.stderr, baseline.error);
  process.exit(1);
}
let killed = 0, survived = 0, invalid = 0;
for (const [name, file, from, to] of mutations) {
  const text = readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
  if (text.split(from).length !== 2) throw Error(`mutation anchor not unique: ${name}`);
  const child = run(hook(file, from, to));
  const output = (child.stdout ?? '') + (child.stderr ?? '');
  const broken = child.error || child.signal || /SyntaxError|ReferenceError|TypeError|RangeError|mutation anchor|testTimeoutFailure|ERR_TEST_TIMEOUT|cancelledByParent|heap out of memory/.test(output);
  const caught = !broken && child.status !== 0 && /ERR_ASSERTION/.test(output);
  if (broken) invalid++;
  else if (caught) killed++;
  else survived++;
  console.log(`${broken ? 'INVALID' : caught ? 'KILLED' : 'SURVIVED'} ${name}; ${output.split('\n').find(line => /^not ok/.test(line)) ?? ''}`);
  if (!caught) console.log(output.slice(-5000), child.error ?? '');
}
console.log(JSON.stringify({ mutants: mutations.length, killed, survived, invalid, heapMiB: 512, childTimeoutMs: 20000 }));
process.exit(survived || invalid ? 1 : 0);
