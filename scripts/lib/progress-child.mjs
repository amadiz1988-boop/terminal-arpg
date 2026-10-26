// Test-only process waiting: close owns completion; silence alone is not failure.
import {spawn, execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {freemem} from 'node:os';
import {performance} from 'node:perf_hooks';

const exec = promisify(execFile);
const windowsProbe = String.raw`
$ErrorActionPreference='Stop'
function Sample {
  $all=@(Get-CimInstance Win32_Process)
  $ids=@{[int]$env:G211_WAIT_PID=$true}
  do {
    $changed=$false
    foreach($p in $all) {
      if($ids.ContainsKey([int]$p.ParentProcessId) -and !$ids.ContainsKey([int]$p.ProcessId)) {
        $ids[[int]$p.ProcessId]=$true; $changed=$true
      }
    }
  } while($changed)
  $rows=@($all | Where-Object {$ids.ContainsKey([int]$_.ProcessId)} | ForEach-Object {
    [ordered]@{id=([string]$_.ProcessId+':'+[string]$_.CreationDate);cpu=([double]$_.KernelModeTime+[double]$_.UserModeTime)}
  })
  ConvertTo-Json -Compress -InputObject $rows
}
Sample
Start-Sleep -Milliseconds 500
Sample
`;
async function cpuProgress(pid, signal) {
  if (process.platform === 'win32') {
    const {stdout} = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', windowsProbe], {
      env: {...process.env, G211_WAIT_PID: String(pid)}, signal, windowsHide: true, timeout: 30_000, maxBuffer: 1024 * 1024,
    });
    const [before, after] = stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
    if (!Array.isArray(before) || !Array.isArray(after)) throw Error('invalid process CPU sample');
    const previous = new Map(before.map(row => [row.id, row.cpu]));
    return after.some(row => !previous.has(row.id) || row.cpu > previous.get(row.id));
  }
  const sample = async () => {
    const {stdout} = await exec('ps', ['-axo', 'pid=,ppid=,time='], {signal, timeout: 30_000, maxBuffer: 1024 * 1024});
    const all = stdout.trim().split('\n').map(line => line.trim().split(/\s+/));
    const ids = new Set([String(pid)]);
    for (let changed = true; changed;) {
      changed = false;
      for (const [id, parent] of all) if (ids.has(parent) && !ids.has(id)) {ids.add(id); changed = true;}
    }
    return new Map(all.filter(([id]) => ids.has(id)).map(([id, , cpu]) => [id, cpu]));
  };
  const before = await sample();
  await new Promise(resolve => setTimeout(resolve, 1100));
  const after = await sample();
  return [...after].some(([id, cpu]) => !before.has(id) || cpu !== before.get(id));
}

export function progressChild(command, args, options = {}) {
  const {idleMs = 60_000, safetyMs = 30 * 60_000, maxBuffer = 1024 * 1024, ...spawnOptions} = options;
  if (!(idleMs > 0) || !(safetyMs > idleMs)) throw Error('invalid progress wait limits');
  return new Promise(resolve => {
    const started = performance.now();
    let lastOutput = started, bytes = 0, stdout = '', stderr = '', error, stopping = false, probing = false;
    let stalledSince = null, nextProbeAt = started;
    const probe = new AbortController();
    const child = spawn(command, args, {...spawnOptions, encoding: undefined, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
    let timer;
    const stop = (code, message) => {
      if (stopping || child.exitCode !== null || child.signalCode !== null) return;
      stopping = true;
      error = Object.assign(new Error(message), {code});
      // Only the owned child tree. Resolve on close, never on kill/requested stop.
      if (process.platform === 'win32' && child.pid) {
        execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {windowsHide: true}, killError => {
          if (killError && child.exitCode === null) child.kill();
        });
      } else child.kill('SIGKILL');
    };
    const collect = (which, chunk) => {
      lastOutput = performance.now(); stalledSince = null; bytes += Buffer.byteLength(chunk);
      if (bytes > maxBuffer) {stop('ENOBUFS', 'child output exceeded maxBuffer'); return;}
      if (which === 'stdout') stdout += chunk.toString('utf8'); else stderr += chunk.toString('utf8');
    };
    child.stdout.setEncoding('utf8').on('data', chunk => collect('stdout', chunk));
    child.stderr.setEncoding('utf8').on('data', chunk => collect('stderr', chunk));
    child.once('error', cause => {error ??= cause;});
    child.once('close', (status, signal) => {
      clearInterval(timer);
      probe.abort();
      resolve({status, signal, error, stdout, stderr, elapsedMs: performance.now() - started});
    });
    timer = setInterval(async () => {
      if (stopping || probing || child.exitCode !== null || child.signalCode !== null) return;
      // This is a last-resort infinite CPU-loop bound, not a normal completion deadline.
      if (performance.now() - started >= safetyMs) {stop('CHILD_SAFETY_LIMIT', 'child exceeded infinite-loop safety limit'); return;}
      if (freemem() < 3 * 2 ** 30) {stop('CHILD_MEMORY_FLOOR', 'less than 3 GiB free'); return;}
      if (performance.now() - lastOutput < idleMs || performance.now() < nextProbeAt) return;
      probing = true;
      const observedOutput = lastOutput;
      try {
        const active = await cpuProgress(child.pid, probe.signal);
        if (active) {lastOutput = performance.now(); stalledSince = null;}
        else if (lastOutput === observedOutput) {
          stalledSince ??= performance.now();
          if (performance.now() - stalledSince >= idleMs) stop('CHILD_STALLED', 'no output or process-tree CPU progress');
        }
      } catch (cause) {
        stop('CHILD_PROGRESS_UNKNOWN', 'cannot establish child progress: ' + cause.message);
      } finally {probing = false; nextProbeAt = performance.now() + Math.min(5000, idleMs);}
    }, Math.min(1000, idleMs));
  });
}
