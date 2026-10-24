import { afterEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// PR347 MINOR-3 explicitly requests a static AST policy, not a source-text assertion.
// Parse disposable scripts through the public checker CLI; never execute their contents.
describe.runIf(process.platform === 'win32')('deploy relative-path equivalent AST forms', () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
  function check(source: string, name = 'deploy-211-probe.ps1') {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'g211-ast-forms-'))); roots.push(root);
    const file = path.join(root, name);
    fs.writeFileSync(file, source);
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.resolve(process.env.G211_RELATIVE_AST_CHECKER || 'scripts/check-deploy-relative-paths.ps1'), '-Root', root], { encoding: 'utf8', timeout: 20000, windowsHide: true });
    expect(r.error).toBeUndefined();
    return { ...r, file, findings: JSON.parse(r.stdout.replace(/^﻿/, '')).findings };
  }
  test.each([
    '$path.Substring(1 + $root.Length)',
    '$path.Substring(($root.Length + 1), 8)',
    '$path.Substring((1 + $root.Length), 8)',
    '$path.Remove(0, $root.Length + 1)',
    '$path.rEmOvE((0), ((1) + $root.lEnGtH))',
  ])('rejects direct equivalent slicing / %s', source => {
    const r = check(source);
    expect(r.status, r.stdout + r.stderr).toBe(1);
    expect(r.findings).toEqual([{ code: 'RAW_RELATIVE_PATH_LENGTH', file: r.file, line: 1 }]);
  }, 30000);
  test.each(['verify.ps1', 'record-version.ps1', 'another-tool.ps1'])('covers other script names / %s', name => {
    const r = check('$path.Substring($root.Length + 1)', name);
    expect(r.status, r.stdout + r.stderr).toBe(1);
    expect(r.findings).toEqual([{ code: 'RAW_RELATIVE_PATH_LENGTH', file: r.file, line: 1 }]);
  }, 30000);
  test.each([
    "Get-DeployRelativePath $root $path; $path.Substring('public/'.Length); $native.Substring(4)",
    '$value.Remove(1, $root.Length + 1); $value.Substring($root.Length); $value.Remove(0, 4)',
  ])('allows helper calls and non-relative slicing / %s', source => {
    const r = check(source);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.findings).toEqual([]);
  }, 30000);
});
