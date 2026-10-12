// Dependency-free boundary shared by retired entrypoints and their isolated tests.
// It grants no deployment authority and performs no writes.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
export function legacyIsolatedOnly(root){
  const resolved=fs.realpathSync.native(root),temp=fs.realpathSync.native(os.tmpdir());
  if(!resolved.toLowerCase().startsWith(temp.toLowerCase()+path.sep))throw Error('V2_LEGACY_ENTRY_NOT_DEPLOYABLE');
}
