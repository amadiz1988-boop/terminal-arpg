// G7b: once production preloads the appearance root (app.js:3 turns the raw paperdoll on from that link),
// a later candidate must not drop it silently, and an authorized record supplies the URL by itself.
import {afterEach, describe, expect, it} from 'vitest';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import * as versions from '../../scripts/gen-dashboard-asset-versions.mjs';

const ROOT = '/ro/client/appearance/root.0123456789abcdef.json';
const OTHER = '/ro/client/appearance/root.fedcba9876543210.json';
const TRACKED = '/ro/client/appearance/root.86946853ee4dc4e7.json';
const PAGE = 'ops/ro-stack/dashboard/index.html';
const link = (url = ROOT) => `<link rel="preload" as="fetch" href="${url}" crossorigin="anonymous" data-appearance-root>`;
const page = (title: string, preload: boolean) =>
  `<!doctype html><html><head><title>${title}</title>\n${preload ? link() + '\n' : ''}</head><body></body></html>`;
type State = 'preload' | 'plain' | 'absent';
const gen = versions as unknown as {
  appearanceRootPreload(html: string): string | null;
  authorizedAppearanceRoot(repoRoot: string, recordFile?: string): {url?: string; reason?: string};
  checkDashboardCandidateVersions(repoRoot: string, candidateRoot: string, removed?: string[]): {changed: boolean};
};

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, {recursive: true, force: true}); });
function put(base: string, file: string, text: string) {
  const target = join(base, file);
  mkdirSync(dirname(target), {recursive: true});
  writeFileSync(target, text);
}
function trees(production: State, candidate: State) {
  const root = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'appearance-root-guard-'));
  roots.push(root);
  const target = join(root, 'target'), next = join(root, 'candidate');
  // Both trees always hold one unrelated dashboard file, so "absent" means only index.html is missing.
  put(target, 'ops/ro-stack/dashboard.mjs', 'import "./dashboard/backend.mjs";');
  put(target, 'ops/ro-stack/dashboard/keep.txt', 'installed');
  put(next, 'ops/ro-stack/dashboard/note.txt', 'candidate');
  if (production !== 'absent') put(target, PAGE, page('installed', production === 'preload'));
  if (candidate !== 'absent') put(next, PAGE, page('candidate', candidate === 'preload'));
  return {root, target, next};
}

// One rule: production preloads and the page that would be installed does not => block. Every other pairing passes.
const pairs: Array<[string, State, State, boolean]> = [
  ['probe case 3: production preloads, candidate index.html does not', 'preload', 'plain', true],
  ['both preload', 'preload', 'preload', false],
  ['neither preloads', 'plain', 'plain', false],
  ['enabling deploy: only the candidate preloads', 'plain', 'preload', false],
  ['candidate without index.html keeps the installed page', 'preload', 'absent', false],
  ['first install without preload: no installed index.html', 'absent', 'plain', false],
  ['first install with preload: no installed index.html', 'absent', 'preload', false],
];

describe('sealed candidate check keeps the appearance root preload', () => {
  for (const [name, production, candidate, blocked] of pairs) it(name, () => {
    const {target, next} = trees(production, candidate);
    const check = () => gen.checkDashboardCandidateVersions(target, next, []);
    if (!blocked) { expect(check().changed).toBe(false); return; }
    expect(check).toThrow(/^APPEARANCE_ROOT_PRELOAD_DROPPED: /);
    expect(check).toThrow(`--appearance-root-url ${ROOT}`);
  });
});

describe('what counts as the appearance root preload (same link app.js:3 selects)', () => {
  const rows: Array<[string, string, string | null]> = [
    ['generator output', link(), ROOT],
    ['reordered attributes and single quotes', `<link data-appearance-root href='${ROOT}' as='fetch' rel='preload'>`, ROOT],
    ['later link after an unrelated one', `<link rel="stylesheet" href="/styles.css">${link(OTHER)}`, OTHER],
    ['stylesheet rel', `<link rel="stylesheet" as="fetch" href="${ROOT}">`, null],
    ['preload of another kind', `<link rel="preload" as="image" href="${ROOT}">`, null],
    ['preload of another fetch target', '<link rel="preload" as="fetch" href="/ro/data/root.0123456789abcdef.json">', null],
    ['preload without href', '<link rel="preload" as="fetch">', null],
    ['commented out', `<!-- ${link()} -->`, null],
    ['inside an inline script string', `<script>const html = '${link()}';</script>`, null],
    ['no link at all', '<title>fixture</title>', null],
    // app.js:3 needs href*="/ro/client/appearance/root.": another appearance file or another directory is not the root.
    ['preload of an appearance shard, not the root', '<link rel="preload" as="fetch" href="/ro/client/appearance/shard.0123456789abcdef.json">', null],
    ['root file name outside /ro/client/', '<link rel="preload" as="fetch" href="/other/appearance/root.0123456789abcdef.json">', null],
    // HTML element names are case-insensitive, so the browser selector matches this one too.
    ['upper-case element name', `<LINK rel="preload" as="fetch" href="${ROOT}">`, ROOT],
  ];
  for (const [name, html, expected] of rows) it(name, () => {
    expect(gen.appearanceRootPreload(`<!doctype html><html><head>${html}</head><body></body></html>`)).toBe(expected);
  });
});

describe('record authorization supplies the build-time root URL', () => {
  const record = (value: unknown) => {
    const root = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'appearance-record-'));
    roots.push(root);
    const file = join(root, 'record.json');
    writeFileSync(file, JSON.stringify(value));
    return file;
  };
  // appearance-static.mjs serves /ro/client/appearance/<name> from public/ro/client/appearance/<name>.br.
  const install = (repo: string, url: string) => put(repo, `public${url}.br`, 'fixture root');
  const tree = (...installed: string[]) => {
    const repo = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'appearance-tree-'));
    roots.push(repo);
    for (const url of installed) install(repo, url);
    return repo;
  };
  it('gives the record root only for deployable:true on a tree that has that root installed', () => {
    expect(gen.authorizedAppearanceRoot(tree(ROOT), record({deployable: true, rootUrl: ROOT}))).toEqual({url: ROOT});
    for (const deployable of [false, 1, 'true', null, undefined])
      expect(gen.authorizedAppearanceRoot(tree(ROOT), record({deployable, rootUrl: ROOT}))).toEqual({reason: 'the a0v3 record is not deployable'});
    for (const repo of [tree(), tree(OTHER)]) {
      const missing = gen.authorizedAppearanceRoot(repo, record({deployable: true, rootUrl: ROOT}));
      expect(missing.url).toBe(undefined);
      expect(missing.reason).toBe(`${join(repo, 'public/ro/client/appearance/root.0123456789abcdef.json.br')} is not installed`);
    }
    // The served file is <url>.br under public/, not the bare name and not another directory.
    const bare = tree();
    put(bare, `public${ROOT}`, 'not the served file');
    put(bare, `${ROOT.slice(1)}.br`, 'outside public');
    expect(gen.authorizedAppearanceRoot(bare, record({deployable: true, rootUrl: ROOT})).url).toBe(undefined);
  });
  it('the tracked a0v3 record is authorized and names its own root', () => {
    expect(gen.authorizedAppearanceRoot(tree(TRACKED))).toEqual({url: TRACKED});
  });

  const cli = (...args: string[]) => {
    const env: NodeJS.ProcessEnv = {...process.env};
    delete env.NODE_TEST_CONTEXT;
    return spawnSync(process.execPath, ['--max-old-space-size=256', resolve('scripts/gen-dashboard-asset-versions.mjs'), ...args],
      {encoding: 'utf8', timeout: 30_000, windowsHide: true, env});
  };
  // A classic script makes the generator stamp and emit index.html whether or not a preload is added.
  function source() {
    const root = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'appearance-build-'));
    roots.push(root);
    const repo = join(root, 'source'), out = join(root, 'out');
    put(repo, PAGE, '<!doctype html><html><head><title>fixture</title></head><body><script src="/app.js"></script></body></html>');
    put(repo, 'ops/ro-stack/dashboard/app.js', 'globalThis.fixture = 1;');
    install(repo, ROOT);
    return {repo, out, built: () => readFileSync(join(out, PAGE), 'utf8')};
  }
  const authorized = {deployable: true, rootUrl: ROOT}, unauthorized = {deployable: false, rootUrl: ROOT};
  // [name, record, extra arguments, preload in the built page, what the build reports]
  const builds: Array<[string, unknown, string[], string | null, string]> = [
    ['deployable:true adds record.rootUrl without the flag', authorized, [], ROOT, `appearance root preload: ${ROOT}`],
    ['deployable:false adds nothing without the flag', unauthorized, [], null, 'appearance root preload: not added by this build (the a0v3 record is not deployable)'],
    ['deployable:true adds nothing when the tree does not have that root', {deployable: true, rootUrl: OTHER}, [], null, 'root.fedcba9876543210.json.br is not installed)'],
    ['an explicit flag wins over an authorized record', authorized, ['--appearance-root-url', OTHER], OTHER, `appearance root preload: ${OTHER}`],
    ['an explicit flag still works with an unauthorized record', unauthorized, ['--appearance-root-url', OTHER], OTHER, `appearance root preload: ${OTHER}`],
  ];
  for (const [name, value, extra, expected, report] of builds) it(`build: ${name}`, () => {
    const {repo, out, built} = source();
    const result = cli('--repo-root', repo, '--output-dir', out, '--appearance-record', record(value), ...extra);
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(gen.appearanceRootPreload(built())).toBe(expected);
    expect(built()).toContain('/app.js?v=');
    expect(result.stdout).toContain(report);
  }, 60_000);
  it('build: an authorized, installed root that is not a pinned URL fails instead of building without it', () => {
    const {repo, out} = source();
    install(repo, '/ro/client/appearance/root.json');
    const result = cli('--repo-root', repo, '--output-dir', out, '--appearance-record', record({deployable: true, rootUrl: '/ro/client/appearance/root.json'}));
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/Invalid appearance root URL/);
    expect(existsSync(join(out, PAGE))).toBe(false);
  }, 60_000);
  for (const installed of [true, false])
    it(`build: the deploy command shape (installed tree + author index.html overlay, no flag) ${installed ? 'keeps the tracked root' : 'cannot add a root the tree lacks, and the sealed check then blocks it'}`, () => {
      const {target, next, root} = trees('preload', 'plain');
      if (installed) install(target, TRACKED);
      const out = join(root, 'html-out');
      const built = cli('--repo-root', target, '--overlay-root', next, '--output-dir', out);
      expect(built.status, built.stdout + built.stderr).toBe(0);
      // The author page has nothing to stamp, so without a preload the build emits no index.html at all.
      const html = existsSync(join(out, PAGE)) ? readFileSync(join(out, PAGE), 'utf8') : readFileSync(join(next, PAGE), 'utf8');
      expect(gen.appearanceRootPreload(html)).toBe(installed ? TRACKED : null);
      expect(html).toContain('<title>candidate</title>');
      put(next, PAGE, html);
      const sealed = cli('--repo-root', target, '--check-candidate', next);
      expect(sealed.status, sealed.stdout + sealed.stderr).toBe(installed ? 0 : 1);
      if (!installed) expect(sealed.stderr).toContain('APPEARANCE_ROOT_PRELOAD_DROPPED');
    }, 60_000);
  // Only index.html reads the link (app.js:3), so no other page of the same build may carry it.
  for (const [name, extra] of [['from the authorized record', []], ['from the explicit flag', ['--appearance-root-url', ROOT]]] as Array<[string, string[]]>)
    it(`build: a multi-page dashboard gets the preload ${name} on index.html only`, () => {
      const {repo, out, built} = source();
      const others = ['privacy.html', 'admin/index.html', 'poc/demo.html'];
      for (const other of others)
        put(repo, `ops/ro-stack/dashboard/${other}`, `<!doctype html><html><head><title>${other}</title></head><body><script src="/app.js"></script></body></html>`);
      const result = cli('--repo-root', repo, '--output-dir', out, '--appearance-record', record(authorized), ...extra);
      expect(result.status, result.stdout + result.stderr).toBe(0);
      expect(gen.appearanceRootPreload(built())).toBe(ROOT);
      for (const other of others) {
        const html = readFileSync(join(out, 'ops/ro-stack/dashboard', other), 'utf8');
        expect(html, other).toContain(`<title>${other}</title>`);
        expect(html, other).toContain('/app.js?v=');
        expect(gen.appearanceRootPreload(html), other).toBe(null);
        expect(html, other).not.toContain('data-appearance-root');
      }
    }, 60_000);
  it('refuses --write together with --check before doing either', () => {
    const {repo} = source();
    const before = readFileSync(join(repo, PAGE), 'utf8');
    const result = cli('--repo-root', repo, '--dashboard-dir', join(repo, 'ops/ro-stack/dashboard'), '--write', '--check');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Use --write or --check, not both');
    expect(readFileSync(join(repo, PAGE), 'utf8')).toBe(before);
  }, 60_000);
  it('importing the generator as a module runs no command', () => {
    const env: NodeJS.ProcessEnv = {...process.env};
    delete env.NODE_TEST_CONTEXT;
    const result = spawnSync(process.execPath, ['--max-old-space-size=256', '--input-type=module', '-e',
      `await import(${JSON.stringify(pathToFileURL(resolve('scripts/gen-dashboard-asset-versions.mjs')).href)});`],
    {encoding: 'utf8', timeout: 30_000, windowsHide: true, env});
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe('');
  }, 60_000);
  it('check-candidate never adds the record root: a sealed candidate without it stays sealed', () => {
    const {target, next} = trees('plain', 'plain');
    install(target, ROOT);
    const result = cli('--repo-root', target, '--check-candidate', next, '--appearance-record', record({deployable: true, rootUrl: ROOT}));
    expect(result.status, result.stdout + result.stderr).toBe(0);
  }, 60_000);
  it('check-candidate reports the dropped preload on stderr with exit 1', () => {
    const {target, next} = trees('preload', 'plain');
    const result = cli('--repo-root', target, '--check-candidate', next);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`APPEARANCE_ROOT_PRELOAD_DROPPED: production index.html preloads ${ROOT}`);
    expect(result.stderr).toContain(`--appearance-root-url ${ROOT}`);
  }, 60_000);
});

// The real deploy-211.ps1 dry run: its sealing check is the generator's --check-candidate (deploy-211.ps1 Get-Plan).
describe.runIf(process.platform === 'win32')('deploy-211 dry run blocks a candidate that drops the preload', () => {
  const plans: Array<[string, State, State, boolean]> = [
    ['probe case 3: production preloads, candidate does not', 'preload', 'plain', true],
    ['both preload', 'preload', 'preload', false],
    ['neither preloads', 'plain', 'plain', false],
    ['enabling deploy: only the candidate preloads', 'plain', 'preload', false],
  ];
  for (const [name, production, candidate, blocked] of plans) it(name, () => {
    const {root, target, next} = trees(production, candidate);
    rmSync(join(next, 'ops/ro-stack/dashboard/note.txt'));
    const runs = join(root, 'runs');
    const env: NodeJS.ProcessEnv = {...process.env, NODE_OPTIONS: '--max-old-space-size=1024'};
    delete env.NODE_TEST_CONTEXT;
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', resolve('ops/ro-stack/deploy-211/deploy-211.ps1'),
      '-DeployId', 'preload', '-FixtureRoot', root, '-ProductionRoot', target, '-CandidateDir', next, '-RunRoot', runs, '-SourceCommit', 'a'.repeat(40)],
    {encoding: 'utf8', timeout: 90_000, windowsHide: true, env});
    const plan = JSON.parse(readFileSync(join(runs, 'preload/plan.json'), 'utf8').replace(/^﻿/, '')) as {blockers: string[]};
    console.log(`PRELOAD_PLAN ${name} exit=${result.status} blockers=${JSON.stringify(plan.blockers)}`);
    if (!blocked) { expect(plan.blockers, result.stdout + result.stderr).toEqual([]); expect(result.status).toBe(0); return; }
    expect(plan.blockers).toHaveLength(1);
    expect(plan.blockers[0]).toMatch(/^ASSET_VERSIONS_NOT_SEALED\(APPEARANCE_ROOT_PRELOAD_DROPPED: /);
    expect(plan.blockers[0]).toContain(`--appearance-root-url ${ROOT}`);
    expect(result.status).toBe(2);
    expect(readFileSync(join(target, PAGE), 'utf8')).toBe(page('installed', true));
  }, 120_000);
});
