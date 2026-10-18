// Minimal scope of one deploy item (G8L-216). Every entry carries the reason it is in scope.
// Inputs are the item definition and the files of its source commit; nothing else is scanned.
import path from 'node:path';
import { fail, normalize, safeRel } from './source.mjs';

const P = path.posix;
export const CATEGORIES = Object.freeze(['web', 'static', 'backend', 'config', 'flag', 'native', 'npc', 'migration']);
export const DASHBOARD_ENTRY = 'ops/ro-stack/dashboard.mjs';
export const STACK_CONFIG = 'ops/ro-stack/stack.config.psd1';
// Default live path of the map-server binary under the stack root (ro-stack.ps1 $rathenaRoot).
export const MAP_BINARY = '.local/ro-stack/rathena/map-server.exe';

const NOT_SHIPPED = [[/^docs\//, 'documentation'], [/(^|\/)tests?\//, 'test file'], [/^scripts\/test-/, 'test script'],
  [/\.md$/i, 'documentation'], [/^\.github\//, 'CI config'], [/^archive\//, 'archive'], [/^private-assets\//, 'private asset record (shipped by its own release)']];
const CODE = /\.(mjs|js|cjs)$/i;
const STATIC = /\.(png|jpe?g|gif|webp|svg|ico|bmp|woff2?|ttf|otf|mp3|ogg|wav|webm|mp4|json|webmanifest)$/i;

// I-41 (design 3.7, T17b): a single-item deploy never writes the item_db chain, the N1 settings graph or the live rathena db/conf
// trees. Those go through the registered data-deploy flow (restart-map -CandidateDataManifest) so the chain is checked and
// registered. Target paths are stack-root relative, so the live rathena trees are matched under .local/ro-stack/rathena/; the
// bare forms below are the rathena-relative names of the chain itself (db/item_db.yml, db/re/item_db*.yml, db/import/item_db.yml)
// and of the two N1 root files. A bare conf/battle/*.conf is deliberately not matched: stack-relative conf/ is an existing
// config-item path (tests/test-krm-single-item-deploy.mjs); the live battle confs are caught by the .local prefix.
export const ITEMDB_GUARD_CODE = 'ITEMDB_PATH_REQUIRES_MAPDATA_DEPLOY';
const RATHENA_LIVE = '.local/ro-stack/rathena/';
const ITEMDB_BARE = [/^db\/(?:[^/]+\/)*item_db[^/]*\.yml$/, /^conf\/battle_athena\.conf$/, /^conf\/import\/battle_conf\.txt$/];
export function isItemDbGuardedPath(p) {
  const rel = normalize(p).replace(/\/{2,}/g, '/').toLowerCase();
  if (rel.startsWith(RATHENA_LIVE)) {
    const tail = rel.slice(RATHENA_LIVE.length);
    if (tail.startsWith('db/') || tail.startsWith('conf/')) return true;
  }
  return ITEMDB_BARE.some((re) => re.test(rel));
}

// Requirement keys checked against the live target: map = map-server online and char connected.
const NEEDS = { dashboard: 'dashboard', map: 'map' };

function inferCategory(files) {
  if (files.every((f) => f.startsWith('npc/'))) return 'npc';
  if (files.every((f) => /\.sql$/i.test(f))) return 'migration';
  if (files.every((f) => f.startsWith('conf/') || f === STACK_CONFIG)) return 'config';
  if (files.every((f) => STATIC.test(f))) return 'static';
  return 'web';
}

const IMPORT = /(?:^|[\s;])(?:import|export)\s+(?:[\w$*\s{},]+?\s+from\s+)?['"](\.{1,2}\/[^'"]+)['"]/g;
const DYNAMIC = /import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;
export function relativeImports(file, text) {
  if (text == null || !CODE.test(file)) return [];
  const dir = P.dirname(file);
  return [...text.matchAll(IMPORT), ...text.matchAll(DYNAMIC)].map((m) => P.normalize(P.join(dir, m[1])));
}

// Files the Dashboard process loads: walk relative imports from its entry only (not an importer
// search). Returns file -> parent, so a reason can show the import chain.
export function dashboardChain(src, entry = DASHBOARD_ENTRY) {
  const parent = new Map([[entry, null]]), stack = [entry];
  while (stack.length) {
    const f = stack.pop(), refs = relativeImports(f, src.text(f));
    src.load(refs.filter((r) => !parent.has(r)));
    for (const r of refs) if (!parent.has(r) && src.has(r)) { parent.set(r, f); stack.push(r); }
  }
  return parent;
}
const chainOf = (parent, f) => { const out = []; for (let c = f; c; c = parent.get(c)) out.unshift(P.basename(c)); return out.join(' -> '); };

// SQL statements -> touched tables. Only statement heads are parsed, so column names such as
// created_at never count; unrecognised statements are reported, never guessed.
const SQL_HEADS = [
  [/^CREATE\s+(?:TEMPORARY\s+)?TABLE\s+(IF\s+NOT\s+EXISTS\s+)?`?(\w+)`?/i, (m) => ({ name: m[2], action: m[1] ? 'create_if_not_exists' : 'create' })],
  [/^ALTER\s+TABLE\s+`?(\w+)`?/i, (m) => ({ name: m[1], action: 'alter' })],
  [/^(?:INSERT|REPLACE)\s+(?:IGNORE\s+)?(?:INTO\s+)?`?(\w+)`?/i, (m) => ({ name: m[1], action: 'write_rows' })],
  [/^UPDATE\s+`?(\w+)`?/i, (m) => ({ name: m[1], action: 'write_rows' })],
  [/^DELETE\s+FROM\s+`?(\w+)`?/i, (m) => ({ name: m[1], action: 'write_rows' })],
  [/^TRUNCATE\s+(?:TABLE\s+)?`?(\w+)`?/i, (m) => ({ name: m[1], action: 'write_rows' })],
  [/^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?`?(\w+)`?/i, (m) => ({ name: m[1], action: 'drop' })],
  [/^CREATE\s+(?:UNIQUE\s+)?INDEX\s+`?\w+`?\s+ON\s+`?(\w+)`?/i, (m) => ({ name: m[1], action: 'alter' })],
];
export function parseSql(text) {
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*(--|#).*$/gm, '');
  const statements = [], unparsed = [];
  let cur = '', quote = null;
  for (const ch of clean) {
    if (quote) { if (ch === quote) quote = null; } else if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if (ch === ';') { if (cur.trim()) statements.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) statements.push(cur.trim());
  const tables = [];
  for (const s of statements) {
    const hit = SQL_HEADS.map(([re, f]) => [s.match(re), f]).find(([m]) => m);
    if (hit) tables.push(hit[1](hit[0]));
    else if (!/^SET\s/i.test(s)) unparsed.push(s.slice(0, 80));
  }
  return { tables, unparsed, statements: statements.length };
}

// One KEY=VALUE line (env files) or `Key = value` (psd1). Returns null when the key is absent.
export function editFlag(text, key, value) {
  const re = new RegExp(`^([ \\t]*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[ \\t]*=[ \\t]*)(.*?)([ \\t]*)$`, 'm');
  const m = text.match(re);
  if (!m) return null;
  return { before: m[2], text: text.replace(re, `$1${value}$3`) };
}

// Scope of one item. `item` is the item definition merged with CLI overrides.
export function deriveScope(src, item) {
  const entries = [], skipped = [], prereqs = [], warnings = [], imports = [], restarts = new Map(), needs = new Map();
  const restart = (service, reason) => { if (!restarts.has(service)) restarts.set(service, []); restarts.get(service).push(reason); };
  const need = (key, reason) => { if (!needs.has(key)) needs.set(key, reason); };
  const files = (item.fileList ?? []).map((f) => ({ ...f, path: normalize(f.path) }));
  const category = item.category ?? inferCategory(files.map((f) => f.path));
  if (!CATEGORIES.includes(category)) throw fail('CATEGORY_UNKNOWN', { category });
  const from = item.range ? `changed in ${item.range}` : 'listed in the item';

  if (['web', 'static', 'backend', 'config', 'npc'].includes(category)) {
    let chain = null;
    for (const f of files) {
      if (!safeRel(f.path)) { prereqs.push({ code: 'PATH_OUTSIDE_REPO', path: f.path }); continue; }
      const skip = NOT_SHIPPED.find(([re]) => re.test(f.path));
      if (skip) { skipped.push({ path: f.path, reason: `not shipped: ${skip[1]}` }); continue; }
      if (isItemDbGuardedPath(f.path)) { prereqs.push({ code: ITEMDB_GUARD_CODE, path: f.path }); continue; }
      if (f.op === 'write' && !src.has(f.path)) { prereqs.push({ code: 'NOT_IN_SOURCE_COMMIT', path: f.path }); continue; }
      entries.push({ kind: 'file', path: f.path, op: f.op, reason: `${from}; content from ${src.sha.slice(0, 8)}` });
      if (f.path.startsWith('npc/')) restart('map', 'npc scripts load at map-server start');
      else if (f.path.startsWith('conf/') || /\.conf$/i.test(f.path)) restart('map', 'rAthena conf is read at map-server start (@reloadbattleconf unusable)');
      else if (f.path === STACK_CONFIG) restart('dashboard', 'dashboard-service.ps1 reads stack.config.psd1 at start');
      else if (CODE.test(f.path) && f.path.startsWith('ops/ro-stack/')) {
        chain ??= dashboardChain(src);
        if (chain.has(f.path)) restart('dashboard', `${f.path} is loaded by the Dashboard process (${chainOf(chain, f.path)})`);
      }
    }
    if (category === 'config' && item.service) restart(item.service, 'service named by the config item');
    // Outbound imports of shipped code; the plan checks them against the target (warnings only).
    for (const e of entries.filter((x) => x.op === 'write' && CODE.test(x.path)))
      for (const r of relativeImports(e.path, src.text(e.path)))
        if (!entries.some((x) => x.path === r)) imports.push({ file: e.path, needs: r });
  }

  if (category === 'flag') {
    const { file, key, service = 'dashboard' } = item.flag ?? {};
    if (!file || !safeRel(normalize(file))) prereqs.push({ code: 'FLAG_FILE_REQUIRED', hint: '--flag-file <target-relative path>' });
    if (!key) prereqs.push({ code: 'FLAG_KEY_REQUIRED' });
    if (item.value == null) prereqs.push({ code: 'FLAG_VALUE_REQUIRED', hint: '--value <v>' });
    else if (/[\r\n]/.test(String(item.value))) prereqs.push({ code: 'FLAG_VALUE_INVALID' });
    if (file && isItemDbGuardedPath(file)) prereqs.push({ code: ITEMDB_GUARD_CODE, path: normalize(file) });
    else if (file && key) entries.push({ kind: 'flag', path: normalize(file), key, value: item.value == null ? null : String(item.value), reason: `one ${key} line in ${normalize(file)}` });
    restart(service, `${service} reads ${key} at start`);
  }

  if (category === 'native') {
    const target = normalize(item.binary?.target ?? MAP_BINARY);
    if (!item.binaryPath) prereqs.push({ code: 'BINARY_PATH_REQUIRED', hint: '--binary <built map-server.exe>' });
    if (!safeRel(target)) prereqs.push({ code: 'PATH_OUTSIDE_TARGET', path: target });
    entries.push({ kind: 'binary', path: target, source: item.binaryPath ?? null, reason: 'map-server binary of this item' });
    restart('map', 'a new map-server binary loads only on restart');
  }

  if (category === 'migration') {
    for (const f of files) {
      if (!/\.sql$/i.test(f.path)) { skipped.push({ path: f.path, reason: 'not SQL; ship it as its own item' }); continue; }
      if (!src.has(f.path)) { prereqs.push({ code: 'NOT_IN_SOURCE_COMMIT', path: f.path }); continue; }
      const sql = parseSql(src.text(f.path));
      entries.push({ kind: 'sql', path: f.path, statements: sql.statements, reason: `${from}; run once against the main database` });
      for (const u of sql.unparsed) warnings.push({ code: 'SQL_STATEMENT_UNPARSED', file: f.path, statement: u });
      const seen = new Map();
      for (const t of sql.tables) if (!seen.has(t.name)) seen.set(t.name, t.action);
      for (const [name, action] of seen) entries.push({ kind: 'table', name, action, sql: f.path, reason: `${action} statement in ${f.path}` });
    }
    need('db', 'migration runs against MariaDB');
  }

  for (const s of restarts.keys()) need(NEEDS[s] ?? s, `restarted by this item: ${restarts.get(s)[0]}`);
  if (['web', 'static'].includes(category) && !restarts.size) need('dashboard', 'the Dashboard serves these files from disk on every request');
  if (!entries.length && !prereqs.length) prereqs.push({ code: 'NOTHING_TO_DEPLOY' });
  return {
    category, entries, skipped, warnings, prereqs, imports,
    restarts: [...restarts].map(([service, reasons]) => ({ kind: 'service', service, action: 'restart', reason: reasons[0], ...(reasons.length > 1 ? { also: reasons.slice(1) } : {}) })),
    needs: [...needs].map(([service, reason]) => ({ service, reason })),
  };
}
