#!/usr/bin/env node
// D23: conservative source guard, not a claim to prove assertion semantics. Every removed executable
// unit in an existing test needs approval (including setup/constants); additions alone do not.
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
  const push = (value, at = line) => tokens.push({ value, line: at });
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
  const units = [];
  let current = [], depth = 0, name = '';
  function flush() {
    if (!current.length) return;
    const values = current.map(t => t.value);
    const named = values.findIndex((v, n) => /^(?:test|it|describe)$/.test(v)
      && (values[n + 1] === '(' || values[n + 1] === '.'));
    if (named >= 0) {
      const literal = values.slice(named + 1).find(v => /^['"`]/.test(v));
      if (literal) name = literal.slice(1, -1);
    }
    const code = values.join(' ');
    if (!/^[{}();,\s]+$/.test(code)) units.push({
      key: JSON.stringify(values), line: current[0].line, text: code, test: name,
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
    const words = command.match(/"[^"]*"|'[^']*'|[^\s;&|]+/g) || [];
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
  const findings = [], errors = [], removed = [], added = [], disabledCandidates = [];
  let approvals = null;
  try { approvals = JSON.parse(read(headCommit, APPROVAL_PATH)); errors.push(...validateApprovals(approvals)); }
  catch { errors.push(`Missing or malformed ${APPROVAL_PATH} at ${headCommit}`); }
  const addFinding = (kind, file, before, after) => findings.push({ kind, file,
    line: before?.line || after?.line || 1, test: before?.test || after?.test || '',
    before: before?.text || '(absent)', after: after?.text || '(deleted)',
    hash: digest(JSON.stringify([kind, file, before?.key || '', after?.key || ''])),
  });
  for (const file of changed) {
    const testFile = isTestFile(file), ciFile = isCiFile(file), pkg = basename(file) === 'package.json';
    if (!testFile && !ciFile && !pkg) continue;
    const oldText = baseFiles.has(file) ? read(mergeBase, file) : null;
    const newText = headFiles.has(file) ? read(headCommit, file) : null;
    const parse = text => text === null ? [] : pkg ? packageUnits(text) : sourceUnits(text, file);
    const oldUnits = parse(oldText), newUnits = parse(newText);
    const oldLeft = counts(oldUnits), newLeft = counts(newUnits);
    const minus = oldUnits.filter(u => !consume(newLeft, u.key));
    const plus = newUnits.filter(u => !consume(oldLeft, u.key));
    if (testFile) {
      // New-file units can receive moves, but are not themselves protected until the next base.
      for (const unit of minus) removed.push({ ...unit, file, replacements: plus });
      for (const unit of plus) added.push({ ...unit, file });
      if (oldText !== null && newText === null && oldUnits.length === 0)
        addFinding('deleted-test-file', file, { line: 1, text: '(empty test file)', key: 'empty-file' });
      const oldNames = new Set(oldUnits.map(u => u.test));
      if (oldText !== null) for (const unit of plus) if (unit.disabled && (!unit.test || oldNames.has(unit.test)))
        disabledCandidates.push({ ...unit, file });
    } else if (oldText !== null) {
      for (let i = 0; i < minus.length; i++) addFinding('execution-list', file, minus[i], plus[i]);
    }
  }
  // Only genuinely added occurrences can pay for removed ones. Existing duplicate assertions
  // cannot pay twice. Same-file unchanged units have already been cancelled above.
  const disabledMoveBudget = counts(removed);
  for (const unit of disabledCandidates) if (!consume(disabledMoveBudget, unit.key))
    addFinding('disabled-test', unit.file, null, unit);
  const moveBudget = counts(added);
  for (const unit of removed) {
    if (consume(moveBudget, unit.key)) continue;
    const replacement = unit.replacements.find(u => u.line === unit.line)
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
  return { ok: !errors.length && !unapproved.length, mergeBase, head: headCommit, findings, unapproved, errors };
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
