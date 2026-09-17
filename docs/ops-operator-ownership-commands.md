# Ops Operator Ownership Commands

Status: `active` (WORKLINE_ID `P2A-OPERATOR-OWNERSHIP-RECOVERY`)

Authority: Ops Admin Console roadmap Phase 3 (safe actions) applied to PA
ownership recovery. This document records the mandatory pre-implementation
reuse gate and the canonical operator command path. It does not itself perform
ownership transitions; rAthena map-server remains the only authority.

## 1. Problem

PA ownership recovery for a `QUARANTINED` character requires the durable
ownership command queue (`release_agent` → `claim_agent` → `start_farm`).
The only enqueue surface was the player Dashboard
(`POST /api/ro/agents/{charId}/ownership/commands`), which is gated on an
end-user web session that owns the character. A privileged operator cannot use
it without impersonating a player account, which is forbidden.

## 2. Pre-implementation reuse gate

Inspection targets and findings:

| # | Target | Finding | Decision |
| --- | --- | --- | --- |
| 1 | Dashboard ownership endpoint (`dashboard.mjs`) | `queueOwnershipCommand` + durable command rows; requires `account.characterId === charId` | Inspected, not reusable cross-process without player session; its payload/hash semantics are mirrored exactly |
| 2 | `queueOwnershipCommand` | Same; canonical player enqueue | PORTABLE_LOGIC (semantics reused) |
| 3 | `persistent_agent_command` queue | Durable table consumed by map-server PA poller; no dashboard/account coupling at the row level | DIRECT_REUSE (the operator surface enqueues into it) |
| 4 | Ops/admin authentication | `ops/ro-stack/ops-agent/auth.mjs`: scrypt password record, HMAC session cookie, rate limiting, loopback-only server | DIRECT_REUSE |
| 5 | Ops-agent capabilities | `contracts.mjs` already declares `OpsCapability.CLAIM/RELEASE` and `OpsAction.CLAIM_AGENT/RELEASE_AGENT`; `START_FARM` added | ALREADY_EXISTS + minimal extension |
| 6 | Loopback-only endpoints | Ops agent binds `127.0.0.1:8790`; Dashboard `/api/internal/*` and `/api/admin/*` are loopback-only | DIRECT_REUSE (ops agent) |
| 7 | Secret management | `runtimeRoot/secrets.json` + `ops-agent/auth.json`; `probes.mjs` already reads them | DIRECT_REUSE |
| 8 | Operator CLI/scripts | No existing operator ownership CLI; ops-agent tests provide the module/test conventions | BUILD_NEW (CLI wrapper only) |
| 9 | OpenKore/PA recovery tooling | Map-server already supports `QUARANTINED → RELEASING_AGENT → OPENKORE` in `persistent_agent_state_begin_release` / `process_release` | DIRECT_REUSE (no PA source change) |
| 10 | Audit/provenance | `contracts.mjs` `AuditRecord` + `createFileAuditWriter` (`audit.jsonl`) | DIRECT_REUSE |

`PRE_IMPLEMENTATION_REUSE_GATE = PASS`.
`REUSE_DECISION = DIRECT_REUSE` (ops-agent auth + audit + durable queue);
`BUILD_NEW (whyNotReuse)` only for the thin CLI wrapper and the
`START_FARM` enum value, because no operator-owned enqueue CLI existed.

## 3. Canonical operator path

```text
operator CLI (local)
  -> ops-agent service identity (auth.json credential record)
  -> createOwnershipControl(config)
  -> persistent_agent_command (QUEUED)
  -> map-server PA poller (same contract validation + revision CAS)
  -> persistent_agent_state transitions (server authority)
  -> AuditRecord (audit.jsonl)
```

The mechanism never writes `persistent_agent_state`, session tables, or
credentials. It enqueues the same durable command rows as the player
Dashboard, with the byte-identical `payload` and `payload_hash`.

## 4. Authorization and bounds

- `ops/ro-stack/ops-agent/ownership.mjs` — closed action allowlist:
  `release_agent`, `claim_agent`, `start_farm`.
- No arbitrary impersonation: the supplied AID must own the CID in the native
  `char` table, and must match the persisted `persistent_agent_state.account_id`
  when a row exists.
- `expectedRevision` is required and forwarded unchanged; stale revisions are
  rejected by the map-server CAS, never by this surface.
- Works for an explicitly supplied AID/CID only.

## 5. Authentication

- Direct (default): the operator process must read the canonical ops-agent
  credential record (`<runtimeRoot>/ops-agent/auth.json`). Possession of this
  local, file-permission-protected service secret is the operator identity.
  A player password, session or token is never used.
- Endpoint (`--endpoint`): the CLI mints an ops-agent HMAC session from the
  same credential record and calls the authenticated loopback API
  `POST /api/v1/ownership/commands` (`127.0.0.1:8790`).
- No hardcoded credential is introduced and nothing is committed to Git.

## 6. Usage

```text
node ops/ro-stack/ops-agent/operator-ownership.mjs \
  --operator <operator-id> \
  --project-root <terminal-arpg root> \
  --action release_agent --aid 2000099 --cid 150067 --revision 6

node ops/ro-stack/ops-agent/operator-ownership.mjs \
  --operator <operator-id> --project-root <terminal-arpg root> \
  --action claim_agent --aid 2000099 --cid 150067 --revision 8

node ops/ro-stack/ops-agent/operator-ownership.mjs \
  --operator <operator-id> --project-root <terminal-arpg root> \
  --action start_farm --aid 2000099 --cid 150067 --revision 10 \
  --map pay_dun00 --mob 1076 --loot --survival --death-recovery
```

Regression: `npm run test:ops-agent:ownership`
(`scripts/test-ops-agent-ownership.mjs`), which additionally proves the
`release_agent`/`claim_agent`/`start_farm` payload hashes are byte-identical to
accepted production commands.
