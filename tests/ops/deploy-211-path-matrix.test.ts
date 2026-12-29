import { afterEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { progressChild } from '../../scripts/lib/progress-child.mjs';
import { createHash } from 'node:crypto';

// Expectations: LESSONS H / REVIEW-STANDARDS input forms / prompt r2 (2026-10-24).
// A same-name prefix sibling is not a descendant; only scratch files are used.
describe.runIf(process.platform === 'win32')('deploy path form matrix', async () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
  function put(file: string, bytes: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes);
  }
  function fixture() {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'g211-path-matrix-'))); roots.push(root);
    const tool = path.join(root, 'tool'), target = path.join(root, 'target'), candidate = target + '-candidate';
    fs.cpSync('ops/ro-stack/deploy-211', tool, { recursive: true });
    fs.mkdirSync(path.join(root, 'dashboard'));
    fs.copyFileSync('ops/ro-stack/dashboard/service-media-list.mjs', path.join(root, 'dashboard/service-media-list.mjs'));
    const paths = path.join(tool, 'paths.ps1');
    const source = fs.readFileSync(paths, 'utf8');
    fs.writeFileSync(paths, source.replace(/\$DefaultProductionRoot='[^']*'/, `$DefaultProductionRoot='${root}-fake-live\\ro-stack'`));
    // PS has no registerHooks: mutate only this disposable tool copy, never the checkout.
    if (process.env.DEPLOY_211_PS_MUTATION) {
      const m = JSON.parse(process.env.DEPLOY_211_PS_MUTATION);
      const file = path.join(tool, m.file), text = fs.readFileSync(file, 'utf8');
      if (text.split(m.from).length !== 2) throw Error('MUTATION_TARGET_NOT_UNIQUE');
      fs.writeFileSync(file, text.replace(m.from, m.to));
      fs.appendFileSync(process.env.DEPLOY_211_MUTATION_APPLIED!, 'applied\n');
    }
    put(path.join(target, 'ops/ro-stack/offline.txt'), 'offline');
    put(path.join(candidate, 'public/ro/path.txt'), 'payload');
    return { root, tool, target, candidate, runRoot: path.join(root, 'runs') };
  }
  // 子程序被停掉（例如可用記憶體不足）時，紅燈要看得到原因
  const child: typeof progressChild = async (...a) => { const r = await progressChild(...a); return { ...r, stderr: r.stderr + (r.error ? `\n${r.error.message}` : '') }; };
  async function cli(f: ReturnType<typeof fixture>, extra: string[] = []) {
    return await child('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(f.tool, 'deploy-211.ps1'), '-DeployId', 'matrix', '-FixtureRoot', f.root, '-ProductionRoot', f.target, '-CandidateDir', f.candidate, '-RunRoot', f.runRoot, '-SourceCommit', 'a'.repeat(40), ...extra], { cwd: path.parse(f.root).root, encoding: 'utf8', windowsHide: true });
  }
  async function plan(f: ReturnType<typeof fixture>, remove: string[] = [], script = 'deploy', productionRoot?: string) {
    const config = path.join(f.root, 'plan-input.json');
    put(config, JSON.stringify({ ...f, remove, script, productionRoot }));
    const r = await child('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.resolve('tests/ops/fixtures/deploy-path-plan.ps1'), '-Config', config], { cwd: path.parse(f.root).root, encoding: 'utf8', windowsHide: true });
    return { ...r, plan: r.status === 0 ? JSON.parse(r.stdout.replace(/^﻿/, '')) : null };
  }
  async function short(p: string) {
    const r = await child('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(New-Object -ComObject Scripting.FileSystemObject).GetFolder('${p.replaceAll("'", "''")}').ShortPath`], { encoding: 'utf8', windowsHide: true });
    expect(r.status, r.stderr).toBe(0); expect(r.stdout).toContain('~'); return r.stdout.trim();
  }
  const forms = [
    { name: 'absolute', root: (p: string) => p, rel: (p: string) => p },
    { name: 'relative', root: (p: string) => path.relative(path.parse(p).root, p), rel: (p: string) => p },
    { name: 'forward slash', root: (p: string) => p.replaceAll('\\', '/'), rel: (p: string) => p.replaceAll('\\', '/') },
    { name: 'backslash', root: (p: string) => p.replaceAll('/', '\\'), rel: (p: string) => p.replaceAll('/', '\\') },
    { name: './', root: (p: string) => './' + path.relative(path.parse(p).root, p).replaceAll('\\', '/'), rel: (p: string) => './' + p },
    { name: 'dotdot', root: (p: string) => p + '\\unused\\..', rel: (p: string) => 'unused/../' + p },
    { name: 'double slash', root: (p: string) => p.replaceAll('\\', '//'), rel: (p: string) => p.replaceAll('/', '//') },
    { name: 'trailing dot', root: (p: string) => p + '.', rel: (p: string) => p + '.' },
    { name: 'trailing space', root: (p: string) => p + ' ', rel: (p: string) => p + ' ' },
    { name: 'case', root: (p: string) => p.toUpperCase(), rel: (p: string) => p.toUpperCase() },
    { name: '8.3', root: short, rel: (p: string) => p },
    { name: 'UNC', root: (p: string) => `\\\\localhost\\${p[0]}$${p.slice(2)}`, rel: (p: string) => p, refused: true },
    { name: 'extended', root: (p: string) => `\\\\?\\${p}`, rel: (p: string) => p, refused: true },
    { name: 'extended UNC', root: (p: string) => `\\\\?\\UNC\\localhost\\${p[0]}$${p.slice(2)}`, rel: (p: string) => p, refused: true },
    { name: 'device', root: (p: string) => `\\\\.\\${p}`, rel: (p: string) => p, refused: true },
  ];
  function check(r: Awaited<ReturnType<typeof plan>>, form: typeof forms[number], blocker?: string) {
    if (form.refused) { expect(r.status).not.toBe(0); expect(r.stdout + r.stderr).toContain('PATH_NOT_LOCAL'); return; }
    expect(r.status, r.stdout + r.stderr).toBe(0);
    if (blocker) expect(r.plan.blockers.join(';')).toContain(blocker);
    else expect(r.plan.blockers).toEqual([]);
  }
  test.each(forms)('accepted action path / $name', async form => {
    const f = fixture(), aliased = { ...f, target: await form.root(f.target), candidate: await form.root(f.candidate) }, r = await cli(aliased);
    if (form.refused) { expect(r.status).not.toBe(0); expect(r.stdout + r.stderr).toContain('PATH_NOT_LOCAL'); return; }
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const p = JSON.parse(fs.readFileSync(path.join(f.runRoot, 'matrix/plan.json'), 'utf8'));
    expect(p.files[0].target.toLowerCase()).toBe(path.join(f.target, 'public/ro/path.txt').toLowerCase());
    expect(p.files[0].rel).toBe('public\\ro\\path.txt');
  }, 0);
  test('disk-root ProductionRoot keeps the complete relative scope and action path', async () => {
    const f = fixture();
    // No writes to the drive root: real planner only, candidate/ops scans stay in scratch.
    const r = await plan(f, ['Xpublic/f', 'public/f'], 'deploy', 'E:\\');
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.plan.blockers).toEqual([
      'OUT_OF_ITEM_SCOPE(Xpublic\\f) - only ops\\ro-stack\\** (dashboard backend/static) and public\\** belong to #211',
      'DELETE_TARGET_ABSENT(public\\f)',
    ]);
    const deleted = r.plan.files.filter((file: { action: string }) => file.action === 'delete');
    expect(deleted).toHaveLength(1);
    expect(deleted[0].rel).toBe('public\\f');
    expect(deleted[0].target).toBe('E:\\public\\f');
    const file = r.plan.files.find((file: { action: string }) => file.action === 'add');
    expect(file.rel).toBe('public\\ro\\path.txt');
    expect(file.target).toBe('E:\\public\\ro\\path.txt');
  }, 0);
  test('shared relative-path contract returns null outside and at either kind of root', async () => {
    const f = fixture(), source = path.join(f.tool, 'paths.ps1').replaceAll("'", "''");
    const command = `. '${source}'; [ordered]@{
      disk=(Get-DeployRelativePath 'E:\\' 'E:\\public\\f')
      case=(Get-DeployRelativePath 'E:\\prod' 'e:\\PROD\\public\\f')
      outside=(Get-DeployRelativePath 'E:\\prod' 'E:\\prod2\\public\\f')
      same=(Get-DeployRelativePath 'E:\\prod' 'E:\\prod')
      sameDisk=(Get-DeployRelativePath 'E:\\' 'E:\\')
      withinSame=(Test-DeployPathWithin 'E:\\' 'E:\\')
      allowSame=(Test-DeployPathWithin 'E:\\' 'E:\\' -AllowSame)
    } | ConvertTo-Json -Compress`;
    const r = await child('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', windowsHide: true });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(JSON.parse(r.stdout.replace(/^﻿/, ''))).toEqual({ disk: 'public\\f', case: 'public\\f', outside: null, same: null, sameDisk: null, withinSame: false, allowSame: true });
  }, 0);
  test.each(forms)('candidate containment / $name', async form => {
    const f = fixture(); f.candidate = path.join(f.target, 'nested');
    put(path.join(f.candidate, 'public/ro/a.txt'), 'nested candidate');
    check(await plan({ ...f, candidate: await form.root(f.candidate) }), form, 'CANDIDATE_MUST_NOT_LIVE_UNDER_PROD');
  }, 0);
  test.each(forms)('item scope / $name', async form => {
    const f = fixture(); put(path.join(f.root, 'outside.txt'), 'outside');
    for (const input of ['../outside.txt', 'public/../../outside.txt']) {
      const r = await plan({ ...f, target: await form.root(f.target) }, [form.rel(input)]);
      check(r, form, 'OUT_OF_ITEM_SCOPE');
      if (!form.refused) expect(r.plan.files.filter((file: { action: string }) => file.action === 'delete')).toEqual([]);
    }
  }, 0);
  test.each(forms)('forbidden component / $name', async form => {
    const f = fixture(); put(path.join(f.target, 'public/node_modules/secret.txt'), 'protected');
    check(await plan({ ...f, target: await form.root(f.target) }, [form.rel('public/node_modules/secret.txt')]), form, 'FORBIDDEN_PATH');
  }, 0);
  test.each([
    ['public\\..\\secret.txt', 'secret.txt', 'OUT_OF_ITEM_SCOPE'],
    ['public\\deploy-backups.\\secret.txt', 'public/deploy-backups/secret.txt', 'FORBIDDEN_PATH'],
    ['public\\deploy-backups \\secret.txt', 'public/deploy-backups/secret.txt', 'FORBIDDEN_PATH'],
    ['public\\deploy-backups. .\\secret.txt', 'public/deploy-backups/secret.txt', 'FORBIDDEN_PATH'],
    ['public\\node_modules.\\secret.txt', 'public/node_modules/secret.txt', 'FORBIDDEN_PATH'],
    ['public\\node_modules \\secret.txt', 'public/node_modules/secret.txt', 'FORBIDDEN_PATH'],
    ['ops\\ro-stack\\node_modules.\\secret.txt', 'ops/ro-stack/node_modules/secret.txt', 'FORBIDDEN_PATH'],
  ])('normalized forbidden input / %s', async (input, canonical, reason) => {
    const f = fixture(), protectedFile = path.join(f.target, canonical);
    put(protectedFile, 'protected bytes');
    const r = await plan(f, [input]);
    check(r, forms[0], reason);
    expect(r.plan.files.filter((file: { action: string }) => file.action === 'delete')).toEqual([]);
    expect(fs.readFileSync(protectedFile, 'utf8')).toBe('protected bytes');
  }, 0);
  test.each(forms)('file type / $name', async form => {
    const f = fixture(); put(path.join(f.candidate, 'public/probe.exe'), 'not an allowed Web file');
    check(await plan({ ...f, candidate: await form.root(f.candidate) }), form, 'FILE_TYPE_NOT_IN_211_SCOPE');
  }, 0);
  test.each(forms)('backup exists / $name', async form => {
    const f = fixture(); put(path.join(f.target, 'deploy-backups/matrix/owned.txt'), 'previous transaction');
    check(await plan({ ...f, target: await form.root(f.target) }), form, 'BACKUP_DIR_ALREADY_EXISTS');
  }, 0);
  test.each(forms)('rollback target outside / $name', async form => {
    const f = fixture(), outside = f.target + '2'; fs.mkdirSync(outside);
    put(path.join(f.runRoot, 'matrix/record.json'), JSON.stringify({ fixture_root: f.root, files: [{ target: await form.root(outside), rel: 'public/a.txt', prev_sha256: 'ABSENT', new_sha256: 'ABSENT' }] }));
    const r = await plan(f, [], 'rollback');
    check(r, form, 'TARGET_OUTSIDE_PROD');
  }, 0);
  test('rollback backup junction is refused before hashing or restoring', async () => {
    const f = fixture(), previous = path.join(f.root, 'previous'), link = path.join(f.root, 'backup-alias');
    const target = path.join(f.target, 'public/ro/path.txt');
    put(path.join(previous, 'path.txt'), 'previous bytes');
    put(target, 'deployed bytes');
    const sha = (bytes: string) => createHash('sha256').update(bytes).digest('hex').toUpperCase();
    put(path.join(f.runRoot, 'matrix/record.json'), JSON.stringify({ fixture_root: f.root, files: [{
      target, rel: 'public\\ro\\path.txt', backup: path.join(link, 'path.txt'),
      prev_sha256: sha('previous bytes'), new_sha256: sha('deployed bytes'),
    }] }));
    fs.symlinkSync(previous, link, 'junction');
    try {
      const r = await plan(f, [], 'rollback');
      expect(r.status).not.toBe(0); expect(r.stderr).toContain('LINK_REFUSED');
      expect(fs.readFileSync(target, 'utf8')).toBe('deployed bytes');
      expect(fs.readFileSync(path.join(previous, 'path.txt'), 'utf8')).toBe('previous bytes');
    } finally { fs.unlinkSync(link); }
  }, 0);
  test.each(forms)('fixture isolation / $name', async form => {
    const f = fixture(), outside = f.root + '2'; fs.mkdirSync(outside); roots.push(outside);
    const r = await child(process.execPath, [path.join(f.tool, 'dependencies.mjs'), 'fixture', f.root, await form.root(outside), path.join(f.runRoot, 'matrix'), f.candidate], { cwd: path.parse(f.root).root, encoding: 'utf8', windowsHide: true });
    expect(r.status).not.toBe(0); expect(r.stdout + r.stderr).toContain(form.refused ? 'PATH_NOT_LOCAL' : 'FIXTURE_PATH_OUTSIDE_ROOT');
  }, 0);
  test.each(forms)('fixture production exclusion / $name', async form => {
    const f = fixture();
    const r = await child(process.execPath, [path.join(f.tool, 'dependencies.mjs'), 'fixture', await form.root(path.dirname(f.root)), f.target, path.join(f.runRoot, 'matrix'), f.candidate], { cwd: path.parse(f.root).root, encoding: 'utf8', windowsHide: true });
    expect(r.status).not.toBe(0); expect(r.stdout + r.stderr).toContain(form.refused ? 'PATH_NOT_LOCAL' : 'FIXTURE_OVERLAPS_PRODUCTION');
  }, 0);
  test.each(forms)('fixture pair overlap / $name', async form => {
    const f = fixture();
    const r = await child(process.execPath, [path.join(f.tool, 'dependencies.mjs'), 'fixture', f.root, f.target, path.join(f.runRoot, 'matrix'), await form.root(f.target)], { cwd: path.parse(f.root).root, encoding: 'utf8', windowsHide: true });
    expect(r.status).not.toBe(0); expect(r.stdout + r.stderr).toContain(form.refused ? 'PATH_NOT_LOCAL' : 'FIXTURE_PATHS_OVERLAP');
  }, 0);
  test.each(forms)('dependency pair overlap / $name', async form => {
    const f = fixture(); put(path.join(f.target, 'package.json'), '{}'); put(path.join(f.target, 'package-lock.json'), '{}');
    const r = await child(process.execPath, [path.join(f.tool, 'dependencies.mjs'), 'plan', f.target, path.join(f.runRoot, 'matrix'), await form.root(f.target)], { cwd: path.parse(f.root).root, encoding: 'utf8', windowsHide: true });
    expect(r.status).not.toBe(0); expect(r.stdout + r.stderr).toContain(form.refused ? 'PATH_NOT_LOCAL' : 'DEPENDENCY_PATHS_OVERLAP');
  }, 0);
  test('fixture scan refuses internal reparse points', async () => {
    const f = fixture(), link = path.join(f.candidate, 'internal-link');
    fs.symlinkSync(f.target, link, 'junction');
    try {
      const r = await child(process.execPath, [path.join(f.tool, 'dependencies.mjs'), 'fixture', f.root, f.target, path.join(f.runRoot, 'matrix'), f.candidate], { encoding: 'utf8', windowsHide: true });
      expect(r.status).not.toBe(0); expect(r.stderr).toContain('LINK_REFUSED');
    } finally { fs.unlinkSync(link); }
  }, 0);
  test.each(forms)('backend import boundary / $name', async form => {
    const f = fixture(); fs.rmSync(f.candidate, { recursive: true });
    put(path.join(f.candidate, 'ops/ro-stack/dashboard/shared.mjs'), 'export const value = 2;');
    put(path.join(f.target, 'ops/ro-stack/server.mjs'), "import './dashboard/bridge.mjs';");
    put(path.join(f.target, 'ops/ro-stack/dashboard/bridge.mjs'), "import '../elsewhere/shared.mjs';");
    put(path.join(f.target, 'ops/ro-stack/elsewhere/shared.mjs'), 'export const value = 1;');
    put(path.join(f.target, 'ops/ro-stack/dashboard/client.mjs'), "import './dashboard/shared.mjs';");
    const r = await plan({ ...f, target: await form.root(f.target) });
    if (form.refused) { check(r, form); return; }
    expect(r.status, r.stderr).toBe(0); expect(r.plan.files[0].loaded_by_node_at_start).toBe(false);
  }, 0);
  test('server-read json under dashboard counts as loaded at start (R72: map.json was read as map.js)', async () => {
    const f = fixture(); fs.rmSync(f.candidate, { recursive: true });
    put(path.join(f.candidate, 'ops/ro-stack/dashboard/map.json'), '{"a":2}');
    put(path.join(f.target, 'ops/ro-stack/server.mjs'), "readFileSync(new URL('./dashboard/map.json', import.meta.url));");
    put(path.join(f.target, 'ops/ro-stack/dashboard/map.json'), '{"a":1}');
    const r = await plan(f);
    expect(r.status, r.stderr).toBe(0); expect(r.plan.files[0].loaded_by_node_at_start).toBe(true);
  }, 0);
  test('unavailable volume is refused with an explicit reason', async () => {
    const f = fixture(), drive = 'ZYXWVUTSRQPONMLKJIHGF'.split('').find(x => !fs.existsSync(`${x}:/`));
    expect(drive).toBeDefined();
    const r = await plan({ ...f, target: `${drive}:\\unavailable` });
    expect(r.status).not.toBe(0); expect(r.stderr).toContain('PATH_VOLUME_UNAVAILABLE');
  }, 0);
  test.each(['junction', 'symlink'])('reparse admission refuses %s before returning action paths', async kind => {
    const f = fixture(), link = path.join(f.root, 'alias');
    fs.symlinkSync(f.target, link, kind === 'junction' ? 'junction' : 'dir');
    try { const r = await plan({ ...f, target: link }); expect(r.status).not.toBe(0); expect(r.stderr).toContain('LINK_REFUSED'); }
    finally { fs.unlinkSync(link); }
  }, 0);
  test('candidate equal to production is rejected by its own guard', async () => {
    const f = fixture(); check(await plan({ ...f, candidate: f.target }), forms[0], 'CANDIDATE_MUST_NOT_LIVE_UNDER_PROD');
  }, 0);
  test('terminal forbidden component cannot be deleted as a file', async () => {
    const f = fixture(); put(path.join(f.target, 'public/node_modules'), 'protected filename');
    check(await plan(f, ['public/node_modules']), forms[0], 'FORBIDDEN_PATH');
  }, 0);
  test('delete guard and action share normalized a., a-space and a targets', async () => {
    const f = fixture(); put(path.join(f.target, 'public/ro/a.txt'), 'old bytes');
    for (const input of ['public/ro/a.txt', 'public/ro/a.txt.', 'public/ro/a.txt ']) {
      const r = await plan(f, [input]); check(r, forms[0]);
      const deleted = r.plan.files.find((file: { action: string }) => file.action === 'delete');
      expect(deleted.rel).toBe('public\\ro\\a.txt'); expect(deleted.target).toBe(path.join(f.target, 'public/ro/a.txt'));
    }
  }, 0);
  test('candidate same-name prefix sibling is accepted, not treated as under production', async () => {
    const f = fixture(), r = await cli(f);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const plan = JSON.parse(fs.readFileSync(path.join(f.runRoot, 'matrix/plan.json'), 'utf8'));
    expect(plan.blockers).toEqual([]);
    expect(plan.files[0].target.toLowerCase()).toBe(path.join(f.target, 'public/ro/path.txt').toLowerCase());
  }, 0);
});
