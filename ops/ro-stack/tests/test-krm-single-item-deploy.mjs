// G8L-216 generic single-item deploy. Named test-krm-* so the CI KRM glob runs it.
// Fixtures only: temp git repos, temp targets and fake hooks. No real service, DB or production path.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { plan, deploy, rollback, list, status, parseSql, editFlag, smoke, STATE_DIR } from '../single-item-deploy.mjs';
import { mariadbHooks, serviceHooks, settings, DEFAULTS } from '../deploy/hooks.mjs';

const TOOL = fileURLToPath(new URL('../single-item-deploy.mjs', import.meta.url));
const DEPLOY_DIR = fileURLToPath(new URL('../deploy/', import.meta.url));

const SRC = {
  'ops/ro-stack/dashboard.mjs': "import { media } from './gacha-media.mjs';\nexport const x = media;\n",
  'ops/ro-stack/gacha-media.mjs': 'export const media = 2;\n',
  'ops/ro-stack/dashboard/app.js': "fetch('/api/not-yet-on-backend');\n",
  'ops/ro-stack/dashboard/gacha/new-panel.mjs': "import { s } from '../shared.mjs';\nexport const p = s;\n",
  'ops/ro-stack/dashboard/shared.mjs': 'export const s = 2;\n',
  'ops/ro-stack/dashboard/app-icon/icon-192.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 2]),
  'ops/ro-stack/stack.config.psd1': '@{\n  WebNativeSupplyPolicyEnabled = $false\n}\n',
  'ops/ro-stack/sql/015-test.sql': '-- created_at in a comment\nCREATE TABLE IF NOT EXISTS `g8l_new` (\n  `created_at` BIGINT\n);\nALTER TABLE `char` ADD COLUMN x INT;\nINSERT INTO inventory (id) VALUES (1);\n',
  'ops/ro-stack/sql/016-bad.sql': 'ALTER TABLE ghost_table ADD COLUMN y INT;\n',
  'conf/battle/exp.conf': 'base_exp_rate: 200\n',
  'npc/custom/g8l.txt': 'prontera,150,150,4\tscript\tX\t1,{ end; }\n',
  'docs/project-control/world-tree-gacha-v1-private-assets.json': '{}\n',
};
const TARGET = {
  'ops/ro-stack/dashboard.mjs': "import { media } from './gacha-media.mjs';\nexport const x = 0;\n",
  'ops/ro-stack/gacha-media.mjs': 'export const media = 1;\n',
  'ops/ro-stack/dashboard/app.js': 'old app\n',
  'ops/ro-stack/dashboard/shared.mjs': 'export const s = 1;\n',
  'ops/ro-stack/stack.config.psd1': '@{\n  WebNativeSupplyPolicyEnabled = $false\n}\n',
  'ops/ro-stack/.env': 'A=1\nRO_PASSWORD_LOGIN_ENABLED=0\nB=2\n',
  'conf/battle/exp.conf': 'base_exp_rate: 100\n',
  '.local/ro-stack/rathena/map-server.exe': 'OLD-BINARY',
};

function sh(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}
function writeTree(root, files) {
  for (const [p, c] of Object.entries(files)) {
    const f = path.join(root, ...p.split('/'));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, c);
  }
}
function fixture(t, src = SRC, tgt = TARGET) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'single-item-deploy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repo = path.join(dir, 'src'), target = path.join(dir, 'target');
  fs.mkdirSync(repo);
  sh(repo, 'init', '-q'); sh(repo, 'config', 'user.email', 'fixture@example.invalid'); sh(repo, 'config', 'user.name', 'fixture'); sh(repo, 'config', 'core.autocrlf', 'false');
  writeTree(repo, src);
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'src');
  writeTree(target, tgt);
  const binary = path.join(dir, 'map-server-new.exe');
  fs.writeFileSync(binary, 'NEW-BINARY');
  return { dir, repo, target, binary };
}
// Fake live target: services, tables and every hook call recorded.
function fake(over = {}) {
  const calls = [], live = { services: { login: true, char: true, map: true, char_connected: true, dashboard: true }, tables: new Set(['char', 'inventory']), afterRestart: null };
  const hooks = {
    async services() { calls.push(['services']); return { ...live.services }; },
    async restart({ service }) { calls.push(['restart', service]); if (live.afterRestart) Object.assign(live.services, live.afterRestart); },
    async showTables() { calls.push(['showTables']); return [...live.tables]; },
    async dumpTables({ tables, out }) { calls.push(['dumpTables', tables]); fs.writeFileSync(out, `-- dump ${tables.join(',')}\n`); },
    async applySql({ file }) { calls.push(['applySql']); for (const t of parseSql(fs.readFileSync(file, 'utf8')).tables) if (t.action.startsWith('create')) live.tables.add(t.name); },
    async restoreDump({ file }) { calls.push(['restoreDump', path.basename(file)]); },
    async smoke() { calls.push(['smoke']); throw new Error('smoke must never run inside deploy'); },
    ...over,
  };
  return { calls, live, hooks, names: () => calls.map((c) => c[0]) };
}
function snapshot(root) {
  const out = {};
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else out[path.relative(root, f)] = fs.readFileSync(f, 'utf8'); } };
  walk(root);
  return out;
}
const read = (root, p) => fs.readFileSync(path.join(root, ...p.split('/')), 'utf8');
const codes = (p) => p.missing.map((m) => m.code);
const kinds = (p, k) => p.scope.filter((s) => s.kind === k);

test('plan is a dry run: scope with reasons, live state, backups, and nothing written', async (t) => {
  const f = fixture(t), h = fake(), before = snapshot(f.target);
  const p = await plan({ repo: f.repo, target: f.target, item: { id: 'web', category: 'web', files: ['ops/ro-stack/dashboard/app.js', 'ops/ro-stack/dashboard/gacha/new-panel.mjs', 'docs/project-control/world-tree-gacha-v1-private-assets.json'] }, hooks: h.hooks });
  assert.equal(p.status, 'READY', JSON.stringify(p.missing));
  assert.deepEqual(snapshot(f.target), before);
  assert.equal(fs.existsSync(path.join(f.target, ...STATE_DIR.split('/'))), false);
  for (const s of p.scope) assert.ok(s.reason, `reason for ${s.kind}`);
  assert.deepEqual(kinds(p, 'service'), [], 'browser files need no restart');
  assert.deepEqual(p.needs.map((n) => n.service), ['dashboard']);
  assert.deepEqual(p.backups.map((b) => b.path), ['ops/ro-stack/dashboard/app.js'], 'only the overwritten file');
  assert.deepEqual(p.auto_fill.map((a) => a.path), ['ops/ro-stack/dashboard/gacha']);
  assert.deepEqual(p.skipped.map((s) => s.path), ['docs/project-control/world-tree-gacha-v1-private-assets.json']);
  assert.deepEqual(h.names(), ['services'], 'state checked through the hook, nothing else called');
  // An API route the backend does not serve yet is not a blocker any more.
  assert.equal(p.warnings.length, 0);
});

test('backend: a file in the Dashboard import chain restarts the Dashboard with the chain as reason', async (t) => {
  const f = fixture(t), h = fake();
  const p = await plan({ repo: f.repo, target: f.target, item: { category: 'backend', files: ['ops/ro-stack/gacha-media.mjs'] }, hooks: h.hooks });
  assert.equal(p.status, 'READY');
  const [svc] = kinds(p, 'service');
  assert.equal(svc.service, 'dashboard');
  assert.match(svc.reason, /dashboard\.mjs -> gacha-media\.mjs/);
});

test('web deploy backs up only overwritten files, writes atomically, and is done when the Dashboard is online', async (t) => {
  const f = fixture(t), h = fake();
  const r = await deploy({ repo: f.repo, target: f.target, item: { id: 'G8L-125', category: 'web', files: ['ops/ro-stack/dashboard/app.js', 'ops/ro-stack/dashboard/gacha/new-panel.mjs', 'ops/ro-stack/dashboard.mjs', 'ops/ro-stack/gacha-media.mjs'] }, hooks: h.hooks });
  assert.equal(r.status, 'DEPLOYED', JSON.stringify(r));
  assert.equal(read(f.target, 'ops/ro-stack/dashboard/app.js'), SRC['ops/ro-stack/dashboard/app.js']);
  assert.equal(read(f.target, 'ops/ro-stack/dashboard/gacha/new-panel.mjs'), SRC['ops/ro-stack/dashboard/gacha/new-panel.mjs']);
  const prev = snapshot(path.join(f.target, ...STATE_DIR.split('/'), r.id, 'prev'));
  assert.deepEqual(Object.keys(prev).map((k) => k.replace(/\\/g, '/')).sort(), ['ops/ro-stack/dashboard.mjs', 'ops/ro-stack/dashboard/app.js', 'ops/ro-stack/gacha-media.mjs']);
  assert.deepEqual(h.calls.filter((c) => c[0] === 'restart'), [['restart', 'dashboard']]);
  assert.ok(!h.names().includes('smoke'));
  assert.equal(r.receipt.dump, null, 'no DB backup for a code item');
});

test('static: icon files ship without any restart', async (t) => {
  const f = fixture(t), h = fake();
  const r = await deploy({ repo: f.repo, target: f.target, item: { id: 'icons', category: 'static', files: ['ops/ro-stack/dashboard/app-icon/icon-192.png'] }, hooks: h.hooks });
  assert.equal(r.status, 'DEPLOYED');
  assert.deepEqual(fs.readFileSync(path.join(f.target, 'ops/ro-stack/dashboard/app-icon/icon-192.png')), SRC['ops/ro-stack/dashboard/app-icon/icon-192.png']);
  assert.ok(!h.names().includes('restart'));
});

test('flag: one KEY=VALUE line changes, that file is backed up, the service restarts and must be ready', async (t) => {
  const f = fixture(t), h = fake();
  const item = { id: 'flag', category: 'flag', flag: { key: 'RO_PASSWORD_LOGIN_ENABLED', file: 'ops/ro-stack/.env', service: 'dashboard' } };
  const p = await plan({ repo: f.repo, target: f.target, item, over: { value: '1' }, hooks: h.hooks });
  assert.equal(p.status, 'READY');
  assert.equal(kinds(p, 'flag')[0].current, '0');
  const r = await deploy({ repo: f.repo, target: f.target, item, over: { value: '1' }, hooks: h.hooks });
  assert.equal(r.status, 'DEPLOYED');
  assert.equal(read(f.target, 'ops/ro-stack/.env'), 'A=1\nRO_PASSWORD_LOGIN_ENABLED=1\nB=2\n');
  assert.equal(read(f.target, `${STATE_DIR}/${r.id}/prev/ops/ro-stack/.env`), TARGET['ops/ro-stack/.env']);
  assert.deepEqual(h.calls.filter((c) => c[0] === 'restart'), [['restart', 'dashboard']]);
  // psd1 style, and a missing key is reported, never added.
  assert.equal(editFlag(TARGET['ops/ro-stack/stack.config.psd1'], 'WebNativeSupplyPolicyEnabled', '$true').text, '@{\n  WebNativeSupplyPolicyEnabled = $true\n}\n');
  const miss = await plan({ repo: f.repo, target: f.target, item: { ...item, flag: { ...item.flag, key: 'PA_SUPPLY_WEIGHT_V1_ENABLED' } }, over: { value: '1' }, hooks: h.hooks });
  assert.deepEqual(codes(miss), ['FLAG_KEY_NOT_FOUND']);
  const noValue = await plan({ repo: f.repo, target: f.target, item, hooks: h.hooks });
  assert.ok(codes(noValue).includes('FLAG_VALUE_REQUIRED'));
});

test('native: previous binary backed up, swapped, map restarted; done = map online and char connected', async (t) => {
  const f = fixture(t), h = fake();
  const item = { id: 'native-72', category: 'native' };
  const r = await deploy({ repo: f.repo, target: f.target, item, over: { binaryPath: f.binary }, hooks: h.hooks });
  assert.equal(r.status, 'DEPLOYED', JSON.stringify(r));
  assert.equal(read(f.target, '.local/ro-stack/rathena/map-server.exe'), 'NEW-BINARY');
  assert.equal(read(f.target, `${STATE_DIR}/${r.id}/prev/.local/ro-stack/rathena/map-server.exe`), 'OLD-BINARY');
  assert.deepEqual(h.calls.filter((c) => c[0] === 'restart'), [['restart', 'map']]);
  const missing = await plan({ repo: f.repo, target: f.target, item, hooks: h.hooks });
  assert.ok(codes(missing).includes('BINARY_PATH_REQUIRED'));
});

test('rollback only when a service is dead: char not connected after the map restart swaps the binary back', async (t) => {
  const f = fixture(t), h = fake();
  h.live.afterRestart = { char_connected: false };
  let n = 0;
  h.hooks.restart = async ({ service }) => { h.calls.push(['restart', service]); n += 1; h.live.services.char_connected = n > 1; };
  const r = await deploy({ repo: f.repo, target: f.target, item: { id: 'native-72', category: 'native' }, over: { binaryPath: f.binary }, hooks: h.hooks });
  assert.equal(r.status, 'FAILED_ROLLED_BACK', JSON.stringify(r));
  assert.deepEqual(r.health.down, ['map']);
  assert.equal(read(f.target, '.local/ro-stack/rathena/map-server.exe'), 'OLD-BINARY');
  assert.ok(!h.names().includes('smoke'), 'no smoke after rollback');
});

test('a failing restart with healthy services is DEPLOYED_RESTART_FAILED, not rolled back; manual rollback --id swaps only that item', async (t) => {
  const f = fixture(t), h = fake({ async restart() { throw new Error('stop failed, old process alive'); } });
  const r = await deploy({ repo: f.repo, target: f.target, item: { id: 'w', category: 'web', files: ['ops/ro-stack/dashboard.mjs'] }, hooks: h.hooks });
  assert.equal(r.status, 'DEPLOYED_RESTART_FAILED');
  assert.equal(r.receipt.status, 'DEPLOYED_RESTART_FAILED');
  assert.equal(r.receipt.restart_results[0].ok, false);
  assert.equal(r.restart_error, 'dashboard: stop failed, old process alive');
  assert.equal(r.receipt.restart_error, r.restart_error);
  assert.match(r.rollback_hint, /rollback .*--id/);
  assert.equal(read(f.target, 'ops/ro-stack/dashboard.mjs'), SRC['ops/ro-stack/dashboard.mjs'], 'no auto rollback while services are online');
  const rb = await rollback({ target: f.target, id: r.id, hooks: fake().hooks });
  assert.equal(rb.status, 'ROLLED_BACK');
  assert.equal(read(f.target, 'ops/ro-stack/dashboard.mjs'), TARGET['ops/ro-stack/dashboard.mjs']);
  assert.equal((await rollback({ target: f.target, id: r.id, hooks: fake().hooks })).status, 'ALREADY_ROLLED_BACK');
  await assert.rejects(rollback({ target: f.target, id: '../x', hooks: {} }), /ROLLBACK_ID_INVALID/);
});

test('migration: tables parsed from statement heads, only existing changed tables dumped, created tables confirmed by SHOW TABLES', async (t) => {
  const f = fixture(t), h = fake();
  const item = { id: 'mig', category: 'migration', files: ['ops/ro-stack/sql/015-test.sql'] };
  const p = await plan({ repo: f.repo, target: f.target, item, hooks: h.hooks });
  assert.equal(p.status, 'READY', JSON.stringify(p.missing));
  assert.deepEqual(kinds(p, 'table').map((x) => [x.name, x.action]), [['g8l_new', 'create_if_not_exists'], ['char', 'alter'], ['inventory', 'write_rows']]);
  assert.deepEqual(p.backups, [{ kind: 'table_dump', tables: ['char', 'inventory'], reason: 'existing tables this SQL changes' }]);
  const r = await deploy({ repo: f.repo, target: f.target, item, hooks: h.hooks });
  assert.equal(r.status, 'DEPLOYED', JSON.stringify(r));
  assert.deepEqual(h.calls.find((c) => c[0] === 'dumpTables'), ['dumpTables', ['char', 'inventory']]);
  assert.ok(h.names().indexOf('dumpTables') < h.names().indexOf('applySql'), 'dump before the DB write');
  assert.deepEqual(r.receipt.sql[0].confirmed, ['g8l_new', 'char', 'inventory']);
  const rb = await rollback({ target: f.target, id: r.id, hooks: h.hooks });
  assert.equal(rb.data, 'RESTORED');
  assert.deepEqual(rb.tables_left, ['g8l_new']);
  // The real 015 migration: 11 CREATE TABLE IF NOT EXISTS, nothing to dump.
  const real = fs.readFileSync(fileURLToPath(new URL('../sql/015-g8l-auction-mail.sql', import.meta.url)), 'utf8');
  const parsed = parseSql(real);
  assert.equal(parsed.tables.length, 11);
  assert.ok(parsed.tables.every((x) => x.action === 'create_if_not_exists'));
  assert.deepEqual(parsed.unparsed, []);
});

test('migration prerequisites come from the live tables: ALTER on a missing table is listed', async (t) => {
  const f = fixture(t), h = fake();
  const p = await plan({ repo: f.repo, target: f.target, item: { category: 'migration', files: ['ops/ro-stack/sql/016-bad.sql'] }, hooks: h.hooks });
  assert.deepEqual(p.missing, [{ code: 'TABLE_MISSING', table: 'ghost_table', needed_by: 'ops/ro-stack/sql/016-bad.sql' }]);
  const r = await deploy({ repo: f.repo, target: f.target, item: { category: 'migration', files: ['ops/ro-stack/sql/016-bad.sql'] }, hooks: h.hooks });
  assert.equal(r.status, 'BLOCKED');
  assert.ok(!h.names().includes('applySql'));
});

test('config and npc restart the map-server; offline services are listed as missing prerequisites', async (t) => {
  const f = fixture(t), h = fake();
  const conf = await plan({ repo: f.repo, target: f.target, item: { category: 'config', files: ['conf/battle/exp.conf'] }, hooks: h.hooks });
  assert.deepEqual(kinds(conf, 'service').map((s) => s.service), ['map']);
  const npc = await deploy({ repo: f.repo, target: f.target, item: { category: 'npc', files: ['npc/custom/g8l.txt'] }, hooks: h.hooks });
  assert.equal(npc.status, 'DEPLOYED');
  h.live.services.map = false;
  const off = await plan({ repo: f.repo, target: f.target, item: { category: 'config', files: ['conf/battle/exp.conf'] }, hooks: h.hooks });
  assert.deepEqual(codes(off), ['SERVICE_OFFLINE']);
});

test('path and source rules: outside paths, files missing in the commit, production target without the flag', async (t) => {
  const f = fixture(t), h = fake();
  const p = await plan({ repo: f.repo, target: f.target, item: { category: 'web', files: ['../escape.js', 'ops/ro-stack/dashboard/missing.js'] }, hooks: h.hooks });
  assert.deepEqual(codes(p), ['PATH_OUTSIDE_REPO', 'NOT_IN_SOURCE_COMMIT']);
  const prodTarget = path.join(f.dir, 'ghost-island-production-fixture');
  writeTree(prodTarget, TARGET);
  const q = await plan({ repo: f.repo, target: prodTarget, item: { category: 'static', files: ['ops/ro-stack/dashboard/app-icon/icon-192.png'] }, hooks: h.hooks });
  assert.ok(codes(q).includes('PRODUCTION_FLAG_REQUIRED'));
  const noHooks = await plan({ repo: f.repo, target: f.target, item: { category: 'web', files: ['ops/ro-stack/dashboard.mjs'] } });
  assert.deepEqual(codes(noHooks).sort(), ['HOOK_REQUIRED', 'HOOK_REQUIRED']);
});

test('removed false positives and hardcoded outside paths are gone from the tool', () => {
  const sources = [TOOL, ...fs.readdirSync(DEPLOY_DIR).filter((n) => /\.(mjs|ps1)$/.test(n)).map((n) => path.join(DEPLOY_DIR, n))].map((p) => fs.readFileSync(p, 'utf8')).join('\n');
  for (const code of ['TABLE_MIGRATION_NOT_DEPLOYED', 'CO_DEPLOY_REQUIRED', 'API_BACKEND_NOT_DEPLOYED', 'EVENT_BACKEND_NOT_DEPLOYED', 'SMOKE_BLOCKED_TEST_ACCOUNT', 'IMPORTER_BREAKS', 'REMOVED_STILL_USED'])
    assert.ok(!sources.includes(code), code);
  assert.ok(!/\.codex[\\/]+worktrees/.test(sources));
  assert.ok(!/ghost-island-production/.test(sources));
  assert.equal(DEFAULTS.mapRestartScript, fileURLToPath(new URL('../restart-map.ps1', import.meta.url)));
  assert.equal(settings({ DEPLOY_MAP_RESTART_SCRIPT: 'x.ps1' }).mapRestartScript, 'x.ps1');
});

test('smoke is report-only: fixed GM character, masked account, ownership conflict is a finding', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'single-item-smoke-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = path.join(dir, 'tp.env');
  fs.writeFileSync(env, 'RO_TEST_PLAYER_USERNAME=fixture_user_x\nRO_TEST_PLAYER_PASSWORD=fixture-pass-y\n');
  const fetchImpl = async (url, init) => {
    const u = new URL(url), body = init.body ? JSON.parse(init.body) : null;
    const json = (status, j, cookie) => ({ status, json: async () => j, headers: { get: (k) => (k === 'set-cookie' ? cookie ?? null : null) } });
    if (u.pathname === '/api/account' && init.method === 'POST') return json(200, { ok: true, echo: body.username }, 'ro_session=abc; Path=/');
    if (u.pathname === '/api/session') return json(200, { account: { characterId: 150111, name: 'fixture_user_x' } });
    if (u.pathname === '/api/state') return json(200, { automation: { running: false } });
    if (u.pathname === '/api/automation') return json(409, { error: 'ownership_conflict' });
    return json(200, {});
  };
  const r = await smoke({ origin: 'http://127.0.0.1:8788', secretsFile: env, charId: 150111, fetchImpl });
  assert.equal(r.report_only, true);
  assert.equal(r.blocks_deploy, false);
  assert.equal(r.login.status, 'PASS');
  assert.equal(r.afk_loop.status, 'FINDING');
  assert.equal(r.afk_loop.finding, 'OWNERSHIP_CONFLICT');
  const text = JSON.stringify(r);
  assert.ok(!text.includes('fixture_user_x') && !text.includes('fixture-pass-y'));
  const other = await smoke({ origin: 'http://127.0.0.1:8788', secretsFile: env, charId: 150112, fetchImpl });
  assert.equal(other.login.char_matches, false);
});

test('production hooks: DB password only in MYSQL_PWD, map restart judged by readiness JSON', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'single-item-hooks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const seen = [];
  const run = (file, args, opts) => { seen.push({ file, args, pwd: opts.env?.MYSQL_PWD }); return { status: 0, stdout: 'char\ninventory\n', stderr: '' }; };
  const db = mariadbHooks({ target: dir, env: { RO_DB_ROOT_PASSWORD: 'fixture-db-secret' }, cfg: { ...settings({}), mariadbBin: dir }, run });
  assert.deepEqual(await db.showTables(), ['char', 'inventory']);
  assert.ok(!JSON.stringify(seen[0].args).includes('fixture-db-secret'));
  assert.equal(seen[0].pwd, 'fixture-db-secret');
  const outputs = { preflight: { status: 0, stdout: '{}' }, restart: { status: 0, stdout: 'GRACEFUL_SIGNAL_HELPER_EXIT code=1\n{"ready":true,"char_connected":true,"new_map_pid":9}' } };
  const psRun = (file, args) => ({ ...outputs[args[args.indexOf('-Action') + 1]], stderr: '' });
  const svc = serviceHooks({ target: dir, cfg: settings({}), run: psRun, fetchImpl: async () => ({ status: 200 }) });
  assert.equal((await svc.restart({ service: 'map' })).new_map_pid, 9);
  outputs.preflight = { status: 1, stdout: '' };
  await assert.rejects(svc.restart({ service: 'map' }), /MAP_RESTART_PREFLIGHT_FAILED/);
});

test('CLI plan prints scope and writes nothing; deploy without --execute stays a plan', (t) => {
  const f = fixture(t), before = snapshot(f.target);
  const items = path.join(f.dir, 'item.json');
  fs.writeFileSync(items, JSON.stringify({ id: 'icons', category: 'static', files: ['ops/ro-stack/dashboard/app-icon/icon-192.png'] }));
  for (const cmd of ['plan', 'deploy']) {
    const r = spawnSync(process.execPath, [TOOL, cmd, '--repo', f.repo, '--target', f.target, '--item', items], { encoding: 'utf8', windowsHide: true });
    const out = JSON.parse(r.stdout);
    assert.equal(out.schema, 'single-item-deploy-plan-v2');
    assert.equal(out.scope[0].path, 'ops/ro-stack/dashboard/app-icon/icon-192.png');
    assert.deepEqual(out.missing, [{ code: 'HOOK_REQUIRED', hook: 'services' }]);
  }
  assert.deepEqual(snapshot(f.target), before);
});

// Frontend dependencies (user ruling 23:27): what the item's frontend files load is followed,
// auto-included from the source commit when missing on the target, and blocks when absent there.
const D = 'ops/ro-stack/dashboard/';
const FE_SRC = {
  [D + 'index.html']: '<link rel="stylesheet" href="./styles.css" />\n<link rel="icon" href="/ro/client/icon.png" />\n<script type="module" src="/app.js"></script>\n<script src="https://cdn.example.invalid/x.js"></script>\n',
  [D + 'app.js']: "import { a } from './panel.mjs';\nconst lazy = () => import('./lazy.mjs');\nfetch('/api/x');\nconst bg = '/ro/client/bg.png';\nconst one = `/ro/client/${name}.png`;\nconst prefix = '/ro/client/damage' + n;\n",
  [D + 'panel.mjs']: "import { b } from './deep/util.mjs';\nexport const a = b;\n",
  [D + 'deep/util.mjs']: 'export const b = 1;\n',
  [D + 'lazy.mjs']: 'export default 1;\n',
  [D + 'styles.css']: '@import url("./theme.css");\nbody { background: url(/ro/client/paper.png); }\n',
  [D + 'theme.css']: '.x { color: red; }\n',
  'public/ro/client/icon.png': Buffer.from([1]),
  'public/ro/client/bg.png': Buffer.from([2]),
  'public/ro/client/paper.png': Buffer.from([3]),
};
const FE_TARGET = { [D + 'index.html']: 'old index\n', [D + 'app.js']: 'old app\n', 'public/ro/client/icon.png': 'live icon' };
const FE_ITEM = { id: 'fe', category: 'web', files: [D + 'index.html', D + 'app.js'] };
const autoPaths = (p) => p.scope.filter((s) => s.auto_included).map((s) => s.path).sort();

test('frontend: missing dependencies are auto-included from the source commit, recursively, each with a reason', async (t) => {
  const f = fixture(t, FE_SRC, FE_TARGET), h = fake(), before = snapshot(f.target);
  const p = await plan({ repo: f.repo, target: f.target, item: FE_ITEM, hooks: h.hooks });
  assert.equal(p.status, 'READY', JSON.stringify(p.missing));
  assert.deepEqual(snapshot(f.target), before, 'plan writes nothing');
  assert.deepEqual(autoPaths(p), [D + 'deep/util.mjs', D + 'lazy.mjs', D + 'panel.mjs', D + 'styles.css', D + 'theme.css', 'public/ro/client/bg.png', 'public/ro/client/paper.png'].sort());
  const why = Object.fromEntries(p.scope.filter((s) => s.auto_included).map((s) => [s.path, s.reason]));
  assert.match(why[D + 'styles.css'], /^auto-included: loaded by ops\/ro-stack\/dashboard\/index\.html via <link href> \(\.\/styles\.css\); missing on target, present in source [0-9a-f]{8}$/);
  assert.match(why[D + 'panel.mjs'], /loaded by .*app\.js via static import/);
  assert.match(why[D + 'lazy.mjs'], /via dynamic import/);
  assert.match(why['public/ro/client/bg.png'], /via \/ro\/ asset path/);
  // Recursion: found only through auto-included files.
  assert.match(why[D + 'deep/util.mjs'], /loaded by .*panel\.mjs via static import/);
  assert.match(why[D + 'theme.css'], /loaded by .*styles\.css via CSS @import/);
  assert.match(why['public/ro/client/paper.png'], /loaded by .*styles\.css via CSS url\(\)/);
  assert.ok(!p.scope.some((s) => s.path === 'public/ro/client/icon.png'), 'present on target: not shipped');
  assert.equal(p.frontend_dependencies.missing_on_target.length, 7);
  assert.ok(p.frontend_dependencies.missing_on_target.every((d) => d.action === 'auto_include' && d.reason));
  const r = await deploy({ repo: f.repo, target: f.target, item: FE_ITEM, hooks: h.hooks });
  assert.equal(r.status, 'DEPLOYED', JSON.stringify(r));
  assert.equal(read(f.target, D + 'deep/util.mjs'), FE_SRC[D + 'deep/util.mjs']);
  assert.equal(read(f.target, D + 'theme.css'), FE_SRC[D + 'theme.css']);
  assert.equal(r.receipt.files.length, 9);
});

test('frontend: a dependency missing on the target and absent from the source commit blocks, also when found by recursion', async (t) => {
  const src = { ...FE_SRC, [D + 'panel.mjs']: "import { b } from './deep/util.mjs';\nimport { c } from './deep/gone.mjs';\nexport const a = b + c;\n" };
  delete src['public/ro/client/bg.png'];
  const f = fixture(t, src, FE_TARGET), h = fake(), before = snapshot(f.target);
  const p = await plan({ repo: f.repo, target: f.target, item: FE_ITEM, hooks: h.hooks });
  assert.equal(p.status, 'MISSING_PREREQUISITES');
  const blocked = p.missing.filter((m) => m.code === 'MISSING_FRONTEND_DEPENDENCY');
  assert.deepEqual(blocked.map((b) => b.path).sort(), [D + 'deep/gone.mjs', 'public/ro/client/bg.png']);
  assert.match(blocked.find((b) => b.path.endsWith('bg.png')).reason, /loaded by .*app\.js via \/ro\/ asset path \(\/ro\/client\/bg\.png\); missing on target and not in source/);
  assert.match(blocked.find((b) => b.path.endsWith('gone.mjs')).reason, /loaded by .*panel\.mjs via static import/);
  assert.ok(!p.warnings.some((w) => w.code === 'MISSING_FRONTEND_DEPENDENCY'), 'a block, never just a warning');
  const r = await deploy({ repo: f.repo, target: f.target, item: FE_ITEM, hooks: h.hooks });
  assert.equal(r.status, 'BLOCKED');
  assert.deepEqual(snapshot(f.target), before);
  // Present on the target: nothing to block.
  writeTree(f.target, { 'public/ro/client/bg.png': 'live', [D + 'deep/gone.mjs']: 'export const c = 1;\n' });
  assert.equal((await plan({ repo: f.repo, target: f.target, item: FE_ITEM, hooks: h.hooks })).status, 'READY');
});

test('frontend: CLI plan prints each auto-included dependency with its reason', (t) => {
  const f = fixture(t, FE_SRC, FE_TARGET);
  const out = spawnSync(process.execPath, [TOOL, 'plan', '--files', `${D}index.html,${D}app.js`, '--category', 'web', '--target', f.target], { cwd: f.repo, encoding: 'utf8', windowsHide: true });
  const printed = JSON.parse(out.stdout);
  assert.equal(printed.frontend_dependencies.missing_on_target.length, 7, out.stdout);
  assert.ok(printed.frontend_dependencies.missing_on_target.some((d) => /^auto-included: loaded by .*index\.html via <link href>/.test(d.reason)), out.stdout);
  assert.ok(printed.scope.filter((s) => s.auto_included).every((s) => /^auto-included: loaded by /.test(s.reason)));
});

test('CLI: a restart failure with healthy services exits non-zero with the restart error in the receipt', (t) => {
  const f = fixture(t), item = path.join(f.dir, 'item.json'), hooks = path.join(f.dir, 'hooks.mjs');
  fs.writeFileSync(item, JSON.stringify({ id: 'w', category: 'web', files: ['ops/ro-stack/dashboard.mjs'] }));
  fs.writeFileSync(hooks, "export default { async services() { return { dashboard: true }; }, async restart() { throw new Error('stop failed'); } };\n");
  const r = spawnSync(process.execPath, [TOOL, 'deploy', '--repo', f.repo, '--target', f.target, '--item', item, '--hooks', hooks, '--execute', 'true'], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 2, r.stdout);
  const out = JSON.parse(r.stdout);
  assert.equal(out.status, 'DEPLOYED_RESTART_FAILED');
  assert.equal(out.receipt.restart_error, 'dashboard: stop failed');
});

test('migration failing partway: rollback restores the dump although no SQL reported applied', async (t) => {
  const f = fixture(t), h = fake({ async applySql() { h.calls.push(['applySql']); throw new Error('ERROR 1054 at line 5'); } });
  const item = { id: 'mig', category: 'migration', files: ['ops/ro-stack/sql/015-test.sql'] };
  const r = await deploy({ repo: f.repo, target: f.target, item, hooks: h.hooks });
  assert.equal(r.status, 'FAILED_MIGRATION', JSON.stringify(r));
  assert.deepEqual(r.receipt.sql.map((q) => [q.attempted, q.applied]), [[true, false]]);
  assert.ok(r.receipt.dump, 'dump was taken');
  const rb = await rollback({ target: f.target, id: r.id, hooks: h.hooks });
  assert.equal(rb.data, 'RESTORED');
  assert.deepEqual(h.calls.find((c) => c[0] === 'restoreDump'), ['restoreDump', 'tables.sql']);
  assert.equal(rb.status, 'ROLLED_BACK');
});

test('list / status: read-only history with backup locations, also for v1 receipts of the previous tool', async (t) => {
  const f = fixture(t), h = fake();
  const mig = await deploy({ repo: f.repo, target: f.target, item: { id: 'mig', category: 'migration', files: ['ops/ro-stack/sql/015-test.sql'] }, hooks: h.hooks });
  const web = await deploy({ repo: f.repo, target: f.target, item: { id: 'w', category: 'web', files: ['ops/ro-stack/dashboard.mjs'] }, hooks: h.hooks });
  // A v1 receipt as the previous main tool wrote it, its backups/ dir (no receipt) and an unreadable receipt.
  const state = path.join(f.target, ...STATE_DIR.split('/')), oldId = '20261013T2200-old', v1 = path.join(state, oldId);
  fs.mkdirSync(path.join(v1, 'prev'), { recursive: true });
  fs.mkdirSync(path.join(state, 'backups'));
  fs.writeFileSync(path.join(v1, 'receipt.json'), JSON.stringify({ schema: 'single-item-deploy-receipt-v1', id: oldId, status: 'DEPLOYED', started_at: '2026-10-13 22:00:00', finished_at: '2026-10-13 22:01:00',
    tiers: ['web'], actions: [], action_results: [], backup: { path: path.join(state, 'backups', 'old.sql'), sha256: 'x', bytes: 1, tables: ['char'] }, files: [{ path: 'a.js', op: 'write', tier: 'web', prev_sha256: 'y', prev_bytes: 1 }] }));
  fs.mkdirSync(path.join(state, 'broken'));
  fs.writeFileSync(path.join(state, 'broken', 'receipt.json'), '{not json');
  const before = snapshot(f.target);
  const l = list({ target: f.target });
  assert.equal(l.last, web.id);
  const byId = Object.fromEntries(l.deploys.map((d) => [d.id, d]));
  assert.deepEqual(Object.keys(byId).sort(), [oldId, 'broken', mig.id, web.id].sort());
  assert.equal(byId[web.id].item, 'w'); assert.equal(byId[web.id].status, 'DEPLOYED'); assert.equal(byId[web.id].last, true);
  assert.deepEqual(byId[web.id].backups.prev_files, ['ops/ro-stack/dashboard.mjs']);
  assert.equal(byId[web.id].backups.prev_dir, path.join(state, web.id, 'prev'));
  assert.equal(byId[mig.id].backups.dump, path.join(state, mig.id, 'tables.sql'));
  assert.deepEqual(byId[mig.id].backups.dump_tables, ['char', 'inventory']);
  const old = byId[oldId];
  assert.equal(old.schema, 'single-item-deploy-receipt-v1'); assert.equal(old.status, 'DEPLOYED'); assert.deepEqual(old.tiers, ['web']);
  assert.equal(old.backups.dump, path.join(state, 'backups', 'old.sql')); assert.deepEqual(old.backups.prev_files, ['a.js']);
  assert.equal(byId.broken.status, 'RECEIPT_UNREADABLE');
  const s = status({ target: f.target, id: oldId });
  assert.equal(s.deploy_status, 'DEPLOYED'); assert.deepEqual(s.files, [{ path: 'a.js', op: 'write', prev_saved: true }]);
  assert.equal(status({ target: f.target }).id, web.id, 'status without --id reads LAST');
  assert.throws(() => status({ target: f.target, id: '../x' }), /STATUS_ID_INVALID/);
  assert.throws(() => status({ target: f.target, id: 'nope' }), /DEPLOY_ID_NOT_FOUND/);
  for (const args of [['list'], ['status', '--id', mig.id]]) {
    const r = spawnSync(process.execPath, [TOOL, ...args, '--target', f.target], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, r.stdout);
    assert.ok(['LIST', 'STATUS'].includes(JSON.parse(r.stdout).status));
  }
  assert.deepEqual(snapshot(f.target), before, 'list and status write nothing');
  const empty = list({ target: path.join(f.dir, 'no-target') });
  assert.deepEqual([empty.last, empty.deploys], [null, []]);
});
