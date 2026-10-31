// Deterministic stand-in for "the host is loaded" (G8L-211 web-ci-load-timeout). It consumes no CPU:
//   G211_INJECT_SPAWN_DELAY_MS  every spawnSync/execFileSync of a matching executable starts that many ms late
//   G211_INJECT_SPAWN_MATCH     regex on the executable path (default: powershell); `node` also matches process.execPath
//   G211_INJECT_TIMER_LATE_MS   every setTimeout of >= 100 ms fires that many ms late (a starved event loop)
//   G211_INJECT_VM_STALL_MS     every vm.runInNewContext script stalls that long (no CPU) before its first statement, inside the
//                               vm timeout window: a process the host did not schedule for that long
// Use as `node --import <file URL> ...`, or call installSpawnStartDelay / installTimerLateness in-process.
// Measured loaded latency this models: PowerShell start 4-17 s (0.2-0.5 s idle) in the 10/30 CI failures and in #472.
import childProcess from 'node:child_process';
import vm from 'node:vm';
import {syncBuiltinESMExports} from 'node:module';
import {fileURLToPath} from 'node:url';

const trampoline = fileURLToPath(new URL('./start-delay-trampoline.mjs', import.meta.url));

export function installSpawnStartDelay(ms, match = /powershell(\.exe)?$/i) {
  const originals = {spawnSync: childProcess.spawnSync, execFileSync: childProcess.execFileSync};
  const delayed = (file, args) => ms > 0 && match.test(String(file))
    ? [process.execPath, [trampoline, String(ms), file, ...args]] : [file, args];
  childProcess.spawnSync = function spawnSync(file, args, ...rest) {
    if (!Array.isArray(args)) return originals.spawnSync.call(this, file, args, ...rest);
    const [f, a] = delayed(file, args);
    return originals.spawnSync.call(this, f, a, ...rest);
  };
  childProcess.execFileSync = function execFileSync(file, args, ...rest) {
    if (!Array.isArray(args)) return originals.execFileSync.call(this, file, args, ...rest);
    const [f, a] = delayed(file, args);
    return originals.execFileSync.call(this, f, a, ...rest);
  };
  syncBuiltinESMExports();
  return () => { Object.assign(childProcess, originals); syncBuiltinESMExports(); };
}

export function installTimerLateness(ms) {
  const original = globalThis.setTimeout;
  globalThis.setTimeout = Object.assign(function setTimeout(fn, delay, ...rest) {
    return original(fn, Number(delay) >= 100 ? Number(delay) + ms : delay, ...rest);
  }, original);
  return () => { globalThis.setTimeout = original; };
}

export function installVmStall(ms) {
  const original = vm.runInNewContext;
  const wait = new Int32Array(new SharedArrayBuffer(4));
  vm.runInNewContext = function runInNewContext(code, context = {}, options) {
    context.__injectedStall = () => Atomics.wait(wait, 0, 0, ms);
    return original.call(this, `__injectedStall();
${code}`, context, options);
  };
  syncBuiltinESMExports();
  return () => { vm.runInNewContext = original; syncBuiltinESMExports(); };
}

// The trampoline itself must not be delayed again when the preload is inherited through NODE_OPTIONS.
const isTrampoline = (process.argv[1] ?? '').endsWith('start-delay-trampoline.mjs');
const spawnDelay = Number(process.env.G211_INJECT_SPAWN_DELAY_MS);
if (spawnDelay > 0 && !isTrampoline) {
  installSpawnStartDelay(spawnDelay, new RegExp(process.env.G211_INJECT_SPAWN_MATCH || 'powershell(\\.exe)?$', 'i'));
}
const timerLate = Number(process.env.G211_INJECT_TIMER_LATE_MS);
if (timerLate > 0) installTimerLateness(timerLate);
const vmStall = Number(process.env.G211_INJECT_VM_STALL_MS);
if (vmStall > 0) installVmStall(vmStall);
