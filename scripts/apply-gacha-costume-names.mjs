// G8L-211 wardrobe-names: rewrite the player-facing name of the gacha costume entries in items.json / equipment.json
// from the tracked name table (gacha-costume-names-r6.tsv). Only name-bearing fields of the listed IDs change
// (zhHantName, canonicalZhHant, the old-name alias, the first description line); every other byte stays.
// The pool TSV itself is written by Native tools/gacha-fill/apply_gacha_fill.py --names (same table).
//   node scripts/apply-gacha-costume-names.mjs            # write
//   node scripts/apply-gacha-costume-names.mjs --check    # exit 1 when a file would change
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPool } from './generate-gacha-costume-index.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const indexDir = path.join(root, 'docs/ro-asset-index');

export function readNames(text) {
  const names = new Map();
  for (const [id, name] of readPool(text)) {
    if (!name) throw Error(`EMPTY_NAME:${id}`);
    names.set(id, name);
  }
  return names;
}

export function renameEntry(entry, name) {
  // 11 pool entries were generated as english-fallback (no zhHantName); they get the Chinese name and the status
  // the generator gives any audited Han name.
  const fallback = !entry.zhHantName;
  const old = fallback ? entry.enName : entry.zhHantName;
  const lines = entry.description.split('\n');
  if (lines[0] !== old) throw Error(`DESCRIPTION_HEAD_NOT_NAME:${entry.itemId}`);
  lines[0] = name;
  return {
    ...entry, zhHantName: name, canonicalZhHant: name,
    translationStatus: fallback ? 'audit-zh-hant' : entry.translationStatus,
    aliases: [...new Set(fallback ? [...entry.aliases, name] : entry.aliases.map((alias) => (alias === old ? name : alias)))],
    description: lines.join('\n'),
  };
}

export function renameSource(source, names) {
  const seen = new Set();
  const output = source.split('\n').map((line) => {
    const match = /^(\s*)(\{"itemId":(\d+),.*\})(,?)(\r?)$/.exec(line);
    if (!match || !names.has(Number(match[3]))) return line;
    const entry = JSON.parse(match[2]);
    if (JSON.stringify(entry) !== match[2]) throw Error(`ENTRY_NOT_CANONICAL_JSON:${match[3]}`);
    seen.add(entry.itemId);
    return match[1] + JSON.stringify(renameEntry(entry, names.get(entry.itemId))) + match[4] + match[5];
  }).join('\n');
  const missing = [...names.keys()].filter((id) => !seen.has(id));
  if (missing.length) throw Error(`INDEX_ENTRY_MISSING:${missing.slice(0, 10).join(",")}`);
  return output;
}

export function apply({ namesFile = path.join(indexDir, 'gacha-costume-names-r6.tsv'), dir = indexDir, check = false } = {}) {
  const names = readNames(fs.readFileSync(namesFile, 'utf8'));
  return ['items.json', 'equipment.json'].map((name) => {
    const file = path.join(dir, name);
    const source = fs.readFileSync(file, 'utf8');
    const output = renameSource(source, names);
    if (output !== source && !check) fs.writeFileSync(file, output);
    return { file: name, changed: output !== source, names: names.size };
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const result = apply({ check });
  console.log(JSON.stringify(result));
  if (check && result.some((r) => r.changed)) process.exit(1);
}
