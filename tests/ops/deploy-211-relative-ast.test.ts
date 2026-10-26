import { afterEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { progressChild } from '../../scripts/lib/progress-child.mjs';

// Explicit static-policy exception: prompt PR347 R2 requires a PowerShell AST gate.
// These fixtures are parsed, never executed; behavioral coverage stays in the path matrix.
describe.runIf(process.platform === 'win32')('deploy relative-path AST policy', async () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
  async function check(root?: string) {
    const r = await progressChild('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.resolve('scripts/check-deploy-relative-paths.ps1'), ...(root ? ['-Root', root] : [])], { encoding: 'utf8', windowsHide: true });
    expect(r.error).toBeUndefined();
    return { ...r, findings: JSON.parse(r.stdout.replace(/^﻿/, '')).findings };
  }
  test('deploy-211 and rollback-211 use no raw Length plus one slicing', async () => {
    const r = await check();
    expect(r.status, r.stdout + r.stderr).toBe(0); expect(r.findings).toEqual([]);
  }, 0);
  test.each(['deploy-211-probe.ps1', 'rollback-211-probe.ps1'])('rejects nested/case/whitespace syntax in %s', async name => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'g211-relative-ast-'))); roots.push(root);
    fs.mkdirSync(path.join(root, 'nested'));
    fs.writeFileSync(path.join(root, 'nested', name), 'function Probe { $path.sUbStRiNg( ( $root.lEnGtH + (1) ) ) }');
    const r = await check(root);
    expect(r.status).toBe(1);
    expect(r.findings).toEqual([{ code: 'RAW_RELATIVE_PATH_LENGTH', file: path.join(root, 'nested', name), line: 1 }]);
  }, 0);
  test('allows shared-helper calls and fixed URL-prefix slicing', async () => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'g211-relative-ast-'))); roots.push(root);
    fs.writeFileSync(path.join(root, 'deploy-211-probe.ps1'), "Get-DeployRelativePath $root $path; $rel.Substring('public/'.Length); $native.Substring(4)");
    const r = await check(root);
    expect(r.status, r.stdout + r.stderr).toBe(0); expect(r.findings).toEqual([]);
  }, 0);
});
