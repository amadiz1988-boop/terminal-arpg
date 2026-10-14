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
      const p = ref.startsWith('/ro/') ? 'public/' + ref.slice(4) : ref.startsWith('/') ? 'ops/ro-stack/dashboard' + ref : P.join(dir, ref);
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
      const nextExports = exportNames(next), users = [];
      for (const c of src.grep(P.basename(it.path))) {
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

export function planDeploy({ repo, target, files, range, ref, hooks = {}, production = false }) {
  const t0 = performance.now();
  const src = sourceAt(repo, ref ?? (range ? range.split(/\.\.\.?/)[1] : 'HEAD')), tgt = targetView(target);
  const backendSrc = closure(src), backendTgt = closure(tgt);
  const items = itemFiles(repo, { files, range }).map((i) => ({ ...i, ...classify(i.path, backendSrc) }));
  const blocks = [];
  if (/production/i.test(path.resolve(target)) && !production) blocks.push({ code: 'PRODUCTION_FLAG_REQUIRED', file: null });
  for (const i of items) {
    if (i.tier === 'blocked') blocks.push({ code: i.reason, file: i.path });
    if (i.tier === 'full_flow') blocks.push({ code: 'USE_FULL_FLOW', file: i.path, reason: i.reason });
    if (i.op === 'write' && i.tier !== 'skip' && !src.has(i.path)) blocks.push({ code: 'NOT_IN_SOURCE_COMMIT', file: i.path });
  }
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
    files: items, shipped: shipped.map((i) => i.path), tiers, actions, backup_required: tiers.includes('data'),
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
const saveReceipt = (dir, r) => writeAtomic(path.join(dir, 'receipt.json'), JSON.stringify(r, null, 2) + '\n');
async function runActions(hooks, actions, receipt, { skipData = false } = {}) {
  for (const a of actions) {
    if (a.kind === 'data' && !skipData) {
      await hooks.applyData({ files: a.files, backup: receipt.backup });
      const c = await hooks.dataCheck({ files: a.files });
      if (!c?.ok) throw fail('DATA_CHECK_FAILED', c);
    }
    if (a.kind === 'reload') await hooks.reload({ scope: a.scope, files: a.files });
    if (a.kind === 'restart') await hooks.restart({ service: a.service });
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
  let id = stem;
  // A repeat of the same item in the same second must not overwrite the earlier previous-version copy.
  for (let n = 2; fs.existsSync(path.join(target, ...STATE_DIR.split('/'), id)); n++) id = `${stem}-${n}`;
  const dir = path.join(target, ...STATE_DIR.split('/'), id);
  fs.mkdirSync(path.join(dir, 'prev'), { recursive: true });
  const receipt = { schema: RECEIPT_SCHEMA, id, status: 'PREPARED', started_at: twTime(now()), source_commit: src.sha, tiers: plan.tiers,
    actions: plan.actions, verify: plan.verify, backup: null, files: [] };
  // Player-data protection: the backup exists and is non-empty before anything is written.
  if (plan.backup_required) {
    let b;
    try { b = await hooks.backup({ files: plan.actions.find((a) => a.kind === 'data').files, dir }); } catch (e) { b = { error: e.message }; }
    const ok = b?.path && fs.existsSync(b.path) && fs.statSync(b.path).size > 0;
    receipt.backup = ok ? { path: b.path, sha256: sha256(fs.readFileSync(b.path)), bytes: fs.statSync(b.path).size } : null;
    if (!ok) { receipt.status = 'FAILED_BEFORE_WRITE'; receipt.error = 'BACKUP_FAILED'; saveReceipt(dir, receipt); return { status: receipt.status, id, receipt, plan }; }
  }
  for (const i of plan.files.filter((f) => plan.shipped.includes(f.path))) {
    const old = tgt.buf(i.path);
    if (old) writeAtomic(path.join(dir, 'prev', ...i.path.split('/')), old);
    receipt.files.push({ path: i.path, op: i.op, tier: i.tier, prev_sha256: old ? sha256(old) : null, next_sha256: i.op === 'delete' ? null : sha256(src.buf(i.path)) });
  }
  saveReceipt(dir, receipt);
  writeAtomic(path.join(target, ...STATE_DIR.split('/'), 'LAST'), id + '\n');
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
    return { status: 'FAILED_ROLLED_BACK', id, error: e.message, rollback: rb, plan };
  }
}

// One-click rollback: restore the previous version of every file of one deploy (default: last),
// re-run that deploy's reload/restart, and restore the player-data backup when one was taken.
export async function rollback({ target, id, hooks = {}, now = Date.now }) {
  const state = path.join(target, ...STATE_DIR.split('/'));
  id ??= fs.readFileSync(path.join(state, 'LAST'), 'utf8').trim();
  const dir = path.join(state, id), receipt = JSON.parse(fs.readFileSync(path.join(dir, 'receipt.json'), 'utf8'));
  if (receipt.status.startsWith('ROLLED_BACK')) return { status: 'ALREADY_ROLLED_BACK', id };
  if (receipt.status === 'FAILED_BEFORE_WRITE') return { status: 'NOTHING_WRITTEN', id };
  const tgt = targetView(target), restored = [];
  for (const f of receipt.files) {
    if (f.prev_sha256) {
      const old = fs.readFileSync(path.join(dir, 'prev', ...f.path.split('/')));
      if (sha256(old) !== f.prev_sha256) throw fail('ROLLBACK_COPY_CORRUPT', { path: f.path });
      writeAtomic(tgt.abs(f.path), old);
    } else fs.rmSync(tgt.abs(f.path), { force: true });
    const nowBuf = tgt.buf(f.path);
    if ((nowBuf ? sha256(nowBuf) : null) !== f.prev_sha256) throw fail('ROLLBACK_HASH_MISMATCH', { path: f.path });
    restored.push(f.path);
  }
  let data = 'NONE';
  if (receipt.backup) {
    if (typeof hooks.restoreData === 'function') { await hooks.restoreData({ backup: receipt.backup }); data = 'RESTORED'; } else data = 'BACKUP_KEPT_RESTORE_PENDING';
  }
  const steps = [];
  for (const a of receipt.actions) {
    try {
      if (a.kind === 'reload' && hooks.reload) await hooks.reload({ scope: a.scope, files: a.files });
      if (a.kind === 'restart' && hooks.restart) await hooks.restart({ service: a.service });
      steps.push({ ...a, files: undefined, status: 'OK' });
    } catch (e) { steps.push({ ...a, files: undefined, status: 'FAILED', error: e.message }); }
  }
  const v = await verify(hooks, { blocks: receipt.files.map((f) => f.path), smoke: [...SMOKE], widen: false, files: restored, target, rollback: true });
  receipt.rollback = { at: twTime(now()), restored, data, steps, verification: v };
  receipt.status = data === 'BACKUP_KEPT_RESTORE_PENDING' ? 'ROLLED_BACK_DATA_PENDING' : 'ROLLED_BACK';
  saveReceipt(dir, receipt);
  return { status: receipt.status, id, restored, data, verification: v };
}

// Default hooks for the canonical Windows host. Hooks the item needs but that are absent block
// the plan (HOOK_REQUIRED); --hooks <module.mjs> supplies or overrides them.
export function defaultHooks(target) {
  const ps = (action) => {
    const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(target, 'ops', 'ro-stack', 'dashboard-service.ps1'), action], { encoding: 'utf8', windowsHide: true, timeout: 180000 });
    return { ok: r.status === 0, out: String(r.stdout ?? '').trim().slice(-200) };
  };
  return {
    async restart({ service }) {
      if (service !== 'dashboard') throw fail('UNKNOWN_SERVICE', { service });
      for (const a of ['stop', 'start']) if (!ps(a).ok) throw fail('RESTART_FAILED', { step: a });
    },
    async verify() { const checks = { health: ps('health'), probe: ps('probe') }; return { ok: checks.health.ok && checks.probe.ok, checks }; },
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [cmd, ...rest] = process.argv.slice(2);
  const a = Object.fromEntries(rest.flatMap((x, i, v) => (x.startsWith('--') ? [[x.slice(2), v[i + 1]]] : [])));
  const run = async () => {
    if (!a.target) throw fail('TARGET_REQUIRED');
    const hooks = { ...defaultHooks(a.target), ...(a.hooks ? (await import(pathToFileURL(path.resolve(a.hooks)).href)).default : {}) };
    const opts = { repo: a.repo ?? process.cwd(), target: a.target, files: a.files?.split(',').filter(Boolean), range: a.range, ref: a.ref, hooks, production: a.production === 'true' };
    if (cmd === 'plan' || (cmd === 'deploy' && a.execute !== 'true')) { const p = planDeploy(opts); delete p._src; return p; }
    if (cmd === 'deploy') return deploy(opts);
    if (cmd === 'rollback' && a.execute === 'true') return rollback({ target: a.target, id: a.id, hooks });
    if (cmd === 'rollback') return { status: 'DRY_RUN', note: 'add --execute true' };
    throw fail('USAGE', { usage: 'plan|deploy|rollback --repo <src> --target <root> (--files a,b | --range A...B) [--ref sha] [--hooks m.mjs] [--execute true]' });
  };
  run().then((r) => { process.stdout.write(JSON.stringify(r, null, 2) + '\n'); process.exitCode = ['PASS', 'DEPLOYED', 'ROLLED_BACK', 'DRY_RUN'].includes(r.status) ? 0 : 2; })
    .catch((e) => { process.stdout.write(JSON.stringify({ status: 'ERROR', error: e.message, details: e.details ?? null }) + '\n'); process.exitCode = 1; });
}
