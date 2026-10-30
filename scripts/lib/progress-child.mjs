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
const windowsStop = String.raw`
$ErrorActionPreference='Stop'
$root=[int]$env:G211_WAIT_PID
$start=[DateTime]::Parse($env:G211_WAIT_START).ToUniversalTime()
$end=[DateTime]::Parse($env:G211_WAIT_EXIT).ToUniversalTime()
$ids=@{$root=$start}; $ends=@{$root=$end}; $handles=@{}
try {
  do {
    $all=@(Get-CimInstance Win32_Process); $added=0
    do {
      $changed=$false
      foreach($row in $all) {
        $id=[int]$row.ProcessId; $parent=[int]$row.ParentProcessId
        if ($ids.ContainsKey($id) -or !$ids.ContainsKey($parent)) { continue }
        $created=$row.CreationDate.ToUniversalTime()
        if ($created -lt $ids[$parent] -or ($ends.ContainsKey($parent) -and $created -gt $ends[$parent])) { continue }
        $p=$null
        try {
          $p=[Diagnostics.Process]::GetProcessById($id)
          # Pin the handle BEFORE reading birth time; Kill must use this same handle, never /T.
          [void]$p.Handle
          if ($p.StartTime.ToUniversalTime().ToString('yyyyMMddHHmmssffffff') -ne $created.ToString('yyyyMMddHHmmssffffff')) { continue }
          if ($handles.Count -ge 512) { throw 'OWNED_PROCESS_LIMIT' }
          $ids[$id]=$created; $handles[$id]=$p
          if ($p.HasExited) { $ends[$id]=$p.ExitTime.ToUniversalTime() }
          $p=$null; $changed=$true; $added++
        } catch [ArgumentException] { } finally { if ($p) { $p.Dispose() } }
      }
    } while($changed)
    foreach($p in $handles.Values) { if (!$p.HasExited) { $p.Kill() } }
    foreach($id in @($handles.Keys)) {
      $p=$handles[$id]
      if (!$p.WaitForExit(10000)) { throw 'OWNED_PROCESS_EXIT_TIMEOUT' }
      $ends[$id]=$p.ExitTime.ToUniversalTime()
    }
    # Inventory again only after the owned exit barriers, retaining every ancestor handle.
  } while($added -gt 0)
} finally { foreach($p in $handles.Values) { $p.Dispose() } }
# Node has already stopped the root through its original ChildProcess handle.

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
    const {stdout} = await exec('ps', ['-axo', 'pid=,ppid=,pgid=,time='], {signal, timeout: 30_000, maxBuffer: 1024 * 1024});
    const all = stdout.trim().split('\n').map(line => line.trim().split(/\s+/));
    const ids = new Set([String(pid)]);
    for (let changed = true; changed;) {
      changed = false;
      for (const [id, parent] of all) if (ids.has(parent) && !ids.has(id)) {ids.add(id); changed = true;}
    }
    return new Map(all.filter(([id, , group]) => ids.has(id) || group === String(pid)).map(([id, , , cpu]) => [id, cpu]));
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
    const started = performance.now(), startedAt = new Date().toISOString();
    let lastOutput = started, bytes = 0, stdout = '', stderr = '', error, stopping = false, probing = false, closed = false;
    let stalledSince = null, nextProbeAt = started, exitedAt;
    const probe = new AbortController();
    const child = spawn(command, args, {...spawnOptions, detached: process.platform !== 'win32', encoding: undefined, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
    const exited = new Promise(resolve => {
      child.once('exit', () => {exitedAt = new Date().toISOString(); resolve();});
      child.once('error', () => {if (!child.pid) resolve();});
    });
    let timer, stopDone = Promise.resolve();
    const stop = (code, message) => {
      if (stopping || closed) return;
      stopping = true;
      error = Object.assign(new Error(message), {code});
      probe.abort();
      // Keep owning inherited pipes after root exit; kill only this tree/group.
      if (process.platform === 'win32' && child.pid) {
        child.kill();
        stopDone = exited.then(() => new Promise(done => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', windowsStop], {
          windowsHide: true, timeout: 30_000,
          env: {...process.env, G211_WAIT_PID: String(child.pid), G211_WAIT_START: startedAt,
            G211_WAIT_EXIT: exitedAt ?? new Date().toISOString()},
        }, killError => {
          if (killError) {
            error.message += '; process-tree cleanup failed: ' + killError.message;
            child.stdout.destroy(); child.stderr.destroy();
          }
          done();
        })));
      } else if (child.pid) {
        try {process.kill(-child.pid, 'SIGKILL');} catch (cause) {
          if (cause.code !== 'ESRCH') error.message += '; process-group cleanup failed: ' + cause.message;
          child.kill(); child.stdout.destroy(); child.stderr.destroy();
        }
      }
    };
    const collect = (which, chunk) => {
      lastOutput = performance.now(); stalledSince = null; bytes += Buffer.byteLength(chunk);
      if (bytes > maxBuffer) {stop('ENOBUFS', 'child output exceeded maxBuffer'); return;}
      if (which === 'stdout') stdout += chunk.toString('utf8'); else stderr += chunk.toString('utf8');
    };
    child.stdout.setEncoding('utf8').on('data', chunk => collect('stdout', chunk));
    child.stderr.setEncoding('utf8').on('data', chunk => collect('stderr', chunk));
    child.once('error', cause => {error ??= cause;});
    child.once('close', async (status, signal) => {
      closed = true;
      clearInterval(timer);
      probe.abort();
      await stopDone;
      resolve({status: error ? null : status, exitStatus: status, signal, error, stdout, stderr, elapsedMs: performance.now() - started});
    });
    timer = setInterval(async () => {
      if (stopping || closed) return;
      // This is a last-resort infinite CPU-loop bound, not a normal completion deadline.
      if (performance.now() - started >= safetyMs) {stop('CHILD_SAFETY_LIMIT', 'child exceeded infinite-loop safety limit'); return;}
      if (freemem() < 3 * 2 ** 30) {stop('CHILD_MEMORY_FLOOR', 'less than 3 GiB free'); return;}
      if (probing || performance.now() - lastOutput < idleMs || performance.now() < nextProbeAt) return;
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
        if (!closed && !stopping && lastOutput === observedOutput)
          stop('CHILD_PROGRESS_UNKNOWN', 'cannot establish child progress: ' + cause.message);
      } finally {probing = false; nextProbeAt = performance.now() + Math.min(5000, idleMs);}
    }, Math.min(1000, idleMs));
  });
}
