// G8L-211 P3: restart-group.ps1 (Stop-Map -> Stop-Char -> [hook] -> Start-Char -> char gate -> Start-Map).
// Static checks run everywhere; the behavioural suite (tests/test-restart-group.ps1, fixture processes only)
// runs on Windows. Nothing here touches production or starts a game server.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('../', import.meta.url));
const read = (name) => fs.readFileSync(`${DIR}${name}`, 'utf8');
const TOOL = 'restart-group.ps1';
const LIB = 'char-lifecycle.lib.ps1';

test('restart-group tool and lib exist and are ASCII (Windows PowerShell 5.1 reads BOM-less files as ANSI)', () => {
  for (const name of [TOOL, LIB]) {
    assert.ok(fs.existsSync(`${DIR}${name}`), `${name} missing`);
    assert.ok(!/[^\x00-\x7f]/.test(read(name)), `${name} has non-ASCII bytes`);
  }
});

test('char is started detached (CIM Win32_Process.Create), never as a child of the script', () => {
  const lib = read(LIB);
  const start = lib.slice(lib.indexOf('function Start-CharDetached'), lib.indexOf('function Invoke-CharLaunchWorker'));
  assert.match(start, /Invoke-CimMethod -ClassName Win32_Process -MethodName Create/);
  assert.doesNotMatch(start, /Start-Process/);
  // Own hidden console (CREATE_NEW_CONSOLE + SW_HIDE) so graceful-console-signal can stop it later; no new process group (it would ignore CTRL_C).
  assert.match(lib, /CREATE_NEW_CONSOLE=0x10/);
  assert.doesNotMatch(lib, /CREATE_NEW_PROCESS_GROUP|0x200\b/);
  assert.match(lib, /CHAR_LAUNCHER_IN_JOB/);
  assert.doesNotMatch(read(TOOL), /Start-Process[^\n]*char/i);
});

test('every process lookup is path-scoped (production runs on the same machine)', () => {
  for (const name of [TOOL, LIB]) {
    const src = read(name);
    assert.doesNotMatch(src, /Get-CimInstance Win32_Process -Filter "Name='(map|char|login)-server\.exe'"/, `${name}: name-only process lookup`);
  }
  assert.match(read(LIB), /function Get-RuntimeProcess/);
});

test('no forced termination of game servers', () => {
  for (const name of [TOOL, LIB]) {
    const src = read(name);
    assert.doesNotMatch(src, /Stop-Process|taskkill|TerminateProcess/i, `${name}`);
  }
  // A timed-out hook is marked (left_running), never killed: killing a half-done rotation corrupts DB/conf and abandons its mutex.
  assert.doesNotMatch(read(LIB), /\.Kill\(\)/);
  assert.match(read(LIB), /HOOK_TIMEOUT/);
  assert.match(read(LIB), /left_running/);
});

test('hook interface: fixed stage list, output never recorded, notification stages reserved', () => {
  const lib = read(LIB);
  assert.match(lib, /\$RestartHookStages=@\('before_stop','while_stopped','char_gate_failed','after_ready','finished'\)/);
  assert.match(lib, /RedirectStandardOutput=\$true/);
  assert.doesNotMatch(lib, /\$stdoutTask\.Result|\$stderrTask\.Result/);
});

test('restart and resume run detached by default and take the lifecycle lock', () => {
  const tool = read(TOOL);
  assert.match(tool, /\[ValidateSet\('preflight','restart','resume'\)\]/);
  assert.match(tool, /if\(\$Action -ne 'preflight' -and -not \$Worker -and -not \$Foreground\)/);
  assert.match(tool, /lifecycle\.lock/);
  assert.match(tool, /forced_termination=\$false/);
});

test('E9: the map start is delegated to restart-map start-map under the group lock; the group never triggers the canonical task itself', () => {
  const tool = read(TOOL);
  const lib = read(LIB);
  assert.match(tool, /Invoke-RestartMapChild -Action start-map[^\n]*-GroupLockPid \$PID/);
  assert.match(tool, /Invoke-RestartMapChild -Action preflight/);
  assert.doesNotMatch(tool, /Start-ScheduledTask -TaskName \$MapTaskName/);
  assert.doesNotMatch(tool, /Get-MapReplacementByPath/);
  assert.match(tool, /function Assert-GroupSelfIdentity/);
  assert.match(lib, /\$TimeoutMilliseconds=if\(\$Action -eq 'preflight'\)\{60000\}else\{\$ReadyTimeoutSeconds\*4000\+30000\}/, 'child wait bound changed (docs/g211/restart-group.md states 60 s / 4 x ReadyTimeoutSeconds + 30 s)');
  assert.doesNotMatch(lib, /2>\$errorPath|2>\$/, 'a 2> redirect of a native command throws NativeCommandError under ErrorActionPreference=Stop in Windows PowerShell 5.1');
  assert.equal((tool.match(/Assert-MapTask /g) ?? []).length, (tool.match(/Assert-MapTask [^\n]*-ExpectedContract V3/g) ?? []).length, 'every Assert-MapTask call in the tool requires the V3 contract');
  assert.match(lib, /function Invoke-RestartMapChild/);
  assert.match(lib, /'-GroupLockPid'/);
  const doc = fs.readFileSync(`${DIR}../../docs/g211/restart-group.md`, 'utf8');
  for (const needle of ['start-map', '-GroupLockPid', 'START_MAP_GROUP_LOCK_NOT_HELD', 'START_MAP_GROUP_PARENT_MISMATCH', 'IN-3', 'UNQUALIFIED_MAP_KILLED', 'GROUP_SELF_COMMAND_LINE_NOT_ABSOLUTE_FILE', 'MAP_START_CHILD_TIMEOUT']) {
    assert.ok(doc.includes(needle), `docs/g211/restart-group.md missing ${needle}`);
  }
});

test('while_stopped hook contract is documented for the rotate integration (PR #284)', () => {
  const doc = fs.readFileSync(`${DIR}../../docs/g211/restart-group.md`, 'utf8');
  for (const needle of ['-Stage', '-RunId', '-ReceiptPath', '-Result', 'while_stopped', 'char_gate_failed', 'HOOK_TIMEOUT', 'HOOK_FAILED',
    'left_running', 'next_step', 'HOOK_WHILE_STOPPED_TIMEOUT', 'map_left_stopped', 'HookTimeoutSeconds',
    'HOOK_WHILE_STOPPED_HOLD', 'STOPPED_HOOK_HOLD_ESCALATE', 'hook_hold']) {
    assert.ok(doc.includes(needle), `docs/g211/restart-group.md missing ${needle}`);
  }
});

test('every tool file parses as PowerShell', (t) => {
  const probe = spawnSync('powershell.exe', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) return t.skip('powershell.exe unavailable');
  for (const name of [TOOL, LIB, 'tests/test-restart-group.ps1']) {
    const script = `$e=$null;[void][Management.Automation.Language.Parser]::ParseFile('${DIR}${name}',[ref]$null,[ref]$e);if($e){$e|ForEach-Object{$_.Message};exit 1}`;
    const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${name} parse errors: ${r.stdout}`);
  }
});

test('behavioural suite on Windows (fixture char only)', { timeout: 240000 }, (t) => {
  if (process.platform !== 'win32') return t.skip('Windows only');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', `${DIR}tests/test-restart-group.ps1`], { encoding: 'utf8', timeout: 230000 });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /RESTART_GROUP_TESTS_PASS/);
});
