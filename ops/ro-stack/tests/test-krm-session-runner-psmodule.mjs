import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {windowsPowerShellEnv} from '../legacy-production-baseline.mjs';

const runnerUrl = new URL('../krm-session-runner.mjs', import.meta.url);
const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

test('session runner PowerShell children drop inherited PSModulePath', () => {
  const source = fs.readFileSync(runnerUrl, 'utf8');
  const calls = [...source.matchAll(/execFileSync\('powershell\.exe',[\s\S]*?\}\)/g)];
  assert.equal(calls.length, 4);
  for (const call of calls) assert.match(call[0], /env:windowsPowerShellEnv\(\)/);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'krm-psmod-'));
  try {
    const mod = path.join(root, 'Microsoft.PowerShell.Utility');
    fs.mkdirSync(mod);
    fs.writeFileSync(path.join(mod, 'Microsoft.PowerShell.Utility.psm1'), "function Get-FileHash { throw 'POISONED_GET_FILEHASH' }\nExport-ModuleMember -Function Get-FileHash\n");
    fs.writeFileSync(path.join(mod, 'Microsoft.PowerShell.Utility.psd1'), "@{ ModuleVersion='9.9.9'; GUID='11111111-1111-1111-1111-111111111111'; RootModule='Microsoft.PowerShell.Utility.psm1'; FunctionsToExport='Get-FileHash' }\n");
    const sample = path.join(root, 'sample.bin');
    fs.writeFileSync(sample, Buffer.from('krm-session-runner-psmodule'));
    const command = "Get-FileHash -Algorithm SHA256 -LiteralPath '" + sample.replaceAll("'", "''") + "' | Select-Object -ExpandProperty Hash";
    const poisoned = {...process.env, PSModulePath: root};
    const bad = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', command], {encoding:'utf8', env:poisoned, windowsHide:true, timeout:20000});
    assert.notEqual(bad.status, 0, bad.stdout);
    assert.match(String(bad.stdout) + String(bad.stderr), /POISONED_GET_FILEHASH/);
    const good = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', command], {encoding:'utf8', env:windowsPowerShellEnv(poisoned), windowsHide:true, timeout:20000});
    assert.equal(good.status, 0, String(good.stdout) + String(good.stderr));
    const expected = createHash('sha256').update(fs.readFileSync(sample)).digest('hex').toUpperCase();
    assert.equal(good.stdout.trim().toUpperCase(), expected);
    assert.equal(Object.keys(windowsPowerShellEnv(poisoned)).some(key => key.toUpperCase() === 'PSMODULEPATH'), false);
  } finally {
    fs.rmSync(root, {recursive:true, force:true});
  }
});
