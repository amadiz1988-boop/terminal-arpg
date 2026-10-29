// W0 hat effects: read-only client file sources (extracted GRF trees described by a MANIFEST.csv).
//
// Source order mirrors the client reading its GRF list (DATA.INI): the first root that has a path wins.
// g211-kr-assets rule: TW root first, KR root only fills what TW lacks. Inside one root a path can exist in several
// archives; the lowest MANIFEST `priority` wins (event=1 < data0=2 < data=3), then the lowest `variant`.
import { readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const normalizeClientPath = path => String(path).replaceAll('/', '\\').replace(/\\+/g, '\\').toLowerCase();

// One CSV record per line (the MANIFEST has no embedded newlines). Lines without quotes take the fast split path.
function csvLine(line) {
  if (!line.includes('"')) return line.split(',');
  const row = []; let field = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) { if (c === '"') { if (line[i + 1] === '"') { field += '"'; i++; } else quoted = false; } else field += c; }
    else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else field += c;
  }
  row.push(field);
  return row;
}

/** @returns {{origin:string, has(path):boolean, read(path):{bytes:Buffer,sha256:string,origin:string,source:string,safePath:string}|null, conflicts():object[]}} */
export function manifestSource({ origin, manifest, raw }) {
  const lines = readFileSync(manifest, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
  const head = csvLine(lines[0]);
  const col = Object.fromEntries(head.map((name, i) => [name, i]));
  for (const name of ['utf8_path', 'safe_path', 'source', 'sha256', 'priority', 'variant']) if (!(name in col)) throw new Error(`MANIFEST column missing: ${name}`);
  const root = resolve(raw), byPath = new Map();
  for (let n = 1; n < lines.length; n++) {
    const r = csvLine(lines[n]);
    const key = normalizeClientPath(r[col.utf8_path]);
    const item = { source: r[col.source], safePath: r[col.safe_path], sha256: r[col.sha256], priority: Number(r[col.priority]), variant: Number(r[col.variant]) };
    (byPath.get(key) ?? byPath.set(key, []).get(key)).push(item);
  }
  for (const list of byPath.values()) list.sort((a, b) => a.priority - b.priority || a.variant - b.variant);
  return {
    origin,
    has: path => byPath.has(normalizeClientPath(path)),
    read(path) {
      const list = byPath.get(normalizeClientPath(path));
      if (!list) return null;
      const winner = list[0], file = resolve(root, winner.source.replace(/\.grf$/, ''), ...winner.safePath.split(/[\\/]/));
      if (!file.startsWith(root + sep)) throw new Error('Source path escapes raw root');
      const bytes = readFileSync(file);
      if (sha256(bytes) !== winner.sha256) throw new Error(`Source SHA256 mismatch ${path}`);
      return { bytes, sha256: winner.sha256, origin, source: winner.source, safePath: winner.safePath, variants: list.length,
        shadowed: list.slice(1).filter(v => v.sha256 !== winner.sha256).length };
    },
  };
}

/** Ordered roots: first hit wins. KR is consulted only for paths TW does not have. */
export function chainSources(sources) {
  return {
    sources,
    read(path) {
      for (const source of sources) { const hit = source.read(path); if (hit) return hit; }
      return null;
    },
  };
}
