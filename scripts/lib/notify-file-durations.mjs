// Map a node:test result line back to the parallel-stage file that owns it.
// These CI logs print `✔ name (duration_ms)` per test, not `✔ path.mjs` per file.
const TEST_RESULT = /^(?:\u2714|\u2716) (.*) \(([0-9]+(?:\.[0-9]+)?)ms\)\s*$/;

export function stripAnsi(message) {
  const text = String(message);
  let out = '';
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) !== 27 || text[index + 1] !== '[') { out += text[index]; continue; }
    const close = text.indexOf('m', index + 2);
    if (close < 0) { out += text[index]; continue; }
    index = close;
  }
  return out;
}

export function parseTopLevelTestMessage(message) {
  const clean = stripAnsi(message);
  if (clean[0] === ' ' || clean[0] === '\t') return null;
  const match = TEST_RESULT.exec(clean);
  if (!match) return null;
  const seconds = Number(match[2]) / 1000;
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  if (match[1].includes('scripts/') || match[1].includes('scripts\\') || match[1].endsWith('.mjs')) return null;
  return {name: match[1], seconds};
}

function readQuoted(source, index) {
  const quote = source[index];
  if (quote !== "'" && quote !== '"' && quote !== '`') return null;
  let value = '';
  const parts = [];
  let wild = false;
  for (let cursor = index + 1; cursor < source.length; cursor += 1) {
    const char = source[cursor];
    if (char === '\\') { value += source[cursor + 1] ?? ''; cursor += 1; continue; }
    if (quote === '`' && char === '$' && source[cursor + 1] === '{') {
      wild = true;
      parts.push(value);
      value = '';
      let depth = 1;
      cursor += 2;
      for (; cursor < source.length && depth > 0; cursor += 1) {
        if (source[cursor] === '{') depth += 1;
        else if (source[cursor] === '}') depth -= 1;
      }
      cursor -= 1;
      continue;
    }
    if (char === quote) {
      parts.push(value);
      return {next: cursor + 1, exact: wild ? null : parts.join(''), parts: parts.filter(part => part.length >= 8)};
    }
    value += char;
  }
  return null;
}

function testLiterals(source, index) {
  while (index < source.length && /\s/.test(source[index])) index += 1;
  const first = readQuoted(source, index);
  if (first?.exact && !source.slice(first.next, first.next + 6).includes('+')) return {exact: first.exact, parts: []};
  if (first && source[index] === '`') return {exact: first.exact, parts: first.parts};
  const parts = [];
  let cursor = index;
  let depth = 0;
  while (cursor < source.length) {
    const char = source[cursor];
    if (char === '(' || char === '[' || char === '{') depth += 1;
    else if (char === ')' || char === ']' || char === '}') { if (depth === 0) break; depth -= 1; }
    else if (char === ',' && depth === 0) break;
    else if ((char === "'" || char === '"' || char === '`') && depth === 0) {
      const piece = readQuoted(source, cursor);
      if (!piece) break;
      parts.push(...(piece.exact ? [piece.exact] : piece.parts));
      cursor = piece.next;
      continue;
    }
    cursor += 1;
  }
  return {exact: null, parts: parts.filter(part => part.length >= 8)};
}

function claimName(exact, name, file, min, max) {
  if (!name || name.length < min || name.length > max) return;
  const prev = exact.get(name);
  exact.set(name, prev === undefined || prev === file ? file : null);
}

function quotedLiterals(source, min) {
  const found = [];
  const re = /(['"`])((?:\\.|(?!\1)[^\\]){8,})\1/g;
  let match;
  while ((match = re.exec(source))) {
    const text = match[2].replace(/\\(.)/g, '$1');
    if (text.length >= min) found.push(text);
  }
  return found;
}

function includesParts(name, parts) {
  let from = 0;
  for (const part of parts) {
    const at = name.indexOf(part, from);
    if (at < 0) return false;
    from = at + part.length;
  }
  return true;
}

export function buildFileNameIndex(entries) {
  const exact = new Map();
  const patterns = [];
  const literals = new Map();
  for (const entry of entries) {
    literals.set(entry.file, quotedLiterals(entry.source, 8));
    const re = /(?:^|[^.\w])(?:test|it)\(/g;
    let match;
    while ((match = re.exec(entry.source))) {
      const arg = testLiterals(entry.source, match.index + match[0].length);
      if (arg.exact) claimName(exact, arg.exact, entry.file, 12, 400);
      const score = arg.parts.reduce((sum, part) => sum + part.length, 0);
      if (score >= 10) patterns.push({file: entry.file, parts: arg.parts, score});
    }
    for (const extra of entry.ownedSources ?? []) {
      for (const literal of quotedLiterals(extra, 20)) claimName(exact, literal, entry.file, 20, 180);
    }
  }
  const assign = name => {
    if (exact.has(name)) return exact.get(name);
    let bestScore = 0;
    let bestFiles = [];
    for (const pattern of patterns) {
      if (pattern.score < bestScore || !includesParts(name, pattern.parts)) continue;
      if (pattern.score > bestScore) { bestScore = pattern.score; bestFiles = [pattern.file]; }
      else if (!bestFiles.includes(pattern.file)) bestFiles.push(pattern.file);
    }
    if (bestScore < 10) return null;
    if (bestFiles.length === 1) return bestFiles[0];
    let best = null;
    let score = 0;
    let tie = false;
    for (const file of bestFiles) {
      let local = 0;
      for (const literal of literals.get(file) ?? []) {
        if (literal.length > local && name.includes(literal)) local = literal.length;
      }
      if (local > score) { best = file; score = local; tie = false; }
      else if (local === score && local >= 8 && file !== best) tie = true;
    }
    return !tie && score >= 8 ? best : null;
  };
  return {assign};
}

const VITEST_STEP = 'npmtest（npm test）';

export function vitestShardWallsFromJobs(jobs) {
  const found = {};
  for (const job of jobs ?? []) {
    const shard = /^test \(([^,]+), ([^,]+), ([^)]+)\)$/.exec(String(job?.name ?? ''))?.[3];
    if (shard !== '1/2' && shard !== '2/2') continue;
    const step = (job.steps ?? []).find(item => item?.name === VITEST_STEP && item.conclusion === 'success');
    const start = Date.parse(step?.started_at);
    const end = Date.parse(step?.completed_at);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
    found[shard] = (end - start) / 1000;
  }
  return typeof found['1/2'] === 'number' && typeof found['2/2'] === 'number' ? found : null;
}
