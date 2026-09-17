import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const script = await readFile(
  new URL('../ops/ro-stack/ro-stack.ps1', import.meta.url),
  'utf8',
);

function functionBody(name) {
  const signature = `function ${name} {`;
  const start = script.indexOf(signature);
  assert.notEqual(start, -1, `${name} must exist`);
  const openIndex = script.indexOf('{', start);
  let depth = 0;
  for (let index = openIndex; index < script.length; index += 1) {
    if (script[index] === '{') depth += 1;
    else if (script[index] === '}') {
      depth -= 1;
      if (depth === 0) return script.slice(openIndex + 1, index);
    }
  }
  throw new Error(`${name} body is not terminated`);
}

// ── Canonical public actions are additive ─────────────────────────────────────
assert.match(
  script,
  /\[ValidateSet\('setup', 'start', 'stop', 'health', 'probe', 'map-stop', 'map-start', 'map-restart'\)\]/,
);
assert.match(script, /'map-stop' \{ Stop-MapServer \}/);
assert.match(script, /'map-start' \{ Start-MapServer \}/);
assert.match(script, /'map-restart' \{ Restart-MapServer \}/);

// Full-stack actions stay exactly as before.
assert.match(script, /'start' \{ Start-Stack \}/);
assert.match(script, /'stop' \{\s*\n\s*Stop-TrackedProcesses/);
assert.match(script, /'health' \{ Get-Health \}/);
assert.match(script, /'probe' \{ Get-Probe \}/);

// ── map-stop targets only the tracked map PID ─────────────────────────────────
const stopMap = functionBody('Stop-MapServer');
assert.match(stopMap, /Stop-Process -Id \$mapProcess\.Id -Force/);
assert.doesNotMatch(stopMap, /taskkill/i, 'map-stop must never broad-kill');
assert.doesNotMatch(stopMap, /Stop-Process -Name/, 'map-stop must not kill by image name');
assert.doesNotMatch(stopMap, /Stop-Process -Id \$(login|char)/, 'map-stop must not stop login/char');
assert.match(stopMap, /Remove-TrackedEntry \$state 'map'/, 'map-stop removes only the map entry');
assert.match(stopMap, /foreach \(\$name in @\('login', 'char'\)\)/, 'map-stop verifies login/char stay alive');
assert.match(stopMap, /AddSeconds\(\$mapStopTimeoutSeconds\)/, 'map stop is bounded');

// ── map-start is precondition-gated and reuses the canonical runtime ──────────
const startMap = functionBody('Start-MapServer');
assert.match(startMap, /Assert-MapStartPreconditions/);
assert.match(
  startMap,
  /Start-StackServerProcess -Name 'map' -FileName 'map-server\.exe'/,
  'map-start must reuse the shared start primitive',
);
assert.match(startMap, /Wait-MapServerReady/);
assert.match(startMap, /Remove-TrackedEntry \$current 'map'/, 'rollback removes only the map entry');
assert.doesNotMatch(startMap, /taskkill/i);
assert.doesNotMatch(startMap, /Stop-Process -Name/);
assert.doesNotMatch(startMap, /Stop-Process -Id \$(login|char)/);

const preconditions = functionBody('Assert-MapStartPreconditions');
assert.match(preconditions, /Test-TcpPort \$config\.LoginPort/);
assert.match(preconditions, /Test-TcpPort \$config\.CharacterPort/);
assert.match(preconditions, /map-server\.exe runtime file is missing/);
assert.match(preconditions, /MAP_START_ALREADY_RUNNING/);
assert.match(preconditions, /state\.json missing/);

// ── One canonical environment / start path (no duplicated env construction) ───
const startServer = functionBody('Start-StackServerProcess');
assert.match(startServer, /Get-MapServerEnvironment/);
assert.match(functionBody('Get-MapServerEnvironment'), /PERSISTENT_AGENT_ENABLED/);
assert.match(functionBody('Start-Stack'), /Start-StackServerProcess/);

const waitReady = functionBody('Wait-MapServerReady');
assert.match(waitReady, /if \(-not \(Get-Process -Id \$ProcessId -ErrorAction SilentlyContinue\)\)/);
assert.match(waitReady, /AddSeconds\(\$Seconds\)/);
assert.match(waitReady, /Successfully logged on to Char Server/);
assert.match(waitReady, /Test-TcpPort \$config\.MapPort/);

// ── State tracking keeps login/char while map is removed/replaced ─────────────
const removeEntry = functionBody('Remove-TrackedEntry');
assert.match(removeEntry, /\$_.name -ne \$Name/);
assert.match(removeEntry, /Save-StackState \$State/);
const saveState = functionBody('Save-StackState');
assert.match(saveState, /startedAt = \[long\]\$State\.startedAt/);
assert.match(saveState, /processes = @\(\$State\.processes\)/);

// ── Health model distinguishes intentional map stop from corruption ───────────
const lifecycle = functionBody('Get-StackLifecycleState');
for (const state of [
  'FULL_STACK_HEALTHY',
  'MAP_STOPPED_INTENTIONALLY',
  'MAP_STARTING',
  'MAP_UNHEALTHY',
]) {
  assert.match(lifecycle, new RegExp(state));
}
assert.match(functionBody('Get-Probe'), /\$checks\.stackState = Get-StackLifecycleState/);
assert.match(functionBody('Get-Health'), /\$checks\.stackState = Get-StackLifecycleState/);

// ── Global constraints ────────────────────────────────────────────────────────
assert.doesNotMatch(script, /taskkill/i, 'no broad taskkill anywhere');
assert.doesNotMatch(script, /Stop-Process -Name/, 'no image-name process kill anywhere');
assert.match(script, /\$mapStopTimeoutSeconds = \d+/);
assert.match(script, /\$mapStartTimeoutSeconds = \d+/);

console.log('OPS_STACK_MAP_LIFECYCLE_PASS');
