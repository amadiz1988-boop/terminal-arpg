# G8L-171 observed() failure diagnostics

The 2026-10-14 12:09 close rejected with `GACHA_CLOSURE_RUNTIME_DRIFT`.
Its process sample was not persisted. The original failing comparison and root
cause remain UNKNOWN; later passing samples do not establish the original cause.

Both precheck and in-lock close call `inspect()` then `observed()` with the same
process collector and predicates. Close supplies its executor lock token to
`noActors()`. The collector excludes its PowerShell PID, the Node executor PID
and up to 20 ancestors. Other Node/PowerShell/cmd processes only enter `actors`
when their command line matches a named deployment/lifecycle script. Descendants
are not excluded globally. `runtimeAdapter('snapshot')` uses `spawnSync`, so its
PowerShell caller has completed before SQL and the observation process sample.
No demonstrated root cause justifies changing these predicates in this PR.

The collector now returns every process with PID, parent PID, name, executable
path, CreationDate and command line, plus the original role partitions and the
exact exclusion list. Any `observed()` rejection writes a new file under
`.local/ro-stack/krm-closure-diagnostics/<transaction>/`. The file contains the
rejected sample, all four role counts/PIDs/CreationDates against their expected
values, native expected/actual identity, lock presence and completed observation
stages. A rejection before process sampling attempts one diagnostic sample; an
unavailable audit is explicitly recorded with null actual comparisons.

The existing `writeNew()` flushes before exclusive publication and refuses an
existing filename. Evidence stays outside the closed transaction file list.
The original error is rethrown with its evidence path. Passing prechecks remain
read-only. No payload, lease, transaction, pin or runtime lifecycle policy changes.

Validation uses `node --test ops/ro-stack/tests/test-krm-gacha-predispatch.mjs`:
each process predicate is rejected before and during the lock, preserving the
same sample and original evidence; collisions preserve existing bytes; native,
SQL, health and unavailable-audit failures also retain diagnostics.
