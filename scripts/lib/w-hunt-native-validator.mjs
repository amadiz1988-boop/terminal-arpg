// W-HUNT-a fix1: the fake queue uses pa_contract::validate itself (Native header :486-522).
// The executable/objects live outside the checkout. Missing Native/compiler is an error, never a skip or JS fallback.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const contract = fileURLToPath(new URL('../../docs/g211/native-contract/persistent_agent_commands.json', import.meta.url));
let executable = process.env.W_HUNT_NATIVE_VALIDATOR;
export function nativePayloadShape(action, payload) {
  if (!executable) {
    const native = process.env.G108_NATIVE_ROOT ?? process.env.GHOST_ISLAND_NATIVE_ROOT ?? process.env.NATIVE_REPO ?? 'C:/Users/Administrator/source/ghost-island-rathena';
    const source = fileURLToPath(new URL('../fixtures/w-hunt-native-validator.cpp', import.meta.url));
    const output = mkdtempSync(join(process.env.W_HUNT_TEST_TMP ?? tmpdir(), 'w-hunt-native-'));
    executable = join(output, 'shape.exe');
    const build = `$ErrorActionPreference='Stop'; $vswhere=Join-Path \${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'; ` +
      `$vs=& $vswhere -latest -products * -property installationPath; if (!$vs) {throw 'MSVC_NOT_FOUND'}; ` +
      `$vc=Join-Path $vs 'VC/Auxiliary/Build/vcvars64.bat'; ` +
      `$build='call "'+$vc+'" >nul 2>&1 && cl /nologo /std:c++17 /EHsc /W3 /I "${native}/src" /Fo"${output}/shape.obj" /Fe"${executable}" "${source}" /link /SUBSYSTEM:CONSOLE'; ` +
      `& cmd /c $build; if ($LASTEXITCODE -ne 0) {throw 'NATIVE_VALIDATOR_BUILD_FAILED'}`;
    const compiled = spawnSync('powershell.exe', ['-NoProfile', '-Command', build], { encoding: 'utf8', timeout: 90_000 });
    assert.equal(compiled.status, 0, `Native validator build: ${compiled.error ?? ''}\n${compiled.stdout}\n${compiled.stderr}`);
  }
  const result = spawnSync(executable, [contract], { input: JSON.stringify({ action, payload }), encoding: 'utf8', timeout: 10_000 });
  assert.equal(result.status, 0, `Native validator: ${result.error ?? ''} ${result.stderr}`);
  return JSON.parse(result.stdout);
}
