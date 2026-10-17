# g211-latency: DB-change -> screen latency tool (G8L-211)

Reuse this tool for every before/after latency measurement. Don't rebuild it.

## What it measures
- **End-to-end latency**: from the moment the server/DB state changes (an HP drop in a fight, AFK -> supply -> standby, phase change) to the first visible DOM change on the dashboard screen. It does not measure request round trips.
- **Two widths**: 390 px (phone) and 1280 px (desktop).
- **Viewer load**: 0, 1 and many viewers (10 and 41), always **one viewer per distinct character**. It records CPU avg/p95/max, working/private MiB, req/s per viewer and in total, bytes/s, SSE/WS counts and the frequency of each path.
- **Stats**: p50 / p95 / max per width and load level. Unmatched samples and an insufficient sample count are reported as `UNKNOWN`, never guessed.
- Output: `RESULT.json` (machine readable), `RESULT.md` (tables), raw samples, and `screenshot-1280.png` / `screenshot-390.png`. Screenshots are taken only when the game is visible and the password form is hidden.

## How to run (PowerShell, on the prod PC)
```powershell
Set-Location tools\g211-latency
npm install
npx playwright install chromium
node verify-accounts.mjs                      # read-only: which accounts are is_test=1
# single-viewer baseline + 0/1/10 load
node measure.mjs --pid <dashboard PID> --base http://127.0.0.1:8788 --levels 0,1,10 --duration 60 --warmup 10 --latency-seconds 150 --widths 1280,390 --out <local-output-dir>
# multi-character roster run (0/1/10/41) with the scripted scenario; same roster/scenario for before and after
.\after-run.ps1 -PID <dashboard PID> -URL http://127.0.0.1:8788 -OutDir <new local-output-dir>
node recompute-latency.mjs <out>; node refresh-report.mjs <out>   # re-derive the report
```
- **All output and local state go under `E:codex-task-data<task>`** (default `E:codex-task-datag211-latencyun`), never into the worktree or the production directory. Delete large files after the run and keep only the report (AGENTS disk rules). `--out` must be a new folder outside the production directory. `after-run.ps1` refuses to overwrite an existing RESULT.json.
- `--skip-load` / `--skip-latency` run a single phase. `--skip-load --resume-load` resumes latency into the same `--out` (PID/URL/sample counts must match).
- Cleanup: Chromium and the local sampler are closed in `finally` and on Ctrl+C.

## Credentials (never committed, never printed)
- Read into memory only, from `RO_SECRETS_DIR` (default `C:\Users\Administrator\.ro-secrets`): `test-accounts-20261015.json` (`accounts[]`) and `test-player.env`.
- DB: `RO_RUNTIME_DIR` `secrets.json` (read-only) or `RO_DB_HOST/RO_DB_PORT/RO_DB_USER/RO_DB_PASSWORD/RO_DB_NAME`. DB access is SELECT-only.
- Scenario GM commands: `RO_LOCAL_ADMIN_TOKEN` in env.

## Test characters it needs
- Only `web_account_flags.is_test=1` accounts. Character **150075 is forbidden**. Every target is rechecked (`assertTest`) before any command.
- The roster is the fixed character list (labels plus account/char IDs, no secrets). It is **not in Git**: it is read from `E:codex-task-datag211-latencyoster.json` (override the folder with `G211_DATA_DIR`); the tool stops with `ROSTER_MISSING` if it is absent. Copy `roster.example.json` there and fill in real `is_test=1` IDs. Use the **same roster and the same `scenario.mjs`** for before and after; their SHA256 is recorded in RESULT.
- Many-viewer levels need that many **distinct** characters (10 for 10 viewers, 41 for 41), one viewer window each. A character only holds one live connection, so a second window takes over the first.
- Missing characters: create them with `provision.mjs` through the normal web registration and character-creation flow (is_test=1, never hand-written into the DB), after authorization.
- The scenario (HP/SP/phase changes) needs a **GM fixture window**: the test-only fixture commands must be explicitly authorized and switched on (max 30 min, START/RESULT clog entries, confirm 503 after closing). `fixture-probe.mjs` checks this. `after-run.ps1` never enables it and stops if it returns 503. Don't overlap with other measurement runs.
## Using it with the #222 push architecture
- Start point = DB: `persistent_agent_live_status` fields (HP/SP/runtime_phase) polled with SELECT only. End point = first visible DOM change (`#hpText`, `#spText`, `#status`, `#game`) seen by a real browser, so it works whatever transport the dashboard uses (SSE push, WS, polling). SSE/WS counts come from CDP, not from any hard-coded endpoint.
- **UNKNOWN (not yet confirmed by a real run):** after #222, is `persistent_agent_live_status.updated_at` still written immediately on every state change? If it is only pushed from memory, the start point will be late and the numbers too small. Confirm on the first real run; if it is not accurate, switch the start point to the Native `mt` field (see G211_ROBROWSER_SPEC.md).
- This tool has **not been run** since it was split out of PR #176; it was only syntax-checked (`node --check`).
- Successor of the early `g211-measure` tool (PR #196). Scenarios that need the GM fixture window need explicit authorization and a CONTROL_LOG entry; nothing here opens it automatically.
- Chromium is downloaded by `npx playwright install chromium` into the user cache, not into the repo; `node_modules/` is git-ignored — delete it after the run.
