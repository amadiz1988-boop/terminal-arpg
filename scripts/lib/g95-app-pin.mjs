import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
// Reviewed9f9 plus bounded pre-logout telemetry suspension; corrective dispatch authority; LF canonicalization only, no semantic masking.
// G8L-108 (PC: REMOVE_FIRST_JOB_INTENT_FROM_CHARACTER_CREATE): only the create payload targetJob field was removed.
export const G95_APP_SHA256 = 'e90e3b137068d3bee1c5849179503ddaeb962f6095adf2bd7b0f67e913a50f8d';
export function assertG95AppIdentity(source) {
  assert.equal(createHash('sha256').update(source.replaceAll('\r\n','\n')).digest('hex'), G95_APP_SHA256, 'UNAUTHORIZED_APP_IDENTITY');
}
