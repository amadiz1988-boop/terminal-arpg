// Copyright (c) rAthena Dev Teams - Licensed under GNU GPL

#include "persistent_agent_state.hpp"

#include <cstdlib>
#include <cstring>

#include <common/showmsg.hpp>
#include <common/sql.hpp>

#include "map.hpp"

namespace {

std::string sql_text(size_t column) {
	char* data = nullptr;
	Sql_GetData(mmysql_handle, column, &data, nullptr);
	return data == nullptr ? std::string() : std::string(data);
}

uint64 sql_u64(size_t column) {
	const std::string value = sql_text(column);
	return value.empty() ? 0 : strtoull(value.c_str(), nullptr, 10);
}

void load_current_row(PersistentAgentRecord& record) {
	record.char_id = static_cast<uint32>(sql_u64(0));
	record.account_id = static_cast<uint32>(sql_u64(1));
	record.agent_enabled = sql_u64(2) != 0;
	record.control_owner = sql_text(3);
	record.ownership_state = sql_text(4);
	record.agent_mode = sql_text(5);
	record.task_type = sql_text(6);
	record.task_id = sql_u64(7);
	record.task_phase = sql_text(8);
	record.target_map = sql_text(9);
	record.target_rules = sql_text(10);
	record.revision = sql_u64(11);
	record.last_command_id = sql_text(12);
	const uint32 actual_account_id = static_cast<uint32>(sql_u64(13));
	record.character_exists = actual_account_id != 0 && actual_account_id == record.account_id;
	record.character_online = sql_u64(14) != 0;
	const std::string sex = sql_text(15);
	record.sex = sex == "F" ? 1 : 0;
	record.runtime_instance_id = sql_text(16);
	record.runtime_state = sql_text(17);
	record.clean_shutdown_reclaimable = sql_u64(18) != 0;
}

std::string escape_sql(const std::string& value) {
	std::vector<char> escaped(value.size() * 2 + 1);
	Sql_EscapeStringLen(mmysql_handle, escaped.data(), value.c_str(), value.size());
	return std::string(escaped.data());
}

bool transaction_begin() {
	return Sql_QueryStr(mmysql_handle, "START TRANSACTION") != SQL_ERROR;
}

bool transaction_finish(bool commit) {
	return Sql_QueryStr(mmysql_handle, commit ? "COMMIT" : "ROLLBACK") != SQL_ERROR;
}

PersistentOwnershipResult classify_claim_failure(const PersistentAgentCommand& command,
	PersistentAgentRecord& record) {
	if (!persistent_agent_state_load(command.char_id, record))
		return PersistentOwnershipResult::NOT_FOUND;
	if (record.revision != command.expected_revision)
		return PersistentOwnershipResult::STALE_REVISION;
	if (record.control_owner == "SERVER_AGENT")
		return PersistentOwnershipResult::ALREADY_OWNED;
	if (record.control_owner == "CLIENT")
		return PersistentOwnershipResult::ACTIVE_CLIENT;
	if (record.control_owner != "OPENKORE")
		return PersistentOwnershipResult::OWNERSHIP_CONFLICT;
	if (record.ownership_state != "OPENKORE" || record.agent_enabled)
		return PersistentOwnershipResult::INVALID_TRANSITION;
	if (record.character_online)
		return PersistentOwnershipResult::ACTIVE_OPENKORE;
	return PersistentOwnershipResult::OWNERSHIP_CONFLICT;
}

PersistentOwnershipResult classify_release_failure(const PersistentAgentCommand& command,
	PersistentAgentRecord& record) {
	if (!persistent_agent_state_load(command.char_id, record))
		return PersistentOwnershipResult::NOT_FOUND;
	if (record.revision != command.expected_revision)
		return PersistentOwnershipResult::STALE_REVISION;
	if (record.control_owner != "SERVER_AGENT")
		return PersistentOwnershipResult::AGENT_NOT_OWNER;
	if (record.ownership_state == "QUARANTINED" && record.agent_enabled)
		return record.character_online ? PersistentOwnershipResult::OWNERSHIP_CONFLICT
			: PersistentOwnershipResult::INVALID_TRANSITION;
	if (record.ownership_state != "SERVER_AGENT" || !record.agent_enabled)
		return PersistentOwnershipResult::INVALID_TRANSITION;
	return PersistentOwnershipResult::OWNERSHIP_CONFLICT;
}

bool update_revision(PersistentAgentRecord& record, const char* assignments) {
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` SET %s,`revision`=`revision`+1,`updated_at`=CURRENT_TIMESTAMP(3) "
		"WHERE `char_id`='%u' AND `revision`='%" PRIu64 "'", assignments, record.char_id, record.revision) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	if (Sql_NumRowsAffected(mmysql_handle) != 1)
		return false;
	record.revision++;
	return true;
}

}

bool persistent_agent_state_schema_ready() {
	if (Sql_Query(mmysql_handle,
		"SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() "
		"AND table_name IN ('persistent_agent_state','persistent_agent_command','persistent_agent_rollout_policy',"
		"'persistent_agent_rollout_allowlist','persistent_agent_rollout_event')") == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	bool ready = false;
	if (Sql_NextRow(mmysql_handle) == SQL_SUCCESS)
		ready = sql_u64(0) == 5;
	Sql_FreeResult(mmysql_handle);
	if (!ready)
		return false;
	if (Sql_Query(mmysql_handle,
		"SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() "
		"AND table_name='persistent_agent_state' AND column_name IN "
		"('runtime_instance_id','runtime_state','clean_shutdown_at')") == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	if (Sql_NextRow(mmysql_handle) == SQL_SUCCESS)
		ready = sql_u64(0) == 3;
	Sql_FreeResult(mmysql_handle);
	if (!ready)
		return false;
	if (Sql_Query(mmysql_handle,
		"SELECT COUNT(*) FROM `persistent_agent_state` WHERE `state_version`<>2") == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	if (Sql_NextRow(mmysql_handle) == SQL_SUCCESS)
		ready = sql_u64(0) == 0;
	Sql_FreeResult(mmysql_handle);
	return ready;
}

bool persistent_agent_state_load_rollout_policy(uint32 account_id, uint32 char_id,
	PersistentAgentRolloutPolicy& policy) {
	if (Sql_Query(mmysql_handle,
		"SELECT p.`global_enabled`,p.`eden_course_a_enabled`,p.`emergency_disabled`,p.`revision`,"
		"EXISTS(SELECT 1 FROM `persistent_agent_rollout_allowlist` a WHERE a.`enabled`=1 "
		"AND a.`course_key`='eden_course_a_v1' AND (a.`account_id`='%u' OR a.`char_id`='%u')) "
		"FROM `persistent_agent_rollout_policy` p WHERE p.`policy_id`=1 LIMIT 1",
		account_id, char_id) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	const bool found = Sql_NextRow(mmysql_handle) == SQL_SUCCESS;
	if (found) {
		policy.global_enabled = sql_u64(0) != 0;
		policy.eden_course_a_enabled = sql_u64(1) != 0;
		policy.emergency_disabled = sql_u64(2) != 0;
		policy.revision = sql_u64(3);
		policy.identity_allowlisted = sql_u64(4) != 0;
	}
	Sql_FreeResult(mmysql_handle);
	return found;
}

bool persistent_agent_state_record_rollout_event(uint32 account_id, uint32 char_id,
	const char* event_type, const char* error_code, const std::string& command_id, uint64 duration_ms) {
	if (event_type == nullptr || event_type[0] == '\0')
		return false;
	const std::string event = escape_sql(std::string(event_type, strnlen(event_type, 48)));
	const std::string error = error_code == nullptr ? std::string()
		: escape_sql(std::string(error_code, strnlen(error_code, 64)));
	const std::string command = escape_sql(command_id);
	const std::string error_sql = error.empty() ? "NULL" : "'" + error + "'";
	const std::string command_sql = command.empty() ? "NULL" : "'" + command + "'";
	const std::string duration_sql = duration_ms == 0 ? "NULL" : std::to_string(duration_ms);
	if (Sql_Query(mmysql_handle,
		"INSERT INTO `persistent_agent_rollout_event` "
		"(`account_id`,`char_id`,`event_type`,`error_code`,`command_id`,`duration_ms`) "
		"VALUES ('%u','%u','%s',%s,%s,%s)", account_id, char_id, event.c_str(),
		error_sql.c_str(), command_sql.c_str(), duration_sql.c_str()) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	return true;
}

bool persistent_agent_state_create_runtime_instance(std::string& instance_id) {
	if (Sql_QueryStr(mmysql_handle, "SELECT UUID()") == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	const bool found = Sql_NextRow(mmysql_handle) == SQL_SUCCESS;
	if (found)
		instance_id = sql_text(0);
	Sql_FreeResult(mmysql_handle);
	return found && !instance_id.empty();
}

bool persistent_agent_state_load_enabled(std::vector<PersistentAgentRecord>& records) {
	if (Sql_Query(mmysql_handle,
		"SELECT s.`char_id`,s.`account_id`,s.`agent_enabled`,s.`control_owner`,s.`ownership_state`,"
		"s.`agent_mode`,COALESCE(s.`task_type`,''),COALESCE(s.`task_id`,0),COALESCE(s.`task_phase`,''),"
		"COALESCE(s.`target_map`,''),COALESCE(s.`target_rules`,''),s.`revision`,COALESCE(s.`last_command_id`,''),"
		"COALESCE(c.`account_id`,0),COALESCE(c.`online`,0),COALESCE(c.`sex`,'M'),"
		"COALESCE(s.`runtime_instance_id`,''),s.`runtime_state`,"
		"(c.`online`=1 AND s.`runtime_state`='CLEAN_SHUTDOWN' AND s.`clean_shutdown_at` IS NOT NULL "
		"AND c.`last_login`<=s.`clean_shutdown_at`) "
		"FROM `persistent_agent_state` s LEFT JOIN `char` c ON c.`char_id`=s.`char_id` "
		"WHERE s.`agent_enabled`=1 AND s.`control_owner`='SERVER_AGENT' AND s.`ownership_state`='SERVER_AGENT'") == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	while (Sql_NextRow(mmysql_handle) == SQL_SUCCESS) {
		PersistentAgentRecord record;
		load_current_row(record);
		records.push_back(record);
	}
	Sql_FreeResult(mmysql_handle);
	return true;
}

bool persistent_agent_state_load(uint32 char_id, PersistentAgentRecord& record) {
	if (Sql_Query(mmysql_handle,
		"SELECT s.`char_id`,s.`account_id`,s.`agent_enabled`,s.`control_owner`,s.`ownership_state`,"
		"s.`agent_mode`,COALESCE(s.`task_type`,''),COALESCE(s.`task_id`,0),COALESCE(s.`task_phase`,''),"
		"COALESCE(s.`target_map`,''),COALESCE(s.`target_rules`,''),s.`revision`,COALESCE(s.`last_command_id`,''),"
		"COALESCE(c.`account_id`,0),COALESCE(c.`online`,0),COALESCE(c.`sex`,'M'),"
		"COALESCE(s.`runtime_instance_id`,''),s.`runtime_state`,"
		"(c.`online`=1 AND s.`runtime_state`='CLEAN_SHUTDOWN' AND s.`clean_shutdown_at` IS NOT NULL "
		"AND c.`last_login`<=s.`clean_shutdown_at`) "
		"FROM `persistent_agent_state` s LEFT JOIN `char` c ON c.`char_id`=s.`char_id` "
		"WHERE s.`char_id`='%u' LIMIT 1", char_id) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	const bool found = Sql_NextRow(mmysql_handle) == SQL_SUCCESS;
	if (found)
		load_current_row(record);
	Sql_FreeResult(mmysql_handle);
	return found;
}

bool persistent_agent_state_acquire_runtime(PersistentAgentRecord& record, const std::string& instance_id,
	bool& reclaimed_stale_online) {
	const std::string escaped = escape_sql(instance_id);
	reclaimed_stale_online = record.character_online && record.clean_shutdown_reclaimable;
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` s JOIN `char` c ON c.`char_id`=s.`char_id` "
		"SET s.`runtime_instance_id`='%s',s.`runtime_state`='ACTIVE',s.`clean_shutdown_at`=NULL,"
		"s.`revision`=s.`revision`+1,s.`updated_at`=CURRENT_TIMESTAMP(3) "
		"WHERE s.`char_id`='%u' AND s.`revision`='%" PRIu64 "' AND s.`state_version`=2 "
		"AND s.`agent_enabled`=1 AND s.`control_owner`='SERVER_AGENT' "
		"AND s.`ownership_state`='SERVER_AGENT' AND s.`runtime_state` IN ('INACTIVE','CLEAN_SHUTDOWN') "
		"AND (c.`online`=0 OR (c.`online`=1 AND s.`runtime_state`='CLEAN_SHUTDOWN' "
		"AND s.`clean_shutdown_at` IS NOT NULL AND c.`last_login`<=s.`clean_shutdown_at`))",
		escaped.c_str(), record.char_id, record.revision) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	if (Sql_NumRowsAffected(mmysql_handle) != 1)
		return false;
	record.runtime_instance_id = instance_id;
	record.runtime_state = "ACTIVE";
	record.clean_shutdown_reclaimable = false;
	record.revision++;
	return true;
}

bool persistent_agent_state_mark_shutdown_pending(PersistentAgentRecord& record, const std::string& instance_id) {
	const std::string escaped = escape_sql(instance_id);
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` SET `runtime_state`='SHUTDOWN_PENDING',`clean_shutdown_at`=NULL,"
		"`revision`=`revision`+1,`updated_at`=CURRENT_TIMESTAMP(3) "
		"WHERE `char_id`='%u' AND `revision`='%" PRIu64 "' AND `agent_enabled`=1 "
		"AND `control_owner`='SERVER_AGENT' AND `ownership_state`='SERVER_AGENT' "
		"AND `runtime_state`='ACTIVE' AND `runtime_instance_id`='%s'",
		record.char_id, record.revision, escaped.c_str()) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	if (Sql_NumRowsAffected(mmysql_handle) != 1)
		return false;
	record.runtime_state = "SHUTDOWN_PENDING";
	record.revision++;
	return true;
}

bool persistent_agent_state_confirm_clean_shutdown(PersistentAgentRecord& record,
	const std::string& instance_id) {
	const std::string escaped = escape_sql(instance_id);
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` SET `runtime_state`='CLEAN_SHUTDOWN',"
		"`clean_shutdown_at`=CURRENT_TIMESTAMP(3),`revision`=`revision`+1,"
		"`updated_at`=CURRENT_TIMESTAMP(3) "
		"WHERE `char_id`='%u' AND `revision`='%" PRIu64 "' AND `agent_enabled`=1 "
		"AND `control_owner`='SERVER_AGENT' AND `ownership_state`='SERVER_AGENT' "
		"AND `runtime_state`='SHUTDOWN_PENDING' AND `runtime_instance_id`='%s'",
		record.char_id, record.revision, escaped.c_str()) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	if (Sql_NumRowsAffected(mmysql_handle) != 1)
		return false;
	record.runtime_state = "CLEAN_SHUTDOWN";
	record.clean_shutdown_reclaimable = true;
	record.revision++;
	return true;
}

bool persistent_agent_state_quest_checkpointed(uint32 char_id, int32 quest_id, int32 native_state,
	int32 minimum_count) {
	if (Sql_Query(mmysql_handle,
		"SELECT 1 FROM `quest` WHERE `char_id`='%u' AND `quest_id`='%d' "
		"AND `state`='%d' AND `count1`>='%d' LIMIT 1",
		char_id, quest_id, native_state, minimum_count) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	const bool confirmed = Sql_NextRow(mmysql_handle) == SQL_SUCCESS;
	Sql_FreeResult(mmysql_handle);
	return confirmed;
}

bool persistent_agent_state_mark_resident(PersistentAgentRecord& record) {
	if (!update_revision(record,
		"`ownership_state`='SERVER_AGENT',`last_error_code`=NULL"))
		return false;
	record.ownership_state = "SERVER_AGENT";
	return true;
}

bool persistent_agent_state_save_idle(PersistentAgentRecord& record) {
	if (!update_revision(record, "`last_error_code`=NULL"))
		return false;
	return true;
}

bool persistent_agent_state_begin_release(PersistentAgentRecord& record) {
	if (!update_revision(record, "`ownership_state`='RELEASING_AGENT',`agent_mode`='PERSISTENT_IDLE'"))
		return false;
	record.ownership_state = "RELEASING_AGENT";
	return true;
}

bool persistent_agent_state_complete_release(PersistentAgentRecord& record) {
	if (!update_revision(record,
		"`agent_enabled`=0,`control_owner`='OPENKORE',`ownership_state`='OPENKORE',"
		"`agent_mode`='PERSISTENT_IDLE',`task_type`=NULL,`task_id`=NULL,`task_phase`=NULL,"
		"`target_map`=NULL,`target_rules`=NULL,`last_error_code`=NULL,"
		"`runtime_instance_id`=NULL,`runtime_state`='INACTIVE',`clean_shutdown_at`=NULL"))
		return false;
	record.agent_enabled = false;
	record.control_owner = "OPENKORE";
	record.ownership_state = "OPENKORE";
	return true;
}

bool persistent_agent_state_mark_quarantined(PersistentAgentRecord& record, const char* error_code) {
	char escaped[129];
	Sql_EscapeStringLen(mmysql_handle, escaped, error_code, strnlen(error_code, 64));
	std::string assignments = "`ownership_state`='QUARANTINED',`last_error_code`='";
	assignments += escaped;
	assignments += "',`runtime_state`='QUARANTINED',`clean_shutdown_at`=NULL";
	if (!update_revision(record, assignments.c_str()))
		return false;
	record.ownership_state = "QUARANTINED";
	record.runtime_state = "QUARANTINED";
	return true;
}

bool persistent_agent_state_character_online(uint32 char_id, bool& online) {
	if (Sql_Query(mmysql_handle, "SELECT `online` FROM `char` WHERE `char_id`='%u' LIMIT 1", char_id) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	const bool found = Sql_NextRow(mmysql_handle) == SQL_SUCCESS;
	if (found)
		online = sql_u64(0) != 0;
	Sql_FreeResult(mmysql_handle);
	return found;
}

bool persistent_agent_state_load_queued_commands(std::vector<PersistentAgentCommand>& commands) {
	if (Sql_Query(mmysql_handle,
		"SELECT `command_id`,`char_id`,`action`,`payload`,`expected_revision` FROM `persistent_agent_command` "
		"WHERE `command_status`='QUEUED' AND `action` IN ('claim_agent','release_agent','start_farm','start_navigation',"
		"'talk_to_npc','dialog_next','dialog_select','dialog_close','service_shop_buy','service_shop_sell',"
		"'service_storage_deposit','service_storage_withdraw','service_save_point','service_transport',"
		"'start_quest','start_quest_sequence','cancel_task','stop') "
		"ORDER BY `requested_at`,`command_id` LIMIT 32") == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	while (Sql_NextRow(mmysql_handle) == SQL_SUCCESS) {
		PersistentAgentCommand command;
		command.command_id = sql_text(0);
		command.char_id = static_cast<uint32>(sql_u64(1));
		command.action = sql_text(2);
		command.payload = sql_text(3);
		command.expected_revision = sql_u64(4);
		commands.push_back(command);
	}
	Sql_FreeResult(mmysql_handle);
	return true;
}

bool persistent_agent_state_begin_claim(const PersistentAgentCommand& command, PersistentAgentRecord& record,
	PersistentOwnershipResult& result) {
	const std::string command_id = escape_sql(command.command_id);
	if (!transaction_begin()) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` s INNER JOIN `char` c ON c.`char_id`=s.`char_id` AND c.`account_id`=s.`account_id` "
		"SET s.`ownership_state`='CLAIMING_AGENT',s.`last_command_id`='%s',s.`last_error_code`=NULL,"
		"s.`revision`=s.`revision`+1,s.`updated_at`=CURRENT_TIMESTAMP(3) "
		"WHERE s.`char_id`='%u' AND s.`revision`='%" PRIu64 "' AND s.`state_version`=2 "
		"AND s.`control_owner`='OPENKORE' AND s.`ownership_state`='OPENKORE' "
		"AND s.`agent_enabled`=0 AND c.`online`=0",
		command_id.c_str(), command.char_id, command.expected_revision) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		transaction_finish(false);
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		result = classify_claim_failure(command, record);
		return false;
	}
	const uint64 revision = command.expected_revision + 1;
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_command` SET `command_status`='ACCEPTED',`accepted_at`=CURRENT_TIMESTAMP(3),"
		"`reason_code`=NULL,`resulting_revision`='%" PRIu64 "' "
		"WHERE `command_id`='%s' AND `command_status`='QUEUED'",
		revision, command_id.c_str()) == SQL_ERROR || Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (!transaction_finish(true)) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (!persistent_agent_state_load(command.char_id, record)) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	result = PersistentOwnershipResult::SUCCESS;
	return true;
}

bool persistent_agent_state_complete_claim(PersistentAgentRecord& record, const std::string& command_id) {
	const std::string escaped = escape_sql(command_id);
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` SET `agent_enabled`=1,`control_owner`='SERVER_AGENT',"
		"`ownership_state`='SERVER_AGENT',`agent_mode`='PERSISTENT_IDLE',`revision`=`revision`+1,"
		"`runtime_instance_id`=NULL,`runtime_state`='INACTIVE',`clean_shutdown_at`=NULL,"
		"`updated_at`=CURRENT_TIMESTAMP(3) WHERE `char_id`='%u' AND `revision`='%" PRIu64 "' "
		"AND `control_owner`='OPENKORE' AND `ownership_state`='CLAIMING_AGENT' AND `last_command_id`='%s'",
		record.char_id, record.revision, escaped.c_str()) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	if (Sql_NumRowsAffected(mmysql_handle) != 1)
		return false;
	record.agent_enabled = true;
	record.control_owner = "SERVER_AGENT";
	record.ownership_state = "SERVER_AGENT";
	record.agent_mode = "PERSISTENT_IDLE";
	record.revision++;
	record.last_command_id = command_id;
	return true;
}

bool persistent_agent_state_begin_release(const PersistentAgentCommand& command, PersistentAgentRecord& record,
	PersistentOwnershipResult& result) {
	const std::string command_id = escape_sql(command.command_id);
	if (!transaction_begin()) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` s INNER JOIN `char` c ON c.`char_id`=s.`char_id` "
		"SET s.`ownership_state`='RELEASING_AGENT',s.`agent_mode`='PERSISTENT_IDLE',"
		"s.`last_command_id`='%s',s.`last_error_code`=NULL,s.`revision`=s.`revision`+1,"
		"s.`updated_at`=CURRENT_TIMESTAMP(3) "
		"WHERE s.`char_id`='%u' AND s.`revision`='%" PRIu64 "' AND s.`state_version`=2 "
		"AND s.`agent_enabled`=1 AND s.`control_owner`='SERVER_AGENT' AND "
		"(s.`ownership_state`='SERVER_AGENT' OR (s.`ownership_state`='QUARANTINED' "
		"AND s.`runtime_state`='QUARANTINED' AND c.`online`=0))",
		command_id.c_str(), command.char_id, command.expected_revision) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		transaction_finish(false);
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		result = classify_release_failure(command, record);
		return false;
	}
	const uint64 revision = command.expected_revision + 1;
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_command` SET `command_status`='ACCEPTED',`accepted_at`=CURRENT_TIMESTAMP(3),"
		"`reason_code`=NULL,`resulting_revision`='%" PRIu64 "' "
		"WHERE `command_id`='%s' AND `command_status`='QUEUED'",
		revision, command_id.c_str()) == SQL_ERROR || Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (!transaction_finish(true)) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (!persistent_agent_state_load(command.char_id, record)) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	result = PersistentOwnershipResult::SUCCESS;
	return true;
}

bool persistent_agent_state_complete_release(PersistentAgentRecord& record, const std::string& command_id) {
	const std::string escaped = escape_sql(command_id);
	if (!transaction_begin())
		return false;
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` SET `agent_enabled`=0,`control_owner`='OPENKORE',"
		"`ownership_state`='OPENKORE',`agent_mode`='PERSISTENT_IDLE',`task_type`=NULL,`task_id`=NULL,"
		"`task_phase`=NULL,`target_map`=NULL,`target_rules`=NULL,`last_error_code`=NULL,"
		"`runtime_instance_id`=NULL,`runtime_state`='INACTIVE',`clean_shutdown_at`=NULL,"
		"`revision`=`revision`+1,`updated_at`=CURRENT_TIMESTAMP(3) "
		"WHERE `char_id`='%u' AND `revision`='%" PRIu64 "' AND `control_owner`='SERVER_AGENT' "
		"AND `ownership_state`='RELEASING_AGENT' AND `last_command_id`='%s'",
		record.char_id, record.revision, escaped.c_str()) == SQL_ERROR || Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		return false;
	}
	const uint64 revision = record.revision + 1;
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_command` SET `command_status`='CONFIRMED',`reason_code`=NULL,"
		"`resulting_revision`='%" PRIu64 "',`confirmed_at`=CURRENT_TIMESTAMP(3) "
		"WHERE `command_id`='%s' AND `command_status`='ACCEPTED'",
		revision, escaped.c_str()) == SQL_ERROR || Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		return false;
	}
	if (!transaction_finish(true))
		return false;
	record.agent_enabled = false;
	record.control_owner = "OPENKORE";
	record.ownership_state = "OPENKORE";
	record.agent_mode = "PERSISTENT_IDLE";
	record.revision = revision;
	return true;
}

bool persistent_agent_state_reject_command(const PersistentAgentCommand& command, PersistentOwnershipResult result,
	uint64 resulting_revision) {
	const std::string command_id = escape_sql(command.command_id);
	const std::string reason = escape_sql(persistent_agent_ownership_reason(result));
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_command` SET `command_status`='REJECTED',`reason_code`='%s',"
		"`resulting_revision`='%" PRIu64 "',`confirmed_at`=CURRENT_TIMESTAMP(3) "
		"WHERE `command_id`='%s' AND `command_status` IN ('QUEUED','ACCEPTED')",
		reason.c_str(), resulting_revision, command_id.c_str()) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	return Sql_NumRowsAffected(mmysql_handle) == 1;
}

bool persistent_agent_state_confirm_command(const std::string& command_id, uint64 resulting_revision) {
	const std::string escaped = escape_sql(command_id);
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_command` SET `command_status`='CONFIRMED',`reason_code`=NULL,"
		"`resulting_revision`='%" PRIu64 "',`confirmed_at`=CURRENT_TIMESTAMP(3) "
		"WHERE `command_id`='%s' AND `command_status`='ACCEPTED'",
		resulting_revision, escaped.c_str()) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	return Sql_NumRowsAffected(mmysql_handle) == 1;
}

bool persistent_agent_state_start_farm(const PersistentAgentCommand& command, PersistentAgentRecord& record,
	const std::string& target_map, const std::string& target_rules, PersistentOwnershipResult& result) {
	const std::string command_id = escape_sql(command.command_id);
	const std::string escaped_map = escape_sql(target_map);
	const std::string escaped_rules = escape_sql(target_rules);
	if (!transaction_begin()) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` SET `agent_mode`='AUTO_FARM',`task_type`='farm',"
		"`task_id`=NULL,`task_phase`='combat',`target_map`='%s',`target_rules`='%s',"
		"`last_command_id`='%s',`last_error_code`=NULL,`revision`=`revision`+1,"
		"`updated_at`=CURRENT_TIMESTAMP(3) WHERE `char_id`='%u' AND `revision`='%" PRIu64 "' "
		"AND `agent_enabled`=1 AND `control_owner`='SERVER_AGENT' "
		"AND `ownership_state`='SERVER_AGENT' AND `agent_mode`='PERSISTENT_IDLE'",
		escaped_map.c_str(), escaped_rules.c_str(), command_id.c_str(), command.char_id,
		command.expected_revision) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		transaction_finish(false);
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		if (!persistent_agent_state_load(command.char_id, record))
			result = PersistentOwnershipResult::NOT_FOUND;
		else if (record.revision != command.expected_revision)
			result = PersistentOwnershipResult::STALE_REVISION;
		else if (record.control_owner != "SERVER_AGENT" || record.ownership_state != "SERVER_AGENT")
			result = PersistentOwnershipResult::OWNERSHIP_CONFLICT;
		else
			result = PersistentOwnershipResult::INVALID_TRANSITION;
		return false;
	}
	const uint64 revision = command.expected_revision + 1;
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_command` SET `command_status`='ACCEPTED',`accepted_at`=CURRENT_TIMESTAMP(3),"
		"`reason_code`=NULL,`resulting_revision`='%" PRIu64 "' "
		"WHERE `command_id`='%s' AND `command_status`='QUEUED'",
		revision, command_id.c_str()) == SQL_ERROR || Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (!transaction_finish(true) || !persistent_agent_state_load(command.char_id, record)) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	result = PersistentOwnershipResult::SUCCESS;
	return true;
}

bool persistent_agent_state_stop_farm(const PersistentAgentCommand& command, PersistentAgentRecord& record,
	PersistentOwnershipResult& result) {
	const std::string command_id = escape_sql(command.command_id);
	if (!transaction_begin()) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` SET `agent_mode`='PERSISTENT_IDLE',`task_type`=NULL,"
		"`task_id`=NULL,`task_phase`=NULL,`target_map`=NULL,`target_rules`=NULL,"
		"`last_command_id`='%s',`last_error_code`=NULL,`revision`=`revision`+1,"
		"`updated_at`=CURRENT_TIMESTAMP(3) WHERE `char_id`='%u' AND `revision`='%" PRIu64 "' "
		"AND `agent_enabled`=1 AND `control_owner`='SERVER_AGENT' "
		"AND `ownership_state`='SERVER_AGENT' AND `agent_mode` IN "
		"('AUTO_FARM','NAVIGATING','ROUTE_FAILED','NPC_INTERACTION','NPC_FAILED','SERVICE_INTERACTION','SERVICE_FAILED','AUTO_QUEST','QUEST_FAILED')",
		command_id.c_str(), command.char_id, command.expected_revision) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		transaction_finish(false);
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		if (!persistent_agent_state_load(command.char_id, record))
			result = PersistentOwnershipResult::NOT_FOUND;
		else if (record.revision != command.expected_revision)
			result = PersistentOwnershipResult::STALE_REVISION;
		else if (record.control_owner != "SERVER_AGENT" || record.ownership_state != "SERVER_AGENT")
			result = PersistentOwnershipResult::OWNERSHIP_CONFLICT;
		else
			result = PersistentOwnershipResult::INVALID_TRANSITION;
		return false;
	}
	const uint64 revision = command.expected_revision + 1;
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_command` SET `command_status`='ACCEPTED',`accepted_at`=CURRENT_TIMESTAMP(3),"
		"`reason_code`=NULL,`resulting_revision`='%" PRIu64 "' "
		"WHERE `command_id`='%s' AND `command_status`='QUEUED'",
		revision, command_id.c_str()) == SQL_ERROR || Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (!transaction_finish(true) || !persistent_agent_state_load(command.char_id, record)) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	result = PersistentOwnershipResult::SUCCESS;
	return true;
}

bool persistent_agent_state_start_navigation(const PersistentAgentCommand& command, PersistentAgentRecord& record,
	const std::string& target_map, const std::string& target_rules, PersistentOwnershipResult& result) {
	const std::string command_id = escape_sql(command.command_id);
	const std::string escaped_map = escape_sql(target_map);
	const std::string escaped_rules = escape_sql(target_rules);
	if (!transaction_begin()) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` SET `agent_mode`='NAVIGATING',`task_type`='navigation',"
		"`task_id`=NULL,`task_phase`='route',`target_map`='%s',`target_rules`='%s',"
		"`last_command_id`='%s',`last_error_code`=NULL,`revision`=`revision`+1,"
		"`updated_at`=CURRENT_TIMESTAMP(3) WHERE `char_id`='%u' AND `revision`='%" PRIu64 "' "
		"AND `agent_enabled`=1 AND `control_owner`='SERVER_AGENT' "
		"AND `ownership_state`='SERVER_AGENT' AND `agent_mode` IN ('PERSISTENT_IDLE','AUTO_FARM')",
		escaped_map.c_str(), escaped_rules.c_str(), command_id.c_str(), command.char_id,
		command.expected_revision) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		transaction_finish(false);
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		if (!persistent_agent_state_load(command.char_id, record))
			result = PersistentOwnershipResult::NOT_FOUND;
		else if (record.revision != command.expected_revision)
			result = PersistentOwnershipResult::STALE_REVISION;
		else if (record.control_owner != "SERVER_AGENT" || record.ownership_state != "SERVER_AGENT")
			result = PersistentOwnershipResult::OWNERSHIP_CONFLICT;
		else
			result = PersistentOwnershipResult::INVALID_TRANSITION;
		return false;
	}
	const uint64 revision = command.expected_revision + 1;
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_command` SET `command_status`='ACCEPTED',`accepted_at`=CURRENT_TIMESTAMP(3),"
		"`reason_code`=NULL,`resulting_revision`='%" PRIu64 "' "
		"WHERE `command_id`='%s' AND `command_status`='QUEUED'",
		revision, command_id.c_str()) == SQL_ERROR || Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (!transaction_finish(true) || !persistent_agent_state_load(command.char_id, record)) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	result = PersistentOwnershipResult::SUCCESS;
	return true;
}

bool persistent_agent_state_complete_navigation(PersistentAgentRecord& record, const std::string& resume_mode,
	const std::string& resume_map, const std::string& resume_rules) {
	const bool resume_farm = resume_mode == "AUTO_FARM";
	const std::string escaped_map = escape_sql(resume_map);
	const std::string escaped_rules = escape_sql(resume_rules);
	const char* mode = resume_farm ? "AUTO_FARM" : "PERSISTENT_IDLE";
	const char* task_type = resume_farm ? "'farm'" : "NULL";
	const char* task_phase = resume_farm ? "'combat'" : "NULL";
	const std::string target_map = resume_farm ? "'" + escaped_map + "'" : "NULL";
	const std::string target_rules = resume_farm ? "'" + escaped_rules + "'" : "NULL";
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` SET `agent_mode`='%s',`task_type`=%s,`task_id`=NULL,"
		"`task_phase`=%s,`target_map`=%s,`target_rules`=%s,`last_error_code`=NULL,"
		"`revision`=`revision`+1,`updated_at`=CURRENT_TIMESTAMP(3) WHERE `char_id`='%u' "
		"AND `revision`='%" PRIu64 "' AND `agent_enabled`=1 AND `control_owner`='SERVER_AGENT' "
		"AND `ownership_state`='SERVER_AGENT' AND `agent_mode`='NAVIGATING'",
		mode, task_type, task_phase, target_map.c_str(), target_rules.c_str(), record.char_id,
		record.revision) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	if (Sql_NumRowsAffected(mmysql_handle) != 1)
		return false;
	record.revision++;
	record.agent_mode = mode;
	record.task_type = resume_farm ? "farm" : "";
	record.task_phase = resume_farm ? "combat" : "";
	record.target_map = resume_farm ? resume_map : "";
	record.target_rules = resume_farm ? resume_rules : "";
	return true;
}

bool persistent_agent_state_fail_navigation(PersistentAgentRecord& record, const char* error_code) {
	const std::string escaped = escape_sql(error_code);
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` SET `agent_mode`='ROUTE_FAILED',`task_phase`='failed',"
		"`last_error_code`='%s',`revision`=`revision`+1,`updated_at`=CURRENT_TIMESTAMP(3) "
		"WHERE `char_id`='%u' AND `revision`='%" PRIu64 "' AND `agent_enabled`=1 "
		"AND `control_owner`='SERVER_AGENT' AND `ownership_state`='SERVER_AGENT' "
		"AND `agent_mode`='NAVIGATING'",
		escaped.c_str(), record.char_id, record.revision) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	if (Sql_NumRowsAffected(mmysql_handle) != 1)
		return false;
	record.revision++;
	record.agent_mode = "ROUTE_FAILED";
	record.task_phase = "failed";
	return true;
}

bool persistent_agent_state_start_npc(const PersistentAgentCommand& command, PersistentAgentRecord& record,
	const std::string& target_map, const std::string& target_rules, PersistentOwnershipResult& result) {
	const std::string command_id = escape_sql(command.command_id);
	const std::string escaped_map = escape_sql(target_map);
	const std::string escaped_rules = escape_sql(target_rules);
	if (!transaction_begin()) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` SET `agent_mode`='NPC_INTERACTION',`task_type`='npc',"
		"`task_id`=NULL,`task_phase`='approach',`target_map`='%s',`target_rules`='%s',"
		"`last_command_id`='%s',`last_error_code`=NULL,`revision`=`revision`+1,"
		"`updated_at`=CURRENT_TIMESTAMP(3) WHERE `char_id`='%u' AND `revision`='%" PRIu64 "' "
		"AND `agent_enabled`=1 AND `control_owner`='SERVER_AGENT' "
		"AND `ownership_state`='SERVER_AGENT' AND `agent_mode`='PERSISTENT_IDLE'",
		escaped_map.c_str(), escaped_rules.c_str(), command_id.c_str(), command.char_id,
		command.expected_revision) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		transaction_finish(false);
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		if (!persistent_agent_state_load(command.char_id, record))
			result = PersistentOwnershipResult::NOT_FOUND;
		else if (record.revision != command.expected_revision)
			result = PersistentOwnershipResult::STALE_REVISION;
		else if (record.control_owner != "SERVER_AGENT" || record.ownership_state != "SERVER_AGENT")
			result = PersistentOwnershipResult::OWNERSHIP_CONFLICT;
		else
			result = PersistentOwnershipResult::INVALID_TRANSITION;
		return false;
	}
	const uint64 revision = command.expected_revision + 1;
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_command` SET `command_status`='ACCEPTED',`accepted_at`=CURRENT_TIMESTAMP(3),"
		"`reason_code`=NULL,`resulting_revision`='%" PRIu64 "' "
		"WHERE `command_id`='%s' AND `command_status`='QUEUED'",
		revision, command_id.c_str()) == SQL_ERROR || Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (!transaction_finish(true) || !persistent_agent_state_load(command.char_id, record)) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	result = PersistentOwnershipResult::SUCCESS;
	return true;
}

bool persistent_agent_state_accept_npc_action(const PersistentAgentCommand& command, PersistentAgentRecord& record,
	const char* task_phase, bool complete, PersistentOwnershipResult& result) {
	const std::string command_id = escape_sql(command.command_id);
	const std::string escaped_phase = escape_sql(task_phase);
	if (!transaction_begin()) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	const char* mode = complete ? "PERSISTENT_IDLE" : "NPC_INTERACTION";
	const char* task_type = complete ? "NULL" : "'npc'";
	const std::string phase = complete ? "NULL" : "'" + escaped_phase + "'";
	const char* target_map = complete ? "NULL" : "`target_map`";
	const char* target_rules = complete ? "NULL" : "`target_rules`";
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` SET `agent_mode`='%s',`task_type`=%s,`task_id`=NULL,"
		"`task_phase`=%s,`target_map`=%s,`target_rules`=%s,"
		"`last_command_id`='%s',`last_error_code`=NULL,`revision`=`revision`+1,"
		"`updated_at`=CURRENT_TIMESTAMP(3) WHERE `char_id`='%u' AND `revision`='%" PRIu64 "' "
		"AND `agent_enabled`=1 AND `control_owner`='SERVER_AGENT' "
		"AND `ownership_state`='SERVER_AGENT' AND `agent_mode`='NPC_INTERACTION'",
		mode, task_type, phase.c_str(), target_map, target_rules, command_id.c_str(),
		command.char_id, command.expected_revision) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		transaction_finish(false);
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		if (!persistent_agent_state_load(command.char_id, record))
			result = PersistentOwnershipResult::NOT_FOUND;
		else if (record.revision != command.expected_revision)
			result = PersistentOwnershipResult::STALE_REVISION;
		else if (record.control_owner != "SERVER_AGENT" || record.ownership_state != "SERVER_AGENT")
			result = PersistentOwnershipResult::OWNERSHIP_CONFLICT;
		else
			result = PersistentOwnershipResult::INVALID_TRANSITION;
		return false;
	}
	const uint64 revision = command.expected_revision + 1;
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_command` SET `command_status`='ACCEPTED',`accepted_at`=CURRENT_TIMESTAMP(3),"
		"`reason_code`=NULL,`resulting_revision`='%" PRIu64 "' "
		"WHERE `command_id`='%s' AND `command_status`='QUEUED'",
		revision, command_id.c_str()) == SQL_ERROR || Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (!transaction_finish(true) || !persistent_agent_state_load(command.char_id, record)) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	result = PersistentOwnershipResult::SUCCESS;
	return true;
}

bool persistent_agent_state_fail_npc(PersistentAgentRecord& record, const char* error_code) {
	const std::string escaped = escape_sql(error_code);
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` SET `agent_mode`='NPC_FAILED',`task_phase`='failed',"
		"`last_error_code`='%s',`revision`=`revision`+1,`updated_at`=CURRENT_TIMESTAMP(3) "
		"WHERE `char_id`='%u' AND `revision`='%" PRIu64 "' AND `agent_enabled`=1 "
		"AND `control_owner`='SERVER_AGENT' AND `ownership_state`='SERVER_AGENT' "
		"AND `agent_mode`='NPC_INTERACTION'",
		escaped.c_str(), record.char_id, record.revision) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	if (Sql_NumRowsAffected(mmysql_handle) != 1)
		return false;
	record.revision++;
	record.agent_mode = "NPC_FAILED";
	record.task_phase = "failed";
	return true;
}

bool persistent_agent_state_start_service(const PersistentAgentCommand& command, PersistentAgentRecord& record,
	const std::string& target_map, const std::string& target_rules, PersistentOwnershipResult& result) {
	const std::string command_id = escape_sql(command.command_id);
	const std::string escaped_map = escape_sql(target_map);
	const std::string escaped_rules = escape_sql(target_rules);
	if (!transaction_begin()) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` SET `agent_mode`='SERVICE_INTERACTION',`task_type`='service',"
		"`task_id`=NULL,`task_phase`='approach',`target_map`='%s',`target_rules`='%s',"
		"`last_command_id`='%s',`last_error_code`=NULL,`revision`=`revision`+1,"
		"`updated_at`=CURRENT_TIMESTAMP(3) WHERE `char_id`='%u' AND `revision`='%" PRIu64 "' "
		"AND `agent_enabled`=1 AND `control_owner`='SERVER_AGENT' "
		"AND `ownership_state`='SERVER_AGENT' AND `agent_mode`='PERSISTENT_IDLE'",
		escaped_map.c_str(), escaped_rules.c_str(), command_id.c_str(), command.char_id,
		command.expected_revision) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		transaction_finish(false);
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		if (!persistent_agent_state_load(command.char_id, record))
			result = PersistentOwnershipResult::NOT_FOUND;
		else if (record.revision != command.expected_revision)
			result = PersistentOwnershipResult::STALE_REVISION;
		else if (record.control_owner != "SERVER_AGENT" || record.ownership_state != "SERVER_AGENT")
			result = PersistentOwnershipResult::OWNERSHIP_CONFLICT;
		else
			result = PersistentOwnershipResult::INVALID_TRANSITION;
		return false;
	}
	const uint64 revision = command.expected_revision + 1;
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_command` SET `command_status`='ACCEPTED',`accepted_at`=CURRENT_TIMESTAMP(3),"
		"`reason_code`=NULL,`resulting_revision`='%" PRIu64 "' "
		"WHERE `command_id`='%s' AND `command_status`='QUEUED'",
		revision, command_id.c_str()) == SQL_ERROR || Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (!transaction_finish(true) || !persistent_agent_state_load(command.char_id, record)) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	result = PersistentOwnershipResult::SUCCESS;
	return true;
}

bool persistent_agent_state_mark_service_executing(PersistentAgentRecord& record) {
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` SET `task_phase`='executing',`revision`=`revision`+1,"
		"`updated_at`=CURRENT_TIMESTAMP(3) WHERE `char_id`='%u' AND `revision`='%" PRIu64 "' "
		"AND `agent_enabled`=1 AND `control_owner`='SERVER_AGENT' AND `ownership_state`='SERVER_AGENT' "
		"AND `agent_mode`='SERVICE_INTERACTION' AND `task_phase`='approach'",
		record.char_id, record.revision) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	if (Sql_NumRowsAffected(mmysql_handle) != 1)
		return false;
	record.revision++;
	record.task_phase = "executing";
	return true;
}

bool persistent_agent_state_complete_service(PersistentAgentRecord& record, const std::string& command_id) {
	const std::string escaped = escape_sql(command_id);
	if (!transaction_begin())
		return false;
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` SET `agent_mode`='PERSISTENT_IDLE',`task_type`=NULL,`task_id`=NULL,"
		"`task_phase`=NULL,`target_map`=NULL,`target_rules`=NULL,`last_error_code`=NULL,"
		"`revision`=`revision`+1,`updated_at`=CURRENT_TIMESTAMP(3) WHERE `char_id`='%u' "
		"AND `revision`='%" PRIu64 "' AND `agent_enabled`=1 AND `control_owner`='SERVER_AGENT' "
		"AND `ownership_state`='SERVER_AGENT' AND `agent_mode`='SERVICE_INTERACTION' "
		"AND `task_phase`='executing' AND `last_command_id`='%s'",
		record.char_id, record.revision, escaped.c_str()) == SQL_ERROR || Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		return false;
	}
	const uint64 revision = record.revision + 1;
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_command` SET `command_status`='CONFIRMED',`reason_code`=NULL,"
		"`resulting_revision`='%" PRIu64 "',`confirmed_at`=CURRENT_TIMESTAMP(3) "
		"WHERE `command_id`='%s' AND `command_status`='ACCEPTED'",
		revision, escaped.c_str()) == SQL_ERROR || Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		return false;
	}
	if (!transaction_finish(true))
		return false;
	record.revision = revision;
	record.agent_mode = "PERSISTENT_IDLE";
	record.task_type.clear();
	record.task_phase.clear();
	record.target_map.clear();
	record.target_rules.clear();
	return true;
}

bool persistent_agent_state_fail_service(PersistentAgentRecord& record, const std::string& command_id,
	const char* error_code) {
	const std::string escaped_command = escape_sql(command_id);
	const std::string escaped_error = escape_sql(error_code);
	if (!transaction_begin())
		return false;
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` SET `agent_mode`='SERVICE_FAILED',`task_phase`='failed',"
		"`last_error_code`='%s',`revision`=`revision`+1,`updated_at`=CURRENT_TIMESTAMP(3) "
		"WHERE `char_id`='%u' AND `revision`='%" PRIu64 "' AND `agent_enabled`=1 "
		"AND `control_owner`='SERVER_AGENT' AND `ownership_state`='SERVER_AGENT' "
		"AND `agent_mode`='SERVICE_INTERACTION' AND `last_command_id`='%s'",
		escaped_error.c_str(), record.char_id, record.revision, escaped_command.c_str()) == SQL_ERROR ||
		Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		return false;
	}
	const uint64 revision = record.revision + 1;
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_command` SET `command_status`='REJECTED',`reason_code`='%s',"
		"`resulting_revision`='%" PRIu64 "',`confirmed_at`=CURRENT_TIMESTAMP(3) "
		"WHERE `command_id`='%s' AND `command_status`='ACCEPTED'",
		escaped_error.c_str(), revision, escaped_command.c_str()) == SQL_ERROR ||
		Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		return false;
	}
	if (!transaction_finish(true))
		return false;
	record.revision = revision;
	record.agent_mode = "SERVICE_FAILED";
	record.task_phase = "failed";
	return true;
}

bool persistent_agent_state_cancel_service_command(const std::string& command_id, uint64 resulting_revision,
	const char* reason_code) {
	if (command_id.empty())
		return true;
	const std::string escaped_command = escape_sql(command_id);
	const std::string escaped_reason = escape_sql(reason_code);
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_command` SET `command_status`='REJECTED',`reason_code`='%s',"
		"`resulting_revision`='%" PRIu64 "',`confirmed_at`=CURRENT_TIMESTAMP(3) "
		"WHERE `command_id`='%s' AND `command_status`='ACCEPTED'",
		escaped_reason.c_str(), resulting_revision, escaped_command.c_str()) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	return Sql_NumRowsAffected(mmysql_handle) == 1;
}

bool persistent_agent_state_start_quest(const PersistentAgentCommand& command, PersistentAgentRecord& record,
	uint64 task_id, const std::string& target_map, const std::string& target_rules,
	PersistentOwnershipResult& result) {
	const std::string command_id = escape_sql(command.command_id);
	const std::string escaped_map = escape_sql(target_map);
	const std::string escaped_rules = escape_sql(target_rules);
	if (!transaction_begin()) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_state` SET `agent_mode`='AUTO_QUEST',`task_type`='AUTO_QUEST',"
		"`task_id`='%" PRIu64 "',`task_phase`='GO_NPC',`target_map`='%s',`target_rules`='%s',"
		"`last_command_id`='%s',`last_error_code`=NULL,`revision`=`revision`+1,"
		"`updated_at`=CURRENT_TIMESTAMP(3) WHERE `char_id`='%u' AND `revision`='%" PRIu64 "' "
		"AND `agent_enabled`=1 AND `control_owner`='SERVER_AGENT' "
		"AND `ownership_state`='SERVER_AGENT' AND `agent_mode`='PERSISTENT_IDLE'",
		task_id, escaped_map.c_str(), escaped_rules.c_str(), command_id.c_str(), command.char_id,
		command.expected_revision) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		transaction_finish(false);
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		if (!persistent_agent_state_load(command.char_id, record))
			result = PersistentOwnershipResult::NOT_FOUND;
		else if (record.revision != command.expected_revision)
			result = PersistentOwnershipResult::STALE_REVISION;
		else if (record.control_owner != "SERVER_AGENT" || record.ownership_state != "SERVER_AGENT")
			result = PersistentOwnershipResult::OWNERSHIP_CONFLICT;
		else
			result = PersistentOwnershipResult::INVALID_TRANSITION;
		return false;
	}
	const uint64 revision = command.expected_revision + 1;
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_command` SET `command_status`='ACCEPTED',`accepted_at`=CURRENT_TIMESTAMP(3),"
		"`reason_code`=NULL,`resulting_revision`='%" PRIu64 "' "
		"WHERE `command_id`='%s' AND `command_status`='QUEUED'",
		revision, command_id.c_str()) == SQL_ERROR || Sql_NumRowsAffected(mmysql_handle) != 1) {
		transaction_finish(false);
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	if (!transaction_finish(true) || !persistent_agent_state_load(command.char_id, record)) {
		result = PersistentOwnershipResult::STORAGE_ERROR;
		return false;
	}
	result = PersistentOwnershipResult::SUCCESS;
	return true;
}

bool persistent_agent_state_set_quest_phase(PersistentAgentRecord& record, const char* task_phase) {
	const std::string escaped_phase = escape_sql(task_phase);
	std::string assignments = "`task_phase`='" + escaped_phase + "',`last_error_code`=NULL";
	if (!update_revision(record, assignments.c_str()))
		return false;
	record.task_phase = task_phase;
	return true;
}

bool persistent_agent_state_complete_quest(PersistentAgentRecord& record) {
	if (!update_revision(record,
		"`agent_mode`='PERSISTENT_IDLE',`task_type`=NULL,`task_id`=NULL,`task_phase`=NULL,"
		"`target_map`=NULL,`target_rules`=NULL,`last_error_code`=NULL"))
		return false;
	record.agent_mode = "PERSISTENT_IDLE";
	record.task_type.clear();
	record.task_id = 0;
	record.task_phase.clear();
	return true;
}

bool persistent_agent_state_fail_quest(PersistentAgentRecord& record, const char* error_code) {
	const std::string escaped_error = escape_sql(error_code);
	std::string assignments = "`agent_mode`='QUEST_FAILED',`task_phase`='FAILED',`last_error_code`='" +
		escaped_error + "'";
	if (!update_revision(record, assignments.c_str()))
		return false;
	record.agent_mode = "QUEST_FAILED";
	record.task_phase = "FAILED";
	return true;
}

bool persistent_agent_state_cancel_command(const std::string& command_id, uint64 resulting_revision,
	const char* reason_code) {
	if (command_id.empty())
		return true;
	const std::string escaped_command = escape_sql(command_id);
	const std::string escaped_reason = escape_sql(reason_code);
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_command` SET `command_status`='REJECTED',`reason_code`='%s',"
		"`resulting_revision`='%" PRIu64 "',`confirmed_at`=CURRENT_TIMESTAMP(3) "
		"WHERE `command_id`='%s' AND `command_status`='ACCEPTED'",
		escaped_reason.c_str(), resulting_revision, escaped_command.c_str()) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	return Sql_NumRowsAffected(mmysql_handle) <= 1;
}

bool persistent_agent_state_reject_command_reason(const PersistentAgentCommand& command, const char* reason_code,
	uint64 resulting_revision) {
	const std::string command_id = escape_sql(command.command_id);
	const std::string reason = escape_sql(reason_code);
	if (Sql_Query(mmysql_handle,
		"UPDATE `persistent_agent_command` SET `command_status`='REJECTED',`reason_code`='%s',"
		"`resulting_revision`='%" PRIu64 "',`confirmed_at`=CURRENT_TIMESTAMP(3) "
		"WHERE `command_id`='%s' AND `command_status` IN ('QUEUED','ACCEPTED')",
		reason.c_str(), resulting_revision, command_id.c_str()) == SQL_ERROR) {
		Sql_ShowDebug(mmysql_handle);
		return false;
	}
	return Sql_NumRowsAffected(mmysql_handle) == 1;
}

const char* persistent_agent_ownership_reason(PersistentOwnershipResult result) {
	switch (result) {
		case PersistentOwnershipResult::SUCCESS: return "confirmed";
		case PersistentOwnershipResult::STORAGE_ERROR: return "storage_error";
		case PersistentOwnershipResult::NOT_FOUND: return "invalid_transition";
		case PersistentOwnershipResult::OWNERSHIP_CONFLICT: return "ownership_conflict";
		case PersistentOwnershipResult::STALE_REVISION: return "stale_revision";
		case PersistentOwnershipResult::ALREADY_OWNED: return "already_owned";
		case PersistentOwnershipResult::INVALID_TRANSITION: return "invalid_transition";
		case PersistentOwnershipResult::ACTIVE_CLIENT: return "active_client";
		case PersistentOwnershipResult::ACTIVE_OPENKORE: return "active_openkore";
		case PersistentOwnershipResult::AGENT_NOT_OWNER: return "agent_not_owner";
	}
	return "ownership_conflict";
}
