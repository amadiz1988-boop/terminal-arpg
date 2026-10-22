#!/usr/bin/env node
// D23: conservative source guard, not a claim to prove assertion semantics. Every removed executable
// unit in an existing test needs approval (including setup/constants), as do added bypasses.
// Never execute the scanned tree. Read both sides and approvals from Git objects, not the worktree.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

export const APPROVAL_PATH = 'docs/g211/assertion-changes.json';
const SOURCE = /\.(?:[cm]?[jt]sx?|py|cpp|cc|cxx|c|h|hpp|sh|ps1)$/i;
export function isTestFile(path) {
  return SOURCE.test(path) && (/(?:^|\/)(?:test|tests|__tests__|harness)(?:\/|[-_.])/i.test(path)
    || /(?:^|\/)(?:test[-_]|check[-_].*harness)/i.test(path)
    || /[._-](?:test|spec|harness)\.[^/]+$/i.test(path));
}
const isCiFile = path => /^\.github\/workflows\/.*\.ya?ml$/.test(path)
  || /(?:^|\/)ci\//.test(path) || /(?:^|\/)(?:localci|ci-gate)\.(?:sh|ps1|mjs)$/.test(path);
const counts = items => {
  const map = new Map();
  for (const item of items) map.set(item.key, (map.get(item.key) || 0) + 1);
  return map;
};
function consume(map, key) {
  const n = map.get(key) || 0;
  if (!n) return false;
  map.set(key, n - 1); return true;
}
const digest = text => createHash('sha256').update(text).digest('hex');

// Small lexical normalizer shared by JS/TS, Python and C/C++ harnesses. Whitespace/comments outside
// literals are insignificant, but literal contents (including spaces) and token boundaries are not.
// Braces delimit units even within callbacks; parenthesized assertions retain multiline arguments.
// Unknown executable syntax is protected rather than silently skipped.
export function sourceUnits(text, file) {
  const python = /\.py$/i.test(file), shell = /\.(?:sh|ps1|ya?ml)$/i.test(file);
  const tokens = [];
  let i = 0, line = 1;
  const push = (value, at = line) => tokens.push({ value, line: at, index: tokens.length });
  while (i < text.length) {
    const c = text[i], next = text[i + 1];
    if (c === '\n') { push('\n'); line++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if ((python || shell) && c === '#' || !python && c === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (!python && c === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i++] === '\n') line++;
      }
      i += 2; continue;
    }
    if (c === '/' && /\.[cm]?[jt]sx?$/i.test(file)) {
      const previous = tokens.findLast(t => t.value !== '\n')?.value;
      if (previous === undefined || /^(?:[(:,=\[{:;!?]|return|=>|&&|\|\|)$/.test(previous)) {
        let end = i + 1, inClass = false;
        for (; end < text.length && text[end] !== '\n'; end++) {
          if (text[end] === '\\') { end++; continue; }
          if (text[end] === '[') inClass = true;
          if (text[end] === ']') inClass = false;
          if (text[end] === '/' && !inClass) break;
        }
        if (text[end] === '/') {
          end++;
          while (/[a-z]/i.test(text[end] || '') && end < text.length) end++;
          push(text.slice(i, end)); i = end; continue;
        }
      }
    }
    if (/\.ya?ml$/i.test(file) && text.startsWith('${{', i)) {
      const end = text.indexOf('}}', i + 3);
      if (end >= 0) {
        const expression = text.slice(i, end + 2);
        push(expression); line += expression.split('\n').length - 1; i = end + 2; continue;
      }
    }
    if (c === '"' || c === "'" || c === '`') {
      const start = i, at = line;
      const quote = python && text.slice(i, i + 3) === c.repeat(3) ? c.repeat(3) : c;
      i += quote.length;
      while (i < text.length) {
        if (text[i] === '\\') { if (text[i + 1] === '\n') line++; i += 2; continue; }
        if (text.slice(i, i + quote.length) === quote) { i += quote.length; break; }
        if (text[i++] === '\n') line++;
      }
      push(text.slice(start, i).replaceAll('\r\n', '\n'), at); continue;
    }
    const word = text.slice(i).match(/^[\p{L}\p{N}_$]+/u);
    const operator = text.slice(i).match(/^(?:===|!==|=>|==|!=|<=|>=|&&|\|\||\?\.|\+\+|--|\*\*|::|<<|>>)/);
    const value = word?.[0] || operator?.[0] || c;
    push(value); i += value.length;
  }
  // Normalize spellings, never literal contents. Keep original tokens in diagnostics.
  const canonical = value => {
    if (!/\.[cm]?[jt]sx?$/i.test(file) || !/^["']/.test(value)) return value;
    const body = value.slice(1, -1).replace(/\\(?:u\{([a-f\d]+)\}|u([a-f\d]{4})|x([a-f\d]{2})|\r?\n|([\s\S]))/gi,
      (_, point, unicode, hex, escaped) => {
        if (point || unicode || hex) return String.fromCodePoint(parseInt(point || unicode || hex, 16));
        return ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' })[escaped] ?? escaped ?? '';
      });
    return JSON.stringify(body);
  };
  // Match complete named-call ranges, not brace depth: test(name, {options}, callback)
  // has an options object before the callback, and nested subtests need their own identity.
  const ranges = [];
  for (let n = 0; n < tokens.length; n++) {
    if (!/^(?:test|it|describe)$/.test(tokens[n].value)) continue;
    let open = n + 1;
    while (open < n + 5 && tokens[open] && /^(?:\.|skip|only|todo|\n)$/.test(tokens[open].value)) open++;
    if (tokens[open]?.value !== '(') continue;
    const literal = tokens.slice(open + 1).find(t => t.value !== '\n');
    if (!literal || !/^['"`]/.test(literal.value)) continue;
    let balance = 1, end = open + 1;
    for (; end < tokens.length; end++) {
      if (tokens[end].value === '(') balance++;
      if (tokens[end].value === ')' && --balance === 0) break;
    }
    ranges.push({ start: n, end, name: literal.value.slice(1, -1) });
  }
  const units = [];
  let current = [], depth = 0;
  function flush() {
    if (!current.length) return;
    const values = current.map(t => t.value);
    const name = ranges.findLast(r => r.start <= current.at(-1).index && r.end >= current[0].index)?.name || '';
    const code = values.join(' ');
    if (!/^[{}();,\s]+$/.test(code)) units.push({
      key: JSON.stringify(values.filter((v, i) => !(v === ',' && /\.[cm]?[jt]sx?$/i.test(file)
        && /^(?:\)|\]|\})$/.test(values[i + 1] || '') && values[i - 1] !== ',')).map(canonical)),
      line: current[0].line, endLine: current.at(-1).line, text: code, test: name,
      disabled: values.some(v => /^(?:skip|skipIf|skipif|skipUnless|todo|only|xit|xdescribe|xtest|DISABLED_.*)$/.test(v)),
    });
    current = [];
  }
  for (const token of tokens) {
    const v = token.value;
    if (v === '\n') { if (depth === 0) flush(); continue; }
    current.push(token);
    if (v === '{' || v === '}') { flush(); depth = 0; }
    else if (v === '(' || v === '[') depth++;
    else if (v === ')' || v === ']') depth = Math.max(0, depth - 1);
    else if (v === ';' && depth === 0) flush();
  }
  flush(); return units;
}

function packageUnits(text) {
  const pkg = JSON.parse(text), units = [];
  for (const [name, command] of Object.entries(pkg.scripts || {})) {
    if (!/^(?:pretest|posttest|test|check|ci|localci)(?::|$)/.test(name)
      && !/(?:\b(?:test|tests|check)[-_/.:]|--test\b|\.(?:test|spec)\.)/.test(String(command))) continue;
    if (typeof command !== 'string') throw Error(`Invalid package script ${name}`);
    // Keep the owning script in the key: leaving a file elsewhere in package.json must not hide
    // removing it from the suite CI actually invokes. Keep npm-run edges as well as file paths.
    const words = command.match(/"[^"]*"|'[^']*'|&&|\|\||[;&|]|[^\s;&|]+/g) || [];
    const line = text.slice(0, Math.max(0, text.indexOf(JSON.stringify(name)))).split('\n').length;
    for (const word of words) units.push({ key: JSON.stringify([name, word]), line,
      test: name, text: `${name}: ${word}` });
  }
  return units;
}

function validateApprovals(document) {
  const errors = [];
  if (!document || document.version !== 1 || !Array.isArray(document.entries))
    return ['Approval document must be {version:1, entries:[]}'];
  document.entries.forEach((row, index) => {
    const literal = s => typeof s === 'string' && s.trim().length > 0 && !/[\x00-\x1f*?]/.test(s);
    if (!row || !literal(row.file) || row.file.includes('\\') || row.file.startsWith('/')
      || row.file.split('/').some(p => !p || p === '..' || p === '.') || /^[A-Za-z]:/.test(row.file)
      || !(typeof row.hash === 'string' && /^[a-f0-9]{64}$/.test(row.hash) || literal(row.test))
      || row.hash !== undefined && !/^[a-f0-9]{64}$/.test(row.hash)
      || row.test !== undefined && !literal(row.test)
      || typeof row.reason !== 'string' || !row.reason.trim()
      || typeof row.decision !== 'string' || !/(?:^|\/)DECISIONS(?:\.md)?(?:#|[§：: ])\S+/.test(row.decision)
      || row.approver !== '中控') errors.push(`Invalid approval row ${index + 1}`);
  });
  return errors;
}

// Anchor unchanged units with Git's hunk line mapping before matching reordered units. Scope
// identity disambiguates repeated assertions; fixed line numbers and first-occurrence multisets don't.
function changedUnits(oldUnits, newUnits, diff) {
  const hunks = [...diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)]
    .map(m => ({ old: +m[1], count: m[2] === undefined ? 1 : +m[2], next: +m[3], size: m[4] === undefined ? 1 : +m[4] }));
  const mapped = line => {
    let offset = 0;
    for (const h of hunks) {
      if (line < h.old || line === h.old && h.count === 0) break;
      if (line < h.old + h.count) return null;
      offset = h.next + (h.size || 1) - h.old - (h.count || 1);
    }
    return line + offset;
  };
  const left = new Set(oldUnits), right = new Set(newUnits);
  const pair = predicate => {
    for (const before of left) {
      const after = [...right].find(u => u.key === before.key && predicate(before, u));
      if (after) { left.delete(before); right.delete(after); }
    }
  };
  pair((a, b) => a.test === b.test && mapped(a.line) === b.line);
  pair((a, b) => a.test === b.test);
  return { minus: [...left], plus: [...right], mapped };
}

const commandBypass = (text, file) => /(?:\|\||;|\bexit\b|--test-(?:skip-pattern|name-pattern|only)\b)/
  .test(/\.ya?ml$/i.test(file) ? text.replace(/\$\{\{[\s\S]*?}}/g, '') : text);
function addedBypass(unit, oldUnits) {
  if (/\b(?:if|return)\b/.test(unit.text)) return true;
  const identifiers = new Set(oldUnits.flatMap(u => u.text.match(/[\p{L}_$][\p{L}\p{N}_$]*/gu) || []));
  // Assigning an old helper/import or any assert member can neuter unchanged assertions.
  const match = unit.text.match(/^([\p{L}_$][\p{L}\p{N}_$]*)(?:\s*\.\s*[\w$]+|\s*\[[^\]]+\])*\s*=(?!=|>)/u);
  return !!match && (match[1] === 'assert' || identifiers.has(match[1]));
}

export function scanRepository({ root, base = 'origin/main', head = 'HEAD' }) {
  const git = (...args) => execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8', timeout: 30000, maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const baseCommit = git('rev-parse', '--verify', `${base}^{commit}`).trim();
  const headCommit = git('rev-parse', '--verify', `${head}^{commit}`).trim();
  const mergeBase = git('merge-base', baseCommit, headCommit).trim();
  const baseFiles = new Set(git('ls-tree', '-r', '--name-only', '-z', mergeBase).split('\0').filter(Boolean));
  const headFiles = new Set(git('ls-tree', '-r', '--name-only', '-z', headCommit).split('\0').filter(Boolean));
  const changed = git('diff', '--name-only', '--no-renames', '-z', mergeBase, headCommit).split('\0').filter(Boolean);
  const read = (ref, file) => git('show', `${ref}:${file}`).replaceAll('\r\n', '\n');
  const findings = [], errors = [], removed = [], added = [], disabledCandidates = [], records = [];
  const diff = file => git('diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--unified=0', mergeBase, headCommit, '--', file);
  const approvalChanges = changed.includes(APPROVAL_PATH)
    ? diff(APPROVAL_PATH).split('\n').filter(s => /^[+-](?![+-])/.test(s)) : [];
  let approvals = null;
  try { approvals = JSON.parse(read(headCommit, APPROVAL_PATH)); errors.push(...validateApprovals(approvals)); }
  catch { errors.push(`Missing or malformed ${APPROVAL_PATH} at ${headCommit}`); }
  const addFinding = (kind, file, before, after) => findings.push({ kind, file,
    line: before?.line || after?.line || 1, test: before?.test || after?.test || '',
    before: before?.text || '(absent)', after: after?.text || '(deleted)',
    hash: digest(JSON.stringify([kind, file, before?.test || after?.test || '', before?.key || '', after?.key || ''])),
  });
  // Execution owners are read on both sides, including unchanged manifests. A move must stay
  // runnable from every suite which used to run its source, not just appear somewhere in package.
  const owners = (files, ref) => {
    const result = [];
    for (const file of files) {
      if (basename(file) === 'package.json') for (const unit of packageUnits(read(ref, file))) {
        const [script, word] = JSON.parse(unit.key);
        result.push({ owner: `${file}:${script}`, word: word.replace(/^["']|["']$/g, '') });
      }
      else if (isCiFile(file)) for (const word of read(ref, file).match(/[^\s"';&|]+/g) || [])
        result.push({ owner: file, word });
    }
    return result;
  };
  const oldOwners = owners(baseFiles, mergeBase), newOwners = owners(headFiles, headCommit);
  const matches = (pattern, file) => new RegExp('^' + pattern.split('*').map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(file);
  const runnableMove = (from, to) => oldOwners.filter(x => matches(x.word, from))
    .every(x => newOwners.some(y => y.owner === x.owner && matches(y.word, to)));
  for (const file of changed) {
    const testFile = isTestFile(file), ciFile = isCiFile(file), pkg = basename(file) === 'package.json';
    if (!testFile && !ciFile && !pkg) continue;
    const oldText = baseFiles.has(file) ? read(mergeBase, file) : null;
    const newText = headFiles.has(file) ? read(headCommit, file) : null;
    const parse = text => text === null ? [] : pkg ? packageUnits(text) : sourceUnits(text, file);
    const oldUnits = parse(oldText), newUnits = parse(newText);
    const { minus, plus, mapped } = changedUnits(oldUnits, newUnits, diff(file));
    records.push({ file, testFile, oldUnits, newUnits, minus, plus, oldText });
    if (testFile) {
      for (const unit of minus) removed.push({ ...unit, file, replacements: plus, mappedLine: mapped(unit.line) });
      for (const unit of plus) added.push({ ...unit, file });
      if (oldText !== null && newText === null && oldUnits.length === 0)
        addFinding('deleted-test-file', file, { line: 1, text: '(empty test file)', key: 'empty-file' });
      const oldNames = new Set(oldUnits.map(u => u.test));
      if (oldText !== null) for (const unit of plus) if (unit.disabled && (!unit.test || oldNames.has(unit.test)))
        disabledCandidates.push({ ...unit, file });
    }
  }
  const moved = new Map(), available = new Set(added);
  for (const unit of removed) {
    const target = [...available].find(u => u.key === unit.key && u.test === unit.test && runnableMove(unit.file, u.file))
      || [...available].find(u => u.key === unit.key && runnableMove(unit.file, u.file));
    if (target) { available.delete(target); moved.set(unit, target); }
  }
  const fullyMoved = file => {
    const record = records.find(r => r.file === file && r.testFile);
    return record && !headFiles.has(file) && record.oldUnits.length > 0
      && removed.filter(u => u.file === file).every(u => moved.has(u));
  };
  for (const record of records) {
    const { file, testFile, oldUnits, newUnits, minus, plus, oldText } = record;
    if (!testFile && oldText !== null) {
      for (let i = 0; i < minus.length; i++) {
        const word = basename(file) === 'package.json' ? JSON.parse(minus[i].key)[1] : '';
        if (fullyMoved(word)) continue;
        addFinding('execution-list', file, minus[i], plus[i]);
      }
      for (const unit of plus) if (commandBypass(unit.text, file)) addFinding('execution-bypass', file, null, unit);
    }
    if (!testFile) continue;
    const inherited = new Set([...moved].filter(([, u]) => u.file === file).map(([, u]) => u.test));
    const existing = new Set(oldUnits.map(u => u.test));
    const moveCopies = counts(removed.filter(u => moved.has(u)));
    for (const unit of plus) {
      if (consume(moveCopies, unit.key)) continue;
      const oldScope = oldText !== null && (!unit.test || existing.has(unit.test))
        || inherited.has(unit.test) || !unit.test && inherited.size > 0;
      if (oldText === null && oldScope && unit.disabled) addFinding('disabled-test', file, null, unit);
      const protectedUnits = oldUnits.concat([...moved].filter(([, u]) => u.file === file).map(([u]) => u));
      if (oldScope && addedBypass(unit, protectedUnits)) addFinding('added-test-bypass', file, null, unit);
    }
  }
  const disabledMoveBudget = counts(removed);
  for (const unit of disabledCandidates) if (!consume(disabledMoveBudget, unit.key))
    addFinding('disabled-test', unit.file, null, unit);
  for (const unit of removed) {
    if (moved.has(unit)) continue;
    const replacement = unit.replacements.find(u => u.test === unit.test && u.line === unit.mappedLine)
      || unit.replacements.find(u => u.test === unit.test) || unit.replacements[0];
    addFinding('changed-test-content', unit.file, unit, replacement);
  }
  const remaining = errors.length ? [] : [...approvals.entries];
  const unapproved = findings.filter(item => {
    const at = remaining.findIndex(row => row.file === item.file
      && (row.hash !== undefined ? row.hash === item.hash : row.test === item.test && item.test !== ''));
    if (at < 0) return true;
    remaining.splice(at, 1); return false;
  });
  let historical = [];
  if (baseFiles.has(APPROVAL_PATH)) {
    try { historical = JSON.parse(read(mergeBase, APPROVAL_PATH)).entries || []; } catch { /* head validation still fails closed */ }
  }
  const historicalBudget = counts(historical.map(row => ({ key: JSON.stringify(row) })));
  for (const row of remaining) if (!consume(historicalBudget, JSON.stringify(row)))
    errors.push(`Unused approval: ${row.file} ${row.hash || row.test}`);
  return { ok: !errors.length && !unapproved.length, mergeBase, head: headCommit, findings, unapproved, errors, approvalChanges };
}

function main(argv) {
  try {
    const options = { root: fileURLToPath(new URL('..', import.meta.url)), base: 'origin/main', head: 'HEAD' };
    const names = { '--root': 'root', '--base': 'base', '--head': 'head' };
    for (let i = 0; i < argv.length; i++) {
      if (!names[argv[i]] || !argv[i + 1]) throw Error(`Unknown or incomplete argument ${argv[i]}`);
      options[names[argv[i]]] = argv[++i];
    }
    const result = scanRepository(options);
    console.log(`assertion-changes merge-base=${result.mergeBase} head=${result.head}`);
    if (result.approvalChanges.length) {
      console.log(`APPROVAL-LIST-CHANGED ${APPROVAL_PATH}`);
      for (const row of result.approvalChanges) console.log(row);
    }
    for (const error of result.errors) console.error(error);
    for (const item of result.findings) {
      const approved = !result.unapproved.includes(item);
      console.log(`${approved ? 'APPROVED' : 'UNAPPROVED'} ${item.file}:${item.line} [${item.kind}] test=${JSON.stringify(item.test)} hash=${item.hash}\n  before: ${item.before}\n  after:  ${item.after}`);
    }
    console.log(`assertion-changes: ${result.ok ? 'PASS' : 'FAIL'} findings=${result.findings.length} unapproved=${result.unapproved.length} errors=${result.errors.length}`);
    return result.ok ? 0 : 1;
  } catch (error) { console.error(`assertion-changes: FAIL ${error.message}`); return 1; }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
