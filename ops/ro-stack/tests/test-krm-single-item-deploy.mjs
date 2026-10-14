// G8L-216 single-item tiered deploy. Named test-krm-* so the CI KRM glob runs it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { planDeploy, deploy, rollback, classify, STATE_DIR } from '../single-item-deploy.mjs';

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
