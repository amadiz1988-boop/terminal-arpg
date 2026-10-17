#!/usr/bin/env node
// G8L-211 P-GUARD: every route, front-end fetch/EventSource/timer, SSE event, relay frame, UDP datagram and Native frame
// must be listed in docs/g211/flow-registry.json. A new one that is not listed fails CI (UNREGISTERED_FLOW); a listed one
// whose code is gone fails too (STALE_REGISTRY). Keys are "file + code text", never line numbers. Rules: docs/g211/flow-registry.md.
// A false positive goes in the registry `allow` list (reason + G8L id each, and the count may never exceed LIMITS.allowMax) -
// there is no wildcard skip. Native frames are read from NATIVE_REPO (git ref NATIVE_REF, default origin/main); unset = skipped with a warning.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, posix, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TIMEOUT_POLL_BODY, callBody } from './check-no-state-polling.mjs';

export const REGISTRY_PATH = 'docs/g211/flow-registry.json';
export const SERVER_ENTRY = 'ops/ro-stack/dashboard.mjs';
export const CLIENT_ROOT = 'ops/ro-stack/dashboard';
// Ceilings live here, not in the registry, so raising one shows up in review. Both may only go down.
export const LIMITS = Object.freeze({ untriagedMax: 354, allowMax: 0 });
export const DEFAULT_EXCLUDE = Object.freeze([
  '(^|/)test-[^/]*$', '\\.test\\.mjs$', '(^|/)tests/', '(^|/)krm-[^/]*$', '(^|/)deploy[^/]*(/|$)', '(^|/)dev-console/', '/poc/[^/]+/preview-server\\.mjs$',
]);
export const DEFAULT_WRAPPERS = Object.freeze(['api', 'request', 'post', 'stateFetch']);
const KIND_ORDER = ['route', 'client-call', 'client-timer', 'server-timer', 'sse-event', 'relay-frame', 'native-frame', 'udp'];
const NETWORK_PRIMITIVES = ['fetch', 'sendBeacon', 'EventSourceImpl', 'StateEventSource', 'EventSource', 'WebSocket'];
const SINGLE_USE_KINDS = new Set(['route', 'sse-event', 'relay-frame', 'udp']);

// ---- tokenizer: blank comments (keeping offsets and newlines), keep strings, collect regex literals ----
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'case', 'in', 'of', 'void', 'delete', 'throw', 'else', 'do']);
export function tokenize(text) {
  const n = text.length;
  const parts = [];
  const regexes = [];
  let i = 0;
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  function template() {
    parts.push('`'); i += 1;
    while (i < n) {
      const c = text[i];
      if (c === '\\') { parts.push(text.slice(i, i + 2)); i += 2; }
      else if (c === '`') { parts.push(c); i += 1; return; }
      else if (c === '$' && text[i + 1] === '{') { parts.push('${'); i += 2; code(true); }
      else { parts.push(c); i += 1; }
    }
  }
  function code(untilBrace) {
    let depth = 0; let last = ''; let word = '';
    while (i < n) {
      const c = text[i]; const d = text[i + 1];
      if (c === '/' && d === '/') { let j = text.indexOf('\n', i); if (j < 0) j = n; parts.push(blank(text.slice(i, j))); i = j; }
      else if (c === '/' && d === '*') { let j = text.indexOf('*/', i + 2); j = j < 0 ? n : j + 2; parts.push(blank(text.slice(i, j))); i = j; }
      else if (c === "'" || c === '"') {
        let j = i + 1;
        while (j < n && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
        parts.push(text.slice(i, j + 1)); i = j + 1; last = 's';
      } else if (c === '`') { template(); last = 's'; }
      else if (c === '/' && (last === '' || '(,=:[!&|?{};+-*%<>~^'.includes(last) || (last === 'w' && REGEX_AFTER_WORD.has(word)))) {
        let j = i + 1; let inClass = false;
        while (j < n && text[j] !== '\n') {
          const ch = text[j];
          if (ch === '\\') j += 1;
          else if (ch === '[') inClass = true;
          else if (ch === ']') inClass = false;
          else if (ch === '/' && !inClass) break;
          j += 1;
        }
        regexes.push({ src: text.slice(i + 1, j), idx: i });
        j += 1;
        while (j < n && /[a-z]/i.test(text[j])) j += 1;
        parts.push(text.slice(i, j)); i = j; last = 'r';
      } else {
        if (c === '{') depth += 1;
        else if (c === '}') { if (untilBrace && depth === 0) { parts.push(c); i += 1; return; } depth -= 1; }
        parts.push(c); i += 1;
        if (/[\w$]/.test(c)) { word = last === 'w' ? word + c : c; last = 'w'; }
        else if (!/\s/.test(c)) last = c;
      }
    }
  }
  code(false);
  return { code: parts.join(''), regexes };
}

const lineAt = (code, idx, cap = 160) => {
  const start = code.lastIndexOf('\n', idx) + 1;
  const end = code.indexOf('\n', idx);
  return code.slice(start, end < 0 ? undefined : end).trim().replace(/\s+/g, ' ').slice(0, cap);
};
const normalizePath = (s) => s.replace(/\$\{[^}]*\}/g, ':param').replace(/\?.*$/, '').replace(/&$/, '');

// ---- extractors (each returns [{ kind, key, multi? }]) ----
function methodNear(code, idx) {
  // Only the statement that holds the literal (its continuation lines included), so unrelated neighbours never change a key.
  const lines = code.split('\n');
  const at = code.slice(0, idx).split('\n').length - 1;
  const open = (t) => /(?:&&|\|\||\(|\?)\s*$/.test(t) || (t.match(/\(/g) ?? []).length > (t.match(/\)/g) ?? []).length;
  let from = at; let to = at;
  while (from > 0 && at - from < 3 && /(?:&&|\|\||\(|\?|:)\s*$/.test(lines[from - 1].trimEnd())) from -= 1;
  while (to < lines.length - 1 && to - at < 3 && open(lines.slice(from, to + 1).join(' '))) to += 1;
  const window = lines.slice(from, to + 1).join('\n');
  const direct = /\bmethod\s*===\s*['"](\w+)['"]/.exec(window);
  if (direct) return direct[1];
  const list = /\[([^\]]*)\]\.includes\([^)]*method/.exec(window);
  return list ? [...list[1].matchAll(/['"](\w+)['"]/g)].map((m) => m[1]).join('|') || 'ANY' : 'ANY';
}
const API_LITERAL = /['"`](\/(?:api|auth)(?:\/[^'"`\s]*)?)(?=['"`])/g;
function routeEntries({ code, regexes }) {
  const found = [];
  for (const m of code.matchAll(API_LITERAL)) found.push({ kind: 'route', key: `${methodNear(code, m.index)} ${normalizePath(m[1])}` });
  for (const re of regexes) if (/\\\/(?:api|auth)\\\//.test(re.src)) found.push({ kind: 'route', key: `${methodNear(code, re.idx)} re:${re.src.slice(0, 100)}` });
  return found;
}
function clientLiteralEntries({ code }) {
  return [...code.matchAll(API_LITERAL)].map((m) => ({ kind: 'client-call', key: normalizePath(m[1]) }));
}
function firstArg(code, open) {
  let depth = 0; let quote = '';
  for (let i = open; i < code.length; i += 1) {
    const c = code[i];
    if (quote) { if (c === '\\') i += 1; else if (c === quote) quote = ''; continue; }
    if (c === "'" || c === '"' || c === '`') quote = c;
    else if ('([{'.includes(c)) depth += 1;
    else if (')]}'.includes(c)) { depth -= 1; if (depth === 0) return code.slice(open + 1, i); }
    else if (c === ',' && depth === 1) return code.slice(open + 1, i);
  }
  return code.slice(open + 1);
}
function clientCallSites({ code }, wrappers) {
  const names = [...NETWORK_PRIMITIVES, ...wrappers].join('|');
  const re = new RegExp(`(?<![\\w$.])(?:(?:window|globalThis|navigator)\\.)?(${names})\\s*\\(`, 'g');
  const found = [];
  for (const m of code.matchAll(re)) {
    const open = m.index + m[0].length - 1;
    const before = code.slice(code.lastIndexOf('\n', m.index) + 1, m.index);
    const after = code.slice(open + callBody(code, open).length).trimStart();
    if (/^(?:(?:async|static|function|get|set)\s+)*$/.test(before) && after.startsWith('{')) continue; // a definition, not a call
    found.push({ kind: 'client-call', multi: true, key: `${m[1]}(${normalizePath(firstArg(code, open).replace(/\s+/g, ' ').trim()).slice(0, 70)}` });
  }
  if (/\bnew\s+XMLHttpRequest\b/.test(code)) found.push({ kind: 'client-call', multi: true, key: 'new XMLHttpRequest' });
  return found;
}
function clientTimers({ code }) {
  const found = [];
  for (const m of code.matchAll(/\b(setInterval|setTimeout)\(/g)) {
    const poll = m[1] === 'setInterval' ? 'interval' : TIMEOUT_POLL_BODY.test(callBody(code, m.index + m[0].length - 1)) ? 'timeout-poll' : null;
    if (poll) found.push({ kind: 'client-timer', multi: true, key: `${poll}::${lineAt(code, m.index)}` });
  }
  return found;
}
function serverTimers({ code }) {
  const found = [];
  for (const m of code.matchAll(/\b(?:setInterval|setTimeout|setImmediate)\(/g)) found.push({ kind: 'server-timer', multi: true, key: lineAt(code, m.index) });
  if (/\bfrom\s+['"](?:node:)?timers\/promises['"]/.test(code)) found.push({ kind: 'server-timer', key: 'import timers/promises' });
  return found;
}
const quoted = (s) => [...s.matchAll(/['"]([\w:-]+)['"]/g)].map((m) => m[1]);
function sseSendEntries({ code }) {
  const names = new Set();
  for (const m of code.matchAll(/\bevent:\s*['"]([\w-]+)['"]/g)) names.add(m[1]);
  for (const m of code.matchAll(/\b(?:writeFrame|writeEvent|sseFrame)\(\s*['"]([\w-]+)['"]/g)) names.add(m[1]);
  for (const m of code.matchAll(/\b(?:type|event\.type|t)\s*===?\s*['"]([\w-]+)['"]/g)) names.add(m[1]);
  for (const m of code.matchAll(/\[([^\]]+)\]\.includes\(\s*(?:type|event\.type)\b/g)) quoted(m[1]).forEach((name) => names.add(name));
  return [...names].map((name) => ({ kind: 'sse-event', key: `send:${name}` }));
}
function sseListenEntries({ code }) {
  if (!/EventSource/.test(code)) return [];
  const names = new Set();
  for (const m of code.matchAll(/\b(?:stream|source|es|eventSource|sse|current)\.addEventListener\(\s*(?:'([\w:-]+)'|"([\w:-]+)"|(\w+))/g)) {
    if (m[1] || m[2]) names.add(m[1] ?? m[2]);
    else {
      const arrays = [...code.slice(Math.max(0, m.index - 400), m.index).matchAll(/\bof\s*\[([^\]]*)\]/g)];
      const list = arrays.length ? quoted(arrays[arrays.length - 1][1]) : [];
      (list.length ? list : [`<${m[3]}>`]).forEach((name) => names.add(name));
    }
  }
  return [...names].map((name) => ({ kind: 'sse-event', key: `listen:${name}` }));
}
function relayEntries({ code }) {
  const names = new Set();
  for (const m of code.matchAll(/\b(?:t|type|line|verb)\s*===?\s*['"]([\w:]+)['"]/g)) names.add(m[1]);
  for (const m of code.matchAll(/['"]([A-Z]{3,}[: ]?)['"]/g)) names.add(m[1].trim());
  return [...names].map((name) => ({ kind: 'relay-frame', key: name }));
}
function udpEntries({ code }) {
  return [...new Set(code.match(/\bPA_[A-Z]+(?:_[A-Z]+)*_V\d+\b/g) ?? [])].map((name) => ({ kind: 'udp', key: name }));
}

// ---- Native side (git grep on NATIVE_REF, or plain files for a fixture directory) ----
function nativeGrep(repo, ref, pattern) {
  if (existsSync(join(repo, '.git'))) {
    let out = '';
    try { out = execFileSync('git', ['-C', repo, 'grep', '-n', '-I', '-E', '-e', pattern, ref, '--', 'src'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }); }
    catch (error) { if (error.status !== 1) throw error; }
    return out.split('\n').filter(Boolean).map((l) => { const m = new RegExp(`^${ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:(.*?):(\\d+):(.*)$`).exec(l); return m && { path: m[1], text: m[3] }; }).filter(Boolean);
  }
  const rows = []; const re = new RegExp(pattern);
  const walk = (dir) => { if (!existsSync(dir)) return; for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) walk(p); else if (/\.(?:cpp|hpp|inc|h|c)$/.test(e.name)) for (const text of readFileSync(p, 'utf8').split('\n')) if (re.test(text)) rows.push({ path: relative(repo, p).replace(/\\/g, '/'), text }); } };
  walk(join(repo, 'src'));
  return rows;
}
export function nativeEntries(repo, ref = 'origin/main') {
  const found = [];
  const rows = nativeGrep(repo, ref, 'frame\\(|words\\[0\\] == "|send_line\\(|combat_head\\(|pa_wake::notify_result\\(|PA_[A-Z]+(_[A-Z]+)*_V[0-9]');
  const add = (kind, path, key, multi) => found.push({ kind, file: `native:${path}`, key, multi });
  for (const { path, text } of rows) {
    const body = text.trim();
    const isNotify = /persistent_agent_notify/.test(path);
    for (const m of body.matchAll(/pa_wake::notify_result\(/g)) add('native-frame', path, `notify_result:${body.slice(0, 120)}`, true);
    if (/^(?:\/\/|\*|\/\*)/.test(body)) continue;
    if (isNotify) {
      for (const m of body.matchAll(/\bframe\(\s*\w+,\s*[\w.]+,\s*"([a-z]+)"/g)) add('native-frame', path, `frame:${m[1]}`);
      for (const m of body.matchAll(/combat_head\([^"]*"([a-z]+)"\)/g)) add('native-frame', path, `combat:${m[1]}`);
      for (const m of body.matchAll(/words\[0\] == "([A-Z]+)"/g)) add('native-frame', path, `verb:${m[1]}`);
      for (const m of body.matchAll(/send_line\([^,]+,\s*"([A-Z]+)/g)) add('native-frame', path, `line:${m[1]}`);
    }
    for (const m of body.matchAll(/\bPA_[A-Z]+(?:_[A-Z]+)*_V\d+\b/g)) add('udp', path, m[0]);
  }
  return found;
}

// ---- repo scan ----
function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (/\.(?:js|mjs)$/.test(e.name)) yield p;
  }
}
export function scanRepo(root, opts = {}) {
  const skip = (opts.exclude ?? DEFAULT_EXCLUDE).map((s) => new RegExp(s));
  const excluded = (rel) => skip.some((re) => re.test(rel));
  const readText = opts.readText ?? ((rel) => readFileSync(join(root, rel), 'utf8'));
  const wrappers = opts.wrappers ?? DEFAULT_WRAPPERS;
  const cache = new Map();
  const load = (rel) => { if (!cache.has(rel)) cache.set(rel, tokenize(readText(rel))); return cache.get(rel); };
  const out = [];
  const add = (file, items) => { for (const it of items) out.push({ kind: it.kind, file, key: it.key, multi: it.multi }); };

  const serverFiles = [];
  const queue = [SERVER_ENTRY];
  for (const seen = new Set(); queue.length;) {
    const rel = queue.shift();
    if (seen.has(rel) || excluded(rel) || !existsSync(join(root, rel))) continue;
    seen.add(rel); serverFiles.push(rel);
    for (const m of load(rel).code.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) queue.push(posix.normalize(posix.join(posix.dirname(rel), m[1])));
  }
  for (const rel of serverFiles) {
    const t = load(rel);
    add(rel, [...routeEntries(t), ...serverTimers(t), ...udpEntries(t)]);
    if (/sse[\w-]*\.mjs$/.test(rel)) add(rel, sseSendEntries(t));
    if (/pa-notify-relay\.mjs$/.test(rel)) add(rel, relayEntries(t));
  }
  const clientDir = join(root, CLIENT_ROOT);
  if (existsSync(clientDir))
    for (const path of walk(clientDir)) {
      const rel = relative(root, path).replace(/\\/g, '/');
      if (excluded(rel)) continue;
      const t = load(rel);
      add(rel, [...clientLiteralEntries(t), ...clientCallSites(t, wrappers), ...clientTimers(t), ...sseListenEntries(t)]);
    }
  const nativeSkipped = !opts.nativeRepo;
  if (!nativeSkipped) for (const it of nativeEntries(opts.nativeRepo, opts.nativeRef)) out.push(it);

  const seen = new Set(); const entries = [];
  for (const it of out) {
    const id = `${it.kind}\0${it.file}\0${it.key}`;
    if (!it.multi) { if (seen.has(id)) continue; seen.add(id); }
    entries.push({ kind: it.kind, file: it.file, key: it.key });
  }
  return { entries, nativeSkipped };
}

// ---- registry <-> scan ----
const idOf = (e) => `${e.kind}\0${e.file}\0${e.key}`;
const kindRank = (kind) => KIND_ORDER.indexOf(kind);
export function toRegistryEntries(entries, flowFor = () => 'UNTRIAGED') {
  const counts = new Map();
  for (const e of entries) { const c = counts.get(idOf(e)); if (c) c.n += 1; else counts.set(idOf(e), { kind: e.kind, file: e.file, key: e.key, n: 1 }); }
  return [...counts.values()]
    .sort((a, b) => kindRank(a.kind) - kindRank(b.kind) || a.file.localeCompare(b.file) || a.key.localeCompare(b.key))
    .map(({ n, ...e }) => ({ ...e, ...(n > 1 ? { n } : {}), flow: flowFor(e) }));
}
export function checkRegistry(scan, registry, { today = new Date().toISOString().slice(0, 10), limits = LIMITS } = {}) {
  const problems = [];
  const flowIds = new Set(['UI', 'UNTRIAGED', ...(registry.flows ?? []).map((f) => f.id)]);
  const isNative = (e) => e.file.startsWith('native:');
  const live = (e) => !(scan.nativeSkipped && isNative(e));
  let untriaged = 0;
  const registered = new Map();
  for (const e of registry.entries ?? []) {
    const n = e.n ?? 1;
    if (!flowIds.has(e.flow) && !/^P-[A-Z0-9-]+$/.test(e.flow ?? '')) problems.push({ code: 'UNKNOWN_FLOW', kind: e.kind, file: e.file, key: e.key, detail: `flow=${e.flow}` });
    if (e.flow === 'UNTRIAGED') untriaged += n;
    if (e.residual !== undefined && !(/^\d{4}-\d{2}-\d{2}$/.test(e.residual) && today <= e.residual))
      problems.push({ code: 'RESIDUAL_EXPIRED', kind: e.kind, file: e.file, key: e.key, detail: `residual=${e.residual}` });
    registered.set(idOf(e), (registered.get(idOf(e)) ?? 0) + n);
  }
  if (untriaged > limits.untriagedMax) problems.push({ code: 'UNTRIAGED_OVER_BASELINE', detail: `UNTRIAGED=${untriaged}, ceiling ${limits.untriagedMax}; give new entries a real flow id (F###, P-xxx or UI)` });

  const allow = registry.allow ?? [];
  if (allow.length > limits.allowMax) problems.push({ code: 'ALLOW_OVER_BUDGET', detail: `allow=${allow.length}, ceiling ${limits.allowMax}` });
  const allowed = new Set();
  for (const a of allow) {
    if (!a.kind || !a.file || !a.key || !String(a.reason ?? '').trim() || !/^G8L-\d+$/.test(a.by ?? '')) { problems.push({ code: 'ALLOW_INVALID', kind: a.kind, file: a.file, key: a.key, detail: 'allow needs kind, file, key, reason and by=G8L-<n>' }); continue; }
    allowed.add(idOf(a));
  }
  const scanned = new Map();
  for (const e of scan.entries) scanned.set(idOf(e), (scanned.get(idOf(e)) ?? 0) + 1);
  for (const a of allow) if (allowed.has(idOf(a)) && !scanned.has(idOf(a)) && live(a)) problems.push({ code: 'ALLOW_STALE', kind: a.kind, file: a.file, key: a.key });

  for (const [id, s] of scanned) {
    if (allowed.has(id)) continue;
    const [kind, file, key] = id.split('\0');
    for (let k = registered.get(id) ?? 0; k < s; k += 1) problems.push({ code: 'UNREGISTERED_FLOW', kind, file, key });
  }
  for (const [id, r] of registered) {
    const [kind, file, key] = id.split('\0');
    if (!live({ file })) continue;
    for (let k = scanned.get(id) ?? 0; k < r; k += 1) problems.push({ code: 'STALE_REGISTRY', kind, file, key });
  }
  return { ok: problems.length === 0, problems, untriaged };
}
export const formatProblem = (p) => [p.code, p.kind && `kind=${p.kind}`, p.file && `file=${p.file}`, p.key && `key=${p.key}`, p.detail].filter(Boolean).join(' ');

export function run({ root, args = [], env = process.env, today }) {
  const lines = [];
  const registryFile = join(root, REGISTRY_PATH);
  const registry = existsSync(registryFile) ? JSON.parse(readFileSync(registryFile, 'utf8')) : null;
  const scan = scanRepo(root, { exclude: registry?.exclude, wrappers: registry?.wrappers, nativeRepo: env.NATIVE_REPO, nativeRef: env.NATIVE_REF || 'origin/main' });
  if (args.includes('--print-inventory')) return { code: 0, out: scan.entries.map((e) => `${e.kind}\t${e.file}\t${e.key}`).join('\n') };
  const result = registry ? checkRegistry(scan, registry, { today }) : { ok: false, problems: [{ code: 'REGISTRY_MISSING', detail: REGISTRY_PATH }] };
  const messages = result.problems.map(formatProblem);
  if (args.includes('--json'))
    return { code: result.ok ? 0 : 1, out: JSON.stringify({ result: result.ok ? 'PASS' : 'FAIL', firstBrokenLayer: result.ok ? null : result.problems[0].kind ?? result.problems[0].code, entries: scan.entries.length, nativeSkipped: scan.nativeSkipped, unexpectedCount: messages.length, unexpected: messages.slice(0, 30) }) };
  if (scan.nativeSkipped) lines.push('WARN native frames not checked: NATIVE_REPO is not set (CI has no Native checkout)');
  if (!result.ok) {
    lines.push('FLOW_REGISTRY: the code and docs/g211/flow-registry.json disagree. Register the flow (kind/file/key + flow id F###, P-xxx or UI) or remove the stale row; see docs/g211/flow-registry.md.');
    for (const m of messages) lines.push(`  ${m}`);
  } else lines.push(`check-flow-registry: ${scan.entries.length} flow entries match the registry (UNTRIAGED ${result.untriaged}/${LIMITS.untriagedMax})`);
  return { code: result.ok ? 0 : 1, out: lines.join('\n') };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { code, out } = run({ root: join(dirname(fileURLToPath(import.meta.url)), '..'), args: process.argv.slice(2) });
  (code === 0 ? console.log : console.error)(out);
  process.exitCode = code;
}
