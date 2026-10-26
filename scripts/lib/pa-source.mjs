// Offline logical PA reader. Physical blob/hash receipts keep their existing readers.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { expandPaParts } from './pa-unit.mjs';

const PA = 'src/map/persistent_agent.cpp';
const PART = /^src\/map\/persistent_agent_part_[A-Za-z0-9_]+\.inc$/;

export function readNativePaSources(root, ref = null) {
  const git = args => execFileSync('git', ['-C', root, ...args],
    { encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 32 * 2 ** 20 });
  const sourceRef = ref === null ? null : git(['rev-parse', ref]).trim();
  const paths = sourceRef === null
    ? readdirSync(join(root, 'src/map')).map(name => `src/map/${name}`)
    : git(['ls-tree', '--name-only', sourceRef, 'src/map/']).trim().split('\n');
  const files = new Map();
  for (const file of paths.filter(file => /^src\/map\/persistent_agent[^/]*\.(?:cpp|inc|hpp)$/.test(file)).sort())
    files.set(file, sourceRef === null ? readFileSync(join(root, file), 'utf8') : git(['show', `${sourceRef}:${file}`]));
  normalizePaSources(files);
  return files;
}

// Source lookup only: keep the pinned Stage 0 expander and physical receipts unchanged.
export function expandNativeSource(text, root, file = PA, ref = null, owners = false) {
  if (owners) return [...readNativePaSources(root, ref).values()].join('\n');
  if (file !== PA) return text;
  return expandPaParts(text, name => ref === null
    ? readFileSync(join(root, dirname(file), name), 'utf8')
    : execFileSync('git', ['-C', root, 'show', `${ref}:${dirname(file)}/${name}`],
      { encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 8 * 2 ** 20 }));
}

// Locate a definition, not a header prototype; callers retain their content assertions.
export function nativeFunctionSource(source, signature) {
  for (let start = source.indexOf(signature); start >= 0; start = source.indexOf(signature, start + signature.length)) {
    const open = source.indexOf('{', start), semi = source.indexOf(';', start);
    if (open < 0 || (semi >= 0 && semi < open)) continue;
    let depth = 0;
    for (let i = open; i < source.length; i++) {
      if (source[i] === '{') depth++;
      else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
    }
    throw Error(`FUNCTION_UNTERMINATED: ${signature}`);
  }
  throw Error(`FUNCTION_NOT_FOUND: ${signature}`);
}

export function normalizePaSources(files) {
  if (files.has(PA)) files.set(PA, expandPaParts(files.get(PA), name => {
    const file = `src/map/${name}`;
    if (!files.has(file)) throw Error(`PA_PART_MISSING: ${file}`);
    return files.get(file);
  }));
  for (const file of files.keys()) if (PART.test(file)) files.delete(file);
}
