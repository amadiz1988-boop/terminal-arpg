# G8L-211 Native → Web notify wire protocol (TCP hub, v1)

Decision (2026-10-15 23:39, 專案管家): first stage is a local TCP connection; Native (map-server) is the
subscription hub. Web client code: `ops/ro-stack/pa-notify-relay.mjs` (`TcpHubTransport`). The transport is an
interface (`start/stop/subscribe/unsubscribe/requestSnapshot/onEvent/onState`) so Redis can replace TCP later;
`PaNotifyRelay` (mirror, epoch/seq, 64-entry ring) does not depend on TCP.

## Connection

- Web node opens one TCP connection to `PA_NOTIFY_HOST` (default `127.0.0.1`) : `PERSISTENT_AGENT_EVENT_PORT`.
  Hub listens on loopback only. No port env on Web = relay absent (feature unavailable).
- Opened lazily on the first subscription (a character with a live SSE viewer) and only when the rollout flag
  `delta` is on. Closed when the last subscription goes. Reconnect: exponential backoff 500 ms → 30 s with
  jitter (half to full of the ceiling); on every (re)connect the client re-sends `SUB` for all characters.
- UTF-8, one message per line, terminator `\n` (`\r\n` tolerated by the client). Max line 64 KiB.

## Client → hub (Web sends)

| Line | Meaning |
| --- | --- |
| `SUB <cid>` | Subscribe to character `cid` (decimal char_id). **The hub MUST answer with a `full` event for `cid` (reason `"sub"`) if the character is resident**, so reconnect and first subscription self-sync. Idempotent. |
| `UNSUB <cid>` | Stop events for `cid`. No reply. |
| `SNAP <cid>` | Request a `full` event for `cid` (reason `"snap"`). Web sends it on a gap, an epoch change, or a safety-net miss; rate limited to one per character per second. Hub should debounce (DESIGN: 200 ms per character). |

Unknown lines are ignored by the hub. Subscribing to a character that is not resident: no event (or a `full`
with `"resident":false`); Web falls back to the legacy `state` path after 1.5 s.

## Hub → client

Only one line type: `PA_EVT_V1 <json>` (prefix `PA_EVT_V1` + one space). Anything else is counted as a bad line and dropped.

```
PA_EVT_V1 {"v":1,"t":"delta","cid":150119,"aid":2000102,"epoch":"8f3c","seq":1201,"ts":1792068036976,"u":"imm","r":"SUPPLY_MODE_ENTER","f":{"phase":"SUPPLY","cycles":{"supply":8}}}
```

| Key | Type | Notes |
| --- | --- | --- |
| `v` | 1 | Required. |
| `t` | `"full"` \| `"delta"` | `full`: `f` is the complete hot-field set (replaces the mirror). `delta`: `f` has only changed fields. |
| `cid` | int | Required; must be subscribed. |
| `aid` | int | Account id (optional on this node; reserved for account matching). |
| `epoch` | string | Per map-server run (`runtime_instance_id`). Changes on restart. |
| `seq` | int | Per character, +1 per sent event, resets with a new epoch. **A `full` carries the current seq (it does not consume a new one)** and is followed by `seq+1`. |
| `ts` | ms | Native send time, for latency measurement. |
| `u` | `imm` \| `co` | Urgency (informational). |
| `r` | string | Reason (e.g. `SUPPLY_MODE_ENTER`, `MAP`, `sub`, `snap`). |
| `f` | object | Fields per DESIGN §3.1: `phase mode owner own rstate rev resident map x y hp[cur,max] sp[cur,max] zeny weight[cur,max] slots[cur,max] supply{item,amount,required,reason} cycles{supply,death} dead respawning inv{gen,d[]}`. Objects (`supply`, `cycles`, `inv`) merge one level; arrays and scalars replace. |

Web ordering rules (per character): `full` always accepted (older same-epoch `full` dropped); `delta` accepted only
when `seq == last+1` and same epoch; `seq <= last` is a duplicate (dropped); `seq > last+1` is a gap → `resync`
to viewers + `SNAP`; deltas are dropped until the next `full`; a `delta` with another epoch → mirror reset + `SNAP`.
HP coalescing (300 ms) is Native's job; Web applies every event it gets.

## Web → browser (SSE `/api/state-stream`, rollout `delta: true`)

Events `full`, `delta`, `resync`, `heartbeat` plus the legacy `state`. `id:` is `<epoch>:<seq>`.
Reconnect with `Last-Event-ID` header (native EventSource) or `?lastEventId=<epoch>:<seq>` (manual reopen):
same epoch and covered by the 64-entry ring → replay only; otherwise a `full`.
`full.data = {v,t:"full",cid,epoch,seq,ts,reason,f:<mirror>,state:<GET /api/state body>}`.
`heartbeat.data = {timestamp,epoch,seq}`. At most 4 streams per character (and per account); the oldest is closed.

## Flags

| Flag | Where | Default | Effect |
| --- | --- | --- | --- |
| `delta` | `runtime/dashboard/state-sse-rollout.json` (hot, 1 s cache) | `false` | `false`: existing fingerprint path exactly as before; relay never connects. |
| `safetyNetMs` | same file | 500 (delta off) / 5000 (delta on, clamped 5000–10000) | Fingerprint compare cadence and reload cadence for pushed viewers. |
| `PERSISTENT_AGENT_EVENT_PORT` | Dashboard env | unset (no default port) | Hub TCP port; recommended **39112**. Unset = relay absent, `delta` has no effect. Must differ from `PERSISTENT_AGENT_WAKE_PORT` (UDP 39110) and `PERSISTENT_AGENT_RESULT_WAKE_PORT` (UDP 39111); 39110, 39111 and the configured wake ports are refused (`PA_NOTIFY_PORT_COLLISION` warning, relay stays absent). |
| `PA_NOTIFY_HOST` | Dashboard env | `127.0.0.1` | Hub host. |

`delta` defaults off independently of `enabled`: production has no `state-sse-rollout.json`, so `enabled` defaults on while `delta` stays `false`
(a missing or unreadable file never turns `delta` on).

Safety-net fingerprint (DB `persistent_agent_live_status` vs mirror): `phase|mode|owner|own|map|supply.item|supply.amount|hp|sp|zeny|weight`
(hp/sp/weight are the current half of `[cur,max]`). A mirror lacking any of them is not judged.

Flipping `delta` off moves pushed viewers back to the fingerprint path immediately; flipping it on applies to new connections.

## Metrics / logs

`relay.metrics`: `events gaps snapshots dropped resets` (+ `relay.reconnects`, transport `connects badLines`).
`broker.metrics`: `published replayed fulls frames evicted congested droppedWrites safetyMisses`.
Safety-net miss log line: `STATE_SSE_SAFETY_MISS {"characterId":..,"epoch":..,"seq":..,"db":"..","mirror":"..","misses":n}`.
Removal criterion (DESIGN §12.7): 7 days with `safetyMisses == 0` and ≥ 1,000 phase switches, then apply
`docs/g211/remove-fingerprint-path.patch`.
