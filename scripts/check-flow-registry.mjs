#!/usr/bin/env node
// G8L-211 P-GUARD: every route, front-end fetch/EventSource/timer, SSE event, relay frame, UDP datagram and Native frame
// must be listed in docs/g211/flow-registry.json. A new one that is not listed fails CI (UNREGISTERED_FLOW); a listed one
// whose code is gone fails too (STALE_REGISTRY). Keys are "file + code text", never line numbers. Rules: docs/g211/flow-registry.md.
// A false positive goes in the registry `allow` list (reason + G8L id each, and the count may never exceed LIMITS.allowMax) -
// there is no wildcard skip. Native frames are read from NATIVE_REPO (git ref NATIVE_REF, default origin/main); unset = skipped with a warning.
// Also: SSE events must pair (sent <-> listened, Native aux type <-> Native producer) or carry orphan:"reason", and every
// /api/internal route sits behind a loopback helper that rejects tunnelled (cf-*) requests (internal-guard).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, posix, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TIMEOUT_POLL_BODY, callBody } from './check-no-state-polling.mjs';

export const REGISTRY_PATH = 'docs/g211/flow-registry.json';
export const SERVER_ENTRY = 'ops/ro-stack/dashboard.mjs';
export const CLIENT_ROOT = 'ops/ro-stack/dashboard';
// Ceilings live here, not in the registry, so raising one shows up in review. Both may only go down: the CLI run also fails
// when UNTRIAGED is below the ceiling (lower it), and the unit test pins the ceiling this guard shipped with.
export const LIMITS = Object.freeze({ untriagedMax: 328, allowMax: 0 });
// Owned here, not by the registry (a registry `exclude` fails). A file that production code imports is scanned anyway.
export const DEFAULT_EXCLUDE = Object.freeze([
  '(^|/)test-[^/]*$', '\\.test\\.mjs$', '(^|/)tests/', '(^|/)krm-[^/]*$', '(^|/)deploy[^/]*(/|$)', '(^|/)dev-console/', '/poc/[^/]+/preview-server\\.mjs$',
]);
// Network wrappers and the whole-state loaders (F017 refresh family): every call site is a registered flow. The registry
// `wrappers` list can only add names.
export const DEFAULT_WRAPPERS = Object.freeze([
  'api', 'request', 'post', 'stateFetch', 'serviceRequest', 'requestJson',
  'refresh', 'refreshOnce', 'refreshState', 'loadState', 'pollState', 'loadGameEntryLeanState',
]);
// Page lifecycle events: a listener is a trigger (hooking a loader to one is the "refetch on focus" pattern).
const LIFECYCLE_EVENTS = ['focus', 'visibilitychange', 'pageshow', 'pagehide', 'online', 'offline', 'storage'];
// Standard DOM/window events. Any other addEventListener name is an SSE listen, whatever the receiver is called, unless
// the client dispatches that name itself (CustomEvent/Event).
const DOM_EVENTS = new Set(`abort afterprint animationcancel animationend animationiteration animationstart auxclick beforeinput
beforeprint beforeunload blur cancel canplay canplaythrough change click close compositionend compositionstart compositionupdate
contextmenu copy cut dblclick DOMContentLoaded drag dragend dragenter dragleave dragover dragstart drop durationchange emptied
ended error focus focusin focusout fullscreenchange fullscreenerror gotpointercapture hashchange input invalid keydown keypress
keyup languagechange load loadeddata loadedmetadata loadend loadstart lostpointercapture message messageerror mousedown
mouseenter mouseleave mousemove mouseout mouseover mouseup offline online open orientationchange pagehide pageshow paste pause
play playing pointercancel pointerdown pointerenter pointerleave pointermove pointerout pointerover pointerup popstate progress
ratechange readystatechange reset resize scroll scrollend search seeked seeking select selectionchange selectstart slotchange
stalled storage submit suspend timeupdate toggle touchcancel touchend touchmove touchstart transitioncancel transitionend
transitionrun transitionstart unhandledrejection unload visibilitychange volumechange waiting wheel`.split(/\s+/));
const EVENTSOURCE_BUILTIN = new Set(['open', 'error', 'message']);
const GUARD_NAME = /(?:loopback|local)\w*request$/i;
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
    if (/^\s*(?:(?:export|default|async|static|function|get|set)\s+)*$/.test(before) && after.startsWith('{')) continue; // a definition (or an indented method), not a call
    found.push({ kind: 'client-call', multi: true, key: `${m[1]}(${normalizePath(firstArg(code, open).replace(/\s+/g, ' ').trim()).slice(0, 70)}` });
  }
  if (/\bnew\s+XMLHttpRequest\b/.test(code)) found.push({ kind: 'client-call', multi: true, key: 'new XMLHttpRequest' });
  for (const m of code.matchAll(/\blocation\.reload\s*\(/g)) found.push({ kind: 'client-call', multi: true, key: `reload::${lineAt(code, m.index)}` }); // a full page reload re-reads everything
  return found;
}
// Every timer is registered (a pure-UI one as flow UI): a named callback (`setTimeout(loop, 3000)`) hides what it reads.
const POLL_BODY = new RegExp(`${TIMEOUT_POLL_BODY.source}|\\blocation\\.(?:assign|reload|replace)\\b|\\b(?:serviceRequest|requestJson|stateFetch)\\s*\\(`);
const TIMER_LABEL = { setInterval: 'interval', requestAnimationFrame: 'raf', requestIdleCallback: 'idle' };
function clientTimers({ code }) {
  const found = [];
  for (const m of code.matchAll(/\b(setInterval|setTimeout|requestAnimationFrame|requestIdleCallback)\s*\(/g)) {
    if (/\bfunction\s+$/.test(code.slice(Math.max(0, m.index - 12), m.index))) continue; // a polyfill definition, not a call
    const label = TIMER_LABEL[m[1]] ?? (POLL_BODY.test(callBody(code, m.index + m[0].length - 1)) ? 'timeout-poll' : 'timeout');
    found.push({ kind: 'client-timer', multi: true, key: `${label}::${lineAt(code, m.index)}` });
  }
  const lifecycle = new RegExp(`\\baddEventListener\\(\\s*['"](?:${LIFECYCLE_EVENTS.join('|')})['"]`, 'g');
  for (const m of code.matchAll(lifecycle)) found.push({ kind: 'client-timer', multi: true, key: `trigger::${lineAt(code, m.index)}` });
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
// Names the client dispatches itself; a template (`native:${type}`) contributes its prefix as `native:*`.
export const dispatchedNames = ({ code }) => [...code.matchAll(/\bnew\s+(?:Custom)?Event\(\s*(?:['"]([\w:-]+)['"]|`([\w-]{2,}[:-])\$\{)/g)].map((m) => m[1] ?? `${m[2]}*`);
const isDispatched = (dispatched, name) => dispatched.has(name) || [...dispatched].some((d) => d.endsWith('*') && name.startsWith(d.slice(0, -1)));
// Any receiver: a stream is often a parameter (`stateStream`) or lives in a file that never names EventSource.
function sseListenEntries({ code }, dispatched = new Set()) {
  const streams = new Set([...code.matchAll(/\b([\w$]+)\s*=\s*(?=(?:[\w$.]+\s*=\s*)*new\s+\w*EventSource\w*\s*\()/g)].map((m) => m[1]));
  const names = new Set();
  for (const m of code.matchAll(/(?<![\w$])(?:([\w$]+)\s*\.\s*)?addEventListener\(\s*(?:'([\w:-]+)'|"([\w:-]+)"|(\w+))/g)) {
    const isStream = Boolean(m[1]) && (streams.has(m[1]) || /stream|source|sse|^es$/i.test(m[1]));
    const name = m[2] ?? m[3];
    if (name) { if ((isStream || !DOM_EVENTS.has(name)) && !isDispatched(dispatched, name)) names.add(name); continue; }
    if (!isStream) continue;
    const near = (from, to) => [...code.slice(Math.max(0, from), to).matchAll(/\bof\s*\[([^\]]*)\]/g)];
    const before = near(m.index - 400, m.index); const after = near(m.index, m.index + 600);
    const array = before.length ? before[before.length - 1] : after[0];
    const list = array ? quoted(array[1]) : [];
    (list.length ? list : [`<${m[4]}>`]).forEach((n) => names.add(n));
  }
  return [...names].map((name) => ({ kind: 'sse-event', key: `listen:${name}` }));
}
function relayEntries({ code }) {
  const names = new Set();
  for (const m of code.matchAll(/\b(?:t|type|line|verb)\s*===?\s*['"]([\w:]+)['"]/g)) names.add(m[1]);
  for (const m of code.matchAll(/['"]([A-Z]{3,}[: ]?)['"]/g)) names.add(m[1].trim());
  // Native aux types the relay forwards (`[...].includes(event.t)`); each needs a Native producer (see checkRegistry).
  for (const m of code.matchAll(/\[([^\]]+)\]\.includes\(\s*(?:event\.)?t\b/g)) quoted(m[1]).forEach((name) => names.add(`aux:${name}`));
  return [...names].map((name) => ({ kind: 'relay-frame', key: name }));
}

// ---- internal-guard: a loopback helper must reject tunnelled requests; an /api/internal route must call one ----
function functionDefs({ code }) {
  const defs = [];
  for (const m of code.matchAll(/\bfunction\s+([\w$]+)\s*\(|\b(?:const|let)\s+([\w$]+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>/g)) {
    const paren = m.index + m[0].length - 1;
    const open = m[1] ? code.indexOf('{', paren + callBody(code, paren).length) : code.indexOf('{', m.index + m[0].length);
    const arrowExpr = !m[1] && !/^\s*\{/.test(code.slice(m.index + m[0].length));
    const end = arrowExpr ? code.indexOf('\n', m.index) : (() => { let d = 0; for (let i = open; i < code.length; i += 1) { if (code[i] === '{') d += 1; else if (code[i] === '}' && --d === 0) return i + 1; } return code.length; })();
    defs.push({ name: m[1] ?? m[2], body: code.slice(m.index, end < 0 ? undefined : end) });
  }
  return defs;
}
const rejectsTunnel = (body) => /['"]cf-['"]/.test(body) || (/cf-ray/.test(body) && /cf-connecting-ip/.test(body));
function internalGuard(serverTexts) {
  const defs = new Map();
  for (const { file, t } of serverTexts) for (const d of functionDefs(t)) { if (!defs.has(d.name)) defs.set(d.name, []); defs.get(d.name).push({ ...d, file }); }
  const safe = new Set();
  const calls = (body, name) => new RegExp(`(?<![\\w$.])${name.replace(/\$/g, '\\$')}\\s*\\(`).test(body);
  for (let changed = true; changed;) {
    changed = false;
    for (const [name, list] of defs) {
      if (safe.has(name)) continue;
      // Only a loopback helper can be safe by itself (clientAddress reads cf-* headers to trust them); others inherit it.
      if (list.every((d) => (GUARD_NAME.test(name) && rejectsTunnel(d.body)) || [...safe].some((s) => s !== name && calls(d.body, s)))) { safe.add(name); changed = true; }
    }
  }
  const problems = [];
  for (const [name, list] of defs) if (GUARD_NAME.test(name) && !safe.has(name)) problems.push({ code: 'INTERNAL_GUARD_UNSAFE', kind: 'internal-guard', file: list[0].file, key: name, detail: 'a loopback helper must reject cf-*/forwarded requests (or call one that does)' });
  for (const { file, t } of serverTexts) {
    const lines = t.code.split('\n');
    for (const m of t.code.matchAll(/['"`](\/api\/internal\/[^'"`\s]*)['"`]/g)) {
      const at = t.code.slice(0, m.index).split('\n').length - 1;
      const line = lines[at];
      if (!/pathname/.test(line) && !/^\s*:/.test(t.code.slice(m.index + m[0].length))) continue; // a URL some client probes, not a route
      // This route's own handler: up to 5 more lines, ending before the next route condition (no borrowing its guard).
      let to = at + 1;
      while (to < Math.min(lines.length, at + 6) && !/\bpathname\b/.test(lines[to])) to += 1;
      const window = lines.slice(at, to).join('\n');
      if (![...safe].some((s) => calls(window, s))) problems.push({ code: 'INTERNAL_UNGUARDED', kind: 'route', file, key: `${methodNear(t.code, m.index)} ${normalizePath(m[1])}`, detail: 'call a cf-*-rejecting loopback helper (directLoopbackRequest) in this route\'s own first lines' });
    }
  }
  return problems;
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
  const wrappers = [...new Set([...DEFAULT_WRAPPERS, ...(opts.wrappers ?? [])])];
  const cache = new Map();
  const load = (rel) => { if (!cache.has(rel)) cache.set(rel, tokenize(readText(rel))); return cache.get(rel); };
  const imports = (rel) => [...load(rel).code.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => posix.normalize(posix.join(posix.dirname(rel), m[1])));
  const out = [];
  const add = (file, items) => { for (const it of items) out.push({ kind: it.kind, file, key: it.key, multi: it.multi }); };
  // Breadth-first over local imports. exclude never applies here: whatever production imports is production code.
  const reach = (roots) => {
    const seen = new Set(); const queue = [...roots];
    while (queue.length) {
      const rel = queue.shift();
      if (seen.has(rel) || !/\.(?:js|mjs)$/.test(rel) || !existsSync(join(root, rel))) continue;
      seen.add(rel); queue.push(...imports(rel));
    }
    return [...seen];
  };

  const serverFiles = reach([SERVER_ENTRY]);
  const serverTexts = serverFiles.map((rel) => ({ file: rel, t: load(rel) }));
  for (const { file: rel, t } of serverTexts) {
    add(rel, [...routeEntries(t), ...serverTimers(t), ...udpEntries(t)]);
    if (/sse[\w-]*\.mjs$/.test(rel)) add(rel, sseSendEntries(t));
    if (/pa-notify-relay\.mjs$/.test(rel)) add(rel, relayEntries(t));
  }
  const clientDir = join(root, CLIENT_ROOT);
  const clientAll = existsSync(clientDir) ? [...walk(clientDir)].map((path) => relative(root, path).replace(/\\/g, '/')) : [];
  const inClient = (rel) => rel.startsWith(`${CLIENT_ROOT}/`);
  const clientFiles = reach([...clientAll.filter((rel) => !excluded(rel)), ...serverFiles.filter(inClient)]).filter(inClient).sort();
  const dispatched = new Set(clientFiles.flatMap((rel) => dispatchedNames(load(rel))));
  for (const rel of clientFiles) {
    const t = load(rel);
    add(rel, [...clientLiteralEntries(t), ...clientCallSites(t, wrappers), ...clientTimers(t), ...sseListenEntries(t, dispatched)]);
  }
  const nativeSkipped = !opts.nativeRepo;
  if (!nativeSkipped) for (const it of nativeEntries(opts.nativeRepo, opts.nativeRef)) out.push(it);

  const seen = new Set(); const entries = [];
  for (const it of out) {
    const id = `${it.kind}\0${it.file}\0${it.key}`;
    if (!it.multi) { if (seen.has(id)) continue; seen.add(id); }
    entries.push({ kind: it.kind, file: it.file, key: it.key });
  }
  return { entries, nativeSkipped, internal: internalGuard(serverTexts) };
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
export function checkRegistry(scan, registry, { today = new Date().toISOString().slice(0, 10), limits = LIMITS, tight = false } = {}) {
  const problems = [];
  if (registry.exclude !== undefined) problems.push({ code: 'EXCLUDE_IN_REGISTRY', detail: 'exclude is owned by DEFAULT_EXCLUDE in scripts/check-flow-registry.mjs; remove it from the registry' });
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
    if (e.orphan !== undefined && !String(e.orphan).trim()) problems.push({ code: 'ORPHAN_REASON_MISSING', kind: e.kind, file: e.file, key: e.key });
    registered.set(idOf(e), (registered.get(idOf(e)) ?? 0) + n);
  }
  if (untriaged > limits.untriagedMax) problems.push({ code: 'UNTRIAGED_OVER_BASELINE', detail: `UNTRIAGED=${untriaged}, ceiling ${limits.untriagedMax}; give new entries a real flow id (F###, P-xxx or UI)` });
  if (tight && untriaged < limits.untriagedMax) problems.push({ code: 'UNTRIAGED_CEILING_SLACK', detail: `UNTRIAGED=${untriaged} < ceiling ${limits.untriagedMax}; lower LIMITS.untriagedMax to ${untriaged}` });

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

  // SSE pairing: sent <-> listened on the Web side; a Native aux type the relay forwards <-> a Native producer (needs NATIVE_REPO).
  const orphanOk = new Set((registry.entries ?? []).filter((e) => String(e.orphan ?? '').trim()).map(idOf));
  const names = (prefix, kind = 'sse-event') => new Set(scan.entries.filter((e) => e.kind === kind && e.key.startsWith(prefix)).map((e) => e.key.slice(prefix.length)));
  const sent = names('send:'); const heard = names('listen:'); const produced = names('frame:', 'native-frame');
  const orphan = (e, detail) => { if (!orphanOk.has(idOf(e))) problems.push({ code: 'SSE_ORPHAN', kind: e.kind, file: e.file, key: e.key, detail }); };
  const once = new Set();
  for (const e of scan.entries) {
    if (once.has(idOf(e))) continue;
    once.add(idOf(e));
    if (e.kind === 'sse-event' && e.key.startsWith('send:') && !heard.has(e.key.slice(5))) orphan(e, 'sent, but no client listens; add the listener or orphan:"reason"');
    if (e.kind === 'sse-event' && e.key.startsWith('listen:') && !sent.has(e.key.slice(7)) && !EVENTSOURCE_BUILTIN.has(e.key.slice(7))) orphan(e, 'listened, but no server sends it; add the sender or orphan:"reason"');
    if (!scan.nativeSkipped && e.kind === 'relay-frame' && e.key.startsWith('aux:') && !produced.has(e.key.slice(4))) orphan(e, 'the relay forwards this Native aux type, but Native never sends it; orphan:"reason"');
  }
  problems.push(...(scan.internal ?? []));
  return { ok: problems.length === 0, problems, untriaged };
}
export const formatProblem = (p) => [p.code, p.kind && `kind=${p.kind}`, p.file && `file=${p.file}`, p.key && `key=${p.key}`, p.detail].filter(Boolean).join(' ');

export function run({ root, args = [], env = process.env, today, limits = LIMITS }) {
  const lines = [];
  const registryFile = join(root, REGISTRY_PATH);
  const registry = existsSync(registryFile) ? JSON.parse(readFileSync(registryFile, 'utf8')) : null;
  const scan = scanRepo(root, { wrappers: registry?.wrappers, nativeRepo: env.NATIVE_REPO, nativeRef: env.NATIVE_REF || 'origin/main' });
  if (args.includes('--print-inventory')) return { code: 0, out: scan.entries.map((e) => `${e.kind}\t${e.file}\t${e.key}`).join('\n') };
  const result = registry ? checkRegistry(scan, registry, { today, limits, tight: true }) : { ok: false, problems: [{ code: 'REGISTRY_MISSING', detail: REGISTRY_PATH }] };
  const messages = result.problems.map(formatProblem);
  // Not a failure yet: these flows still need their code rows (follow-up registration, see docs/g211/flow-registry.md).
  const used = new Set((registry?.entries ?? []).map((e) => e.flow));
  const flowsWithoutEntries = (registry?.flows ?? []).map((f) => f.id).filter((id) => !used.has(id));
  if (args.includes('--json'))
    return { code: result.ok ? 0 : 1, out: JSON.stringify({ result: result.ok ? 'PASS' : 'FAIL', firstBrokenLayer: result.ok ? null : result.problems[0].kind ?? result.problems[0].code, entries: scan.entries.length, nativeSkipped: scan.nativeSkipped, unexpectedCount: messages.length, unexpected: messages.slice(0, 30), flowsWithoutEntries }) };
  if (scan.nativeSkipped) lines.push('WARN native frames not checked: NATIVE_REPO is not set (CI has no Native checkout)');
  if (flowsWithoutEntries.length) lines.push(`WARN ${flowsWithoutEntries.length} flows have no code rows yet: ${flowsWithoutEntries.join(', ')}`);
  if (!result.ok) {
    lines.push('FLOW_REGISTRY: the code and docs/g211/flow-registry.json disagree. Register the flow (kind/file/key + flow id F###, P-xxx or UI) or remove the stale row; see docs/g211/flow-registry.md.');
    for (const m of messages) lines.push(`  ${m}`);
  } else lines.push(`check-flow-registry: ${scan.entries.length} flow entries match the registry (UNTRIAGED ${result.untriaged}/${limits.untriagedMax})`);
  return { code: result.ok ? 0 : 1, out: lines.join('\n') };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { code, out } = run({ root: join(dirname(fileURLToPath(import.meta.url)), '..'), args: process.argv.slice(2) });
  (code === 0 ? console.log : console.error)(out);
  process.exitCode = code;
}
