// G8L-216 single-item tiered deploy. Named test-krm-* so the CI KRM glob runs it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { planDeploy, deploy, rollback, classify, commandHooks, smokeLoginAfk, redact, readTestPlayer, mapRestartHook, mariadbBackupHooks,
  SMOKE_BLOCKED_CAUSE, STATE_DIR, BACKUP_DIR } from '../single-item-deploy.mjs';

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
    assert.equal(bad.status, 'FAILED_ROLLBACK_PENDING', 'the rollback reload fails again');
    assert.equal(bad.error, 'RELOAD_COMMAND_FAILED');
  } finally { delete process.env.HOOK_EXIT; }
  assert.equal(read(f2.target, 'conf/battle/exp.conf'), BASE['conf/battle/exp.conf']);
  assert.throws(() => commandHooks({ reload: 'not-an-argv' }, f2.target), /COMMAND_CONFIG_INVALID/);
});

// Fake player API (POST/DELETE /api/account, GET /api/session, GET /api/state, POST /api/automation).
// It echoes the username back in error bodies so redaction is exercised on real responses. A start
// turns the AFK loop on after `startPolls` state reads; `startWorks: false` leaves it off.
async function fakeDashboard(t, { running = false, loginStatus = 200, startStatus = 202, startError = 'farm_map_not_farmable', startWorks = true, startPolls = 1, staleOnce = false } = {}) {
  const seen = [], afk = { running, pending: null };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const send = (status, obj, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(obj)); };
    if (req.url === '/api/automation') {
      const { action } = JSON.parse(body);
      seen.push(`POST /api/automation ${action}`);
      if (staleOnce) { staleOnce = false; return send(409, { error: 'stale_revision' }); }
      if (action === 'start') {
        if (startStatus !== 202) return send(startStatus, { error: startError });
        if (startWorks) afk.pending = startPolls;
        return send(202, { executor: 'SERVER_AGENT' });
      }
      if (!afk.running && afk.pending == null) return send(409, { error: 'nothing_to_stop' });
      afk.running = false; afk.pending = null;
      return send(202, { executor: 'SERVER_AGENT' });
    }
    seen.push(`${req.method} ${req.url}`);
    if (req.url === '/api/account' && req.method === 'POST') {
      const { username } = JSON.parse(body);
      return loginStatus === 200 ? send(200, { account: { username }, registered: false }, { 'set-cookie': 'ro_session=tok123; Path=/; HttpOnly' })
        : send(loginStatus, { error: `bad login for ${username}` });
    }
    if (req.url === '/api/account' && req.method === 'DELETE') return send(200, { ok: true });
    if (req.headers.cookie !== 'ro_session=tok123') return send(401, { error: 'login' });
    if (req.url === '/api/session?view=entry') return send(200, { account: { username: 'echo', characterId: 150001 } });
    if (req.url === '/api/state?view=entry') {
      if (afk.pending != null && afk.pending-- <= 0) { afk.running = true; afk.pending = null; }
      return send(200, { automation: { running: afk.running, mode: afk.running ? 'FARM' : 'PERSISTENT_IDLE' }, character: { online: true } });
    }
    send(404, {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return { origin: `http://127.0.0.1:${server.address().port}`, seen, afk };
}
const FAST = { afkWaitMs: 300, pollMs: 5 };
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

test('login/AFK smoke on an idling TEST_PLAYER reads the loop, leaves it idling, logs out, and never prints the credentials', async (t) => {
  const user = 'fake_user_7Q', password = 'fake p@ss/word"9';
  const secrets = [user, password, encodeURIComponent(password)];
  const secretsFile = fakeSecrets(t, user, password);
  const d = await fakeDashboard(t, { running: true });
  const ok = await smokeLoginAfk({ origin: d.origin, secretsFile, ...FAST });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ok.afk_loop.running, true);
  assert.equal(ok.afk_loop.started_by_smoke, false);
  assert.deepEqual(ok.afk_restore, { action: 'none', status: 'PASS', running: true, note: 'LEFT_IDLING' });
  assert.equal(ok.logout, 200);
  assert.deepEqual(d.seen, ['POST /api/account', 'GET /api/session?view=entry', 'GET /api/state?view=entry', 'DELETE /api/account']);
  assert.equal(d.afk.running, true, 'still idling afterwards');
  const denied = await smokeLoginAfk({ origin: (await fakeDashboard(t, { loginStatus: 403 })).origin, secretsFile, ...FAST });
  assert.equal(denied.login.status, 'FAIL');
  assert.equal(denied.login.error, 'bad login for [REDACTED]', 'server echo of the username is redacted');
  assert.equal(denied.afk_restore, undefined, 'nothing started, nothing to restore');
  for (const r of [ok, denied]) for (const v of secrets) assert.equal(JSON.stringify(r).includes(v), false);
  assert.equal(redact(`u=${user} p=${encodeURIComponent(password)} j=${JSON.stringify(password)}`), 'u=[REDACTED] p=[REDACTED] j="[REDACTED]"');
  await assert.rejects(smokeLoginAfk({ origin: 'http://example.com', secretsFile }), /SMOKE_ORIGIN_REJECTED/);
  await assert.rejects(smokeLoginAfk({ origin: d.origin, secretsFile: path.join(path.dirname(secretsFile), 'none.env') }), /TEST_PLAYER_ENV_UNREADABLE/);
  // CLI stdout carries the smoke result and no credential, even when the server echoes one back.
  const cli = await cliSmoke((await fakeDashboard(t, { running: true })).origin, secretsFile);
  assert.equal(cli.code, 0, cli.out);
  assert.equal(JSON.parse(cli.out).ok, true);
  const deniedCli = await cliSmoke((await fakeDashboard(t, { loginStatus: 403 })).origin, secretsFile);
  assert.equal(deniedCli.code, 2);
  assert.match(deniedCli.out, /bad login for \[REDACTED\]/);
  for (const out of [cli.out, deniedCli.out]) for (const v of secrets) assert.equal(out.includes(v), false);
});

test('login/AFK smoke on a non-idling TEST_PLAYER starts AFK, sees the loop run, then stops it again', async (t) => {
  const secretsFile = fakeSecrets(t, 'fake_user_8R', 'fake-pass-8R');
  const d = await fakeDashboard(t, { running: false, startPolls: 2 });
  const r = await smokeLoginAfk({ origin: d.origin, secretsFile, ...FAST });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.afk_before, { running: false, mode: 'PERSISTENT_IDLE' });
  assert.equal(r.afk_loop.status, 'PASS');
  assert.equal(r.afk_loop.started_by_smoke, true);
  assert.equal(r.afk_restore.status, 'PASS');
  assert.equal(r.afk_restore.running, false);
  const posts = d.seen.filter((x) => x.startsWith('POST /api/automation'));
  assert.deepEqual(posts, ['POST /api/automation start', 'POST /api/automation stop']);
  assert.ok(d.seen.indexOf('POST /api/automation stop') < d.seen.indexOf('DELETE /api/account'), 'restored before logout');
  assert.equal(d.afk.running, false, 'back to not idling');
  // A stale ownership revision is retried once, as the Web client does.
  const stale = await fakeDashboard(t, { running: false, staleOnce: true });
  const rs = await smokeLoginAfk({ origin: stale.origin, secretsFile, ...FAST });
  assert.equal(rs.ok, true, JSON.stringify(rs));
  assert.equal(stale.afk.running, false);
});

test('login/AFK smoke restores the non-idling state even when the AFK check fails', async (t) => {
  const secretsFile = fakeSecrets(t, 'fake_user_9S', 'fake-pass-9S');
  // Start accepted but the loop never comes up: FAIL, and the stop is still sent.
  const stuck = await fakeDashboard(t, { running: false, startWorks: false });
  const r1 = await smokeLoginAfk({ origin: stuck.origin, secretsFile, ...FAST });
  assert.equal(r1.ok, false);
  assert.equal(r1.afk_loop.status, 'FAIL');
  assert.ok(stuck.seen.includes('POST /api/automation stop'));
  assert.equal(r1.afk_restore.status, 'PASS', 'loop confirmed off');
  assert.equal(stuck.afk.running, false);
  // Start rejected by the server: FAIL with the reason; nothing started, so no stop is sent and
  // restore only confirms the loop is still off.
  const rejected = await fakeDashboard(t, { running: false, startStatus: 400 });
  const r2 = await smokeLoginAfk({ origin: rejected.origin, secretsFile, ...FAST });
  assert.equal(r2.ok, false);
  assert.equal(r2.error, 'AFK_START_REJECTED');
  assert.deepEqual(r2.error_details, { http: 400, error: 'farm_map_not_farmable' });
  assert.equal(r2.afk_restore.status, 'PASS');
  assert.equal(r2.afk_restore.note, 'START_NOT_APPLIED');
  assert.equal(rejected.seen.includes('POST /api/automation stop'), false);
  assert.equal(rejected.afk.running, false);
  // The start response is lost after the server applied it: finally still stops the loop.
  const lost = await fakeDashboard(t, { running: false, startPolls: 0 });
  const dropStart = async (url, init) => {
    const res = await fetch(url, init);
    if (init.method === 'POST' && init.body?.includes('"start"')) throw Error('socket hang up');
    return res;
  };
  const r3 = await smokeLoginAfk({ origin: lost.origin, secretsFile, fetchImpl: dropStart, ...FAST });
  assert.equal(r3.ok, false);
  assert.equal(r3.error, 'socket hang up');
  assert.equal(r3.afk_restore.status, 'PASS');
  assert.equal(lost.afk.running, false, 'loop the smoke turned on is off again');
  assert.equal(r3.logout, 200);
});

test('AFK start refused with 409 / ownership_conflict fails as SMOKE_BLOCKED_TEST_ACCOUNT naming the cause and rolls the deploy back', async (t) => {
  const secretsFile = fakeSecrets(t, 'fake_user_0B', 'fake-pass-0B');
  for (const [status, error] of [[409, 'ownership_conflict'], [409, 'active_openkore'], [403, 'ownership_conflict']]) {
    const d = await fakeDashboard(t, { running: false, startStatus: status, startError: error });
    const r = await smokeLoginAfk({ origin: d.origin, secretsFile, ...FAST });
    assert.equal(r.ok, false);
    assert.equal(r.error, 'SMOKE_BLOCKED_TEST_ACCOUNT');
    assert.deepEqual(r.error_details, { http: status, error, cause: SMOKE_BLOCKED_CAUSE });
    assert.match(r.error_message, /ownership conflict/);
    assert.match(r.error_message, /admin claim/);
    assert.deepEqual(d.seen.filter((x) => x.startsWith('POST /api/automation')), ['POST /api/automation start'], 'no stop sent');
    assert.equal(d.seen.some((x) => x.includes('/api/admin/')), false, 'never calls the admin claim');
    assert.equal(r.afk_restore.status, 'PASS');
    assert.equal(r.logout, 200);
  }
  // As the deploy's verify step it is an ordinary failure: the item is rolled back.
  const f = fixture(t, { 'ops/ro-stack/dashboard/shop.css': '.shop{color:blue}\n' });
  const d = await fakeDashboard(t, { running: false, startStatus: 409, startError: 'ownership_conflict' });
  const verify = async () => { const smoke = await smokeLoginAfk({ origin: d.origin, secretsFile, ...FAST }); return { ok: smoke.ok, smoke }; };
  const out = await deploy({ repo: f.repo, target: f.target, files: ['ops/ro-stack/dashboard/shop.css'], hooks: { verify } });
  assert.equal(out.status, 'FAILED_ROLLBACK_PENDING', 'the rollback smoke is blocked again');
  assert.equal(out.error, 'VERIFY_FAILED');
  assert.equal(read(f.target, 'ops/ro-stack/dashboard/shop.css'), BASE['ops/ro-stack/dashboard/shop.css']);
  const receipt = JSON.parse(read(f.target, `${STATE_DIR}/${out.id}/receipt.json`));
  assert.equal(receipt.error_details.smoke.error, 'SMOKE_BLOCKED_TEST_ACCOUNT');
});

test('test-player.env accepts only RO_TEST_PLAYER_USERNAME and RO_TEST_PLAYER_PASSWORD', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'single-item-keys-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let n = 0;
  const env = (text) => { const f = path.join(dir, `${n++}.env`); fs.writeFileSync(f, text); return f; };
  assert.deepEqual(readTestPlayer(env('RO_TEST_PLAYER_USERNAME=u1\nRO_TEST_PLAYER_PASSWORD=p1\n')), { user: 'u1', password: 'p1' });
  for (const text of ['TEST_PLAYER_USERNAME=u\nTEST_PLAYER_PASSWORD=p\n', 'USERNAME=u\nPASSWORD=p\n', 'RO_TEST_PLAYER_USERNAME=u\nPASSWORD=p\n'])
    assert.throws(() => readTestPlayer(env(text)), /TEST_PLAYER_CREDENTIALS_MISSING/);
});

test('config reload restarts map-server via preflight + restart and judges success by readiness, not exit code', async (t) => {
  const runs = [];
  const runner = (exits) => (argv) => { runs.push(argv); return { exit: exits[argv[argv.indexOf('-Action') + 1]] ?? 0, out: '' }; };
  const ready = (seq) => { let i = 0; return async () => seq[Math.min(i++, seq.length - 1)]; };
  const opts = { script: 'X:/stub/restart-map.ps1', waitMs: 200, pollMs: 1, sleep: async () => {}, now: () => Date.UTC(2026, 9, 14, 11, 30) };
  // Restart exits non-zero (known log-sharing error) but map-server comes back with its online count: success.
  const ok = await mapRestartHook({ ...opts, runCmd: runner({ restart: 1 }),
    mapReady: ready([{ ready: true, online: 3 }, { ready: false, online: 0 }, { ready: true, online: 2 }, { ready: true, online: 3 }]) })({ scope: 'battle_conf', files: ['conf/battle/exp.conf'] });
  assert.equal(ok.restart_exit, 1);
  assert.equal(ok.exit_code_trusted, false);
  assert.deepEqual([ok.online_before, ok.online_after], [3, 3]);
  assert.equal(ok.evidence_name, 'single-item-20261014T193000-battle_conf');
  const head = ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'X:/stub/restart-map.ps1'];
  assert.deepEqual(runs, [[...head, '-Action', 'preflight'], [...head, '-Action', 'restart', '-EvidenceName', ok.evidence_name]]);
  // In a deploy the restart exit code and readiness land in the receipt.
  const fr = fixture(t, { 'conf/battle/exp.conf': 'base_exp_rate: 260\n' });
  const dr = await deploy({ repo: fr.repo, target: fr.target, files: ['conf/battle/exp.conf'], hooks: { verify: okVerify,
    reload: mapRestartHook({ ...opts, runCmd: runner({ restart: 1 }), mapReady: ready([{ ready: true, online: 2 }]) }) } });
  assert.equal(dr.status, 'DEPLOYED');
  assert.deepEqual(dr.receipt.action_results.map((x) => [x.kind, x.result.restart_exit, x.result.exit_code_trusted]), [['reload', 1, false]]);
  // Failed preflight: nothing restarts.
  runs.length = 0;
  await assert.rejects(mapRestartHook({ ...opts, runCmd: runner({ preflight: 2 }), mapReady: ready([{ ready: true, online: 1 }]) })({ scope: 'battle_conf', files: [] }), /MAP_RESTART_PREFLIGHT_FAILED/);
  assert.equal(runs.length, 1);
  // Exit 0 but the online count never recovers, or no readiness check at all: failure.
  await assert.rejects(mapRestartHook({ ...opts, runCmd: runner({}), mapReady: ready([{ ready: true, online: 5 }, { ready: true, online: 4 }]) })({ scope: 'battle_conf', files: [] }), /MAP_NOT_READY/);
  await assert.rejects(mapRestartHook({ ...opts, runCmd: runner({}) })({ scope: 'battle_conf', files: [] }), /MAP_READY_HOOK_REQUIRED/);
  // In a deploy, a map-server that never comes back rolls the config back.
  const f = fixture(t, { 'conf/battle/exp.conf': 'base_exp_rate: 250\n' });
  const reload = mapRestartHook({ ...opts, runCmd: runner({}), mapReady: ready([{ ready: true, online: 1 }, { ready: false, online: 0 }]) });
  const out = await deploy({ repo: f.repo, target: f.target, files: ['conf/battle/exp.conf'], hooks: { reload, verify: okVerify } });
  assert.equal(out.status, 'FAILED_ROLLBACK_PENDING', 'map-server stays down during the rollback');
  assert.equal(out.error, 'MAP_NOT_READY');
  assert.equal(read(f.target, 'conf/battle/exp.conf'), BASE['conf/battle/exp.conf']);
});

test('MariaDB backup template dumps only the item tables to the backups dir and restores from it, password only via MYSQL_PWD', async (t) => {
  const f = fixture(t, { 'sql-files/upgrades/b.sql': 'CREATE TABLE IF NOT EXISTS t2 (id INT);\n' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'single-item-db-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const stub = path.join(dir, 'db.mjs'), log = path.join(dir, 'db.jsonl');
  fs.writeFileSync(stub, `import fs from 'node:fs';
const [tool, ...args] = process.argv.slice(2);
const input = tool === 'client' ? fs.readFileSync(0, 'utf8') : '';
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ tool, args, pwd: process.env.MYSQL_PWD === 'fake-db-pw', input }) + '\\n');
if (tool === 'dump') process.stdout.write('-- dump of ' + args.slice(-2).join(',') + '\\n');
`);
  const now = () => Date.UTC(2026, 9, 14, 11, 31, 5);
  const db = (target) => mariadbBackupHooks({ target, dumpCmd: [process.execPath, stub, 'dump'], clientCmd: [process.execPath, stub, 'client'], password: 'fake-db-pw', now });
  const calls = () => fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const r = recorder();
  const hooks = { ...r.hooks, ...db(f.target) };
  const out = await deploy({ repo: f.repo, target: f.target, files: ['sql-files/upgrades/b.sql'], tables: ['char_reg_num', 'inventory'], item: 'G8L-216-demo', hooks });
  assert.equal(out.status, 'DEPLOYED', JSON.stringify(out.plan?.blocks ?? out.error));
  assert.equal(out.receipt.backup.path, path.join(f.target, ...BACKUP_DIR.split('/'), 'G8L-216-demo-20261014193105.sql'));
  assert.deepEqual(out.receipt.backup.tables, ['char_reg_num', 'inventory']);
  const conn = ['--ssl=OFF', '--protocol=tcp', '-h', '127.0.0.1', '-P', '3307', '-u', 'root'];
  assert.deepEqual(calls()[0], { tool: 'dump', args: [...conn, '--single-transaction', 'ragnarok', 'char_reg_num', 'inventory'], pwd: true, input: '' });
  const rb = await rollback({ target: f.target, hooks });
  assert.equal(rb.data, 'RESTORED');
  assert.deepEqual(calls().at(-1), { tool: 'client', args: [...conn, 'ragnarok'], pwd: true, input: '-- dump of char_reg_num,inventory\n' });
  assert.equal(fs.readFileSync(log, 'utf8').includes('fake-db-pw'), false, 'password never on argv');
  assert.equal(JSON.stringify(out).includes('fake-db-pw'), false);
  // No declared tables: the backup fails and nothing is written. An invalid table name blocks the plan.
  const f2 = fixture(t, { 'sql-files/upgrades/b.sql': 'CREATE TABLE IF NOT EXISTS t2 (id INT);\n' });
  const none = await deploy({ repo: f2.repo, target: f2.target, files: ['sql-files/upgrades/b.sql'], hooks: { ...r.hooks, ...db(f2.target) } });
  assert.equal(none.status, 'FAILED_BEFORE_WRITE');
  assert.equal(none.receipt.backup_error, 'DATA_TABLES_REQUIRED');
  assert.equal(fs.existsSync(path.join(f2.target, 'sql-files/upgrades/b.sql')), false);
  const badName = planDeploy({ repo: f2.repo, target: f2.target, files: ['sql-files/upgrades/b.sql'], tables: ['inventory; DROP'], hooks });
  assert.ok(codes(badName).includes('TABLE_NAME_INVALID'));
});

test('two workers with the same deploy ID each claim their own state dir and keep their own previous version', async (t) => {
  const f = fixture(t, { 'ops/ro-stack/lib.mjs': 'export const a = 4;\n' });
  const r = recorder(), now = () => 0, opts = { repo: f.repo, target: f.target, files: ['ops/ro-stack/lib.mjs'], hooks: r.hooks, now };
  const first = await deploy(opts);
  assert.equal(first.status, 'DEPLOYED');
  // Worker 2 checked for the ID before worker 1 created it: an existence check alone sees it as free.
  const claimed = path.resolve(f.target, ...STATE_DIR.split('/'), first.id), exists = fs.existsSync;
  fs.existsSync = (p) => (path.resolve(String(p)) === claimed ? false : exists(p));
  let second;
  try { second = await deploy(opts); } finally { fs.existsSync = exists; }
  assert.equal(second.status, 'DEPLOYED');
  assert.notEqual(second.id, first.id, 'the ID is claimed atomically');
  assert.equal(read(f.target, `${STATE_DIR}/${first.id}/prev/ops/ro-stack/lib.mjs`), BASE['ops/ro-stack/lib.mjs'], 'worker 1 previous version is not overwritten');
  await rollback({ target: f.target, id: first.id, hooks: r.hooks });
  assert.equal(read(f.target, 'ops/ro-stack/lib.mjs'), BASE['ops/ro-stack/lib.mjs']);
});

test('rollback refuses before any write when a stored previous version or the data backup does not match the receipt', async (t) => {
  const f = fixture(t, { 'ops/ro-stack/dashboard/shop.css': '.shop{color:blue}\n', 'ops/ro-stack/dashboard/index.html': '<link href="/shop.css">\n' });
  const r = recorder();
  const out = await deploy({ repo: f.repo, target: f.target, files: ['ops/ro-stack/dashboard/shop.css', 'ops/ro-stack/dashboard/index.html'], hooks: r.hooks });
  assert.equal(out.status, 'DEPLOYED');
  const prev = path.join(f.target, ...STATE_DIR.split('/'), out.id, 'prev', 'ops', 'ro-stack', 'dashboard', 'index.html');
  fs.rmSync(prev);
  await assert.rejects(rollback({ target: f.target, id: out.id, hooks: r.hooks }), /ROLLBACK_COPY_MISSING/);
  assert.equal(read(f.target, 'ops/ro-stack/dashboard/shop.css'), '.shop{color:blue}\n', 'no file restored before the check');
  fs.writeFileSync(prev, BASE['ops/ro-stack/dashboard/index.html'] + ' ');
  await assert.rejects(rollback({ target: f.target, id: out.id, hooks: r.hooks }), /ROLLBACK_COPY_CORRUPT/);
  assert.equal(read(f.target, 'ops/ro-stack/dashboard/shop.css'), '.shop{color:blue}\n');

  const f2 = fixture(t, { 'sql-files/upgrades/b.sql': 'CREATE TABLE IF NOT EXISTS t2 (id INT);\n' });
  const r2 = recorder();
  const data = await deploy({ repo: f2.repo, target: f2.target, files: ['sql-files/upgrades/b.sql'], hooks: r2.hooks });
  assert.equal(data.status, 'DEPLOYED');
  fs.writeFileSync(data.receipt.backup.path, 'DUMP');
  await assert.rejects(rollback({ target: f2.target, id: data.id, hooks: r2.hooks }), /BACKUP_CORRUPT/);
  assert.equal(r2.names().includes('restoreData'), false, 'a backup that differs from the receipt is never restored');
  assert.equal(fs.existsSync(path.join(f2.target, 'sql-files/upgrades/b.sql')), true, 'nothing written');
  fs.rmSync(data.receipt.backup.path);
  await assert.rejects(rollback({ target: f2.target, id: data.id, hooks: r2.hooks }), /BACKUP_CORRUPT/);
});

test('deploy and rollback stay inside the target: junction escapes block, multi-segment or ../ IDs are refused', async (t) => {
  const f = fixture(t, { 'ops/ro-stack/dashboard/shop.css': '.shop{color:blue}\n' });
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'single-item-outside-'));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  const dash = path.join(f.target, 'ops', 'ro-stack', 'dashboard');
  fs.cpSync(dash, outside, { recursive: true });
  fs.rmSync(dash, { recursive: true });
  fs.symlinkSync(outside, dash, 'junction');
  const r = recorder();
  const out = await deploy({ repo: f.repo, target: f.target, files: ['ops/ro-stack/dashboard/shop.css'], hooks: r.hooks });
  assert.equal(out.status, 'BLOCKED');
  assert.deepEqual(out.plan.blocks.filter((b) => b.code === 'PATH_OUTSIDE_TARGET'), [{ code: 'PATH_OUTSIDE_TARGET', file: 'ops/ro-stack/dashboard/shop.css' }]);
  assert.equal(fs.readFileSync(path.join(outside, 'shop.css'), 'utf8'), BASE['ops/ro-stack/dashboard/shop.css'], 'nothing written outside the target');

  const f2 = fixture(t, { 'ops/ro-stack/dashboard/shop.css': '.shop{color:blue}\n' });
  const ok = await deploy({ repo: f2.repo, target: f2.target, files: ['ops/ro-stack/dashboard/shop.css'], hooks: r.hooks });
  assert.equal(ok.status, 'DEPLOYED');
  // A receipt planted outside STATE_DIR must not be reachable through the ID.
  const evil = path.join(f2.target, '.local', 'evil');
  fs.mkdirSync(evil, { recursive: true });
  fs.cpSync(path.join(f2.target, ...STATE_DIR.split('/'), ok.id), evil, { recursive: true });
  for (const id of ['../evil', `${ok.id}/../../evil`, '..', 'a\\b'])
    await assert.rejects(rollback({ target: f2.target, id, hooks: r.hooks }), /ROLLBACK_ID_INVALID/, id);
  fs.writeFileSync(path.join(f2.target, ...STATE_DIR.split('/'), 'LAST'), '../evil\n');
  await assert.rejects(rollback({ target: f2.target, hooks: r.hooks }), /ROLLBACK_ID_INVALID/);
  assert.equal(read(f2.target, 'ops/ro-stack/dashboard/shop.css'), '.shop{color:blue}\n');
});

test('a rollback whose reload/restart fails or whose verification fails stays pending and can be retried', async (t) => {
  const f = fixture(t, { 'conf/battle/exp.conf': 'base_exp_rate: 200\n' });
  const r = recorder();
  const out = await deploy({ repo: f.repo, target: f.target, files: ['conf/battle/exp.conf'], hooks: r.hooks });
  assert.equal(out.status, 'DEPLOYED');
  const receipt = () => JSON.parse(read(f.target, `${STATE_DIR}/${out.id}/receipt.json`));
  const a = await rollback({ target: f.target, id: out.id, hooks: { ...r.hooks, reload: async () => { throw Error('MAP_NOT_READY'); } } });
  assert.equal(a.status, 'ROLLBACK_PENDING');
  assert.equal(receipt().status, 'ROLLBACK_PENDING');
  assert.equal(read(f.target, 'conf/battle/exp.conf'), BASE['conf/battle/exp.conf'], 'files are restored');
  const b = await rollback({ target: f.target, id: out.id, hooks: { ...r.hooks, verify: async () => ({ ok: false }) } });
  assert.equal(b.status, 'ROLLBACK_PENDING', 'verify.ok=false is not a completed rollback');
  const c = await rollback({ target: f.target, id: out.id, hooks: r.hooks });
  assert.equal(c.status, 'ROLLED_BACK');
  assert.equal(receipt().status, 'ROLLED_BACK');
  assert.equal((await rollback({ target: f.target, id: out.id, hooks: r.hooks })).status, 'ALREADY_ROLLED_BACK');
});

test('a failed deploy whose automatic rollback stays pending reports FAILED_ROLLBACK_PENDING', async (t) => {
  const f = fixture(t, { 'conf/battle/exp.conf': 'base_exp_rate: 200\n' });
  const r = recorder();
  let n = 0;
  r.hooks.verify = async () => ({ ok: false });
  r.hooks.reload = async () => { if (++n > 1) throw Error('MAP_NOT_READY'); };
  const out = await deploy({ repo: f.repo, target: f.target, files: ['conf/battle/exp.conf'], hooks: r.hooks });
  assert.equal(out.status, 'FAILED_ROLLBACK_PENDING');
  assert.equal(out.rollback.status, 'ROLLBACK_PENDING');
  const receipt = JSON.parse(read(f.target, `${STATE_DIR}/${out.id}/receipt.json`));
  assert.equal(receipt.status, 'ROLLBACK_PENDING', 'the receipt stays retryable');
  assert.equal(receipt.deploy_result, 'FAILED_ROLLBACK_PENDING');
});

test('a player-data restore that throws during the automatic rollback reports FAILED_ROLLBACK_PENDING and a retry restores it', async (t) => {
  const f = fixture(t, { 'sql-files/upgrades/b.sql': 'CREATE TABLE IF NOT EXISTS t2 (id INT);\n' });
  const r = recorder({ verify: async () => ({ ok: false }), restoreData: async () => { throw Error('RESTORE_COMMAND_FAILED'); } });
  const out = await deploy({ repo: f.repo, target: f.target, files: ['sql-files/upgrades/b.sql'], hooks: r.hooks });
  assert.equal(out.status, 'FAILED_ROLLBACK_PENDING');
  assert.equal(out.rollback.status, 'ROLLBACK_PENDING');
  const receipt = () => JSON.parse(read(f.target, `${STATE_DIR}/${out.id}/receipt.json`));
  const saved = receipt();
  assert.equal(saved.status, 'ROLLBACK_PENDING');
  assert.equal(saved.deploy_result, 'FAILED_ROLLBACK_PENDING');
  assert.equal(saved.error, 'VERIFY_FAILED');
  assert.equal(saved.rollback.data, 'RESTORE_FAILED');
  assert.equal(saved.rollback.data_error.error, 'RESTORE_COMMAND_FAILED');
  assert.equal(saved.rollback.attempts, 1);
  assert.match(saved.rollback.retry, new RegExp(`rollback --target .* --id ${out.id} --execute true$`));
  let restores = 0;
  const retry = await rollback({ target: f.target, id: out.id, hooks: { ...r.hooks, verify: async () => ({ ok: true }), restoreData: async () => { restores++; } } });
  assert.equal(retry.status, 'ROLLED_BACK');
  assert.equal(retry.data, 'RESTORED');
  assert.equal(restores, 1);
  assert.equal(receipt().rollback.attempts, 2);
  assert.equal(receipt().status, 'ROLLED_BACK');
});

test('a ROLLED_BACK_DATA_PENDING rollback is retried and restores the player-data backup', async (t) => {
  const f = fixture(t, { 'sql-files/upgrades/b.sql': 'CREATE TABLE IF NOT EXISTS t2 (id INT);\n' });
  const r = recorder();
  const out = await deploy({ repo: f.repo, target: f.target, files: ['sql-files/upgrades/b.sql'], hooks: r.hooks });
  assert.equal(out.status, 'DEPLOYED');
  const { restoreData, ...noRestore } = r.hooks;
  assert.equal((await rollback({ target: f.target, id: out.id, hooks: noRestore })).status, 'ROLLED_BACK_DATA_PENDING');
  assert.equal(r.names().includes('restoreData'), false);
  const retry = await rollback({ target: f.target, id: out.id, hooks: r.hooks });
  assert.equal(retry.status, 'ROLLED_BACK');
  assert.equal(retry.data, 'RESTORED');
  assert.equal(r.names().filter((n) => n === 'restoreData').length, 1);
  assert.equal((await rollback({ target: f.target, id: out.id, hooks: r.hooks })).status, 'ALREADY_ROLLED_BACK');
});

test('a module the live target still imports is backend (restart), even when the source commit dropped that import', (t) => {
  const f = fixture(t, { 'ops/ro-stack/dashboard.mjs': BASE['ops/ro-stack/dashboard.mjs'].replace("import {a} from './lib.mjs';\n", ''),
    'ops/ro-stack/lib.mjs': 'export const a = 5;\n' });
  const p = planDeploy({ repo: f.repo, target: f.target, files: ['ops/ro-stack/lib.mjs'], hooks: recorder().hooks });
  assert.equal(p.status, 'PASS', JSON.stringify(p.blocks));
  assert.deepEqual(p.tiers, ['backend']);
  assert.deepEqual(p.actions, [{ kind: 'restart', service: 'dashboard' }]);
});

test('removing an export the live target still imports blocks, even when the source commit dropped that importer', (t) => {
  const f = fixture(t, { 'ops/ro-stack/dashboard.mjs': BASE['ops/ro-stack/dashboard.mjs'].replace("import {a} from './lib.mjs';\n", ''),
    'ops/ro-stack/lib.mjs': 'export const renamed = 1;\n' });
  const p = planDeploy({ repo: f.repo, target: f.target, files: ['ops/ro-stack/lib.mjs'], hooks: recorder().hooks });
  assert.deepEqual(p.blocks, [{ code: 'IMPORTER_BREAKS', file: 'ops/ro-stack/lib.mjs', importer: 'ops/ro-stack/dashboard.mjs', names: ['a'] }]);
});

test('/ro/ asset references resolve like the Dashboard static handler (publicRoot + pathname.slice(1))', (t) => {
  const f = fixture(t, { 'public/ro/img/a.png': 'png', 'ops/ro-stack/dashboard/index.html': BASE['ops/ro-stack/dashboard/index.html'] + '<img src="/ro/img/a.png">\n' });
  writeTree(f.target, { 'public/ro/img/a.png': 'png' });
  const p = planDeploy({ repo: f.repo, target: f.target, files: ['ops/ro-stack/dashboard/index.html'], hooks: recorder().hooks });
  assert.equal(p.status, 'PASS', JSON.stringify(p.blocks));
  fs.rmSync(path.join(f.target, 'public', 'ro', 'img', 'a.png'));
  const missing = planDeploy({ repo: f.repo, target: f.target, files: ['ops/ro-stack/dashboard/index.html'], hooks: recorder().hooks });
  assert.deepEqual(missing.blocks, [{ code: 'CO_DEPLOY_REQUIRED', file: 'ops/ro-stack/dashboard/index.html', needs: 'public/ro/img/a.png', reason: 'MISSING_IN_TARGET' }]);
});
