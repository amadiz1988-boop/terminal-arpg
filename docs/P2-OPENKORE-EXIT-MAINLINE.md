# P2-OPENKORE-EXIT-MAINLINE — routing + second-job CLOSED_TEST gate

## Routing metadata

```
WORKLINE_ID:     P2-OPENKORE-EXIT-MAINLINE
STATUS:          ACTIVE
ROLE:            OPENKORE_EXIT_MAINLINE (second-job CLOSED_TEST gate + reachability rebaseline)
ACTIVE_WORKTREE: .tmp-p2-openkore-exit-mainline-v1
ACTIVE_BRANCH:   feature/p2-openkore-exit-mainline-v1
BASE_HEAD:       c656db23a383cfde337339b2f402faf098114259  (integration/web-first-job-canonical-v1)
SOURCE_OF_TRUTH: terminal-arpg/docs/openkore-exit-source-of-truth.md
SEARCH_SCOPE:    ACTIVE_WORKTREE_ONLY
CROSS_WORKTREE_ALLOWED: NO
DO_NOT_SEARCH:   terminal-arpg shared dirty tree is READ_ONLY; do NOT use b6e5a6a as implementation base
```

## Product decision

`PUBLIC_SECOND_JOB_AUTOMATION = CLOSED_TEST`.

Second-job automation must not block OpenKore Exit. It is a product
availability gate, not source destruction: the P2I implementation is kept and
remains usable for authorized closed-test characters via the SERVER_AGENT path.

## Gate (server-side authority)

`ops/ro-stack/dashboard.mjs`:

- `isSecondJobClosedTestAuthorized(account)` — reuses existing authorization only:
  - `RO_ISOLATED_AUTOMATION_ALLOWLIST` (account)
  - `RO_ISOLATED_AUTOMATION_CID_ALLOWLIST` (character)
  - `web_account_flags.is_test = 1`
- `assertSecondJobClosedTestAuthorized(account)` — fails closed with
  `HTTP 403 {"error":"CLOSED_TEST_ONLY"}` **before** any
  `queueCharacterCommand`, `OpenKoreQuestBridge.dispatch`, `startWorker`,
  `.cmd` creation, `.result` wait or OpenKore controller activation.

Enforced at the canonical second-job (Quest Runtime adapter) routes only:

| Route | Classification |
| --- | --- |
| `POST /api/quest-runtime/career-target` | second-job (adapter: ASSASSIN/ROGUE/KNIGHT/CRUSADER) |
| `POST /api/quest-runtime/job-action`, `POST /api/assassin-quest/action` | second-job |
| `POST /api/quest-runtime/job-commit`, `POST /api/assassin-quest/commit` | second-job |
| `POST /api/quest-runtime/dispatch` | second-job |

Classification is semantic: every registered Quest Runtime job adapter is a
second-job adapter. The first-job / public native flow (`POST /api/job-change`
route/talk/resume, `POST /api/job-target`) does **not** use these adapters and
is intentionally **not** gated.

## Not done in this pass

- Public UI entrypoint hiding (UX only; server-side authorization is authority).
- Exhaustive 41-row production-reachability matrix classification.
- First-job Swordman/Ninja regression runs (require runtime; no deploy in this pass).

No production restart, no OpenKore binary deletion, no combined rollout.
