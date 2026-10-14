import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
// Reviewed9f9 plus bounded pre-logout telemetry suspension; corrective dispatch authority; LF canonicalization only, no semantic masking.
// Previous G95 identity: f071d9df9f90b65d55a9d68a58feecc347be55751603f6580e2a99d55e129cc3.
// CI-824 2026-10-02 (user-authorised): character creation glass card, required
// first-job aspiration, submit lock, draft restore; character select empty slot,
// create entry and password-confirmed voluntary release (刪除角色 -> FREE_AGENT),
// limited to once per account; Google and Discord sign-in, OAuth re-authentication
// for 刪除角色 (requires both Google and Discord linked) and account-settings
// Google linking.
// G8L-108 integration: glass create without the first-job aspiration (PC: REMOVE_FIRST_JOB_INTENT_FROM_CHARACTER_CREATE),
// plus the user-requested whole-list hair picker with original-palette hair colours.
// G8L-102: accepted main 6726f3f8d774f3372cb09543c7651f49527e0888, including subsequent integrations.
export const G95_APP_SHA256 = '82890c6ec3657136ed8ec866a9af2c81ebc27abd2415ebdf2e2b98092170045d';
export function assertG95AppIdentity(source) {
  assert.equal(createHash('sha256').update(source.replaceAll('\r\n','\n')).digest('hex'), G95_APP_SHA256, 'UNAUTHORIZED_APP_IDENTITY');
}
