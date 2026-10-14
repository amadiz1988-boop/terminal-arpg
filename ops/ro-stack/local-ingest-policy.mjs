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
    let ancestor = path.resolve(value);
    while (!fs.existsSync(ancestor) && path.dirname(ancestor) !== ancestor) ancestor = path.dirname(ancestor);
    if (fs.existsSync(ancestor)) reject(fs.realpathSync.native(ancestor));
  }
  return value;
}
export const selectDeployablePaths = paths => paths.filter(p => !isLocalIngestPath(p));
