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
- `--out` must be a new folder outside the production directory. `after-run.ps1` refuses to overwrite an existing RESULT.json.
- `--skip-load` / `--skip-latency` run a single phase. `--skip-load --resume-load` resumes latency into the same `--out` (PID/URL/sample counts must match).
- Cleanup: Chromium and the local sampler are closed in `finally` and on Ctrl+C.

## Credentials (never committed, never printed)
- Read into memory only, from `RO_SECRETS_DIR` (default `C:\Users\Administrator\.ro-secrets`): `test-accounts-20261015.json` (`accounts[]`) and `test-player.env`.
- DB: `RO_RUNTIME_DIR` `secrets.json` (read-only) or `RO_DB_HOST/RO_DB_PORT/RO_DB_USER/RO_DB_PASSWORD/RO_DB_NAME`. DB access is SELECT-only.
- Scenario GM commands: `RO_LOCAL_ADMIN_TOKEN` in env.

## Test characters it needs
- Only `web_account_flags.is_test=1` accounts. Character **150075 is forbidden**. Every target is rechecked (`assertTest`) before any command.
- `roster.json` is the fixed character list (labels plus account/char IDs, no secrets). Use the **same roster and the same `scenario.mjs`** for before and after; their SHA256 is recorded in RESULT.
- Many-viewer levels need that many **distinct** characters (10 for 10 viewers, 41 for 41), one viewer window each. A character only holds one live connection, so a second window takes over the first.
- Missing characters: create them with `provision.mjs` through the normal web registration and character-creation flow (is_test=1, never hand-written into the DB), after authorization.
- The scenario (HP/SP/phase changes) needs a **GM fixture window**: the test-only fixture commands must be explicitly authorized and switched on (max 30 min, START/RESULT clog entries, confirm 503 after closing). `fixture-probe.mjs` checks this. `after-run.ps1` never enables it and stops if it returns 503. Don't overlap with other measurement runs.