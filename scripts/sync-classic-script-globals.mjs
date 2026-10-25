#!/usr/bin/env node
// One list of identifiers shared by dashboard <script> tags (not ES imports).
// classic-script-globals.json is the source; this writes the globals overrides
// inside .oxlintrc.json. Default is --check. --write rewrites that block only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const registryPath = path.join(root, 'scripts/classic-script-globals.json');
const oxlintPath = path.join(root, '.oxlintrc.json');
const BEGIN = '    { "files": ["__scripts/classic-script-globals.json-begin__"] },';
const END = '    { "files": ["__scripts/classic-script-globals.json-end__"] }';

export function loadRegistry(text = fs.readFileSync(registryPath, 'utf8')) {
  const data = JSON.parse(text);
  if (!Array.isArray(data.entries) || data.entries.length === 0) {
    throw new Error('classic-script-globals.json entries must be a non-empty array');
  }
  const seen = new Set();
  for (const entry of data.entries) {
    if (!entry || typeof entry.name !== 'string' || !/^[A-Za-z_$][\w$]*$/.test(entry.name)) {
      throw new Error(`bad global name: ${JSON.stringify(entry?.name)}`);
    }
    if (entry.mode !== 'readonly' && entry.mode !== 'writable') {
      throw new Error(`${entry.name}: mode must be readonly or writable`);
    }
    if (!Array.isArray(entry.files) || entry.files.length === 0) {
      throw new Error(`${entry.name}: files must be a non-empty array`);
    }
    if (typeof entry.definedIn !== 'string' || entry.definedIn.length === 0) {
      throw new Error(`${entry.name}: definedIn is required`);
    }
    for (const file of [...entry.files, entry.definedIn]) {
      if (!file.startsWith('ops/ro-stack/dashboard/') || file.includes('..')) {
        throw new Error(`${entry.name}: path outside dashboard: ${file}`);
      }
      if (!fs.existsSync(path.join(root, file))) throw new Error(`${entry.name}: missing ${file}`);
    }
    const key = `${entry.name}\0${[...entry.files].sort().join('\0')}`;
    if (seen.has(key)) throw new Error(`duplicate registry row: ${entry.name}`);
    seen.add(key);
  }
  return data.entries;
}

function overridesFor(entries) {
  const byFile = new Map();
  for (const entry of entries) {
    for (const file of entry.files) {
      if (!byFile.has(file)) byFile.set(file, {});
      const globals = byFile.get(file);
      if (globals[entry.name] && globals[entry.name] !== entry.mode) {
        throw new Error(`${entry.name} has two modes in ${file}`);
      }
      globals[entry.name] = entry.mode;
    }
  }
  return [...byFile.keys()].sort().map((file) => ({
    files: [file],
    globals: Object.fromEntries(Object.keys(byFile.get(file)).sort().map((name) => [name, byFile.get(file)[name]])),
  }));
}

export function renderBlock(entries) {
  const objects = overridesFor(entries).map((override) => {
    const body = JSON.stringify(override, null, 2)
      .split('\n')
      .map((line) => `    ${line}`)
      .join('\n');
    return body;
  });
  return `${BEGIN}\n${objects.join(',\n')},\n${END}`;
}

export function spliceConfig(configText, entries) {
  const block = renderBlock(entries);
  if (!configText.includes(BEGIN)) {
    const marker = '\n  "overrides": [\n';
    const at = configText.indexOf(marker);
    if (at < 0) throw new Error('.oxlintrc.json has no overrides array');
    const insertAt = at + marker.length;
    const rest = configText.slice(insertAt).replace(/^,\n/, '');
    return `${configText.slice(0, insertAt)}${block}\n${rest}`;
  }
  const start = configText.indexOf(BEGIN);
  const end = configText.indexOf(END);
  if (end < start) throw new Error('classic-script globals markers are out of order');
  return `${configText.slice(0, start)}${block}${configText.slice(end + END.length)}`;
}

function main() {
  const write = process.argv.includes('--write');
  const entries = loadRegistry();
  const current = fs.readFileSync(oxlintPath, 'utf8');
  const next = spliceConfig(current, entries);
  if (current === next) {
    console.log(`classic-script globals ok (${entries.length} names)`);
    return;
  }
  if (!write) {
    console.error('classic-script globals drift: .oxlintrc.json does not match classic-script-globals.json');
    console.error('run: node scripts/sync-classic-script-globals.mjs --write');
    process.exit(1);
  }
  fs.writeFileSync(oxlintPath, next);
  console.log(`wrote classic-script globals (${entries.length} names)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
