// G8L-211 standby-text fix1: the set of codes Native can put in PHASE standbyReason (live_standby_reason), read from Native source.
// Usage: node scripts/g211-tt/extract-standby-reasons.mjs --native <ghost-island-rathena checkout> [--ref <sha>] [--write | --check]
//        node scripts/g211-tt/extract-standby-reasons.mjs --native-root <directory with src/map> [--write | --check]
// Writes docs/g211/native-contract/standby-reasons.json and its hash in manifest.json "derived". Native's own tables do not have this set
// (arrival-reasons.json standbyReasons covers only the farm arv; reason-codes.json has no standby channel), so it is derived here.
// How: every return of live_standby_reason is resolved back to string literals through fields, parameters (all call sites), locals,
// lambdas, out-parameters, functions that return a code, and the two persisted markers (_farmRestore, _pendingFarmSwitch). Anything it
// cannot resolve is an error, never a silent skip: a new Native site either resolves to literals or stops the run.
import { normalizePaSources } from '../lib/pa-source.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CONTRACT_NAME = 'standby-reasons.json';
export const CONTRACT_URL = new URL(`../../docs/g211/native-contract/${CONTRACT_NAME}`, import.meta.url);
const MANIFEST_URL = new URL('../../docs/g211/native-contract/manifest.json', import.meta.url);
const SCANNED = /^src\/map\/((persistent_agent|m1_|pa_)[\w]*\.(cpp|hpp|inc)|clif\.(cpp|hpp))$/; // clif: the refine attempt's reason
const CODE = /^[A-Z][A-Z0-9_]*$/;
const ROOT_FN = 'live_standby_reason';

// Explicit rules, each pinned by the Native text it relies on. If a needle is gone the rule is stale and the run fails (RULE_STALE).
const RULES = Object.freeze([
  { id: 'inventory-gate', fn: 'live_runtime_phase', needles: ['if (runtime.inventory_block_reason == "INVENTORY_MAJOR_OVERWEIGHT")\n\t\treturn "INVENTORY_CAPACITY_BLOCKED";'],
    why: 'live_standby_reason returns inventory_block_reason only in phase INVENTORY_CAPACITY_BLOCKED, which needs this exact value' },
  { id: 'farm-restore-standby-only', fn: 'persistent_agent_state_defer_farm', needles: ['{"state", restart_deferred ? "DEFERRED" : "STANDBY"}'],
    why: 'a DEFERRED marker (restart_deferred = true) is never a standby reason: restore_standby returns false or FARM_RESTORE_INVALID' },
  { id: 'farm-restore-reader', fn: 'persistent_agent_state_restore_standby', needles: ['if (marker.at("state") == "STANDBY")\n\t\t\treason = marker.at("reason").get<std::string>();'],
    why: 'only a STANDBY marker gives its own reason' },
  { id: 'teleport-row-reason', fn: 'persistent_agent_state_teleport_char_lost', needles: ['reason = sql_text(1);', "`command_status`='REJECTED',"],
    why: 'the reason read back from the teleport row: the REJECTED code this function writes there (a row it did not close is ACCEPTED/CONFIRMED and the caller returns before using the reason)' },
  { id: 'refine-attempt-reason', fn: 'execute_service', needles: ['const RefineAttemptResult attempt = clif_refineui_attempt(', 'return attempt.reason;'],
    why: 'RefineAttemptResult.reason: its default (clif.hpp) and every literal a RefineAttemptResult-taking clif function assigns to .reason' },
]);

// ---------------------------------------------------------------- source model
// Comments become spaces (newlines kept, so offsets keep their line numbers); string and char literals stay.
export function stripComments(text) {
  let out = '';
  for (let i = 0; i < text.length;) {
    const c = text[i], n = text[i + 1];
    if (c === '/' && n === '/') { while (i < text.length && text[i] !== '\n') { out += ' '; i++; } continue; }
    if (c === '/' && n === '*') { const end = text.indexOf('*/', i + 2); const stop = end < 0 ? text.length : end + 2; for (; i < stop; i++) out += text[i] === '\n' ? '\n' : ' '; continue; }
    if (c === 'R' && n === '"' && !/[\w]/.test(text[i - 1] ?? '')) {
      const open = text.indexOf('(', i); const delim = text.slice(i + 2, open); const end = text.indexOf(`)${delim}"`, open);
      const stop = end < 0 ? text.length : end + delim.length + 2; out += text.slice(i, stop); i = stop; continue;
    }
    if (c === '"' || (c === '\'' && !/[0-9a-fA-F]/.test(text[i - 1] ?? ''))) {
      let j = i + 1; while (j < text.length && text[j] !== c) { if (text[j] === '\\') j++; if (text[j] === '\n') break; j++; }
      out += text.slice(i, j + 1); i = j + 1; continue;
    }
    out += c; i++;
  }
  return out;
}

// Skips a string/char literal starting at i; returns the index after it (or i when there is none).
function skipLiteral(text, i) {
  const c = text[i];
  if (c === 'R' && text[i + 1] === '"' && !/\w/.test(text[i - 1] ?? '')) { const open = text.indexOf('(', i); const delim = text.slice(i + 2, open); return text.indexOf(`)${delim}"`, open) + delim.length + 2; }
  if (c === '"' || (c === '\'' && !/[0-9a-fA-F]/.test(text[i - 1] ?? ''))) { let j = i + 1; while (j < text.length && text[j] !== c) { if (text[j] === '\\') j++; j++; } return j + 1; }
  return i;
}

// Same length as text, string/char literal contents blanked: regex searches run on this, so a log format such as "reason=%s" is
// never read as code. Expressions are still sliced from the real text at the same offsets.
function maskLiterals(text) {
  let out = '';
  for (let i = 0; i < text.length;) {
    const end = skipLiteral(text, i);
    if (end === i) { out += text[i]; i++; continue; }
    const quote = text[i] === 'R' ? 'R' : text[i];
    out += quote + text.slice(i + 1, end - 1).replace(/[^\n]/g, ' ') + text[end - 1];
    i = end;
  }
  return out;
}

function matching(text, open) { // index of the bracket closing the one at `open`
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const stack = [];
  for (let i = open; i < text.length; i++) {
    const skip = skipLiteral(text, i); if (skip !== i) { i = skip - 1; continue; }
    const c = text[i];
    if (pairs[c]) stack.push(pairs[c]);
    else if (c === ')' || c === ']' || c === '}') { if (stack.pop() !== c) return -1; if (!stack.length) return i; }
  }
  return -1;
}

// Expression <> is ambiguous; track templates only in parameter type declarations.
function splitTop(text, sep = ',', templates = false) {
  const parts = []; let depth = 0, angle = 0, start = 0;
  for (let i = 0; i < text.length; i++) {
    const skip = skipLiteral(text, i); if (skip !== i) { i = skip - 1; continue; }
    const c = text[i];
    if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) depth--;
    else if (templates && c === '<') angle++;
    else if (templates && c === '>' && angle > 0) angle--;
    else if (c === sep && depth === 0 && angle === 0) { parts.push(text.slice(start, i)); start = i + 1; }
  }
  parts.push(text.slice(start));
  return parts.map(part => part.trim()).filter((part, index, all) => part !== '' || all.length > 1);
}

// A source signature keeps type spelling, not parameter names/defaults or formatting.
function parameterType(head) {
  const pointer = head.match(/\(\s*[*&]+\s*(\w+)\s*\)/);
  if (pointer) head = head.slice(0, pointer.index) + pointer[0].replace(pointer[1], '') + head.slice(pointer.index + pointer[0].length);
  else {
    const named = head.match(/\b([A-Za-z_]\w*)\s*(\[[^\]]*\])?$/);
    if (named) {
      const prefix = head.slice(0, named.index).trim();
      const typeWord = /^(?:void|bool|char|char8_t|char16_t|char32_t|wchar_t|short|int|long|float|double|signed|unsigned|const|volatile)$/;
      if (prefix && !prefix.endsWith('::') && !/^(?:(?:const|volatile|struct|class|enum)\s*)+$/.test(prefix) && !typeWord.test(named[1]))
        head = head.slice(0, named.index) + (named[2] ?? '');
    }
  }
  return head.trim().replace(/\s+/g, ' ').replace(/\s*::\s*/g, '::').replace(/\s*([*&<>,()[\]])\s*/g, '$1');
}

function parseParams(list) {
  if (!list.trim() || list.trim() === 'void') return [];
  return splitTop(list).map(param => {
    const head = param.split('=')[0].trim();
    const name = (head.match(/(\w+)\s*(\[[^\]]*\])?$/) ?? [])[1] ?? '';
    const dflt = param.includes('=') ? param.slice(param.indexOf('=') + 1).trim() : null;
    return { name, outRef: /&/.test(head) && !/&&/.test(head) && !/\bconst\b/.test(head), dflt };
  });
}

// Top-level function definitions of one file: { name, file, params, body:[start,end), text (whole file), headerAt }.
export function splitFunctions(file, text) {
  const fns = [];
  const scopes = []; // { kind: 'scope' (namespace/type/extern) | 'block', name }
  let headerStart = 0;
  for (let i = 0; i < text.length; i++) {
    const skip = skipLiteral(text, i); if (skip !== i) { i = skip - 1; continue; }
    const c = text[i];
    if (c === '#' && /(^|\n)[ \t]*$/.test(text.slice(Math.max(0, i - 80), i))) { const eol = text.indexOf('\n', i); i = eol < 0 ? text.length : eol; headerStart = i + 1; continue; }
    if (c === ';') { headerStart = i + 1; continue; }
    if (c === '}') { scopes.pop(); headerStart = i + 1; continue; }
    if (c !== '{') continue;
    const header = text.slice(headerStart, i).trim();
    const inScope = scopes.every(scope => scope.kind === 'scope');
    if (!inScope) { scopes.push({ kind: 'block' }); continue; }
    const named = header.match(/\b(?:namespace|struct|class|union)\s+([A-Za-z_]\w*(?:\s*::\s*[A-Za-z_]\w*)*)[^()]*$/);
    if (/\bnamespace\b[^()]*$/.test(header) || /extern\s+"C(\+\+)?"\s*$/.test(header) || (/\b(struct|class|union)\b/.test(header) && !/\)\s*(const)?\s*$/.test(header))) { scopes.push({ kind: 'scope', name: named ? named[1].replace(/\s/g, '') : '' }); headerStart = i + 1; continue; }
    const fn = functionHeader(header);
    const end = matching(text, i);
    if (!fn || end < 0) { const close = end < 0 ? i : end; scopes.push({ kind: 'block' }); if (end >= 0) { i = close; scopes.pop(); headerStart = close + 1; } continue; }
    const ns = [...scopes.map(scope => scope.name).filter(Boolean), ...(fn.qual ? [fn.qual] : [])].join('::');
    fns.push({ ...fn, ns, file, text, body: [i + 1, end], at: i });
    i = end; headerStart = end + 1;
  }
  return fns;
}

function functionHeader(header) {
  if (/=\s*$/.test(header) || /\boperator\b/.test(header)) return null;
  let h = header.replace(/\s*(const|noexcept|override|final)\s*$/g, '').replace(/\s*->\s*[\w:<>,\s*&]+$/, '').trim();
  h = h.replace(/\)\s*(const|noexcept|override|final)(\s+\w+)*\s*$/, ')');
  if (!h.endsWith(')')) return null;
  let depth = 0, open = -1;
  for (let i = h.length - 1; i >= 0; i--) { if (h[i] === ')') depth++; else if (h[i] === '(') { depth--; if (depth === 0) { open = i; break; } } }
  if (open < 0) return null;
  const before = h.slice(0, open).trimEnd();
  const name = (before.match(/([A-Za-z_]\w*)$/) ?? [])[1];
  const qual = ((before.match(/((?:[A-Za-z_]\w*\s*::\s*)+)[A-Za-z_]\w*$/) ?? [])[1] ?? '').replace(/\s/g, '').replace(/::$/, '');
  if (!name || /^(if|for|while|switch|catch|return|sizeof|decltype|alignas)$/.test(name)) return null;
  if (/=/.test(before.replace(/\[[^\]]*\]/g, ''))) return null; // a variable initialised from a call
  if (name === 'TIMER_FUNC') return { name: h.slice(open + 1, -1).trim(), params: [], signature: '' };
  if (!/[\w*&>]\s+[\w:~]*$/.test(before) && !/::/.test(before)) return null; // needs a return type (or a qualified name)
  const list = h.slice(open + 1, -1);
  const signature = list.trim() === 'void' ? '' : splitTop(list, ',', true).map(param => parameterType(param.split('=')[0].trim())).join(',');
  return { name, qual, params: parseParams(list), signature };
}

// Lambdas inside one function body, named (auto NAME = [..](..) {..}) or inline: { name|null, params, body:[start,end), at }.
// A return inside a lambda belongs to the lambda, never to the function around it.
function lambdasOf(fn) {
  const body = fn.mask.slice(fn.body[0], fn.body[1]);
  const out = [];
  for (const m of body.matchAll(/(?<![\w\])])\[[&=\w\s,*]*\]\s*(\([^()]*(?:\([^()]*\)[^()]*)*\))?\s*(?:mutable\s*)?(?:->\s*[\w:<>*&\s]+?)?\s*\{/g)) {
    const at = fn.body[0] + m.index;
    const bOpen = at + m[0].length - 1, bClose = matching(fn.text, bOpen);
    if (bClose < 0) continue;
    const named = body.slice(0, m.index).match(/\b(?:const\s+)?auto\s+(\w+)\s*=\s*$/);
    const params = m[1] ? parseParams(fn.text.slice(at + m[0].indexOf('(') + 1, at + m[0].indexOf('(') + m[1].length - 1)) : [];
    out.push({ name: named ? named[1] : null, params, body: [bOpen + 1, bClose], at });
  }
  return out;
}

// ---------------------------------------------------------------- resolver
export function extract(files) { // files: Map path -> text (already the Native files to scan)
  const fns = [];
  const sources = new Map();
  for (const [file, raw] of files) { const text = stripComments(raw.replace(/\r\n/g, '\n')); const mask = maskLiterals(text); sources.set(file, text); for (const fn of splitFunctions(file, text)) fns.push({ ...fn, mask }); }
  // Default arguments written only in a prototype (persistent_agent_state.hpp) count as the definition's defaults.
  const protoDefaults = new Map();
  for (const [file, text] of sources) {
    const mask = maskLiterals(text);
    for (const m of mask.matchAll(/(?<![\w.>])([A-Za-z_]\w*)\s*\(([^;{}()]*(?:\([^;{}()]*\)[^;{}()]*)*)\)\s*;/g)) {
      if (!m[2].includes('=')) continue;
      const params = parseParams(text.slice(m.index + m[0].indexOf('(') + 1, m.index + m[0].lastIndexOf(')')));
      if (params.some(param => param.dflt != null)) protoDefaults.set(m[1], params);
    }
  }
  for (const fn of fns) {
    const proto = protoDefaults.get(fn.name);
    if (proto && proto.length === fn.params.length) fn.params = fn.params.map((param, index) => ({ ...param, dflt: param.dflt ?? proto[index].dflt }));
  }
  const byName = new Map();
  for (const fn of fns) { fn.id = `${fn.file}::${fn.ns ? fn.ns + '::' : ''}${fn.name}(${fn.signature})`; fn.lambdas = lambdasOf(fn); if (!byName.has(fn.name)) byName.set(fn.name, []); byName.get(fn.name).push(fn); }
  const errors = [];
  const ruleText = id => RULES.find(rule => rule.id === id);
  for (const rule of RULES) {
    const owners = byName.get(rule.fn) ?? [];
    const ok = owners.some(fn => rule.needles.every(needle => fn.text.slice(fn.body[0], fn.body[1]).includes(needle)));
    if (!ok) errors.push(`RULE_STALE:${rule.id} (${rule.fn}) no longer has its Native text; re-read the source and update the rule`);
  }
  const lineOf = (fn, at) => fn.text.slice(0, at).split('\n').length;
  const codes = new Map(); // code -> Set(site)
  const memo = new Map();

  // One value set = Map code -> Set(site key "file::qualified-function(parameter types)").
  const merge = (into, from) => { for (const [code, sites] of from) { if (!into.has(code)) into.set(code, new Set()); for (const site of sites) into.get(code).add(site); } return into; };
  const one = (code, fn) => new Map([[code, new Set([fn.id])]]);

  // Statement-level expression end: first depth-0 ; , or unmatched closer.
  function exprAt(text, start) {
    let depth = 0;
    for (let i = start; i < text.length; i++) {
      const skip = skipLiteral(text, i); if (skip !== i) { i = skip - 1; continue; }
      const c = text[i];
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) { if (depth === 0) return text.slice(start, i); depth--; }
      else if ((c === ';' || c === ',') && depth === 0) return text.slice(start, i);
    }
    return text.slice(start);
  }

  function callArgs(text, nameEnd) { // nameEnd: index of '('
    const close = matching(text, nameEnd);
    return close < 0 ? null : splitTop(text.slice(nameEnd + 1, close));
  }

  function callSites(name, within = null) { // [{ fn, at, args }]
    const out = [];
    const re = new RegExp(`(?<![\\w.>])(?:\\w+::)*${name}\\s*\\(`, 'g');
    for (const fn of within ? [within] : fns) {
      const body = fn.mask.slice(fn.body[0], fn.body[1]);
      for (const m of body.matchAll(re)) {
        const before = body.slice(Math.max(0, m.index - 2), m.index);
        if (/->$|\.$/.test(before)) continue;
        const open = fn.body[0] + m.index + m[0].length - 1;
        const args = callArgs(fn.text, open);
        if (args) out.push({ fn, at: fn.body[0] + m.index, args });
      }
    }
    return out;
  }

  function scopeAt(fn, at) { // innermost lambda containing `at`, else the function itself
    return fn.lambdas.filter(l => at >= l.body[0] && at < l.body[1]).sort((a, b) => b.body[0] - a.body[0])[0] ?? null;
  }

  function resolve(exprRaw, fn, at, trail) {
    let e = exprRaw.trim();
    const key = `${fn.id}@${at}|${e}`;
    if (memo.has(key)) return memo.get(key);
    if (trail.has(key)) return new Map();
    trail.add(key);
    const result = resolveUncached(e, fn, at, trail);
    trail.delete(key);
    memo.set(key, result);
    return result;
  }

  function fail(fn, at, what) { errors.push(`UNRESOLVED:${fn.file}:${lineOf(fn, at)} (${fn.name}) ${what.replace(/\s+/g, ' ').slice(0, 160)}`); return new Map(); }

  function resolveUncached(e, fn, at, trail) {
    for (;;) {
      const before = e;
      e = e.replace(/\.c_str\(\)$/, '').replace(/^u8(?=")/, '').trim();
      if (e.startsWith('(') && matching(e, 0) === e.length - 1) e = e.slice(1, -1).trim();
      const wrap = e.match(/^(?:std::string|static_cast<[^>]+>)\s*\(/);
      if (wrap && matching(e, wrap[0].length - 1) === e.length - 1) e = e.slice(wrap[0].length, -1).trim();
      if (e === before) break;
    }
    if (/^sql_text\(\d+\)$/.test(e)) {
      if (fn.name !== 'persistent_agent_state_teleport_char_lost') return fail(fn, at, `a database value (${e}) without a rule`);
      const body = fn.text.slice(fn.body[0], fn.body[1]);
      const out = new Map();
      for (const m of body.matchAll(/`command_status`='REJECTED',[\s\S]*?`reason_code`='([A-Z][A-Z0-9_]*)'/g)) merge(out, one(m[1], fn));
      return out;
    }
    if (e === 'attempt.reason' && fn.name === 'execute_service') {
      const out = new Map();
      for (const target of fns.filter(t => t.file === 'src/map/clif.cpp' && /RefineAttemptResult/.test(t.text.slice(Math.max(0, t.at - 400), t.at).split(/[;}]/).pop()))) {
        const body = target.text.slice(target.body[0], target.body[1]);
        for (const m of body.matchAll(/\b\w+\.reason\s*=\s*"([A-Z][A-Z0-9_]*)"/g)) merge(out, one(m[1], target));
      }
      const hpp = sources.get('src/map/clif.hpp') ?? '';
      const struct = hpp.match(/struct RefineAttemptResult\s*\{([^}]*)\}/);
      const dflt = struct && struct[1].match(/reason\s*=\s*"([A-Z][A-Z0-9_]*)"/);
      if (!dflt || !out.size) return fail(fn, at, 'RefineAttemptResult.reason: struct default or clif assignments not found');
      merge(out, new Map([[dflt[1], new Set(['src/map/clif.hpp::RefineAttemptResult'])]]));
      return out;
    }
    // ternary
    const q = topLevel(e, '?');
    if (q >= 0) {
      const colon = ternaryColon(e, q);
      if (colon < 0) return fail(fn, at, `ternary ${e}`);
      return merge(resolve(e.slice(q + 1, colon), fn, at, trail), resolve(e.slice(colon + 1), fn, at, trail));
    }
    if (/^"[^"]*"$/.test(e)) {
      const value = e.slice(1, -1);
      if (value === '') return new Map();
      if (CODE.test(value)) return one(value, fn);
      return fail(fn, at, `non-code literal ${e}`);
    }
    if (/^(nullptr|NULL|\{\})$/.test(e)) return new Map();
    // persisted marker read: IDENT.value("reason", D) / IDENT.at("reason")
    const persisted = e.match(/^(\w+)\s*(?:\.value\(\s*"reason"\s*,\s*(.+)\)|\.at\(\s*"reason"\s*\)(?:\.get<std::string>\(\))?|\[\s*"reason"\s*\](?:\.get<std::string>\(\))?)$/);
    if (persisted) {
      const markerKey = bindingKey(persisted[1], fn, at);
      if (!markerKey) return fail(fn, at, `cannot tell which persisted object ${persisted[1]} is`);
      const out = persistedReasons(markerKey, trail);
      return persisted[2] ? merge(out, resolve(persisted[2], fn, at, trail)) : out;
    }
    const field = e.match(/^(?:\w+)(?:\.|->)(death_block_reason|last_goal_blocked_reason|inventory_block_reason)$/);
    if (field) return fieldValues(field[1], trail);
    const call = e.match(/^((?:\w+::)*)(\w+)\s*\(/);
    if (call && matching(e, call[0].length - 1) === e.length - 1) {
      const lambda = fn.lambdas.find(l => l.name === call[2]);
      const qualifier = call[1].replace(/::$/, '');
      const named = (byName.get(call[2]) ?? []).filter(target => !qualifier || target.ns === qualifier || target.ns.endsWith('::' + qualifier));
      const targets = lambda ? [{ ...fn, body: lambda.body, name: `${fn.name}/${lambda.name}`, lambdaOf: fn, inner: lambda }] : named;
      if (!targets.length) return fail(fn, at, `call to unknown function ${call[2]}`);
      const out = new Map();
      for (const target of targets) {
        const body = target.mask.slice(target.body[0], target.body[1]);
        for (const m of body.matchAll(/\breturn\b/g)) {
          const start = target.body[0] + m.index + m[0].length;
          const owner0 = target.lambdaOf ?? target;
          if (owner0.lambdas.some(l => l !== target.inner && start >= l.body[0] && start < l.body[1] && (!target.inner || l.body[0] > target.inner.body[0]))) continue;
          const ret = exprAt(target.text, start).trim();
          if (ret === '') continue;
          const owner = target.lambdaOf ?? target;
          merge(out, resolve(ret, owner, start, trail));
        }
      }
      return out;
    }
    const ident = e.match(/^[A-Za-z_]\w*$/);
    if (ident) return identValues(e, fn, at, trail);
    return fail(fn, at, `expression ${e}`);
  }

  function topLevel(e, ch) {
    let depth = 0;
    for (let i = 0; i < e.length; i++) {
      const skip = skipLiteral(e, i); if (skip !== i) { i = skip - 1; continue; }
      const c = e[i];
      if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) depth--;
      else if (c === ch && depth === 0) return i;
    }
    return -1;
  }
  function ternaryColon(e, q) {
    let depth = 0, nested = 0;
    for (let i = q + 1; i < e.length; i++) {
      const skip = skipLiteral(e, i); if (skip !== i) { i = skip - 1; continue; }
      const c = e[i];
      if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) depth--;
      else if (depth === 0 && c === '?') nested++;
      else if (depth === 0 && c === ':' && e[i + 1] !== ':' && e[i - 1] !== ':') { if (nested === 0) return i; nested--; }
    }
    return -1;
  }

  // Values of a named variable at `at` inside fn: lambda parameter, function parameter, or local.
  function identValues(name, fn, at, trail) {
    const lambda = scopeAt(fn, at);
    const out = new Map();
    const span = lambda ? lambda.body : fn.body;
    // assignments inside the scope (locals, and parameters reassigned in the body such as reason = "UNSPECIFIED")
    const assigned = assignments(name, fn, span, trail);
    merge(out, assigned.values);
    if (lambda && lambda.params.some(p => p.name === name)) {
      const index = lambda.params.findIndex(p => p.name === name);
      for (const site of callSites(lambda.name, fn)) {
        if (site.at >= lambda.at && site.at < lambda.body[1]) continue;
        merge(out, argValue(site, index, lambda.params[index], trail));
      }
      return out;
    }
    const pIndex = fn.params.findIndex(p => p.name === name);
    if (pIndex >= 0) {
      for (const site of callSites(fn.name)) merge(out, argValue(site, pIndex, fn.params[pIndex], trail));
      return out;
    }
    if (!assigned.found) return fail(fn, at, `variable ${name} has no assignment the extractor can read`);
    return out;
  }

  function argValue(site, index, param, trail) {
    if (index < site.args.length) return resolve(site.args[index], site.fn, site.at, trail);
    if (param.dflt != null) return resolve(param.dflt, site.fn, site.at, trail);
    return fail(site.fn, site.at, `call passes no argument ${index}`);
  }

  // `name = EXPR`, `TYPE name(EXPR)`, `name.replace(0, N, "LIT")` (prefix swap) and out-parameter calls within span.
  function assignments(name, fn, span, trail) {
    const text = fn.text;
    const body = fn.mask.slice(span[0], span[1]);
    const real = text.slice(span[0], span[1]);
    const values = new Map();
    let found = false;
    for (const m of body.matchAll(new RegExp(`(?<![\\w.>])${name}\\s*=(?!=)`, 'g'))) {
      const start = span[0] + m.index + m[0].length;
      found = true; merge(values, resolve(exprAt(text, start), fn, start, trail));
    }
    for (const m of body.matchAll(new RegExp(`(?:std::string|const\\s+char\\s*\\*|auto)\\s+${name}\\s*[({]`, 'g'))) {
      const open = span[0] + m.index + m[0].length - 1; const close = matching(text, open);
      found = true; merge(values, resolve(text.slice(open + 1, close), fn, open + 1, trail));
    }
    if (new RegExp(`(?:std::string|const\\s+char\\s*\\*)\\s+${name}\\s*;`).test(body)) found = true;
    for (const m of body.matchAll(new RegExp(`(?<![\\w.>])${name}\\s*\\.\\s*(replace|assign|append|insert|swap)\\s*\\(|(?<![\\w.>])${name}\\s*\\+=`, 'g'))) {
      if (m[1] !== 'replace') { fail(fn, span[0] + m.index, `${name} is changed in place (${m[0]})`); continue; }
      const open = span[0] + m.index + m[0].length - 1;
      const args = splitTop(text.slice(open + 1, matching(text, open)));
      const n = Number(args[1]); const lit = (args[2] ?? '').match(/^"([A-Z0-9_]*)"$/);
      if (args[0] !== '0' || !Number.isInteger(n) || !lit) { fail(fn, open, `${name}.replace(${args.join(', ')})`); continue; }
      const prefixes = [...real.matchAll(new RegExp(`${name}\\s*\\.\\s*rfind\\(\\s*"([A-Z0-9_]+)"\\s*,\\s*0\\s*\\)\\s*==\\s*0`, 'g'))].map(p => p[1]).filter(p => p.length === n);
      if (!prefixes.length) { fail(fn, open, `${name}.replace without a rfind prefix of length ${n}`); continue; }
      pendingSwaps.push({ values, prefixes, replacement: lit[1], fn });
    }
    // passed as an out-parameter: f(..., name, ...) where that parameter is a non-const reference
    for (const m of body.matchAll(/(?<![\w.>])(\w+)\s*\(/g)) {
      const callee = byName.get(m[1]); if (!callee) continue;
      const open = span[0] + m.index + m[0].length - 1;
      const args = callArgs(text, open); if (!args) continue;
      const index = args.findIndex(arg => arg.trim() === name);
      for (const target of callee) {
        const param = target.params[index];
        if (index < 0 || !param?.outRef) continue;
        found = true;
        merge(values, assignments(param.name, target, target.body, trail).values);
      }
    }
    // prefix swaps apply to everything this variable can hold
    for (const swap of pendingSwaps.splice(0)) {
      for (const [code, sites] of [...swap.values]) for (const prefix of swap.prefixes)
        if (code.startsWith(prefix)) merge(swap.values, new Map([[swap.replacement + code.slice(prefix.length), new Set([...sites, swap.fn.id])]]));
    }
    return { values, found };
  }
  const pendingSwaps = [];

  // Which persisted object an identifier is bound to in fn: IDENT = <...>.at("_KEY") / ["_KEY"]
  function bindingKey(name, fn, at) {
    const body = fn.text.slice(fn.body[0], fn.body[1]);
    const m = body.match(new RegExp(`(?<![\\w.>])${name}\\s*=\\s*[^;]*?(?:\\.at\\(\\s*"(_\\w+)"\\s*\\)|\\[\\s*"(_\\w+)"\\s*\\])`));
    return m ? (m[1] ?? m[2]) : null;
  }

  // Every value written to <KEY>.reason: ["_KEY"]["reason"] = EXPR, or "_KEY"] = { ... {"reason", EXPR} ... }
  const persistedMemo = new Map();
  function persistedReasons(markerKey, trail) {
    if (persistedMemo.has(markerKey)) return persistedMemo.get(markerKey);
    const out = new Map();
    persistedMemo.set(markerKey, out);
    for (const fn of fns) {
      const body = fn.text.slice(fn.body[0], fn.body[1]);
      for (const m of body.matchAll(new RegExp(`\\[\\s*"${markerKey}"\\s*\\]\\s*\\[\\s*"reason"\\s*\\]\\s*=(?!=)`, 'g'))) {
        const start = fn.body[0] + m.index + m[0].length;
        merge(out, resolveWriter(markerKey, fn, start, exprAt(fn.text, start), trail));
      }
      for (const m of body.matchAll(new RegExp(`\\[\\s*"${markerKey}"\\s*\\]\\s*=\\s*\\{`, 'g'))) {
        const open = fn.body[0] + m.index + m[0].length - 1; const close = matching(fn.text, open);
        const init = fn.text.slice(open, close + 1);
        const r = init.match(/\{\s*"reason"\s*,\s*/);
        if (!r) continue;
        // farm-restore-standby-only: a marker written DEFERRED is a restart disposition, not a standby (restore_standby returns false).
        if (markerKey === '_farmRestore' && /\{\s*"state"\s*,\s*"DEFERRED"\s*\}/.test(init)) continue;
        const start = open + r.index + r[0].length;
        merge(out, resolveWriter(markerKey, fn, start, exprAt(fn.text, start), trail));
      }
    }
    return out;
  }
  function resolveWriter(markerKey, fn, at, expr, trail) {
    // farm-restore-standby-only: the defer_farm calls that write a DEFERRED marker are not standby reasons.
    if (markerKey === '_farmRestore' && fn.name === 'persistent_agent_state_defer_farm' && ruleText('farm-restore-standby-only')) {
      const index = fn.params.findIndex(p => p.name === expr.trim());
      const deferred = fn.params.findIndex(p => p.name === 'restart_deferred');
      if (index >= 0 && deferred >= 0) {
        const out = new Map();
        for (const site of callSites(fn.name)) {
          const flag = site.args[deferred] ?? fn.params[deferred].dflt ?? null;
          if (flag === 'true') continue;
          if (flag !== 'false') { fail(site.fn, site.at, `defer_farm restart_deferred is not a literal (${flag})`); continue; }
          merge(out, argValue(site, index, fn.params[index], trail));
        }
        return out;
      }
    }
    return resolve(expr, fn, at, trail);
  }

  const fieldMemo = new Map();
  function fieldValues(field, trail) {
    if (field === 'inventory_block_reason') { // inventory-gate
      const phaseFn = (byName.get('live_runtime_phase') ?? [])[0];
      if (!phaseFn) return new Map();
      const body = phaseFn.text.slice(phaseFn.body[0], phaseFn.body[1]);
      const out = new Map();
      for (const m of body.matchAll(/inventory_block_reason == "([A-Z0-9_]+)"\)\s*return "INVENTORY_CAPACITY_BLOCKED";/g)) merge(out, one(m[1], phaseFn));
      return out;
    }
    if (fieldMemo.has(field)) return fieldMemo.get(field);
    const out = new Map();
    fieldMemo.set(field, out);
    for (const fn of fns) {
      const body = fn.mask.slice(fn.body[0], fn.body[1]);
      for (const m of body.matchAll(new RegExp(`(?:\\.|->)${field}\\s*=(?!=)`, 'g'))) {
        const start = fn.body[0] + m.index + m[0].length;
        merge(out, resolve(exprAt(fn.text, start), fn, start, trail));
      }
      for (const m of body.matchAll(new RegExp(`(?:\\.|->)${field}\\s*\\.\\s*(assign|append|replace|swap)\\s*\\(|(?:\\.|->)${field}\\s*\\+=`, 'g')))
        fail(fn, fn.body[0] + m.index, `${field} is changed in place`);
    }
    return out;
  }

  const roots = byName.get(ROOT_FN) ?? [];
  if (roots.length !== 1) errors.push(`ROOT_MISSING:${ROOT_FN} defined ${roots.length} times (expected 1)`);
  for (const root of roots) {
    const body = root.mask.slice(root.body[0], root.body[1]);
    for (const m of body.matchAll(/\breturn\b/g)) {
      const start = root.body[0] + m.index + m[0].length;
      if (root.lambdas.some(l => start >= l.body[0] && start < l.body[1])) continue;
      const ret = exprAt(root.text, start).trim();
      if (ret === '' || ret === '{}') continue;
      merge(codes, resolve(ret, root, start, new Set()));
    }
  }
  return { codes, errors: [...new Set(errors)] };
}

// ---------------------------------------------------------------- IO
export function readNativeSources({ repo = null, ref = 'origin/main', root = null }) {
  const files = new Map();
  if (root) {
    const dir = join(root, 'src/map');
    for (const name of readdirSync(dir)) { const path = `src/map/${name}`; if (SCANNED.test(path)) files.set(path, readFileSync(join(dir, name), 'utf8')); }
    normalizePaSources(files);
    return { files, sha: null };
  }
  const git = args => execFileSync('git', ['-C', repo, ...args], { maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8');
  const sha = git(['rev-parse', ref]).trim();
  for (const path of git(['ls-tree', '--name-only', sha, 'src/map/']).split('\n').filter(path => SCANNED.test(path))) files.set(path, git(['show', `${sha}:${path}`]));
  normalizePaSources(files);
  return { files, sha };
}

export function contractOf({ codes }, nativeSha) {
  return {
    _comment: 'GENERATED by scripts/g211-tt/extract-standby-reasons.mjs from Native source; never edit by hand. Every code live_standby_reason ' +
      '(PHASE standbyReason) can carry, with the Native functions that put it there. The Web standby notice must have base-chain text for each.',
    nativeSha,
    root: `src/map/persistent_agent.cpp::${ROOT_FN}`,
    rules: RULES.map(({ id, fn, why }) => ({ id, fn, why })),
    codes: Object.fromEntries([...codes.keys()].sort().map(code => [code, { sites: [...codes.get(code)].sort() }])),
  };
}

export const serialize = contract => JSON.stringify(contract, null, 1) + '\n';
export const sha256 = text => createHash('sha256').update(text).digest('hex');

// Site-list counterpart of Native PR155 normalize_contract_owners: strip only the file,
// retaining namespaces, overload suffixes, labels and duplicate sites in a sorted multiset.
function normalizeContractOwners(sites) {
  return sites.map(site => site.startsWith('src/') && site.includes('::') ? site.slice(site.indexOf('::') + 2) : site).sort();
}

// Compares what Native has now with the committed contract: only the codes and their sites (the sha is provenance, not a pin).
export function diffContract(committed, fresh) {
  const failures = [];
  const a = committed?.codes ?? {}, b = fresh.codes;
  for (const code of Object.keys(b)) if (!a[code]) failures.push(`STANDBY_CODE_NEW:${code} (${b[code].sites.join(', ')}) is not in ${CONTRACT_NAME}; re-run extract-standby-reasons.mjs --write and add its Chinese text`);
  for (const code of Object.keys(a)) if (!b[code]) failures.push(`STANDBY_CODE_GONE:${code} is no longer pushed by Native; re-run extract-standby-reasons.mjs --write`);
  for (const code of Object.keys(b)) if (a[code] && JSON.stringify(normalizeContractOwners(a[code].sites)) !== JSON.stringify(normalizeContractOwners(b[code].sites))) failures.push(`STANDBY_SITE_DIFF:${code} sites changed (${b[code].sites.join(', ')})`);
  return failures;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const argv = process.argv.slice(2);
  const arg = name => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
  const repo = arg('--native'), root = arg('--native-root');
  if (!repo && !root) { console.error('usage: extract-standby-reasons.mjs (--native <repo> [--ref <sha>] | --native-root <dir>) [--write | --check]'); process.exit(2); }
  const { files, sha } = readNativeSources({ repo, root, ref: arg('--ref') ?? 'origin/main' });
  const result = extract(files);
  if (result.errors.length) { console.error(result.errors.join('\n')); console.error(`STANDBY_EXTRACT = FAIL errors=${result.errors.length}`); process.exit(1); }
  const fresh = contractOf(result, sha);
  if (argv.includes('--write')) {
    if (!sha) { console.error('--write needs --native <repo> so the contract records the Native sha'); process.exit(2); }
    const text = serialize(fresh);
    writeFileSync(CONTRACT_URL, text);
    const manifest = JSON.parse(readFileSync(MANIFEST_URL, 'utf8'));
    manifest.derived = { ...(manifest.derived ?? {}), [CONTRACT_NAME]: { sha256: sha256(text), nativeSha: sha, by: 'scripts/g211-tt/extract-standby-reasons.mjs' } };
    writeFileSync(MANIFEST_URL, JSON.stringify(manifest, null, 1) + '\n');
    console.log(`wrote ${CONTRACT_NAME}: ${Object.keys(fresh.codes).length} codes from ${sha.slice(0, 9)}`);
  } else {
    const committed = JSON.parse(readFileSync(CONTRACT_URL, 'utf8'));
    const failures = diffContract(committed, fresh);
    if (argv.includes('--check') && failures.length) { console.error(failures.join('\n')); console.error('STANDBY_CONTRACT = FAIL'); process.exit(1); }
    console.log(failures.length ? failures.join('\n') : `STANDBY_CONTRACT = PASS codes=${Object.keys(fresh.codes).length}`);
  }
}
