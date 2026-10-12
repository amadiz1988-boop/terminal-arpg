# G8L42 World Tree Web integration

Authority: user-approved `CI824_WORLD_TREE_INTEGRATION_RECOVERY_V1`, source integration on Web `909bda7856ffbe87da5314a9ef549923b61f5cc7` and Native `8629a2462aec3effd3a63997d6dd00322975149d`, using isolated Hub source package `818ad174234c8264499ac3fd1a1cd565fc05da97`.

## Entry contract

- Web submits one high-level `service_enter` intent. Its payload contains only action, commandId, expectedRevision and serviceKind. NPC, map and coordinates remain Native/rAthena authority.
- Fresh character-bound Native position is a presentation hint. Only a validated Native receipt with `entryMode:SAME_MAP`, `originMap:g8l_hub`, target map `g8l_hub`, a non-teleport travel mode and fresh service-ready readback permits mounting without a film.
- Cross-map entry requires complete Heimdall playback and authoritative arrival/readiness. A stale local hint cannot waive the film. Pending cross-map entries retain the playback obligation across reload.
- Existing single-flight, command-ID persistence, admission throttles, ambiguous transport reconciliation, stale-readback checks and Farm DOM isolation remain active.
- Closing a ready service clears its settled entry intent, displays a closed state and leaves the character in place. Reopening requests fresh authority. Closing never sends a farm, return or cancellation command.

## Native projection seams

- Merchant catalog retains Native item, price and exact NPC identity. Optional `displayName` is bound to the existing frozen title tag.
- Hub Refine catalog must publish `services:[{npcName:'G8L_HubRefine',targetMap:'g8l_hub',displayName:'Sindri and Brok'}]`. Missing or foreign descriptors cannot produce a Hub service-ready match. Refine rules, options, risk and outcomes remain Native authority.
- Hub storage snapshot must publish `service:{map:'g8l_hub',npc:'#G8L_HubStorage',storageMenuIndex:1}`. Web does not create this descriptor from the map name. Existing revision, inventory generation and dual readback checks still apply.
- `g8l_hub` displays as `伊格德拉希爾(世界樹)`. No CSS, art, media bytes, service layout or Farm/Task IA changed.

## Reference reuse and scope

Reuse the existing Hub package reuse gate (`tools/shared-service-hub/reuse-gate.json` in Native), current rAthena transaction primitives and the existing OpenKore supply reference. Classification: ADAPT for entry/projection; REUSE for transactions, Heimdall, frozen UI and admission protections. The explicit G8L42 product decision supersedes legacy town selection for normal service entry. No new town heuristic or OpenKore runtime is introduced.

CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS: high-level intent and server-owned execution remain reusable without a second runtime.

## Verification boundary

186 Web source/regression tests pass across Hub entry, service-ready/context, anti-abuse, Merchant, Refine/risk, Kafra and factual Combat Log suites. Frozen visual source guards compare against accepted source while allowing only the map label and Merchant display-name data binding.

Desktop 1440x900 and mobile 390x844 isolated Browser observations exercise all three frozen service surfaces, cross-map full playback, same-Hub switching without a second film, Farm isolation and normal close. `WORLD_TREE_FIXTURE=1` is explicitly synthetic and connects to no Native runtime, SQL or Production. It proves presentation wiring only. Native build, formal admission, real player transactions and Production acceptance are separate parent gates.

G8L42 does not authorize Production mutation. G8L43 begins only after exact final source, full Native build and formal admission pass.
