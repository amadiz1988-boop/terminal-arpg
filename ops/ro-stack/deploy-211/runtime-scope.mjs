import path from 'node:path';
import { RUNTIME_FS_READS } from '../gacha-media.mjs';
import { WEB_RUNTIME_SOURCE_CLASSES, webRuntimeReleaseClass } from '../web-runtime-source-policy.mjs';

// Consume the executor's registrations, never a candidate/Production policy or a second docs list.
const docs = new Set(Object.values(RUNTIME_FS_READS).map(p => path.posix.normalize('ops/ro-stack/' + p)));
const launchers = new Set(Object.values(WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_SOURCE.pinned_docs).map(pin => pin.reader));
const classes = Object.fromEntries(process.argv.slice(2).map(input => {
  const p = input.replaceAll('\\', '/').toLowerCase();
  return [p, launchers.has(p) ? 'launcher' :
    docs.has(p) || (p.startsWith('docs/') && webRuntimeReleaseClass(p)) ? 'runtime_doc' : null];
}));
console.log(JSON.stringify(classes));
