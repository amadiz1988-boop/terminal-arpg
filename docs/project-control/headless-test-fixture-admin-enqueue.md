# Headless test fixture Admin enqueue source

`TASK_ID = HEADLESS_TEST_SUPERUSER_ADMIN_ENQUEUE_CHECKPOINT_AFTER_SECURITY_V1`

`POST /api/admin/test-fixture/command` accepts the existing Cloudflare
Access protected Admin host or the existing loopback Admin token on a local
host. Its body contains `fixtureRole` (`TEST_SUPERUSER` or `TEST_PLAYER`),
`command`, optional `arguments`, and optional UUID `requestId`.
The request cannot supply a group, account or character ID, target ID, session
ID, SQL, or credential. The account and character come from
`canonical-test-fixtures.json` and are rechecked against `char` and
`web_account_flags.is_test=1` before enqueue.

The Admin route inserts `test_fixture_atcommand` into the existing
`persistent_agent_command` table with the current agent revision. The payload
has exactly the Native `8776ca57` required fields `adminSessionId`,
`actorAccountId`, `actorCharId`, `command`, and optional `arguments`. For
each admitted command, Web creates a short lived, server generated Native
authorization row in `web_admin_sessions`; this ID is not a Browser credential
or a Player Web session. Native checks the row before execution. The Player ownership
action set does not include this action. A Support Session is rejected before
Admin routing. `GET /api/admin/test-fixture/command/:requestId?fixtureRole=...`
reads the existing command result and Native rollout event without returning
the Admin session ID.

Web admission grants queue access only. The Native adapter requires a resident
test character and evaluates the real `sd->group` through rAthena
`is_atcommand(..., type=1)`. Both canonical fixture roles reach that seam.
Native transport safety rejects targeted and global destructive commands.
The current Web source defaults `RO_TEST_FIXTURE_COMMANDS_ENABLED` to off;
enable it only with the controlled combined acceptance bundle.

Source evidence: `scripts/test-test-fixture-command.mjs`,
`scripts/test-recovered-public-admin-boundary.mjs`, and the exact Native
command contract. Source tests do not prove a live group 99
allow, group 0 deny, or a persisted Production audit result.

Future live bundle requires the Web/Admin enqueue checkpoint, Native adapter
`8776ca57`, and Life/Economy isolation `cb1dd250`. Gate it on the current
Admin data exposure security fix, then perform one controlled canonical deploy
and verify the two group outcomes, representative `warp`/`heal`/`item`, fixture
preparation, normal Test Player gameplay, audit, Life/Economy exclusion, and
no non-test mutation. Do not deploy Web alone with the fixture switch enabled.
