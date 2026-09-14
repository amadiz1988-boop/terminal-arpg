// Copyright (c) rAthena Dev Teams - Licensed under GNU GPL

#ifndef PERSISTENT_AGENT_STATE_HPP
#define PERSISTENT_AGENT_STATE_HPP

#include <string>
#include <vector>

#include <common/cbasetypes.hpp>

struct PersistentAgentRecord {
	uint32 char_id = 0;
	uint32 account_id = 0;
	uint64 revision = 0;
	int32 sex = 0;
	bool character_exists = false;
	bool character_online = false;
	bool agent_enabled = false;
	std::string control_owner;
	std::string ownership_state;
	std::string agent_mode;
	std::string task_type;
	uint64 task_id = 0;
	std::string task_phase;
	std::string target_map;
	std::string target_rules;
	std::string last_command_id;
	std::string runtime_instance_id;
	std::string runtime_state;
	bool clean_shutdown_reclaimable = false;
};

struct PersistentAgentCommand {
	std::string command_id;
	uint32 char_id = 0;
	std::string action;
	std::string payload;
	uint64 expected_revision = 0;
};

struct PersistentAgentRolloutPolicy {
	bool global_enabled = false;
	bool eden_course_a_enabled = false;
	bool emergency_disabled = false;
	bool identity_allowlisted = false;
	uint64 revision = 0;
};

enum class PersistentOwnershipResult : uint8 {
	SUCCESS,
	STORAGE_ERROR,
	NOT_FOUND,
	OWNERSHIP_CONFLICT,
	STALE_REVISION,
	ALREADY_OWNED,
	INVALID_TRANSITION,
	ACTIVE_CLIENT,
	ACTIVE_OPENKORE,
	AGENT_NOT_OWNER,
};

bool persistent_agent_state_schema_ready();
bool persistent_agent_state_load_rollout_policy(uint32 account_id, uint32 char_id,
	PersistentAgentRolloutPolicy& policy);
bool persistent_agent_state_record_rollout_event(uint32 account_id, uint32 char_id,
	const char* event_type, const char* error_code = nullptr, const std::string& command_id = std::string(),
	uint64 duration_ms = 0);
bool persistent_agent_state_create_runtime_instance(std::string& instance_id);
bool persistent_agent_state_load_enabled(std::vector<PersistentAgentRecord>& records);
bool persistent_agent_state_load(uint32 char_id, PersistentAgentRecord& record);
bool persistent_agent_state_acquire_runtime(PersistentAgentRecord& record, const std::string& instance_id,
	bool& reclaimed_stale_online);
bool persistent_agent_state_mark_shutdown_pending(PersistentAgentRecord& record, const std::string& instance_id);
bool persistent_agent_state_confirm_clean_shutdown(PersistentAgentRecord& record, const std::string& instance_id);
bool persistent_agent_state_mark_resident(PersistentAgentRecord& record);
bool persistent_agent_state_save_idle(PersistentAgentRecord& record);
bool persistent_agent_state_begin_release(PersistentAgentRecord& record);
bool persistent_agent_state_complete_release(PersistentAgentRecord& record);
bool persistent_agent_state_mark_quarantined(PersistentAgentRecord& record, const char* error_code);
bool persistent_agent_state_character_online(uint32 char_id, bool& online);
bool persistent_agent_state_load_queued_commands(std::vector<PersistentAgentCommand>& commands);
bool persistent_agent_state_begin_claim(const PersistentAgentCommand& command, PersistentAgentRecord& record,
	PersistentOwnershipResult& result);
bool persistent_agent_state_complete_claim(PersistentAgentRecord& record, const std::string& command_id);
bool persistent_agent_state_begin_release(const PersistentAgentCommand& command, PersistentAgentRecord& record,
	PersistentOwnershipResult& result);
bool persistent_agent_state_complete_release(PersistentAgentRecord& record, const std::string& command_id);
bool persistent_agent_state_reject_command(const PersistentAgentCommand& command, PersistentOwnershipResult result,
	uint64 resulting_revision);
bool persistent_agent_state_confirm_command(const std::string& command_id, uint64 resulting_revision);
bool persistent_agent_state_start_farm(const PersistentAgentCommand& command, PersistentAgentRecord& record,
	const std::string& target_map, const std::string& target_rules, PersistentOwnershipResult& result);
bool persistent_agent_state_stop_farm(const PersistentAgentCommand& command, PersistentAgentRecord& record,
	PersistentOwnershipResult& result);
bool persistent_agent_state_start_navigation(const PersistentAgentCommand& command, PersistentAgentRecord& record,
	const std::string& target_map, const std::string& target_rules, PersistentOwnershipResult& result);
bool persistent_agent_state_complete_navigation(PersistentAgentRecord& record, const std::string& resume_mode,
	const std::string& resume_map, const std::string& resume_rules);
bool persistent_agent_state_fail_navigation(PersistentAgentRecord& record, const char* error_code);
bool persistent_agent_state_start_npc(const PersistentAgentCommand& command, PersistentAgentRecord& record,
	const std::string& target_map, const std::string& target_rules, PersistentOwnershipResult& result);
bool persistent_agent_state_accept_npc_action(const PersistentAgentCommand& command, PersistentAgentRecord& record,
	const char* task_phase, bool complete, PersistentOwnershipResult& result);
bool persistent_agent_state_fail_npc(PersistentAgentRecord& record, const char* error_code);
bool persistent_agent_state_start_service(const PersistentAgentCommand& command, PersistentAgentRecord& record,
	const std::string& target_map, const std::string& target_rules, PersistentOwnershipResult& result);
bool persistent_agent_state_mark_service_executing(PersistentAgentRecord& record);
bool persistent_agent_state_complete_service(PersistentAgentRecord& record, const std::string& command_id);
bool persistent_agent_state_fail_service(PersistentAgentRecord& record, const std::string& command_id,
	const char* error_code);
bool persistent_agent_state_cancel_service_command(const std::string& command_id, uint64 resulting_revision,
	const char* reason_code);
bool persistent_agent_state_start_quest(const PersistentAgentCommand& command, PersistentAgentRecord& record,
	uint64 task_id, const std::string& target_map, const std::string& target_rules,
	PersistentOwnershipResult& result);
bool persistent_agent_state_set_quest_phase(PersistentAgentRecord& record, const char* task_phase);
bool persistent_agent_state_complete_quest(PersistentAgentRecord& record);
bool persistent_agent_state_fail_quest(PersistentAgentRecord& record, const char* error_code);
bool persistent_agent_state_cancel_command(const std::string& command_id, uint64 resulting_revision,
	const char* reason_code);
bool persistent_agent_state_reject_command_reason(const PersistentAgentCommand& command, const char* reason_code,
	uint64 resulting_revision);
bool persistent_agent_state_quest_checkpointed(uint32 char_id, int32 quest_id, int32 native_state,
	int32 minimum_count);
const char* persistent_agent_ownership_reason(PersistentOwnershipResult result);

#endif
