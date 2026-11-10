import fs from 'node:fs';
import path from 'node:path';
import { RUNTIME_FS_READS } from '../gacha-media.mjs';
import { WEB_RUNTIME_SOURCE_CLASSES, webRuntimeReleaseClass } from '../web-runtime-source-policy.mjs';

// Consume the executor's registrations, never a candidate/Production policy or a second docs list.
const docs = new Set(Object.values(RUNTIME_FS_READS).map(p => path.posix.normalize('ops/ro-stack/' + p)));
const launchers = new Set(Object.values(WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_SOURCE.pinned_docs).map(pin => pin.reader));
// ops scripts placed as their own item while the stack runs (lifecycle.lock, no Dashboard restart); RUNBOOK.md "ops 項".
const opsLifecycle = new Set(JSON.parse(fs.readFileSync(new URL('./ops-lifecycle-scripts.json', import.meta.url), 'utf8')).scripts
  .map(p => 'ops/ro-stack/' + p));
const classes = Object.fromEntries(process.argv.slice(2).map(input => {
  const p = input.replaceAll('\\', '/').toLowerCase();
  return [p, launchers.has(p) ? 'launcher' : opsLifecycle.has(p) ? 'ops_lifecycle' :
    docs.has(p) || (p.startsWith('docs/') && webRuntimeReleaseClass(p)) ? 'runtime_doc' : null];
}));
console.log(JSON.stringify(classes));
