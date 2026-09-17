import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const script = await readFile(
  new URL('../ops/ro-stack/ro-stack.ps1', import.meta.url),
  'utf8',
);
const configText = await readFile(
  new URL('../ops/ro-stack/stack.config.psd1', import.meta.url),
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

// STOP runs downstream-first with a bounded wait per stage.
const stop = functionBody('Stop-TrackedProcesses');
assert.match(stop, /\$shutdownOrder\s*=\s*@\('map',\s*'char',\s*'login'\)/);
assert.match(stop, /Stop-Process -Id \$process\.Id -Force/);
assert.match(stop, /AddSeconds\(10\)/);
assert.match(stop, /Get-Process -Id \$process\.Id -ErrorAction SilentlyContinue/);
assert.match(stop, /Start-Sleep -Milliseconds 200/);
assert.match(
  stop,
  /\$ordered \+= @\(\$entries \| Where-Object \{ \$_\s*\.?name -notin \$shutdownOrder \}\)/,
);

// START runs upstream-first and verifies each link before advancing.
const start = functionBody('Start-Stack');
const startOrder = [...start.matchAll(/name='(login|char|map)'/g)]
  .map((match) => match[1])
  .slice(0, 3);
assert.deepEqual(startOrder, ['login', 'char', 'map']);
assert.match(start, /Wait-LogText \$character\.stdout 'Connected to login-server'/);
// Full start verifies the map link through the SAME canonical wait primitive
// used by map-start, so the two paths cannot diverge.
assert.match(
  start,
  /Wait-MapServerReady -ProcessId \$map\.id -LogPath \$map\.stdout -Seconds \$mapStartTimeoutSeconds/,
);
assert.match(functionBody('Wait-MapServerReady'), /Successfully logged on to Char Server/);

// Verification primitive: a failed stage exits non-zero.
const probe = functionBody('Get-Probe');
assert.match(probe, /if \(-not \$healthy\) \{ exit 1 \}/);
assert.match(functionBody('Get-Health'), /if \(-not \$healthy\) \{ exit 1 \}/);

// Verification reads canonical ports from config only, never isolated ports.
for (const key of ['MariaDbPort', 'LoginPort', 'CharacterPort', 'MapPort']) {
  assert.match(probe, new RegExp(`\\$config\\.${key}`));
}
for (const body of [stop, start, probe]) {
  assert.doesNotMatch(
    body,
    /\b(3308|6902|6123|5123|8788|8790)\b/,
    'lifecycle must not target isolated or dashboard ports',
  );
}
assert.match(configText, /LoginPort\s*=\s*6901/);
assert.match(configText, /CharacterPort\s*=\s*6122/);
assert.match(configText, /MapPort\s*=\s*5122/);

// The hardening introduces no Persistent Agent / OpenKore dependency.
for (const body of [stop, probe]) {
  assert.doesNotMatch(
    body,
    /PersistentAgent|PERSISTENT_AGENT|openkore|OpenKore/,
    'lifecycle hardening must stay controller-agnostic',
  );
}

// Canonical actions only: restart is composed by the caller, not duplicated here.
assert.match(script, /'start' \{ Start-Stack \}/);
assert.match(script, /'probe' \{ Get-Probe \}/);
assert.match(
  script,
  /'stop' \{\s*\n\s*Stop-TrackedProcesses/,
);
assert.doesNotMatch(script, /'restart'/);
// Canonical action set: the map-only lifecycle actions are additive and do
// not replace or rename the existing full-stack actions.
assert.match(
  script,
  /\[ValidateSet\('setup', 'start', 'stop', 'health', 'probe', 'map-stop', 'map-start', 'map-restart'\)\]/,
);

// The script resolves its own repository root at runtime, so a caller only
// supplies the action name: `ro-stack.ps1 <start|stop>`.
assert.match(script, /\$scriptRoot\s*=\s*\$PSScriptRoot/);

console.log('OPS_STACK_LIFECYCLE_PASS');
