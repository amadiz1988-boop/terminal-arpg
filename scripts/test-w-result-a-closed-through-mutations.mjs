#!/usr/bin/env node
// G8L-211: closedThrough decorator mutations, in-memory read interception only; never rewrite shared product files.
// Every child has a bounded heap and timeout. Anchor drift, syntax/runtime errors, signals and timeouts are NOT kills.
import {spawnSync} from 'node:child_process';
import {readFileSync, existsSync} from 'node:fs';
import {freemem} from 'node:os';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
const root = fileURLToPath(new URL('..', import.meta.url));
const file = fileURLToPath(new URL('../ops/ro-stack/dashboard/state-delta-commands.js', import.meta.url));
const source = readFileSync(file, 'utf8');
const tests = ['scripts/test-w-result-a-closed-through.mjs', 'scripts/test-w-result-a-closed-through-edge.mjs',
  'scripts/test-command-bus-rank.mjs'];
const mutants = [
  ['existing singleton is decorated', '  decorateCommands(root.StateDelta.commands);', ''],
  ['new factory buses are decorated', 'decorateCommands(create(options), options)', 'create(options)'],
  ['factory installation is idempotent', 'if (!root.StateDelta.createCommandBus[installed]) {', 'if (true) {'],
  ['bus installation is idempotent', '    if (bus[installed]) return bus;', ''],
  ['durable seq boundary is inclusive', 'row.seq > state.closedThrough', 'row.seq >= state.closedThrough'],
  ['never use resultingRevision', 'seq: positive(prior?.seq) ? prior.seq : positive(current.seq) ? current.seq : incoming.seq',
    'seq: current.resultingRevision ?? incoming.seq'],
  ['positive safe integers only', 'Number.isSafeInteger(value) && value > 0', 'Number.isFinite(Number(value)) && Number(value) >= 0'],
  ['hunt is in scope', "row?.action === 'hunt' ||", 'false ||'],
  ['intentVersion two only', 'row?.payload?.intentVersion === 2 &&', 'row?.payload &&'],
  ['world-map farm kind only', "row.payload.kind === 'farm'", 'true'],
  ['nonempty next destination only', "typeof row.payload.nextFarmMap === 'string' && row.payload.nextFarmMap.trim().length > 0", 'true'],
  ['current accepted identity owns scope', '!journey(current)', '!journey(incoming)'],
  ['known durable seq is immutable', 'seq: positive(prior?.seq) ? prior.seq : positive(current.seq) ? current.seq : incoming.seq', 'seq: incoming.seq'],
  ['nested arv watermark is consumed', 'positive(value?.closedThrough) ? value.closedThrough : 0', '0'],
  ['greatest watermark survives epoch/full', 'Math.max(prior?.closedThrough ?? 0,', 'Math.max(0,'],
  ['watermarks stay per character', 'characters.get(row.charId)', '[...characters.values()].at(-1)'],
  ['only the last arv is retained', "arv: type === 'full' || fields?.arv !== undefined ? arv : prior?.arv ?? null", 'arv: prior?.arv ?? arv'],
  ['exact command match only', 'last?.cmd === row.commandId', 'last?.cmd != null'],
  ['system result has no player command', 'last?.cmd === row.commandId', 'last && (last.cmd === null || last.cmd === row.commandId)'],
  ['Native FARM_STARTED confirms', "exact && last.st === 'FARM_STARTED' ? 'CONFIRMED' : 'REJECTED'", "false ? 'CONFIRMED' : 'REJECTED'"],
  ['matching Native refusal reason preserved', "reasonCode: exact ? last.rc ?? null : 'FARM_ARRIVAL_SUPERSEDED'", "reasonCode: exact ? null : 'FARM_ARRIVAL_SUPERSEDED'"],
  ['superseded uses shared reason code', ": 'FARM_ARRIVAL_SUPERSEDED'}});", ": 'UNKNOWN_NATIVE_REASON'}});"],
  ['late Web202 reconciles immediately', 'retain(inflight, key, row); reconcile(key, row);', 'retain(inflight, key, row);'],
  ['pending identity outlives waiters', "bus.pending = (limit = 8) => [...new Set([...inflight.values()].reverse().map(row => row.commandId)\n      .concat(pending(limit)))].slice(0, limit);", 'bus.pending = (limit = 8) => pending(limit);'],
  ['watched unrelated commands still delegate', '.concat(pending(limit))', '.concat([])'],
  ['bounds keep newest not oldest', 'map.delete(map.keys().next().value); lost += 1;', 'map.delete(key); lost += 1;'],
  ['eviction loss is observable', 'lost += 1;', 'lost += 0;'],
  ['normal terminal removes identity', '      inflight.delete(key);', ''],
  ['original deliver is the sole terminal pipe', '      deliver({command: {...(current?.charId', '      void ({command: {...(current?.charId'],
  ['original stats conflicts are preserved', '({...stats(), lost})', '({lost})'],
];
function memoryGate() {
  const awayFile = 'E:/codex-task-data/USER-AWAY.txt';
  const away = existsSync(awayFile) && Number(readFileSync(awayFile, 'utf8').split(/\r?\n/)[0]) > Date.now() / 1000;
  const hour = Number(new Intl.DateTimeFormat('en-US', {timeZone: 'Asia/Taipei', hour: '2-digit', hourCycle: 'h23'}).format(new Date()));
  const minimumGiB = !away && hour >= 18 ? 6.4 : 3;
  const freeGiB = freemem() / 2 ** 30;
  if (freeGiB < minimumGiB) throw new Error(`STOP memory: ${freeGiB.toFixed(2)} GiB < ${minimumGiB} GiB`);
  return {freeGiB, minimumGiB, away: Boolean(away)};
}
function run(hook = null) {
  memoryGate();
  return spawnSync(process.execPath, ['--max-old-space-size=512',
    ...(hook ? ['--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64')] : []),
    '--test', '--test-concurrency=1', '--test-timeout=10000', ...tests],
    {cwd: root, encoding: 'utf8', timeout: 30000, maxBuffer: 2 * 1024 * 1024, windowsHide: true});
}
console.log('memory', JSON.stringify(memoryGate()));
const baseline = run();
console.log(`baseline ${baseline.status === 0 && !baseline.error ? 'PASS' : 'FAIL'}`);
if (baseline.status !== 0 || baseline.error) {
  console.log(baseline.stdout, baseline.stderr, baseline.error ?? ''); process.exit(1);
}
let killed = 0, survived = 0, invalid = 0;
for (const [name, from, to] of mutants) {
  if (source.split(from).length !== 2) { invalid += 1; console.log(`INVALID anchor ${name}`); continue; }
  try { new vm.Script(source.replace(from, () => to)); }
  catch (error) { invalid += 1; console.log(`INVALID syntax ${name}: ${error.message}`); continue; }
  const hook = `import fs from 'node:fs'; import {syncBuiltinESMExports} from 'node:module';
    import {fileURLToPath} from 'node:url'; import {resolve} from 'node:path';
    const target=${JSON.stringify(file)},from=${JSON.stringify(from)},to=${JSON.stringify(to)};
    const original=fs.readFileSync;
    fs.readFileSync=function(path,...args){
      const result=original.call(this,path,...args);
      let own=false;try{own=resolve(path instanceof URL?fileURLToPath(path):path)===target;}catch{}
      if(!own)return result;
      const text=String(result);if(text.split(from).length!==2)throw Error('mutation anchor drift');
      const changed=text.replace(from,()=>to);return Buffer.isBuffer(result)?Buffer.from(changed):changed;
    };syncBuiltinESMExports();`;
  const child = run(hook), output = (child.stdout ?? '') + (child.stderr ?? '');
  const bad = Boolean(child.error || child.signal || /SyntaxError|ReferenceError|RangeError|TypeError|mutation anchor drift|test timed out|testTimeoutFailure|ERR_TEST_TIMEOUT|cancelledByParent|ERR_WORKER_OUT_OF_MEMORY/.test(output));
  const dead = !bad && child.status !== 0 && /AssertionError/.test(output);
  if (bad) invalid += 1; else if (dead) killed += 1; else survived += 1;
  console.log(`${bad ? 'INVALID' : dead ? 'KILLED' : 'SURVIVED'} ${name}`);
  if (!dead) console.log(output.slice(-3000), child.error?.message ?? '');
}
console.log(`mutants ${mutants.length}, killed ${killed}, survived ${survived}, invalid ${invalid}`);
process.exit(survived || invalid ? 1 : 0);
