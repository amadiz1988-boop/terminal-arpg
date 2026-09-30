# G8L-31 incident prototype 1.0.0

Research and reuse gate: `docs/project-control/unified-observability-incident-research.md` and `unified-observability-reuse-gate.json`.

Default command only prints the plan:

```powershell
node ops/server-reliability/incident-bundle.mjs
```

Explicit capture writes a fresh directory under `.local/observability/`. No existing directory is overwritten. Native/DB/game state and configuration are read-only. No scheduler, alerts, service installation, lease or recovery operation exists.

```powershell
node ops/server-reliability/incident-bundle.mjs --capture --name g8l31-my-incident
node ops/server-reliability/incident-bundle.mjs --capture --db-char 150105 --name g8l31-character-observation
node ops/server-reliability/incident-bundle.mjs --capture --input ops/server-reliability/incident-example.json --name g8l31-synthetic-example
node ops/server-reliability/incident-bundle.mjs --verify <bundle-directory> --manifest-hash <returned-sha256>
node --test ops/server-reliability/test-incident-bundle.mjs
```

`--db-char` reads one character only with the existing canonical SELECT transport and fixed SQL. It never issues gameplay commands. Four capped queries take at most the existing transport timeout per query. DB failure stops the remaining queries. Command payloads, event facts, account credentials and chat content are omitted. Database datetime values remain raw with explicit time interpretation gaps; they are not silently labelled UTC. The 50-command/100-event snapshots are incomplete windows and cannot prove receipt absence.

`incident-input.schema.json` defines the caller-supplied event, transition, observation and artifact envelope. Unknown root keys fail validation. Imported inputs must be LOCAL_SYNTHETIC or HISTORICAL_REPLAY. Collected host/process/HTTP/DB observations carry their own read-only evidence class. The top incident diagnosis derives only from imported explicit transitions, never by inventing a live failure from partial observations. Collector source dependency hashes remain separate from deployed product identity.

Artifacts support explicit JSON exports from PA/event/command/receipt/KRM/Browser/backup tools, plus bounded Native and Dashboard log files. JSON inputs are capped at 1 MiB; logs read the last 256 KiB and retain at most 200 lines with redaction/truncation markers. Large logs record an excerpt hash, not a fabricated whole-file hash. No directory discovery or raw dump/screenshot binary copying occurs. JSON references preserve separately collected dump/screenshot identity. Symlink inputs and output roots are rejected. All local outputs are sensitive diagnostic material; there is no upload operation.

Manifest records every payload hash and byte count; the manifest hash is returned outside the manifest to avoid self-reference. Partial capture has no completed manifest. Verification detects changed/missing/unlisted files. This proves integrity relative to the supplied manifest digest, not authenticity or gameplay success. A full bundle remains local and untracked.

Output: incident, timeline, health, host, processes/ports, HTTP, DB/PA/ledger, backup, source identity, optional artifacts, replay input and manifest. Health separates liveness, readiness and progress. Stale/missing data stays UNKNOWN. Imported restore receipts are REPORTED_PASS at most until independently verified. The prototype has no backup execution or restore operation.

`replay-input.json` can be fed back with `--input` for deterministic historical diagnosis. This is the G8L-31 evidence format, not the G8L-97 `ghost-island.test-replay.v1` format. A G8L-97 adapter/test spec remains pending its owner's admission; no direct executor compatibility or live replay PASS is claimed. Existing G8L-97 utilities are reused without modifying its executor. Root-cause analysis is also separate from earliest proven failure.

The first classifier handles explicit failure edges and fully evidenced missing receipts; it requires matching caller-declared IDs, clock domain and ordered event times. PID correlation additionally needs matching process start time. Incomplete queries, different identities, arrival-only times, simultaneous or incomparable failures return UNKNOWN with candidates. No attempt is made to reconstruct absent Native trace coverage.

Continuous triggers, data-driven alert thresholds, durable dedup/cooldown/escalation, performance trends, install plans and recovery admission are later work. The current alert output only groups exact failure fingerprints and sends zero notifications. Event IDs differing across polls are deliberately not asserted to share a root cause.

Rollback: stop invoking the source prototype; no Production configuration changes exist to undo. Keep diagnostic artifacts until reviewed retention policy exists. Third-party installation requires exact version/hash/license, resource measurement, ports, ACLs, single-owner migration and rollback approval.
