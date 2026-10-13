// G8L-158: retained local ingest is never a runtime/release input.
import fs from 'node:fs';
import path from 'node:path';
export const LOCAL_INGEST_ROOT = 'private-assets/local-ingest';
export function isLocalIngestPath(value) {
  if (typeof value !== 'string') return false;
  const normalized = path.posix.normalize(value.replaceAll('\\', '/')).toLowerCase();
  return /(?:^|\/)private-assets\/local-ingest(?:\/|$)/.test(normalized);
}
export function assertDeployablePath(value) {
  const reject = p => { if (isLocalIngestPath(p)) throw Error('LOCAL_INGEST_NEVER_DEPLOY:' + value); };
  reject(value);
  // Resolve the nearest existing ancestor too, including Windows junctions.
  if (typeof value === 'string') {
    const resolved = path.resolve(value), known = tick().get(resolved.toLowerCase());
    if (known !== undefined) { if (known) reject(known); }
    else if (fs.existsSync(resolved)) {
      const real = fs.realpathSync.native(resolved);
      if (fs.statSync(resolved).isDirectory()) tick().set(resolved.toLowerCase(), real);
      reject(real);
    } else if (path.dirname(resolved) !== resolved) {
      const real = realAncestor(path.dirname(resolved));
      if (real) reject(real);
    }
  }
  return value;
}
// G8L-183: directory facts (missing, or existing with this real path) are kept
// for one synchronous run only and dropped at the next microtask, so one sealed
// directory is walked once per run. A file leaf is resolved on every call.
let facts = null;
function tick() {
  if (!facts) { facts = new Map(); queueMicrotask(() => { facts = null; }); }
  return facts;
}
function realAncestor(dir) {
  const key = dir.toLowerCase(), known = tick().get(key);
  if (known !== undefined) return known;
  const real = fs.existsSync(dir) ? fs.realpathSync.native(dir) :
    path.dirname(dir) !== dir ? realAncestor(path.dirname(dir)) : null;
  tick().set(key, real);
  return real;
}
export const selectDeployablePaths = paths => paths.filter(p => !isLocalIngestPath(p));
