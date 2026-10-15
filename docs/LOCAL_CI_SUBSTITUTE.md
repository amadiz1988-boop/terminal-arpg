# Local CI substitute procedure (G8L-190)

Use only when GitHub Actions minutes are unavailable or deliberately saved. It mirrors the
`test` job in `.github/workflows/ci.yml`; it does not replace the required check on GitHub.

## CI change gate

`ci.yml` always runs the single `test` job, so the required check never stays Pending.
`scripts/ci-change-classifier.mjs` diffs the PR base against the merge checkout:

- `docs`: every changed file is `*.md` under `docs/`, excluding `docs/project-control/`,
  `docs/control/` and any `AGENTS.md`. Only the structure budget runs.
- `full`: everything else — code, workflow, `package.json`/`package-lock.json`, policy files,
  unknown paths, empty diff, push to main, or a diff that fails / reaches the file limit.

## Procedure

1. Record the exact head: `git rev-parse <head>` (full 40-char SHA).
2. Create a fresh detached worktree at that SHA (one per run; ask before adding worktrees):
   `git worktree add --detach <run-dir>/wt <sha>`. Link or reuse the existing `node_modules`;
   do not `npm ci` unless dependencies are the thing under test.
3. Run each `ci.yml` step as its own command, writing a separate log per step
   (`01-player-tooling.log`, `02-gacha.log`, `03-krm.log`, `04-structure-budget.log`,
   `05-scenario-runner.log`) using the exact commands from the workflow, plus
   `node --test scripts/test-ci-change-classifier.mjs`. Record exit code and pass/fail counts.
4. Hash every log and the head SHA record: `Get-FileHash -Algorithm SHA256 <log>`.
5. Report: head SHA, commands, exit codes, counts, SHA-256 table, and the NOT_RUNNABLE_LOCAL list.
6. Remove the worktree after the run and any processes you started.

## NOT_RUNNABLE_LOCAL

Items that cannot be substituted locally and must be stated as not run:

- GitHub-hosted `ubuntu-latest` runner behaviour (Linux-only path, Node 22 from `setup-node`).
- `actions/checkout` merge-ref, `setup-node` npm cache and `npm ci` from a clean install.
- Tests skipped on Linux by name that need Windows/PowerShell/Chrome (see the KRM step comment).
- The PR-event classifier path using `github.event.pull_request.base.sha` (local runs pass `--base`).
