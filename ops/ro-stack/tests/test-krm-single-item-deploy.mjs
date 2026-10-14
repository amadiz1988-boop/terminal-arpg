// G8L-216 single-item tiered deploy. Named test-krm-* so the CI KRM glob runs it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { planDeploy, deploy, rollback, classify, commandHooks, smokeLoginAfk, redact, STATE_DIR } from '../single-item-deploy.mjs';

const TOOL = fileURLToPath(new URL('../single-item-deploy.mjs', import.meta.url));

const BASE = {
  'ops/ro-stack/dashboard.mjs': "import {a} from './lib.mjs';\nconst r = ['/api/shop', '/api/old'];\nconst e = {event: 'tick'};\nsql('CREATE TABLE IF NOT EXISTS shop_log (id INT)');\nsql('SELECT * FROM shop_log');\n",
  'ops/ro-stack/lib.mjs': 'export const a = 1;\n',
  'ops/ro-stack/dashboard/shared.mjs': 'export const s = 1;\n',
  'ops/ro-stack/dashboard/shop-ui.mjs': "import {s} from './shared.mjs';\nfetch('/api/shop');\nsource.addEventListener('tick', () => {});\n",
  'ops/ro-stack/dashboard/shop.css': '.shop{color:red}\n',
  'ops/ro-stack/dashboard/old-ui.mjs': "fetch('/api/old');\n",
  'ops/ro-stack/dashboard/index.html': '<script type="module" src="/shop-ui.mjs"></script><link href="/shop.css">\n',
  'conf/battle/exp.conf': 'base_exp_rate: 100\n',
  'sql-files/upgrades/a.sql': 'CREATE TABLE IF NOT EXISTS base_table (id INT);\n',
  'docs/note.md': 'base\n',
  'src/map.cpp': 'int main(){}\n',
};
function sh(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}
function writeTree(root, files) {
  for (const [p, c] of Object.entries(files)) {
    const f = path.join(root, ...p.split('/'));
    if (c === null) { fs.rmSync(f, { force: true }); continue; }
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, c);
  }
}
// Fresh source repo (base commit + one change commit) and a target holding the base files.
function fixture(t, change = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'single-item-deploy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repo = path.join(dir, 'src'), target = path.join(dir, 'target');
  fs.mkdirSync(repo);
  sh(repo, 'init', '-q');
  sh(repo, 'config', 'user.email', 'fixture@example.invalid');
  sh(repo, 'config', 'user.name', 'fixture');
  sh(repo, 'config', 'core.autocrlf', 'false');
  writeTree(repo, BASE);
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'base');
  const base = sh(repo, 'rev-parse', 'HEAD');
  writeTree(repo, change);
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '--allow-empty', '-m', 'change');
  writeTree(target, BASE);
  return { repo, target, base, head: sh(repo, 'rev-parse', 'HEAD') };
}
function recorder(over = {}) {
  const calls = [];
  const rec = (name, ret) => async (arg) => { calls.push([name, arg]); return typeof ret === 'function' ? ret(arg) : ret; };
  return {
    calls,
    names: () => calls.map((c) => c[0]),
    hooks: { restart: rec('restart'), reload: rec('reload'), applyData: rec('applyData'), dataCheck: rec('dataCheck', { ok: true }),
      restoreData: rec('restoreData'), verify: rec('verify', { ok: true }), backup: rec('backup', ({ dir }) => {
        const f = path.join(dir, 'db.sql'); fs.writeFileSync(f, 'dump'); return { path: f };
      }), ...over },
  };
}
const read = (root, p) => fs.readFileSync(path.join(root, ...p.split('/')), 'utf8');
const codes = (plan) => plan.blocks.map((b) => b.code);

test('tier detection picks the smallest action per changed file', (t) => {
  const backend = new Set(['ops/ro-stack/dashboard.mjs', 'ops/ro-stack/lib.mjs', 'ops/ro-stack/dashboard/shared.mjs']);
  assert.equal(classify('ops/ro-stack/dashboard/shop.css', backend).tier, 'web');
  assert.deepEqual(classify('ops/ro-stack/dashboard/shared.mjs', backend), { tier: 'backend', service: 'dashboard', shared: true });
  assert.deepEqual(classify('conf/battle/exp.conf', backend), { tier: 'config', scope: 'battle_conf' });
  assert.equal(classify('sql-files/upgrades/b.sql', backend).tier, 'data');
  assert.equal(classify('docs/note.md', backend).tier, 'skip');
  assert.equal(classify('src/map.cpp', backend).reason, 'NATIVE_BUILD');
  assert.equal(classify('ops/ro-stack/some-tool.mjs', backend).tier, 'tooling');
  assert.equal(classify('random.bin', backend).reason, 'UNCLASSIFIED_PATH');
  assert.equal(classify('../escape.js', backend).reason, 'PATH_OUTSIDE_ROOT');

  const f = fixture(t, { 'ops/ro-stack/dashboard/shop.css': '.shop{color:blue}\n', 'conf/battle/exp.conf': 'base_exp_rate: 100\n#\n',
    'ops/ro-stack/lib.mjs': 'export const a = 2;\n', 'src/map.cpp': 'int main(){return 0;}\n' });
  const hooks = recorder().hooks;
  const web = planDeploy({ repo: f.repo, target: f.target, files: ['ops/ro-stack/dashboard/shop.css'], hooks });
  assert.equal(web.status, 'PASS');
  assert.deepEqual(web.tiers, ['web']);
  assert.deepEqual(web.actions, [], 'frontend only: static files, no backend restart');
  assert.equal(web.backup_required, false);
  const conf = planDeploy({ repo: f.repo, target: f.target, files: ['conf/battle/exp.conf'], hooks });
  assert.deepEqual(conf.actions, [{ kind: 'reload', scope: 'battle_conf', files: ['conf/battle/exp.conf'] }]);
  const be = planDeploy({ repo: f.repo, target: f.target, files: ['ops/ro-stack/lib.mjs'], hooks });
  assert.deepEqual(be.actions, [{ kind: 'restart', service: 'dashboard' }]);
  const range = planDeploy({ repo: f.repo, target: f.target, range: `${f.base}..${f.head}`, hooks });
  assert.ok(codes(range).includes('USE_FULL_FLOW'), 'native source routes to the full flow');
  const noHook = planDeploy({ repo: f.repo, target: f.target, files: ['conf/battle/exp.conf'], hooks: {} });
  assert.deepEqual(noHook.blocks, [{ code: 'HOOK_REQUIRED', file: null, hook: 'reload', tier: 'config' }]);
  const prod = planDeploy({ repo: f.repo, target: path.join(f.target, 'production-x'), files: ['ops/ro-stack/dashboard/shop.css'], hooks });
  assert.ok(codes(prod).includes('PRODUCTION_FLAG_REQUIRED'));
});

test('dependency check blocks and lists what must ship together', (t) => {
  const f = fixture(t, {
    'ops/ro-stack/dashboard.mjs': BASE['ops/ro-stack/dashboard.mjs'].replace("'/api/old'", "'/api/new'") + "sql('SELECT * FROM fresh_table');\n",
    'ops/ro-stack/dashboard/shop-ui.mjs': "import {s, extra} from './shared.mjs';\nfetch('/api/new');\n",
    'ops/ro-stack/dashboard/shared.mjs': 'export const s = 1;\nexport const extra = 2;\n',
    'ops/ro-stack/lib.mjs': 'export const renamed = 1;\n',
    'sql-files/upgrades/b.sql': 'CREATE TABLE IF NOT EXISTS fresh_table (id INT);\n',
    'ops/ro-stack/dashboard/old-ui.mjs': "fetch('/api/new');\n",
  });
  const hooks = recorder().hooks, plan = (files) => planDeploy({ repo: f.repo, target: f.target, files, hooks });
  const ui = plan(['ops/ro-stack/dashboard/shop-ui.mjs']);
  assert.equal(ui.status, 'BLOCK');
  assert.deepEqual(ui.blocks.find((b) => b.code === 'CO_DEPLOY_REQUIRED'), { code: 'CO_DEPLOY_REQUIRED', file: 'ops/ro-stack/dashboard/shop-ui.mjs', needs: 'ops/ro-stack/dashboard/shared.mjs', names: ['extra'] });
  assert.deepEqual(ui.blocks.find((b) => b.code === 'API_BACKEND_NOT_DEPLOYED'), { code: 'API_BACKEND_NOT_DEPLOYED', file: 'ops/ro-stack/dashboard/shop-ui.mjs', route: '/api/new' });
  const lib = plan(['ops/ro-stack/lib.mjs']);
  assert.deepEqual(lib.blocks, [{ code: 'IMPORTER_BREAKS', file: 'ops/ro-stack/lib.mjs', importer: 'ops/ro-stack/dashboard.mjs', names: ['a'] }]);
  const back = plan(['ops/ro-stack/dashboard.mjs']);
  assert.ok(back.blocks.some((b) => b.code === 'TABLE_MIGRATION_NOT_DEPLOYED' && b.table === 'fresh_table'));
  // The backend item alone drops a route the live frontend still calls.
  const routeGone = plan(['ops/ro-stack/dashboard.mjs', 'sql-files/upgrades/b.sql']);
  assert.deepEqual(routeGone.blocks, [{ code: 'API_ROUTE_REMOVED_STILL_USED', file: 'ops/ro-stack/dashboard.mjs', route: '/api/old', user: 'ops/ro-stack/dashboard/old-ui.mjs' }]);
  const all = plan(['ops/ro-stack/dashboard/shop-ui.mjs', 'ops/ro-stack/dashboard/shared.mjs', 'ops/ro-stack/dashboard.mjs', 'sql-files/upgrades/b.sql', 'ops/ro-stack/dashboard/old-ui.mjs']);
  assert.equal(all.status, 'PASS', JSON.stringify(all.blocks));
  assert.equal(all.impact.wide, true, 'data and the service entry widen verification');
});

test('backend item that removes an event the live frontend listens to is blocked', (t) => {
  const f = fixture(t, { 'ops/ro-stack/dashboard.mjs': BASE['ops/ro-stack/dashboard.mjs'].replace("{event: 'tick'}", '{}') });
  const p = planDeploy({ repo: f.repo, target: f.target, files: ['ops/ro-stack/dashboard.mjs'], hooks: recorder().hooks });
  assert.deepEqual(p.blocks, [{ code: 'EVENT_REMOVED_STILL_USED', file: 'ops/ro-stack/dashboard.mjs', event: 'tick', user: 'ops/ro-stack/dashboard/shop-ui.mjs' }]);
});

test('frontend-only deploy ships only its files, no backup or restart, and rolls back in one call', async (t) => {
  const f = fixture(t, { 'ops/ro-stack/dashboard/shop.css': '.shop{color:blue}\n', 'ops/ro-stack/dashboard/new.css': '.n{}\n', 'docs/note.md': 'changed\n', 'ops/ro-stack/lib.mjs': 'export const a = 9;\n' });
  const r = recorder();
  const out = await deploy({ repo: f.repo, target: f.target, files: ['ops/ro-stack/dashboard/shop.css', 'ops/ro-stack/dashboard/new.css'], hooks: r.hooks });
  assert.equal(out.status, 'DEPLOYED', JSON.stringify(out.plan?.blocks ?? out.error));
  assert.deepEqual(r.names(), ['verify'], 'no backup, no restart for a frontend-only item');
  assert.deepEqual(r.calls[0][1].smoke, ['login', 'afk_loop']);
  assert.equal(read(f.target, 'ops/ro-stack/dashboard/shop.css'), '.shop{color:blue}\n');
  assert.equal(read(f.target, 'ops/ro-stack/lib.mjs'), BASE['ops/ro-stack/lib.mjs'], 'other changes on the branch are not bundled');
  assert.equal(read(f.target, 'docs/note.md'), 'base\n');
  const rb = await rollback({ target: f.target, hooks: r.hooks });
  assert.equal(rb.status, 'ROLLED_BACK');
  assert.equal(read(f.target, 'ops/ro-stack/dashboard/shop.css'), BASE['ops/ro-stack/dashboard/shop.css']);
  assert.equal(fs.existsSync(path.join(f.target, 'ops/ro-stack/dashboard/new.css')), false, 'added file is removed on rollback');
  assert.equal((await rollback({ target: f.target, hooks: r.hooks })).status, 'ALREADY_ROLLED_BACK');
  const receipt = JSON.parse(read(f.target, `${STATE_DIR}/${out.id}/receipt.json`));
  assert.equal(receipt.status, 'ROLLED_BACK');
  assert.equal(receipt.backup, null);
});

test('config and backend items reload or restart only what changed', async (t) => {
  const f = fixture(t, { 'conf/battle/exp.conf': 'base_exp_rate: 200\n', 'ops/ro-stack/lib.mjs': 'export const a = 2;\n' });
  const r = recorder();
  assert.equal((await deploy({ repo: f.repo, target: f.target, files: ['conf/battle/exp.conf'], hooks: r.hooks })).status, 'DEPLOYED');
  assert.deepEqual(r.names(), ['reload', 'verify']);
  assert.equal(r.calls[0][1].scope, 'battle_conf');
  r.calls.length = 0;
  const now = () => 0;
  const first = await deploy({ repo: f.repo, target: f.target, files: ['ops/ro-stack/lib.mjs'], hooks: r.hooks, now });
  assert.equal(first.status, 'DEPLOYED');
  assert.deepEqual(r.names(), ['restart', 'verify']);
  assert.deepEqual(r.calls[0][1], { service: 'dashboard' });
  const again = await deploy({ repo: f.repo, target: f.target, files: ['ops/ro-stack/lib.mjs'], hooks: r.hooks, now });
  assert.notEqual(again.id, first.id, 'same item in the same second keeps its own previous-version copy');
  await rollback({ target: f.target, id: first.id, hooks: r.hooks });
  assert.equal(read(f.target, 'ops/ro-stack/lib.mjs'), BASE['ops/ro-stack/lib.mjs']);
});

test('player-data item backs up before any write; a failed backup writes nothing', async (t) => {
  const f = fixture(t, { 'sql-files/upgrades/b.sql': 'CREATE TABLE IF NOT EXISTS t2 (id INT);\n' });
  const sqlPath = path.join(f.target, 'sql-files/upgrades/b.sql');
  const r = recorder({ backup: async ({ dir }) => {
    assert.equal(fs.existsSync(sqlPath), false, 'backup runs before files are written');
    const p = path.join(dir, 'db.sql'); fs.writeFileSync(p, 'dump'); return { path: p };
  } });
  const ok = await deploy({ repo: f.repo, target: f.target, files: ['sql-files/upgrades/b.sql'], hooks: { ...r.hooks, backup: r.hooks.backup } });
  assert.equal(ok.status, 'DEPLOYED');
  assert.deepEqual(r.names(), ['applyData', 'dataCheck', 'verify']);
  assert.equal(ok.receipt.backup.bytes, 4);
  const rb = await rollback({ target: f.target, hooks: r.hooks });
  assert.equal(rb.data, 'RESTORED');
  assert.ok(r.names().includes('restoreData'));

  const f2 = fixture(t, { 'sql-files/upgrades/b.sql': 'CREATE TABLE IF NOT EXISTS t2 (id INT);\n' });
  const r2 = recorder({ backup: async () => ({ path: path.join(f2.target, 'missing.sql') }) });
  const bad = await deploy({ repo: f2.repo, target: f2.target, files: ['sql-files/upgrades/b.sql'], hooks: r2.hooks });
  assert.equal(bad.status, 'FAILED_BEFORE_WRITE');
  assert.equal(fs.existsSync(path.join(f2.target, 'sql-files/upgrades/b.sql')), false);
  assert.deepEqual(r2.names(), [], 'no data apply without a backup');
  assert.equal((await rollback({ target: f2.target, id: bad.id, hooks: r2.hooks })).status, 'NOTHING_WRITTEN');
});

test('failed verification rolls the item back automatically', async (t) => {
  const f = fixture(t, { 'ops/ro-stack/lib.mjs': 'export const a = 3;\n' });
  let n = 0;
  const r = recorder(), record = r.hooks.verify;
  r.hooks.verify = async (arg) => { await record(arg); return { ok: ++n > 1 }; };
  const out = await deploy({ repo: f.repo, target: f.target, files: ['ops/ro-stack/lib.mjs'], hooks: r.hooks });
  assert.equal(out.status, 'FAILED_ROLLED_BACK');
  assert.equal(out.error, 'VERIFY_FAILED');
  assert.equal(out.rollback.status, 'ROLLED_BACK');
  assert.equal(read(f.target, 'ops/ro-stack/lib.mjs'), BASE['ops/ro-stack/lib.mjs']);
  assert.deepEqual(r.names(), ['restart', 'verify', 'restart', 'verify']);
});

// A node script used as a command hook: logs its argv, writes --out when asked, exits with HOOK_EXIT.
function commandFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'single-item-cmd-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = path.join(dir, 'hook.mjs'), log = path.join(dir, 'calls.jsonl');
  fs.writeFileSync(script, `import fs from 'node:fs';
const [name, ...args] = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify([name, args]) + '\\n');
const out = args.indexOf('--out');
if (out >= 0) fs.writeFileSync(args[out + 1], 'dump');
process.exit(Number(process.env.HOOK_EXIT ?? 0));
`);
  const cmd = (name) => [process.execPath, script, name];
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return { cmd, calls };
}
const okVerify = async () => ({ ok: true });

test('config deploy keeps the previous config, reloads through the command hook, no backup; rollback swaps it back', async (t) => {
  const f = fixture(t, { 'conf/battle/exp.conf': 'base_exp_rate: 200\n' });
  const c = commandFixture(t);
  const hooks = { ...commandHooks({ reload: c.cmd('reload'), backup: c.cmd('backup') }, f.target), verify: okVerify };
  const out = await deploy({ repo: f.repo, target: f.target, files: ['conf/battle/exp.conf'], hooks });
  assert.equal(out.status, 'DEPLOYED', JSON.stringify(out.plan?.blocks ?? out.error));
  assert.equal(out.receipt.backup, null, 'config-only deploy takes no backup');
  assert.deepEqual(c.calls(), [['reload', ['--scope', 'battle_conf', '--files', 'conf/battle/exp.conf']]]);
  assert.equal(read(f.target, `${STATE_DIR}/${out.id}/prev/conf/battle/exp.conf`), BASE['conf/battle/exp.conf']);
  assert.equal(read(f.target, 'conf/battle/exp.conf'), 'base_exp_rate: 200\n');
  const rb = await rollback({ target: f.target, hooks });
  assert.equal(rb.status, 'ROLLED_BACK');
  assert.equal(rb.data, 'NONE');
  assert.equal(read(f.target, 'conf/battle/exp.conf'), BASE['conf/battle/exp.conf']);
  assert.deepEqual(c.calls().map((x) => x[0]), ['reload', 'reload'], 'rollback reloads the restored config');
});

test('player-data command hooks back up before writing and restore that backup on rollback', async (t) => {
  const f = fixture(t, { 'sql-files/upgrades/b.sql': 'CREATE TABLE IF NOT EXISTS t2 (id INT);\n' });
  const c = commandFixture(t);
  const hooks = { ...commandHooks({ backup: c.cmd('backup'), restore: c.cmd('restore'), applyData: c.cmd('applyData'), dataCheck: c.cmd('dataCheck') }, f.target), verify: okVerify };
  const out = await deploy({ repo: f.repo, target: f.target, files: ['sql-files/upgrades/b.sql'], hooks });
  assert.equal(out.status, 'DEPLOYED', JSON.stringify(out.plan?.blocks ?? out.error));
  assert.deepEqual(c.calls().map((x) => x[0]), ['backup', 'applyData', 'dataCheck']);
  assert.equal(path.basename(out.receipt.backup.path), 'player-data-backup.sql');
  const rb = await rollback({ target: f.target, hooks });
  assert.equal(rb.data, 'RESTORED');
  assert.deepEqual(c.calls().at(-1), ['restore', ['--in', out.receipt.backup.path]]);
  assert.equal(fs.existsSync(path.join(f.target, 'sql-files/upgrades/b.sql')), false);
  // A failing reload command fails the deploy and rolls the config back.
  const f2 = fixture(t, { 'conf/battle/exp.conf': 'base_exp_rate: 300\n' });
  process.env.HOOK_EXIT = '3';
  try {
    const bad = await deploy({ repo: f2.repo, target: f2.target, files: ['conf/battle/exp.conf'], hooks: { ...commandHooks({ reload: c.cmd('reload') }, f2.target), verify: okVerify } });
    assert.equal(bad.status, 'FAILED_ROLLED_BACK');
    assert.equal(bad.error, 'RELOAD_COMMAND_FAILED');
  } finally { delete process.env.HOOK_EXIT; }
  assert.equal(read(f2.target, 'conf/battle/exp.conf'), BASE['conf/battle/exp.conf']);
  assert.throws(() => commandHooks({ reload: 'not-an-argv' }, f2.target), /COMMAND_CONFIG_INVALID/);
});

// Fake player API (POST/DELETE /api/account, GET /api/session, GET /api/state). It echoes the
// username back in error bodies so redaction is exercised on real responses.
async function fakeDashboard(t, { running = true, loginStatus = 200 } = {}) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    seen.push(`${req.method} ${req.url}`);
    const send = (status, obj, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(obj)); };
    if (req.url === '/api/account' && req.method === 'POST') {
      const { username } = JSON.parse(body);
      return loginStatus === 200 ? send(200, { account: { username }, registered: false }, { 'set-cookie': 'ro_session=tok123; Path=/; HttpOnly' })
        : send(loginStatus, { error: `bad login for ${username}` });
    }
    if (req.url === '/api/account' && req.method === 'DELETE') return send(200, { ok: true });
    if (req.headers.cookie !== 'ro_session=tok123') return send(401, { error: 'login' });
    if (req.url === '/api/session?view=entry') return send(200, { account: { username: 'echo', characterId: 150001 } });
    if (req.url === '/api/state?view=entry') return send(200, { automation: { running, mode: running ? 'FARM' : 'PERSISTENT_IDLE' }, character: { online: true } });
    send(404, {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return { origin: `http://127.0.0.1:${server.address().port}`, seen };
}
function fakeSecrets(t, user, password) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'single-item-secrets-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'test-player.env');
  fs.writeFileSync(file, `# fake\nRO_TEST_PLAYER_USERNAME=${user}\nRO_TEST_PLAYER_PASSWORD="${password}"\n`);
  return file;
}
function cliSmoke(origin, secretsFile) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [TOOL, 'smoke', '--smoke-origin', origin, '--secrets', secretsFile], { windowsHide: true });
    let out = '';
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { out += b; });
    child.on('close', (code) => resolve({ code, out }));
  });
}

test('login/AFK smoke logs in as TEST_PLAYER, reads AFK state, logs out, and never prints the credentials', async (t) => {
  const user = 'fake_user_7Q', password = 'fake p@ss/word"9';
  const secrets = [user, password, encodeURIComponent(password)];
  const secretsFile = fakeSecrets(t, user, password);
  const d = await fakeDashboard(t);
  const ok = await smokeLoginAfk({ origin: d.origin, secretsFile });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ok.afk_loop.running, true);
  assert.equal(ok.logout, 200);
  assert.deepEqual(d.seen, ['POST /api/account', 'GET /api/session?view=entry', 'GET /api/state?view=entry', 'DELETE /api/account']);
  const idle = await smokeLoginAfk({ origin: (await fakeDashboard(t, { running: false })).origin, secretsFile });
  assert.equal(idle.ok, false);
  assert.equal(idle.afk_loop.status, 'FAIL');
  const denied = await smokeLoginAfk({ origin: (await fakeDashboard(t, { loginStatus: 403 })).origin, secretsFile });
  assert.equal(denied.login.status, 'FAIL');
  assert.equal(denied.login.error, 'bad login for [REDACTED]', 'server echo of the username is redacted');
  for (const r of [ok, idle, denied]) for (const v of secrets) assert.equal(JSON.stringify(r).includes(v), false);
  assert.equal(redact(`u=${user} p=${encodeURIComponent(password)} j=${JSON.stringify(password)}`), 'u=[REDACTED] p=[REDACTED] j="[REDACTED]"');
  await assert.rejects(smokeLoginAfk({ origin: 'http://example.com', secretsFile }), /SMOKE_ORIGIN_REJECTED/);
  await assert.rejects(smokeLoginAfk({ origin: d.origin, secretsFile: path.join(path.dirname(secretsFile), 'none.env') }), /TEST_PLAYER_ENV_UNREADABLE/);
  // CLI stdout carries the smoke result and no credential, even when the server echoes one back.
  const cli = await cliSmoke(d.origin, secretsFile);
  assert.equal(cli.code, 0, cli.out);
  assert.equal(JSON.parse(cli.out).ok, true);
  const deniedCli = await cliSmoke((await fakeDashboard(t, { loginStatus: 403 })).origin, secretsFile);
  assert.equal(deniedCli.code, 2);
  assert.match(deniedCli.out, /bad login for \[REDACTED\]/);
  for (const out of [cli.out, deniedCli.out]) for (const v of secrets) assert.equal(out.includes(v), false);
});
