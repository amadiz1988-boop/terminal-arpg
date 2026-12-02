// G8L-211 G4: the one roBrowserLegacy oracle of every Legacy differential test. It is upstream 00018f7 src/, kept in the repo, so CI runs the
// differentials on every machine (they used to read ODIN_LEGACY_ROOT, default a machine-local CRLF checkout outside the repo, and skipped
// wherever it was absent).
//   LEGACY_SRC  scripts/fixtures/rbl-entity-00018f7: the verbatim 00018f7 files ops/ro-stack/dashboard/vendor/rbl is generated from
//               (scripts/gen-rbl-vendor.mjs; the vendor bodies equal these, test-g211-rbl-vendor.mjs; the vendor bytes are locked by
//               docs/g211/legacy-parity.json vendorLock, test-g211-legacy-parity-lock.mjs). Node tests import this copy and not vendor/rbl
//               because their registerHooks stubs key on Legacy's own alias specifiers ('DB/DBManager.js'), which the vendor rewrote to
//               relative paths; the function bodies are the same bytes either way.
//   legacyFile  a Legacy file the differentials read but the vendored closure does not import (Network/PacketStructure.js, the UI ChatBox
//               EffectTable.js names): rbl-oracle-00018f7. legacyHas: whether the oracle holds a file.
// Borrowed from: scripts/gen-rbl-vendor.mjs:57-66 fixtureReader (every read checked against the SOURCE.json git blob id) and :25 gitBlobId.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { COMMIT, FIXTURE, gitBlobId } from '../gen-rbl-vendor.mjs';

export const LEGACY_COMMIT = COMMIT;
export const LEGACY_SRC = FIXTURE.replaceAll('\\', '/');
export const LEGACY_EXTRA = resolve(import.meta.dirname, '../fixtures/rbl-oracle-00018f7').replaceAll('\\', '/');
export const LEGACY_DIRS = Object.freeze([LEGACY_SRC, LEGACY_EXTRA]);

// Every file of both oracle directories is the 00018f7 git blob SOURCE.json pins. Returns false (nothing to skip) or throws: a differential
// whose oracle is not upstream must fail, never skip.
let verified = null;
export function legacyOracle(dirs = LEGACY_DIRS) {
  if (dirs === LEGACY_DIRS && verified) return false;
  for (const dir of dirs) {
    const meta = JSON.parse(readFileSync(join(dir, 'SOURCE.json'), 'utf8'));
    if (meta.sha !== LEGACY_COMMIT) throw new Error(`Legacy oracle ${dir} is ${meta.sha}, not ${LEGACY_COMMIT}`);
    for (const [rel, blob] of Object.entries(meta.blobs)) {
      const now = gitBlobId(readFileSync(join(dir, rel)));
      if (now !== blob) throw new Error(`Legacy oracle ${dir}/${rel} is blob ${now}, not the 00018f7 blob ${blob}`);
    }
  }
  if (dirs === LEGACY_DIRS) verified = true;
  return false;
}

export const legacyHas = rel => LEGACY_DIRS.some(dir => existsSync(join(dir, rel)));
export function legacyFile(rel) {
  for (const dir of LEGACY_DIRS) if (existsSync(join(dir, rel))) return `${dir}/${rel}`;
  throw new Error(`Legacy oracle has no ${rel}: add its 00018f7 blob to scripts/fixtures/rbl-oracle-00018f7 (SOURCE.json)`);
}
