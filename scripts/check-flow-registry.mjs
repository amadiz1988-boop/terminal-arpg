#!/usr/bin/env node
// G8L-211 P-GUARD: every route, front-end fetch/EventSource/timer/trigger, SSE event, relay frame, UDP datagram and Native
// frame must be listed in docs/g211/flow-registry.json. A new one that is not listed fails CI (UNREGISTERED_FLOW); a listed
// one whose code is gone fails too (STALE_REGISTRY). Keys are "file + code text", never line numbers. Rules: docs/g211/flow-registry.md.
// Two layers: this static one reads calls, timers, triggers, aliases and loops on the TypeScript AST (scripts/flow-ast.mjs)
// with the name lists of the registry's `rules`; the runtime one (scripts/g211-flow-probe.mjs, page fixture
// scripts/g211-page-fixture.mjs) runs the page idle and fails a repeated read whatever way it was written.
// A false positive goes in the registry `allow` list (reason + G8L id each, and the count may never exceed LIMITS.allowMax) -
// there is no wildcard skip. Native frames are read from NATIVE_REPO (git ref NATIVE_REF, default origin/main); unset = skipped with a warning.
// Also: SSE events must pair (sent <-> listened, Native aux type <-> Native producer) or carry orphan:"reason", and every
// /api/internal route sits behind a loopback helper that rejects tunnelled (cf-*) requests and decides on its answer.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, posix, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TIMEOUT_POLL_BODY, callBody } from './check-no-state-polling.mjs';
import { astEntries, guardDecides, internalRouteHandlers, lineAt, normalizePath, parseScript, sseTextSends, subRouteEntries } from './flow-ast.mjs';
import { validateRuntime } from './g211-flow-probe.mjs';
import { checkNativeEvents, checkNativeFrames, readNotifyEvents } from './native-events-pairing.mjs';

export const REGISTRY_PATH = 'docs/g211/flow-registry.json';
export const SERVER_ENTRY = 'ops/ro-stack/dashboard.mjs';
export const CLIENT_ROOT = 'ops/ro-stack/dashboard';
// Ceilings live here, not in the registry, so raising one shows up in review. Both may only go down: the CLI run also fails
// when UNTRIAGED is below the ceiling (lower it), and the unit test pins the ceiling this guard shipped with.
export const LIMITS = Object.freeze({ untriagedMax: 0, allowMax: 0, flowsWithoutEntriesMax: 39 });
// What this guard does not see yet. Every run prints each as a WARN; one past `until` fails (KNOWN_GAP_EXPIRED). Each has an
// owner. The unit test compares this list with origin/main's: an `until` may only move earlier, a gap may only leave by
// moving to FIXED_GAPS with the test that proves it (docs/g211/flow-registry.md lists the same ids).
export const KNOWN_GAPS = Object.freeze([
  { id: 'GAP-1', owner: 'G8L-211 P-GUARD', until: '2027-01-31', text: 'a global object handed away as a plain value and read by a computed name elsewhere (Object.getOwnPropertyDescriptor(window, k)) or code fetched as text: the runtime layer sees it when that code runs；12/15 中控裁：併 J-D 收尾（DECISIONS 12/15）' },
  { id: 'GAP-2', owner: 'G8L-211 P-GUARD', until: '2027-01-31', text: 'server-timer sql/needsViewer columns (sql>0 without a viewer -> FAIL) are not checked statically; the runtime layer checks server-timer SQL in node tests (SERVER_TIMER_SQL); G8L-211 follow-up；12/15 中控裁：併 J-D 收尾（DECISIONS 12/15）' },
  { id: 'GAP-3', owner: 'G8L-211 P-GUARD', until: '2027-01-31', text: 'internal-guard knows a loopback helper by its name (*loopback*Request / *local*Request); a route outside an if (switch/case, a lookup table) is read by its first 6 lines；12/15 中控裁：併 J-D 收尾（DECISIONS 12/15）' },
  { id: 'GAP-4', owner: 'G8L-211 P-GUARD', until: '2027-01-31', text: 'a function other than a whole-state loader or network wrapper handed to a user DOM event (click, input...) is not a flow row (user actions are allowed reads; the runtime layer counts what they cause)；12/15 中控裁：併 J-D 收尾（DECISIONS 12/15）' },
]);
// A gap that is closed: it leaves KNOWN_GAPS only through here, naming the unit test that now fails its sample.
export const FIXED_GAPS = Object.freeze([]);
// Owned here, not by the registry (a registry `exclude` fails). A file that production code imports is scanned anyway.
// G8L-211 push-sweep V7: build output of a tree that is already registered. odin-rbl-bundle/ is scripts/gen-odin-rbl-bundle.mjs's minified copy of
// vendor/rbl (the same roBrowser code, ~1900 rows of fragments that change on every regeneration); app.js imports it, so DEFAULT_EXCLUDE cannot
// skip it (imports always win). The import walk stops at these files: the registered source rows are the truth, the runtime layer sees the rest.
export const GENERATED_BUNDLES = Object.freeze(['(^|/)dashboard/odin-rbl-bundle/']);
export const DEFAULT_EXCLUDE = Object.freeze([
  '(^|/)test-[^/]*$', '\\.test\\.mjs$', '(^|/)tests/', '(^|/)krm-[^/]*$', '(^|/)deploy[^/]*(/|$)', '(^|/)dev-console/', '/poc/[^/]+/preview-server\\.mjs$',
  // G8L-211 B1: roBrowserLegacy verbatim (GPL-3, browser side, not wired into any page yet); B3 wiring gets its own flow review.
  '(^|/)dashboard/vendor/rbl/',
]);
// The name lists both layers use live in the registry `rules` (one copy of the data). Each must be there; the unit test lets
// a list only grow compared with origin/main. DOM_EVENTS below stays here: adding a name to it would hide an SSE listen.
export const RULE_LISTS = Object.freeze(['networkPrimitives', 'wrappers', 'loaders', 'clientTimers', 'memberTimers', 'serverTimers', 'timerModules', 'globalObjects', 'lifecycleEvents', 'globalOnlyEvents', 'triggerConstructors', 'dynamicCode']);
const TIMER_LABEL = { setInterval: 'interval', requestAnimationFrame: 'raf', requestIdleCallback: 'idle', 'AbortSignal.timeout': 'abort-timeout', 'scheduler.postTask': 'task', 'scheduler.wait': 'task' };
// Every timer is registered (a pure-UI one as flow UI): a named callback (`setTimeout(loop, 3000)`) hides what it reads.
const POLL_BODY = new RegExp(`${TIMEOUT_POLL_BODY.source}|\\blocation\\.(?:assign|reload|replace)\\b|\\b(?:serviceRequest|requestJson|stateFetch)\\s*\\(`);
export function rulesOf(registry) {
  const rules = registry?.rules;
  const missing = RULE_LISTS.filter((k) => !Array.isArray(rules?.[k]) || !rules[k].length || !rules[k].every((x) => typeof x === 'string' && x));
  if (missing.length) throw Object.assign(new Error(`RULES_MISSING ${missing.join(', ')}: docs/g211/flow-registry.json rules.<list> must be a non-empty string list`), { code: 'RULES_MISSING' });
  return { ...Object.fromEntries(RULE_LISTS.map((k) => [k, [...rules[k]]])), timerLabels: TIMER_LABEL, pollBody: POLL_BODY };
}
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
const KIND_ORDER = ['route', 'client-call', 'client-timer', 'server-timer', 'sse-event', 'relay-frame', 'native-frame', 'udp', 'import'];
const SINGLE_USE_KINDS = new Set(['route', 'sse-event', 'relay-frame', 'udp']);

// ---- tokenizer: blank comments (keeping offsets and newlines), keep strings, collect regex literals ----
// `code` keeps string and template text (keys and paths come from it); `bare` has the same offsets with that text blanked
// too, so a pattern matched on `bare` is real code, never words inside a string, a template or a regex.
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'case', 'in', 'of', 'void', 'delete', 'throw', 'else', 'do']);
export function tokenize(text) {
  const n = text.length;
  const parts = [];
  const bareParts = [];
  const regexes = [];
  let i = 0;
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  const emit = (s, bare = s) => { parts.push(s); bareParts.push(bare); };
  const literal = (s) => emit(s, s[0] + blank(s.slice(1, -1)) + s.slice(-1));
  function template() {
    emit('`'); i += 1;
    while (i < n) {
      const c = text[i];
      if (c === '\\') { const s = text.slice(i, i + 2); emit(s, blank(s)); i += 2; }
      else if (c === '`') { emit(c); i += 1; return; }
      else if (c === '$' && text[i + 1] === '{') { emit('${'); i += 2; code(true); }
      else { emit(c, blank(c)); i += 1; }
    }
  }
  function code(untilBrace) {
    let depth = 0; let last = ''; let word = '';
    while (i < n) {
      const c = text[i]; const d = text[i + 1];
      if (c === '/' && d === '/') { let j = text.indexOf('\n', i); if (j < 0) j = n; emit(blank(text.slice(i, j))); i = j; }
      else if (c === '/' && d === '*') { let j = text.indexOf('*/', i + 2); j = j < 0 ? n : j + 2; emit(blank(text.slice(i, j))); i = j; }
      else if (c === "'" || c === '"') {
        let j = i + 1;
        while (j < n && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
        literal(text.slice(i, j + 1)); i = j + 1; last = 's';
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
        literal(text.slice(i, j)); i = j; last = 'r';
      } else {
        if (c === '{') depth += 1;
        else if (c === '}') { if (untilBrace && depth === 0) { emit(c); i += 1; return; } depth -= 1; }
        emit(c); i += 1;
        if (/[\w$]/.test(c)) { word = last === 'w' ? word + c : c; last = 'w'; }
        else if (!/\s/.test(c)) last = c;
      }
    }
  }
  code(false);
  return { code: parts.join(''), bare: bareParts.join(''), regexes };
}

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
// Server files that write SSE frames: the basename starts a word with `sse` (state-sse.mjs, combat-sse.mjs). Anchored, so a name
// that only contains the letters (ro-asset-resolver.mjs, whose `type === 'Weapon'` is an item type, not an event) is not scanned.
export const SSE_SENDER_FILE = /(?:^|[/-])sse[\w-]*\.mjs$/;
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
  for (const m of code.matchAll(/(?<![\w$])(?:([\w$]+)\s*\.\s*)?addEventListener\(\s*(?:'([\w:-]+)'|"([\w:-]+)"|`([\w:-]+)`|(\w+))/g)) {
    const isStream = Boolean(m[1]) && (streams.has(m[1]) || /stream|source|sse|^es$/i.test(m[1]));
    const name = m[2] ?? m[3] ?? m[4];
    if (name) { if ((isStream || !DOM_EVENTS.has(name)) && !isDispatched(dispatched, name)) names.add(name); continue; }
    if (!isStream) continue;
    const near = (from, to) => [...code.slice(Math.max(0, from), to).matchAll(/\bof\s*\[([^\]]*)\]/g)];
    const before = near(m.index - 400, m.index); const after = near(m.index, m.index + 600);
    const array = before.length ? before[before.length - 1] : after[0];
    const list = array ? quoted(array[1]) : [];
    (list.length ? list : [`<${m[5]}>`]).forEach((n) => names.add(n));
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
  // The route must use the answer: `if (!guard(request))`, `const r = guard(…)`, `guard(r) && …`. A bare statement
  // `guard(request);` (or `await guard(request);`) throws the answer away and guards nothing.
  const checksResult = (window, name) => [...window.matchAll(new RegExp(`(?<![\\w$.])${name.replace(/\$/g, '\\$')}\\s*\\(`, 'g'))].some((m) => {
    const statementStart = /(?:^|[;{}])\s*(?:(?:await|void)\s+)*$/.test(window.slice(0, m.index));
    const statementEnd = /^\s*(?:;|$|\n)/.test(window.slice(m.index + m[0].length - 1 + callBody(window, m.index + m[0].length - 1).length));
    return !(statementStart && statementEnd);
  });
  const problems = [];
  for (const [name, list] of defs) if (GUARD_NAME.test(name) && !safe.has(name)) problems.push({ code: 'INTERNAL_GUARD_UNSAFE', kind: 'internal-guard', file: list[0].file, key: name, detail: 'a loopback helper must reject cf-*/forwarded requests (or call one that does)' });
  const guardKind = (call) => { const c = call.expression; const name = c.text ?? c.name?.text; return name && safe.has(name) ? (GUARD_NAME.test(name) ? 'predicate' : 'handler') : null; };
  for (const { file, t, sf } of serverTexts) {
    const lines = t.code.split('\n');
    const handlers = new Map(internalRouteHandlers(sf).map((h) => [h.pos, h]));
    for (const m of t.code.matchAll(/['"`](\/api\/internal\/[^'"`\s]*)['"`]/g)) {
      const at = t.code.slice(0, m.index).split('\n').length - 1;
      const line = lines[at];
      if (!/pathname/.test(line) && !/^\s*:/.test(t.code.slice(m.index + m[0].length))) continue; // a URL some client probes, not a route
      // The route's handler is the `if` that tests its path (AST): the guard's answer has to decide something in it.
      const ifStatement = handlers.get(m.index)?.ifStatement;
      let guarded;
      if (ifStatement) guarded = guardDecides(ifStatement, sf, guardKind);
      else {
        // Not in an if (a switch case, a table): up to 5 more lines, ending before the next route condition (GAP-3).
        let to = at + 1;
        while (to < Math.min(lines.length, at + 6) && !/\bpathname\b/.test(lines[to])) to += 1;
        guarded = [...safe].some((s) => checksResult(lines.slice(at, to).join('\n'), s));
      }
      if (!guarded) problems.push({ code: 'INTERNAL_UNGUARDED', kind: 'route', file, key: `${methodNear(t.code, m.index)} ${normalizePath(m[1])}`, detail: 'the route\'s own if must decide on a cf-*-rejecting loopback helper (if (!directLoopbackRequest(request)) return 404)' });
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
function* walk(dir, ext = /\.(?:js|mjs)$/) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p, ext);
    else if (ext.test(e.name)) yield p;
  }
}
const SCRIPT_FILE = /\.(?:js|mjs)$/;
// A module path as the page or Node resolves it: drop ?query/#hash; `/x` is the dashboard web root.
function resolveModule(fromFile, spec) {
  const path = spec.replace(/[?#].*$/, '');
  if (path.startsWith('/')) return posix.normalize(posix.join(CLIENT_ROOT, path));
  if (/^\.{1,2}\//.test(path)) return posix.normalize(posix.join(posix.dirname(fromFile), path));
  return null; // a package name
}
// Local modules a file loads: static/dynamic imports and, in front-end code, any string that names a script
// (`loadDeferredScript('/x.js?v=1')`, `new Worker('./w.js')`). A template path (`./rv-${n}.mjs`) is matched against the
// files in its directory; a computed one (`import(path)`) becomes an `import` row that has to be registered.
function moduleRefs(root, rel, t, client) {
  const refs = []; const computed = [];
  for (const m of t.bare.matchAll(/\bfrom\s*(?=['"])|\bimport\s*\(\s*|\bimport\s+(?=['"])|\bexport\s*\*\s*from\s*(?=['"])/g)) {
    const at = m.index + m[0].length;
    const lit = /^(['"])([^'"\n]*)\1/.exec(t.code.slice(at, at + 300));
    if (lit) { refs.push(resolveModule(rel, lit[2])); continue; }
    const tpl = /^`([^`]*)`/.exec(t.code.slice(at, at + 300));
    if (tpl) {
      const pattern = resolveModule(rel, tpl[1].replace(/\$\{[^}]*\}/g, '\u0000'));
      if (!pattern || !pattern.includes('\u0000')) { refs.push(pattern); continue; }
      const dir = pattern.slice(0, pattern.lastIndexOf('/', pattern.indexOf('\u0000')));
      const re = new RegExp(`^${pattern.split('\u0000').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
      if (existsSync(join(root, dir))) for (const p of walk(join(root, dir), SCRIPT_FILE)) { const r = relative(root, p).replace(/\\/g, '/'); if (re.test(r)) refs.push(r); }
      continue;
    }
    if (/^import/.test(m[0]) && !/^\s*\)/.test(t.bare.slice(at))) computed.push({ kind: 'import', multi: true, key: `import(${lineAt(t.code, m.index).slice(0, 120)}` });
  }
  if (client) for (const m of t.code.matchAll(/['"`]((?:\.{1,2})?\/[\w./-]+\.m?js)(?:[?#][^'"`\s]*)?['"`]/g)) refs.push(resolveModule(rel, m[1]));
  return { refs: refs.filter(Boolean), computed };
}
// The dashboard pages: each <script src> is a front-end root, and inline script (a <script> body or an on*= attribute) is
// scanned as front-end code of the page itself (everything else on the page is blanked, so offsets and lines stay).
function htmlPages(root, readText) {
  const dir = join(root, CLIENT_ROOT);
  const roots = []; const inline = [];
  if (!existsSync(dir)) return { roots, inline };
  for (const path of walk(dir, /\.html?$/)) {
    const rel = relative(root, path).replace(/\\/g, '/');
    const html = readText(rel).replace(/<!--[\s\S]*?-->/g, (s) => s.replace(/[^\n]/g, ' '));
    const keep = [];
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
      const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(m[1]);
      if (src) { roots.push(resolveModule(rel, /^[./]/.test(src[1]) ? src[1] : `./${src[1]}`)); continue; }
      if (/\btype\s*=\s*["'](?:application\/(?:ld\+)?json|importmap|text\/template)["']/i.test(m[1])) continue;
      const at = m.index + m[0].indexOf('>') + 1;
      keep.push([at, at + m[2].length]);
    }
    for (const m of html.matchAll(/<[a-z][\w-]*\b[^>]*?\son[a-z]+\s*=\s*(["'])([^"']*)\1/gi)) { const at = m.index + m[0].length - 1 - m[2].length; keep.push([at, at + m[2].length]); }
    if (!keep.length) continue;
    let text = html.replace(/[^\n]/g, ' ');
    // Each piece stays its own statement (`;` on the blank just before it), so the AST never joins two handlers.
    for (const [a, b] of keep) text = text.slice(0, Math.max(0, a - 1)) + (a > 0 ? ';' : '') + html.slice(a, b).replace(/&quot;/g, '"     ').replace(/&#39;/g, "'    ") + text.slice(b);
    inline.push({ rel, text });
  }
  return { roots: roots.filter(Boolean), inline };
}
// Keep only the current source per file across repeated mutation scans.
const PARSED = new Map();
function parsed(rel, text) {
  let hit = PARSED.get(rel);
  if (!hit || hit.text !== text) {
    if (!hit && PARSED.size >= 4000) PARSED.clear();
    const t = tokenize(text); let sf = null;
    hit = { text, t, sf: () => (sf ??= parseScript(t.code, rel)), rows: new Map() };
    PARSED.set(rel, hit);
  }
  return hit;
}
export function scanRepo(root, opts = {}) {
  const skip = (opts.exclude ?? DEFAULT_EXCLUDE).map((s) => new RegExp(s));
  const excluded = (rel) => skip.some((re) => re.test(rel));
  const generated = (opts.generated ?? GENERATED_BUNDLES).map((x) => new RegExp(x));
  const readText = opts.readText ?? ((rel) => readFileSync(join(root, rel), 'utf8'));
  const registryFile = join(root, REGISTRY_PATH);
  const rules = opts.rules ?? rulesOf(opts.registry ?? (existsSync(registryFile) ? JSON.parse(readFileSync(registryFile, 'utf8')) : null));
  const inline = new Map(); // an html page: its scripts and on*= handlers, everything else blanked
  const source = (rel) => inline.get(rel) ?? readText(rel);
  const cache = new Map();
  const load = (rel) => { if (!cache.has(rel)) cache.set(rel, parsed(rel, source(rel)).t); return cache.get(rel); };
  const trees = new Map();
  const ast = (rel) => { if (!trees.has(rel)) trees.set(rel, parsed(rel, source(rel)).sf()); return trees.get(rel); };
  const rulesKey = JSON.stringify(rules);
  const flows = (rel, client) => {
    const hit = parsed(rel, source(rel)); const k = `${client}${rulesKey}`;
    if (!hit.rows.has(k)) hit.rows.set(k, astEntries(load(rel), ast(rel), { client, rules, wrappers: rules.wrappers }));
    return hit.rows.get(k);
  };
  const inClient = (rel) => rel.startsWith(`${CLIENT_ROOT}/`);
  const refs = new Map();
  const refsOf = (rel) => { if (!refs.has(rel)) refs.set(rel, moduleRefs(root, rel, load(rel), inClient(rel))); return refs.get(rel); };
  const out = [];
  const add = (file, items) => { for (const it of items) out.push({ kind: it.kind, file, key: it.key, multi: it.multi }); };
  // Breadth-first over local imports. exclude never applies here: whatever production imports is production code.
  const reach = (roots) => {
    const seen = new Set(); const queue = [...roots];
    while (queue.length) {
      const rel = queue.shift();
      if (seen.has(rel) || !SCRIPT_FILE.test(rel) || generated.some((re) => re.test(rel)) || !existsSync(join(root, rel))) continue;
      seen.add(rel); queue.push(...refsOf(rel).refs);
    }
    return [...seen];
  };

  const serverFiles = reach([SERVER_ENTRY]);
  const serverTexts = serverFiles.map((rel) => ({ file: rel, t: load(rel), sf: ast(rel) }));
  for (const { file: rel, t, sf } of serverTexts) {
    add(rel, [...routeEntries(t), ...subRouteEntries(t, sf, methodNear), ...flows(rel, false), ...udpEntries(t), ...refsOf(rel).computed]);
    if (SSE_SENDER_FILE.test(rel)) add(rel, [...sseSendEntries(t), ...sseTextSends(t, sf)]);
    if (/pa-notify-relay\.mjs$/.test(rel)) add(rel, relayEntries(t));
  }
  const clientDir = join(root, CLIENT_ROOT);
  const clientAll = existsSync(clientDir) ? [...walk(clientDir)].map((path) => relative(root, path).replace(/\\/g, '/')) : [];
  const pages = htmlPages(root, readText);
  for (const { rel, text } of pages.inline) inline.set(rel, text);
  const inlineRoots = pages.inline.flatMap(({ rel }) => refsOf(rel).refs);
  const clientFiles = [
    ...reach([...clientAll.filter((rel) => !excluded(rel)), ...pages.roots, ...inlineRoots, ...serverFiles.filter(inClient)]),
    ...pages.inline.map(({ rel }) => rel),
  ].filter(inClient).sort();
  const dispatched = new Set(clientFiles.flatMap((rel) => dispatchedNames(load(rel))));
  for (const rel of clientFiles) {
    const t = load(rel);
    add(rel, [...clientLiteralEntries(t), ...flows(rel, true), ...sseListenEntries(t, dispatched), ...refsOf(rel).computed]);
  }
  const nativeSkipped = !opts.nativeRepo;
  if (!nativeSkipped) for (const it of nativeEntries(opts.nativeRepo, opts.nativeRef)) out.push(it);

  const seen = new Set(); const entries = [];
  for (const it of out) {
    const id = `${it.kind}\0${it.file}\0${it.key}`;
    if (!it.multi) { if (seen.has(id)) continue; seen.add(id); }
    entries.push({ kind: it.kind, file: it.file, key: it.key });
  }
  return { entries, nativeSkipped, internal: internalGuard(serverTexts), notifyEvents: readNotifyEvents(readText), root };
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
  const sent = names('send:'); const heard = names('listen:');
  const orphan = (e, detail) => { if (!orphanOk.has(idOf(e))) problems.push({ code: 'SSE_ORPHAN', kind: e.kind, file: e.file, key: e.key, detail }); };
  const once = new Set();
  for (const e of scan.entries) {
    if (once.has(idOf(e))) continue;
    once.add(idOf(e));
    if (e.kind === 'sse-event' && e.key.startsWith('send:') && !heard.has(e.key.slice(5))) orphan(e, 'sent, but no client listens; add the listener or orphan:"reason"');
    if (e.kind === 'sse-event' && e.key.startsWith('listen:') && !sent.has(e.key.slice(7)) && !EVENTSOURCE_BUILTIN.has(e.key.slice(7))) orphan(e, 'listened, but no server sends it; add the sender or orphan:"reason"');
  }
  if (scan.notifyEvents !== undefined) problems.push(...checkNativeFrames({ table: scan.notifyEvents, entries: scan.entries, registry }));
  if (scan.notifyEvents && scan.root) problems.push(...checkNativeEvents({ table: scan.notifyEvents, registry, root: scan.root }));
  problems.push(...(scan.internal ?? []));

  // Flows that still have no code row (follow-up registration): the count may only go down, like UNTRIAGED.
  const used = new Set((registry.entries ?? []).map((e) => e.flow));
  const flowsWithoutEntries = (registry.flows ?? []).map((f) => f.id).filter((id) => !used.has(id));
  if (Number.isInteger(limits.flowsWithoutEntriesMax)) {
    const n = flowsWithoutEntries.length;
    if (n > limits.flowsWithoutEntriesMax) problems.push({ code: 'FLOWS_WITHOUT_ENTRIES_OVER_BASELINE', detail: `${n} flows have no code row, ceiling ${limits.flowsWithoutEntriesMax}; register their code rows` });
    if (tight && n < limits.flowsWithoutEntriesMax) problems.push({ code: 'FLOWS_WITHOUT_ENTRIES_CEILING_SLACK', detail: `${n} flows have no code row < ceiling ${limits.flowsWithoutEntriesMax}; lower LIMITS.flowsWithoutEntriesMax to ${n}` });
  }
  for (const gap of KNOWN_GAPS) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(gap.until ?? '') || !String(gap.owner ?? '').trim()) problems.push({ code: 'KNOWN_GAP_INVALID', key: gap.id, detail: 'every known gap needs until (YYYY-MM-DD) and an owner' });
    else if (today > gap.until) problems.push({ code: 'KNOWN_GAP_EXPIRED', key: gap.id, detail: `${gap.text} (until ${gap.until}, owner ${gap.owner})` });
  }
  try { rulesOf(registry); } catch (error) { problems.push({ code: 'RULES_MISSING', detail: error.message }); }
  for (const p of validateRuntime(registry.runtime ?? {}, today)) problems.push({ code: p.split(' ')[0], detail: p.slice(p.indexOf(' ') + 1) });
  if (!registry.runtime) problems.push({ code: 'RUNTIME_MISSING', detail: 'registry runtime {exceptions, allow, residual, leaveEvents} feeds the runtime layer' });
  return { ok: problems.length === 0, problems, untriaged, flowsWithoutEntries };
}
// ---- pins: what may only tighten, compared with a base (origin/main's files, or the snapshot taken when this shipped) ----
// gapsFromSource / limitsFromSource read them out of a check-flow-registry.mjs text (main's copy is read with git show).
export function gapsFromSource(text) {
  const block = (name) => { const at = text.indexOf(`export const ${name} = Object.freeze([`); return at < 0 ? '' : text.slice(at, text.indexOf(']);', at)); };
  const rows = (s) => [...s.matchAll(/\{\s*id:\s*'(GAP-\d+)'([^\n]*)\}/g)].map((m) => ({ id: m[1], until: /until:\s*'([\d-]+)'/.exec(m[2])?.[1] ?? null, owner: /owner:\s*'([^']*)'/.exec(m[2])?.[1] ?? null, test: /test:\s*'([^']*)'/.exec(m[2])?.[1] ?? null }));
  return { known: rows(block('KNOWN_GAPS')), fixed: rows(block('FIXED_GAPS')) };
}
export const limitsFromSource = (text) => Object.fromEntries([...(/export const LIMITS = Object\.freeze\(\{([^}]*)\}\)/.exec(text)?.[1] ?? '').matchAll(/(\w+):\s*(\d+)/g)].map((m) => [m[1], Number(m[2])]));
// base/now: { gaps: {known, fixed}, limits, registry }. testTitles: the unit-test titles a FIXED gap may name.
// 12/15 中控裁：這 5 項（GAP-1～4、runtime R-1）併 J-D 收尾，可放寬到此日；其他規則與日期不放寬。
export const JD_DEFERRED = Object.freeze({ until: '2027-01-31', ids: Object.freeze(['GAP-1', 'GAP-2', 'GAP-3', 'GAP-4', 'R-1']) });
const deferredOk = (id, until) => JD_DEFERRED.ids.includes(id) && until <= JD_DEFERRED.until;
export function comparePins(base, now, { testTitles = [] } = {}) {
  const out = [];
  const nowGap = new Map(now.gaps.known.map((g) => [g.id, g]));
  const nowFixed = new Map(now.gaps.fixed.map((g) => [g.id, g]));
  for (const g of base.gaps.known) {
    const n = nowGap.get(g.id);
    if (n) { if (!n.until || (g.until && n.until > g.until && !deferredOk(g.id, n.until))) out.push(`PIN_GAP_UNTIL_LATER ${g.id}: until ${n.until} is later than ${g.until}`); if (!String(n.owner ?? '').trim()) out.push(`PIN_GAP_OWNER ${g.id}: owner removed`); continue; }
    const f = nowFixed.get(g.id);
    if (!f) out.push(`PIN_GAP_REMOVED ${g.id}: a known gap leaves only through FIXED_GAPS with the test that proves it`);
    else if (!f.test || !testTitles.includes(f.test)) out.push(`PIN_GAP_FIXED_UNPROVEN ${g.id}: FIXED_GAPS test "${f.test}" is not a unit test title`);
  }
  for (const g of base.gaps.fixed) if (!nowFixed.has(g.id) && !nowGap.has(g.id)) out.push(`PIN_GAP_REMOVED ${g.id}: a fixed gap stays listed`);
  for (const [k, v] of Object.entries(base.limits ?? {})) if (Number.isInteger(now.limits?.[k]) && now.limits[k] > v) out.push(`PIN_LIMIT_RAISED ${k}: ${now.limits[k]} > ${v}`);
  const br = base.registry ?? {}; const nr = now.registry ?? {};
  for (const k of RULE_LISTS) for (const name of br.rules?.[k] ?? []) if (!(nr.rules?.[k] ?? []).includes(name)) out.push(`PIN_RULE_REMOVED rules.${k}: ${name}`);
  const ids = (list) => new Map((list ?? []).map((e) => [e.id, e]));
  const [bx, ba, bres] = [ids(br.runtime?.exceptions), ids(br.runtime?.allow), ids(br.runtime?.residual)];
  for (const e of nr.runtime?.exceptions ?? []) if (!bx.has(e.id)) out.push(`PIN_EXCEPTION_ADDED ${e.id}: the 不算違規 list only shrinks (a new one needs 中控 approval and the rule text first)`);
  for (const a of nr.runtime?.allow ?? []) {
    const b = ba.get(a.id);
    if (!b) out.push(`PIN_RUNTIME_ALLOW_ADDED ${a.id}`);
    else if (JSON.stringify(a.match) !== JSON.stringify(b.match) || (a.max ?? 1) > (b.max ?? 1) || (a.perSecond ?? 0) > (b.perSecond ?? 0)) out.push(`PIN_RUNTIME_ALLOW_WIDENED ${a.id}`);
  }
  for (const r of nr.runtime?.residual ?? []) {
    const b = bres.get(r.id);
    if (!b) out.push(`PIN_RESIDUAL_ADDED ${r.id}: a new violation is fixed, not listed`);
    else if ((r.until > b.until && !deferredOk(r.id, r.until)) || JSON.stringify(r.match) !== JSON.stringify(b.match)) out.push(`PIN_RESIDUAL_WIDENED ${r.id}: until/match may only tighten`);
  }
  for (const e of nr.runtime?.leaveEvents ?? []) if (!(br.runtime?.leaveEvents ?? []).includes(e)) out.push(`PIN_LEAVE_EVENT_ADDED ${e}: the idle page fires every lifecycle event but these`);
  if ((nr.runtime?.idleSeconds ?? 0) < (br.runtime?.idleSeconds ?? 0)) out.push(`PIN_IDLE_SHORTER ${nr.runtime?.idleSeconds} < ${br.runtime?.idleSeconds}`);
  return out;
}
export const formatProblem = (p) => [p.code, p.kind && `kind=${p.kind}`, p.file && `file=${p.file}`, p.key && `key=${p.key}`, p.detail].filter(Boolean).join(' ');

export function run({ root, args = [], env = process.env, today, limits = LIMITS }) {
  const lines = [];
  const registryFile = join(root, REGISTRY_PATH);
  const registry = existsSync(registryFile) ? JSON.parse(readFileSync(registryFile, 'utf8')) : null;
  if (!registry) return { code: 1, out: args.includes('--json') ? JSON.stringify({ result: 'FAIL', firstBrokenLayer: 'REGISTRY_MISSING', unexpected: [`REGISTRY_MISSING ${REGISTRY_PATH}`] }) : `FLOW_REGISTRY: REGISTRY_MISSING ${REGISTRY_PATH}` };
  let scan;
  try { scan = scanRepo(root, { registry, nativeRepo: env.NATIVE_REPO, nativeRef: env.NATIVE_REF || 'origin/main' }); }
  catch (error) { if (error.code !== 'RULES_MISSING') throw error; return { code: 1, out: args.includes('--json') ? JSON.stringify({ result: 'FAIL', firstBrokenLayer: 'RULES_MISSING', unexpected: [error.message] }) : `FLOW_REGISTRY: ${error.message}` }; }
  if (args.includes('--print-inventory')) return { code: 0, out: scan.entries.map((e) => `${e.kind}\t${e.file}\t${e.key}`).join('\n') };
  const result = checkRegistry(scan, registry, { today, limits, tight: true });
  const messages = result.problems.map(formatProblem);
  // These flows still need their code rows (follow-up registration, see docs/g211/flow-registry.md); the count is capped.
  const flowsWithoutEntries = result.flowsWithoutEntries ?? [];
  if (args.includes('--json'))
    return { code: result.ok ? 0 : 1, out: JSON.stringify({ result: result.ok ? 'PASS' : 'FAIL', firstBrokenLayer: result.ok ? null : result.problems[0].kind ?? result.problems[0].code, entries: scan.entries.length, nativeSkipped: scan.nativeSkipped, unexpectedCount: messages.length, unexpected: messages.slice(0, 30), flowsWithoutEntries, knownGaps: KNOWN_GAPS.map((g) => g.id), knownGapDates: Object.fromEntries(KNOWN_GAPS.map((g) => [g.id, g.until])) }) };
  if (scan.nativeSkipped) lines.push('WARN native frames not checked: NATIVE_REPO is not set (CI has no Native checkout)');
  for (const gap of KNOWN_GAPS) lines.push(`WARN known gap ${gap.id}: ${gap.text} (until ${gap.until}, owner ${gap.owner})`);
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
