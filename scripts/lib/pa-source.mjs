// Offline logical PA reader. Physical blob/hash receipts keep their existing readers.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { expandPaParts } from './pa-unit.mjs';

const PA = 'src/map/persistent_agent.cpp';
const PART = /^src\/map\/persistent_agent_part_[A-Za-z0-9_]+\.inc$/;

export function expandNativeSource(text, root, file = PA, ref = null) {
  if (file !== PA) return text;
  return expandPaParts(text, name => ref === null
    ? readFileSync(join(root, dirname(file), name), 'utf8')
    : execFileSync('git', ['-C', root, 'show', `${ref}:${dirname(file)}/${name}`],
      { encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 8 * 2 ** 20 }));
}

export function normalizePaSources(files) {
  if (files.has(PA)) files.set(PA, expandPaParts(files.get(PA), name => {
    const file = `src/map/${name}`;
    if (!files.has(file)) throw Error(`PA_PART_MISSING: ${file}`);
    return files.get(file);
  }));
  for (const file of files.keys()) if (PART.test(file)) files.delete(file);
}
