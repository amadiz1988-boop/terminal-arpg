import { afterEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// PR347 R2 MINOR-1/2: pin missing public behavior without editing existing suites (D31).
describe.runIf(process.platform === 'win32')('deploy PR347 review regressions', () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
  function put(file: string, text: string) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
  function fixture() {
    const parent = process.env.G211_OUTFILE_SCRATCH || os.tmpdir();
    fs.mkdirSync(parent, { recursive: true });
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(parent, 'minors-'))); roots.push(root);
    const tool = path.join(root, 'tool'), target = path.join(root, 'target'), candidate = path.join(root, 'candidate');
    fs.mkdirSync(tool);
    for (const file of ['deploy-211.ps1', 'paths.ps1', 'dependencies.ps1', 'dependencies.mjs']) fs.copyFileSync(path.join('ops/ro-stack/deploy-211', file), path.join(tool, file));
    if (process.env.G211_MINOR_MUTATION) {
      const m = JSON.parse(process.env.G211_MINOR_MUTATION);
      const file = path.join(tool, m.file), text = fs.readFileSync(file, 'utf8');
      if (text.split(m.from).length !== 2) throw Error('MUTATION_TARGET_NOT_UNIQUE');
      fs.writeFileSync(file, text.replace(m.from, m.to));
      fs.appendFileSync(process.env.G211_OUTFILE_MUTATION_APPLIED!, 'applied\n');
    }
    put(path.join(target, 'ops/ro-stack/offline.txt'), 'offline');
    put(path.join(candidate, 'public/ro/path.txt'), 'payload');
    return { root, tool, target, candidate };
  }
  function plan(f: ReturnType<typeof fixture>, remove: string[], productionRoot?: string) {
    const config = path.join(f.root, 'input.json');
    put(config, JSON.stringify({ ...f, remove, script: 'deploy', productionRoot }));
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.resolve('tests/ops/fixtures/deploy-path-plan.ps1'), '-Config', config], { cwd: path.parse(f.root).root, encoding: 'utf8', timeout: 20000, windowsHide: true });
    expect(r.error).toBeUndefined(); expect(r.status, r.stdout + r.stderr).toBe(0);
    return JSON.parse(r.stdout.replace(/^﻿/, ''));
  }
  test.each(['public/.local/secret.txt', 'public\\.local.\\secret.txt', 'public\\.local \\secret.txt'])('forbids normalized .local component / %s', input => {
    const f = fixture(), file = path.join(f.target, 'public/.local/secret.txt');
    put(file, 'protected bytes');
    const p = plan(f, [input]);
    expect(p.blockers).toContain('FORBIDDEN_PATH(public\\.local\\secret.txt)');
    expect(p.files.filter((entry: { action: string }) => entry.action === 'delete')).toEqual([]);
    expect(fs.readFileSync(file, 'utf8')).toBe('protected bytes');
  }, 30000);
  test('disk-root planner uses the current scratch volume and collision-free relative names', () => {
    const f = fixture(), disk = path.parse(f.root).root, name = path.basename(f.root);
    const rel = `public\\${name}\\missing.txt`, outside = `Xpublic\\${name}\\missing.txt`;
    // Read-only real planner; no file or directory is created at the disk root.
    expect(fs.existsSync(path.join(disk, rel))).toBe(false);
    const p = plan(f, [outside, rel], disk);
    expect(p.blockers).toEqual([
      'CANDIDATE_MUST_NOT_LIVE_UNDER_PROD',
      `OUT_OF_ITEM_SCOPE(${outside}) - only ops\\ro-stack\\** (dashboard backend/static) and public\\** belong to #211`,
      `DELETE_TARGET_ABSENT(${rel})`,
    ]);
    const deleted = p.files.filter((entry: { action: string }) => entry.action === 'delete');
    expect(deleted).toHaveLength(1);
    expect(deleted[0].rel).toBe(rel); expect(deleted[0].target).toBe(path.join(disk, rel));
    const added = p.files.find((entry: { action: string }) => entry.action === 'add');
    expect(added.rel).toBe('public\\ro\\path.txt'); expect(added.target).toBe(path.join(disk, 'public/ro/path.txt'));
    expect(fs.existsSync(path.join(disk, rel))).toBe(false);
  }, 30000);
});
