import { afterEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

// Prompt / LESSONS H: no writes to PROD, no reparse traversal, boundary-aware identity.
// Every PROD below is disposable scratch, never the live production directory.
describe.runIf(process.platform === 'win32')('deployment report OutFile admission', () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
  function fixture() {
    const parent = process.env.G211_OUTFILE_SCRATCH || os.tmpdir();
    fs.mkdirSync(parent, { recursive: true });
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(parent, 'outfile-'))); roots.push(root);
    const tool = path.join(root, 'tool'), prod = path.join(root, 'PROD');
    fs.mkdirSync(tool); fs.mkdirSync(prod);
    for (const file of ['paths.ps1', 'verify.ps1', 'record-version.ps1']) fs.copyFileSync(path.join(process.env.G211_OUTFILE_TOOL || 'ops/ro-stack/deploy-211', file), path.join(tool, file));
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
  const forms = [
    { name: 'absolute', value: (p: string) => p },
    { name: 'relative', value: (p: string, root: string) => path.relative(root, p) },
    { name: 'forward slash', value: (p: string) => p.replaceAll('\\', '/') },
    { name: 'backslash', value: (p: string) => p.replaceAll('/', '\\') },
    { name: './', value: (p: string, root: string) => './' + path.relative(root, p) },
    { name: 'dotdot', value: (p: string) => path.join(path.dirname(p), 'unused') + '\\..\\' + path.basename(p) },
    { name: 'double slash', value: (p: string) => p.replaceAll('\\', '//') },
    { name: 'trailing dot', value: (p: string) => p + '.' },
    { name: 'trailing space', value: (p: string) => p + ' ' },
    { name: 'case', value: (p: string) => p.toUpperCase() },
  ];
  describe.each(['verify.ps1', 'record-version.ps1'])('%s', script => {
    function written(r: ReturnType<typeof cli>, file: string) {
      // verify's offline health verdict remains FAIL; output admission is independent.
      expect(r.status, r.stdout + r.stderr).toBe(script === 'verify.ps1' ? 1 : 0);
      expect(r.stderr).toBe('');
      expect(JSON.parse(fs.readFileSync(file, 'utf8')).read_only).toBe(true);
    }
    test.each(forms)('refuses PROD descendant / $name', form => {
      const f = fixture(), file = path.join(f.prod, 'report.json');
      fs.writeFileSync(file, 'protected bytes');
      const r = cli(f, script, form.value(file, f.root), form.value(f.prod, f.root));
      expect(fs.readFileSync(file, 'utf8')).toBe('protected bytes');
      expect(r.status).not.toBe(0); expect(r.stderr).toContain('OUTFILE_UNDER_PROD_REFUSED');
    }, 30000);
    test.each(forms)('allows regular PROD2 sibling / $name', form => {
      const f = fixture(), file = path.join(f.root, 'PROD2', 'nested', 'report.json');
      const r = cli(f, script, form.value(file, f.root), form.value(f.prod, f.root));
      written(r, file);
      expect(fs.readdirSync(f.prod)).toEqual([]);
    }, 30000);
    test('refuses PROD equality and a missing descendant without creating directories', () => {
      const f = fixture();
      for (const file of [f.prod, path.join(f.prod, 'missing', 'report.json')]) {
        const r = cli(f, script, file);
        expect(r.status).not.toBe(0); expect(r.stderr).toContain('OUTFILE_UNDER_PROD_REFUSED');
        expect(fs.readdirSync(f.prod)).toEqual([]);
      }
    }, 30000);
    test.each(['junction', 'dir', 'file'] as const)('refuses PROD2 %s alias into PROD', kind => {
      const f = fixture(), file = path.join(f.prod, 'report.json'), link = path.join(f.root, 'PROD2');
      fs.writeFileSync(file, 'protected bytes');
      fs.symlinkSync(kind === 'file' ? file : f.prod, link, kind);
      try {
        const r = cli(f, script, kind === 'file' ? link : path.join(link, 'missing', 'report.json'));
        expect(r.status).not.toBe(0); expect(r.stderr).toContain('LINK_REFUSED');
        expect(fs.readdirSync(f.prod)).toEqual(['report.json']);
        expect(fs.readFileSync(file, 'utf8')).toBe('protected bytes');
      } finally { fs.unlinkSync(link); }
    }, 30000);
    test('refuses a dangling file symlink before creating its PROD target', () => {
      const f = fixture(), file = path.join(f.prod, 'missing.json'), link = path.join(f.root, 'dangling.json');
      fs.symlinkSync(file, link, 'file');
      try {
        const r = cli(f, script, link);
        expect(fs.existsSync(file)).toBe(false);
        expect(r.status).not.toBe(0); expect(r.stderr).toContain('LINK_REFUSED');
      } finally { fs.unlinkSync(link); }
    }, 30000);
    test('refuses reparse outside PROD and reparse ProductionRoot', () => {
      const f = fixture(), outside = path.join(f.root, 'outside'), link = path.join(f.root, 'alias');
      fs.mkdirSync(outside); fs.symlinkSync(outside, link, 'junction');
      try {
        const r = cli(f, script, path.join(link, 'report.json'));
        expect(r.status).not.toBe(0); expect(r.stderr).toContain('LINK_REFUSED');
        const p = cli(f, script, path.join(outside, 'report.json'), link);
        expect(p.status).not.toBe(0); expect(p.stderr).toContain('LINK_REFUSED');
        expect(fs.readdirSync(outside)).toEqual([]);
      } finally { fs.unlinkSync(link); }
    }, 30000);
    test.each(['UNC', 'extended', 'extended UNC', 'device'])('refuses %s namespace', namespace => {
      const f = fixture(), file = path.join(f.root, 'report.json');
      const unc = `\\\\localhost\\${file[0]}$${file.slice(2)}`;
      const input = namespace === 'UNC' ? unc : namespace === 'extended' ? `\\\\?\\${file}` : namespace === 'extended UNC' ? `\\\\?\\UNC\\${unc.slice(2)}` : `\\\\.\\${file}`;
      const r = cli(f, script, input);
      expect(r.status).not.toBe(0); expect(r.stderr).toContain('PATH_NOT_LOCAL');
      expect(fs.existsSync(file)).toBe(false);
    }, 30000);
    test('8.3 aliases preserve PROD identity and allow a regular prefix sibling', () => {
      // Short-name coverage needs an 8.3-enabled volume (system TEMP), not a fixed drive.
      const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'g211-outfile-short-'))); roots.push(root);
      const f = fixture(), prod = path.join(root, 'production-long-name'), sibling = prod + '2';
      fs.mkdirSync(prod); fs.mkdirSync(sibling);
      const short = (folder: string) => {
        const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(New-Object -ComObject Scripting.FileSystemObject).GetFolder('${folder.replaceAll("'", "''")}').ShortPath`], { encoding: 'utf8', timeout: 15000, windowsHide: true });
        expect(r.status, r.stderr).toBe(0); expect(r.stdout).toContain('~'); return r.stdout.trim();
      };
      const protectedFile = path.join(prod, 'report.json'); fs.writeFileSync(protectedFile, 'protected bytes');
      const prodAlias = short(prod);
      for (const productionRoot of [prod, prodAlias]) {
        const refused = cli(f, script, path.join(prodAlias, 'report.json'), productionRoot);
        expect(refused.status).not.toBe(0); expect(refused.stderr).toContain('OUTFILE_UNDER_PROD_REFUSED');
        expect(fs.readFileSync(protectedFile, 'utf8')).toBe('protected bytes');
      }
      const file = path.join(sibling, 'report.json');
      written(cli(f, script, path.join(short(sibling), 'report.json'), short(prod)), file);
    }, 30000);
  });
});
