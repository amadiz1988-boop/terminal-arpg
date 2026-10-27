#!/usr/bin/env node
// G8L-211 P-ASYNC-Q: safety tests for ops/ro-stack/apply-command-seq.mjs. No database is contacted:
//  - CLI refusals are checked with --mariadb-bin pointing at a missing directory (a refusal must come before any connection,
//    so a refusal code is proof; reaching the client would show SQL_FAILED instead);
//  - guard logic is checked through the exported functions with a fake `run(sql)`.
//   node --max-old-space-size=1024 scripts/test-command-seq-safety.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = join(root, 'ops/ro-stack/apply-command-seq.mjs');
const src = readFileSync(script, 'utf8');
let failures = 0;
const check = (ok, label, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + label + (detail ? ' :: ' + detail : '')); if (!ok) failures++; };

const NOBIN = join(root, 'no-such-mariadb-bin');
const cli = (args, env = {}) => {
  const r = spawnSync(process.execPath, ['--max-old-space-size=1024', script, '--mariadb-bin', NOBIN, ...args],
    { encoding: 'utf8', timeout: 20000, windowsHide: true, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env } });
  return { code: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') };
};
const good = ['--host', '127.0.0.1', '--port', '3308', '--database', 'test_g211_cmdseq', '--user', 'cs_x'];
const without = (name) => { const a = [...good]; const i = a.indexOf('--' + name); a.splice(i, 2); return a; };
const withVal = (name, v) => { const a = [...good]; a[a.indexOf('--' + name) + 1] = v; return a; };
const PW = { RO_DB_PASSWORD: 'x' };
const refused = (res, code) => res.code === 2 && res.out.includes(code) && !res.out.includes('SQL_FAILED');

// 1. target must be explicit and isolated
for (const name of ['host', 'port', 'database', 'user'])
  check(refused(cli(['--action', 'status', ...without(name)], PW), 'REFUSED_TARGET_NOT_EXPLICIT'), `no default for --${name}`);
check(refused(cli(['--action', 'status'], PW), 'REFUSED_TARGET_NOT_EXPLICIT'), 'no arguments at all -> refused, nothing contacted');
for (const p of ['3307', '3306', '3309', '5122', '6122', '6901', '8788', '39110', '39111', '39112'])
  check(refused(cli(['--action', 'status', ...withVal('port', p)], PW), 'REFUSED_PORT'), `port ${p} refused`);
check(refused(cli(['--action', 'apply', '--execute', 'true', ...withVal('port', '3307'), ...[]], PW), 'REFUSED_PORT'), 'production port with --execute true refused');
for (const d of ['ragnarok', 'test', 'test_', 'TEST_X', 'test_x;DROP', 'mysql'])
  check(refused(cli(['--action', 'status', ...withVal('database', d)], PW), 'REFUSED_DATABASE'), `database ${JSON.stringify(d)} refused`);
for (const h of ['localhost', '10.0.0.5', '::1', '0.0.0.0'])
  check(refused(cli(['--action', 'status', ...withVal('host', h)], PW), 'REFUSED_HOST'), `host ${h} refused`);
check(refused(cli(['--action', 'status', ...withVal('user', 'a b')], PW), 'REFUSED_USER'), 'odd user name refused');
for (const flag of ['--allow-production', '--target', '--i-know', '--force', '--discard-state-columns', '--secret-file', '--override'])
  check(refused(cli(['--action', 'status', ...good, flag, 'true'], PW), 'REFUSED_UNKNOWN_OPTION'), `no override option ${flag}`);

// 2. password only from RO_DB_PASSWORD; no secrets file, no conf
check(!/secrets\.json|secret-file|\.local/.test(src.replace(/^\s*\/\/.*$/gm, '')), 'script code never mentions a secrets file or .local');
check(!/readFileSync\([^)]*(secret|conf|\.local)/i.test(src), 'script reads no secret/conf file');
check(refused(cli(['--action', 'status', ...good], { RO_DB_PASSWORD: '' }), 'NO_DB_PASSWORD'), 'empty RO_DB_PASSWORD -> NO_DB_PASSWORD (exit 2)');

// 2b. the client never reads option files and every call is bounded (run2 migration review M2/M3)
const spawnCalls = [...src.matchAll(/spawnSync\(join\(cfg\.bin, 'mariadb\.exe'\), *(\w+)/g)];
check(/const base = \['--no-defaults',/.test(src), 'apply tool: --no-defaults is the first mariadb argument (no my.ini / .my.cnf)');
check(spawnCalls.length === 1 && /spawnSync\(join\(cfg\.bin, 'mariadb\.exe'\), base, \{[\s\S]{0,300}?timeout: /.test(src), 'apply tool: the one mariadb spawn has a timeout');
check(/const run = \(sql(?:, [a-zA-Z]+ = [^)]*)?\) => \{[\s\S]{0,200}SET SESSION lock_wait_timeout=\$\{cfg\.lockWait\}/.test(src), 'apply tool: every statement (reads included) runs after SET SESSION lock_wait_timeout');

// 3. guard logic with a fake client
const hasExports = /export (async )?function/.test(src);
let m = null;
if (hasExports) m = await import(pathToFileURL(script).href + '?t=' + Date.now());
else check(false, 'script exports guard functions (importable without side effects)');
if (m) {
  const fake = (o) => (sql) => {
    if (/information_schema\.COLUMNS/.test(sql)) return o.columns ?? '';
    if (/information_schema\.STATISTICS/.test(sql)) return o.keys ?? '';
    if (/command_status='QUEUED'/.test(sql)) return String(o.queued ?? 0);
    if (/control_authority<>/.test(sql)) return String(o.stateInUse ?? 0);
    if (/COUNT\(\*\) FROM persistent_agent_command/.test(sql)) return '10';
    throw new Error('unexpected sql ' + sql);
  };
  // information_schema.COLUMNS rows: TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA
  const SEQ = 'persistent_agent_command\tcommand_seq\tbigint(20) unsigned\tNO\tNULL\tauto_increment';
  const SUP = 'persistent_agent_state\tsupply_config_revision\tbigint(20) unsigned\tNO\t0\t';
  const AUTH = "persistent_agent_state\tcontrol_authority\tvarchar(16)\tNO\t'PLAYER_DIRECTED'\t";
  const fullCols = [SEQ, SUP, AUTH].join('\n');
  const fullKeys = 'uk_agent_command_seq\t0\tcommand_seq\nix_agent_command_queued_seq\t1\tcommand_status,command_seq';
  const full = { columns: fullCols, keys: fullKeys };
  const verdict = (o) => { try { m.assertCanApply(fake(o)); return 'ok'; } catch (e) { return e.message; } };
  const rb = (o) => { try { m.assertCanRollback(fake(o)); return 'ok'; } catch (e) { return e.message; } };

  check(m.inspect(fake(full)).complete === true, 'inspect: columns + auto_increment + both keys -> complete');
  check(m.inspect(fake({ columns: fullCols, keys: 'uk_agent_command_seq\t0\tcommand_seq' })).complete === false, 'inspect: queued key missing -> not complete');
  check(m.inspect(fake({ columns: fullCols, keys: 'ix_agent_command_queued_seq\t1\tcommand_status,command_seq' })).complete === false, 'inspect: unique key missing -> not complete');
  check(m.inspect(fake({ columns: fullCols.replace('\tauto_increment', '\t'), keys: fullKeys })).complete === false, 'inspect: command_seq without AUTO_INCREMENT -> not complete');
  check(m.inspect(fake({ columns: fullCols, keys: 'uk_agent_command_seq\t1\tcommand_seq\nix_agent_command_queued_seq\t1\tcommand_status,command_seq' })).complete === false, 'inspect: non-unique uk key -> not complete');
  check(m.inspect(fake({ columns: fullCols, keys: 'uk_agent_command_seq\t0\tcommand_seq\nix_agent_command_queued_seq\t1\tcommand_seq,command_status' })).complete === false, 'inspect: queued key wrong column order -> not complete');
  const cols = (o) => ({ columns: [o.seq ?? SEQ, o.sup ?? SUP, o.auth ?? AUTH].join('\n'), keys: fullKeys });
  const incomplete = (o) => m.inspect(fake(cols(o))).complete === false;
  check(incomplete({ seq: SEQ.replace('unsigned', 'signed') }), 'inspect: command_seq signed -> not complete');
  check(incomplete({ seq: SEQ.replace('\tNO\t', '\tYES\t') }), 'inspect: command_seq nullable -> not complete');
  check(incomplete({ seq: SEQ.replace('bigint(20) unsigned', 'int(10) unsigned') }), 'inspect: command_seq INT -> not complete');
  check(incomplete({ sup: SUP.replace('unsigned', 'signed') }), 'inspect: supply_config_revision signed -> not complete');
  check(incomplete({ sup: SUP.replace('\tNO\t', '\tYES\t') }), 'inspect: supply_config_revision nullable -> not complete');
  check(incomplete({ sup: SUP.replace('\t0\t', '\t1\t') }), 'inspect: supply_config_revision default 1 -> not complete');
  check(incomplete({ auth: AUTH.replace('varchar(16)', 'varchar(32)') }), 'inspect: control_authority varchar(32) -> not complete');
  check(incomplete({ auth: AUTH.replace('\tNO\t', '\tYES\t') }), 'inspect: control_authority nullable -> not complete');
  check(incomplete({ auth: AUTH.replace('PLAYER_DIRECTED', 'FREE_AGENT') }), 'inspect: control_authority wrong default -> not complete');
  check(m.inspect(fake(cols({ auth: AUTH.replace("'PLAYER_DIRECTED'", 'PLAYER_DIRECTED') }))).complete === true, 'inspect: unquoted default text (other MariaDB versions) -> complete');
  check(m.inspect(fake({})).absent === true, 'inspect: nothing present -> absent');

  check(verdict({ queued: 2 }).includes('REFUSED_QUEUED_ROWS'), 'apply on old rows refused while commands are QUEUED');
  check(verdict({ queued: 0 }) === 'ok', 'apply on old rows allowed when none is QUEUED');
  check(verdict({ ...full, queued: 5 }) === 'ok', 'apply when 018 already complete is a no-op (QUEUED rows not a reason to refuse)');
  check(verdict({ columns: fullCols, keys: 'uk_agent_command_seq\t0\tcommand_seq', queued: 5 }).includes('REFUSED_QUEUED_ROWS'), 'apply to repair a partial state with QUEUED rows is refused');

  check(rb({ ...full, stateInUse: 1 }).includes('REFUSED_STATE_COLUMNS_IN_USE'), 'rollback refused when a state row has non-default supply_config_revision/control_authority');
  check(rb({ ...full, stateInUse: 0 }) === 'ok', 'rollback allowed when every state row is default');
  check(rb({ columns: SEQ, keys: fullKeys, stateInUse: 9 }) === 'ok', 'rollback: state columns already absent -> nothing to protect');
  check(m.ROLLBACK_OVERRIDE === undefined, 'no override export for rollback');
}

// 4. migration fixture (scripts/test-command-seq-migration.mjs): safety and accept contract. Static checks + --dry-run, no database.
const migPath = join(root, 'scripts/test-command-seq-migration.mjs');
const mig = readFileSync(migPath, 'utf8');
const migCode = mig.replace(/^\s*\/\/.*$/gm, '');
check(!/buildAgentCommandInsertSql\([^;]*STATE_REVISION/.test(migCode) && /buildAgentCommandInsertSql/.test(migCode), 'fixture: uses dashboard.mjs buildAgentCommandInsertSql and never passes the STATE_REVISION Symbol into it (numeric mirror revision + hash)');
check(/'--no-defaults', '--protocol=TCP'/.test(migCode) && /spawnSync\(join\(MARIADB_BIN, 'mariadb\.exe'\), \[[^\]]*\],\s*\{[^}]*timeout: /.test(migCode), 'fixture: the root mariadb client reads no option file and has a timeout');
check(/lock_wait_timeout=\d+[^\n]*max_statement_time=\d+/.test(migCode), 'fixture: every test connection bounds lock waits and statement time');
check((migCode.match(/try \{ adminSql\(cleanupStatements\[\d\]/g) ?? []).length === 2, 'fixture: DROP DATABASE and DROP USER are attempted independently');
check(!/\b150\d{3}\b/.test(migCode), 'fixture: no 150xxx character id (150069 / 150075 are off limits)');
check(/910000000/.test(migCode), 'fixture: character ids start at 910000000');
check(!/arg\('schema'/.test(migCode) && !/arg\('stage'/.test(migCode), 'fixture: no --schema / --stage option (never drops a schema it was pointed at)');
check(!/OR REPLACE USER|DROP DATABASE IF EXISTS|CREATE DATABASE IF NOT EXISTS|CREATE USER IF NOT EXISTS/.test(migCode), 'fixture: no replace / if-exists create, no unconditional drop');
check(/test_g211_cmdseq_r2_\$\{process\.pid\}/.test(migCode), 'fixture: schema name is test_g211_cmdseq_r2_<pid>');
check(/_g211_run_owner/.test(migCode) && (migCode.match(/DROP DATABASE/g) ?? []).length === 1, 'fixture: exactly one DROP DATABASE, guarded by an ownership marker');
check(/FIXTURE-ONLY DDL/.test(mig) && /bypass/i.test(mig), 'fixture: direct DDL under load is labelled a fixture-only measurement that bypasses the guard');
check(mig.indexOf('REFUSED_QUEUED_ROWS') > 0 && mig.indexOf('REFUSED_QUEUED_ROWS') < mig.indexOf("SET command_status='CONFIRMED'"), 'fixture: the real apply tool is shown refusing QUEUED rows before QUEUED is cleared');
check(!/first\[10\]|lastSet\(/.test(migCode), 'fixture: no inline-row accept output parsing');
check(/waitForFreeMemorySync\(MIN_FREE/.test(migCode) && /6\.4 \* 2 \*\* 30/.test(migCode) && /memGuard\('load batch/.test(migCode) && (migCode.match(/memGuard\(/g) ?? []).length >= 8 && /finally \{\s*try \{ cleanup\(\)/.test(migCode),
  'fixture: free memory < 6.4 GiB (after the bounded wait) stops before each load batch and DDL, finally still cleans up');
// The fixture is only executed when it implements --dry-run and refuses unknown options; otherwise an unknown flag
// would be ignored and the fixture would run against a real database.
if (!/'dry-run'/.test(migCode) || !/UNKNOWN_OPTION/.test(migCode)) check(false, 'fixture implements --dry-run and refuses unknown options (not executed by this test until it does)');
else {
  const run = (args) => spawnSync(process.execPath, ['--max-old-space-size=1024', migPath, ...args], { encoding: 'utf8', timeout: 30000, windowsHide: true, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } });
  const dry = run(['--dry-run', 'true']);
  let plan = null;
  try { plan = JSON.parse(dry.stdout.trim().split(/\r?\n/).pop()); } catch { /* reported below */ }
  check(dry.status === 0 && !!plan, 'fixture --dry-run prints its plan and contacts no database', `exit=${dry.status} ${(dry.stderr ?? '').slice(0, 120)}`);
  if (plan) {
    check(plan.schema === 'test_g211_cmdseq_r2_' + dry.pid && /^test_[a-z0-9_]+$/.test(plan.schema), 'fixture plan: unique per-run schema', plan.schema);
    const setup = plan.setup.join('\n'), cleanup = plan.cleanup.join('\n');
    check(!/DROP|REPLACE|IF NOT EXISTS/i.test(setup) && /CREATE DATABASE `/.test(setup) && /CREATE USER '/.test(setup), 'fixture plan: setup only creates (fails if the schema or user exists), never drops');
    check(plan.refuse_if_exists === true, 'fixture plan: refuses when the schema or user already exists');
    check((cleanup.match(/DROP DATABASE/g) ?? []).length === 1 && cleanup.includes('`' + plan.schema + '`') && cleanup.includes("'" + plan.user + "'"), 'fixture plan: cleanup names only this run\'s schema and user');
    check(/^INSERT IGNORE INTO persistent_agent_command \(.*\) VALUES \('[0-9a-f-]{36}',\d+,'equip_item','\{\}','[0-9a-f]{64}',7,'QUEUED',CURRENT_TIMESTAMP\(3\)\); SELECT ROW_COUNT\(\), LAST_INSERT_ID\(\);$/.test(plan.accept_sample) && !/Symbol/.test(plan.accept_sample),
      'fixture plan: accept statement = INSERT IGNORE with numeric revision and hash + ROW_COUNT / insert seq');
    check(/^SELECT c\.command_id,.*,c\.payload_hash,s\.account_id FROM persistent_agent_command c LEFT JOIN persistent_agent_state s ON s\.char_id=c\.char_id WHERE c\.command_id IN \('[0-9a-f-]{36}'\) LIMIT 1;$/.test(plan.replay_sql),
      'fixture plan: replay is the W2 admission read (commandViewSql admission:true: owner + hash checked by the caller)');
    check(plan.cid_min >= 910000000 && plan.cid_max < 920000000 && !plan.cids.includes(150069) && !plan.cids.includes(150075), 'fixture plan: every character id is 910000000+', `${plan.cid_min}..${plan.cid_max}`);
  }
  for (const [label, args] of [['--schema', ['--schema', 'test_x']], ['--stage', ['--stage', 'teardown']], ['--port 3307', ['--port', '3307']], ['--rows abc', ['--rows', 'abc']], ['--rows 10', ['--rows', '10']], ['an unknown option', ['--force', 'true']]]) {
    const r = run([...args, '--dry-run', 'true']);
    check(r.status === 2 && /REFUSED/.test((r.stdout ?? '') + (r.stderr ?? '')), `fixture refuses ${label} (exit 2)`, `exit=${r.status}`);
  }
}

console.log(failures === 0 ? 'COMMAND_SEQ_SAFETY = PASS' : `COMMAND_SEQ_SAFETY = FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
