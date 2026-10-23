// G8L-211: immutable analysis results shared only by the isolated processes of one notify invocation.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function analysisKey(program, root) {
  const hash = createHash('sha256').update(JSON.stringify([root, program.getRootFileNames(), program.getCompilerOptions()]));
  for (const sf of program.getSourceFiles()) hash.update(JSON.stringify([sf.fileName, sf.impliedNodeFormat, sf.text]));
  // A mutant, parser update or implementation change must never read a previous scanner's answer.
  for (const path of ['../handler-native-wait-graph.mjs', '../handler-native-wait-ast.mjs', '../handler-native-wait-holder.mjs',
    './handler-native-wait-cache.mjs', '../../node_modules/typescript/lib/typescript.js'])
    hash.update(readFileSync(new URL(path, import.meta.url)));
  return hash.digest('hex');
}

const valid = result => result && Array.isArray(result.sites) && Array.isArray(result.missingSeeds)
  && Array.isArray(result.waitingProps) && ['roots', 'reachable', 'waiting'].every(key => Number.isInteger(result[key]));
// Fixed slots bound retained files even for mutation corpora; a collision is only a cache miss.
const slot = (directory, key) => join(directory, `${parseInt(key.slice(0, 8), 16) % 64}.json`);
export function readAnalysis(directory, key) {
  if (!directory) return null;
  try {
    const entry = JSON.parse(readFileSync(slot(directory, key), 'utf8'));
    return entry.key === key && valid(entry.result) ? entry.result : null;
  } catch { return null; } // A missing/corrupt/busy cache must not become a guard verdict.
}
export function writeAnalysis(directory, key, result) {
  if (!directory) return;
  const temporary = join(directory, `${process.pid}-${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, JSON.stringify({ key, result }), { flag: 'wx' });
    renameSync(temporary, slot(directory, key));
  } catch { /* Read-only storage or a competing writer only loses the optimization. */ }
  finally { try { unlinkSync(temporary); } catch {} }
}
