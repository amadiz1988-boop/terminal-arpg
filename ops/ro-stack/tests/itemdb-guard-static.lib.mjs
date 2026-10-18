// G8L-211 I-41 static scanners for tests/test-itemdb-guard-static.mjs (design 1.2 T17b, 6.1 T17d, T34). Pure: reads text under a root.
// Every function takes the root directory, so fixture trees can be scanned without touching the real repo.
import fs from 'node:fs';
import path from 'node:path';

const SEP = '[\\\\/]+';
const NAME = '[\\w.\\-]+';

// ---- candidate files -------------------------------------------------------------------------------------------------------
const SKIP_DIRS = new Set(['.git', 'node_modules', '.local', '.next', 'dist', 'build', 'coverage', '.vs', 'x64', 'obj']);
const CODE_EXT = /\.(ps1|psm1|mjs|cjs|js|cmd|bat|sh|py)$/i;
// Test code writes fixtures on purpose and is the only place allowed to name the internal identity seams (T17d); it is scanned
// separately by the T17d rules, never by the production write scan.
export const isTestFile = (rel) => /(^|\/)(tests?|__tests__)\//i.test(rel) || /(^|\/)(test-[^/]*|[^/]*\.test\.[^/.]+)$/i.test(rel);

export function listCodeFiles(root, { includeTests = false } = {}) {
  const out = [];
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), r); }
      else if (e.isFile() && CODE_EXT.test(e.name) && (includeTests || !isTestFile(r))) out.push(r);
    }
  };
  walk(root, '');
  return out.sort();
}

export const readText = (root, rel) => fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8');

// Lines of a file with comment-only lines blanked (line numbers stay). Comments describe paths; they never write them.
const SHELL_EXT = /\.(ps1|psm1|cmd|bat|sh)$/i, JS_EXT = /\.(mjs|cjs|js)$/i;
export function codeLines(text, rel) {
  const comment = JS_EXT.test(rel) ? /^\s*(\/\/|\/\*|\*)/ : /\.(cmd|bat)$/i.test(rel) ? /^\s*(rem\b|::)/i : /^\s*#/;
  return text.split(/\r?\n/).map((l) => (comment.test(l) ? '' : l));
}

// ---- T17b: writes to the item_db chain, N1 conf, import trees, production-slot.json, git checkout/apply on rathena -----------
// A guarded path is a hit when a write primitive sits within WINDOW lines of it, or when the line assigns a variable that a write
// line uses (`$p = Join-Path ... 'db/import/x'` ... `Set-Content $p`). Reads of a guarded path are not hits. Files that appear in
// the allowlist are scanned at FILE level instead: every guarded path anywhere in them is a hit, so an allowed writer cannot grow
// new targets (a path table such as HUB_TARGETS is written by a loop far away from the table).
const WINDOW = 2;
const WRITE_LINE = new RegExp([
  'Set-Content', 'Add-Content', 'Out-File', 'Copy-Item', 'Move-Item', 'Remove-Item', 'New-Item', 'Rename-Item', 'Clear-Content', 'Expand-Archive',
  '\\.Save\\(', '\\[(?:System\\.)?IO\\.File\\]::(?:Write|Append|Copy|Move|Delete|Replace|Create|Open|SetAttributes)', 'WriteAll(?:Text|Bytes|Lines)', 'AppendAll(?:Text|Lines)',
  'robocopy', 'xcopy',
  'writeFile', 'appendFile', 'copyFile', 'cpSync', 'renameSync', '\\brename\\(', 'unlinkSync', '\\bunlink\\(', 'rmSync', 'createWriteStream', 'truncateSync', 'symlinkSync',
  'Write-[A-Za-z]*(?:File|Atomic)\\b',
  '^\\s*(?:copy|move|del|erase)\\s',
].join('|'), 'i');
// Shell redirection only counts in shell languages (in JS `>` is a comparison).
const REDIRECT_LINE = /(?:^|[^<>=-])>>?\s*["'%$\w.\\/]/;
const isWriteLine = (line, rel) => WRITE_LINE.test(line) || (SHELL_EXT.test(rel) && REDIRECT_LINE.test(line));
const READ_LINE = /Get-Content|readFileSync|\breadFile\b|ReadAll(?:Text|Lines|Bytes)|Test-Path|existsSync|Import-PowerShellDataFile|Select-String/i;
const ASSIGN =/^\s*(?:(?:const|let|var)\s+([A-Za-z_]\w*)\s*=|\$([A-Za-z_]\w*)\s*=)/;

const GUARDED_SOURCE = '(?<![\\w.\\-])(?:' + [
  `(?:db${SEP}(?:${NAME}${SEP})*)?item_db${NAME}\\.yml`,
  `db${SEP}import(?:${SEP}${NAME})?`,
  `conf${SEP}import(?:${SEP}${NAME})?`,
  `conf${SEP}battle_athena\\.conf`,
  `conf${SEP}battle(?:${SEP}${NAME})?`,
  'production-slot\\.json',
].join('|') + ')';

export const RATHENA_PREFIX = '.local/ro-stack/rathena/';
export function normalizeGuardedPath(token) {
  const t = token.replace(/[\\/]+/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
  if (t.toLowerCase().startsWith(RATHENA_PREFIX)) return t;
  if (/^(db|conf)\//i.test(t)) return RATHENA_PREFIX + t;
  return t;
}

function nearWrite(lines, i, rel) {
  for (let k = Math.max(0, i - WINDOW); k <= Math.min(lines.length - 1, i + WINDOW); k++) if (isWriteLine(lines[k], rel)) return true;
  // Variable flow: the line (or the statement start up to 3 lines above) assigns a name that a write line uses.
  for (let k = i; k >= Math.max(0, i - 3); k--) {
    const m = lines[k].match(ASSIGN);
    if (!m) continue;
    // `x = read(path)` holds file content, not the path: a later write of x is not a write to that path.
    if (READ_LINE.test(lines[k])) return false;
    const name = m[1] ?? m[2], use = new RegExp(m[2] ? `\\$${name}\\b` : `\\b${name}\\b`);
    return lines.some((l, j) => j !== k && isWriteLine(l, rel) && use.test(l));
  }
  return false;
}

// fileLevel: Set of files scanned at file level (the allowlisted writers).
// git checkout/apply is a hit in any file that talks about rathena at all (the target is usually passed in as a variable).
export function scanWriters(root, files = listCodeFiles(root), fileLevel = new Set()) {
  const hits = [];
  for (const rel of files) {
    const text = readText(root, rel);
    const lines = codeLines(text, rel);
    const seen = new Set();
    lines.forEach((line, i) => {
      // path.join(root, 'conf', 'battle', 'x.conf') names the path in separate string arguments: fold them into one.
      for (const m of line.replace(/['"`]\s*,\s*['"`]/g, '/').matchAll(new RegExp(GUARDED_SOURCE, 'gi'))) {
        const norm = normalizeGuardedPath(m[0]);
        if (seen.has(norm)) continue;
        if (fileLevel.has(rel) || nearWrite(lines, i, rel)) { seen.add(norm); hits.push({ file: rel, kind: 'path', path: norm, line: i + 1 }); }
      }
      const g = line.match(/\bgit\b[^\n]*\b(checkout|apply)\b/i);
      if (g && /rathena/i.test(text) && !seen.has(`git ${g[1].toLowerCase()}`)) {
        seen.add(`git ${g[1].toLowerCase()}`);
        hits.push({ file: rel, kind: 'git', path: `git ${g[1].toLowerCase()}`, line: i + 1 });
      }
    });
  }
  return hits;
}

// allowlist = [{file, reason, paths:[exact normalized paths], git:[exact 'git checkout'|'git apply']}]. Exact strings only.
export function checkAllowlist(hits, allow) {
  const byFile = new Map(allow.map((a) => [a.file, a]));
  const violations = [], used = new Map(allow.map((a) => [a.file, new Set()]));
  for (const h of hits) {
    const a = byFile.get(h.file);
    const list = a ? (h.kind === 'git' ? a.git ?? [] : a.paths ?? []) : [];
    // `any: true` is for the registered-flow writers whose targets come from a manifest at run time; it never covers git.
    if (list.includes(h.path) || (a?.any === true && h.kind === 'path')) used.get(h.file).add(`${h.kind}:${h.path}`);
    else violations.push(h);
  }
  return { violations, used };
}


// ---- T17d: internal identity seams and the machine marker path ---------------------------------------------------------------
// `-HostFacts`, `-MarkerPath` and `New-ProductionMarker ... -Path` may be CALLED only from ops/ro-stack/tests/**. How a call differs
// from a definition: a definition is `param(... [type]$HostFacts ...)`; it never carries the dash-name form, so it is never matched.
// A call is the dash-name followed by an argument. Comment lines are ignored. `New-ProductionMarker` counts only when `-Path` is in
// the same statement (the line or its backtick continuation). A library that forwards its own parameter or its own query result
// to its own helper is a delegation, not a caller: each one is listed by (file, seam, exact argument) with a reason in the test.
export function scanSeamCallers(root, files = listCodeFiles(root, { includeTests: true })) {
  const hits = [];
  for (const rel of files) {
    if (/^ops\/ro-stack\/tests\//.test(rel)) continue;
    const lines = codeLines(readText(root, rel), rel);
    lines.forEach((line, i) => {
      for (const m of line.matchAll(/(?<![\w$-])-(HostFacts|MarkerPath|TestSeam)\b[:\s]*([^\s,;)]+)/gi)) hits.push({ file: rel, line: i + 1, seam: m[1], arg: m[2] });
      if (/New-ProductionMarker\b/.test(line) && !/^\s*function\s/i.test(line)) {
        let stmt = line, j = i;
        while (/`\s*$/.test(stmt) && j + 1 < lines.length) stmt = stmt.replace(/`\s*$/, ' ') + lines[++j];
        const p = stmt.match(/(?<![\w$-])-Path\b[:\s]*([^\s,;)]+)/i);
        if (p) hits.push({ file: rel, line: i + 1, seam: 'New-ProductionMarker -Path', arg: p[1] });
      }
    });
  }
  return hits;
}
// The demo-watchdog test seam is honoured only while ITEMDB_WATCHDOG_TEST_SEAM=1 is in the process environment (control ruling 2026-10-19).
// Outside ops/ro-stack/tests/** nothing may set it: no assignment, no SetEnvironmentVariable, no `set`/`export`, no env-map entry.
export const WATCHDOG_SEAM_ENV = 'ITEMDB_WATCHDOG_TEST_SEAM';
export function scanSeamEnvSetters(root, files = listCodeFiles(root, { includeTests: true })) {
  const hits = [];
  const name = WATCHDOG_SEAM_ENV;
  const setter = new RegExp(`${name}['"\\]]*\\s*(?:=|:\\s*['"\\d$])|SetEnvironmentVariable\\s*\\([^)]*${name}|\\b(?:set|export|setx)\\s+${name}\\b|Env:[\\\\/]?${name}\\s*=`, 'i');
  for (const rel of files) {
    if (/^ops\/ro-stack\/tests\//.test(rel)) continue;
    codeLines(readText(root, rel), rel).forEach((line, i) => { if (setter.test(line)) hits.push({ file: rel, line: i + 1, seam: name, arg: line.trim().slice(0, 80) }); });
  }
  return hits;
}
export function checkSeamCallers(hits, delegations) {
  const ok = new Set(delegations.map((d) => `${d.file}|${d.seam}|${d.arg}`));
  return hits.filter((h) => !ok.has(`${h.file}|${h.seam}|${h.arg}`));
}

// The literal machine path may appear only between the SLOT ANCHORS markers of slot-identity.lib.ps1, in tests, and in docs.
const MARKER_DIR = /C:[\\/]+ProgramData[\\/]+GhostIsland/i;
const TEXT_EXT = /\.(ps1|psm1|psd1|mjs|cjs|js|ts|tsx|cmd|bat|sh|py|json|ya?ml|conf|txt)$/i;
const MARKER_SKIP_DIRS = new Set([...SKIP_DIRS, 'docs', 'archive', 'public', 'private-assets', 'assets', 'third_party']);
export function listTextFiles(root) {
  const out = [];
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!MARKER_SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), r); }
      else if (e.isFile() && TEXT_EXT.test(e.name) && e.name !== 'package-lock.json') out.push(r);
    }
  };
  walk(root, '');
  return out.sort();
}
export function scanMarkerLiteral(root, files = listTextFiles(root)) {
  const hits = [];
  for (const rel of files) {
    if (/^ops\/ro-stack\/tests\//.test(rel)) continue;
    let text = readText(root, rel);
    if (rel === 'ops/ro-stack/slot-identity.lib.ps1') {
      const m = text.match(/^[ \t]*# BEGIN SLOT ANCHORS[^\n]*\n[\s\S]*?^[ \t]*# END SLOT ANCHORS[^\n]*$/m);
      if (m) text = text.replace(m[0], m[0].replace(/[^\n]/g, ' '));
    }
    text.split(/\r?\n/).forEach((line, i) => { if (MARKER_DIR.test(line)) hits.push({ file: rel, line: i + 1, text: line.trim().slice(0, 160) }); });
  }
  return hits;
}

// ---- T34: production values mirrored outside slot-identity.lib.ps1 must stay inside the anchor constants ------------------------
// Anchors are read from the real Get-SlotAnchors (child powershell, hidden, bounded) so the test compares against the code, not a copy.
export function loadSlotAnchors(root, spawnSync) {
  const lib = path.join(root, 'ops', 'ro-stack', 'slot-identity.lib.ps1').replace(/'/g, "''");
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
    `. '${lib}'; Get-SlotAnchors | ConvertTo-Json -Depth 6 -Compress`], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  if (r.status !== 0) throw new Error('anchors not readable: ' + (r.stderr || r.stdout));
  return JSON.parse(r.stdout);
}

// Any drive path under a user profile that names ghost-island-*: the check is "equals an anchor", so a renamed directory is drift too.
const ROOT_LITERAL = /[A-Za-z]:\\Users\\[^'"\r\n]*ghost-island[^'"\r\n]*/gi;
const num = (s) => Number(s);
function portsIn(text) {
  const out = [];
  for (const m of text.matchAll(/(?:LocalPort|MapPort|map_port|dashboard|login|char|map)\b['"]?\s*(?:-eq|-in|=|,|:|\s)\s*@?\(?\s*(\d{4,5}(?:\s*,\s*\d{4,5})*)/gi)) for (const n of m[1].split(',')) out.push(num(n.trim()));
  return out;
}

// Returns {checked, violations}. `files` is relative to root; any formal value found that is not an anchor value is a violation.
export function checkFormalValues(root, anchors) {
  const violations = [], checked = [];
  const prod = new Set([...anchors.ProductionPorts]), retired = new Set([...anchors.RetiredPorts]);
  const roots = new Set([anchors.ProductionRoot, anchors.ProductionRathenaRoot].map((s) => s.toLowerCase()));
  const bad = (file, what, value) => violations.push({ file, what, value });
  const ok = (file, what, value) => checked.push({ file, what, value });
  for (const f of ['ops/ro-stack/runtime-guard.ps1', 'ops/ro-stack/restart-map.ps1', 'ops/ro-stack/native-runtime-adapter.ps1']) {
    const text = codeLines(readText(root, f), f).join('\n');
    for (const m of text.matchAll(ROOT_LITERAL)) (roots.has(m[0].toLowerCase()) ? ok : bad)(f, 'production root literal', m[0]);
    for (const n of portsIn(text)) ((prod.has(n) || (f.endsWith('runtime-guard.ps1') && retired.has(n))) ? ok : bad)(f, 'port', n);
    const task = text.match(/\$taskName\s*=\s*'([^']+)'/);
    if (task) (task[1] === anchors.ProductionTask ? ok : bad)(f, 'scheduled task name', task[1]);
    const db = text.match(/\bdb\s*=\s*'([^']+)'/);
    if (db) (anchors.ProductionDb.schemas.includes(db[1]) ? ok : bad)(f, 'database name', db[1]);
    const retiredList = text.match(/\$retiredPorts\s*=\s*@\(([^)]*)\)/);
    if (retiredList) {
      const got = retiredList[1].split(',').map((s) => num(s.trim())).sort((a, b) => a - b), want = [...anchors.RetiredPorts].sort((a, b) => a - b);
      (JSON.stringify(got) === JSON.stringify(want) ? ok : bad)(f, 'retired port list', got.join(','));
    }
  }
  const iso = readText(root, 'ops/ro-stack/isolated-runtime.mjs').match(/APPROVED_ISOLATED_DATABASE\s*=\s*\/(.+)\/[a-z]*;/);
  if (!iso) bad('ops/ro-stack/isolated-runtime.mjs', 'isolated database pattern', 'not found');
  else (iso[1] === anchors.IsolatedDb.schema ? ok : bad)('ops/ro-stack/isolated-runtime.mjs', 'isolated database pattern', iso[1]);
  const psd = readText(root, 'ops/ro-stack/stack.config.psd1');
  const key = (k) => { const m = psd.match(new RegExp(`^\\s*${k}\\s*=\\s*(?:'([^']*)'|(\\d+))`, 'm')); return m ? (m[1] ?? num(m[2])) : undefined; };
  const f = 'ops/ro-stack/stack.config.psd1';
  const expect = [['MariaDbService', anchors.ProductionDb.service], ['MariaDbPort', anchors.ProductionDb.port], ['DatabaseUser', anchors.ProductionDb.user]];
  for (const [k, want] of expect) (key(k) === want ? ok : bad)(f, k, key(k));
  for (const k of ['MainDatabase', 'LogDatabase']) (anchors.ProductionDb.schemas.includes(key(k)) ? ok : bad)(f, k, key(k));
  for (const k of ['LoginPort', 'CharacterPort', 'MapPort', 'PersistentAgentWakePort', 'PersistentAgentResultWakePort', 'PersistentAgentNotifyPort', 'PersistentAgentEventPort'])
    (prod.has(key(k)) ? ok : bad)(f, k, key(k));
  return { checked, violations };
}
