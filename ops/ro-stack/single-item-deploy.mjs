#!/usr/bin/env node
// Generic single-item deploy (G8L-216). Contract: docs/project-control/single-item-deploy-v1.md.
// One item = one category plus the files / binary / flag line / SQL it names. The tool derives the
// minimal scope with a reason per entry, checks the real target state through hooks, backs up only
// what it overwrites, and calls the item done when the services it needs are online. No SHA pin,
// fence/lease, whole-bundle version check, history comparison or repo-wide reference search.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { sha256, fail, twTime, normalize, sourceAt, rangeFiles, inside, targetView, swapFile, redact } from './deploy/source.mjs';
import { deriveScope, editFlag } from './deploy/scope.mjs';
import { resolveFrontendDeps, isFrontend } from './deploy/frontend.mjs';
import { productionHooks } from './deploy/hooks.mjs';
import { smoke } from './deploy/smoke.mjs';

export { deriveScope, parseSql, editFlag, CATEGORIES } from './deploy/scope.mjs';
export { smoke } from './deploy/smoke.mjs';
export { frontendRefs, resolveFrontendDeps } from './deploy/frontend.mjs';
export { redact } from './deploy/source.mjs';
export const PLAN_SCHEMA = 'single-item-deploy-plan-v2';
export const RECEIPT_SCHEMA = 'single-item-deploy-receipt-v2';
export const STATE_DIR = '.local/single-item-deploy';
const SAFE_ID = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
const stateRoot = (target) => path.join(target, ...STATE_DIR.split('/'));

// Item definition (ops/ro-stack/deploy/items/*.json) merged with CLI overrides.
export function resolveItem(repo, def = {}, over = {}) {
  const item = { ...def, ...Object.fromEntries(Object.entries(over).filter(([, v]) => v != null)) };
  if (over.flagFile || over.service) item.flag = { ...def.flag, ...(over.flagFile ? { file: over.flagFile } : {}), ...(over.service ? { service: over.service } : {}) };
  if (over.files) item.files = over.files;
  if (over.files) delete item.range;
  // A --range given on the command line reads its head unless --ref says otherwise.
  if (over.range && !over.ref) item.ref = over.range.split(/\.\.\.?/)[1];
  item.ref ??= item.range ? item.range.split(/\.\.\.?/)[1] : 'HEAD';
  item.fileList = item.files?.length ? item.files.map((p) => ({ path: normalize(p), op: 'write' })) : item.range ? rangeFiles(repo, item.range) : [];
  return item;
}

async function probe(hooks, name, ...args) {
  if (typeof hooks[name] !== 'function') return { missing: true };
  try { return { value: await hooks[name](...args) }; } catch (e) { return { error: e.message }; }
}
const serviceUp = (s, key) => (key === 'map' ? s?.map === true && s?.char_connected === true : s?.[key] === true);

// Dry run: scope + reasons + live target state + backup list. Writes nothing.
export async function plan({ repo, target, item: def, over = {}, hooks = {}, production = false }) {
  const t0 = performance.now(), item = resolveItem(repo, def, over), src = sourceAt(repo, item.ref);
  const scope = deriveScope(src, item), tgt = targetView(target);
  const missing = [...scope.prereqs], warnings = [...scope.warnings], backups = [], autoFill = [];
  if (/production/i.test(path.resolve(target)) && !production) missing.push({ code: 'PRODUCTION_FLAG_REQUIRED' });
  if (!inside(target, STATE_DIR)) missing.push({ code: 'PATH_OUTSIDE_TARGET', path: STATE_DIR });
  // What the item's frontend files load: auto-include from the source commit or block.
  const front = resolveFrontendDeps({ src, tgt, entries: scope.entries });
  missing.push(...front.blocked); warnings.push(...front.warnings);
  for (const e of scope.entries.filter((x) => ['file', 'flag', 'binary'].includes(x.kind))) {
    if (!inside(target, e.path)) { missing.push({ code: 'PATH_OUTSIDE_TARGET', path: e.path }); continue; }
    e.target_exists = tgt.has(e.path);
    if (e.kind === 'file') {
      if (e.target_exists) backups.push({ kind: 'prev_file', path: e.path, reason: 'overwritten or deleted by this item' });
      else if (e.op === 'write' && tgt.dirMissing(e.path)) autoFill.push({ action: 'mkdir', path: path.posix.dirname(e.path), reason: 'parent directory missing on target' });
    }
    if (e.kind === 'flag') {
      if (!e.target_exists) { missing.push({ code: 'FLAG_FILE_MISSING', path: e.path }); continue; }
      const edit = editFlag(tgt.buf(e.path).toString('utf8'), e.key, e.value ?? '');
      if (!edit) { missing.push({ code: 'FLAG_KEY_NOT_FOUND', path: e.path, key: e.key }); continue; }
      e.current = edit.before;
      backups.push({ kind: 'prev_file', path: e.path, reason: `edited config file (${e.key})` });
    }
    if (e.kind === 'binary') {
      if (e.source && !fs.statSync(e.source, { throwIfNoEntry: false })?.isFile()) missing.push({ code: 'BINARY_SOURCE_MISSING', path: e.source });
      if (e.target_exists) backups.push({ kind: 'prev_binary', path: e.path, reason: 'previous map-server binary' });
      else missing.push({ code: 'BINARY_TARGET_MISSING', path: e.path });
    }
  }
  const has = (p) => scope.entries.some((x) => x.path === p && x.op !== 'delete') || tgt.has(p);
  for (const i of scope.imports) if (!isFrontend(i.file) && !has(i.needs)) warnings.push({ code: src.has(i.needs) ? 'CO_DEPLOY' : 'BROKEN_REFERENCE', file: i.file, needs: i.needs });

  const state = { services: null, tables: null };
  const tables = scope.entries.filter((x) => x.kind === 'table');
  if (tables.length || scope.needs.some((n) => n.service === 'db')) {
    const r = await probe(hooks, 'showTables');
    if (r.missing) missing.push({ code: 'HOOK_REQUIRED', hook: 'showTables' });
    else if (r.error) missing.push({ code: 'DB_UNREACHABLE', error: r.error });
    else {
      const live = new Set(r.value.map((t) => t.toLowerCase())), created = new Set(tables.filter((t) => t.action.startsWith('create')).map((t) => t.name.toLowerCase()));
      state.tables = { checked: tables.map((t) => t.name), existing: tables.filter((t) => live.has(t.name.toLowerCase())).map((t) => t.name) };
      for (const t of tables) {
        const exists = live.has(t.name.toLowerCase());
        t.target_exists = exists;
        if (t.action === 'create' && exists) missing.push({ code: 'TABLE_ALREADY_EXISTS', table: t.name });
        if (['alter', 'write_rows', 'drop'].includes(t.action) && !exists && !created.has(t.name.toLowerCase())) missing.push({ code: 'TABLE_MISSING', table: t.name, needed_by: t.sql });
      }
      const dump = tables.filter((t) => t.target_exists && t.action !== 'create_if_not_exists').map((t) => t.name);
      if (dump.length) backups.push({ kind: 'table_dump', tables: dump, reason: 'existing tables this SQL changes' });
      else backups.push({ kind: 'none', reason: 'no existing table is changed (all CREATE TABLE IF NOT EXISTS or new); nothing to dump' });
      if (dump.length && typeof hooks.dumpTables !== 'function') missing.push({ code: 'HOOK_REQUIRED', hook: 'dumpTables' });
      if (typeof hooks.applySql !== 'function') missing.push({ code: 'HOOK_REQUIRED', hook: 'applySql' });
    }
  }
  const svc = scope.needs.filter((n) => n.service !== 'db');
  if (svc.length) {
    const r = await probe(hooks, 'services');
    if (r.missing) missing.push({ code: 'HOOK_REQUIRED', hook: 'services' });
    else if (r.error) missing.push({ code: 'SERVICE_STATE_UNREADABLE', error: r.error });
    else {
      state.services = r.value;
      for (const n of svc) if (!serviceUp(r.value, n.service)) missing.push({ code: 'SERVICE_OFFLINE', service: n.service, reason: n.reason });
    }
  }
  if (scope.restarts.length && typeof hooks.restart !== 'function') missing.push({ code: 'HOOK_REQUIRED', hook: 'restart' });
  return {
    schema: PLAN_SCHEMA, status: missing.length ? 'MISSING_PREREQUISITES' : 'READY', item: item.id ?? null, category: scope.category,
    source_ref: item.ref, source_commit: src.sha, target: path.resolve(target),
    scope: [...scope.entries, ...scope.restarts], skipped: scope.skipped,
    frontend_dependencies: { checked: front.checked, missing_on_target: front.dependencies }, needs: scope.needs, target_state: state,
    missing, auto_fill: autoFill, backups, warnings, writes: 'none (plan)', duration_ms: Math.round(performance.now() - t0),
    _src: src, _item: item, _scope: scope,
  };
}

const saveReceipt = (dir, r) => { fs.writeFileSync(path.join(dir, 'receipt.json'), redact(JSON.stringify(r, null, 2)) + '\n'); };
const strip = (p) => { const { _src, _item, _scope, ...rest } = p; return rest; };
async function healthy(hooks, needs) {
  const keys = needs.filter((n) => n.service !== 'db').map((n) => n.service);
  if (!keys.length) return { ok: true, checked: [] };
  const r = await probe(hooks, 'services');
  const down = r.value ? keys.filter((k) => !serviceUp(r.value, k)) : keys;
  return { ok: !down.length, checked: keys, down, services: r.value ?? null, error: r.error ?? null };
}

export async function deploy(opts) {
  const { target, hooks = {}, now = Date.now } = opts;
  const p = await plan(opts), { _src: src, _item: item } = p;
  if (p.status !== 'READY') return { status: 'BLOCKED', plan: strip(p) };
  const tgt = targetView(target), state = stateRoot(target);
  fs.mkdirSync(state, { recursive: true });
  const stem = twTime(now()).replace(/[-:]/g, '').slice(0, 15) + '-' + String(item.id ?? p.category).replace(/[^A-Za-z0-9_-]/g, '_');
  let id = stem;
  // A non-recursive mkdir claims the ID atomically; a repeat in the same second takes the next one.
  for (let n = 2; ; n++) { try { fs.mkdirSync(path.join(state, id)); break; } catch (e) { if (e.code !== 'EEXIST') throw e; id = `${stem}-${n}`; } }
  const dir = path.join(state, id);
  fs.mkdirSync(path.join(dir, 'prev'));
  const receipt = { schema: RECEIPT_SCHEMA, id, item: item.id ?? null, category: p.category, status: 'PREPARED', started_at: twTime(now()),
    source_commit: p.source_commit, restarts: p.scope.filter((s) => s.kind === 'service').map((s) => s.service), needs: p.needs,
    files: [], dump: null, sql: [], auto_fill: p.auto_fill, smoke: 'not run; use the separate smoke command (report only)' };
  // Back up only what this item overwrites: previous files / binary / edited config.
  const writes = [];
  for (const e of p.scope.filter((x) => ['file', 'flag', 'binary'].includes(x.kind))) {
    const old = tgt.buf(e.path);
    let next = null;
    if (e.kind === 'file' && e.op !== 'delete') next = src.buf(e.path);
    if (e.kind === 'flag') next = Buffer.from(editFlag(old.toString('utf8'), e.key, e.value).text);
    if (e.kind === 'binary') next = fs.readFileSync(e.source);
    if (old) {
      const copy = path.join(dir, 'prev', ...e.path.split('/'));
      fs.mkdirSync(path.dirname(copy), { recursive: true });
      fs.writeFileSync(copy, old);
    }
    receipt.files.push({ kind: e.kind, path: e.path, op: e.op ?? 'write', prev_sha256: old ? sha256(old) : null, prev_bytes: old?.length ?? null, next_sha256: next ? sha256(next) : null });
    writes.push([e.path, next]);
  }
  // Tables: dump only the existing tables this SQL changes, before any DB write.
  const dump = p.backups.find((b) => b.kind === 'table_dump');
  if (dump) {
    const out = path.join(dir, 'tables.sql');
    try { await hooks.dumpTables({ tables: dump.tables, out }); } catch (e) { receipt.dump_error = e.message; }
    const size = fs.statSync(out, { throwIfNoEntry: false })?.size ?? 0;
    if (!size) { receipt.status = 'FAILED_BEFORE_WRITE'; receipt.error = 'DUMP_FAILED'; saveReceipt(dir, receipt); return { status: receipt.status, id, receipt, plan: strip(p) }; }
    receipt.dump = { path: out, tables: dump.tables, bytes: size, sha256: sha256(fs.readFileSync(out)) };
  }
  saveReceipt(dir, receipt);
  fs.writeFileSync(path.join(state, 'LAST'), id + '\n');
  // Atomic writes with hash check. A failed write restores this item's files at once (no restart yet).
  try {
    for (const a of p.auto_fill) fs.mkdirSync(tgt.abs(a.path), { recursive: true });
    for (const [rel, next] of writes) { if (next) swapFile(tgt.abs(rel), next, id); else fs.rmSync(tgt.abs(rel), { force: true }); }
  } catch (e) {
    receipt.error = e.message; saveReceipt(dir, receipt);
    const rb = await rollback({ target, id, hooks, now, restart: false });
    return { status: rb.status === 'ROLLED_BACK' ? 'FAILED_WRITE_RESTORED' : 'FAILED_ROLLBACK_PENDING', id, error: e.message, rollback: rb, plan: strip(p) };
  }
  receipt.status = 'WRITTEN'; saveReceipt(dir, receipt);
  // Migration: run the SQL, then confirm the created tables through SHOW TABLES.
  for (const s of p.scope.filter((x) => x.kind === 'sql')) {
    const file = path.join(dir, path.posix.basename(s.path));
    fs.writeFileSync(file, src.buf(s.path));
    // Recorded before the call: a SQL that fails partway may already have changed the dumped tables.
    const r = { path: s.path, attempted: true };
    receipt.sql.push(r); saveReceipt(dir, receipt);
    try { await hooks.applySql({ file }); r.applied = true; } catch (e) { r.applied = false; r.error = e.message; }
    const want = p.scope.filter((x) => x.kind === 'table' && x.sql === s.path && x.action !== 'drop').map((x) => x.name);
    const live = r.applied ? new Set((await hooks.showTables().catch(() => [])).map((t) => t.toLowerCase())) : new Set();
    r.confirmed = want.filter((t) => live.has(t.toLowerCase()));
    r.not_found = want.filter((t) => !live.has(t.toLowerCase()));
  }
  if (receipt.sql.some((r) => !r.applied || r.not_found.length)) {
    // SQL problems are reported with the dump kept; they do not kill a service, so no auto rollback.
    receipt.status = 'FAILED_MIGRATION'; saveReceipt(dir, receipt);
    return { status: receipt.status, id, receipt, plan: strip(p), rollback_hint: rollbackCmd(target, id) };
  }
  // Restart what the item needs; done = the needed services are online (map: online + char connected).
  receipt.restart_results = [];
  for (const s of receipt.restarts) {
    try { receipt.restart_results.push({ service: s, ok: true, result: (await hooks.restart({ service: s })) ?? null }); }
    catch (e) { receipt.restart_results.push({ service: s, ok: false, error: e.message, details: e.details ?? null }); }
  }
  receipt.health = await healthy(hooks, p.needs);
  if (receipt.health.ok) {
    // Online but a restart failed: the old process may still run the old code, so this is not done.
    const failed = receipt.restart_results.filter((r) => !r.ok);
    if (failed.length) receipt.restart_error = failed.map((r) => `${r.service}: ${r.error}`).join('; ');
    receipt.status = failed.length ? 'DEPLOYED_RESTART_FAILED' : 'DEPLOYED'; receipt.finished_at = twTime(now()); saveReceipt(dir, receipt);
    return { status: receipt.status, id, receipt, plan: strip(p), ...(failed.length ? { restart_error: receipt.restart_error, rollback_hint: rollbackCmd(target, id) } : {}) };
  }
  // Only a dead service / failed health swaps this item back.
  receipt.status = 'HEALTH_FAILED'; saveReceipt(dir, receipt);
  const rb = await rollback({ target, id, hooks, now });
  return { status: rb.status === 'ROLLED_BACK' ? 'FAILED_ROLLED_BACK' : 'FAILED_ROLLBACK_PENDING', id, health: receipt.health, rollback: rb, plan: strip(p) };
}

const rollbackCmd = (target, id) => `node ops/ro-stack/single-item-deploy.mjs rollback --target ${JSON.stringify(path.resolve(target))} --id ${id} --execute true`;

// Swap only this item back: previous files / binary / config, the table dump when one was taken,
// then the same restarts and the same health check. No smoke.
export async function rollback({ target, id, hooks = {}, now = Date.now, restart = true }) {
  const state = stateRoot(target);
  id ??= fs.readFileSync(path.join(state, 'LAST'), 'utf8').trim();
  if (!SAFE_ID.test(id)) throw fail('ROLLBACK_ID_INVALID', { id });
  const dir = path.join(state, id), receipt = JSON.parse(fs.readFileSync(path.join(dir, 'receipt.json'), 'utf8'));
  if (receipt.status === 'ROLLED_BACK') return { status: 'ALREADY_ROLLED_BACK', id };
  if (receipt.status === 'FAILED_BEFORE_WRITE') return { status: 'NOTHING_WRITTEN', id };
  const tgt = targetView(target), prev = new Map();
  for (const f of receipt.files) {
    if (!inside(target, f.path)) throw fail('PATH_OUTSIDE_TARGET', { path: f.path });
    if (!f.prev_sha256) continue;
    const old = fs.existsSync(path.join(dir, 'prev', ...f.path.split('/'))) ? fs.readFileSync(path.join(dir, 'prev', ...f.path.split('/'))) : null;
    if (!old) throw fail('ROLLBACK_COPY_MISSING', { path: f.path });
    if (old.length !== f.prev_bytes || sha256(old) !== f.prev_sha256) throw fail('ROLLBACK_COPY_CORRUPT', { path: f.path });
    prev.set(f.path, old);
  }
  if (receipt.dump) {
    const b = fs.existsSync(receipt.dump.path) ? fs.readFileSync(receipt.dump.path) : null;
    if (!b || b.length !== receipt.dump.bytes || sha256(b) !== receipt.dump.sha256) throw fail('DUMP_CORRUPT', { path: receipt.dump.path });
  }
  const restored = [];
  for (const f of receipt.files) {
    if (f.prev_sha256) swapFile(tgt.abs(f.path), prev.get(f.path), id + '-rb'); else fs.rmSync(tgt.abs(f.path), { force: true });
    restored.push(f.path);
  }
  let data = 'NONE';
  // Any attempted SQL may have changed the dumped tables, also when it failed partway.
  if (receipt.dump && receipt.sql?.some((s) => s.attempted || s.applied)) {
    try { await hooks.restoreDump({ file: receipt.dump.path }); data = 'RESTORED'; } catch (e) { data = 'RESTORE_FAILED: ' + e.message; }
  }
  const steps = [];
  if (restart) for (const s of receipt.restarts ?? []) {
    try { await hooks.restart({ service: s }); steps.push({ service: s, ok: true }); } catch (e) { steps.push({ service: s, ok: false, error: e.message }); }
  }
  const health = restart ? await healthy(hooks, receipt.needs ?? []) : { ok: true, checked: [], note: 'write aborted before any restart' };
  const tablesLeft = (receipt.sql ?? []).flatMap((s) => s.confirmed ?? []).filter((t) => !receipt.dump?.tables.includes(t));
  receipt.rollback = { at: twTime(now()), restored, data, steps, health, tables_left: tablesLeft, attempts: (receipt.rollback?.attempts ?? 0) + 1 };
  receipt.status = health.ok && steps.every((s) => s.ok) && !data.startsWith('RESTORE_FAILED') ? 'ROLLED_BACK' : 'ROLLBACK_PENDING';
  if (receipt.status !== 'ROLLED_BACK') receipt.rollback.retry = rollbackCmd(target, id);
  saveReceipt(dir, receipt);
  return { status: receipt.status, id, restored, data, health, tables_left: tablesLeft, retry: receipt.rollback.retry ?? null };
}

// Read-only history: deploy ids, item, status, time and backup locations from the state dir.
// Reads v2 receipts and v1 receipts of the previous tool (backup instead of dump, no item field).
function summary(state, id) {
  const dir = path.join(state, id);
  let r;
  try { r = JSON.parse(fs.readFileSync(path.join(dir, 'receipt.json'), 'utf8')); } catch (e) { return { id, status: 'RECEIPT_UNREADABLE', error: e.code ?? e.message }; }
  const dump = r.dump ?? r.backup ?? null, prev = path.join(dir, 'prev');
  return { id, schema: r.schema ?? null, item: r.item ?? null, category: r.category ?? null, ...(r.tiers ? { tiers: r.tiers } : {}), status: r.status ?? null,
    started_at: r.started_at ?? null, finished_at: r.finished_at ?? null, rolled_back_at: r.rollback?.at ?? null,
    backups: { prev_dir: fs.existsSync(prev) ? prev : null, prev_files: (r.files ?? []).filter((f) => f.prev_sha256).map((f) => f.path), dump: dump?.path ?? null, dump_tables: dump?.tables ?? null },
    _r: r };
}
const readLast = (state) => { try { return fs.readFileSync(path.join(state, 'LAST'), 'utf8').trim(); } catch { return null; } };
export function list({ target }) {
  const state = stateRoot(target), last = readLast(state);
  const ids = fs.existsSync(state) ? fs.readdirSync(state, { withFileTypes: true }).filter((e) => e.isDirectory() && SAFE_ID.test(e.name) && fs.existsSync(path.join(state, e.name, 'receipt.json'))).map((e) => e.name).sort() : [];
  return { status: 'LIST', report_only: true, state_dir: state, last, deploys: ids.map((id) => { const { _r, ...s } = summary(state, id); return { ...s, last: id === last }; }) };
}
export function status({ target, id }) {
  const state = stateRoot(target);
  id ??= readLast(state);
  if (!id || !SAFE_ID.test(id)) throw fail('STATUS_ID_INVALID', { id: id ?? null });
  if (!fs.existsSync(path.join(state, id, 'receipt.json'))) throw fail('DEPLOY_ID_NOT_FOUND', { id });
  const { _r: r, ...s } = summary(state, id);
  return { ...s, deploy_status: s.status, status: 'STATUS', report_only: true, last: id === readLast(state),
    files: (r?.files ?? []).map((f) => ({ path: f.path, op: f.op ?? null, prev_saved: !!f.prev_sha256 })),
    sql: (r?.sql ?? []).map((q) => ({ path: q.path, applied: q.applied ?? null, error: q.error ?? null })),
    restart_results: (r?.restart_results ?? []).map((x) => ({ service: x.service, ok: x.ok, error: x.error ?? null })),
    restart_error: r?.restart_error ?? null, health_ok: r?.health?.ok ?? null, rollback: r?.rollback ? { status: r.status, data: r.rollback.data, attempts: r.rollback.attempts, retry: r.rollback.retry ?? null } : null };
}

const USAGE = 'plan|deploy --item <items/x.json> --target <root> [--repo <src>] [--ref R] [--range A...B] [--files a,b] [--category c] '
  + '[--binary exe] [--flag-file f] [--value v] [--service s] [--production true] [--hooks m.mjs] [--execute true] | '
  + 'rollback --target <root> [--id id] [--production true] [--hooks m.mjs] --execute true | list --target <root> | status --target <root> [--id id] | smoke --smoke-origin url [--secrets env]';

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [cmd, ...rest] = process.argv.slice(2);
  const a = Object.fromEntries(rest.flatMap((x, i, v) => (x.startsWith('--') ? [[x.slice(2), v[i + 1]]] : [])));
  const run = async () => {
    if (cmd === 'smoke') return smoke({ origin: a['smoke-origin'] ?? process.env.DEPLOY_WEB_ORIGIN ?? 'http://127.0.0.1:8788', secretsFile: a.secrets });
    if (!a.target) throw fail('USAGE', { usage: USAGE });
    if (cmd === 'list') return list({ target: a.target });
    if (cmd === 'status') return status({ target: a.target, id: a.id });
    const production = a.production === 'true';
    const hooks = { ...(production ? productionHooks(a.target) : {}), ...(a.hooks ? (await import(pathToFileURL(path.resolve(a.hooks)).href)).default : {}) };
    if (cmd === 'rollback') return a.execute === 'true' ? rollback({ target: a.target, id: a.id, hooks }) : { status: 'DRY_RUN', note: 'add --execute true' };
    if (cmd !== 'plan' && cmd !== 'deploy') throw fail('USAGE', { usage: USAGE });
    const def = a.item ? JSON.parse(fs.readFileSync(a.item, 'utf8')) : {};
    const over = { ref: a.ref, range: a.range, category: a.category, value: a.value, binaryPath: a.binary, flagFile: a['flag-file'], service: a.service, files: a.files?.split(',').filter(Boolean) };
    const opts = { repo: a.repo ?? process.cwd(), target: a.target, item: def, over, hooks, production };
    if (cmd === 'plan' || a.execute !== 'true') return strip(await plan(opts));
    return deploy(opts);
  };
  run().then((r) => { process.stdout.write(redact(JSON.stringify(r, null, 2)) + '\n'); process.exitCode = ['READY', 'DEPLOYED', 'ROLLED_BACK', 'ALREADY_ROLLED_BACK', 'DRY_RUN'].includes(r.status) || r.report_only ? 0 : 2; })
    .catch((e) => { process.stdout.write(redact(JSON.stringify({ status: 'ERROR', error: e.message, details: e.details ?? null })) + '\n'); process.exitCode = 1; });
}
