// Real target hooks of the single-item deploy (G8L-216), selected by --production true.
// Every default lives in the repo and is env-overridable; no path outside the repo/target is
// hardcoded except the MariaDB install root that ro-stack.ps1 Find-MariaDbClient also uses.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fail, redact, addSecret, twTime } from './source.mjs';

const RO_STACK = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const DEFAULTS = Object.freeze({
  mapRestartScript: path.join(RO_STACK, 'restart-map.ps1'),
  serviceStatusScript: path.join(RO_STACK, 'deploy', 'service-status.ps1'),
  mariadbRoot: 'C:/Program Files',
  dbPort: '3307', dbName: 'ragnarok', dbUser: 'rathena_local',
  webOrigin: 'http://127.0.0.1:8788',
});
export function settings(env = process.env) {
  return {
    mapRestartScript: env.DEPLOY_MAP_RESTART_SCRIPT || DEFAULTS.mapRestartScript,
    serviceStatusScript: env.DEPLOY_SERVICE_STATUS_SCRIPT || DEFAULTS.serviceStatusScript,
    mariadbBin: env.DEPLOY_MARIADB_BIN || null,
    dbPort: env.DEPLOY_DB_PORT || DEFAULTS.dbPort, dbName: env.DEPLOY_DB_NAME || DEFAULTS.dbName,
    webOrigin: env.DEPLOY_WEB_ORIGIN || DEFAULTS.webOrigin,
  };
}

// Same lookup as ro-stack.ps1 Find-MariaDbClient: highest "MariaDB *" under Program Files.
export function findMariaDbBin(root = DEFAULTS.mariadbRoot) {
  const dirs = fs.existsSync(root) ? fs.readdirSync(root).filter((d) => d.startsWith('MariaDB ')).sort().reverse() : [];
  const hit = dirs.map((d) => path.join(root, d, 'bin')).find((b) => fs.existsSync(path.join(b, 'mariadb.exe')));
  if (!hit) throw fail('MARIADB_CLIENT_NOT_FOUND');
  return hit;
}

// Credentials through the existing mechanisms only: RO_DB_ROOT_PASSWORD (root, as Invoke-MariaDb)
// or the stack's .local/ro-stack/secrets.json databasePassword (DatabaseUser, as ro-stack.ps1 status).
// The value goes only into the child's MYSQL_PWD and is registered for redaction.
function dbCredentials(target, env) {
  if (env.RO_DB_ROOT_PASSWORD) { addSecret(env.RO_DB_ROOT_PASSWORD); return { user: 'root', password: env.RO_DB_ROOT_PASSWORD }; }
  let s;
  try { s = JSON.parse(fs.readFileSync(path.join(target, '.local', 'ro-stack', 'secrets.json'), 'utf8')); } catch { throw fail('DB_CREDENTIALS_UNAVAILABLE'); }
  if (!s?.databasePassword) throw fail('DB_CREDENTIALS_UNAVAILABLE');
  addSecret(s.databasePassword);
  return { user: DEFAULTS.dbUser, password: s.databasePassword };
}

export function mariadbHooks({ target, env = process.env, cfg = settings(env), run = spawnSync }) {
  let cred = null;
  const exe = (name) => path.join(cfg.mariadbBin ?? findMariaDbBin(), process.platform === 'win32' ? `${name}.exe` : name);
  const call = (code, tool, args, { input, output } = {}) => {
    cred ??= dbCredentials(target, env);
    const conn = ['--ssl=OFF', '--protocol=tcp', '-h', '127.0.0.1', '-P', String(cfg.dbPort), '-u', cred.user];
    const fdIn = input ? fs.openSync(input, 'r') : 'pipe', fdOut = output ? fs.openSync(output, 'w') : 'pipe';
    try {
      const r = run(exe(tool), [...conn, ...args], { stdio: [fdIn, fdOut, 'pipe'], env: { ...process.env, MYSQL_PWD: cred.password }, windowsHide: true, timeout: 1800000, encoding: 'utf8' });
      if (r.error || r.status !== 0) throw fail(code, { exit: r.status, out: redact(String(r.stderr ?? '').trim().slice(-300)) });
      return String(r.stdout ?? '');
    } finally { if (input) fs.closeSync(fdIn); if (output) fs.closeSync(fdOut); }
  };
  return {
    async showTables() { return call('SHOW_TABLES_FAILED', 'mariadb', ['-N', cfg.dbName, '-e', 'SHOW TABLES']).split(/\r?\n/).map((l) => l.trim()).filter(Boolean); },
    async dumpTables({ tables, out }) { call('DUMP_FAILED', 'mariadb-dump', ['--single-transaction', cfg.dbName, ...tables], { output: out }); return { path: out }; },
    async applySql({ file }) { call('SQL_APPLY_FAILED', 'mariadb', [cfg.dbName], { input: file }); },
    async restoreDump({ file }) { call('RESTORE_FAILED', 'mariadb', [cfg.dbName], { input: file }); },
  };
}

const lastJson = (out) => { try { return JSON.parse(String(out).trim().split(/\r?\n/).filter((l) => l.trim().startsWith('{')).at(-1) ?? 'null'); } catch { return null; } };
const ps = (run, file, args, timeout) => {
  const r = run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file, ...args], { encoding: 'utf8', windowsHide: true, timeout });
  return { exit: r.error ? null : r.status, out: String(r.stdout ?? ''), err: redact(String(r.stderr ?? '').trim().slice(-300)) };
};

// Live services: rAthena via service-status.ps1, Dashboard/Web via one HTTP request.
export function serviceHooks({ target, env = process.env, cfg = settings(env), run = spawnSync, fetchImpl = fetch }) {
  return {
    async services() {
      const s = ps(run, cfg.serviceStatusScript, [], 60000), j = lastJson(s.out) ?? {};
      let dashboard = false;
      try { const r = await fetchImpl(cfg.webOrigin + '/', { redirect: 'manual', signal: AbortSignal.timeout(10000) }); dashboard = r.status >= 200 && r.status < 400; } catch { /* offline */ }
      return { login: j.login === true, char: j.char === true, map: j.map === true, char_connected: j.char_connected === true, dashboard, db: null };
    },
    async restart({ service }) {
      if (service === 'dashboard') {
        const script = path.join(target, 'ops', 'ro-stack', 'dashboard-service.ps1');
        for (const a of ['stop', 'start']) { const r = ps(run, script, [a], 180000); if (r.exit !== 0) throw fail('DASHBOARD_RESTART_FAILED', { step: a, exit: r.exit, err: r.err }); }
        return { service };
      }
      if (service === 'map') {
        // restart-map.ps1 (G8L-217) waits for its own readiness: new PID listening and logged on to char-server.
        const evidence = `single-item-${twTime().replace(/[-:]/g, '').slice(0, 15)}`;
        const pre = ps(run, cfg.mapRestartScript, ['-Action', 'preflight'], 120000);
        if (pre.exit !== 0) throw fail('MAP_RESTART_PREFLIGHT_FAILED', { exit: pre.exit, err: pre.err });
        const r = ps(run, cfg.mapRestartScript, ['-Action', 'restart', '-EvidenceName', evidence], 900000), j = lastJson(r.out);
        if (r.exit !== 0 || j?.ready !== true || j?.char_connected !== true) throw fail('MAP_RESTART_FAILED', { exit: r.exit, err: r.err, ready: j?.ready ?? null });
        return { service, evidence, new_map_pid: j.new_map_pid ?? null };
      }
      throw fail('UNKNOWN_SERVICE', { service });
    },
  };
}

export function productionHooks(target, env = process.env) {
  const cfg = settings(env);
  return { ...mariadbHooks({ target, env, cfg }), ...serviceHooks({ target, env, cfg }) };
}
