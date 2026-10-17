// G8L-211 deploy skill v2.2: the deploy-211 tool family lives in the repo and writes its run records outside it.
// Static checks only (PowerShell parser + source text); nothing here touches production or starts a service.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('../deploy-211/', import.meta.url));
const FAMILY = ['deploy-211', 'rollback-211', 'deploy-55', 'rollback-55', 'verify', 'record-version'];
const WORKERS = ['deploy-211', 'rollback-211', 'deploy-55', 'rollback-55'];
const RUN_ROOT_DEFAULT = String.raw`E:\codex-task-data\g211-tools\i3-runbooks\runs`;
const read = (name) => fs.readFileSync(`${DIR}${name}.ps1`, 'utf8');

test('the six deploy tools are in ops/ro-stack/deploy-211', () => {
  for (const name of FAMILY) assert.ok(fs.existsSync(`${DIR}${name}.ps1`), `${name}.ps1 missing`);
});

test('every tool parses as PowerShell', (t) => {
  const probe = spawnSync('powershell.exe', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) return t.skip('powershell.exe unavailable');
  for (const name of FAMILY) {
    const script = `$e=$null;[void][Management.Automation.Language.Parser]::ParseFile('${DIR}${name}.ps1',[ref]$null,[ref]$e);if($e){$e|ForEach-Object{$_.Message};exit 1}`;
    const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${name}.ps1 parse errors: ${r.stdout}`);
  }
});

test('deploy/rollback scripts keep run records out of the repo through -RunRoot and hand it to the detached worker', () => {
  for (const name of WORKERS) {
    const src = read(name);
    assert.ok(src.includes(`[string]$RunRoot='${RUN_ROOT_DEFAULT}'`), `${name}: -RunRoot default`);
    assert.ok(/\$run=Join-Path \$RunRoot \$DeployId/.test(src), `${name}: $run must come from $RunRoot`);
    assert.ok(src.includes(`'-RunRoot',"\`"$RunRoot\`""`), `${name}: worker must receive -RunRoot`);
    assert.ok(!src.includes('"runs\$DeployId"'), `${name}: no run folder next to the script`);
  }
});

test('no tool in the family depends on the old i3-runbooks folder except the run-record default', () => {
  for (const name of FAMILY) {
    const left = read(name).split(RUN_ROOT_DEFAULT).join('').match(/i3-runbooks/g) ?? [];
    assert.equal(left.length, 0, `${name}: stray i3-runbooks reference`);
  }
});
