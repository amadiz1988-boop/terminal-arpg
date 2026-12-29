# G8L-211 Native → Web notify wire protocol (TCP hub, v1)

Decision (2026-10-15 23:39, 專案管家): first stage is a local TCP connection; Native (map-server) is the
subscription hub. Web client code: `ops/ro-stack/pa-notify-relay.mjs` (`TcpHubTransport`). The transport is an
interface (`start/stop/subscribe/unsubscribe/requestSnapshot/onEvent/onState/onTaken/onReject`) so Redis can replace TCP later;
`PaNotifyRelay` (sequence facts only: epoch/seq, gone, 64-entry ring; no field values) does not depend on TCP. The web
server's own consumer copy of the pushed fields is `pa-live-projection.mjs` (`broker.live`), used only by its handlers.

## Connection

- Web node opens one TCP connection to `PA_NOTIFY_HOST` (default `127.0.0.1`) : `PERSISTENT_AGENT_EVENT_PORT`.
  Hub listens on loopback only. No port env on Web = relay absent (feature unavailable). The hub may serve several
  web nodes at once, one TCP connection each; the single-connection rule below spans them.
- Opened lazily on the first subscription (a character with a live SSE viewer) and only when the rollout flag
  `delta` is on. Closed when the last subscription goes. Reconnect: exponential backoff 500 ms → 30 s with
  jitter (half to full of the ceiling), forgotten (back to 500 ms) only when the connection that ended had stayed up for
  `stableMs` = 10 s (judged when it ends, no timer; G8L-211 P0 F166), so a hub that accepts and drops the node again is not retried at the
  first step forever; the re-SUBs of a (re)connect go out through a window ("SUB window" below); first connect sends `SUB`; after a confirmed full/gone, reconnect sends `RESUME <cid> <token> <seq>` for every
  character it still holds (see "One active web connection per character").
- UTF-8, one message per line, terminator `\n` (`\r\n` tolerated by the client). Max line 64 KiB.

## Client → hub (Web sends)

| Line | Meaning |
| --- | --- |
| `SUB <cid> <token>` | Subscribe to character `cid` (decimal char_id) **and take it over**: `token` becomes the holder (see below). **The hub MUST answer with a `full` event for `cid` (reason `"sub"`) if the character is resident**, so first subscription self-syncs. Same token again = idempotent. |
| `RESUME <cid> <token> <last-seq>` | Re-claim `cid` with a token the node already used (reconnect, phone screen back on, hub reconnect). If nobody holds `cid`, or `token` is the holder: same as `SUB` (holder = `token`, answered with a `full`). If another token holds it: the hub does **not** change the holder and answers the requester's connection with `TAKEN <cid> <token>`. |
| `UNSUB <cid> <token>` | Release `cid` **only if `token` is still the holder** (a late UNSUB from a taken-over connection must not release the new holder). No reply. |
| `VIEW <cid> <token> <0\|1>` | G8L-211 怪物成群：the owner's page went to the background (`0`) or is back in front (`1`). No reply. Sent only when `POST /api/web-presence` changes the viewer's hidden state (and with the SUB of a page that is hidden at that moment); Native ignores it unless (this node, token) owns the cid, and starts every new owner in front. An older Native ignores the verb. |
| `CMD <cid> [<commandId>]` | Command pickup hint (decimal cid 1..4294967295; `commandId` in the token grammar below, only checked and traced by Native, never used as content; an id outside the grammar is sent as `CMD <cid>`). No reply. G8L-211 PK-N1: the only command wake (the UDP `PA_WAKE_V1`, `PERSISTENT_AGENT_CMD_HINT` and `WAKE_MODE` are retired). Web sends it only after its `INSERT` settled: a fresh row, a resend (`ROW_COUNT 0`) once the admission read shows the row is this request's or that read failed, and an INSERT failure that may have stored the row; never for a pool queue-full or a 409. Not connected = held (one line per cid, ≤4096, counted `hintsUnsent`) and a connection is opened for it even with no viewer (Native no longer polls the queue); the held lines are sent on connect and a viewer-less connection then closes; more cids than the bound reconnect once instead so the hub's accept sweep reads the rows. Under backpressure it waits in pending under `CMD:<cid>` (latest wins, never replaces the cid's SUB/UNSUB); pending overflow resets the connection. DB rows stay authoritative; Native's atomic claim keeps execution exactly once. |
| `AUTH <cid>` | Operator line (PK-N1): the cid's `persistent_agent_state` row was changed outside Native; Native re-reads its authority once. No reply. Sent by `node scripts/pa-hub-notify.mjs AUTH <cid>`. |
| `POLICY` | Operator line (PK-N1): `persistent_agent_rollout_policy` / `rollout_allowlist` were changed by hand; Native re-reads authority for every resident (batched). No reply. Sent by `node scripts/pa-hub-notify.mjs POLICY`. |
| `PING` | Heartbeat, sent every 5 s while the connection is up. Any upstream line counts as activity; the hub removes every ownership of a node after 15 s of upstream silence. Answered with `PONG`. |
| `SNAP <cid>` | Request a `full` event for `cid` (reason `"snap"`). Web sends it on a gap or an epoch change (never from the safety net); rate limited to one per character per second. Hub should debounce (DESIGN: 200 ms per character). |

`<token>` is `[A-Za-z0-9._:-]{1,64}`, a random per-connection session id generated by the browser (not a credential). A line
without a token (`SUB <cid>`, `UNSUB <cid>`) is the pre-takeover form: no holder bookkeeping, treat it as a plain
subscription. Unknown lines are ignored by the hub. Subscribing to a non-resident character is answered with a terminal `gone`. A fresh page always sends SUB; only a full/gone received after that token's SUB has been written to the socket confirms ownership. A queued SUB is still fresh across disconnects. Browser page-interest restarts preserve the known lastEventId and lastCid so RESUME carries the known last-seq. Merely opening a socket does not confirm ownership. RESUME is the user-ruled recovery extension; the Native implementation was not exercised in this Web-only run.

## Hub → client

Plain JSON lines carry full/delta/gone events (DESIGN TCP contract). `TAKEN <cid> <token>` is the takeover notice, `REJECT <cid> <token>` reports admission capacity and `PONG` answers PING. The retired PA_EVT_V1 prefix is not accepted; Native emits raw JSON. REJECT makes the relay forget the character and tell the browser once (`reject` frame with `retryMs` 5000..10000, jittered); the relay does not retry, the broker ends that stream and the page reconnects through its gated backoff (retryMs is the floor). It never establishes RESUME.

```
{"v":1,"t":"delta","cid":150119,"aid":2000102,"epoch":"8f3c","seq":1201,"ts":1792068036976,"u":"imm","r":"SUPPLY_MODE_ENTER","f":{"phase":"SUPPLY","cycles":{"supply":8}}}
TAKEN 150119 3f2a9c1e-77b0-4d52-9a0e-5b1c6d0e8a11
```

| Key | Type | Notes |
| --- | --- | --- |
| `v` | 1 | Required. |
| `t` | `"full"` \| `"delta"` \| `"gone"` | `gone`: the character left this map-server (logout, left the map, provider cannot read it); it uses one `seq` and `f` may be absent. `r` tells the cause: `NOT_RESIDENT` (not loaded yet / map-server restarting) or `FORGET` (logged out). Logout is `gone NOT_RESIDENT`, the closing delta `r=RELEASED` (`f.resident:false`) as the next seq, then `gone FORGET`. `full`: `f` is the complete hot-field set (replaces the mirror). `delta`: `f` has only changed fields. |
| `cid` | int | Required; must be subscribed. |
| `aid` | int | Account id (optional on this node; reserved for account matching). |
| `epoch` | string | Per map-server run (`runtime_instance_id`). Changes on restart. |
| `seq` | int | Per character, +1 per sent event, resets with a new epoch. **Every full, delta and gone consumes a seq** and is followed by `seq+1`. |
| `ts` | ms | Native send time, for latency measurement. |
| `u` | `imm` \| `co` | Urgency (informational). |
| `r` | string | Reason (e.g. `SUPPLY_MODE_ENTER`, `MAP`, `sub`, `snap`). |
| `f` | object | Fields per DESIGN §3.1: `phase mode owner own rstate rev resident map x y hp[cur,max] sp[cur,max] zeny weight[cur,max] slots[cur,max] supply{item,amount,required,reason} cycles{supply,death} dead respawning inv{gen,d[]}`, plus `stats` and `equip` (see "Delta fields the client applies"). Inventory `d` merges by slot `i`; `n=0` removes the slot. Other objects merge one level; arrays and scalars replace. |

### Endless potions (SIGHT group)

`f.potion = {price:[brave,red,blue],until:[brave,blue],red}` or `null` while Native's `potion` switch is off (the page then shows the old potion rows). `price` is what the next one costs at the current base level, `until` the epoch seconds until which the paid half hour lasts (0 = none), `red` the per cent left in the bottle (steps of 5). In the full (or the delta right after it, as `eye`) and whenever one of them changes.

### Current standby reason (PHASE group)

`f.standbyReason` is a reason-code string or `null`, owned by Native's current in-memory standby state. Every full and PHASE-group change carries it; Native clears it to `null` when leaving standby. The Web maps it through the existing single player-text table (`standby-reason-text.mjs` / `StateDelta.knownReasonText`) into the automation notice. Unknown codes are not shown. A full or PHASE without the field (older Native) clears the current reason; an unrelated delta without it preserves the value. Explicit `null` always clears it. No timestamp or `arv` history is needed: `arv` remains the last outcome, not current state. A held rejection notice from a hunt press retains precedence until the existing part1 release conditions are met. No new route, SSE event, timer, fetch or frame type.

### One active web connection per character (TAKEN)

A character has at most one active web connection; the newest tab/device takes over. Each SSE connection carries a
random session token. A web node sends `SUB <cid> <token>` when a new connection takes the character and
`RESUME <cid> <token> <last-seq>` when a connection comes back with its old token.

**Native must implement** (reference model: `FakeHub` in `scripts/g211-notify-fixtures.mjs`):

1. Keep `holder[cid] = {token, connection}`. `SUB <cid> T`: if `holder[cid]` exists with a token other than `T`, send
   `TAKEN <cid> <oldToken>` on **the connection that registered the old holder** (it can be another web node or the
   same connection; the web side ignores a TAKEN for a token it no longer has). Then `holder[cid] = {T, this connection}`
   and answer with a `full`.
2. `RESUME <cid> T`: holder absent or `T` ⇒ as `SUB`. Another holder ⇒ send `TAKEN <cid> T` to the requesting connection,
   holder unchanged, no `full`.
3. `UNSUB <cid> T`: release only if `holder[cid].token == T`.
4. When a web connection closes, release every `holder[cid]` it registered (no TAKEN to anybody).
5. Line format: `TAKEN <cid> <token>\n` (decimal cid, the exact token string).

Web behaviour on `TAKEN <cid> T`: the node closes every SSE connection of `cid` with token `T` after writing the SSE event
`taken` (below), drops its mirror/subscription for `cid` if `T` was the subscribed token (no UNSUB is sent), and remembers
`T` as taken for 30 minutes so a later reconnect with `T` is answered with `taken` again. The same-node case is decided
locally and immediately (newest connection wins; no hub round trip), also with the flag off or without a relay.
When the last viewer leaves or delta is disabled, the node immediately sends UNSUB and discards the channel. The last upstream subscription also closes TCP, PING and reconnect timers. An overlapping reconnect with the same token may replay the live ring; a reconnect after the last viewer left waits for a new full.

Web ordering rules (per character): `full` always accepted (older same-epoch `full` dropped); `delta` accepted only
when `seq == last+1` and same epoch; `seq <= last` is a duplicate (dropped); `seq > last+1` is a gap → `resync`
to viewers + `SNAP`; deltas are dropped until the next `full`; a `delta` with another epoch → channel reset + `SNAP`.
When the hub connection drops, every channel position becomes untrusted immediately (no replay, no safety-net judgement, viewers
retain their last data and lock) until the hub answers the re-sent `RESUME` with a `full`.
A same-epoch gone with seq <= applied seq is dropped. An effective gone is terminal even across gaps/epochs: send SSE gone, display offline, clear the ring and await a newer full without SNAP, legacy fallback or reconnect. The only delta forwarded and applied after gone is the logout closing delta (`r=RELEASED` or `f.resident:false`, same epoch, seq+1; the character stays offline); any other delta, gap or epoch waits for the full. Gone is not a disconnect: the browser keeps the stream, shows 待機中 and does not lock; a reconnect while gone and the hub is up gets the relay's copy of that terminal gone again (same id), which lifts the lock (the transport is back and Native is reachable). While the hub is down the copy is not replayed: like a resident character the browser stays locked (30 s rule) until the re-sent SUB is answered with a gone or a full.
HP coalescing (300 ms) is Native's job; Web applies every event it gets.

## Sight lane (`t:"sight"`, E0 / W-SIGHT-1 / W-SIGHT-2)

Web W-SIGHT-1 is transport-only; W-SIGHT-2 supplies the pure entity store and server-time playback core.
Native producer / `odin_eye` command / `eye` provider landed with Native #264; the browser listener and lifecycle landed with S11-A (`dashboard/odin-sight-link.mjs`); drawing (S11-B/C) is not implemented. The proposed Native CTR §6, event-row source citations and actual
four-table row specifications are mirrored in [sight-contract.md](sight-contract.md); generated Native contract
copies under docs/g211/native-contract/ are synchronized at the fixed Native SHA in their manifest.

諸神黃昏斷界: `POST .../ownership/commands {action:"odin_strike",commandId,viewerToken,tempo:"std"|"slow"|"short"}` (same admission as `odin_eye`: one INSERT, no
revision). The result arrives as `t:"command"` with `receipt.strike = {ms,land,power,total,ids,crit,hits,miss}`: `ms` after which the damage lands; per id of `ids` ten numbers in
`hits` (3 bytes each, big-endian, base64) and ten critical bits in `crit`; `miss` = bosses. State field `strike` = `{n,full}` (power), `null` = switched off. No new read, timer or frame.
Skip: `{action:"odin_strike_land",commandId,viewerToken,strikeId}`, `strikeId` = the `commandId` of that strike, asks Native to land its damage now. `receipt.strike = {landed}`: `true` = it
lands at once (the page shows the total and drops the monsters on that word; a list over 30 still dies in two passes a second apart), `false` = landed already or not this character's, nothing
changed. A page sends it only for a strike whose receipt has `land:1`; without it (an older Native), refused or lost: the damage lands after `ms` as ever. One INSERT, at most one a strike.

Native envelope: `{v:1,t:"sight",cid,aid,epoch,k,ts,ss}`. `k:"base"` starts with `ss:0`, `why:OPEN|MAP|REBASE|OWNER`,
`map,self`; following `k:"ev"` frames carry ordered `ev` arrays; `k:"end"` carries `why:CLOSE|OWNER|GONE`.
The proposed event vocabulary is `in,mv,stop,out,act,skl,hp,look,cast,cancel,use,gnd,unit,unitdel,opt,sc,fx,emo,rec,slide,misc,mvp,hat`,
including `in.lv`, each with server wall-clock `at` milliseconds. CTR §6.2 defines the final-packet mappings and
recipient filters; `unitdel` only supplies its unit ID and `sc.ms` is absent when the original packet has no duration.
Sight `ss` belongs to its owner/base lifecycle, never to state `seq`; it has no state replay or SNAP recovery.
Native must reset the eye flag on every owner change and require a fresh matching-owner command to open it.

For a subscribed character, the relay forwards v1 sight before any state full, during state resync, and after gone,
like the independent combat lane. It does not parse/validate `k`, `ss`, event rows or unknown payload extensions,
mutate the input, cache/replay frames, request snapshots or advance state epoch/seq. The internal wrapper adds
`type:"sight"` and uses the subscribed numeric `cid`, exactly like combat.

The existing broker writes `event: sight` on the same `/api/state-stream`, to that character's delta-enabled viewers
only. JSON data preserves the Native payload and adds `type:"sight",characterId:<cid>`; there is **no `id:` line**,
so sight never changes EventSource's state Last-Event-ID. No new route, subscription topic, timer, read or command
path is added. `send:sight` and relay `sight` are registered as live flows (F001, F002).

All sight frames share the existing inclusive 512 KiB per-viewer cap below: exact fit writes even if `write()` returns
false; subsequent fitting frames still write; drain does not resend sight. A frame one byte over closes only that
viewer, records the existing over-limit metric/log and releases the subscription if it was the last viewer.
These are Web transport guarantees; what Native produces is specified in [sight-contract.md](sight-contract.md).

## Web → browser (SSE `/api/state-stream`)

Query parameters of the new client: `delta=1` (opt-in), `token=<session token>`, `resume=1` (token already used by this
window), `lastEventId=<epoch>:<seq>` with `lastCid=<cid>` (a last id whose `lastCid` is not this character is ignored).
The Dashboard route requires `delta=1` and an available relay. Missing relay, either disabled flag, or an old client receives `state_sse_unavailable`; there is no legacy polling transport.

Events `full`, `delta`, `gone`, `resync`, `heartbeat`, `taken`, `reject` plus the legacy `state`. `id:` is `<epoch>:<seq>`.
Reconnect with `Last-Event-ID` header (native EventSource) or `?lastEventId=<epoch>:<seq>` (manual reopen):
same epoch and covered by the 64-entry ring → replay only; otherwise a `full`.
`full.data = {v,t:"full",cid,epoch,seq,ts,reason,f:<Native full>,state:<GET /api/state body>}`. Any `full` (map change,
teleport, respawn, reconnect) is an authoritative reset: the client restarts its ids at the full's `seq` and its hot
fields overwrite what was shown.
The bag is the one exception (G8L-211 P-MIRROR-INV, Native `inventory_feed` / `set_resync_handler`): Native puts `inv.d`
only in a fresh-baseline full (SUB, SNAP, epoch, after gone: `d:[]`, then the slot records as deltas). A map-change full
(r=MAP: warp, Fly Wing teleport, respawn) carries `inv{gen,n}` without `d`, meaning "slot set unchanged"; slots that did
change follow as deltas. The relay marks such a full `inStep` (same epoch, no full awaited: not after a gap, gone or hub loss);
the server's consumer projection then keeps its slots, exactly as the browser's client does with the full Native sent.
A viewer that attaches to an existing channel never gets a full put together by the web: the broker sends one `SNAP` and
forwards Native's answer (`d:[]`, then every slot as a delta) to every viewer of the character, so seq stays continuous.
A Native full is forwarded at once. Only the initial connect/resume read may contribute its body once; later Native fulls carry no cached API body (a transport drain sends nothing) and never start another API read. If Native has not supplied a full, the single initial body is held until it does. One deadline emits `degraded`, without retrying snapshots or reading API state. Full dispatch indexes viewers by character.
`heartbeat.data = {timestamp,epoch,seq}`; `epoch` and `seq` are left out while the viewer waits for a full (no spurious tail-gap). `taken.data = {v:1,cid}`: this connection lost the character; the server ends the
stream, the client closes its EventSource, stops reconnecting and polling, and shows the overlay 「已在其他視窗開啟」 with the
button 「在這裡繼續」, which opens a fresh connection (new token, no `resume`) and so takes the character over again. Logout or loss of the login clears the overlay and the session.
The account and global viewer limits are checked before any takeover: a request answered with 429 never takes the character from
the old window, and the opt-in viewers it would replace are not counted. The `taken` memory keeps at most 8 tokens per character
and 512 characters.
A connection that arrives with a taken token (`resume=1`, e.g. phone screen back on) gets one `taken` event and is ended;
a resume with a token nobody took over simply continues.

### Delta fields the client applies

Besides the DESIGN §3.1 list: `zeny`; `stats{str,agi,vit,int,dex,luk,points}` (merged one level; `points` = status points), and in the same object, applied when sent (Native does not send them yet):
`attack attackBonus def defBonus matk matkBonus mdef mdefBonus hit flee fleeBonus critical aspd` (the values of `clif_initialstatus`) and `strBonus … lukBonus`;
`inv{gen,d:[{i,id,n,rf,at,b,eq,c,o}]}` contains changed slots, with n=0 clearing a slot. Each slot object is the whole slot
(Native `item_json`, the only writer): i/id/n always; since Native #67 eq (worn position mask, struct item.equip) is always
sent (an older map omits it at 0); rf (refine), at (attribute, rAthena's broken flag), b (bound type), c (cards) and o only
when non-zero. Absent means 0 and a slot object replaces the whole slot, in the relay mirror and in the client.
`StateDelta.nativeSlot` (shared with the server read model, G8L-211 P-EQUIP) maps i/id/n to inventoryIndex/itemId/amount
and eq/rf/c to equipped/equipMask/refine/cardIds on every slot (eq absent or 0 is unequipped); the client keeps only the
catalog metadata of an unchanged item id at that index, preserves unchanged slots, and carries gen to
inventoryGeneration on every retained item. equipTarget is the catalog equip mask, else the worn mask (as `/api/state`). A full with `inv.d` replaces the slot set; one whose `inv` has no `d` keeps it (above). `equip` = `[[pos,nameid,refine],...]` (worn
items, max 16); `StateDelta.nativeEquipment` turns it into the `/api/state` `equipment` shape (replaces it), taking the
identity of the bag slot worn at exactly pos. Dashboard → browser frames (G8L-211 P-INVHYDRATE): a full or delta stays index information (Native's `i id n eq rf c o`). The
item facts `category name aegisName equipTarget slotCount equipLocations` (dashboard `inventoryItemFacts`, the `/api/state` row
rule) travel as `itemfacts` events `{v:1,t:'itemfacts',items:[{id,...facts}]}` (no seq, no id line, each ≤ 6 KB), written in the
same socket write ahead of the full/delta/replay frame that needs them and only for item ids that connection has not been sent
(per-connection record capped at 4096, oldest out; registered only once the write was made, so a connection cut off by the per-viewer
cap takes its record with it and the reconnect is sent every fact again). No single frame is over 16 KB (the socket high-water mark)
because of it, and a full is never re-sent by the relay station: a write that returns false is only "wait for drain" (see Per-viewer cap
below). The browser keeps facts by item id and gives them to
`nativeSlot` as the catalog of each slot; the relay mirror, replay ring and Native wire stay bare. A full and its bag deltas plus the
`itemfacts` events alone draw every bag category, like rAthena's inventory list on map entry. The 補給中 1.5 s minimum is purely a label: the data
of the next state (HP, zeny, ...) is applied immediately.

### Service hint: GACHA without a snapshot (P-GACHA-PUSH)

A `service` frame does not always carry a snapshot. For `serviceKind:"GACHA"` Native sends only a **hint** after it wrote a
changed gacha snapshot. The content itself comes as the `svcsnap` GACHA body, which the server projects and pushes to the page
("GACHA content" below); the page reads nothing for a hint:

```
{"v":1,"t":"service","cid":150119,"epoch":"8f3c","serviceKind":"GACHA","rev":57,"gen":12,"ts":1792068036976[,"lost":3]}
```

| Key | Notes |
| --- | --- |
| `serviceKind` | `"GACHA"`. Other kinds keep the pre-existing pass-through shape (command / state / snapshot). |
| `rev`, `gen`, `ts` | Non-negative integers: snapshot revision, inventory generation, Native send time. Informational; the page never applies them. |
| `lost` | Optional positive integer: hints Native dropped for back-pressure before this one. |

Rules: only the keys `v,t,cid,epoch,serviceKind,rev,gen,ts,lost` are accepted; anything else (a `snapshot`, a large field, a
non-integer) is dropped by the relay and counted in `dropped`. A hint needs a live trusted channel in the same epoch (not
`gone`, not waiting for a full), does not consume a `seq`, is never replayed, and is written only to the viewers of `cid`
(0 SQL). The browser receives it as `event: service`.

**GACHA content (server → page, `persistent-agent/gacha-push.mjs`).** For a character whose page has read `/api/gacha` the server sends
`{"type":"service","serviceKind":"GACHA","snapshot":<the /api/gacha answer>}` after every `svcsnap` GACHA, built by the same
`readGachaEntry` from the pushed body (0 SQL), and again on the first full of a re-opened stream while that full confirms the content in
hand. When no usable content is coming it sends `{"serviceKind":"GACHA","lost":true,"reason":...}` and the page reads `/api/gacha` once
(on the World Tree only; `LOST`, `MISMATCH`, `NOT_DELIVERED` = announced by a hint and not here within the relay's 5 s assembly
deadline, `RECONNECT`, `NO_CHANNEL` = a hub without SVC, `NOT_OPENED`). Both sides log the reason. `lost:true` is not the hint's
numeric `lost`.

**`gl:1` on a full (retired by P0 W-P0a).** The broker no longer drops a hint for a slow viewer: below the per-viewer cap every
frame is written, past it the viewer is closed (see "Per-viewer cap" below). So the server sends neither `gl:1` nor `cr:1` any more;
`service-push.mjs` still accepts `gl:1` (`onReenter({reason:"hint-lost"})`) and the command replay still accepts `cr:1`, for an
older server. A closed viewer's page reconnects, and `onReenter` fires for the first accepted full of a re-opened connection
(`reconnect`) and for a full of a new epoch (`epoch`); the first entry of a page does not count. Its command replay (C8) reads the
pending commands once on that first full after the open.

### Liveness

Hub side: the web node sends `PING` every 5 s while connected (unref'd timer, cleared with the socket) and tracks the time of
the last downlink data, `PONG` included. More than 15 s without any downlink destroys the socket; the normal backoff
reconnect then re-sends `RESUME` for every held character, and mirrors are untrusted in between (`hubState(false)`).
Metrics: transport `pings`, `silenceResets`.

A connection whose socket is gone, whose write throws, that is still waiting for drain after 30 s (`stalledClosed`, log
`STATE_SSE_STALLED cid= pending= ms=`), or whose next frame would pass the per-viewer cap (below) is closed by the server; the
character's subscription is released with it (last viewer sends UNSUB immediately). An accepted stream sets TCP keepalive
(15 s) and no-delay on its socket (X06). All data/heartbeat/fallback writes share false/drain handling. TCP false means the current command was accepted: subsequent commands wait in a bounded, coalescing queue until drain, or controlled reconnect on overflow.

### Per-viewer cap (P0 W-P0a, rules 7 and 10; replaces the I-60 drain recovery)
Like rAthena's `WFIFO_MAX` for its clients (src/common/socket.cpp: over the limit only that connection is set to eof), every viewer
has one byte cap, `maximumViewerBufferBytes` = 512 KiB of unsent bytes (`response.writableLength`, Node's buffer, not the kernel's):
- a frame that fits is written, in order, always: nothing is dropped, held or folded into a gap, whatever its kind (delta, full,
  combat, command, service, heartbeat). `response.write()` returning false only means "taken, wait for drain" (`viewer.stalledAt`,
  `metrics.stalled`): meanwhile no heartbeat and no avoidable read / patch; the `drain` flushes a viewer marked dirty meanwhile
  (one read it owed anyway) and re-sends nothing else;
- a frame that would take the unsent bytes past the cap is not written; that viewer alone is closed (`metrics.overLimitClosed`, log
  `STATE_SSE_OVER_LIMIT cid=<cid> pending=<bytes> frame=<bytes>`). The page's gated reconnect (dashboard/state-delta.js: backoff
  that a full no longer resets, at most 6 drops per unstable period, then the login page like the 30 s rule) gets one snapshot:
  a replay when the relay ring still covers its Last-Event-ID, else the connect full.
### REJECT and SUB window (G8L-211 P0 W-P0b, F167 / F166)

- `REJECT <cid> <token>` (Native's owner table is full): `PaNotifyRelay.handleReject` deletes the channel, `transport.drop(cid)`
  (no UNSUB: the hub never took the SUB), and emits `released` then `reject {cid, token, retryMs}`. No timer, no second SUB.
  The broker writes `event: reject` (`data.retryMs`) and closes that viewer (what an HTTP 503 + Retry-After would do; the SSE
  already answered 200). The page (app.js, service-push.mjs) closes its stream and reconnects with `retryMs` as the floor of
  createResubscriber; it counts as a drop (30 s rule, at most 6 drops per unstable period).
- SUB window: after a TCP (re)connect the relay queues every held character and has at most `subWindow` = 256 SUB lines sent but not
  answered. Any frame (full / delta / gone ...) or control line (REJECT / TAKEN) of a character releases its slot and sends the next
  queued one; there is no timer. A SUB made by a viewer while connected is sent at once and counts in the window. The existing 5 s
  PING ticker frees a slot whose SUB nobody answered for `silenceMs` (15 s), counted in `transport.metrics.subTimeouts` (normally 0).
  Transitional: once Native asks every exit for room (N-P0a) a one-shot SUB burst can no longer overflow and the window can go.

The relay station retries nothing and re-sends nothing itself (no drain full, no backoff timer, no `cr`/`gl` marks). The largest
connect burst (200 gear slots full + 64-delta ring + combat base and replay + item facts, about 192 KB) is kept below half the cap
(scripts/test-g211-viewer-limit.mjs T-X01-3), so one burst cannot start a close / reconnect loop. Worst case memory: 512 KiB per
stuck viewer until it is closed (at the cap or after 30 s waiting for drain). 0 SQL; no timer of its own (the stall check runs on
the existing heartbeat / change-check timers).

## Flags

| Flag | Where | Default | Effect |
| --- | --- | --- | --- |
| `delta` | `runtime/dashboard/state-sse-rollout.json` (read once at start; a change takes effect on `POST /api/internal/config-reload`, see below) | **`true` (r14d)** | Either `delta:false` or `enabled:false` closes existing streams and refuses new ones. No alternative transport or read is started. |
| `safetyNetMs` | same file | 5000 (always clamped 5000–10000) | Cadence of the log-only safety net (see below). |
| `odinEyeMaintenance` | same file | `false` | `true` = 奧丁之眼全服維護：每個 `heartbeat` 事件多帶 `eyeMaint:1`（打一次 `POST /api/internal/config-reload` 後，約 10 秒內到每個玩家），頁面把所有人的眼按鈕變「維護中」（眼收起、按了只跳「奧丁之眼維護中」、不送任何意圖）；改回 `false` 或刪掉欄位，下一個心跳起自動回正常。只有布林 `true` 才算開；檔案壞掉＝整條串流關（不會誤開維護）。 |
| `PERSISTENT_AGENT_EVENT_PORT` | Dashboard env | unset (no default port) | Hub TCP port; recommended **39112**. Unset = relay absent, `delta` has no effect. Must differ from `PERSISTENT_AGENT_WAKE_PORT` (UDP 39110) and `PERSISTENT_AGENT_RESULT_WAKE_PORT` (UDP 39111); 39110, 39111 and the configured wake ports are refused (`PA_NOTIFY_PORT_COLLISION` warning, relay stays absent). |
| `PA_NOTIFY_HOST` | Dashboard env | `127.0.0.1` | Hub host. |

**Reload (G8L-211 PK-W5, 12/16)**: the rollout files (`state-sse-rollout.json`, `combat-sse-rollout.json`), the rollout policy row (`persistent_agent_rollout_policy`, incl. `emergency_disabled`), the item index and the asset version table are read once when the Dashboard starts — no TTL re-read, no timer (rAthena reads its conf at boot and re-reads it only on `@reloadbattleconf`). After editing one of them, or after a deploy that changes `/ro/client/` or `/assets/` media without restarting the Dashboard, run on the server itself: `curl -X POST http://127.0.0.1:8788/api/internal/config-reload` (loopback only; tunnelled requests get 404). A restart also reloads everything. Until then a replaced media file is served correctly but is not pinned immutable.

`delta` defaults ON (r14d). A missing `state-sse-rollout.json` means enabled and delta on; only an explicit `"delta": false` turns push off, and an unreadable file turns the stream off (`enabled:false`).

Safety-net fingerprint (DB live status + farm-session Event Ledger vs mirror), delta mode only:
`phase|mode|owner|own|map|supply.item|supply.amount|hp|sp|zeny|weight|kills` (hp/sp/weight are the current half of `[cur,max]`;
NULL columns are `''` on both sides). A mirror lacking any original field is not judged, and neither is an untrusted mirror
(hub down, gap, no full yet). Missing Native kills is a field gap when the ledger count is known. A missing farm session is unknown.
The single query returns the fingerprint with live revision/update time and farm-session boundary/last-kill event IDs.
Each mismatched field gets a 2 s grace from its own last change. HP activity cannot renew phase grace. A persistent mismatch is logged once per overdue field signature; the signature and fingerprint are cleared when the character loses its last viewer.

Applying either disabled flag closes every current viewer; the hot file is observed on the safety cadence. Re-enabling admits a new connection.

### Safety net (r14d, USER 12:06)

G8L-211 r14e3: `full.f.kills` / `delta.f.kills` project directly to `state.kills` and the kills display, including an explicit zero on a new farm session. The count follows the existing latest farm-session Event Ledger boundaries (`FARM_SESSION_STARTED` through its first `FARM_SESSION_STOPPED`, inclusive). Native production emission remains #55 OPEN. Miss logs carry the compared `serverVersion` (null when unavailable) and `nativeVersion` (epoch/seq).

Every 5 s (`safetyNetMs`) the broker compares the DB fingerprint with the Native mirror for a **fixed-size slice** of the characters that have pushed viewers (`safetyBudget`, default 25 characters per tick, rotating cursor, so the cost per tick does not depend on the number of viewers; everyone is covered within ceil(n/25) rounds). Compare only, log only: a miss never sends a frame, snapshot request or reload to the screen. With nobody viewing, the timer is stopped and nothing runs. Each missed field is one stable JSON line:

```
{"event":"g211.safety_miss","code":"STATE_SSE_SAFETY_MISS","characterId":7,"field":"character.weight","serverValueHash":"<12 hex of sha256>","serverValue":"650","nativeValue":"700","detectedAt":"2026-10-16T04:00:09.000Z","epoch":"e1","seq":3,"serverVersion":{"revision":"42","updatedAt":"2026-10-16 04:00:00.000","farmStartId":"100","farmStopId":"","lastKillEventId":"107"},"nativeVersion":{"epoch":"e1","seq":3}}
```

`node scripts/g211-export-safety-misses.mjs <log...> [--format csv|json] [--out file]` turns logs into a miss list (character, field, time, hashes). Counters: `safetyMisses`, `safetyChecks`, `safetyCompared`.

## Metrics / logs

`relay.metrics`: `events gaps snapshots dropped resets` (+ `relay.reconnects`, transport `connects badLines`).
`broker.metrics`: `published replayed fulls frames taken takenRejected stalled stalledClosed overLimitClosed staleClosed safetyMisses safetyChecks safetyCompared staleReads staleWakeReads`. `broker.stats()` (loopback `GET /api/internal/state-sse-stats`) adds `viewers pushedViewers legacyViewers periodicReads`; `legacyViewers` should normally be 0 and `periodicReads` is always 0 (no timed reread exists).
Safety-net miss log line: one JSON object per field, see "Safety net" above.
Removal criterion (DESIGN §12.7): 7 days with `safetyMisses == 0` and ≥ 1,000 phase switches, then apply
`docs/g211/remove-fingerprint-path.patch`.

## Removed in r14d: every timed reread and the 30 s cold reload (USER 12:01 / 12:06 final)

The web shows **only what the server pushed** (plus the initial full on subscribe / resubscribe). Removed in one go (steps 6–8 merged into #211):

- the client's 5 s `/api/state` polling and its `restartStatePolling` fallback (only a stream watchdog timer is left; it never reads state, a silent stream becomes the lock overlay + resubscribe);
- the server's 5 s per-viewer full reread (also for legacy viewers) and the 30 s TRANSITIONAL cold-field reload with its `cold` SSE event, `coldFields`, `COLD_*` lists and client merge;
- `scripts/check-no-state-polling.mjs` now asserts **0 state polls, 0 TRANSITIONAL, 0 periodic server rereads** and fails if one is reintroduced.

**Accepted consequence:** fields Native does not push yet (level/exp, job, name, skill points, supply/grind settings, farm stats, combat stream, world/health, domain revisions, quest/mail panels, item details) do **not** update automatically until Native #55 pushes them. They refresh on subscribe / resubscribe (the initial Native full). **#211 deploys only after Native #55 is live.** The quest page, whose domain revision is not pushed, loads its full state once on entering the page (user-triggered, never on a timer).


r9 ruling kept: a stray `supplyCycle` / `questRuntime` can never come from a reload path any more, since there is none.

G8L-211 PK-W4 (W-S-08/09/10): there is no command-result read any more. A `PA_RESULT_V1/V2` wake is not wired to the state stream or the command push; the result is Native's `command` frame (forwarded under every `commandSource`) and the changed fields are Native's delta. `expectWake`, `consumeActionWake`, `wakeLoadLimit` and the V1 exception are gone.

The `patch` event (r14b: fields changed by a result-wake reread) is gone: PK-W4 removed the sender, and the page no longer listens for it.
A `/api/state-stream` request may carry `full=1`: the server then skips the replay shortcut
and answers with a Native full (a locked page resubscribing uses it).

`PA_RESULT_V2 <char_id>` / `PA_RESULT_V1` (see `docs/pa-command-wakeup-local.md`) no longer reach the state stream (G8L-211 PK-W4);
only the handler waits that still use `waitForCommandResult` listen to them.


## r14e2 read classification and Native #55 dependency

This section supersedes older descriptions of fingerprint reload, session validation,
metadata filling and timed command reconciliation above. There are zero scheduled
state rereads. `(a)` forwards Native bodies, `(b)` reads once for an explicit action
or connect/reconnect, `(c)` is the fixed-budget log-only safety net. Rendering,
transport keepalive, debounce of an explicit input and timeouts do not read state.

- Initial subscribe reads once. Native `full` forwards the mirror (a drain sends nothing); after that initial response they carry no API body and never reread. Missing full has one timeout and zero timer-driven snapshot retries.
- Session validation occurs at login, user requests and stream connect/reconnect.
  The safety timer does not check sessions. Explicit logout closes its streams.
- V1 and V2 result hints share the broker action budget. Repeated hints cannot poll until a projection appears. A newly enqueued command grants one new read.
- `/api/live-position` polling is deleted. So are events/social polling, automatic
  inventory metadata filling, mail/voice/diary/reset refresh timers, Admin refresh
  and rescue loops, command/status wait loops and service projection retry loops.
- The 200 ms combat producer no longer reads logs/status. Its interval only writes
  transport keepalive. Native gameplay pushes call `publish(characterId, frame)`.
- Background relocation discovery/reconcile, Direct Auto Farm, deferred farm restore
  and automation restoration no longer run from Dashboard timers or startup.
  Native must perform/notify these continuations before promotion.
- Commands keep their exact persisted ID. A single read can leave the result pending;
  there is no inferred success or automatic new command. A user Check Result reads
  again; a pushed terminal command can finish the original wait. A readback that
  trails the receipt remains unconfirmed until an explicit retry.

### Needs Native #55 (reserved, NOT a confirmed Native contract)

Auxiliary Native envelopes are reserved as `{v:1,t,cid,epoch,...}` on the existing
hub transport. They require a live, trusted channel in the same epoch and do not
advance the state full/delta sequence. Reconnect performs the initial authorized
read; auxiliary replay/deduplication must be finalized with #55.

| Reserved event | Required body / authority |
| --- | --- |
| `command` | `command` with commandId, charId, action, status, reasonCode, expectedRevision, resultingRevision, complete typed receipt. Must push terminal results including rejection. Browser waiters never fetch rows on a timer. |
| `social` | Ordered cursor, events, reset and capability changes for chat/system/emotion/party/guild/whisper; browser renders the body directly. |
| `gameplay` | Ordered cursor/lines plus combatFrame `{cursor,combatRevision,lines,combatDelta,live,timestamp}` for the existing combat SSE broker; never a DB-read hint. |
| `voice` | Cursor/events/reset/capability/rejections; `native:voice` delivers directly to the voice UI. Retention runs on explicit voice requests, not on a sweep timer. |
| `service` | (GACHA: a snapshot-less hint, see "Service hint: GACHA" above.) Character/service/command identity, authoritative controller + domain snapshot and revisions, exact inventory/storage generation and typed receipt for Kafra, merchant, refine, card synthesis, job change, World Tree, auction and gacha. `native:service` applies its `state` directly and delivers its `command` to waiting controllers. Emit the terminal command only with committed projections; controllers verify their one authorized readback and keep lagging data pending. |
| Standalone service pages | `service-push.mjs` opens the same state stream for auction/gacha, delivers command rows and mail/service snapshots, and reuses stream tokens, connection lock and visible-only resubscription. GACHA `snapshot` uses `/api/gacha` shape (source: `gacha-push.mjs`, "GACHA content" above) and optional `readback` uses the Kafra shape (no production source: Native's GACHA body has no storage). Auction/mail `snapshot` uses the complete auction raw projection. No page depends on a command bus without a live source. |
| `mail` | `{summary:{count,unread},snapshot}`; snapshot uses the complete `/api/auction/snapshot` shape. Summary updates both badges and snapshot updates the visible mail list directly, without a summary-triggered GET. Include recipient and sender changes from Web-side mail writes. |
| `diary` | `{diary}` using the `persistent-life/latest` response shape; directly replaces the character's diary view. |
| `reset` | `{info}` using `status-reset-info` shape, including stat/skill remainingSeconds; starts the local countdown, without a command-triggered refetch. Stats/skills also need full/delta coverage. |
| State full/delta coverage | Job/level/EXP/skill/reset cooldown, item metadata, ownership/live phase, relocation/return-to-hub arrival, quest/domain revisions, diary/mail summary. Missing fields wait for explicit reads; no timer fills them. |
| Native continuation | Relocation/deferred restore/direct-farm activation and restart recovery must execute under Native authority with terminal outcomes; Web background coordinators are disconnected. |

**Promotion remains blocked until Native #55 is live with validated contracts and
player-flow acceptance.** Reserved handlers and isolated Browser measurements do
not prove Native support or Production correctness. Hidden-tab deadline pause and
one foreground reconnect remain unchanged. Delta defaults ON. The one-action read budget removes V1 read amplification; simultaneous multi-character action reads still queue under the DB pool limit. This is separate from Native push latency.

Telemetry uploads also authenticate sessions: both browser telemetry queues now buffer locally and upload only on explicit input/navigation. The 5 s frame aggregation remains local and never performs a request.

### r14e4: inventory waits for the Native full

Initial connection, reconnect and a dropped stream put both bag lists into
「背包載入中」: old rows are hidden, item/equipment controls are inert and visibly
disabled, and open item/card dialogs close. Late renders, patches and deltas do
not end this wait. Only an accepted, successfully applied Native `full` containing
`f.inv.d` (including `[]`) or `state.inventory` renders the bag and enables actions.
A full without inventory can restore the connection lock while the bag remains
loading. The subscription requests `full=1`; it never fills the bag with a GET. The one entry hydrate
(`/api/state?view=lean` for the entry body's deferred domains) is not held back by this wait; repeated whole reads are.
During the wait, state reads and item-action calls are blocked at the Web API
entry; the identity/vitals-only `view=entry` bootstrap remains available.
The safety net remains log-only; session checks, disconnect deadlines and hidden
tab recovery rules are unchanged. Regression: `scripts/test-g211-snapback-r14e4.mjs`,
also included in `npm run test:g211-notify`. Production/live acceptance is not run.
