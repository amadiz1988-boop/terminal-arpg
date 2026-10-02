@template native-handler@1
{{stamp}}
// Copyright (c) rAthena Dev Teams - Licensed under GNU GPL
// World Tree handler {{handlerId}}: Native skeleton. NOT registered anywhere yet.
// Endpoint identity, position, enable flag and Zeny fee come from
// pa_service_hub::generated_endpoint_for_npc("{{action}}", npc) (generated table);
// a second NPC of this handler needs only a new service config.
//
// Required before open=ENABLED (follow the card synthesis pattern in persistent_agent.cpp):
//  1. conf/persistent_agent_commands.json: one "{{action}}" entry, strictUnknownFields=true,
//     payload = npcName, targetMap, inventoryGeneration + the handler selection keys only.
//  2. parse_service_payload: resolve the endpoint through the generated table, reject a
//     disabled endpoint or zeny_fee <= 0, parse selection fields; no fee/result fields.
//  3. process_service: same map-server tick validate identity, generation, items, Zeny
//     (>= endpoint fee), capacity and weight BEFORE any mutation; then mutate, then read back.
//     Any post-mutation mismatch -> {{operation}}_RESULT_UNKNOWN, never retry.
//  4. Receipt via the existing PA command CAS (one execution per commandId):
//     operation={{operation}}, commandId, npcName, targetMap, zenyCost, zenyBefore,
//     zenyAfter, inventoryGenerationBefore/After, resultingRevision + handler fields.
//  5. Restart: an in-flight command becomes UNKNOWN and is quarantined, never replayed.
#pragma once
namespace pa_service_{{handlerId}} {
inline constexpr const char* action = "{{action}}";
inline constexpr const char* operation = "{{operation}}";
} // namespace pa_service_{{handlerId}}
