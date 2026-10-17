#!/usr/bin/env node
// PROJECT_SCHEMA_RESTORE_V1 (Linear G8L-76).
// Proves that every Ghost Island project table in the Production structure
// reference can be rebuilt from Git sources alone.
//
//   node scripts/test-project-schema-reproducible.mjs            static source check
//   node scripts/test-project-schema-reproducible.mjs --apply    also apply to an
//        isolated MariaDB and compare columns / indexes / engines with the reference
//
// --apply options: --host 127.0.0.1 --port 3308 --user root
//   --mariadb-bin "C:\Program Files\MariaDB 12.3\bin" --native-root <rathena repo>
//   password from env PROJECT_SCHEMA_TEST_DB_PASSWORD.
// Production ports are refused. Scratch databases are random, created and dropped.
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'ops/ro-stack/sql/project-schema-sources.json'), 'utf8'));
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const apply = args.includes('--apply');
const nativeRoot = opt('native-root', 'C:\\Users\\Administrator\\source\\ghost-island-rathena');
let failures = 0;
const check = (ok, label, detail = '') => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (detail ? ' :: ' + detail : ''));
  if (!ok) failures++;
};

export function createdTables(sqlText) {
  return [...sqlText.matchAll(/CREATE TABLE(?:\s+IF NOT EXISTS)?\s+`?([A-Za-z0-9_]+)`?/gi)].map((m) => m[1]);
}

export function dashboardDdl(source) {
  const out = [];
  for (const m of source.matchAll(/await sql\(`((?:CREATE TABLE IF NOT EXISTS|ALTER TABLE)\s[\s\S]*?)`\);/g)) {
    const stmt = m[1];
    if (stmt.includes('$' + '{')) continue;
    if (/^ALTER TABLE\s+\\?`char\\?`/i.test(stmt)) continue;
    out.push(stmt.replace(/\\`/g, '`'));
  }
  return out;
}

function webMigrationFiles() {
  const dir = join(root, manifest.webMigrations.directory);
  const re = new RegExp(manifest.webMigrations.pattern);
  return readdirSync(dir).filter((f) => re.test(f)).sort().map((f) => ({ name: f, text: readFileSync(join(dir, f), 'utf8') }));
}

function nativeFiles() {
  return manifest.native.files.map((f) => {
    const r = spawnSync('git', ['-C', nativeRoot, 'show', manifest.native.ref + ':' + f], { encoding: 'utf8' });
    return { name: 'native:' + f, text: r.status === 0 ? r.stdout : null };
  });
}

// ---------- static checks ----------
const reference = readFileSync(join(root, manifest.reference.path), 'utf8');
const refTables = createdTables(reference);
check(refTables.length > 0, 'reference has tables', String(refTables.length));
check(!/\bINSERT\s+INTO\b|\bDEFINER\s*=|CREATE\s+(?:TRIGGER|VIEW)/i.test(reference), 'reference is structure only');

const web = webMigrationFiles();
const numbers = web.map((f) => Number(f.name.slice(0, 3)));
const gaps = [];
for (let n = 1; n <= Math.max(...numbers); n++) if (!numbers.includes(n)) gaps.push(String(n).padStart(3, '0'));
check(gaps.length === 0, 'web migration numbering contiguous', gaps.length ? 'missing ' + gaps.join(',') : web.map((f) => f.name.slice(0, 3)).join(','));

const dashText = readFileSync(join(root, manifest.dashboardDdl.path), 'utf8');
const dash = dashboardDdl(dashText);
check(dash.length > 0, 'dashboard DDL extracted', String(dash.length) + ' statements');

const natives = nativeFiles();
for (const f of natives) check(f.text !== null, 'native source readable at ' + manifest.native.ref.slice(0, 7), f.name);

const sourced = new Set([
  ...web.flatMap((f) => createdTables(f.text)),
  ...dash.flatMap((s) => createdTables(s)),
  ...natives.flatMap((f) => (f.text ? createdTables(f.text) : [])),
]);
const unsourced = refTables.filter((t) => !sourced.has(t));
check(unsourced.length === 0, 'every reference table has a Git CREATE source', unsourced.join(' '));

// ---------- apply + compare ----------
if (apply) {
  const port = Number(opt('port', '3308'));
  if (manifest.forbiddenPorts.includes(port)) {
    check(false, 'isolation', 'port ' + port + ' is a Production port');
  } else {
    const bin = opt('mariadb-bin', 'C:\\Program Files\\MariaDB 12.3\\bin');
    const password = process.env.PROJECT_SCHEMA_TEST_DB_PASSWORD ?? '';
    const base = ['--protocol=TCP', '--host=' + opt('host', '127.0.0.1'), '--port=' + port, '--user=' + opt('user', 'root'), '--skip-ssl', '--batch', '--skip-column-names'];
    const run = (sql, db) => {
      const r = spawnSync(join(bin, 'mariadb.exe'), db ? [...base, db] : base, { input: sql, encoding: 'utf8', env: { ...process.env, MYSQL_PWD: password } });
      return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
    };
    const tag = randomBytes(4).toString('hex');
    const repro = 'schema_repro_' + tag, ref = 'schema_ref_' + tag;
    const create = run('CREATE DATABASE ' + repro + ' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; CREATE DATABASE ' + ref + ' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;');
    check(create.ok, 'scratch databases created', create.err);
    try {
      if (create.ok) {
        const r0 = run(reference, ref);
        check(r0.ok, 'reference loaded', r0.err);
        for (const f of web) { const r = run(f.text, repro); check(r.ok, 'apply ' + f.name, r.err); }
        dash.forEach((s, i) => { const r = run(s + ';', repro); check(r.ok, 'apply dashboard DDL #' + (i + 1), r.err); });
        for (const f of natives) if (f.text) { const r = run(f.text, repro); check(r.ok, 'apply ' + f.name, r.err); }
        const queries = {
          TABLE: "SELECT TABLE_NAME,ENGINE,TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA='%s' ORDER BY 1",
          COLUMN: "SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,IFNULL(COLUMN_DEFAULT,'<null>'),EXTRA,IFNULL(COLLATION_NAME,'') FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='%s' ORDER BY 1,2",
          INDEX: "SELECT TABLE_NAME,INDEX_NAME,NON_UNIQUE,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='%s' GROUP BY 1,2,3 ORDER BY 1,2",
        };
        for (const [kind, q] of Object.entries(queries)) {
          const a = new Set(run(q.replace('%s', ref)).out.split(/\r?\n/).filter(Boolean));
          const b = new Set(run(q.replace('%s', repro)).out.split(/\r?\n/).filter(Boolean));
          const drift = (x) => (manifest.knownDrift ?? []).some((d) => d.kind === kind &&
            x.split('\t')[0] === d.table && d.columns.includes(x.split('\t')[1]));
          const onlyRef = [...a].filter((x) => !b.has(x) && !drift(x)), onlyGit = [...b].filter((x) => !a.has(x) && !drift(x));
          const tolerated = [...a, ...b].filter((x) => drift(x) && !(a.has(x) && b.has(x)));
          if (tolerated.length) console.log('KNOWN_DRIFT ' + kind + ' :: ' + tolerated.length + ' rows (see project-schema-sources.json knownDrift)');
          check(onlyRef.length === 0 && onlyGit.length === 0, kind + ' match (' + a.size + ' reference rows)',
            [...onlyRef.map((x) => 'PRODUCTION_ONLY ' + x), ...onlyGit.map((x) => 'GIT_ONLY ' + x)].join(' | '));
        }
        // Production safety: every web migration is a no-op on a Production-shaped database.
        // Rows listed as pendingProduction drift (not yet deployed to Production) legitimately appear on re-apply.
        const pending = (kind, x) => (manifest.knownDrift ?? []).some((d) => d.pendingProduction && d.kind === kind &&
          x.split('\t')[0] === d.table && d.columns.includes(x.split('\t')[1]));
        const shape = () => Object.entries(queries).map(([kind, q]) =>
          run(q.replace('%s', ref)).out.split(/\r?\n/).filter((x) => !pending(kind, x)).join('\n')).join('\n');
        const before = shape();
        for (const f of web) { const r = run(f.text, ref); check(r.ok, 're-apply on Production shape ' + f.name, r.err); }
        check(shape() === before, 'web migrations leave Production shape unchanged');
        // Idempotency: a second full pass on the rebuilt database succeeds.
        for (const f of [...web, ...natives.filter((n) => n.text)]) { const r = run(f.text, repro); check(r.ok, 'second pass ' + f.name, r.err); }
      }
    } finally {
      const d = run('DROP DATABASE IF EXISTS ' + repro + '; DROP DATABASE IF EXISTS ' + ref + ';');
      check(d.ok, 'scratch databases dropped', d.err);
    }
  }
}

console.log(failures === 0 ? 'PROJECT_SCHEMA_REPRODUCIBLE = PASS' : 'PROJECT_SCHEMA_REPRODUCIBLE = FAIL (' + failures + ')');
process.exit(failures === 0 ? 0 : 1);
