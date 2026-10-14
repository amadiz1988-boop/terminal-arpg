#!/usr/bin/env node
// Single-item tiered deploy (G8L-216). Contract: docs/project-control/single-item-deploy-v1.md.
// Ships only the files of one item, picks the smallest action per tier, keeps the previous
// version of every changed file for one-click rollback, and backs up only when player data is
// written. It applies no SHA pin, fence/lease comparison, release identity recertification or
// tooling-only self-check; the full KRM / manifest flow stays the fallback path.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const PLAN_SCHEMA = 'single-item-deploy-plan-v1';
export const RECEIPT_SCHEMA = 'single-item-deploy-receipt-v1';
export const DASHBOARD_ENTRY = 'ops/ro-stack/dashboard.mjs';
export const STATE_DIR = '.local/single-item-deploy';
// A deployed module with this many live referencers widens post-deploy verification.
export const WIDE_REFERENCERS = 5;
export const SMOKE = Object.freeze(['login', 'afk_loop']);

const P = path.posix;
const NOT_SHIPPED = [/^docs\//, /^tests\//, /\/tests\//, /^scripts\/test-/,/^\.github\//, /^archive\//, /\.md$/i];
const DATA = [/^sql-files\//, /^db\//, /^drizzle\//, /\.sql$/i];
const CONFIG = [/^conf\//, /\.conf$/i];
const FULL_FLOW = [
  [/^src\//, 'NATIVE_BUILD'], [/\.(c|cc|cpp|h|hpp)$/i, 'NATIVE_BUILD'], [/(^|\/)CMakeLists\.txt$/, 'NATIVE_BUILD'],
  [/^npc\//, 'NATIVE_SCRIPT'], [/^private-assets\//, 'PRIVATE_ASSET_RELEASE'], [/^\.local\//, 'RUNTIME_STATE'],
];
const WEB_ROOTS = ['ops/ro-stack/dashboard/', 'public/'];
const TOOLING_ROOTS = ['ops/', 'scripts/'];
const CODE = /\.(mjs|js|cjs)$/i, HTML = /\.html?$/i;
const TEXT = /\.(mjs|js|cjs|html?|css|json|sql|conf|txt|ps1|ya?ml)$/i;

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const matches = (list, p) => list.some((r) => r.test(p));
const fail = (code, details) => Object.assign(Error(code), { details });
const twTime = (ms = Date.now()) => new Date(ms + 8 * 3600e3).toISOString().replace('Z', '+08:00');

function git(repo, args, encoding = 'utf8') {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding, windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
  if (r.error || r.status !== 0) throw fail('GIT_FAILED', { args: args.slice(0, 3), stderr: String(r.stderr ?? '').slice(0, 300) });
  return r.stdout;
}

// Source view: every read comes from one commit, so uncommitted or other-branch work never ships.
export function sourceAt(repo, ref = 'HEAD') {
  const sha = git(repo, ['rev-parse', '--verify', ref + '^{commit}']).trim();
  const tree = new Set(git(repo, ['ls-tree', '-r', '--name-only', '-z', sha]).split('\0').filter(Boolean));
  const cache = new Map();
  // One cat-file batch per call instead of one git process per file keeps the check fast.
  const fetch = (paths) => {
    const want = paths.filter((p) => tree.has(p) && !cache.has(p));
    if (!want.length) return;
    const r = spawnSync('git', ['-C', repo, 'cat-file', '--batch'], { input: want.map((p) => `${sha}:${p}`).join('\n') + '\n', windowsHide: true, maxBuffer: 1024 * 1024 * 1024 });
    if (r.error || r.status !== 0) throw fail('GIT_FAILED', { args: ['cat-file'] });
    let at = 0;
    for (const p of want) {
      const nl = r.stdout.indexOf(10, at), size = Number(r.stdout.toString('utf8', at, nl).split(' ')[2]);
      cache.set(p, r.stdout.subarray(nl + 1, nl + 1 + size));
      at = nl + 1 + size + 1;
    }
  };
  fetch([...tree].filter((p) => p.startsWith('ops/ro-stack/') && TEXT.test(p)));
  const buf = (p) => {
    if (!tree.has(p)) return null;
    fetch([p]);
    return cache.get(p);
  };
  return {
    sha, has: (p) => tree.has(p), list: () => [...tree], buf, text: (p) => buf(p)?.toString('utf8') ?? null,
    grep(fixed) {
      const r = spawnSync('git', ['-C', repo, 'grep', '-l', '-F', '-e', fixed, sha, '--'], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
      return r.status === 0 ? r.stdout.split('\n').filter(Boolean).map((l) => l.slice(sha.length + 1)) : [];
    },
    grepRegex(re) {
      const r = spawnSync('git', ['-C', repo, 'grep', '-i', '-o', '-E', '-e', re, sha, '--'], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
      return r.status === 0 ? r.stdout.split('\n').filter(Boolean).map((l) => { const rest = l.slice(sha.length + 1), i = rest.indexOf(':'); return [rest.slice(0, i), rest.slice(i + 1)]; }) : [];
    },
  };
}

// Deploy IDs are one path segment, so an ID or LAST never reaches outside STATE_DIR.
const SAFE_ID = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
const stateRoot = (target) => path.join(target, ...STATE_DIR.split('/'));
const readOrNull = (file) => { try { return fs.readFileSync(file); } catch { return null; } };
// Real-path confinement: the nearest existing part of target/p, with junctions and symlinks
// resolved, must stay inside the real target directory.
export function insideTarget(target, p) {
  let root, real, cur = path.join(target, ...p.split('/'));
  try { root = fs.realpathSync(target); } catch { return false; }
  while (!fs.lstatSync(cur, { throwIfNoEntry: false })) cur = path.dirname(cur);
  try { real = fs.realpathSync(cur); } catch { return false; }
  const rel = path.relative(root, real);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function targetView(root) {
  const abs = (p) => path.join(root, ...p.split('/'));
  const buf = (p) => { try { return fs.readFileSync(abs(p)); } catch { return null; } };
  return { root, abs, has: (p) => fs.existsSync(abs(p)), buf, text: (p) => buf(p)?.toString('utf8') ?? null };
}

// The item = an explicit file list, or the diff of one range (one PR / one commit).
export function itemFiles(repo, { files, range }) {
  if (files?.length) return files.map((p) => ({ path: p.replace(/\\/g, '/').replace(/^\.\//, ''), op: 'write' }));
  if (!range) throw fail('ITEM_REQUIRED');
  const parts = git(repo, ['diff', '--no-renames', '--name-status', '-z', range, '--']).split('\0').filter(Boolean);
  const out = [];
  for (let i = 0; i < parts.length; i += 2) out.push({ path: parts[i + 1], op: parts[i] === 'D' ? 'delete' : 'write' });
  return out;
}

const IMPORT = /(?:^|[\s;])(?:import|export)\s+(?:([\w$*\s{},]+?)\s+from\s+)?['"](\.{1,2}\/[^'"]+)['"]/g;
const DYNAMIC = /import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;
const HTML_REF = /(?:src|href)\s*=\s*["']([^"'#?]+)/g;

function importNames(clause) {
  if (!clause || clause.includes('*')) return null;
  const names = [], brace = clause.match(/\{([^}]*)\}/);
  const head = clause.replace(/\{[^}]*\}/, '').replace(/,/g, ' ').trim();
  if (head) names.push('default');
  if (brace) for (const part of brace[1].split(',')) { const n = part.trim().split(/\s+as\s+/)[0].trim(); if (n) names.push(n); }
  return names;
}
// References of one file: relative imports (with the names they need) and HTML src/href.
export function references(file, text) {
  if (text == null) return [];
  const dir = P.dirname(file), out = [];
  if (CODE.test(file)) {
    for (const m of text.matchAll(IMPORT)) out.push({ path: P.normalize(P.join(dir, m[2])), names: /^\s*export/.test(m[0]) ? null : importNames(m[1]) });
    for (const m of text.matchAll(DYNAMIC)) out.push({ path: P.normalize(P.join(dir, m[1])), names: null });
  } else if (HTML.test(file)) {
    for (const m of text.matchAll(HTML_REF)) {
      const ref = m[1];
      if (/^[a-z]+:|^\/\//i.test(ref) || ref.startsWith('data:')) continue;
      // Same mapping as the Dashboard static handler: /ro/* -> publicRoot + pathname.slice(1).
      const p = ref.startsWith('/ro/') ? 'public' + ref : ref.startsWith('/')? 'ops/ro-stack/dashboard' + ref : P.join(dir, ref);
      out.push({ path: P.normalize(p), names: null });
    }
  }
  return out;
}
export function exportNames(text) {
  if (text == null) return null;
  if (/export\s*\*\s*from/.test(text)) return null;
  const names = new Set();
  for (const m of text.matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([\w$]+)/g)) names.add(m[1]);
  for (const m of text.matchAll(/export\s*\{([^}]*)\}/g)) for (const part of m[1].split(',')) { const n = part.trim().split(/\s+as\s+/).pop().trim(); if (n) names.add(n); }
  if (/export\s+default\b/.test(text)) names.add('default');
  return names;
}
// Node import closure of one service entry: these files need that service restarted.
export function closure(view, entry = DASHBOARD_ENTRY) {
  const seen = new Set(), stack = [entry];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f) || !view.has(f)) continue;
    seen.add(f);
    for (const r of references(f, view.text(f))) if (CODE.test(r.path)) stack.push(r.path);
  }
  return seen;
}

export function classify(p, backend) {
  if (p.includes('..') || P.isAbsolute(p)) return { tier: 'blocked', reason: 'PATH_OUTSIDE_ROOT' };
  const full = FULL_FLOW.find(([r]) => r.test(p));
  if (full) return { tier: 'full_flow', reason: full[1] };
  if (matches(NOT_SHIPPED, p)) return { tier: 'skip' };
  if (matches(DATA, p)) return { tier: 'data' };
  if (matches(CONFIG, p)) return { tier: 'config', scope: /(^|\/)conf\/battle\//.test(p) ? 'battle_conf' : 'conf' };
  const web = WEB_ROOTS.some((r) => p.startsWith(r));
  if (backend.has(p)) return { tier: 'backend', service: 'dashboard', shared: web };
  if (web) return { tier: 'web' };
  if (TOOLING_ROOTS.some((r) => p.startsWith(r))) return { tier: 'tooling' };
  return { tier: 'blocked', reason: 'UNCLASSIFIED_PATH' };
}

const routes = (t) => new Set([...(t ?? '').matchAll(/['"`](\/api\/[A-Za-z0-9_\-/.]+)/g)].map((m) => m[1]));
const emitted = (t) => new Set([...(t ?? '').matchAll(/event:\s*['"`]([\w-]+)['"`]/g)].map((m) => m[1]));
const listened = (t) => new Set([...(t ?? '').matchAll(/addEventListener\(\s*['"]([\w-]+)['"]/g)].map((m) => m[1]));
const tables = (t) => new Set([...(t ?? '').matchAll(/\b(?:FROM|INTO|UPDATE|JOIN)\s+`?([A-Za-z_]\w*)`?/gi)].map((m) => m[1]));
const configRefs = (file, t) => [...(t ?? '').matchAll(/['"](\.{1,2}\/[^'"\s]+\.(?:json|conf|ya?ml|txt))['"]/g)].map((m) => P.normalize(P.join(P.dirname(file), m[1])));

// Fast dependency check inside this item's impact radius. A BLOCK names the counterpart that
// exists in the source commit but is absent from the target, i.e. what must ship together.
export function dependencyCheck(src, tgt, items, backendSrc, backendTgt) {
  const t0 = performance.now(), blocks = [], warnings = [], referencers = {};
  const set = new Map(items.map((i) => [i.path, i]));
  const after = (p) => (set.has(p) ? (set.get(p).op === 'delete' ? null : src.text(p)) : tgt.text(p));
  const afterHas = (p) => (set.has(p) ? set.get(p).op !== 'delete' : tgt.has(p));
  const block = (code, file, detail) => blocks.push({ code, file, ...detail });
  const join = (files, read) => [...files].map(read).filter(Boolean).join('\n');
  const srcBackend = join(backendSrc, (p) => src.text(p));
  const postBackend = join(new Set([...backendTgt, ...items.filter((i) => i.tier === 'backend').map((i) => i.path)]), after);
  const liveWeb = () => {
    return src.list().filter((p) => WEB_ROOTS.some((r) => p.startsWith(r)) && !backendTgt.has(p) && /\.(m?js|html?)$/i.test(p) && tgt.has(p)).map((p) => [p, after(p)]);
  };
  let liveWebCache;
  for (const it of items) {
    if (!TEXT.test(it.path) || ['skip', 'full_flow', 'blocked'].includes(it.tier)) continue;
    const next = it.op === 'delete' ? null : src.text(it.path), prev = tgt.text(it.path);
    // Outbound: what the new file needs must exist after the deploy.
    for (const r of references(it.path, next)) {
      if (!afterHas(r.path)) { block(src.has(r.path) ? 'CO_DEPLOY_REQUIRED' : 'BROKEN_REFERENCE', it.path, { needs: r.path, reason: 'MISSING_IN_TARGET' }); continue; }
      if (!r.names) continue;
      const have = exportNames(after(r.path));
      const missing = have ? r.names.filter((n) => !have.has(n)) : [];
      if (!missing.length) continue;
      const srcHave = exportNames(src.text(r.path));
      block(srcHave && missing.every((n) => srcHave.has(n)) ? 'CO_DEPLOY_REQUIRED' : 'BROKEN_IMPORT', it.path, { needs: r.path, names: missing });
    }
    for (const c of configRefs(it.path, next)) if (!afterHas(c) && src.has(c)) block('CO_DEPLOY_REQUIRED', it.path, { needs: c, reason: 'CONFIG_MISSING_IN_TARGET' });
    // Inbound: live files that import this one must still find what they import.
    if (CODE.test(it.path) || HTML.test(it.path)) {
      const nextExports = exportNames(next), users = [], base = P.basename(it.path);
      // Candidates: source referencers plus live target-closure files that may still import it.
      for (const c of new Set([...src.grep(base), ...[...backendTgt].filter((x) => tgt.text(x)?.includes(base))])) {
        if (c === it.path || set.has(c) || matches(NOT_SHIPPED, c) || !tgt.has(c)) continue;
        const refs = references(c, tgt.text(c)).filter((r) => r.path === it.path);
        if (!refs.length) continue;
        users.push(c);
        if (it.op === 'delete') { block('IMPORTER_BREAKS', it.path, { importer: c, reason: 'DELETED' }); continue; }
        const missing = nextExports ? refs.flatMap((r) => r.names ?? []).filter((n) => !nextExports.has(n)) : [];
        if (missing.length) block('IMPORTER_BREAKS', it.path, { importer: c, names: [...new Set(missing)] });
      }
      if (users.length) referencers[it.path] = users;
    }
    // Front/back contract: API routes and SSE events.
    if (it.tier === 'web') {
      for (const r of routes(next)) {
        if (postBackend.includes(r)) continue;
        if (srcBackend.includes(r)) block('API_BACKEND_NOT_DEPLOYED', it.path, { route: r });
        else warnings.push({ code: 'API_ROUTE_UNRESOLVED', file: it.path, route: r });
      }
      for (const e of listened(next)) if (emitted(srcBackend).has(e) && !emitted(postBackend).has(e)) block('EVENT_BACKEND_NOT_DEPLOYED', it.path, { event: e });
    }
    if (it.tier === 'backend' && prev != null) {
      const goneRoutes = [...routes(prev)].filter((r) => !postBackend.includes(r));
      const goneEvents = [...emitted(prev)].filter((e) => !emitted(postBackend).has(e));
      if (goneRoutes.length || goneEvents.length) {
        liveWebCache ??= liveWeb();
        for (const [w, text] of liveWebCache) {
          for (const r of goneRoutes) if (text?.includes(r)) block('API_ROUTE_REMOVED_STILL_USED', it.path, { route: r, user: w });
          for (const e of goneEvents) if (listened(text).has(e)) block('EVENT_REMOVED_STILL_USED', it.path, { event: e, user: w });
        }
      }
    }
  }
  // Tables: a table declared only by a migration that is not live and not shipped needs that migration.
  const used = new Set(items.filter((i) => i.op !== 'delete' && /\.(m?js|cjs|sql)$/i.test(i.path) && !['skip', 'full_flow'].includes(i.tier)).flatMap((i) => [...tables(src.text(i.path))]));
  if (used.size) {
    const names = [...used].filter((n) => /^[A-Za-z_]\w*$/.test(n));
    const decl = new Map();
    for (const [file, hit] of src.grepRegex(`CREATE TABLE( IF NOT EXISTS)? \`?(${names.join('|')})([^A-Za-z0-9_]|$)`)) {
      const n = hit.match(/CREATE TABLE(?: IF NOT EXISTS)?\s+`?([A-Za-z_]\w*)/i)?.[1] ?? '';
      const key = names.find((x) => x.toLowerCase() === n.toLowerCase());
      if (key) (decl.get(key) ?? decl.set(key, new Set()).get(key)).add(file);
    }
    for (const [name, files] of decl) {
      const live = [...files].some((f) => (set.has(f) ? set.get(f).op !== 'delete' : tgt.has(f)));
      if (!live) block('TABLE_MIGRATION_NOT_DEPLOYED', [...items].find((i) => tables(src.text(i.path)).has(name))?.path ?? null, { table: name, declared_in: [...files] });
    }
  }
  return { blocks, warnings, referencers, duration_ms: Math.round(performance.now() - t0) };
}

const HOOK_FOR = { data: ['backup', 'applyData', 'dataCheck'], config: ['reload'], backend: ['restart'] };

export function planDeploy({ repo, target, files, range, ref, tables = [], hooks = {}, production = false }) {
  const t0 = performance.now();
  const src = sourceAt(repo, ref ?? (range ? range.split(/\.\.\.?/)[1] : 'HEAD')), tgt = targetView(target);
  const backendSrc = closure(src), backendTgt = closure(tgt);
  // A module the running target still imports needs the restart even if the source dropped that import.
  const backend = new Set([...backendSrc, ...backendTgt]);
  const items = itemFiles(repo, { files, range }).map((i) => ({ ...i, ...classify(i.path, backend) }));
  const blocks = [];
  if (/production/i.test(path.resolve(target)) && !production) blocks.push({ code: 'PRODUCTION_FLAG_REQUIRED', file: null });
  for (const t of tables) if (!/^[A-Za-z_]\w*$/.test(t)) blocks.push({ code: 'TABLE_NAME_INVALID', file: null, table: t });
  for (const i of items) {
    if (i.tier === 'blocked') blocks.push({ code: i.reason, file: i.path });
    if (i.tier === 'full_flow') blocks.push({ code: 'USE_FULL_FLOW', file: i.path, reason: i.reason });
    if (i.op === 'write' && i.tier !== 'skip' && !src.has(i.path)) blocks.push({ code: 'NOT_IN_SOURCE_COMMIT', file: i.path });
    if (!['skip', 'blocked', 'full_flow'].includes(i.tier) && !insideTarget(target, i.path)) blocks.push({ code: 'PATH_OUTSIDE_TARGET', file: i.path });
  }
  if (!insideTarget(target, STATE_DIR)) blocks.push({ code: 'PATH_OUTSIDE_TARGET', file: STATE_DIR });
  const shipped = items.filter((i) => !['skip', 'blocked', 'full_flow'].includes(i.tier));
  if (!shipped.length && !blocks.length) blocks.push({ code: 'NOTHING_TO_DEPLOY', file: null });
  const tiers = [...new Set(shipped.map((i) => i.tier))];
  const actions = [];
  if (tiers.includes('data')) actions.push({ kind: 'data', files: shipped.filter((i) => i.tier === 'data').map((i) => i.path) });
  for (const scope of new Set(shipped.filter((i) => i.tier === 'config').map((i) => i.scope)))
    actions.push({ kind: 'reload', scope, files: shipped.filter((i) => i.scope === scope).map((i) => i.path) });
  for (const service of new Set(shipped.filter((i) => i.tier === 'backend').map((i) => i.service))) actions.push({ kind: 'restart', service });
  for (const t of tiers) for (const h of HOOK_FOR[t] ?? []) if (typeof hooks[h] !== 'function') blocks.push({ code: 'HOOK_REQUIRED', file: null, hook: h, tier: t });
  const dep = dependencyCheck(src, tgt, shipped, backendSrc, backendTgt);
  blocks.push(...dep.blocks);
  const wide = tiers.includes('data') || shipped.some((i) => i.shared || i.path === DASHBOARD_ENTRY || (dep.referencers[i.path]?.length ?? 0) >= WIDE_REFERENCERS);
  const blocksToVerify = [...new Set([...shipped.map((i) => i.path), ...(wide ? Object.values(dep.referencers).flat() : [])])];
  return {
    schema: PLAN_SCHEMA, status: blocks.length ? 'BLOCK' : 'PASS', source_commit: src.sha, target: path.resolve(target),
    files: items, shipped: shipped.map((i) => i.path), tiers, actions, backup_required: tiers.includes('data'), tables,
    blocks, warnings: dep.warnings, impact: { wide, referencers: dep.referencers },
    verify: { blocks: blocksToVerify, smoke: [...SMOKE], widen: wide },
    duration_ms: Math.round(performance.now() - t0), dependency_check_ms: dep.duration_ms,
    _src: src,
  };
}

function writeAtomic(file, buf) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.single-item.tmp';
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, file);
}
const saveReceipt = (dir, r) => writeAtomic(path.join(dir, 'receipt.json'), redact(JSON.stringify(r, null, 2)) + '\n');
async function runActions(hooks, actions, receipt, { skipData = false } = {}) {
  for (const a of actions) {
    if (a.kind === 'data' && !skipData) {
      await hooks.applyData({ files: a.files, backup: receipt.backup });
      const c = await hooks.dataCheck({ files: a.files });
      if (!c?.ok) throw fail('DATA_CHECK_FAILED', c);
    }
    // Hook results (e.g. map-server restart exit code and readiness) are kept in the receipt.
    if (a.kind === 'reload') receipt.action_results.push({ kind: 'reload', scope: a.scope, result: (await hooks.reload({ scope: a.scope, files: a.files })) ?? null });
    if (a.kind === 'restart') receipt.action_results.push({ kind: 'restart', service: a.service, result: (await hooks.restart({ service: a.service })) ?? null });
  }
}
async function verify(hooks, request) {
  if (typeof hooks.verify !== 'function') return { ok: false, reason: 'VERIFY_HOOK_MISSING' };
  return (await hooks.verify(request)) ?? { ok: false };
}

export async function deploy(options) {
  const { target, hooks = {}, now = Date.now } = options;
  const plan = planDeploy(options), src = plan._src;
  delete plan._src;
  if (plan.status !== 'PASS') return { status: 'BLOCKED', plan };
  const tgt = targetView(target);
  const stem = twTime(now()).replace(/[-:]/g, '').slice(0, 15) + '-' + sha256(plan.shipped.join('\n') + src.sha).slice(0, 8);
  const state = stateRoot(target);
  fs.mkdirSync(state, { recursive: true });
  let id = stem;
  // A repeat or concurrent deploy of the same item in the same second must not overwrite the earlier
  // previous-version copy: a non-recursive mkdir claims the ID atomically, EEXIST takes the next one.
  for (let n = 2; ; n++) {
    try { fs.mkdirSync(path.join(state, id)); break; } catch (e) { if (e.code !== 'EEXIST') throw e; id = `${stem}-${n}`; }
  }
  const dir = path.join(state, id);
  fs.mkdirSync(path.join(dir, 'prev'));
  const receipt = { schema: RECEIPT_SCHEMA, id, status: 'PREPARED', started_at: twTime(now()), source_commit: src.sha, tiers: plan.tiers,
    actions: plan.actions, action_results: [], verify: plan.verify, backup: null, files: [] };
  // Player-data protection: the backup exists and is non-empty before anything is written.
  if (plan.backup_required) {
    let b;
    try { b = await hooks.backup({ files: plan.actions.find((a) => a.kind === 'data').files, dir, tables: plan.tables, item: options.item ?? id }); } catch (e) { b = { error: e.message }; }
    const ok = b?.path && fs.existsSync(b.path) && fs.statSync(b.path).size > 0;
    receipt.backup = ok ? { path: b.path, sha256: sha256(fs.readFileSync(b.path)), bytes: fs.statSync(b.path).size, tables: plan.tables } : null;
    if (!ok) { receipt.status = 'FAILED_BEFORE_WRITE'; receipt.error = 'BACKUP_FAILED'; receipt.backup_error = b?.error ?? null; saveReceipt(dir, receipt); return { status: receipt.status, id, receipt, plan }; }
  }
  for (const i of plan.files.filter((f) => plan.shipped.includes(f.path))) {
    const old = tgt.buf(i.path);
    if (old) writeAtomic(path.join(dir, 'prev', ...i.path.split('/')), old);
    receipt.files.push({ path: i.path, op: i.op, tier: i.tier, prev_sha256: old ? sha256(old) : null, prev_bytes: old ? old.length : null, next_sha256: i.op === 'delete' ? null : sha256(src.buf(i.path)) });
  }
  saveReceipt(dir, receipt);
  writeAtomic(path.join(state, 'LAST'), id + '\n');
  try {
    for (const f of receipt.files) {
      if (f.op === 'delete') fs.rmSync(tgt.abs(f.path), { force: true });
      else writeAtomic(tgt.abs(f.path), src.buf(f.path));
      const now2 = tgt.buf(f.path);
      if ((now2 ? sha256(now2) : null) !== f.next_sha256) throw fail('WRITE_HASH_MISMATCH', { path: f.path });
    }
    receipt.status = 'WRITTEN'; saveReceipt(dir, receipt);
    await runActions(hooks, plan.actions, receipt);
    const v = await verify(hooks, { ...plan.verify, files: plan.shipped, target });
    receipt.verification = v;
    if (!v.ok) throw fail('VERIFY_FAILED', v);
    receipt.status = 'DEPLOYED'; receipt.finished_at = twTime(now()); saveReceipt(dir, receipt);
    return { status: 'DEPLOYED', id, receipt, plan };
  } catch (e) {
    receipt.error = e.message; receipt.error_details = e.details ?? null; saveReceipt(dir, receipt);
    const rb = await rollback({ target, id, hooks, now });
    // Only a completed rollback counts as rolled back; any pending state is reported as such.
    const status = rb.status === 'ROLLED_BACK' ? 'FAILED_ROLLED_BACK' : 'FAILED_ROLLBACK_PENDING';
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'receipt.json'), 'utf8'));
    saved.deploy_result = status; saveReceipt(dir, saved);
    return { status, id, error: e.message, rollback: rb, plan };
  }
}

// One-click rollback: restore the previous version of every file of one deploy (default: last),
// re-run that deploy's reload/restart, and restore the player-data backup when one was taken.
// Only a fully completed rollback (ROLLED_BACK) is final; ROLLBACK_PENDING (a reload/restart or
// verification failed) and ROLLED_BACK_DATA_PENDING (no restoreData hook) are retried in full,
// except that a data backup already restored is not restored again.
export async function rollback({ target, id, hooks = {}, now = Date.now }) {
  const state = stateRoot(target);
  id ??= fs.readFileSync(path.join(state, 'LAST'), 'utf8').trim();
  if (!SAFE_ID.test(id)) throw fail('ROLLBACK_ID_INVALID', { id });
  if (!insideTarget(target, STATE_DIR)) throw fail('PATH_OUTSIDE_TARGET', { path: STATE_DIR });
  const dir = path.join(state, id), receipt = JSON.parse(fs.readFileSync(path.join(dir, 'receipt.json'), 'utf8'));
  if (receipt.status === 'ROLLED_BACK') return { status: 'ALREADY_ROLLED_BACK', id };
  if (receipt.status === 'FAILED_BEFORE_WRITE') return { status: 'NOTHING_WRITTEN', id };
  const tgt = targetView(target), restored = [], prev = new Map();
  const dataDone = receipt.rollback?.data === 'RESTORED', restoreData = receipt.backup && !dataDone && typeof hooks.restoreData === 'function';
  // Every stored previous version and the backup to restore must match the receipt before any write.
  for (const f of receipt.files) {
    if (f.path.includes('..') || P.isAbsolute(f.path) || !insideTarget(target, f.path)) throw fail('PATH_OUTSIDE_TARGET', { path: f.path });
    if (!f.prev_sha256) continue;
    const old = readOrNull(path.join(dir, 'prev', ...f.path.split('/')));
    if (!old) throw fail('ROLLBACK_COPY_MISSING', { path: f.path });
    if ((f.prev_bytes != null && old.length !== f.prev_bytes) || sha256(old) !== f.prev_sha256) throw fail('ROLLBACK_COPY_CORRUPT', { path: f.path });
    prev.set(f.path, old);
  }
  if (restoreData) {
    const b = readOrNull(receipt.backup.path);
    if (!b || b.length !== receipt.backup.bytes || sha256(b) !== receipt.backup.sha256) throw fail('BACKUP_CORRUPT', { path: receipt.backup.path });
  }
  for (const f of receipt.files) {
    if (f.prev_sha256) writeAtomic(tgt.abs(f.path), prev.get(f.path));
    else fs.rmSync(tgt.abs(f.path), { force: true });
    const nowBuf = tgt.buf(f.path);
    if ((nowBuf ? sha256(nowBuf) : null) !== f.prev_sha256) throw fail('ROLLBACK_HASH_MISMATCH', { path: f.path });
    restored.push(f.path);
  }
  let data = 'NONE', dataError = null;
  if (receipt.backup) {
    if (dataDone) data = 'RESTORED';
    else if (restoreData) {
      // A failed restore is recorded and keeps the rollback pending (retried in full) instead of aborting it.
      try { await hooks.restoreData({ backup: receipt.backup }); data = 'RESTORED'; } catch (e) { data = 'RESTORE_FAILED'; dataError = { error: e.message, details: e.details ?? null }; }
    } else data = 'BACKUP_KEPT_RESTORE_PENDING';
  }
  const steps = [];
  for (const a of receipt.actions) {
    try {
      let result = null;
      if (a.kind === 'reload' && hooks.reload) result = await hooks.reload({ scope: a.scope, files: a.files });
      if (a.kind === 'restart' && hooks.restart) result = await hooks.restart({ service: a.service });
      steps.push({ ...a, files: undefined, status: 'OK', result: result ?? null });
    } catch (e) { steps.push({ ...a, files: undefined, status: 'FAILED', error: e.message }); }
  }
  const v = await verify(hooks, { blocks: receipt.files.map((f) => f.path), smoke: [...SMOKE], widen: false, files: restored, target, rollback: true });
  receipt.rollback = { at: twTime(now()), restored, data, data_error: dataError, steps, verification: v, attempts: (receipt.rollback?.attempts ?? 0) + 1 };
  receipt.status = data === 'RESTORE_FAILED' || steps.some((s) => s.status === 'FAILED') || !v.ok ? 'ROLLBACK_PENDING'
    : data === 'BACKUP_KEPT_RESTORE_PENDING' ? 'ROLLED_BACK_DATA_PENDING' : 'ROLLED_BACK';
  if (receipt.status !== 'ROLLED_BACK') receipt.rollback.retry = `node ops/ro-stack/single-item-deploy.mjs rollback --target ${JSON.stringify(path.resolve(target))} --id ${id} --execute true`;
  saveReceipt(dir, receipt);
  return { status: receipt.status, id, restored, data, data_error: dataError, verification: v, attempts: receipt.rollback.attempts, retry: receipt.rollback.retry ?? null };
}

// Secrets the tool has loaded. Receipts and CLI output pass through redact(), so a value read
// from the TEST_PLAYER env file never reaches stdout, logs or receipts.
const SECRETS = new Set();
export const TEST_PLAYER_ENV = 'C:/Users/Administrator/.ro-secrets/test-player.env';
// test-player.env keys (confirmed by Codex 2026-10-14): exactly these two, no fallbacks.
export const TEST_PLAYER_KEYS = Object.freeze({ user: 'RO_TEST_PLAYER_USERNAME', password: 'RO_TEST_PLAYER_PASSWORD' });
export function redact(text) {
  let out = String(text);
  for (const v of SECRETS) for (const form of new Set([v, encodeURIComponent(v), JSON.stringify(v).slice(1, -1)])) out = out.split(form).join('[REDACTED]');
  return out;
}
export function readTestPlayer(file = TEST_PLAYER_ENV) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { throw fail('TEST_PLAYER_ENV_UNREADABLE'); }
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  const user = env[TEST_PLAYER_KEYS.user], password = env[TEST_PLAYER_KEYS.password];
  if (!user || !password) throw fail('TEST_PLAYER_CREDENTIALS_MISSING');
  SECRETS.add(user); SECRETS.add(password);
  return { user, password };
}

export const SMOKE_BLOCKED_CAUSE = 'TEST_PLAYER cannot start AFK: ownership conflict (HTTP 409 / ownership_conflict). '
  + 'The test account is not claimable by the player and needs an admin claim; the smoke never performs that claim.';

// Login + AFK smoke as TEST_PLAYER over the player API the Web client uses: login
// (POST /api/account), session readback, AFK loop, logout. When TEST_PLAYER is not idling, the
// smoke starts AFK automation itself (POST /api/automation {action:'start'}, the Web client's
// start button) and waits until GET /api/state?view=entry reports automation.running. The original
// state is restored in finally, also on failure: started here -> stopped again; already idling ->
// left idling.
export async function smokeLoginAfk({ origin, secretsFile = TEST_PLAYER_ENV, fetchImpl = fetch, timeoutMs = 15000,
  afkWaitMs = 60000, pollMs = 1000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let u;
  try { u = new URL(origin); } catch { throw fail('SMOKE_ORIGIN_REJECTED'); }
  if (u.username || u.password || !(u.protocol === 'https:' || (u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname)))) throw fail('SMOKE_ORIGIN_REJECTED');
  const { user, password } = readTestPlayer(secretsFile ?? TEST_PLAYER_ENV);
  const call = async (method, p, { body, cookie } = {}) => {
    const r = await fetchImpl(u.origin + p, { method, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let json = null;
    try { json = await r.json(); } catch { /* non-JSON body */ }
    return { status: r.status, json, setCookie: r.headers.get('set-cookie') ?? '' };
  };
  const result = { login: { status: 'FAIL' }, afk_loop: { status: 'FAIL' } };
  let cookie = null, wasRunning = null, started = false;
  const state = () => call('GET', '/api/state?view=entry', { cookie });
  const running = (s) => s.status === 200 && s.json?.automation?.running === true;
  // Same request as the Web client, including its single retry after a stale ownership revision.
  const automation = async (action) => {
    let r = await call('POST', '/api/automation', { body: { action }, cookie });
    if (r.json?.error === 'stale_revision') { await state(); r = await call('POST', '/api/automation', { body: { action }, cookie }); }
    const error = String(r.json?.error ?? '');
    // A start refused for ownership means the test account itself cannot idle (e.g. the character's
    // persistent_agent_state owner is not the player); only an admin claim fixes that, never the smoke.
    if (action === 'start' && (r.status === 409 || error === 'ownership_conflict'))
      throw fail('SMOKE_BLOCKED_TEST_ACCOUNT', { http: r.status, error, cause: SMOKE_BLOCKED_CAUSE });
    if (r.status !== 200 && r.status !== 202) throw fail(`AFK_${action.toUpperCase()}_REJECTED`, { http: r.status, error });
    return r.status;
  };
  const waitFor = async (want) => {
    for (const end = performance.now() + afkWaitMs; ;) {
      const s = await state();
      if (s.status === 200 && running(s) === want) return s;
      if (performance.now() >= end) return s;
      await sleep(pollMs);
    }
  };
  try {
    const t0 = performance.now(), login = await call('POST', '/api/account', { body: { username: user, password } });
    cookie = login.setCookie.match(/(?:^|[,;]\s*)(ro_session=[^;,\s]+)/)?.[1] ?? null;
    if (login.status !== 200 || !cookie) { result.login = { status: 'FAIL', http: login.status, error: String(login.json?.error ?? 'NO_SESSION') }; return result; }
    if (login.json?.registered) { result.login = { status: 'FAIL', error: 'UNEXPECTED_REGISTRATION' }; return result; }
    const session = await call('GET', '/api/session?view=entry', { cookie });
    const ok = session.status === 200 && session.json?.account?.characterId != null;
    result.login = { status: ok ? 'PASS' : 'FAIL', http: session.status, ms: Math.round(performance.now() - t0), has_character: session.json?.account?.characterId != null };
    if (!ok) return result;
    const t1 = performance.now(), before = await state();
    if (before.status !== 200) { result.afk_loop = { status: 'FAIL', http: before.status, error: 'STATE_UNREADABLE' }; return result; }
    wasRunning = running(before);
    result.afk_before = { running: wasRunning, mode: before.json?.automation?.mode ?? null };
    let s = before;
    if (!wasRunning) {
      // Marked before the request: a start that times out may still have taken effect.
      started = true;
      // A definite refusal (HTTP status received) changed nothing, so there is nothing to stop.
      try { result.afk_start = { http: await automation('start') }; } catch (e) { if (e.details?.http) started = false; throw e; }
      s = await waitFor(true);
    }
    result.afk_loop = { status: running(s) ? 'PASS' : 'FAIL', http: s.status, running: running(s), started_by_smoke: started,
      mode: s.json?.automation?.mode ?? null, online: s.json?.character?.online ?? null, ms: Math.round(performance.now() - t1) };
    return result;
  } catch (e) {
    result.error = e.message;
    if (e.details) result.error_details = e.details;
    if (e.details?.cause) result.error_message = e.details.cause;
    return result;
  } finally {
    if (started) {
      // Restore "not idling": stop what the smoke started, then confirm the loop is off.
      const restore = { action: 'stop', status: 'FAIL' };
      try { restore.http = await automation('stop'); } catch (e) { restore.error = e.message; restore.error_details = e.details; }
      try { const s = await waitFor(false); restore.running = running(s); restore.status = s.status === 200 && !restore.running ? 'PASS' : 'FAIL'; } catch (e) { restore.error ??= e.message; }
      result.afk_restore = restore;
    } else if (wasRunning) result.afk_restore = { action: 'none', status: 'PASS', running: true, note: 'LEFT_IDLING' };
    else if (wasRunning === false) {
      // Start refused: confirm the loop is still off without sending any further command.
      const restore = { action: 'none', status: 'FAIL', note: 'START_NOT_APPLIED' };
      try { const s = await state(); restore.running = running(s); restore.status = s.status === 200 && !restore.running ? 'PASS' : 'FAIL'; } catch (e) { restore.error = e.message; }
      result.afk_restore = restore;
    }
    if (cookie) result.logout = await call('DELETE', '/api/account', { cookie }).then((r) => r.status, () => 'FAILED');
    result.ok = result.login.status === 'PASS' && result.afk_loop.status === 'PASS' && result.afk_restore?.status === 'PASS';
    Object.assign(result, JSON.parse(redact(JSON.stringify(result))));
  }
}

// Command hooks from a JSON file: {"reload":[argv],"backup":[argv],"restore":[argv],"applyData":[argv],"dataCheck":[argv]}.
// No safe in-repo rAthena reload mechanism exists, so the operator supplies the command; the tool
// appends its arguments and runs it without a shell in the target directory; exit 0 = success.
// Production defaults: config -> map-server restart (mapRestartHook), data backup/restore ->
// mariadbBackupHooks. The readiness check stays an operator-supplied hook (commands.mapReady).
export function commandHooks(config, target) {
  for (const [name, argv] of Object.entries(config))
    if (!Array.isArray(argv) || !argv.length || !argv.every((x) => typeof x === 'string')) throw fail('COMMAND_CONFIG_INVALID', { name });
  const run = (name, extra) => {
    const argv = config[name];
    const r = spawnSync(argv[0], [...argv.slice(1), ...extra], { cwd: target, encoding: 'utf8', windowsHide: true, timeout: 600000 });
    if (r.error || r.status !== 0) throw fail(name.toUpperCase() + '_COMMAND_FAILED', { exit: r.status, out: redact(String(r.stderr || r.stdout || '').trim().slice(-300)) });
    return redact(String(r.stdout ?? '').trim().slice(-300));
  };
  const hooks = {};
  if (config.reload) hooks.reload = async ({ scope, files }) => ({ out: run('reload', ['--scope', scope, '--files', files.join(',')]) });
  // deploy() calls backup only for data items; rollback() restores that backup.
  if (config.backup) hooks.backup = async ({ files, dir }) => { const out = path.join(dir, 'player-data-backup.sql'); run('backup', ['--out', out, '--files', files.join(',')]); return { path: out }; };
  if (config.restore) hooks.restoreData = async ({ backup }) => ({ out: run('restore', ['--in', backup.path]) });
  if (config.applyData) hooks.applyData = async ({ files }) => ({ out: run('applyData', ['--files', files.join(',')]) });
  if (config.dataCheck) hooks.dataCheck = async ({ files }) => { try { return { ok: true, out: run('dataCheck', ['--files', files.join(',')]) }; } catch (e) { return { ok: false, error: e.message, details: e.details }; } };
  // Map-server readiness: exit 0 and a last stdout line of JSON {"char_connected":true,"online":N}.
  // TODO(G8L-216, 待 Codex 提供): the production readiness check command.
  if (config.mapReady) hooks.mapReady = async () => {
    const out = run('mapReady', []), j = JSON.parse(out.split(/\r?\n/).at(-1) || '{}');
    return { ready: j.char_connected === true, char_connected: j.char_connected === true, online: Number.isFinite(j.online) ? j.online : null };
  };
  return hooks;
}

// battle_conf changes need a map-server restart (@reloadbattleconf is unusable). The restart script
// is configurable and only its command line is wired here; this tool never reads the script.
// TODO(G8L-216, 待 Codex 提供): fixed script without the log-sharing exit error (--map-restart-script).
export const MAP_RESTART_SCRIPT = 'C:/Users/Administrator/.codex/worktrees/cardrate5d-deploy-run/restart-map-5d.ps1';
const runArgv = (argv) => {
  const r = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8', windowsHide: true, timeout: 900000 });
  return { exit: r.error ? null : r.status, out: redact(String(r.stdout || r.stderr || '').trim().slice(-300)) };
};
// preflight must exit 0 or nothing restarts. The restart's exit code is recorded but not trusted
// (known log-sharing exit error); success = mapReady reports char-server connected and the online
// count back to at least its pre-restart value within waitMs.
export function mapRestartHook({ script = MAP_RESTART_SCRIPT, mapReady, runCmd = runArgv, now = Date.now,
  waitMs = 300000, pollMs = 5000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  return async ({ scope, files }) => {
    if (typeof mapReady !== 'function') throw fail('MAP_READY_HOOK_REQUIRED');
    const ps = (...a) => ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...a];
    const evidenceName = `single-item-${twTime(now()).replace(/[-:]/g, '').slice(0, 15)}-${String(scope).replace(/[^A-Za-z0-9_-]/g, '_')}`;
    const before = await mapReady().catch(() => null);
    const preflight = runCmd(ps('-Action', 'preflight'));
    if (preflight.exit !== 0) throw fail('MAP_RESTART_PREFLIGHT_FAILED', { exit: preflight.exit, out: preflight.out });
    const restart = runCmd(ps('-Action', 'restart', '-EvidenceName', evidenceName));
    const want = before?.online ?? 0;
    for (const end = performance.now() + waitMs; ;) {
      const r = await mapReady().catch((e) => ({ ready: false, error: e.message }));
      if (r.ready && (r.online ?? 0) >= want)
        return { evidence_name: evidenceName, files, preflight_exit: 0, restart_exit: restart.exit, exit_code_trusted: false, online_before: before?.online ?? null, online_after: r.online };
      if (performance.now() >= end) throw fail('MAP_NOT_READY', { evidence_name: evidenceName, restart_exit: restart.exit, online_before: before?.online ?? null, last: r });
      await sleep(pollMs);
    }
  };
}

// TODO(G8L-216, 待 Codex 提供): first real-DB verification of this template.
// Player-data backup/restore template. UNTESTED against a real DB (stub-only rehearsal). Mirrors
// ro-stack.ps1: client found like Find-MariaDbClient, password passed only through the child's
// MYSQL_PWD like Invoke-MariaDb (source: RO_DB_ROOT_PASSWORD), never on argv or in output.
// Tables are per item (item manifest "tables"); backups go to <target>/.local/single-item-deploy/
// backups/<item>-<YYYYMMDDHHmmss>.sql.
export const BACKUP_DIR = `${STATE_DIR}/backups`;
export function findMariaDbBin(root = 'C:/Program Files') {
  const dirs = fs.existsSync(root) ? fs.readdirSync(root).filter((d) => d.startsWith('MariaDB ')).sort().reverse() : [];
  const hit = dirs.map((d) => path.join(root, d, 'bin')).find((b) => fs.existsSync(path.join(b, 'mariadb.exe')));
  if (!hit) throw fail('MARIADB_CLIENT_NOT_FOUND');
  return hit;
}
// dumpCmd / clientCmd (argv prefixes) replace the located clients, e.g. with stubs in rehearsal.
export function mariadbBackupHooks({ target, bin, dumpCmd, clientCmd, password = process.env.RO_DB_ROOT_PASSWORD, port = '3307', database = 'ragnarok', now = Date.now }) {
  const conn = ['--ssl=OFF', '--protocol=tcp', '-h', '127.0.0.1', '-P', String(port), '-u', 'root'];
  const exe = (name) => [path.join(bin ?? findMariaDbBin(), process.platform === 'win32' ? `${name}.exe` : name)];
  const run = (code, [file, ...pre], args, io) => {
    if (!password) throw fail('DB_PASSWORD_MISSING');
    SECRETS.add(password);
    const fd = fs.openSync(io.path, io.mode);
    try {
      const r = spawnSync(file, [...pre, ...args], { stdio: io.mode === 'r' ? [fd, 'pipe', 'pipe'] : ['ignore', fd, 'pipe'], env: { ...process.env, MYSQL_PWD: password }, windowsHide: true, timeout: 1800000, encoding: 'utf8' });
      if (r.error || r.status !== 0) throw fail(code, { exit: r.status, out: redact(String(r.stderr ?? '').trim().slice(-300)) });
    } finally { fs.closeSync(fd); }
  };
  return {
    async backup({ tables, item }) {
      if (!tables?.length) throw fail('DATA_TABLES_REQUIRED');
      const out = path.join(target, ...BACKUP_DIR.split('/'), `${String(item ?? 'item').replace(/[^A-Za-z0-9_-]/g, '_')}-${twTime(now()).replace(/[-:T]/g, '').slice(0, 14)}.sql`);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      run('BACKUP_COMMAND_FAILED', dumpCmd ?? exe('mariadb-dump'), [...conn, '--single-transaction', database, ...tables], { path: out, mode: 'w' });
      return { path: out, tables };
    },
    async restoreData({ backup }) {
      run('RESTORE_COMMAND_FAILED', clientCmd ?? exe('mariadb'), [...conn, database], { path: backup.path, mode: 'r' });
      return { restored: backup.path };
    },
  };
}

// Default hooks for the canonical Windows host. Hooks the item needs but that are absent block
// the plan (HOOK_REQUIRED); --commands <json> and --hooks <module.mjs> supply or override them.
export function defaultHooks(target, { smokeOrigin, secretsFile, mapReady, mapRestartScript, mariadbBin } = {}) {
  const ps = (action) => {
    const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(target, 'ops', 'ro-stack', 'dashboard-service.ps1'), action], { encoding: 'utf8', windowsHide: true, timeout: 180000 });
    return { ok: r.status === 0, out: String(r.stdout ?? '').trim().slice(-200) };
  };
  return {
    // Config reload only when a readiness check is supplied; otherwise config items stay HOOK_REQUIRED.
    ...(mapReady ? { reload: mapRestartHook({ script: mapRestartScript ?? MAP_RESTART_SCRIPT, mapReady }) } : {}),
    ...mariadbBackupHooks({ target, bin: mariadbBin }),
    async restart({ service }) {
      if (service !== 'dashboard') throw fail('UNKNOWN_SERVICE', { service });
      for (const a of ['stop', 'start']) if (!ps(a).ok) throw fail('RESTART_FAILED', { step: a });
    },
    async verify() {
      const checks = { health: ps('health'), probe: ps('probe') };
      checks.smoke = smokeOrigin ? await smokeLoginAfk({ origin: smokeOrigin, secretsFile }) : { ok: false, error: 'SMOKE_ORIGIN_REQUIRED' };
      return { ok: checks.health.ok && checks.probe.ok && checks.smoke.ok, checks };
    },
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [cmd, ...rest] = process.argv.slice(2);
  const a = Object.fromEntries(rest.flatMap((x, i, v) => (x.startsWith('--') ? [[x.slice(2), v[i + 1]]] : [])));
  const run = async () => {
    if (cmd === 'smoke') return smokeLoginAfk({ origin: a['smoke-origin'], secretsFile: a.secrets });
    if (!a.target) throw fail('TARGET_REQUIRED');
    const commands = a.commands ? commandHooks(JSON.parse(fs.readFileSync(a.commands, 'utf8')), a.target) : {};
    const hooks = { ...defaultHooks(a.target, { smokeOrigin: a['smoke-origin'], secretsFile: a.secrets, mapReady: commands.mapReady,
      mapRestartScript: a['map-restart-script'], mariadbBin: a['mariadb-bin'] }), ...commands,
      ...(a.hooks ? (await import(pathToFileURL(path.resolve(a.hooks)).href)).default : {}) };
    // Item manifest: {"id":"...","files":[...]|"range":"A...B","tables":[...]}; tables = player-data tables this item touches.
    const item = a.item ? JSON.parse(fs.readFileSync(a.item, 'utf8')) : {};
    const opts = { repo: a.repo ?? process.cwd(), target: a.target, files: a.files?.split(',').filter(Boolean) ?? item.files, range: a.range ?? item.range, ref: a.ref,
      tables: item.tables ?? [], item: item.id, hooks, production: a.production === 'true' };
    if (cmd === 'plan' || (cmd === 'deploy' && a.execute !== 'true')) { const p = planDeploy(opts); delete p._src; return p; }
    if (cmd === 'deploy') return deploy(opts);
    if (cmd === 'rollback' && a.execute === 'true') return rollback({ target: a.target, id: a.id, hooks });
    if (cmd === 'rollback') return { status: 'DRY_RUN', note: 'add --execute true' };
    throw fail('USAGE', { usage: 'plan|deploy|rollback --repo <src> --target <root> (--files a,b | --range A...B | --item item.json) [--ref sha] [--commands c.json] [--map-restart-script ps1] [--mariadb-bin dir] [--smoke-origin url] [--secrets env] [--hooks m.mjs] [--execute true] | smoke --smoke-origin url [--secrets env]' });
  };
  run().then((r) => { process.stdout.write(redact(JSON.stringify(r, null, 2)) + '\n'); process.exitCode = ['PASS', 'DEPLOYED', 'ROLLED_BACK', 'DRY_RUN'].includes(r.status) || r.ok === true ? 0 : 2; })
    .catch((e) => { process.stdout.write(redact(JSON.stringify({ status: 'ERROR', error: e.message, details: e.details ?? null })) + '\n'); process.exitCode = 1; });
}
