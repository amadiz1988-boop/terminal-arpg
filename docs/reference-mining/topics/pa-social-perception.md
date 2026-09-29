# Mining Dossier: Persistent Agent Social Perception (fd=0)

```text
TOPIC_ID = PA_SOCIAL_PERCEPTION_FD0
QUESTION = How does a headless Persistent Agent character (fd=0) receive whispers, chat, party/guild/friend/trade requests and heals or resurrections from real players, and where does rAthena drop them today?
PROJECT_RELEVANCE = Prerequisite for autonomous characters that live and interact with real players (PL2 Social PA, Life/Social Director, player-enabled autonomy, factual interaction events for the Diary).
UPSTREAM_SOURCE_CHECKED = Canonical Native source C:/Users/Administrator/source/ghost-island-rathena at 6daacfe (rAthena base e985006171d2eb320ee512a653f4c83aea3d81b6 plus Project PA).
REFERENCE_CHECKED = Population Engine patches/0001-population-engine-hooks.patch at Flux159/ragnarokoffline.app 2677ba6a (upstream YlenXWalker/Population-Engine a191b70, GPL-3.0).
CURRENT_VERSION_APPLICABLE = YES
PROJECT_LAST_GOOD_CHECKED = PA outbound social commands in conf/persistent_agent_commands.json; existing clif.cpp observer hooks persistent_agent_dialog_observe_*; combat observer hooks in status.cpp and mob.cpp.
CLASSIFICATION = ADAPT (hook-at-source pattern from Population Engine, Project observer style)
MODE = RESEARCH_ONLY (no implementation authorized)
LAST_REVIEWED = 2026-09-29
```

## 1. Root cause

Every server-to-client delivery ends in a session check. `session_isValid` (src/common/socket.cpp:1628) requires `fd > 0`, and `session_isActive` builds on it. `clif_send_sub` (src/map/clif.cpp:403) and every branch of `clif_send` (src/map/clif.cpp:479: ALL_CLIENT, ALL_SAMEMAP, AREA*, CHAT, PARTY*, GUILD*) skip a target whose session is not active. A PA character always has `fd == 0`, so every packet addressed to it is silently discarded. The character cannot see, hear or answer anything unless the server calls PA code directly.

Outbound social works: a PA character is the sender, and the recipient is a real client. The 13 outbound actions (`social_public`, `social_private`, `social_party`, `social_guild`, `social_clan`, `social_battleground`, `social_map`, `social_global`, `social_trade`, `social_support`, `social_ally`, `social_emotion` and the `social` category in conf/persistent_agent_commands.json) are therefore not the gap.

## 2. Inbound matrix

| Event from a real player | Entry point (6daacfe) | What happens to an fd=0 target | Reply seam that PA could call | Gap class |
|---|---|---|---|---|
| Whisper | `clif_parse_WisMessage` clif.cpp:11868 | Sender receives ACKWHISPER_SUCCESS, then `clif_wis_message` (clif.cpp:7009) writes to fd 0 and is dropped. No record exists. | `social_private` outbound | HOOK_REQUIRED (observe before send) |
| Public area chat | `clif_parse_GlobalMessage` clif.cpp:11518 → `clif_GlobalMessage` AREA_CHAT_WOC | Area send skips fd 0. The only existing listener seam is PCRE `npc_chat_sub` for NPCs. | `social_public` | HOOK_REQUIRED |
| Party chat | `party_send_message` party.cpp:1101 → `party_recv_message` → `clif_party_message` clif.cpp:8048 | PARTY send skips fd 0. | `social_party` | HOOK_REQUIRED |
| Party invite | `party_invite` party.cpp:383 | Rejected before any state change: `if( !session_isActive( tsd->fd ) )` returns PARTY_REPLY_REJECTED to the inviter. A real player cannot invite a PA character at all. | `party_reply_invite` party.cpp:571 (callable, sets party_joining and calls intif_party_addmember) | GATE_BLOCKS (must change the session gate) |
| Guild invite | `guild_invite` guild.cpp:925 | Same session gate, `clif_guild_inviteack(sd,1)` to inviter. | `guild_reply_invite` guild.cpp:1002 | GATE_BLOCKS |
| Trade request | `trade_traderequest` trade.cpp:32 | No session gate. `trade_partner` is set on both sides and `clif_traderequest` is dropped. Also gated by Project `test_fixture_economy_admitted` for both accounts. | `trade_tradeack` trade.cpp:114 | STATE_OBSERVABLE (poll or hook), economy gate applies |
| Friend request | `clif_parse_FriendsListAdd` clif.cpp:15441 | No session gate. `friend_req` is set on both sides and `clif_friendlist_req` is dropped. | None: the accept logic lives inside `clif_parse_FriendsListReply` (clif.cpp:15494), a client packet handler | STATE_OBSERVABLE, REPLY_FUNCTION_MISSING (extract a callable reply) |
| Heal on the PA character | skill.cpp `case AL_HEAL:` (around 4416) → `status_heal` status.cpp:1857 | HP changes authoritatively, but `status_heal` has no source argument and no observer exists. | n/a (fact only) | HOOK_REQUIRED at the skill site to keep the caster identity |
| Resurrection of the PA character | skill.cpp `case ALL_RESURRECTION:` (around 4402) → `status_revive` status.cpp:2037 | Revive happens; no observer. PA death recovery may race with an incoming resurrection. | n/a | HOOK_REQUIRED plus interaction with PA death recovery |
| Party member joined or left | `party_member_added` party.cpp:642, `party_member_withdraw` party.cpp:800 | Membership state is authoritative on the server; the client notification is dropped. | n/a | STATE_OBSERVABLE |

## 3. Population Engine reference (source verified)

Population Engine solves the same problem with hooks at the source, not with a fake socket:

- `clif_parse_WisMessage`: before `clif_wis_end`, if the target is a population PC, call `population_engine_on_whisper_to_population_pc(sd, dstsd, message)` and return.
- `clif_parse_GlobalMessage`: after sending, call `population_engine_on_global_chat_mention(sd, message)`.
- `party_invite`: before the session gate, if the target is a population PC that consented through a whisper within 60 s, clear its synthetic party id, set `party_invite` and call `party_reply_invite(*tsd, party_id, 1)`.
- `party_member_added`: log the join for shells.
- Party chat: a separate script (`scripts/apply-party-chat-hook.py`) inserts a hook into clif.cpp so the leader's party-chat commands reach companions.
- `intif_saveregistry` and achievement save are skipped for shell accounts (shells are not persisted). This does not apply to PA, whose characters are real persistent characters.

## 4. Options

| Option | Description | Assessment |
|---|---|---|
| A. Hook at source (recommended) | Add one observer call at each entry point in section 2 that forwards a typed event to PA, in the same style as the existing `persistent_agent_dialog_observe_*` calls in clif.cpp and the combat observers in status.cpp/mob.cpp. Change the party and guild session gates to admit a resident PA character whose control policy allows invitations. Extract a callable friend reply. | Small, auditable diffs at known lines; the Project already has this pattern and its byte-invariance guards; server authority is unchanged. |
| B. Fake session for fd=0 | Give PA a pseudo session that captures packets, then decode binary packets. | REJECT. Breaks the fd=0 invariant used across PA, depends on packet versions, and decodes presentation instead of authority. |
| C. Poll character state only | Read `party_invite`, `guild_invite`, `trade_partner`, `friend_req` every tick. | PARTIAL. Works for trade and friend requests; cannot see chat or heals, and party/guild invites never reach state because the session gate rejects first. Useful as a fallback for request state. |

## 5. Proposed perception contract (for later design, not implemented)

```text
SOURCE HOOK (rAthena)
  → persistent_agent_social_observe(kind, actor, target_pa, payload)
  → PA runtime social inbox (bounded per character, dedup, rate limited)
  → consumer chosen by CONTROL_AUTHORITY
      PLAYER_OWNED (human playing through Web)  → Player Web chat / request UI
      PLAYER_AUTONOMOUS or WORLD_OWNED          → Social Director decision
  → reply through existing PA commands or reply seams
      (social_private, social_party, party_reply_invite, guild_reply_invite, trade_tradeack, extracted friend reply)
  → interaction fact written to the Event Ledger (ENCOUNTER, WHISPER_RECEIVED, PARTY_INVITE_RECEIVED/ACCEPTED/DECLINED, HEAL_RECEIVED, REVIVE_RECEIVED, TRADE_REQUEST, FRIEND_REQUEST)
```

Invariants to keep:

- A hook only observes and forwards; it never decides or auto-accepts. Acceptance is a separate PA command with ownership and revision checks.
- The party and guild gates admit an fd=0 target only when it is a resident PA character whose control policy allows invitations; an ordinary disconnected character is still rejected.
- The inbox is bounded and rate limited so a chat flood cannot starve the farm tick.
- Chat content is stored as a fact with its sender and channel; any narrative (Diary) is derived later and never writes back to authority.
- The `test_fixture_economy_admitted` trade gate stays authoritative; trade with PA characters inherits it.
- The same inbox serves a human-controlled PA character (Player Web shows whispers and invites) and an autonomous one (Social Director decides). This also closes the current Player Web blind spot described in section 5.1.

### 5.1 Current Player Web inbound chat (finding)

Player Web reads its chat feed from `instancesRoot/<id>/social.jsonl` (`readSocialEvents`, ops/ro-stack/dashboard.mjs:8145; revision from the same file at :8182). Dashboard itself only appends its own entries through `appendSocialEvent` (dashboard.mjs:7306, used for voice). Inbound messages from other players were written by the OpenKore process (`ops/ro-stack/openkore-instance.ps1:322` sets `RO_SOCIAL_LOG` to that file). Native has no writer for this file (no match for `social.jsonl` in the canonical Native source). With OpenKore runtime count 0 and SERVER_AGENT characters at fd=0, whispers, area chat and party chat sent by other players to a Web-controlled character are not shown in Player Web.

```text
FINDING = INBOUND_SOCIAL_FOR_WEB_CONTROLLED_CHARACTERS_HAS_NO_PRODUCER
EVIDENCE_LEVEL = SOURCE (no live Browser observation in this cycle)
LIKELY_OWNER = D (Native perception hook) plus A/B (Web feed source)
CLASSIFICATION = OpenKore Exit regression candidate, not an autonomy feature
```

Live confirmation needs a Browser check with two characters: a real player whispers a Web-controlled character and the Player Web chat must show the message.

## 6. Open questions for later phases

1. Should an autonomous character answer whispers with templates, intent matching or an LLM? This is the Project Control decision listed as research item 4.
2. How do PA death recovery and an incoming resurrection coordinate when both happen within the same seconds?
3. Should chat observation store full text, a hash, or only an intent label, given privacy and storage cost?
4. Guard tests: a heal/resurrect observer in skill.cpp is a new authorized core touch and needs its own invariance guard similar to the status.cpp and mob.cpp checks in tools/pa-command-contract/test-combat-observation-sql.py.
