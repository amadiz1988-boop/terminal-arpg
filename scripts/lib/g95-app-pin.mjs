import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
// Reviewed9f9 plus bounded pre-logout telemetry suspension; corrective dispatch authority; LF canonicalization only, no semantic masking.
// Previous G95 identity: f071d9df9f90b65d55a9d68a58feecc347be55751603f6580e2a99d55e129cc3.
// CI-824 2026-10-02 (user-authorised): character creation glass card, required
// first-job aspiration, submit lock, draft restore; character select empty slot,
// create entry and password-confirmed voluntary release (刪除角色 -> FREE_AGENT),
// limited to once per account.
export const G95_APP_SHA256 = 'f4b99efdcb9356a46c6406a0b7f42fd4476d5076e803700db28d0874073d9abc';
export function assertG95AppIdentity(source) {
  assert.equal(createHash('sha256').update(source.replaceAll('\r\n','\n')).digest('hex'), G95_APP_SHA256, 'UNAUTHORIZED_APP_IDENTITY');
}
