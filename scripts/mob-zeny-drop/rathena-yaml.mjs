// Strict block-YAML subset reader for rAthena YAML databases.
// Supports only the constructs observed in rAthena db files: block mappings,
// block sequences, plain/quoted scalars, literal/folded block scalars and
// comments. Anything else throws so callers can fail closed.

export class YamlSubsetError extends Error {
  constructor(code, file, line, detail) {
    super(code + ' ' + file + ':' + line + (detail ? ' ' + detail : ''));
    this.code = code; this.file = file; this.line = line;
  }
}

const KEY_RE = /^([A-Za-z0-9_.\-]+):(?:[ ](.*))?$/;
const FORBIDDEN_START = /^[\[{&*!%@\x60|>]/;

function indentOf(text) { return text.length - text.trimStart().length; }

export function parseScalarToken(rest, file, line) {
  // Returns { value, start, end } where start/end are offsets inside rest.
  const lead = rest.length - rest.trimStart().length;
  const s = rest.slice(lead);
  if (s === '' || s.startsWith('#')) return { value: null, start: lead, end: lead, empty: true };
  if (s[0] === '"' || s[0] === "'") {
    const q = s[0];
    let i = 1, out = '';
    for (; i < s.length; i++) {
      const c = s[i];
      if (q === "'" && c === "'") { if (s[i + 1] === "'") { out += "'"; i++; continue; } break; }
      if (q === '"' && c === '\\') {
        const nx = s[i + 1];
        const map = { n: '\n', t: '\t', '"': '"', '\\': '\\', '/': '/', r: '\r', '0': '\0' };
        if (!(nx in map)) throw new YamlSubsetError('YAML_UNSUPPORTED_ESCAPE', file, line, nx);
        out += map[nx]; i++; continue;
      }
      if (q === '"' && c === '"') break;
      out += c;
    }
    if (i >= s.length) throw new YamlSubsetError('YAML_UNTERMINATED_QUOTE', file, line);
    const tail = s.slice(i + 1);
    if (tail.trim() !== '' && !/^\s+#/.test(tail)) throw new YamlSubsetError('YAML_TRAILING_AFTER_QUOTE', file, line);
    return { value: out, start: lead, end: lead + i + 1, quoted: true };
  }
  if (FORBIDDEN_START.test(s)) throw new YamlSubsetError('YAML_UNSUPPORTED_SYNTAX', file, line, s.slice(0, 20));
  const hash = s.search(/\s#/);
  const body = (hash >= 0 ? s.slice(0, hash) : s).replace(/\s+$/, '');
  if (/:\s/.test(body) || body.endsWith(':')) throw new YamlSubsetError('YAML_AMBIGUOUS_PLAIN_SCALAR', file, line, body.slice(0, 40));
  return { value: body, start: lead, end: lead + body.length };
}

export function parseYamlSubset(text, file = '<memory>') {
  if (text.charCodeAt(0) === 0xfeff) throw new YamlSubsetError('YAML_BOM_UNSUPPORTED', file, 1);
  const lines = text.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  const n = lines.length;
  const isSig = (i) => { const t = lines[i].trim(); return t !== '' && !t.startsWith('#'); };
  for (let i = 0; i < n; i++) {
    if (lines[i].includes('\t') && isSig(i)) throw new YamlSubsetError('YAML_TAB_UNSUPPORTED', file, i + 1);
    if (/^(---|\.\.\.)(\s|$)/.test(lines[i])) throw new YamlSubsetError('YAML_MULTI_DOCUMENT_UNSUPPORTED', file, i + 1);
  }
  let pos = 0;
  const skip = () => { while (pos < n && !isSig(pos)) pos++; };

  function scalarNode(rest, lineIdx, col) {
    const tok = parseScalarToken(rest, file, lineIdx + 1);
    return { kind: 'scalar', value: tok.value, line: lineIdx + 1, col: col + tok.start, end: col + tok.end, quoted: !!tok.quoted };
  }

  function blockScalar(indicator, parentIndent, lineIdx) {
    if (!/^[|>][-+]?(\s+#.*)?$/.test(indicator)) throw new YamlSubsetError('YAML_UNSUPPORTED_BLOCK_HEADER', file, lineIdx + 1, indicator);
    pos = lineIdx + 1;
    const start = pos;
    while (pos < n) {
      const t = lines[pos];
      if (t.trim() === '' || indentOf(t) > parentIndent) { pos++; continue; }
      break;
    }
    let end = pos; while (end > start && lines[end - 1].trim() === '') end--;
    return { kind: 'block', value: lines.slice(start, end).join('\n'), line: lineIdx + 1 };
  }

  // Parse a mapping whose keys sit at column ind. "first" is the virtual first
  // line of a "- key: value" sequence item.
  function parseMap(ind, first) {
    const node = { kind: 'map', entries: new Map(), duplicates: [], line: first ? first.line + 1 : pos + 1 };
    let useFirst = first;
    for (;;) {
      let lineIdx, text;
      if (useFirst) { lineIdx = useFirst.line; text = useFirst.text; useFirst = null; }
      else {
        skip();
        if (pos >= n) break;
        const t = lines[pos];
        const ci = indentOf(t);
        if (ci < ind) break;
        if (ci > ind) throw new YamlSubsetError('YAML_UNEXPECTED_INDENT', file, pos + 1);
        if (/^-(\s|$)/.test(t.slice(ci))) break;
        lineIdx = pos; text = t.slice(ci);
      }
      const m = KEY_RE.exec(text);
      if (!m) throw new YamlSubsetError('YAML_UNSUPPORTED_MAPPING_LINE', file, lineIdx + 1, text.slice(0, 40));
      const key = m[1];
      const rest = m[2] ?? '';
      const restCol = ind + key.length + 2;
      const trimmed = rest.trim();
      let value;
      if (trimmed === '' || trimmed.startsWith('#')) {
        pos = lineIdx + 1; skip();
        if (pos < n) {
          const t = lines[pos]; const ci = indentOf(t);
          if (ci > ind) value = parseBlock(ci);
          else if (ci === ind && /^-(\s|$)/.test(t.slice(ci))) value = parseSeq(ind);
          else value = { kind: 'null', line: lineIdx + 1 };
        } else value = { kind: 'null', line: lineIdx + 1 };
      } else if (trimmed[0] === '|' || trimmed[0] === '>') {
        value = blockScalar(trimmed, ind, lineIdx);
      } else {
        value = scalarNode(rest, lineIdx, restCol);
        pos = lineIdx + 1;
      }
      value.keyLine = lineIdx + 1;
      // rapidyaml lookups return the first matching child; later duplicates are
      // recorded so callers can quarantine the affected entity.
      if (node.entries.has(key)) node.duplicates.push({ key, line: lineIdx + 1 });
      else node.entries.set(key, value);
    }
    return node;
  }

  function parseSeq(ind) {
    const node = { kind: 'seq', items: [], line: pos + 1 };
    for (;;) {
      skip();
      if (pos >= n) break;
      const t = lines[pos]; const ci = indentOf(t);
      if (ci !== ind || !/^-(\s|$)/.test(t.slice(ci))) {
        if (ci > ind) throw new YamlSubsetError('YAML_UNEXPECTED_INDENT', file, pos + 1);
        break;
      }
      const after = t.slice(ci + 1);
      const sp = after.length - after.trimStart().length;
      const content = after.trimStart();
      const lineIdx = pos;
      if (content === '' || content.startsWith('#')) {
        pos++; skip();
        const ni = pos < n ? indentOf(lines[pos]) : -1;
        if (ni > ind) node.items.push(parseBlock(ni)); else node.items.push({ kind: 'null', line: lineIdx + 1 });
      } else if (KEY_RE.test(content)) {
        const item = parseMap(ci + 1 + sp, { line: lineIdx, text: content });
        item.line = lineIdx + 1;
        node.items.push(item);
      } else {
        node.items.push(scalarNode(after, lineIdx, ci + 1));
        pos = lineIdx + 1;
      }
    }
    return node;
  }

  function parseBlock(ind) {
    skip();
    const t = lines[pos];
    return /^-(\s|$)/.test(t.slice(indentOf(t))) ? parseSeq(ind) : parseMap(ind);
  }

  skip();
  if (pos >= n) return { root: { kind: 'map', entries: new Map(), line: 1 }, lines };
  if (indentOf(lines[pos]) !== 0) throw new YamlSubsetError('YAML_ROOT_INDENTED', file, pos + 1);
  const root = parseMap(0);
  skip();
  if (pos < n) throw new YamlSubsetError('YAML_TRAILING_CONTENT', file, pos + 1);
  return { root, lines };
}

export const get = (node, key) => (node && node.kind === 'map' ? node.entries.get(key) : undefined);
