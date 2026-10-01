import fs from 'node:fs';
import assert from 'node:assert/strict';
const input = process.argv[2];
assert.ok(input, 'EXPLICIT_READONLY_CENSUS_REQUIRED');
const census = JSON.parse(fs.readFileSync(input, 'utf8').replace(/^\uFEFF/, ''));
assert.equal(census.kind, 'READ_ONLY_ALL_TEST_IDENTITY_CENSUS');
assert.equal(census.complete, true);
for (const key of ['dbMutation','playerMutation','registrationPost']) assert.equal(census[key], 0);
const options = census.rows.map(r => ({ accountId:r.accountId, charId:r.charId,
  disposition:'CANDIDATE_ONLY_NOT_ADMITTED', blockers:[
    ...(!r.isTest ? ['NOT_TEST'] : []), ...(r.groupId !== 0 ? ['GM'] : []),
    ...(!r.graduated ? ['ONBOARDING_UNFINISHED'] : []),
    ...(!r.loginCredentialAvailable ? ['CREDENTIAL_NOT_LOCATED_IN_REVIEWED_CANONICAL_FILES'] : []),
    'LIVE_AUTH_UNVERIFIED','G95_OWNER_ADMISSION_UNVERIFIED','EXACT_RESTORATION_UNVERIFIED',
  ] }));
console.log(JSON.stringify({kind:'OFFLINE_IDENTITY_QUALIFICATION_REVIEW',count:options.length,
  graduated:census.rows.filter(r=>r.graduated).length,eligible:0,
  reason:'No PC identity grant or verified restoration supplied; inventory never constitutes admission',options},null,2));
