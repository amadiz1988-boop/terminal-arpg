import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

// Keep the existing commands/arguments in order, but never hand the long file list to cmd.exe.
export const stages = JSON.parse(readFileSync(new URL('./notify-suite.json', import.meta.url), 'utf8'));
// One-line stage label for the NOTIFY-STAGE log line: the program plus its first script/test file (long file lists are cut).
export function describeStage(program, args) {
  const files = args.filter(arg => /\.m?[jt]s$/.test(arg));
  const rest = files.length ? `${files[0]}${files.length > 1 ? ` (+${files.length - 1} files)` : ''}` : args.join(' ').slice(0, 80);
  return `${program} ${rest}`.replace(/\s+/g, ' ').trim();
}
export function runNotifySuite(commands = stages) {
  // Node isolates test files; give this invocation alone a shared compiled-content cache.
  const cache = mkdtempSync(join(tmpdir(), 'notify-analysis-'));
  const env = {...process.env, HANDLER_NATIVE_WAIT_CACHE_DIR: cache};
  try {
    // Never short-circuit: a red stage must not hide later stages (a PR's new red behind a baseline red, 11/03 #529).
    const failures = [];
    for (const [program, ...args] of commands) {
      const npm = program === 'npm';
      const windows = npm && process.platform === 'win32';
      const file = windows ? process.env.ComSpec ?? 'cmd.exe' : npm ? 'npm' : process.execPath;
      const nodeTest = !npm && (args.includes('--test') || args.some(arg => /(?:^|[\\/])test-[^\\/]+\.mjs$/.test(arg)));
      const bounded = nodeTest ? [
        '--import', new URL('./lib/resource-deadline.mjs', import.meta.url).href,
        ...(!args.some(arg => arg.startsWith('--test-timeout=')) ? ['--test-timeout=120000'] : []),
        ...args,
      ] : args;
      const argv = windows ? ['/d', '/s', '/c', `npm ${args.join(' ')}`] : bounded;
      const result = spawnSync(file, argv, {stdio: 'inherit', windowsHide: true, env});
      if (result.error) console.error(result.error);
      const rc = result.error ? 1 : result.status ?? 1;
      const line = `NOTIFY-STAGE ${rc === 0 ? 'PASS' : 'FAIL'} ${rc} ${describeStage(program, args)}`;
      console.log(line);
      if (rc !== 0) failures.push({rc, line});
    }
    console.log(`NOTIFY-SUMMARY failed=${failures.length} stages=${commands.length}`);
    for (const failure of failures) console.log(failure.line);
    return failures[0]?.rc ?? 0;
  } finally {rmSync(cache, {recursive: true, force: true});}
}

// CI lanes: `--shard i/n` runs the i-th of n contiguous slices of the same stage list. Every stage lands in exactly one
// slice, in order; the slice only decides which job runs it, never which stages run. n=3 isolates the serial Native-wait
// lane (the heaviest single stage, --test-concurrency=1) so it runs beside the rest instead of behind it.
const SERIAL_LANE = 'scripts/test-check-no-handler-native-wait.mjs';
export function parseShard(argv) {
  const at = argv.findIndex(arg => arg === '--shard' || arg.startsWith('--shard='));
  if (at < 0) { if (argv.length) throw new Error(`unknown notify argument: ${argv[0]}`); return null; }
  const value = argv[at].includes('=') ? argv[at].slice(argv[at].indexOf('=') + 1) : argv[at + 1];
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(value ?? '');
  if (!match || Number(match[1]) > Number(match[2]) || Number(match[2]) > 3) throw new Error(`invalid --shard "${value}" (want i/n, n<=3)`);
  return {index: Number(match[1]), count: Number(match[2])};
}
export function shardStages(all, index, count) {
  const serial = all.findIndex(args => args.includes(SERIAL_LANE));
  const cuts = serial >= 0 ? [serial, serial + 1] : [Math.ceil(all.length / 3), Math.ceil(2 * all.length / 3)];
  const bounds = count === 1 ? [0, all.length]
    : count === 2 ? [0, serial >= 0 ? serial : Math.ceil(all.length / 2), all.length]
    : [0, ...cuts, all.length];
  return all.slice(bounds[index - 1], bounds[index]);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const shard = parseShard(process.argv.slice(2));
  if (shard) console.log(`notify shard ${shard.index}/${shard.count}: ${shardStages(stages, shard.index, shard.count).length} of ${stages.length} stages`);
  process.exitCode = runNotifySuite(shard ? shardStages(stages, shard.index, shard.count) : stages);
}
