// Runs the public entry in a separate process; only OS inventory/spawn boundaries are fixtures.
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';

const [mode, foreignPid, scenario = 'stale'] = process.argv.slice(2);
const execFile = cp.execFile, spawn = cp.spawn;
if (mode === 'snapback') {
  cp.spawn = function(command, args, options) {
    if (!args?.includes('--headless')) return spawn(command, args, options);
    const child = spawn(process.execPath, ['--max-old-space-size=128', '-e', 'process.exit(0)'], options);
    // Reproduce an exited Chrome's PID being reused without asking the OS to cycle PIDs.
    child.once('exit', () => {child.pid = Number(foreignPid);});
    return child;
  };
  syncBuiltinESMExports();
  await import('../test-g211-snapback-r14b.mjs');
} else if (mode === 'progress') {
  cp.execFile = function(command, args, options, callback) {
    if (options?.env?.G211_WAIT_START) {
      const root = Number(options.env.G211_WAIT_PID);
      // Inventory says this PID belonged to the root, but the live process has another birth time.
      // The entire cleanup script still runs in real PowerShell against real process handles.
      const prefix = `function Get-CimInstance {
        $created=[DateTime]::Parse($env:G211_WAIT_START).ToUniversalTime()
        [pscustomobject]@{ProcessId=${Number(foreignPid)};ParentProcessId=${root};CreationDate=$created}
      }\n`;
      return execFile(command, [...args.slice(0, -1), prefix + args.at(-1)], options, callback);
    }
    return execFile(command, args, options, callback);
  };
  syncBuiltinESMExports();
  const {progressChild} = await import('../lib/progress-child.mjs');
  const result = await progressChild(process.execPath,
    ['--max-old-space-size=128', '-e', 'setInterval(()=>process.stdout.write("x".repeat(4096)),10)'],
    {maxBuffer: 1024, idleMs: 10_000, safetyMs: 60_000});
  assert.equal(result.error?.code, 'ENOBUFS');
  assert.doesNotThrow(() => process.kill(Number(foreignPid), 0), scenario + ': foreign PID must survive cleanup');
} else if (mode === 'browser-identity') {
  const {captureBrowserTree, killOwnedDescendants} = await import('../../ops/ro-stack/krm-browser-process-tree.mjs');
  const profile = process.argv[4];
  const rows = await captureBrowserTree(profile, Date.now() + 60_000);
  const row = rows.find(p => p.ProcessId === Number(foreignPid));
  assert.ok(row, 'fixture is discoverable by its exact profile');
  const stale = {...row, Created: new Date(Date.parse(row.Created) - 86400000).toISOString()};
  await killOwnedDescendants([stale], 0, Date.now() + 60_000);
  assert.doesNotThrow(() => process.kill(Number(foreignPid), 0), 'reused PID must not be claimed');
} else throw Error('unknown isolation probe');
