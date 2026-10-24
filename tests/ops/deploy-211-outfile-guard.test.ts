import { afterEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// Prompt / LESSONS H: no writes to PROD, no reparse traversal, boundary-aware identity.
// Every PROD below is disposable scratch, never the live production directory.
describe.runIf(process.platform === 'win32')('deployment report OutFile admission', () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
  function fixture() {
    const parent = process.env.G211_OUTFILE_SCRATCH || 'E:/codex-task-data/g211-outfile-guard/scratch';
    fs.mkdirSync(parent, { recursive: true });
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(parent, 'outfile-'))); roots.push(root);
    const tool = path.join(root, 'tool'), prod = path.join(root, 'PROD');
    fs.mkdirSync(tool); fs.mkdirSync(prod);
    for (const file of ['paths.ps1', 'verify.ps1', 'record-version.ps1']) fs.copyFileSync(path.join('ops/ro-stack/deploy-211', file), path.join(tool, file));
    // PowerShell has no registerHooks; mutate disposable copies, never product files.
    if (process.env.G211_OUTFILE_MUTATION) {
      const m = JSON.parse(process.env.G211_OUTFILE_MUTATION);
      const file = path.join(tool, m.file), text = fs.readFileSync(file, 'utf8');
      if (text.split(m.from).length !== 2) throw Error('MUTATION_TARGET_NOT_UNIQUE');
      fs.writeFileSync(file, text.replace(m.from, m.to));
      fs.appendFileSync(process.env.G211_OUTFILE_MUTATION_APPLIED!, 'applied\n');
    }
    return { root, tool, prod };
  }
  function cli(f: ReturnType<typeof fixture>, script: string, out: string, prod = f.prod) {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.resolve('tests/ops/fixtures/outfile-cli.ps1'), '-Tool', f.tool, '-Script', script, '-ProductionRoot', prod, '-OutFile', out], { cwd: f.root, encoding: 'utf8', timeout: 20000, windowsHide: true });
    expect(r.error).toBeUndefined();
    return r;
  }
  test.each(['verify.ps1', 'record-version.ps1'])('%s refuses a junction into PROD before writing', script => {
    const f = fixture(), link = path.join(f.root, 'outside-alias'), protectedFile = path.join(f.prod, 'report.json');
    fs.writeFileSync(protectedFile, 'protected bytes');
    fs.symlinkSync(f.prod, link, 'junction');
    try {
      const r = cli(f, script, path.join(link, 'report.json'));
      expect(fs.readFileSync(protectedFile, 'utf8')).toBe('protected bytes');
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain('LINK_REFUSED');
    } finally { fs.unlinkSync(link); }
  }, 30000);
});
