// Copyright (c) rAthena Dev Teams - Licensed under GNU GPL

#include "persistent_agent.hpp"

#include <algorithm>
#include <climits>
#include <cstdlib>
#include <cstring>
#include <new>
#include <sstream>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "../../3rdparty/json/include/nlohmann/json.hpp"

#include <common/malloc.hpp>
#include <common/showmsg.hpp>
#include <common/timer.hpp>

#include "battle.hpp"
#include "chrif.hpp"
#include "clif.hpp"
#include "itemdb.hpp"
#include "map.hpp"
#include "mob.hpp"
#include "npc.hpp"
#include "path.hpp"
#include "pc.hpp"
#include "persistent_agent_state.hpp"
#include "quest.hpp"
#include "script.hpp"
#include "skill.hpp"
#include "storage.hpp"
#include "unit.hpp"

namespace {

struct PersistentNavigationStep {
	std::string map;
	int16 x = 0;
	int16 y = 0;
	std::string portal_to;
};

enum class PersistentNpcPhase : uint8 {
	NONE,
	APPROACHING,
	DIALOG_OPEN,
	WAIT_NEXT,
	WAIT_MENU,
	WAIT_INPUT,
	COMPLETE,
	FAILED,
};

enum class PersistentServicePhase : uint8 {
	NONE,
	APPROACHING,
	EXECUTING,
	COMPLETE,
	FAILED,
};

enum class PersistentQuestPhase : uint8 {
	NONE,
	GO_NPC,
	TALK_NPC,
	ACCEPT_QUEST,
	GO_MAP,
	KILL_MONSTER,
	COLLECT_ITEM,
	RETURN_NPC,
	COMPLETE_QUEST,
	CONFIRM_REWARD,
	COMPLETE,
	FAILED,
};

enum class QuestSequenceStepType : uint8 {
	GO_NPC,
	TALK_NPC,
	DIALOG_NEXT,
	DIALOG_MENU_SELECT,
	ACCEPT_QUEST,
	WAIT_QUEST_STATE,
	GO_MAP,
	USE_ITEM,
	KILL_MONSTER,
	COLLECT_ITEM,
	RETURN_NPC,
	COMPLETE_QUEST,
	CONFIRM_REWARD,
};

struct QuestSequenceReward {
	t_itemid item_id = 0;
	int32 count = 0;
};

struct QuestSequenceStep {
	QuestSequenceStepType type = QuestSequenceStepType::WAIT_QUEST_STATE;
	std::string npc_name;
	std::string map;
	std::string expected_dialog;
	int16 x = 0;
	int16 y = 0;
	int32 menu_index = 0;
	int32 quest_id = 0;
	int32 expected_state = INT_MIN;
	int32 mob_id = 0;
	int32 count = 0;
	int16 leash_x = -1;
	int16 leash_y = -1;
	int32 leash_range = 0;
	t_itemid item_id = 0;
	std::vector<QuestSequenceReward> rewards;
	uint64 minimum_base_exp_delta = 0;
	uint64 minimum_job_exp_delta = 0;
	int32 minimum_zeny_delta = 0;
	std::string destination_type;
	std::string expected_arrival;
	std::vector<PersistentNavigationStep> route;
	uint32 route_retry_limit = 3;
	uint32 route_timeout_ms = 120000;
};

struct QuestSequenceRequest {
	uint64 task_id = 0;
	std::string sequence_id;
	std::vector<QuestSequenceStep> steps;
	std::unordered_map<t_itemid, uint32> item_baseline;
	uint64 base_exp_baseline = 0;
	uint64 job_exp_baseline = 0;
	uint16 base_level_baseline = 0;
	uint16 job_level_baseline = 0;
	uint16 class_baseline = 0;
	int32 zeny_baseline = 0;
};

struct PersistentAgentRuntime {
	PersistentAgentRecord record;
	map_session_data* sd = nullptr;
	bool auth_pending = false;
	bool resident = false;
	bool releasing = false;
	bool farm_active = false;
	bool loot_enabled = false;
	bool skill_enabled = false;
	bool survival_enabled = false;
	bool death_recovery_enabled = false;
	bool dead = false;
	bool respawning = false;
	bool post_respawn_recovery = false;
	bool recovering = false;
	bool recovery_sitting = false;
	bool recover_hp = false;
	bool recover_sp = false;
	bool recovery_fallback_logged = false;
	bool navigation_active = false;
	bool navigation_destination_reached = false;
	bool navigation_walk_started = false;
	bool navigation_same_map_portal_armed = false;
	bool npc_active = false;
	bool npc_walk_started = false;
	bool service_active = false;
	bool service_walk_started = false;
	bool quest_active = false;
	bool quest_sequence_active = false;
	bool quest_navigation_active = false;
	bool quest_walk_started = false;
	bool quest_save_pending = false;
	PersistentNpcPhase npc_phase = PersistentNpcPhase::NONE;
	PersistentServicePhase service_phase = PersistentServicePhase::NONE;
	PersistentQuestPhase quest_phase = PersistentQuestPhase::NONE;
	uint16 skill_id = 0;
	uint16 skill_level = 0;
	int32 target_id = 0;
	std::unordered_map<int32, t_tick> blocked_targets;
	int32 loot_id = 0;
	int32 blocked_loot_id = 0;
	t_tick blocked_loot_until = 0;
	int32 target_mob_id = 0;
	int32 target_range = 60;
	int16 target_leash_x = -1;
	int16 target_leash_y = -1;
	int32 target_leash_range = 0;
	uint32 kills = 0;
	uint32 pickups = 0;
	uint32 pickup_failures = 0;
	uint32 loot_walks = 0;
	uint32 vanished_loot = 0;
	uint32 skill_casts = 0;
	uint32 skill_hits = 0;
	uint32 skill_kills = 0;
	uint32 skill_fallbacks = 0;
	uint32 skill_range_waits = 0;
	int32 skill_involved_target_id = 0;
	int32 pending_skill_target_id = 0;
	uint32 pending_skill_hp = 0;
	t_tick last_skill_cast_tick = 0;
	t_tick next_recovery_action_tick = 0;
	t_tick next_respawn_tick = 0;
	uint32 hp_recoveries = 0;
	uint32 sp_recoveries = 0;
	uint32 recovery_skill_casts = 0;
	uint32 sit_recoveries = 0;
	uint32 recovery_failures = 0;
	uint32 death_cycles = 0;
	uint32 respawn_attempts = 0;
	uint32 respawn_failures = 0;
	uint32 navigation_step = 0;
	uint32 navigation_retries = 0;
	uint32 navigation_total_retries = 0;
	uint32 navigation_retry_limit = 3;
	uint32 navigation_timeout_ms = 120000;
	uint64 navigation_token = 0;
	uint64 quest_navigation_token = 0;
	uint64 quest_navigation_task_id = 0;
	uint32 quest_navigation_sequence_step = 0;
	int16 navigation_last_x = 0;
	int16 navigation_last_y = 0;
	uint16 navigation_last_mapindex = 0;
	t_tick navigation_last_progress_tick = 0;
	t_tick navigation_started_tick = 0;
	t_tick npc_started_tick = 0;
	t_tick npc_last_progress_tick = 0;
	int16 npc_last_x = 0;
	int16 npc_last_y = 0;
	int32 npc_id = 0;
	uint32 npc_retries = 0;
	uint32 npc_dialog_completions = 0;
	uint32 npc_menu_selections = 0;
	uint32 npc_cancels = 0;
	uint32 service_retries = 0;
	uint32 service_transactions = 0;
	t_tick service_started_tick = 0;
	t_tick service_last_progress_tick = 0;
	int16 service_last_x = 0;
	int16 service_last_y = 0;
	t_itemid service_item_id = 0;
	int32 service_quantity = 0;
	int16 service_destination_x = 0;
	int16 service_destination_y = 0;
	uint64 quest_task_id = 0;
	int32 quest_id = 0;
	int32 quest_required_id = 0;
	int32 quest_target_count = 0;
	int16 quest_objective_x = 0;
	int16 quest_objective_y = 0;
	t_itemid quest_collect_item_id = 0;
	int32 quest_collect_count = 0;
	uint32 quest_initial_collect_amount = 0;
	t_itemid quest_reward_item_id = 0;
	int32 quest_reward_item_count = 0;
	uint32 quest_initial_reward_amount = 0;
	uint64 quest_initial_base_exp = 0;
	uint64 quest_initial_job_exp = 0;
	int32 quest_initial_zeny = 0;
	uint32 quest_retries = 0;
	uint32 quest_sequence_step = 0;
	t_tick quest_phase_started_tick = 0;
	uint64 initial_base_exp = 0;
	uint64 initial_job_exp = 0;
	bool scan_logged = false;
	std::string target_map;
	std::string navigation_resume_mode;
	std::string navigation_resume_map;
	std::string navigation_resume_rules;
	std::vector<PersistentNavigationStep> navigation_route;
	std::string npc_name;
	std::string npc_map;
	std::string npc_goal;
	std::string service_action;
	std::string service_command_id;
	std::string service_npc_name;
	std::string service_map;
	std::string service_destination_map;
	std::string quest_command_id;
	std::string quest_npc_name;
	std::string quest_npc_map;
	std::string quest_objective_map;
	std::string quest_rules;
	std::string quest_sequence_id;
	t_tick quest_sequence_started_tick = 0;
	std::string quest_navigation_sequence_id;
	std::vector<QuestSequenceStep> quest_sequence_steps;
	std::unordered_map<t_itemid, uint32> quest_sequence_item_baseline;
	uint64 quest_sequence_base_exp_baseline = 0;
	uint64 quest_sequence_job_exp_baseline = 0;
	uint16 quest_sequence_base_level_baseline = 0;
	uint16 quest_sequence_job_level_baseline = 0;
	uint16 quest_sequence_class_baseline = 0;
	int32 quest_sequence_zeny_baseline = 0;
	std::string claim_command_id;
	std::string release_command_id;
};

std::unordered_map<uint32, PersistentAgentRuntime> runtimes;
std::unordered_set<uint32> allowlist;
std::unordered_set<uint32> character_allowlist;
std::unordered_set<std::string> farm_map_allowlist;
std::unordered_set<int32> farm_mob_allowlist;
std::unordered_set<std::string> navigation_map_allowlist;
std::unordered_set<std::string> npc_map_allowlist;
std::unordered_set<std::string> npc_allowlist;
std::unordered_set<std::string> service_map_allowlist;
std::unordered_set<std::string> service_npc_allowlist;
std::unordered_set<std::string> service_destination_allowlist;
std::unordered_set<t_itemid> service_item_allowlist;
std::unordered_set<int32> quest_id_allowlist;
std::unordered_set<uint64> quest_task_allowlist;
std::unordered_set<t_itemid> quest_reward_item_allowlist;
std::unordered_set<std::string> quest_sequence_allowlist;
std::unordered_set<uint16> skill_allowlist;
std::vector<t_itemid> hp_recovery_items;
std::vector<t_itemid> sp_recovery_items;
std::vector<uint16> recovery_skill_allowlist;
bool configured = false;
bool enabled = false;
bool shutting_down = false;
bool timer_registered = false;
bool char_server_available = false;
bool loot_capability_enabled = false;
bool skill_capability_enabled = false;
bool survival_capability_enabled = false;
bool death_recovery_capability_enabled = false;
bool navigation_capability_enabled = false;
bool npc_capability_enabled = false;
bool service_capability_enabled = false;
bool quest_capability_enabled = false;
std::string runtime_instance_id;
int32 hp_threshold_pct = 30;
int32 hp_safe_pct = 60;
int32 sp_threshold_pct = 20;
int32 sp_safe_pct = 40;
int32 respawn_delay_ms = 2000;
int32 respawn_max_attempts = 3;
int32 navigation_max_retries = 3;
int32 navigation_stuck_ms = 3000;
int32 npc_timeout_ms = 15000;
int32 npc_max_retries = 3;
int32 service_timeout_ms = 15000;
int32 service_max_retries = 3;
int32 quest_timeout_ms = 60000;
int32 quest_max_retries = 3;
int32 poll_ms = 1000;

struct PersistentAgentTargetSearch {
	map_session_data* sd;
	mob_data* target;
	int32 mob_id;
	int32 distance;
	uint32 scanned;
	uint32 matching;
	const std::unordered_map<int32, t_tick>* blocked;
	int16 leash_x;
	int16 leash_y;
	int32 leash_range;
};

struct PersistentAgentLootSearch {
	map_session_data* sd;
	flooritem_data* item;
	int32 distance;
	int32 blocked_id;
	t_tick blocked_until;
};

uint32 inventory_count(const map_session_data* sd) {
	uint32 count = 0;
	for (int32 i = 0; i < MAX_INVENTORY; ++i)
		if (sd->inventory.u.items_inventory[i].nameid != 0)
			count++;
	return count;
}

uint32 equipment_count(const map_session_data* sd) {
	uint32 count = 0;
	for (int32 i = 0; i < MAX_INVENTORY; ++i)
		if (sd->inventory.u.items_inventory[i].nameid != 0 && sd->inventory.u.items_inventory[i].equip != 0)
			count++;
	return count;
}

template <typename T>
void parse_numeric_list(const char* text, std::vector<T>& output, uint32 maximum) {
	if (text == nullptr)
		return;
	std::stringstream values(text);
	std::string value;
	while (std::getline(values, value, ',')) {
		const uint32 parsed = static_cast<uint32>(strtoul(value.c_str(), nullptr, 10));
		if (parsed != 0 && parsed <= maximum)
			output.push_back(static_cast<T>(parsed));
	}
}

int32 configured_percent(const char* name, int32 fallback) {
	const char* value = getenv(name);
	if (value == nullptr)
		return fallback;
	return std::max(1, std::min(100, atoi(value)));
}

void load_config() {
	if (configured)
		return;
	configured = true;
	const char* enabled_value = getenv("PERSISTENT_AGENT_ENABLED");
	enabled = enabled_value != nullptr && strcmp(enabled_value, "1") == 0;
	const char* loot_value = getenv("PERSISTENT_AGENT_LOOT_ENABLED");
	loot_capability_enabled = loot_value != nullptr && strcmp(loot_value, "1") == 0;
	const char* skill_value = getenv("PERSISTENT_AGENT_SKILL_ENABLED");
	skill_capability_enabled = skill_value != nullptr && strcmp(skill_value, "1") == 0;
	const char* survival_value = getenv("PERSISTENT_AGENT_SURVIVAL_ENABLED");
	survival_capability_enabled = survival_value != nullptr && strcmp(survival_value, "1") == 0;
	const char* death_recovery_value = getenv("PERSISTENT_AGENT_DEATH_RECOVERY_ENABLED");
	death_recovery_capability_enabled = death_recovery_value != nullptr && strcmp(death_recovery_value, "1") == 0;
	const char* navigation_value = getenv("PERSISTENT_AGENT_NAVIGATION_ENABLED");
	navigation_capability_enabled = navigation_value != nullptr && strcmp(navigation_value, "1") == 0;
	const char* npc_value = getenv("PERSISTENT_AGENT_NPC_ENABLED");
	npc_capability_enabled = npc_value != nullptr && strcmp(npc_value, "1") == 0;
	const char* service_value = getenv("PERSISTENT_AGENT_SERVICE_ENABLED");
	service_capability_enabled = service_value != nullptr && strcmp(service_value, "1") == 0;
	const char* quest_value = getenv("PERSISTENT_AGENT_QUEST_ENABLED");
	quest_capability_enabled = quest_value != nullptr && strcmp(quest_value, "1") == 0;
	hp_threshold_pct = configured_percent("PERSISTENT_AGENT_HP_THRESHOLD_PCT", hp_threshold_pct);
	hp_safe_pct = configured_percent("PERSISTENT_AGENT_HP_SAFE_PCT", hp_safe_pct);
	sp_threshold_pct = configured_percent("PERSISTENT_AGENT_SP_THRESHOLD_PCT", sp_threshold_pct);
	sp_safe_pct = configured_percent("PERSISTENT_AGENT_SP_SAFE_PCT", sp_safe_pct);
	hp_safe_pct = std::max(hp_threshold_pct, hp_safe_pct);
	sp_safe_pct = std::max(sp_threshold_pct, sp_safe_pct);
	parse_numeric_list(getenv("PERSISTENT_AGENT_HP_ITEMS"), hp_recovery_items, UINT16_MAX);
	parse_numeric_list(getenv("PERSISTENT_AGENT_SP_ITEMS"), sp_recovery_items, UINT16_MAX);
	parse_numeric_list(getenv("PERSISTENT_AGENT_RECOVERY_SKILLS"), recovery_skill_allowlist, UINT16_MAX);
	const char* respawn_delay_value = getenv("PERSISTENT_AGENT_RESPAWN_DELAY_MS");
	if (respawn_delay_value != nullptr)
		respawn_delay_ms = std::max(250, std::min(30000, atoi(respawn_delay_value)));
	const char* respawn_attempts_value = getenv("PERSISTENT_AGENT_RESPAWN_MAX_ATTEMPTS");
	if (respawn_attempts_value != nullptr)
		respawn_max_attempts = std::max(1, std::min(10, atoi(respawn_attempts_value)));
	const char* navigation_retry_value = getenv("PERSISTENT_AGENT_NAVIGATION_MAX_RETRIES");
	if (navigation_retry_value != nullptr)
		navigation_max_retries = std::max(0, std::min(10, atoi(navigation_retry_value)));
	const char* navigation_stuck_value = getenv("PERSISTENT_AGENT_NAVIGATION_STUCK_MS");
	if (navigation_stuck_value != nullptr)
		navigation_stuck_ms = std::max(1000, std::min(30000, atoi(navigation_stuck_value)));
	const char* npc_timeout_value = getenv("PERSISTENT_AGENT_NPC_TIMEOUT_MS");
	if (npc_timeout_value != nullptr)
		npc_timeout_ms = std::max(1000, std::min(60000, atoi(npc_timeout_value)));
	const char* npc_retries_value = getenv("PERSISTENT_AGENT_NPC_MAX_RETRIES");
	if (npc_retries_value != nullptr)
		npc_max_retries = std::max(0, std::min(10, atoi(npc_retries_value)));
	const char* service_timeout_value = getenv("PERSISTENT_AGENT_SERVICE_TIMEOUT_MS");
	if (service_timeout_value != nullptr)
		service_timeout_ms = std::max(1000, std::min(60000, atoi(service_timeout_value)));
	const char* service_retries_value = getenv("PERSISTENT_AGENT_SERVICE_MAX_RETRIES");
	if (service_retries_value != nullptr)
		service_max_retries = std::max(0, std::min(10, atoi(service_retries_value)));
	const char* quest_timeout_value = getenv("PERSISTENT_AGENT_QUEST_TIMEOUT_MS");
	if (quest_timeout_value != nullptr)
		quest_timeout_ms = std::max(5000, std::min(300000, atoi(quest_timeout_value)));
	const char* quest_retries_value = getenv("PERSISTENT_AGENT_QUEST_MAX_RETRIES");
	if (quest_retries_value != nullptr)
		quest_max_retries = std::max(0, std::min(10, atoi(quest_retries_value)));
	const char* poll_value = getenv("PERSISTENT_AGENT_POLL_MS");
	if (poll_value != nullptr)
		poll_ms = std::max(250, std::min(10000, atoi(poll_value)));
	const char* allowlist_value = getenv("PERSISTENT_AGENT_ALLOWLIST");
	if (allowlist_value != nullptr) {
		std::stringstream values(allowlist_value);
		std::string value;
		while (std::getline(values, value, ',')) {
			const uint32 account_id = static_cast<uint32>(strtoul(value.c_str(), nullptr, 10));
			if (account_id != 0)
				allowlist.insert(account_id);
		}
	}
	const char* character_allowlist_value = getenv("PERSISTENT_AGENT_CID_ALLOWLIST");
	if (character_allowlist_value != nullptr) {
		std::stringstream values(character_allowlist_value);
		std::string value;
		while (std::getline(values, value, ',')) {
			const uint32 char_id = static_cast<uint32>(strtoul(value.c_str(), nullptr, 10));
			if (char_id != 0)
				character_allowlist.insert(char_id);
		}
	}
	const char* map_value = getenv("PERSISTENT_AGENT_FARM_MAPS");
	if (map_value != nullptr) {
		std::stringstream values(map_value);
		std::string value;
		while (std::getline(values, value, ','))
			if (!value.empty())
				farm_map_allowlist.insert(value);
	}
	const char* mob_value = getenv("PERSISTENT_AGENT_FARM_MOBS");
	if (mob_value != nullptr) {
		std::stringstream values(mob_value);
		std::string value;
		while (std::getline(values, value, ',')) {
			const int32 mob_id = atoi(value.c_str());
			if (mob_id > 0)
				farm_mob_allowlist.insert(mob_id);
		}
	}
	const char* navigation_maps_value = getenv("PERSISTENT_AGENT_NAVIGATION_MAPS");
	if (navigation_maps_value != nullptr) {
		std::stringstream values(navigation_maps_value);
		std::string value;
		while (std::getline(values, value, ','))
			if (!value.empty())
				navigation_map_allowlist.insert(value);
	}
	const char* npc_maps_value = getenv("PERSISTENT_AGENT_NPC_MAPS");
	if (npc_maps_value != nullptr) {
		std::stringstream values(npc_maps_value);
		std::string value;
		while (std::getline(values, value, ','))
			if (!value.empty())
				npc_map_allowlist.insert(value);
	}
	const char* npc_names_value = getenv("PERSISTENT_AGENT_NPCS");
	if (npc_names_value != nullptr) {
		std::stringstream values(npc_names_value);
		std::string value;
		while (std::getline(values, value, ','))
			if (!value.empty())
				npc_allowlist.insert(value);
	}
	const char* service_maps_value = getenv("PERSISTENT_AGENT_SERVICE_MAPS");
	if (service_maps_value != nullptr) {
		std::stringstream values(service_maps_value);
		std::string value;
		while (std::getline(values, value, ','))
			if (!value.empty())
				service_map_allowlist.insert(value);
	}
	const char* service_npcs_value = getenv("PERSISTENT_AGENT_SERVICE_NPCS");
	if (service_npcs_value != nullptr) {
		std::stringstream values(service_npcs_value);
		std::string value;
		while (std::getline(values, value, ','))
			if (!value.empty())
				service_npc_allowlist.insert(value);
	}
	const char* service_destinations_value = getenv("PERSISTENT_AGENT_SERVICE_DESTINATIONS");
	if (service_destinations_value != nullptr) {
		std::stringstream values(service_destinations_value);
		std::string value;
		while (std::getline(values, value, ','))
			if (!value.empty())
				service_destination_allowlist.insert(value);
	}
	const char* service_items_value = getenv("PERSISTENT_AGENT_SERVICE_ITEMS");
	if (service_items_value != nullptr) {
		std::stringstream values(service_items_value);
		std::string value;
		while (std::getline(values, value, ',')) {
			const uint32 item_id = static_cast<uint32>(strtoul(value.c_str(), nullptr, 10));
			if (item_id != 0)
				service_item_allowlist.insert(item_id);
		}
	}
	const char* quest_ids_value = getenv("PERSISTENT_AGENT_QUEST_IDS");
	if (quest_ids_value != nullptr) {
		std::stringstream values(quest_ids_value);
		std::string value;
		while (std::getline(values, value, ',')) {
			const int32 quest_id = atoi(value.c_str());
			if (quest_id > 0)
				quest_id_allowlist.insert(quest_id);
		}
	}
	const char* quest_tasks_value = getenv("PERSISTENT_AGENT_QUEST_TASKS");
	if (quest_tasks_value != nullptr) {
		std::stringstream values(quest_tasks_value);
		std::string value;
		while (std::getline(values, value, ',')) {
			const uint64 task_id = strtoull(value.c_str(), nullptr, 10);
			if (task_id != 0)
				quest_task_allowlist.insert(task_id);
		}
	}
	const char* quest_sequences_value = getenv("PERSISTENT_AGENT_QUEST_SEQUENCES");
	if (quest_sequences_value != nullptr) {
		std::stringstream values(quest_sequences_value);
		std::string value;
		while (std::getline(values, value, ','))
			if (!value.empty() && value.size() <= 64)
				quest_sequence_allowlist.insert(value);
	}
	const char* quest_rewards_value = getenv("PERSISTENT_AGENT_QUEST_REWARD_ITEMS");
	if (quest_rewards_value != nullptr) {
		std::stringstream values(quest_rewards_value);
		std::string value;
		while (std::getline(values, value, ',')) {
			const t_itemid item_id = static_cast<t_itemid>(strtoul(value.c_str(), nullptr, 10));
			if (item_id != 0)
				quest_reward_item_allowlist.insert(item_id);
		}
	}
	const char* skill_allowlist_value = getenv("PERSISTENT_AGENT_SKILLS");
	if (skill_allowlist_value != nullptr) {
		std::stringstream values(skill_allowlist_value);
		std::string value;
		while (std::getline(values, value, ',')) {
			const int32 skill_id = atoi(value.c_str());
			if (skill_id > 0 && skill_id <= UINT16_MAX)
				skill_allowlist.insert(static_cast<uint16>(skill_id));
		}
	}
}

bool configured_identity_allowlisted(uint32 account_id, uint32 char_id) {
	return allowlist.count(account_id) != 0 || character_allowlist.count(char_id) != 0;
}

bool rollout_permitted(uint32 account_id, uint32 char_id, bool require_eden_course_a,
	const char*& reason, uint64& policy_revision) {
	if (!configured_identity_allowlisted(account_id, char_id)) {
		reason = "ROLLOUT_NOT_ALLOWLISTED";
		return false;
	}
	PersistentAgentRolloutPolicy policy;
	if (!persistent_agent_state_load_rollout_policy(account_id, char_id, policy)) {
		reason = "ROLLOUT_SCHEMA_UNAVAILABLE";
		return false;
	}
	policy_revision = policy.revision;
	if (policy.emergency_disabled) {
		reason = "EMERGENCY_DISABLED";
		return false;
	}
	if (!policy.global_enabled) {
		reason = "ROLLOUT_DISABLED";
		return false;
	}
	if (!policy.identity_allowlisted) {
		reason = "ROLLOUT_NOT_ALLOWLISTED";
		return false;
	}
	if (require_eden_course_a && !policy.eden_course_a_enabled) {
		reason = "EDEN_COURSE_A_DISABLED";
		return false;
	}
	reason = nullptr;
	return true;
}

bool parse_farm_payload(const std::string& text, std::string& target_map, int32& mob_id, bool& loot_enabled,
	bool& skill_enabled, uint16& skill_id, bool& survival_enabled, bool& death_recovery_enabled) {
	try {
		const nlohmann::json payload = nlohmann::json::parse(text);
		if (!payload.is_object() || !payload.contains("targetMap") || !payload["targetMap"].is_string() ||
			!payload.contains("mobId") || !payload["mobId"].is_number_integer())
			return false;
		target_map = payload["targetMap"].get<std::string>();
		mob_id = payload["mobId"].get<int32>();
		loot_enabled = payload.value("lootEnabled", false);
		skill_enabled = payload.value("skillEnabled", false);
		survival_enabled = payload.value("survivalEnabled", false);
		death_recovery_enabled = payload.value("deathRecoveryEnabled", false);
		const int32 requested_skill_id = payload.value("skillId", 0);
		if (requested_skill_id < 0 || requested_skill_id > UINT16_MAX)
			return false;
		skill_id = static_cast<uint16>(requested_skill_id);
	} catch (...) {
		return false;
	}
	return !target_map.empty() && target_map.size() <= 31 && mob_id > 0 &&
		farm_map_allowlist.count(target_map) != 0 && farm_mob_allowlist.count(mob_id) != 0 &&
		map_mapname2mapid(target_map.c_str()) >= 0 && mob_db.find(mob_id) != nullptr &&
		(!skill_enabled || (skill_id != 0 && skill_allowlist.count(skill_id) != 0 && skill_db.exists(skill_id)));
}

bool parse_navigation_payload(const std::string& text, std::vector<PersistentNavigationStep>& route,
	std::string& destination_map, std::string& resume_mode, std::string& resume_map,
	std::string& resume_rules) {
	try {
		const nlohmann::json payload = nlohmann::json::parse(text);
		if (!payload.is_object() || !payload.contains("route") || !payload["route"].is_array() ||
			payload["route"].empty() || payload["route"].size() > 16)
			return false;
		for (const auto& value : payload["route"]) {
			if (!value.is_object() || !value.contains("map") || !value["map"].is_string() ||
				!value.contains("x") || !value["x"].is_number_integer() ||
				!value.contains("y") || !value["y"].is_number_integer())
				return false;
			PersistentNavigationStep step;
			step.map = value["map"].get<std::string>();
			const int32 x = value["x"].get<int32>();
			const int32 y = value["y"].get<int32>();
			step.portal_to = value.value("portalTo", "");
			if (step.map.empty() || step.map.size() > 31 || x < 0 || x > INT16_MAX ||
				y < 0 || y > INT16_MAX || navigation_map_allowlist.count(step.map) == 0 ||
				(!step.portal_to.empty() && (step.portal_to.size() > 31 ||
					navigation_map_allowlist.count(step.portal_to) == 0)))
				return false;
			step.x = static_cast<int16>(x);
			step.y = static_cast<int16>(y);
			route.push_back(step);
		}
		destination_map = route.back().portal_to.empty() ? route.back().map : route.back().portal_to;
		resume_mode = payload.value("_resumeMode", "PERSISTENT_IDLE");
		resume_map = payload.value("_resumeFarmMap", "");
		if (payload.contains("_resumeFarmRules"))
			resume_rules = payload["_resumeFarmRules"].dump();
	} catch (...) {
		return false;
	}
	return navigation_capability_enabled && (resume_mode == "PERSISTENT_IDLE" || resume_mode == "AUTO_FARM" ||
		resume_mode == "AUTO_QUEST");
}

bool parse_npc_payload(const std::string& text, std::string& npc_name, std::string& target_map,
	std::string& goal) {
	try {
		const nlohmann::json payload = nlohmann::json::parse(text);
		if (!payload.is_object() || !payload.contains("npcName") || !payload["npcName"].is_string() ||
			!payload.contains("targetMap") || !payload["targetMap"].is_string())
			return false;
		npc_name = payload["npcName"].get<std::string>();
		target_map = payload["targetMap"].get<std::string>();
		goal = payload.value("goal", "dialog");
	} catch (...) {
		return false;
	}
	return npc_capability_enabled && !npc_name.empty() && npc_name.size() <= 31 &&
		npc_allowlist.count(npc_name) != 0 && !target_map.empty() && target_map.size() <= 31 &&
		npc_map_allowlist.count(target_map) != 0 && map_mapname2mapid(target_map.c_str()) >= 0 &&
		goal == "dialog";
}

struct PersistentServiceRequest {
	std::string npc_name;
	std::string target_map;
	t_itemid item_id = 0;
	int32 quantity = 0;
	std::string destination_map;
	int16 destination_x = 0;
	int16 destination_y = 0;
};

struct PersistentQuestRequest {
	uint64 task_id = 0;
	int32 quest_id = 0;
	int32 required_quest_id = 0;
	std::string npc_name;
	std::string npc_map;
	std::string objective_map;
	int32 mob_id = 0;
	int32 target_count = 0;
	int16 objective_x = 0;
	int16 objective_y = 0;
	t_itemid collect_item_id = 0;
	int32 collect_count = 0;
	t_itemid reward_item_id = 0;
	int32 reward_item_count = 0;
};

bool parse_service_payload(const std::string& action, const std::string& text,
	PersistentServiceRequest& request) {
	try {
		const nlohmann::json payload = nlohmann::json::parse(text);
		if (!payload.is_object() || !payload.contains("npcName") || !payload["npcName"].is_string() ||
			!payload.contains("targetMap") || !payload["targetMap"].is_string())
			return false;
		request.npc_name = payload["npcName"].get<std::string>();
		request.target_map = payload["targetMap"].get<std::string>();
		if (action == "service_shop_buy" || action == "service_shop_sell" ||
			action == "service_storage_deposit" || action == "service_storage_withdraw") {
			if (!payload.contains("itemId") || !payload["itemId"].is_number_unsigned() ||
				!payload.contains("quantity") || !payload["quantity"].is_number_integer())
				return false;
			const uint32 item_id = payload["itemId"].get<uint32>();
			request.quantity = payload["quantity"].get<int32>();
			if (item_id == 0 || service_item_allowlist.count(item_id) == 0 ||
				request.quantity < 1 || request.quantity > MAX_AMOUNT)
				return false;
			const item_data* item = itemdb_search(item_id);
			if (item == nullptr || (request.quantity > 1 && !itemdb_isstackable2(item)))
				return false;
			request.item_id = item_id;
		}
		if (action == "service_save_point" || action == "service_transport") {
			if (!payload.contains("destinationMap") || !payload["destinationMap"].is_string() ||
				!payload.contains("destinationX") || !payload["destinationX"].is_number_integer() ||
				!payload.contains("destinationY") || !payload["destinationY"].is_number_integer())
				return false;
			request.destination_map = payload["destinationMap"].get<std::string>();
			const int32 x = payload["destinationX"].get<int32>();
			const int32 y = payload["destinationY"].get<int32>();
			if (request.destination_map.empty() || request.destination_map.size() > 31 ||
				service_destination_allowlist.count(request.destination_map) == 0 ||
				map_mapname2mapid(request.destination_map.c_str()) < 0 || x < 0 || x > INT16_MAX ||
				y < 0 || y > INT16_MAX)
				return false;
			request.destination_x = static_cast<int16>(x);
			request.destination_y = static_cast<int16>(y);
		}
	} catch (...) {
		return false;
	}
	return service_capability_enabled && !request.npc_name.empty() && request.npc_name.size() <= 31 &&
		service_npc_allowlist.count(request.npc_name) != 0 && !request.target_map.empty() &&
		request.target_map.size() <= 31 && service_map_allowlist.count(request.target_map) != 0 &&
		map_mapname2mapid(request.target_map.c_str()) >= 0;
}

bool parse_quest_payload(const std::string& text, PersistentQuestRequest& request) {
	try {
		const nlohmann::json payload = nlohmann::json::parse(text);
		if (!payload.is_object())
			return false;
		request.task_id = payload.value("taskId", static_cast<uint64>(0));
		request.quest_id = payload.value("questId", 0);
		request.required_quest_id = payload.value("requiredQuestId", 0);
		request.npc_name = payload.value("npcName", "");
		request.npc_map = payload.value("npcMap", "");
		request.objective_map = payload.value("objectiveMap", "");
		request.mob_id = payload.value("mobId", 0);
		request.target_count = payload.value("targetCount", 0);
		const int32 objective_x = payload.value("objectiveX", -1);
		const int32 objective_y = payload.value("objectiveY", -1);
		if (objective_x < 0 || objective_x > INT16_MAX || objective_y < 0 || objective_y > INT16_MAX)
			return false;
		request.objective_x = static_cast<int16>(objective_x);
		request.objective_y = static_cast<int16>(objective_y);
		request.collect_item_id = static_cast<t_itemid>(payload.value("collectItemId", 0u));
		request.collect_count = payload.value("collectCount", 0);
		request.reward_item_id = static_cast<t_itemid>(payload.value("rewardItemId", 0u));
		request.reward_item_count = payload.value("rewardItemCount", 0);
	} catch (...) {
		return false;
	}
	return quest_capability_enabled && quest_task_allowlist.count(request.task_id) != 0 &&
		quest_id_allowlist.count(request.quest_id) != 0 && quest_search(request.quest_id) != nullptr &&
		!request.npc_name.empty() && request.npc_name.size() <= 31 &&
		npc_allowlist.count(request.npc_name) != 0 && !request.npc_map.empty() &&
		request.npc_map.size() <= 31 && npc_map_allowlist.count(request.npc_map) != 0 &&
		!request.objective_map.empty() && request.objective_map.size() <= 31 &&
		farm_map_allowlist.count(request.objective_map) != 0 && request.mob_id > 0 &&
		farm_mob_allowlist.count(request.mob_id) != 0 && request.target_count > 0 &&
		request.target_count <= 1000 && (request.required_quest_id == 0 ||
		quest_search(request.required_quest_id) != nullptr) &&
		(request.collect_count == 0 || request.collect_item_id != 0) &&
		request.collect_count >= 0 && request.reward_item_count > 0 &&
		quest_reward_item_allowlist.count(request.reward_item_id) != 0;
}

constexpr int32 QUEST_EXPECT_HUNTING_COMPLETE = 100;

bool parse_sequence_step_type(const std::string& value, QuestSequenceStepType& type) {
	if (value == "GO_NPC") type = QuestSequenceStepType::GO_NPC;
	else if (value == "TALK_NPC") type = QuestSequenceStepType::TALK_NPC;
	else if (value == "DIALOG_NEXT") type = QuestSequenceStepType::DIALOG_NEXT;
	else if (value == "DIALOG_MENU_SELECT") type = QuestSequenceStepType::DIALOG_MENU_SELECT;
	else if (value == "ACCEPT_QUEST") type = QuestSequenceStepType::ACCEPT_QUEST;
	else if (value == "WAIT_QUEST_STATE") type = QuestSequenceStepType::WAIT_QUEST_STATE;
	else if (value == "GO_MAP") type = QuestSequenceStepType::GO_MAP;
	else if (value == "USE_ITEM") type = QuestSequenceStepType::USE_ITEM;
	else if (value == "KILL_MONSTER") type = QuestSequenceStepType::KILL_MONSTER;
	else if (value == "COLLECT_ITEM") type = QuestSequenceStepType::COLLECT_ITEM;
	else if (value == "RETURN_NPC") type = QuestSequenceStepType::RETURN_NPC;
	else if (value == "COMPLETE_QUEST") type = QuestSequenceStepType::COMPLETE_QUEST;
	else if (value == "CONFIRM_REWARD") type = QuestSequenceStepType::CONFIRM_REWARD;
	else return false;
	return true;
}

bool parse_sequence_expected_state(const std::string& value, int32& state) {
	if (value == "ABSENT") state = -1;
	else if (value == "ACTIVE") state = Q_ACTIVE;
	else if (value == "COMPLETE") state = Q_COMPLETE;
	else if (value == "HUNTING_COMPLETE") state = QUEST_EXPECT_HUNTING_COMPLETE;
	else return false;
	return true;
}

bool valid_sequence_map(const std::string& map) {
	return !map.empty() && map.size() <= 31 && map_mapname2mapid(map.c_str()) >= 0 &&
		(farm_map_allowlist.count(map) != 0 || navigation_map_allowlist.count(map) != 0 ||
			npc_map_allowlist.count(map) != 0);
}

bool parse_quest_sequence_payload(const std::string& text, QuestSequenceRequest& request) {
	try {
		const nlohmann::json payload = nlohmann::json::parse(text);
		if (!payload.is_object() || !payload.contains("taskId") || !payload["taskId"].is_number_unsigned() ||
			!payload.contains("sequenceId") || !payload["sequenceId"].is_string() ||
			!payload.contains("steps") || !payload["steps"].is_array())
			return false;
		request.task_id = payload["taskId"].get<uint64>();
		request.sequence_id = payload["sequenceId"].get<std::string>();
		if (request.task_id == 0 || quest_task_allowlist.count(request.task_id) == 0 ||
			request.sequence_id.empty() || request.sequence_id.size() > 64 ||
			quest_sequence_allowlist.count(request.sequence_id) == 0 || payload["steps"].empty() ||
			payload["steps"].size() > 128)
			return false;
		for (const nlohmann::json& value : payload["steps"]) {
			if (!value.is_object() || !value.contains("type") || !value["type"].is_string())
				return false;
			QuestSequenceStep step;
			if (!parse_sequence_step_type(value["type"].get<std::string>(), step.type))
				return false;
			step.npc_name = value.value("npcName", "");
			step.map = value.value("map", "");
			step.expected_dialog = value.value("expectedDialogState", "");
			const int32 x = value.value("x", 0);
			const int32 y = value.value("y", 0);
			if (x < 0 || x > INT16_MAX || y < 0 || y > INT16_MAX)
				return false;
			step.x = static_cast<int16>(x);
			step.y = static_cast<int16>(y);
			step.menu_index = value.value("index", 0);
			step.quest_id = value.value("questId", 0);
			step.mob_id = value.value("mobId", 0);
			step.count = value.value("count", 0);
			const int32 leash_x = value.value("leashX", -1);
			const int32 leash_y = value.value("leashY", -1);
			step.leash_range = value.value("leashRange", 0);
			if (leash_x < -1 || leash_x > INT16_MAX || leash_y < -1 || leash_y > INT16_MAX)
				return false;
			step.leash_x = static_cast<int16>(leash_x);
			step.leash_y = static_cast<int16>(leash_y);
			step.item_id = static_cast<t_itemid>(value.value("itemId", 0u));
			const bool navigation_step = step.type == QuestSequenceStepType::GO_NPC ||
				step.type == QuestSequenceStepType::GO_MAP || step.type == QuestSequenceStepType::RETURN_NPC;
			if (navigation_step) {
				step.destination_type = value.value("destinationType", "");
				step.expected_arrival = value.value("expectedArrivalCondition", "");
				if (!value.contains("route") || !value["route"].is_array() ||
					!value.contains("retryPolicy") || !value["retryPolicy"].is_object())
					return false;
				const nlohmann::json& retry = value["retryPolicy"];
				const int32 retries = retry.value("maxRetries", -1);
				const int32 timeout = retry.value("timeoutMs", -1);
				if (retries < 0 || retries > 10 || timeout < 1000 || timeout > 120000)
					return false;
				step.route_retry_limit = static_cast<uint32>(retries);
				step.route_timeout_ms = static_cast<uint32>(timeout);
				nlohmann::json navigation_rules = {
					{ "route", value["route"] }, { "_resumeMode", "AUTO_QUEST" },
				};
				std::string destination_map;
				std::string resume_mode;
				std::string resume_map;
				std::string resume_rules;
				if (!parse_navigation_payload(navigation_rules.dump(), step.route, destination_map,
					resume_mode, resume_map, resume_rules) || destination_map != step.map)
					return false;
			}
			if (value.contains("expectedState")) {
				if (!value["expectedState"].is_string() ||
					!parse_sequence_expected_state(value["expectedState"].get<std::string>(), step.expected_state))
					return false;
			}
			const bool npc_step = step.type == QuestSequenceStepType::GO_NPC ||
				step.type == QuestSequenceStepType::RETURN_NPC || step.type == QuestSequenceStepType::TALK_NPC;
			if (npc_step && (step.npc_name.empty() || step.npc_name.size() > 31 ||
				npc_allowlist.count(step.npc_name) == 0 || !valid_sequence_map(step.map)))
				return false;
			if (navigation_step && step.type != QuestSequenceStepType::GO_MAP &&
				(step.destination_type != "NPC" ||
				step.expected_arrival != "NPC_INTERACTION_RANGE"))
				return false;
			if ((step.type == QuestSequenceStepType::DIALOG_NEXT ||
				step.type == QuestSequenceStepType::DIALOG_MENU_SELECT) &&
				(step.expected_dialog.empty() || step.expected_dialog.size() > 32))
				return false;
			if (step.type == QuestSequenceStepType::DIALOG_MENU_SELECT &&
				(step.menu_index < 1 || step.menu_index > 254))
				return false;
			const bool quest_step = step.type == QuestSequenceStepType::ACCEPT_QUEST ||
				step.type == QuestSequenceStepType::WAIT_QUEST_STATE ||
				step.type == QuestSequenceStepType::KILL_MONSTER ||
				step.type == QuestSequenceStepType::COMPLETE_QUEST;
			if (quest_step && (step.quest_id <= 0 || quest_id_allowlist.count(step.quest_id) == 0 ||
				quest_search(step.quest_id) == nullptr))
				return false;
			if ((step.type == QuestSequenceStepType::ACCEPT_QUEST ||
				step.type == QuestSequenceStepType::WAIT_QUEST_STATE ||
				step.type == QuestSequenceStepType::COMPLETE_QUEST) && step.expected_state == INT_MIN)
				return false;
			if (step.type == QuestSequenceStepType::GO_MAP && (!valid_sequence_map(step.map) ||
				step.destination_type != "MAP_POSITION" || step.expected_arrival != "MAP_POSITION" ||
				step.route.empty() || !step.route.back().portal_to.empty() || step.route.back().map != step.map ||
				step.route.back().x != step.x || step.route.back().y != step.y))
				return false;
			if (step.type == QuestSequenceStepType::KILL_MONSTER) {
				const std::shared_ptr<s_quest_db> definition = quest_search(step.quest_id);
				const bool has_leash = step.leash_x >= 0 || step.leash_y >= 0 || step.leash_range != 0;
				if (!valid_sequence_map(step.map) || step.mob_id <= 0 ||
					farm_mob_allowlist.count(step.mob_id) == 0 || step.count <= 0 || step.count > 1000 ||
					(has_leash && (step.leash_x < 0 || step.leash_y < 0 || step.leash_range < 1 ||
						step.leash_range > 200)) ||
					definition == nullptr || definition->objectives.empty() ||
					definition->objectives[0]->mob_id != step.mob_id ||
					definition->objectives[0]->count != step.count)
					return false;
			}
			if (step.type == QuestSequenceStepType::COLLECT_ITEM &&
				(step.item_id == 0 || step.count <= 0 || step.count > MAX_AMOUNT))
				return false;
			if (step.type == QuestSequenceStepType::USE_ITEM &&
				(step.item_id == 0 || service_item_allowlist.count(step.item_id) == 0))
				return false;
			if (step.type == QuestSequenceStepType::CONFIRM_REWARD) {
				if (!value.contains("expectedRewards") || !value["expectedRewards"].is_array() ||
					value["expectedRewards"].empty() || value["expectedRewards"].size() > 16)
					return false;
				for (const nlohmann::json& reward : value["expectedRewards"]) {
					if (!reward.is_object() || !reward.contains("itemId") ||
						!reward["itemId"].is_number_unsigned() || !reward.contains("count") ||
						!reward["count"].is_number_integer())
						return false;
					QuestSequenceReward parsed;
					parsed.item_id = static_cast<t_itemid>(reward["itemId"].get<uint32>());
					parsed.count = reward["count"].get<int32>();
					if (parsed.item_id == 0 || parsed.count <= 0 ||
						quest_reward_item_allowlist.count(parsed.item_id) == 0)
						return false;
					step.rewards.push_back(parsed);
				}
				step.minimum_base_exp_delta = value.value("minimumBaseExpDelta", static_cast<uint64>(0));
				step.minimum_job_exp_delta = value.value("minimumJobExpDelta", static_cast<uint64>(0));
				step.minimum_zeny_delta = value.value("minimumZenyDelta", 0);
				if (step.minimum_zeny_delta < 0)
					return false;
			}
			request.steps.push_back(std::move(step));
		}
		for (size_t i = 0; i < request.steps.size(); ++i) {
			const QuestSequenceStepType type = request.steps[i].type;
			if (type != QuestSequenceStepType::DIALOG_MENU_SELECT)
				continue;
			size_t checkpoint_index = i + 1;
			while (checkpoint_index < request.steps.size() &&
				request.steps[checkpoint_index].type == QuestSequenceStepType::DIALOG_NEXT)
				checkpoint_index++;
			if (checkpoint_index >= request.steps.size())
				return false;
			const QuestSequenceStepType checkpoint = request.steps[checkpoint_index].type;
			if (checkpoint != QuestSequenceStepType::ACCEPT_QUEST &&
				checkpoint != QuestSequenceStepType::WAIT_QUEST_STATE &&
				checkpoint != QuestSequenceStepType::COMPLETE_QUEST &&
				checkpoint != QuestSequenceStepType::CONFIRM_REWARD)
				return false;
		}
		if (payload.contains("_baseline")) {
			const nlohmann::json& baseline = payload["_baseline"];
			if (!baseline.is_object())
				return false;
			request.base_exp_baseline = baseline.value("baseExp", static_cast<uint64>(0));
			request.job_exp_baseline = baseline.value("jobExp", static_cast<uint64>(0));
			request.base_level_baseline = baseline.value("baseLevel", static_cast<uint16>(0));
			request.job_level_baseline = baseline.value("jobLevel", static_cast<uint16>(0));
			request.class_baseline = baseline.value("class", static_cast<uint16>(0));
			request.zeny_baseline = baseline.value("zeny", 0);
			if (baseline.contains("items") && baseline["items"].is_object())
				for (auto it = baseline["items"].begin(); it != baseline["items"].end(); ++it)
					request.item_baseline[static_cast<t_itemid>(strtoul(it.key().c_str(), nullptr, 10))] =
						it.value().get<uint32>();
		}
	} catch (...) {
		return false;
	}
	return quest_capability_enabled;
}

uint32 inventory_item_amount(const map_session_data* sd, t_itemid item_id) {
	uint32 amount = 0;
	for (int32 i = 0; i < MAX_INVENTORY; ++i)
		if (sd->inventory.u.items_inventory[i].nameid == item_id)
			amount += sd->inventory.u.items_inventory[i].amount;
	return amount;
}

const char* quest_sequence_step_name(QuestSequenceStepType type) {
	switch (type) {
		case QuestSequenceStepType::GO_NPC: return "GO_NPC";
		case QuestSequenceStepType::TALK_NPC: return "TALK_NPC";
		case QuestSequenceStepType::DIALOG_NEXT: return "DIALOG_NEXT";
		case QuestSequenceStepType::DIALOG_MENU_SELECT: return "DIALOG_MENU_SELECT";
		case QuestSequenceStepType::ACCEPT_QUEST: return "ACCEPT_QUEST";
		case QuestSequenceStepType::WAIT_QUEST_STATE: return "WAIT_QUEST_STATE";
		case QuestSequenceStepType::GO_MAP: return "GO_MAP";
		case QuestSequenceStepType::USE_ITEM: return "USE_ITEM";
		case QuestSequenceStepType::KILL_MONSTER: return "KILL_MONSTER";
		case QuestSequenceStepType::COLLECT_ITEM: return "COLLECT_ITEM";
		case QuestSequenceStepType::RETURN_NPC: return "RETURN_NPC";
		case QuestSequenceStepType::COMPLETE_QUEST: return "COMPLETE_QUEST";
		case QuestSequenceStepType::CONFIRM_REWARD: return "CONFIRM_REWARD";
	}
	return "UNKNOWN";
}

std::string quest_sequence_phase(uint32 step) {
	char value[32];
	safesnprintf(value, sizeof(value), "STEP_%03u", step);
	return value;
}

std::string quest_navigation_phase(uint32 step) {
	char value[32];
	safesnprintf(value, sizeof(value), "NAV_%03u", step);
	return value;
}

uint32 quest_sequence_saved_step(const std::string& phase) {
	const bool sequence = phase.size() == 8 && phase.compare(0, 5, "STEP_") == 0;
	const bool navigation = phase.size() == 7 && phase.compare(0, 4, "NAV_") == 0;
	if (!sequence && !navigation)
		return 0;
	char* end = nullptr;
	const unsigned long value = strtoul(phase.c_str() + (sequence ? 5 : 4), &end, 10);
	return end != nullptr && *end == '\0' && value <= UINT32_MAX ? static_cast<uint32>(value) : 0;
}

bool quest_sequence_state_matches(const map_session_data* sd, const QuestSequenceStep& step) {
	const int32 native_state = quest_check(sd, step.quest_id, HAVEQUEST);
	if (step.expected_state == QUEST_EXPECT_HUNTING_COMPLETE)
		return native_state >= 0 && quest_check(sd, step.quest_id, HUNTING) == 2;
	return native_state == step.expected_state;
}

bool quest_sequence_exp_delta(const PersistentAgentRuntime& runtime, bool job, uint64& delta) {
	const uint16 baseline_level = job ? runtime.quest_sequence_job_level_baseline : runtime.quest_sequence_base_level_baseline;
	const uint16 current_level = job ? runtime.sd->status.job_level : runtime.sd->status.base_level;
	const uint64 baseline_exp = job ? runtime.quest_sequence_job_exp_baseline : runtime.quest_sequence_base_exp_baseline;
	const uint64 current_exp = job ? runtime.sd->status.job_exp : runtime.sd->status.base_exp;
	if (baseline_level == 0 || current_level < baseline_level || runtime.sd->status.class_ != runtime.quest_sequence_class_baseline)
		return false;
	uint64 accumulated = current_exp;
	for (uint32 level = baseline_level; level < current_level; ++level) {
		const uint64 required = job ? job_db.get_jobExp(runtime.quest_sequence_class_baseline, level) :
			job_db.get_baseExp(runtime.quest_sequence_class_baseline, level);
		if (required == 0 || UINT64_MAX - accumulated < required)
			return false;
		accumulated += required;
	}
	if (accumulated < baseline_exp)
		return false;
	delta = accumulated - baseline_exp;
	return true;
}

bool quest_sequence_reward_matches(const PersistentAgentRuntime& runtime, const QuestSequenceStep& step) {
	for (const QuestSequenceReward& reward : step.rewards) {
		auto baseline = runtime.quest_sequence_item_baseline.find(reward.item_id);
		if (baseline == runtime.quest_sequence_item_baseline.end() ||
			inventory_item_amount(runtime.sd, reward.item_id) < baseline->second + static_cast<uint32>(reward.count))
			return false;
	}
	uint64 base_delta = 0;
	uint64 job_delta = 0;
	if (!quest_sequence_exp_delta(runtime, false, base_delta) ||
		!quest_sequence_exp_delta(runtime, true, job_delta) ||
		base_delta < step.minimum_base_exp_delta || job_delta < step.minimum_job_exp_delta)
		return false;
	if (step.minimum_zeny_delta > 0 &&
		runtime.sd->status.zeny < runtime.quest_sequence_zeny_baseline + step.minimum_zeny_delta)
		return false;
	return true;
}

bool quest_sequence_checkpoint_matches(const PersistentAgentRuntime& runtime, const QuestSequenceStep& step) {
	switch (step.type) {
		case QuestSequenceStepType::ACCEPT_QUEST:
		case QuestSequenceStepType::WAIT_QUEST_STATE:
		case QuestSequenceStepType::COMPLETE_QUEST:
			return quest_sequence_state_matches(runtime.sd, step);
		case QuestSequenceStepType::KILL_MONSTER:
			return quest_check(runtime.sd, step.quest_id, HUNTING) == 2;
		case QuestSequenceStepType::COLLECT_ITEM: {
			auto baseline = runtime.quest_sequence_item_baseline.find(step.item_id);
			return baseline != runtime.quest_sequence_item_baseline.end() &&
				inventory_item_amount(runtime.sd, step.item_id) >= baseline->second + static_cast<uint32>(step.count);
		}
		case QuestSequenceStepType::CONFIRM_REWARD:
			return quest_sequence_reward_matches(runtime, step);
		default:
			return false;
	}
}

bool quest_sequence_store_baseline(map_session_data* sd, const std::string& input, std::string& output,
	QuestSequenceRequest& request) {
	try {
		nlohmann::json payload = nlohmann::json::parse(input);
		nlohmann::json items = nlohmann::json::object();
		std::unordered_set<t_itemid> observed;
		for (const QuestSequenceStep& step : request.steps) {
			if (step.type == QuestSequenceStepType::COLLECT_ITEM)
				observed.insert(step.item_id);
			for (const QuestSequenceReward& reward : step.rewards)
				observed.insert(reward.item_id);
		}
		for (t_itemid item_id : observed)
			items[std::to_string(item_id)] = inventory_item_amount(sd, item_id);
		payload["_baseline"] = {
			{ "items", items },
			{ "baseExp", sd->status.base_exp },
			{ "jobExp", sd->status.job_exp },
			{ "baseLevel", sd->status.base_level },
			{ "jobLevel", sd->status.job_level },
			{ "class", sd->status.class_ },
			{ "zeny", sd->status.zeny },
		};
		output = payload.dump();
		request = QuestSequenceRequest{};
		return parse_quest_sequence_payload(output, request);
	} catch (...) {
		return false;
	}
}

int32 recovery_item_index(const map_session_data* sd, const std::vector<t_itemid>& item_ids) {
	for (t_itemid item_id : item_ids) {
		const int32 index = pc_search_inventory(sd, item_id);
		if (index >= 0 && sd->inventory.u.items_inventory[index].amount > 0)
			return index;
	}
	return -1;
}

uint32 inventory_item_amount(const map_session_data* sd) {
	uint32 amount = 0;
	for (int32 i = 0; i < MAX_INVENTORY; ++i)
		amount += sd->inventory.u.items_inventory[i].amount;
	return amount;
}

const char* loot_failure_reason(const map_session_data* sd, const flooritem_data* item) {
	const item_data* data = itemdb_search(item->item.nameid);
	if (data != nullptr && sd->weight + data->weight * item->item.amount > sd->max_weight)
		return "OVERWEIGHT";
	const char add_result = pc_checkadditem(sd, item->item.nameid, item->item.amount);
	if (add_result == CHKADDITEM_NEW && pc_inventoryblank(sd) == 0)
		return "INVENTORY_FULL";
	if (add_result == CHKADDITEM_OVERAMOUNT)
		return "ITEM_LIMIT";
	return "NATIVE_PICKUP_REJECTED";
}

int32 find_loot(block_list* bl, va_list ap) {
	PersistentAgentLootSearch* search = va_arg(ap, PersistentAgentLootSearch*);
	flooritem_data* item = BL_CAST(BL_ITEM, bl);
	if (search == nullptr || item == nullptr || item->prev == nullptr || item->m != search->sd->m)
		return 0;
	if (item->first_get_charid != 0 && item->first_get_charid != search->sd->status.char_id)
		return 0;
	if (item->id == search->blocked_id && DIFF_TICK(search->blocked_until, gettick()) > 0)
		return 0;
	const int32 item_distance = distance_bl(search->sd, item);
	if (item_distance < search->distance) {
		search->item = item;
		search->distance = item_distance;
	}
	return 0;
}

bool target_claimed(int32 target_id) {
	for (const auto& pair : runtimes)
		if (pair.second.farm_active && pair.second.target_id == target_id)
			return true;
	return false;
}

int32 find_target(block_list* bl, va_list ap) {
	PersistentAgentTargetSearch* search = va_arg(ap, PersistentAgentTargetSearch*);
	mob_data* md = BL_CAST(BL_MOB, bl);
	if (search == nullptr || md == nullptr)
		return 0;
	search->scanned++;
	if (md->mob_id != search->mob_id)
		return 0;
	search->matching++;
	if (search->blocked != nullptr) {
		auto blocked = search->blocked->find(md->id);
		if (blocked != search->blocked->end() && DIFF_TICK(blocked->second, gettick()) > 0)
			return 0;
	}
	if (
		status_isdead(*md) || target_claimed(md->id) || battle_check_target(search->sd, md, BCT_ENEMY) <= 0)
		return 0;
	if (search->leash_range > 0 &&
		distance_xy(search->leash_x, search->leash_y, md->x, md->y) > search->leash_range)
		return 0;
	const int32 target_distance = distance_bl(search->sd, md);
	if (target_distance < search->distance) {
		search->target = md;
		search->distance = target_distance;
	}
	return 0;
}

int32 quest_walk_toward(map_session_data* sd, int16 target_x, int16 target_y);

bool walk_to_farm_target(PersistentAgentRuntime& runtime, map_session_data* sd, mob_data* md,
	int32 range, uint8 flag) {
	if (unit_is_walking(sd))
		return true;
	if (distance_bl(sd, md) > MAX_WALKPATH && quest_walk_toward(sd, md->x, md->y) != 0)
		return true;
	if (unit_walktobl(sd, md, range, flag))
		return true;
	if (quest_walk_toward(sd, md->x, md->y) != 0)
		return true;
	runtime.blocked_targets[md->id] = gettick() + 5000;
	runtime.target_id = 0;
	runtime.skill_involved_target_id = 0;
	runtime.pending_skill_target_id = 0;
	runtime.pending_skill_hp = 0;
	unit_stop_attack(sd);
	ShowWarning("PersistentAgent: AUTO_FARM_TARGET_INVALIDATED cid=%u target=%d reason=UNREACHABLE.\n",
		runtime.record.char_id, md->id);
	return false;
}

bool percentage_at_or_below(uint32 current, uint32 maximum, int32 percentage) {
	return maximum != 0 && static_cast<uint64>(current) * 100 <= static_cast<uint64>(maximum) * percentage;
}

bool percentage_at_or_above(uint32 current, uint32 maximum, int32 percentage) {
	return maximum == 0 || static_cast<uint64>(current) * 100 >= static_cast<uint64>(maximum) * percentage;
}

void quarantine(PersistentAgentRuntime& runtime, const char* reason);

void finish_recovery(PersistentAgentRuntime& runtime) {
	map_session_data* sd = runtime.sd;
	if (sd == nullptr)
		return;
	if (runtime.recovery_sitting) {
		pc_setstand(sd, true);
		skill_sit(sd, false);
		runtime.sit_recoveries++;
	}
	runtime.recovering = false;
	runtime.post_respawn_recovery = false;
	runtime.recovery_sitting = false;
	runtime.recover_hp = false;
	runtime.recover_sp = false;
	runtime.recovery_fallback_logged = false;
	runtime.next_recovery_action_tick = 0;
	ShowStatus("PersistentAgent: RECOVERY_COMPLETE cid=%u hp=%u/%u sp=%u/%u hp_recoveries=%u sp_recoveries=%u skill_casts=%u sit_recoveries=%u mode=AUTO_FARM.\n",
		runtime.record.char_id, sd->battle_status.hp, sd->battle_status.max_hp,
		sd->battle_status.sp, sd->battle_status.max_sp, runtime.hp_recoveries,
		runtime.sp_recoveries, runtime.recovery_skill_casts, runtime.sit_recoveries);
}

bool try_recovery_item(PersistentAgentRuntime& runtime, const std::vector<t_itemid>& item_ids, bool hp_item) {
	map_session_data* sd = runtime.sd;
	const int32 index = recovery_item_index(sd, item_ids);
	if (index < 0)
		return false;
	const t_itemid item_id = sd->inventory.u.items_inventory[index].nameid;
	const uint32 amount_before = inventory_item_amount(sd, item_id);
	const uint32 hp_before = sd->battle_status.hp;
	const uint32 sp_before = sd->battle_status.sp;
	const int32 result = pc_useitem(sd, index);
	const uint32 amount_after = inventory_item_amount(sd, item_id);
	if (result == 0 || amount_after >= amount_before) {
		runtime.recovery_failures++;
		ShowWarning("PersistentAgent: RECOVERY_ITEM_REJECTED cid=%u item=%u kind=%s amount=%u result=%d failures=%u.\n",
			runtime.record.char_id, item_id, hp_item ? "HP" : "SP", amount_before,
			result, runtime.recovery_failures);
		return false;
	}
	if (hp_item)
		runtime.hp_recoveries++;
	else
		runtime.sp_recoveries++;
	runtime.next_recovery_action_tick = std::max<t_tick>(sd->canuseitem_tick, gettick() + 200);
	ShowStatus("PersistentAgent: RECOVERY_ITEM_USED cid=%u item=%u kind=%s amount=%u->%u hp=%u->%u sp=%u->%u hp_recoveries=%u sp_recoveries=%u.\n",
		runtime.record.char_id, item_id, hp_item ? "HP" : "SP", amount_before, amount_after,
		hp_before, sd->battle_status.hp, sp_before, sd->battle_status.sp,
		runtime.hp_recoveries, runtime.sp_recoveries);
	return true;
}

bool try_recovery_skill(PersistentAgentRuntime& runtime) {
	map_session_data* sd = runtime.sd;
	for (uint16 skill_id : recovery_skill_allowlist) {
		const uint16 skill_level = pc_checkskill(sd, skill_id);
		if (skill_level == 0 || (skill_get_inf(skill_id) & INF_SELF_SKILL) == 0)
			continue;
		const s_skill_condition requirement = skill_get_requirement(sd, skill_id, skill_level);
		if (sd->battle_status.sp < requirement.sp || sd->scd.count(skill_id) != 0 ||
			DIFF_TICK(sd->ud.canact_tick, gettick()) > 0 ||
			!skill_check_condition_castbegin(*sd, skill_id, skill_level))
			continue;
		const uint32 hp_before = sd->battle_status.hp;
		const uint32 sp_before = sd->battle_status.sp;
		if (unit_skilluse_id(sd, sd->id, skill_id, skill_level) == 0)
			continue;
		runtime.recovery_skill_casts++;
		runtime.hp_recoveries++;
		runtime.next_recovery_action_tick = gettick() + 300;
		ShowStatus("PersistentAgent: RECOVERY_SKILL_CAST cid=%u skill=%u lv=%u hp=%u->%u sp=%u->%u casts=%u.\n",
			runtime.record.char_id, skill_id, skill_level, hp_before, sd->battle_status.hp,
			sp_before, sd->battle_status.sp, runtime.recovery_skill_casts);
		return true;
	}
	return false;
}

bool handle_survival(PersistentAgentRuntime& runtime) {
	map_session_data* sd = runtime.sd;
	if ((!runtime.survival_enabled && !runtime.post_respawn_recovery) || sd == nullptr)
		return false;
	if (!runtime.recovering) {
		const bool hp_low = percentage_at_or_below(sd->battle_status.hp, sd->battle_status.max_hp, hp_threshold_pct);
		const bool sp_low = percentage_at_or_below(sd->battle_status.sp, sd->battle_status.max_sp, sp_threshold_pct);
		if (!hp_low && !sp_low)
			return false;
		runtime.recovering = true;
		runtime.recover_hp = hp_low;
		runtime.recover_sp = sp_low;
		runtime.recovery_fallback_logged = false;
		runtime.target_id = 0;
		runtime.loot_id = 0;
		unit_stop_attack(sd);
		unit_stop_walking(sd, USW_ALL);
		ShowStatus("PersistentAgent: RECOVERING_ENTER cid=%u hp=%u/%u threshold=%d safe=%d sp=%u/%u threshold=%d safe=%d entity=1.\n",
			runtime.record.char_id, sd->battle_status.hp, sd->battle_status.max_hp,
			hp_threshold_pct, hp_safe_pct, sd->battle_status.sp, sd->battle_status.max_sp,
			sp_threshold_pct, sp_safe_pct);
	}
	if (runtime.recover_hp && percentage_at_or_above(sd->battle_status.hp, sd->battle_status.max_hp, hp_safe_pct))
		runtime.recover_hp = false;
	if (runtime.recover_sp && percentage_at_or_above(sd->battle_status.sp, sd->battle_status.max_sp, sp_safe_pct))
		runtime.recover_sp = false;
	if (!runtime.recover_hp && !runtime.recover_sp) {
		finish_recovery(runtime);
		return false;
	}
	if (DIFF_TICK(runtime.next_recovery_action_tick, gettick()) > 0)
		return true;
	if (runtime.recovery_sitting) {
		if (!pc_issit(sd)) {
			pc_setsit(sd);
			skill_sit(sd, true);
		}
		return true;
	}
	if (runtime.recover_hp && try_recovery_item(runtime, hp_recovery_items, true))
		return true;
	if (runtime.recover_sp && try_recovery_item(runtime, sp_recovery_items, false))
		return true;
	if (runtime.recover_hp && try_recovery_skill(runtime))
		return true;
	if (!runtime.recovery_fallback_logged) {
		runtime.recovery_fallback_logged = true;
		ShowWarning("PersistentAgent: RECOVERY_FALLBACK cid=%u reason=NO_USABLE_ITEM_OR_SKILL hp=%u/%u sp=%u/%u action=SIT.\n",
			runtime.record.char_id, sd->battle_status.hp, sd->battle_status.max_hp,
			sd->battle_status.sp, sd->battle_status.max_sp);
	}
	pc_setsit(sd);
	skill_sit(sd, true);
	runtime.recovery_sitting = true;
	ShowStatus("PersistentAgent: RECOVERY_SIT cid=%u hp=%u/%u sp=%u/%u.\n",
		runtime.record.char_id, sd->battle_status.hp, sd->battle_status.max_hp,
		sd->battle_status.sp, sd->battle_status.max_sp);
	return true;
}

void clear_death_actions(PersistentAgentRuntime& runtime) {
	map_session_data* sd = runtime.sd;
	runtime.target_id = 0;
	runtime.blocked_targets.clear();
	runtime.loot_id = 0;
	runtime.blocked_loot_id = 0;
	runtime.blocked_loot_until = 0;
	runtime.skill_involved_target_id = 0;
	runtime.pending_skill_target_id = 0;
	runtime.pending_skill_hp = 0;
	runtime.recovering = false;
	runtime.recovery_sitting = false;
	runtime.post_respawn_recovery = false;
	runtime.recover_hp = false;
	runtime.recover_sp = false;
	runtime.recovery_fallback_logged = false;
	runtime.next_recovery_action_tick = 0;
	if (sd != nullptr) {
		unit_stop_attack(sd);
		unit_stop_walking(sd, USW_ALL);
		unit_skillcastcancel(sd, 0);
	}
}

void fail_respawn(PersistentAgentRuntime& runtime, const char* reason) {
	runtime.respawn_failures++;
	runtime.farm_active = false;
	runtime.respawning = false;
	runtime.next_respawn_tick = 0;
	clear_death_actions(runtime);
	if (runtime.sd != nullptr) {
		pc_makesavestatus(runtime.sd);
		chrif_save(runtime.sd, CSAVE_NORMAL | CSAVE_INVENTORY | CSAVE_CART);
	}
	quarantine(runtime, reason);
	ShowError("PersistentAgent: RESPAWN_FAILED cid=%u reason=%s attempts=%u failures=%u entity=1.\n",
		runtime.record.char_id, reason, runtime.respawn_attempts, runtime.respawn_failures);
}

bool attach_map_block(map_session_data* sd) {
	if (sd == nullptr || !sd->state.active)
		return false;
	if (sd->prev != nullptr)
		return map_id2sd(sd->id) == sd;
	map_data* mapdata = map_getmapdata(sd->m);
	if (mapdata == nullptr || map_addblock(sd) != 0)
		return false;
	if (mapdata->users++ == 0 && battle_config.dynamic_mobs)
		map_spawnmobs(sd->m);
	if (!pc_isinvisible(sd))
		mapdata->users_pvp++;
	sd->state.connect_new = 0;
	sd->state.changemap = 0;
	sd->state.rewarp = 0;
	sd->state.warping = 0;
	sd->state.debug_remove_map = 0;
	if (map_id2sd(sd->id) != sd)
		map_addiddb(sd);
	return map_id2sd(sd->id) == sd;
}

bool handle_death(PersistentAgentRuntime& runtime) {
	map_session_data* sd = runtime.sd;
	if (sd == nullptr || !status_isdead(*sd))
		return false;
	if (!runtime.death_recovery_enabled) {
		fail_respawn(runtime, "DEATH_RECOVERY_DISABLED");
		return true;
	}
	if (!runtime.dead) {
		const int32 target_before = runtime.target_id;
		const int32 loot_before = runtime.loot_id;
		const uint16 skill_before = sd->ud.skill_id;
		clear_death_actions(runtime);
		runtime.dead = true;
		runtime.respawning = false;
		runtime.death_cycles++;
		runtime.respawn_attempts = 0;
		runtime.next_respawn_tick = gettick() + respawn_delay_ms;
		ShowStatus("PersistentAgent: DEAD_ENTER cid=%u hp=%u target=%d->0 loot=%d->0 skill=%u->0 cycles=%u fd=%d entity=1.\n",
			runtime.record.char_id, sd->battle_status.hp, target_before, loot_before,
			skill_before, runtime.death_cycles, sd->fd);
		return true;
	}
	if (DIFF_TICK(runtime.next_respawn_tick, gettick()) > 0)
		return true;
	const uint16 save_mapindex = mapindex_name2id(sd->status.save_point.map);
	if (save_mapindex == 0 || map_mapindex2mapid(save_mapindex) < 0) {
		fail_respawn(runtime, "RESPAWN_SAVEPOINT_INVALID");
		return true;
	}
	if (runtime.target_map != sd->status.save_point.map) {
		fail_respawn(runtime, "RESPAWN_NAVIGATION_REQUIRED");
		return true;
	}
	runtime.respawning = true;
	runtime.respawn_attempts++;
	ShowStatus("PersistentAgent: RESPAWNING cid=%u attempt=%u save_map=%s x=%d y=%d.\n",
		runtime.record.char_id, runtime.respawn_attempts, sd->status.save_point.map,
		sd->status.save_point.x, sd->status.save_point.y);
	pc_respawn(sd, CLR_OUTSIGHT);
	if (!status_isdead(*sd) && sd->prev == nullptr)
		attach_map_block(sd);
	if (status_isdead(*sd) || sd->prev == nullptr || sd->fd != 0 || map_id2sd(sd->id) != sd ||
		runtime.target_map != mapindex_id2name(sd->mapindex)) {
		runtime.respawning = false;
		if (runtime.respawn_attempts >= static_cast<uint32>(respawn_max_attempts))
			fail_respawn(runtime, "RESPAWN_NATIVE_FAILED");
		else
			runtime.next_respawn_tick = gettick() + respawn_delay_ms;
		return true;
	}
	runtime.dead = false;
	runtime.respawning = false;
	runtime.post_respawn_recovery = true;
	runtime.recovering = true;
	runtime.recover_hp = runtime.survival_enabled &&
		!percentage_at_or_above(sd->battle_status.hp, sd->battle_status.max_hp, hp_safe_pct);
	runtime.recover_sp = runtime.survival_enabled &&
		!percentage_at_or_above(sd->battle_status.sp, sd->battle_status.max_sp, sp_safe_pct);
	runtime.next_respawn_tick = 0;
	runtime.next_recovery_action_tick = 0;
	ShowStatus("PersistentAgent: RESPAWNED cid=%u map=%s x=%d y=%d hp=%u/%u sp=%u/%u mode=RECOVERING attempts=%u entity=1.\n",
		runtime.record.char_id, mapindex_id2name(sd->mapindex), sd->x, sd->y,
		sd->battle_status.hp, sd->battle_status.max_hp, sd->battle_status.sp,
		sd->battle_status.max_sp, runtime.respawn_attempts);
	return true;
}

void stop_farm_runtime(PersistentAgentRuntime& runtime, bool save) {
	runtime.farm_active = false;
	runtime.target_id = 0;
	runtime.blocked_targets.clear();
	runtime.loot_id = 0;
	runtime.blocked_loot_id = 0;
	runtime.blocked_loot_until = 0;
	runtime.skill_involved_target_id = 0;
	runtime.pending_skill_target_id = 0;
	runtime.pending_skill_hp = 0;
	runtime.recovering = false;
	runtime.recover_hp = false;
	runtime.recover_sp = false;
	runtime.recovery_fallback_logged = false;
	runtime.next_recovery_action_tick = 0;
	runtime.dead = false;
	runtime.respawning = false;
	runtime.post_respawn_recovery = false;
	runtime.next_respawn_tick = 0;
	if (runtime.sd == nullptr)
		return;
	if (runtime.recovery_sitting) {
		pc_setstand(runtime.sd, true);
		skill_sit(runtime.sd, false);
		runtime.recovery_sitting = false;
	}
	unit_stop_attack(runtime.sd);
	unit_stop_walking(runtime.sd, USW_ALL);
	if (save) {
		pc_makesavestatus(runtime.sd);
		chrif_save(runtime.sd, CSAVE_NORMAL | CSAVE_INVENTORY | CSAVE_CART);
	}
}

bool activate_farm_runtime(PersistentAgentRuntime& runtime, const std::string& rules, bool restored) {
	std::string target_map;
	int32 mob_id = 0;
	bool requested_loot = false;
	bool requested_skill = false;
	bool requested_survival = false;
	bool requested_death_recovery = false;
	uint16 requested_skill_id = 0;
	if (runtime.sd == nullptr || runtime.sd->fd != 0 || !runtime.resident ||
		!parse_farm_payload(rules, target_map, mob_id, requested_loot, requested_skill, requested_skill_id,
			requested_survival, requested_death_recovery) ||
		target_map != mapindex_id2name(runtime.sd->mapindex))
		return false;
	runtime.farm_active = true;
	runtime.target_id = 0;
	runtime.blocked_targets.clear();
	runtime.loot_id = 0;
	runtime.blocked_loot_id = 0;
	runtime.blocked_loot_until = 0;
	runtime.loot_enabled = loot_capability_enabled && requested_loot;
	runtime.skill_enabled = skill_capability_enabled && requested_skill;
	runtime.survival_enabled = survival_capability_enabled && requested_survival;
	runtime.death_recovery_enabled = death_recovery_capability_enabled && requested_death_recovery;
	runtime.skill_id = runtime.skill_enabled ? requested_skill_id : 0;
	runtime.skill_level = runtime.skill_enabled ? pc_checkskill(runtime.sd, runtime.skill_id) : 0;
	runtime.target_mob_id = mob_id;
	runtime.target_map = target_map;
	runtime.target_leash_x = -1;
	runtime.target_leash_y = -1;
	runtime.target_leash_range = 0;
	runtime.kills = 0;
	runtime.pickups = 0;
	runtime.pickup_failures = 0;
	runtime.loot_walks = 0;
	runtime.vanished_loot = 0;
	runtime.skill_casts = 0;
	runtime.skill_hits = 0;
	runtime.skill_kills = 0;
	runtime.skill_fallbacks = 0;
	runtime.skill_range_waits = 0;
	runtime.skill_involved_target_id = 0;
	runtime.pending_skill_target_id = 0;
	runtime.pending_skill_hp = 0;
	runtime.last_skill_cast_tick = 0;
	runtime.recovering = false;
	runtime.recovery_sitting = false;
	runtime.dead = false;
	runtime.respawning = false;
	runtime.post_respawn_recovery = false;
	runtime.recover_hp = false;
	runtime.recover_sp = false;
	runtime.recovery_fallback_logged = false;
	runtime.next_recovery_action_tick = 0;
	runtime.next_respawn_tick = 0;
	runtime.hp_recoveries = 0;
	runtime.sp_recoveries = 0;
	runtime.recovery_skill_casts = 0;
	runtime.sit_recoveries = 0;
	runtime.recovery_failures = 0;
	runtime.death_cycles = 0;
	runtime.respawn_attempts = 0;
	runtime.respawn_failures = 0;
	runtime.scan_logged = false;
	runtime.initial_base_exp = runtime.sd->status.base_exp;
	runtime.initial_job_exp = runtime.sd->status.job_exp;
	runtime.record.agent_mode = "AUTO_FARM";
	ShowStatus("PersistentAgent: %s aid=%u cid=%u map=%s mob=%d loot=%d skill=%d skill_lv=%u survival=%d death_recovery=%d hp_threshold=%d hp_safe=%d sp_threshold=%d sp_safe=%d fd=%d entity=1 revision=%" PRIu64 ".\n",
		restored ? "AUTO_FARM_RESTORED" : "AUTO_FARM_STARTED", runtime.record.account_id,
		runtime.record.char_id, target_map.c_str(), mob_id, runtime.loot_enabled ? 1 : 0,
		runtime.skill_id, runtime.skill_level, runtime.survival_enabled ? 1 : 0,
		runtime.death_recovery_enabled ? 1 : 0,
		hp_threshold_pct, hp_safe_pct, sp_threshold_pct, sp_safe_pct,
		runtime.sd->fd, runtime.record.revision);
	return true;
}

bool navigation_step_map_valid(const PersistentNavigationStep& step) {
	const int16 map_id = map_mapname2mapid(step.map.c_str());
	if (map_id < 0)
		return false;
	map_data* mapdata = map_getmapdata(map_id);
	return mapdata != nullptr && step.x >= 0 && step.y >= 0 &&
		step.x < mapdata->xs && step.y < mapdata->ys;
}

npc_data* navigation_warp(const PersistentNavigationStep& step) {
	if (step.portal_to.empty())
		return nullptr;
	map_data* mapdata = map_getmapdata(map_mapname2mapid(step.map.c_str()));
	const uint16 destination = mapindex_name2id(step.portal_to.c_str());
	if (mapdata == nullptr || destination == 0)
		return nullptr;
	for (int32 i = 0; i < mapdata->npc_num_warp; ++i) {
		npc_data* nd = mapdata->npc[i];
		if (nd == nullptr || nd->subtype != NPCTYPE_WARP || nd->u.warp.mapindex != destination)
			continue;
		const int32 radius_x = std::max<int32>(1, nd->u.warp.xs);
		const int32 radius_y = std::max<int32>(1, nd->u.warp.ys);
		if (std::abs(step.x - nd->x) <= radius_x && std::abs(step.y - nd->y) <= radius_y)
			return nd;
	}
	return nullptr;
}

void stop_navigation_runtime(PersistentAgentRuntime& runtime) {
	runtime.navigation_token++;
	runtime.navigation_active = false;
	runtime.navigation_walk_started = false;
	runtime.navigation_same_map_portal_armed = false;
	runtime.navigation_route.clear();
	runtime.navigation_step = 0;
	runtime.navigation_retries = 0;
	runtime.navigation_last_progress_tick = 0;
	runtime.navigation_retry_limit = static_cast<uint32>(navigation_max_retries);
	runtime.navigation_timeout_ms = 120000;
	runtime.quest_navigation_active = false;
	runtime.quest_navigation_token = 0;
	runtime.quest_navigation_task_id = 0;
	runtime.quest_navigation_sequence_step = 0;
	runtime.quest_navigation_sequence_id.clear();
	if (runtime.sd != nullptr) {
		unit_stop_attack(runtime.sd);
		unit_stop_walking(runtime.sd, USW_ALL);
		unit_skillcastcancel(runtime.sd, 0);
	}
}

bool activate_navigation_runtime(PersistentAgentRuntime& runtime, const std::string& rules, bool restored) {
	std::vector<PersistentNavigationStep> route;
	std::string destination_map;
	std::string resume_mode;
	std::string resume_map;
	std::string resume_rules;
	if (runtime.sd == nullptr || runtime.sd->fd != 0 ||
		!parse_navigation_payload(rules, route, destination_map, resume_mode, resume_map, resume_rules))
		return false;
	const std::string current_map = mapindex_id2name(runtime.sd->mapindex);
	uint32 start_step = 0;
	if (restored) {
		bool found = false;
		int32 nearest_distance = INT32_MAX;
		for (uint32 i = 0; i < route.size(); ++i) {
			if (route[i].map != current_map)
				continue;
			const int32 candidate_distance = distance_xy(runtime.sd->x, runtime.sd->y,
				route[i].x, route[i].y);
			if (!found || candidate_distance < nearest_distance ||
				(candidate_distance == nearest_distance && i > start_step)) {
				start_step = i;
				nearest_distance = candidate_distance;
				found = true;
			}
		}
		if (!found)
			return false;
		ShowStatus("PersistentAgent: NAVIGATION_RESTORE_RESUME cid=%u map=%s x=%d y=%d step=%u/%u target=(%d,%d) distance=%d.\n",
			runtime.record.char_id, current_map.c_str(), runtime.sd->x, runtime.sd->y, start_step,
			static_cast<uint32>(route.size()), route[start_step].x, route[start_step].y,
			nearest_distance);
	} else if (route.front().map != current_map) {
		return false;
	}
	stop_farm_runtime(runtime, false);
	runtime.navigation_active = true;
	runtime.navigation_destination_reached = false;
	runtime.navigation_walk_started = false;
	runtime.navigation_same_map_portal_armed = false;
	runtime.navigation_route = std::move(route);
	runtime.navigation_step = start_step;
	runtime.navigation_retries = 0;
	runtime.navigation_total_retries = 0;
	runtime.navigation_last_x = runtime.sd->x;
	runtime.navigation_last_y = runtime.sd->y;
	runtime.navigation_last_mapindex = runtime.sd->mapindex;
	runtime.navigation_last_progress_tick = gettick();
	runtime.navigation_started_tick = gettick();
	runtime.navigation_retry_limit = static_cast<uint32>(navigation_max_retries);
	runtime.navigation_timeout_ms = 120000;
	runtime.navigation_token++;
	runtime.navigation_resume_mode = resume_mode;
	runtime.navigation_resume_map = resume_map;
	runtime.navigation_resume_rules = resume_rules;
	if (resume_mode != "AUTO_QUEST")
		runtime.record.agent_mode = "NAVIGATING";
	unit_stop_attack(runtime.sd);
	unit_stop_walking(runtime.sd, USW_ALL);
	unit_skillcastcancel(runtime.sd, 0);
	ShowStatus("PersistentAgent: %s cid=%u steps=%u step=%u destination=%s resume=%s fd=%d entity=1 revision=%" PRIu64 ".\n",
		restored ? "NAVIGATION_RESTORED" : "NAVIGATION_STARTED", runtime.record.char_id,
		static_cast<uint32>(runtime.navigation_route.size()), runtime.navigation_step,
		destination_map.c_str(), resume_mode.c_str(), runtime.sd->fd, runtime.record.revision);
	return true;
}

void quarantine(PersistentAgentRuntime& runtime, const char* reason);

const char* npc_phase_name(PersistentNpcPhase phase) {
	switch (phase) {
		case PersistentNpcPhase::APPROACHING: return "NPC_APPROACHING";
		case PersistentNpcPhase::DIALOG_OPEN: return "NPC_DIALOG_OPEN";
		case PersistentNpcPhase::WAIT_NEXT: return "NPC_WAIT_NEXT";
		case PersistentNpcPhase::WAIT_MENU: return "NPC_WAIT_MENU";
		case PersistentNpcPhase::WAIT_INPUT: return "NPC_WAIT_INPUT";
		case PersistentNpcPhase::COMPLETE: return "NPC_COMPLETE";
		case PersistentNpcPhase::FAILED: return "NPC_FAILED";
		default: return "NONE";
	}
}

void stop_npc_runtime(PersistentAgentRuntime& runtime, bool close_dialog) {
	runtime.npc_active = false;
	runtime.npc_walk_started = false;
	if (runtime.sd != nullptr) {
		unit_stop_attack(runtime.sd);
		unit_stop_walking(runtime.sd, USW_ALL);
		unit_skillcastcancel(runtime.sd, 0);
		if (close_dialog && (runtime.sd->npc_id != 0 || runtime.sd->st != nullptr))
			pc_close_npc(runtime.sd, 1);
	}
	runtime.npc_id = 0;
}

void update_npc_dialog_phase(PersistentAgentRuntime& runtime) {
	map_session_data* sd = runtime.sd;
	if (sd == nullptr || sd->st == nullptr || sd->npc_id != runtime.npc_id)
		return;
	if (sd->st->state == RERUNLINE && sd->state.menu_or_input) {
		runtime.npc_phase = sd->npc_menu > 0 ? PersistentNpcPhase::WAIT_MENU : PersistentNpcPhase::WAIT_INPUT;
	} else if (sd->st->state == STOP) {
		runtime.npc_phase = PersistentNpcPhase::WAIT_NEXT;
	} else {
		runtime.npc_phase = PersistentNpcPhase::DIALOG_OPEN;
	}
	runtime.npc_started_tick = gettick();
	ShowStatus("PersistentAgent: NPC_PHASE cid=%u npc=%s phase=%s script_state=%d menu=%d entity=1.\n",
		runtime.record.char_id, runtime.npc_name.c_str(), npc_phase_name(runtime.npc_phase),
		sd->st->state, sd->npc_menu);
}

void fail_npc(PersistentAgentRuntime& runtime, const char* reason) {
	const PersistentNpcPhase phase = runtime.npc_phase;
	const uint32 retries = runtime.npc_retries;
	stop_npc_runtime(runtime, true);
	runtime.npc_phase = PersistentNpcPhase::FAILED;
	if (!persistent_agent_state_fail_npc(runtime.record, reason)) {
		quarantine(runtime, "NPC_FAILURE_STATE_CAS_FAILED");
		return;
	}
	pc_makesavestatus(runtime.sd);
	chrif_save(runtime.sd, CSAVE_NORMAL | CSAVE_INVENTORY | CSAVE_CART);
	ShowWarning("PersistentAgent: NPC_FAILED cid=%u npc=%s reason=%s phase=%s retries=%u entity=1 revision=%" PRIu64 ".\n",
		runtime.record.char_id, runtime.npc_name.c_str(), reason, npc_phase_name(phase), retries,
		runtime.record.revision);
}

bool activate_npc_runtime(PersistentAgentRuntime& runtime, const std::string& rules, bool restored) {
	std::string npc_name;
	std::string target_map;
	std::string goal;
	if (runtime.sd == nullptr || runtime.sd->fd != 0 ||
		!parse_npc_payload(rules, npc_name, target_map, goal) ||
		target_map != mapindex_id2name(runtime.sd->mapindex))
		return false;
	stop_farm_runtime(runtime, false);
	stop_navigation_runtime(runtime);
	stop_npc_runtime(runtime, true);
	runtime.npc_active = true;
	runtime.npc_phase = PersistentNpcPhase::APPROACHING;
	runtime.npc_name = npc_name;
	runtime.npc_map = target_map;
	runtime.npc_goal = goal;
	runtime.npc_retries = 0;
	runtime.npc_started_tick = gettick();
	runtime.npc_last_progress_tick = gettick();
	runtime.npc_last_x = runtime.sd->x;
	runtime.npc_last_y = runtime.sd->y;
	runtime.record.agent_mode = "NPC_INTERACTION";
	ShowStatus("PersistentAgent: %s cid=%u npc=%s map=%s goal=%s phase=NPC_APPROACHING fd=%d entity=1 revision=%" PRIu64 ".\n",
		restored ? "NPC_INTERACTION_RESTORED" : "NPC_INTERACTION_STARTED", runtime.record.char_id,
		npc_name.c_str(), target_map.c_str(), goal.c_str(), runtime.sd->fd, runtime.record.revision);
	return true;
}

void stop_service_runtime(PersistentAgentRuntime& runtime, bool close_context) {
	runtime.service_active = false;
	runtime.service_walk_started = false;
	if (runtime.sd != nullptr) {
		unit_stop_attack(runtime.sd);
		unit_stop_walking(runtime.sd, USW_ALL);
		unit_skillcastcancel(runtime.sd, 0);
		if (close_context && runtime.sd->state.storage_flag)
			storage_storageclose(runtime.sd);
		if (close_context && (runtime.sd->npc_id != 0 || runtime.sd->st != nullptr))
			pc_close_npc(runtime.sd, 1);
	}
}

void fail_service(PersistentAgentRuntime& runtime, const char* reason) {
	const std::string action = runtime.service_action;
	const std::string command_id = runtime.service_command_id;
	stop_service_runtime(runtime, true);
	runtime.service_phase = PersistentServicePhase::FAILED;
	if (!persistent_agent_state_fail_service(runtime.record, command_id, reason)) {
		quarantine(runtime, "SERVICE_FAILURE_STATE_CAS_FAILED");
		return;
	}
	pc_makesavestatus(runtime.sd);
	chrif_save(runtime.sd, CSAVE_NORMAL | CSAVE_INVENTORY | CSAVE_CART);
	ShowWarning("PersistentAgent: SERVICE_FAILED cid=%u action=%s reason=%s entity=1 revision=%" PRIu64 ".\n",
		runtime.record.char_id, action.c_str(), reason, runtime.record.revision);
}

bool activate_service_runtime(PersistentAgentRuntime& runtime, const std::string& action,
	const std::string& command_id, const std::string& rules, bool restored) {
	PersistentServiceRequest request;
	if (runtime.sd == nullptr || runtime.sd->fd != 0 || !parse_service_payload(action, rules, request) ||
		request.target_map != mapindex_id2name(runtime.sd->mapindex))
		return false;
	stop_farm_runtime(runtime, false);
	stop_navigation_runtime(runtime);
	stop_npc_runtime(runtime, true);
	stop_service_runtime(runtime, true);
	runtime.service_active = true;
	runtime.service_phase = PersistentServicePhase::APPROACHING;
	runtime.service_action = action;
	runtime.service_command_id = command_id;
	runtime.service_npc_name = request.npc_name;
	runtime.service_map = request.target_map;
	runtime.service_item_id = request.item_id;
	runtime.service_quantity = request.quantity;
	runtime.service_destination_map = request.destination_map;
	runtime.service_destination_x = request.destination_x;
	runtime.service_destination_y = request.destination_y;
	runtime.service_retries = 0;
	runtime.service_started_tick = gettick();
	runtime.service_last_progress_tick = gettick();
	runtime.service_last_x = runtime.sd->x;
	runtime.service_last_y = runtime.sd->y;
	runtime.record.agent_mode = "SERVICE_INTERACTION";
	ShowStatus("PersistentAgent: %s cid=%u action=%s npc=%s map=%s phase=APPROACHING fd=%d entity=1 revision=%" PRIu64 ".\n",
		restored ? "SERVICE_INTERACTION_RESTORED" : "SERVICE_INTERACTION_STARTED",
		runtime.record.char_id, action.c_str(), request.npc_name.c_str(), request.target_map.c_str(),
		runtime.sd->fd, runtime.record.revision);
	return true;
}

int32 storage_item_index(const s_storage& storage, t_itemid item_id) {
	for (int32 i = 0; i < storage.max_amount; ++i)
		if (storage.u.items_storage[i].nameid == item_id)
			return i;
	return -1;
}

uint32 storage_item_amount(const s_storage& storage, t_itemid item_id) {
	uint32 amount = 0;
	for (int32 i = 0; i < storage.max_amount; ++i)
		if (storage.u.items_storage[i].nameid == item_id)
			amount += storage.u.items_storage[i].amount;
	return amount;
}

const char* execute_service(PersistentAgentRuntime& runtime, npc_data* nd) {
	map_session_data* sd = runtime.sd;
	const std::string& action = runtime.service_action;
	if (action == "service_shop_buy") {
		if (nd->subtype != NPCTYPE_SHOP || npc_buysellsel(sd, nd->id, 0) != 0)
			return "SHOP_OPEN_REJECTED";
		const int32 zeny_before = sd->status.zeny;
		const uint32 amount_before = inventory_item_amount(sd, runtime.service_item_id);
		std::vector<s_npc_buy_list> items = { { runtime.service_quantity, runtime.service_item_id } };
		const e_purchase_result result = npc_buylist(sd, items);
		if (result != e_purchase_result::PURCHASE_SUCCEED) {
			if (result == e_purchase_result::PURCHASE_FAIL_MONEY)
				return "INSUFFICIENT_ZENY";
			if (result == e_purchase_result::PURCHASE_FAIL_WEIGHT)
				return "OVERWEIGHT";
			return "BUY_ITEM_OR_CAPACITY_REJECTED";
		}
		if (inventory_item_amount(sd, runtime.service_item_id) != amount_before + runtime.service_quantity ||
			sd->status.zeny >= zeny_before)
			return "BUY_CONFIRMATION_FAILED";
		ShowStatus("PersistentAgent: SERVICE_SHOP_BUY cid=%u item=%u quantity=%d zeny=%d->%d inventory=%u->%u entity=1.\n",
			runtime.record.char_id, runtime.service_item_id, runtime.service_quantity, zeny_before,
			sd->status.zeny, amount_before, inventory_item_amount(sd, runtime.service_item_id));
	} else if (action == "service_shop_sell") {
		const int16 index = pc_search_inventory(sd, runtime.service_item_id);
		if (nd->subtype != NPCTYPE_SHOP || index < 0 || npc_buysellsel(sd, nd->id, 1) != 0)
			return "SELL_ITEM_NOT_FOUND";
		const int32 zeny_before = sd->status.zeny;
		const uint32 amount_before = inventory_item_amount(sd, runtime.service_item_id);
		PACKET_CZ_PC_SELL_ITEMLIST_sub item = {};
		item.index = index + 2;
		item.amount = runtime.service_quantity;
		if (npc_selllist(sd, 1, &item) != 0)
			return "SELL_RESTRICTED_OR_INVALID";
		if (inventory_item_amount(sd, runtime.service_item_id) + runtime.service_quantity != amount_before ||
			sd->status.zeny <= zeny_before)
			return "SELL_CONFIRMATION_FAILED";
		ShowStatus("PersistentAgent: SERVICE_SHOP_SELL cid=%u item=%u quantity=%d zeny=%d->%d inventory=%u->%u entity=1.\n",
			runtime.record.char_id, runtime.service_item_id, runtime.service_quantity, zeny_before,
			sd->status.zeny, amount_before, inventory_item_amount(sd, runtime.service_item_id));
	} else if (action == "service_storage_deposit" || action == "service_storage_withdraw") {
		if (nd->subtype != NPCTYPE_SCRIPT || npc_click(sd, nd) != 0 || !sd->state.storage_flag)
			return "STORAGE_OPEN_REJECTED";
		const uint32 inventory_before = inventory_item_amount(sd, runtime.service_item_id);
		const uint32 storage_before = storage_item_amount(sd->storage, runtime.service_item_id);
		if (action == "service_storage_deposit") {
			const int16 index = pc_search_inventory(sd, runtime.service_item_id);
			if (index < 0)
				return "STORAGE_ITEM_NOT_FOUND";
			storage_storageadd(sd, &sd->storage, index, runtime.service_quantity);
			if (inventory_item_amount(sd, runtime.service_item_id) + runtime.service_quantity != inventory_before ||
				storage_item_amount(sd->storage, runtime.service_item_id) != storage_before + runtime.service_quantity)
				return "STORAGE_DEPOSIT_REJECTED";
		} else {
			const int32 index = storage_item_index(sd->storage, runtime.service_item_id);
			if (index < 0)
				return "STORAGE_ITEM_NOT_FOUND";
			storage_storageget(sd, &sd->storage, index, runtime.service_quantity);
			if (inventory_item_amount(sd, runtime.service_item_id) != inventory_before + runtime.service_quantity ||
				storage_item_amount(sd->storage, runtime.service_item_id) + runtime.service_quantity != storage_before)
				return "STORAGE_WITHDRAW_REJECTED";
		}
		storage_storageclose(sd);
		ShowStatus("PersistentAgent: SERVICE_STORAGE cid=%u action=%s item=%u quantity=%d inventory=%u->%u storage=%u->%u entity=1.\n",
			runtime.record.char_id, action.c_str(), runtime.service_item_id, runtime.service_quantity,
			inventory_before, inventory_item_amount(sd, runtime.service_item_id), storage_before,
			storage_item_amount(sd->storage, runtime.service_item_id));
	} else if (action == "service_save_point") {
		if (nd->subtype != NPCTYPE_SCRIPT || npc_click(sd, nd) != 0)
			return "SAVE_POINT_SERVICE_REJECTED";
		if (runtime.service_destination_map != sd->status.save_point.map ||
			runtime.service_destination_x != sd->status.save_point.x ||
			runtime.service_destination_y != sd->status.save_point.y)
			return "SAVE_POINT_CONFIRMATION_FAILED";
		ShowStatus("PersistentAgent: SERVICE_SAVE_POINT cid=%u map=%s x=%d y=%d entity=1.\n",
			runtime.record.char_id, sd->status.save_point.map, sd->status.save_point.x, sd->status.save_point.y);
	} else if (action == "service_transport") {
		if (nd->subtype != NPCTYPE_SCRIPT || npc_click(sd, nd) != 0)
			return "TRANSPORT_SERVICE_REJECTED";
		if (sd->prev == nullptr && !attach_map_block(sd))
			return "TRANSPORT_ATTACH_FAILED";
		if (runtime.service_destination_map != mapindex_id2name(sd->mapindex) ||
			runtime.service_destination_x != sd->x || runtime.service_destination_y != sd->y)
			return "TRANSPORT_DESTINATION_REJECTED";
		ShowStatus("PersistentAgent: SERVICE_TRANSPORT cid=%u map=%s x=%d y=%d zeny=%d entity=1.\n",
			runtime.record.char_id, mapindex_id2name(sd->mapindex), sd->x, sd->y, sd->status.zeny);
	} else {
		return "SERVICE_ACTION_INVALID";
	}
	return nullptr;
}

void quarantine(PersistentAgentRuntime& runtime, const char* reason);

const char* quest_phase_name(PersistentQuestPhase phase) {
	switch (phase) {
		case PersistentQuestPhase::GO_NPC: return "GO_NPC";
		case PersistentQuestPhase::TALK_NPC: return "TALK_NPC";
		case PersistentQuestPhase::ACCEPT_QUEST: return "ACCEPT_QUEST";
		case PersistentQuestPhase::GO_MAP: return "GO_MAP";
		case PersistentQuestPhase::KILL_MONSTER: return "KILL_MONSTER";
		case PersistentQuestPhase::COLLECT_ITEM: return "COLLECT_ITEM";
		case PersistentQuestPhase::RETURN_NPC: return "RETURN_NPC";
		case PersistentQuestPhase::COMPLETE_QUEST: return "COMPLETE_QUEST";
		case PersistentQuestPhase::CONFIRM_REWARD: return "CONFIRM_REWARD";
		case PersistentQuestPhase::COMPLETE: return "COMPLETE";
		case PersistentQuestPhase::FAILED: return "FAILED";
		default: return "NONE";
	}
}

int32 quest_objective_count(const map_session_data* sd, int32 quest_id) {
	for (int32 i = 0; i < sd->num_quests; ++i)
		if (sd->quest_log[i].quest_id == quest_id)
			return sd->quest_log[i].count[0];
	return 0;
}

void stop_quest_runtime(PersistentAgentRuntime& runtime, bool close_context) {
	runtime.quest_active = false;
	runtime.quest_sequence_active = false;
	runtime.quest_walk_started = false;
	runtime.quest_save_pending = false;
	runtime.quest_sequence_step = 0;
	runtime.quest_sequence_steps.clear();
	runtime.quest_sequence_item_baseline.clear();
	stop_farm_runtime(runtime, false);
	if (runtime.sd != nullptr) {
		unit_stop_attack(runtime.sd);
		unit_stop_walking(runtime.sd, USW_ALL);
		unit_skillcastcancel(runtime.sd, 0);
		if (close_context && (runtime.sd->npc_id != 0 || runtime.sd->st != nullptr))
			pc_close_npc(runtime.sd, 1);
	}
}

bool set_quest_sequence_step(PersistentAgentRuntime& runtime, uint32 step) {
	const std::string phase = quest_sequence_phase(step);
	if (!persistent_agent_state_set_quest_phase(runtime.record, phase.c_str()))
		return false;
	runtime.quest_sequence_step = step;
	runtime.quest_phase_started_tick = gettick();
	runtime.quest_retries = 0;
	runtime.quest_walk_started = false;
	ShowStatus("PersistentAgent: QUEST_SEQUENCE_STEP cid=%u task=%" PRIu64 " sequence=%s step=%u/%u type=%s entity=1 revision=%" PRIu64 ".\n",
		runtime.record.char_id, runtime.quest_task_id, runtime.quest_sequence_id.c_str(), step,
		static_cast<uint32>(runtime.quest_sequence_steps.size()),
		step < runtime.quest_sequence_steps.size() ? quest_sequence_step_name(runtime.quest_sequence_steps[step].type) : "COMPLETE",
		runtime.record.revision);
	return true;
}

bool advance_quest_sequence(PersistentAgentRuntime& runtime) {
	stop_farm_runtime(runtime, false);
	runtime.record.agent_mode = "AUTO_QUEST";
	runtime.quest_save_pending = false;
	if (runtime.sd != nullptr && (runtime.sd->npc_id != 0 || runtime.sd->st != nullptr)) {
		// Dialog steps explicitly drive the native script VM.  A later non-dialog
		// step may only begin after the script has closed its own context.
		const uint32 next = runtime.quest_sequence_step + 1;
		if (next < runtime.quest_sequence_steps.size()) {
			const QuestSequenceStepType type = runtime.quest_sequence_steps[next].type;
			if (type != QuestSequenceStepType::DIALOG_NEXT &&
				type != QuestSequenceStepType::DIALOG_MENU_SELECT &&
				type != QuestSequenceStepType::WAIT_QUEST_STATE &&
				type != QuestSequenceStepType::ACCEPT_QUEST &&
				type != QuestSequenceStepType::COMPLETE_QUEST)
				pc_close_npc(runtime.sd, 1);
		}
	}
	return set_quest_sequence_step(runtime, runtime.quest_sequence_step + 1);
}

bool activate_quest_sequence_runtime(PersistentAgentRuntime& runtime, const std::string& rules, bool restored) {
	QuestSequenceRequest request;
	if (runtime.sd == nullptr || runtime.sd->fd != 0 || !runtime.resident ||
		!parse_quest_sequence_payload(rules, request))
		return false;
	stop_farm_runtime(runtime, false);
	stop_navigation_runtime(runtime);
	stop_npc_runtime(runtime, true);
	stop_service_runtime(runtime, true);
	stop_quest_runtime(runtime, true);
	runtime.quest_active = true;
	runtime.quest_sequence_active = true;
	runtime.quest_task_id = request.task_id;
	runtime.quest_sequence_id = request.sequence_id;
	if (!restored)
		runtime.quest_sequence_started_tick = gettick();
	runtime.quest_sequence_steps = std::move(request.steps);
	runtime.quest_sequence_item_baseline = std::move(request.item_baseline);
	runtime.quest_sequence_base_exp_baseline = request.base_exp_baseline;
	runtime.quest_sequence_job_exp_baseline = request.job_exp_baseline;
	runtime.quest_sequence_base_level_baseline = request.base_level_baseline;
	runtime.quest_sequence_job_level_baseline = request.job_level_baseline;
	runtime.quest_sequence_class_baseline = request.class_baseline;
	runtime.quest_sequence_zeny_baseline = request.zeny_baseline;
	runtime.quest_rules = rules;
	runtime.record.agent_mode = "AUTO_QUEST";
	const bool restoring_navigation = restored && runtime.record.task_phase.size() == 7 &&
		runtime.record.task_phase.compare(0, 4, "NAV_") == 0;
	uint32 step = restored ? quest_sequence_saved_step(runtime.record.task_phase) : 0;
	const uint32 saved_step = step;
	if (step > runtime.quest_sequence_steps.size())
		return false;
	if (restored && !restoring_navigation) {
		// Native quest and inventory state are authoritative.  Checkpoints already
		// completed by the server allow a safe forward-only recovery.  An active
		// navigation phase is already a durable checkpoint; scanning past it can
		// land on dialog-only steps whose script VM frame was intentionally dropped.
		uint32 recovered = step;
		for (uint32 i = step; i < runtime.quest_sequence_steps.size(); ++i)
			if (quest_sequence_checkpoint_matches(runtime, runtime.quest_sequence_steps[i]))
				recovered = i + 1;
		step = recovered;
	}
	runtime.quest_sequence_step = step;
	runtime.quest_phase_started_tick = gettick();
	if (restored && (!restoring_navigation || step != saved_step) &&
		quest_sequence_phase(step) != runtime.record.task_phase &&
		!persistent_agent_state_set_quest_phase(runtime.record, quest_sequence_phase(step).c_str()))
		return false;
	ShowStatus("PersistentAgent: QUEST_SEQUENCE_%s cid=%u task=%" PRIu64 " sequence=%s step=%u/%u fast_forward=%s fd=%d entity=1 revision=%" PRIu64 ".\n",
		restored ? "RESTORED" : "STARTED", runtime.record.char_id, runtime.quest_task_id,
		runtime.quest_sequence_id.c_str(), step, static_cast<uint32>(runtime.quest_sequence_steps.size()),
		restored && step != saved_step ? "yes" : "no",
		runtime.sd->fd, runtime.record.revision);
	return true;
}

bool set_quest_phase(PersistentAgentRuntime& runtime, PersistentQuestPhase phase) {
	if (!persistent_agent_state_set_quest_phase(runtime.record, quest_phase_name(phase)))
		return false;
	runtime.quest_phase = phase;
	runtime.quest_phase_started_tick = gettick();
	runtime.quest_retries = 0;
	runtime.quest_walk_started = false;
	ShowStatus("PersistentAgent: AUTO_QUEST_PHASE cid=%u task=%" PRIu64 " quest=%d phase=%s native_state=%d progress=%d/%d entity=1 revision=%" PRIu64 ".\n",
		runtime.record.char_id, runtime.quest_task_id, runtime.quest_id, quest_phase_name(phase),
		quest_check(runtime.sd, runtime.quest_id, HAVEQUEST),
		quest_objective_count(runtime.sd, runtime.quest_id), runtime.quest_target_count,
		runtime.record.revision);
	return true;
}

void fail_quest(PersistentAgentRuntime& runtime, const char* reason) {
	const PersistentQuestPhase phase = runtime.quest_phase;
	stop_quest_runtime(runtime, true);
	runtime.quest_phase = PersistentQuestPhase::FAILED;
	if (!persistent_agent_state_fail_quest(runtime.record, reason)) {
		quarantine(runtime, "QUEST_FAILURE_STATE_CAS_FAILED");
		return;
	}
	pc_makesavestatus(runtime.sd);
	chrif_save(runtime.sd, CSAVE_NORMAL | CSAVE_INVENTORY | CSAVE_CART);
	persistent_agent_state_record_rollout_event(runtime.record.account_id, runtime.record.char_id,
		"QUEST_FAILURE", reason, runtime.quest_command_id);
	if (reason != nullptr && strstr(reason, "REWARD") != nullptr)
		persistent_agent_state_record_rollout_event(runtime.record.account_id, runtime.record.char_id,
			"REWARD_CONFIRMATION_FAILED", reason, runtime.quest_command_id);
	ShowWarning("PersistentAgent: QUEST_FAILED cid=%u task=%" PRIu64 " quest=%d phase=%s reason=%s entity=1 revision=%" PRIu64 ".\n",
		runtime.record.char_id, runtime.quest_task_id, runtime.quest_id, quest_phase_name(phase),
		reason, runtime.record.revision);
}

bool advance_quest_dialog(PersistentAgentRuntime& runtime) {
	map_session_data* sd = runtime.sd;
	if (sd->st == nullptr || sd->npc_id == 0)
		return true;
	if (sd->st->state == CLOSE)
		npc_scriptcont(sd, sd->npc_id, true);
	else if (sd->st->state == STOP || sd->st->state == RERUNLINE)
		npc_scriptcont(sd, sd->npc_id, false);
	return sd->st == nullptr || sd->npc_id == 0;
}

int32 quest_walk_toward(map_session_data* sd, int16 target_x, int16 target_y) {
	const int32 dx = target_x - sd->x;
	const int32 dy = target_y - sd->y;
	const int32 current_distance = std::max(std::abs(dx), std::abs(dy));
	const int16 direct_x = current_distance <= 12 ? target_x : static_cast<int16>(sd->x + dx * 12 / current_distance);
	const int16 direct_y = current_distance <= 12 ? target_y : static_cast<int16>(sd->y + dy * 12 / current_distance);
	if (unit_walktoxy(sd, direct_x, direct_y, 0) != 0)
		return 1;

	// Keep every movement segment inside rAthena's native walk-path limit.  If
	// the straight segment meets a wall, choose the locally reachable cell that
	// makes the greatest progress toward the durable route destination.
	int16 best_x = sd->x;
	int16 best_y = sd->y;
	int32 best_distance = current_distance;
	uint8 best_path_len = UINT8_MAX;
	for (int16 x = sd->x - 12; x <= sd->x + 12; ++x) {
		for (int16 y = sd->y - 12; y <= sd->y + 12; ++y) {
			if (x == sd->x && y == sd->y)
				continue;
			const int32 candidate_distance = distance_xy(x, y, target_x, target_y);
			if (candidate_distance >= best_distance)
				continue;
			walkpath_data path{};
			if (!path_search(&path, sd->m, sd->x, sd->y, x, y, 0, CELL_CHKNOPASS))
				continue;
			if (candidate_distance < best_distance || path.path_len < best_path_len) {
				best_x = x;
				best_y = y;
				best_distance = candidate_distance;
				best_path_len = path.path_len;
			}
		}
	}
	if (best_x == sd->x && best_y == sd->y)
		return 0;
	return unit_walktoxy(sd, best_x, best_y, 0);
}

bool activate_quest_runtime(PersistentAgentRuntime& runtime, const std::string& rules, bool restored) {
	PersistentQuestRequest request;
	if (runtime.sd == nullptr || runtime.sd->fd != 0 || !runtime.resident ||
		!parse_quest_payload(rules, request))
		return false;
	if (request.required_quest_id != 0 &&
		quest_check(runtime.sd, request.required_quest_id, HAVEQUEST) != Q_COMPLETE)
		return false;
	stop_farm_runtime(runtime, false);
	stop_navigation_runtime(runtime);
	stop_npc_runtime(runtime, true);
	stop_service_runtime(runtime, true);
	stop_quest_runtime(runtime, true);
	runtime.quest_active = true;
	runtime.quest_save_pending = false;
	runtime.quest_task_id = request.task_id;
	runtime.quest_id = request.quest_id;
	runtime.quest_required_id = request.required_quest_id;
	runtime.quest_npc_name = request.npc_name;
	runtime.quest_npc_map = request.npc_map;
	runtime.quest_objective_map = request.objective_map;
	runtime.target_mob_id = request.mob_id;
	runtime.quest_target_count = request.target_count;
	runtime.quest_objective_x = request.objective_x;
	runtime.quest_objective_y = request.objective_y;
	runtime.quest_collect_item_id = request.collect_item_id;
	runtime.quest_collect_count = request.collect_count;
	runtime.quest_reward_item_id = request.reward_item_id;
	runtime.quest_reward_item_count = request.reward_item_count;
	runtime.quest_initial_collect_amount = inventory_item_amount(runtime.sd, request.collect_item_id);
	runtime.quest_initial_reward_amount = inventory_item_amount(runtime.sd, request.reward_item_id);
	runtime.quest_initial_base_exp = runtime.sd->status.base_exp;
	runtime.quest_initial_job_exp = runtime.sd->status.job_exp;
	runtime.quest_initial_zeny = runtime.sd->status.zeny;
	runtime.quest_rules = rules;
	runtime.record.agent_mode = "AUTO_QUEST";
	const int32 state = quest_check(runtime.sd, request.quest_id, HAVEQUEST);
	if (state == Q_COMPLETE) {
		runtime.quest_active = false;
		return persistent_agent_state_complete_quest(runtime.record);
	}
	PersistentQuestPhase phase = PersistentQuestPhase::GO_NPC;
	if (state >= 0)
		phase = quest_check(runtime.sd, request.quest_id, HUNTING) == 2
			? PersistentQuestPhase::RETURN_NPC : PersistentQuestPhase::GO_MAP;
	if (!persistent_agent_state_set_quest_phase(runtime.record, quest_phase_name(phase)))
		return false;
	runtime.quest_phase = phase;
	runtime.quest_phase_started_tick = gettick();
	ShowStatus("PersistentAgent: %s cid=%u task=%" PRIu64 " quest=%d phase=%s native_state=%d progress=%d/%d fd=%d entity=1 revision=%" PRIu64 ".\n",
		restored ? "AUTO_QUEST_RESTORED" : "AUTO_QUEST_STARTED", runtime.record.char_id,
		runtime.quest_task_id, runtime.quest_id, quest_phase_name(phase), state,
		quest_objective_count(runtime.sd, runtime.quest_id), runtime.quest_target_count,
		runtime.sd->fd, runtime.record.revision);
	return true;
}

void quarantine(PersistentAgentRuntime& runtime, const char* reason);

bool quest_navigation_context_matches(const PersistentAgentRuntime& runtime, uint64 token) {
	return runtime.quest_navigation_active && runtime.navigation_active &&
		runtime.navigation_token == token && runtime.quest_navigation_token == token &&
		runtime.quest_active && runtime.quest_sequence_active &&
		runtime.quest_navigation_task_id == runtime.quest_task_id &&
		runtime.quest_navigation_sequence_id == runtime.quest_sequence_id &&
		runtime.quest_navigation_sequence_step == runtime.quest_sequence_step &&
		runtime.record.task_phase == quest_navigation_phase(runtime.quest_sequence_step) &&
		runtime.record.control_owner == "SERVER_AGENT" && runtime.record.ownership_state == "SERVER_AGENT";
}

void discard_stale_quest_navigation(PersistentAgentRuntime& runtime, uint64 token, const char* result) {
	ShowWarning("PersistentAgent: QUEST_NAVIGATION_STALE_RESULT_DISCARDED cid=%u task=%" PRIu64
		" sequence=%s step=%u result=%s token=%" PRIu64 " current_token=%" PRIu64 ".\n",
		runtime.record.char_id, runtime.quest_navigation_task_id,
		runtime.quest_navigation_sequence_id.c_str(), runtime.quest_navigation_sequence_step,
		result, token, runtime.navigation_token);
	stop_navigation_runtime(runtime);
}

void fail_navigation(PersistentAgentRuntime& runtime, const char* reason, uint64 token) {
	const uint32 step = runtime.navigation_step;
	const uint32 retries = runtime.navigation_total_retries;
	if (runtime.quest_navigation_active) {
		if (!quest_navigation_context_matches(runtime, token)) {
			discard_stale_quest_navigation(runtime, token, reason);
			return;
		}
		stop_navigation_runtime(runtime);
		runtime.record.agent_mode = "AUTO_QUEST";
		ShowWarning("PersistentAgent: QUEST_NAVIGATION_ROUTE_FAILED cid=%u reason=%s step=%u retries=%u map=%s x=%d y=%d entity=1.\n",
			runtime.record.char_id, reason, step, retries, mapindex_id2name(runtime.sd->mapindex),
			runtime.sd->x, runtime.sd->y);
		fail_quest(runtime, reason);
		return;
	}
	stop_navigation_runtime(runtime);
	if (!persistent_agent_state_fail_navigation(runtime.record, reason)) {
		quarantine(runtime, "NAVIGATION_FAILURE_STATE_CAS_FAILED");
		return;
	}
	pc_makesavestatus(runtime.sd);
	chrif_save(runtime.sd, CSAVE_NORMAL | CSAVE_INVENTORY | CSAVE_CART);
	ShowWarning("PersistentAgent: ROUTE_FAILED cid=%u reason=%s step=%u retries=%u map=%s x=%d y=%d entity=1 revision=%" PRIu64 ".\n",
		runtime.record.char_id, reason, step, retries, mapindex_id2name(runtime.sd->mapindex),
		runtime.sd->x, runtime.sd->y, runtime.record.revision);
}

void complete_navigation(PersistentAgentRuntime& runtime, uint64 token) {
	const std::string resume_mode = runtime.navigation_resume_mode;
	const std::string resume_map = runtime.navigation_resume_map;
	const std::string resume_rules = runtime.navigation_resume_rules;
	const uint32 retries = runtime.navigation_total_retries;
	const uint32 steps = static_cast<uint32>(runtime.navigation_route.size());
	if (runtime.quest_navigation_active) {
		if (!quest_navigation_context_matches(runtime, token)) {
			discard_stale_quest_navigation(runtime, token, "DESTINATION_REACHED");
			return;
		}
		const QuestSequenceStep& quest_step = runtime.quest_sequence_steps[runtime.quest_sequence_step];
		bool arrived = mapindex_id2name(runtime.sd->mapindex) == quest_step.map;
		if (arrived && (quest_step.type == QuestSequenceStepType::GO_NPC ||
			quest_step.type == QuestSequenceStepType::RETURN_NPC)) {
			npc_data* nd = npc_name2id(quest_step.npc_name.c_str());
			arrived = nd != nullptr && nd->m == runtime.sd->m && distance_bl(runtime.sd, nd) <= 4;
		} else if (arrived) {
			arrived = distance_xy(runtime.sd->x, runtime.sd->y, quest_step.x, quest_step.y) <= 2;
		}
		stop_navigation_runtime(runtime);
		runtime.record.agent_mode = "AUTO_QUEST";
		if (!arrived) {
			fail_quest(runtime, "QUEST_NAVIGATION_ARRIVAL_MISMATCH");
			return;
		}
		ShowStatus("PersistentAgent: QUEST_NAVIGATION_DESTINATION_REACHED cid=%u task=%" PRIu64
			" sequence=%s step=%u map=%s x=%d y=%d route_steps=%u retries=%u entity=1 revision=%" PRIu64 ".\n",
			runtime.record.char_id, runtime.quest_task_id, runtime.quest_sequence_id.c_str(),
			runtime.quest_sequence_step, mapindex_id2name(runtime.sd->mapindex), runtime.sd->x,
			runtime.sd->y, steps, retries, runtime.record.revision);
		if (!advance_quest_sequence(runtime))
			quarantine(runtime, "QUEST_NAVIGATION_STEP_CAS_FAILED");
		return;
	}
	stop_navigation_runtime(runtime);
	pc_makesavestatus(runtime.sd);
	chrif_save(runtime.sd, CSAVE_NORMAL | CSAVE_INVENTORY | CSAVE_CART);
	if (!persistent_agent_state_complete_navigation(runtime.record, resume_mode, resume_map, resume_rules)) {
		quarantine(runtime, "NAVIGATION_COMPLETE_CAS_FAILED");
		return;
	}
	runtime.navigation_destination_reached = true;
	ShowStatus("PersistentAgent: DESTINATION_REACHED cid=%u map=%s x=%d y=%d steps=%u retries=%u resume=%s entity=1 revision=%" PRIu64 ".\n",
		runtime.record.char_id, mapindex_id2name(runtime.sd->mapindex), runtime.sd->x, runtime.sd->y,
		steps, retries, resume_mode.c_str(), runtime.record.revision);
	if (resume_mode == "AUTO_FARM" && !activate_farm_runtime(runtime, resume_rules, true))
		quarantine(runtime, "NAVIGATION_RESUME_FARM_FAILED");
}

void quarantine(PersistentAgentRuntime& runtime, const char* reason) {
	persistent_agent_state_mark_quarantined(runtime.record, reason);
	persistent_agent_state_record_rollout_event(runtime.record.account_id, runtime.record.char_id,
		"QUARANTINED", reason);
	ShowError("PersistentAgent: QUARANTINED aid=%u cid=%u reason=%s.\n",
		runtime.record.account_id, runtime.record.char_id, reason);
}

bool attach(PersistentAgentRuntime& runtime) {
	map_session_data* sd = runtime.sd;
	if (sd == nullptr || !sd->state.active || !sd->state.pc_loaded)
		return false;
	if (!attach_map_block(sd))
		return false;
	if (!persistent_agent_state_mark_resident(runtime.record)) {
		quarantine(runtime, "STATE_CAS_FAILED");
		return false;
	}
	runtime.resident = true;
	if (!runtime.claim_command_id.empty()) {
		if (!persistent_agent_state_confirm_command(runtime.claim_command_id, runtime.record.revision)) {
			quarantine(runtime, "CLAIM_CONFIRM_FAILED");
			return false;
		}
		ShowStatus("PersistentAgent: OWNERSHIP_CONFIRMED command=%s action=claim_agent aid=%u cid=%u revision=%" PRIu64 ".\n",
			runtime.claim_command_id.c_str(), runtime.record.account_id, runtime.record.char_id, runtime.record.revision);
		persistent_agent_state_record_rollout_event(runtime.record.account_id, runtime.record.char_id,
			"AGENT_ACTIVE", nullptr, runtime.claim_command_id);
		runtime.claim_command_id.clear();
	}
	if (runtime.record.agent_mode == "AUTO_FARM") {
		if (!activate_farm_runtime(runtime, runtime.record.target_rules, true)) {
			quarantine(runtime, "AUTO_FARM_RESTORE_INVALID");
			return false;
		}
		return true;
	}
	if (runtime.record.agent_mode == "NAVIGATING") {
		if (!activate_navigation_runtime(runtime, runtime.record.target_rules, true)) {
			quarantine(runtime, "NAVIGATION_RESTORE_INVALID");
			return false;
		}
		return true;
	}
	if (runtime.record.agent_mode == "NPC_INTERACTION") {
		if (!activate_npc_runtime(runtime, runtime.record.target_rules, true)) {
			quarantine(runtime, "NPC_INTERACTION_RESTORE_INVALID");
			return false;
		}
		return true;
	}
	if (runtime.record.agent_mode == "SERVICE_INTERACTION") {
		std::string action;
		try {
			const nlohmann::json rules = nlohmann::json::parse(runtime.record.target_rules);
			action = rules.value("_serviceAction", "");
		} catch (...) {
			action.clear();
		}
		if (runtime.record.task_phase == "executing") {
			runtime.service_action = action;
			runtime.service_command_id = runtime.record.last_command_id;
			fail_service(runtime, "SERVICE_RESTART_AMBIGUOUS");
			return true;
		}
		if (!activate_service_runtime(runtime, action, runtime.record.last_command_id,
			runtime.record.target_rules, true)) {
			quarantine(runtime, "SERVICE_INTERACTION_RESTORE_INVALID");
			return false;
		}
		return true;
	}
	if (runtime.record.agent_mode == "AUTO_QUEST") {
		QuestSequenceRequest sequence;
		const bool is_sequence = parse_quest_sequence_payload(runtime.record.target_rules, sequence);
		if (!(is_sequence
			? activate_quest_sequence_runtime(runtime, runtime.record.target_rules, true)
			: activate_quest_runtime(runtime, runtime.record.target_rules, true))) {
			quarantine(runtime, "AUTO_QUEST_RESTORE_INVALID");
			return false;
		}
		return true;
	}
	ShowStatus("PersistentAgent: IDLE_READY aid=%u cid=%u fd=%d map=%s x=%d y=%d hp=%u/%u sp=%u/%u inventory=%u equipment=%u quests=%u entity=1 revision=%" PRIu64 ".\n",
		sd->status.account_id, sd->status.char_id, sd->fd, mapindex_id2name(sd->mapindex), sd->x, sd->y,
		sd->battle_status.hp, sd->battle_status.max_hp, sd->battle_status.sp, sd->battle_status.max_sp,
		inventory_count(sd), equipment_count(sd), sd->num_quests, runtime.record.revision);
	return true;
}

void release(PersistentAgentRuntime& runtime, bool ownership_prepared = false) {
	if (runtime.releasing)
		return;
	if (!ownership_prepared && !persistent_agent_state_begin_release(runtime.record)) {
		quarantine(runtime, "RELEASE_CAS_FAILED");
		return;
	}
	runtime.releasing = true;
	runtime.resident = false;
	stop_farm_runtime(runtime, false);
	stop_navigation_runtime(runtime);
	if (runtime.npc_active || (runtime.sd != nullptr && (runtime.sd->npc_id != 0 || runtime.sd->st != nullptr))) {
		ShowStatus("PersistentAgent: NPC_ABORTED cid=%u reason=OWNERSHIP_RELEASE entity=1.\n",
			runtime.record.char_id);
		stop_npc_runtime(runtime, true);
	}
	if (runtime.service_active || (runtime.sd != nullptr && runtime.sd->state.storage_flag)) {
		ShowStatus("PersistentAgent: SERVICE_ABORTED cid=%u reason=OWNERSHIP_RELEASE entity=1.\n",
			runtime.record.char_id);
		if (runtime.service_active && !persistent_agent_state_cancel_service_command(runtime.service_command_id,
			runtime.record.revision, "OWNERSHIP_RELEASE"))
			ShowWarning("PersistentAgent: SERVICE_ABORT_COMMAND_UPDATE_FAILED cid=%u command=%s.\n",
				runtime.record.char_id, runtime.service_command_id.c_str());
		stop_service_runtime(runtime, true);
	}
	if (runtime.quest_active) {
		ShowStatus("PersistentAgent: AUTO_QUEST_ABORTED cid=%u reason=OWNERSHIP_RELEASE entity=1.\n",
			runtime.record.char_id);
		stop_quest_runtime(runtime, true);
	}
	if (runtime.sd != nullptr) {
		map_session_data* sd = runtime.sd;
		runtime.sd = nullptr;
		pc_makesavestatus(sd);
		map_quit(sd);
	}
	ShowStatus("PersistentAgent: RELEASE_STARTED aid=%u cid=%u revision=%" PRIu64 ".\n",
		runtime.record.account_id, runtime.record.char_id, runtime.record.revision);
}

bool request_load(PersistentAgentRecord record, const std::string& claim_command_id = std::string()) {
	PersistentAgentRuntime runtime;
	runtime.record = record;
	runtime.claim_command_id = claim_command_id;
	auto inserted = runtimes.emplace(record.char_id, runtime);
	PersistentAgentRuntime& stored = inserted.first->second;
	if (!inserted.second) {
		ShowWarning("PersistentAgent: duplicate CID load rejected cid=%u.\n", record.char_id);
		return false;
	}
	if (!record.character_exists || record.account_id == 0 ||
		!configured_identity_allowlisted(record.account_id, record.char_id)) {
		quarantine(stored, record.character_exists ? "ACCOUNT_NOT_ALLOWLISTED" : "CHARACTER_NOT_FOUND");
		return false;
	}
	if (map_id2sd(record.account_id) != nullptr || chrif_search(record.account_id) != nullptr) {
		quarantine(stored, "DUPLICATE_OWNERSHIP");
		return false;
	}
	const bool recovered_clean_shutdown = stored.record.runtime_state == "CLEAN_SHUTDOWN";
	bool reclaimed_stale_online = false;
	if (!persistent_agent_state_acquire_runtime(stored.record, runtime_instance_id, reclaimed_stale_online)) {
		quarantine(stored, "DUPLICATE_OWNERSHIP");
		return false;
	}
	if (recovered_clean_shutdown)
		persistent_agent_state_record_rollout_event(stored.record.account_id, stored.record.char_id,
			"RESTART_RECOVERY", nullptr);
	if (reclaimed_stale_online)
		ShowStatus("PersistentAgent: CLEAN_SHUTDOWN_RECLAIMED aid=%u cid=%u instance=%s revision=%" PRIu64 ".\n",
			stored.record.account_id, stored.record.char_id, runtime_instance_id.c_str(), stored.record.revision);
	map_session_data* sd = nullptr;
	CREATE(sd, map_session_data, 1);
	new (sd) map_session_data();
	pc_setnewpc(sd, record.account_id, record.char_id, 0, gettick(), record.sex, 0);
	stored.sd = sd;
	stored.auth_pending = true;
	if (!chrif_authreq_server_owned(sd)) {
		stored.sd = nullptr;
		stored.auth_pending = false;
		sd->~map_session_data();
		aFree(sd);
		quarantine(stored, "AUTH_REQUEST_REJECTED");
		return false;
	}
	ShowStatus("PersistentAgent: LOAD_REQUESTED aid=%u cid=%u fd=0.\n", record.account_id, record.char_id);
	return true;
}

void reject_command(const PersistentAgentCommand& command, PersistentOwnershipResult result, uint64 revision) {
	persistent_agent_state_reject_command(command, result, revision);
	if (result == PersistentOwnershipResult::OWNERSHIP_CONFLICT || result == PersistentOwnershipResult::ACTIVE_CLIENT ||
		result == PersistentOwnershipResult::ACTIVE_OPENKORE)
		persistent_agent_state_record_rollout_event(0, command.char_id, "OWNERSHIP_CONFLICT",
			persistent_agent_ownership_reason(result), command.command_id);
	ShowWarning("PersistentAgent: OWNERSHIP_REJECTED command=%s action=%s cid=%u reason=%s revision=%" PRIu64 ".\n",
		command.command_id.c_str(), command.action.c_str(), command.char_id,
		persistent_agent_ownership_reason(result), revision);
}

void reject_command_reason(const PersistentAgentCommand& command, const char* reason, uint64 revision) {
	persistent_agent_state_reject_command_reason(command, reason, revision);
	ShowWarning("PersistentAgent: COMMAND_REJECTED command=%s action=%s cid=%u reason=%s revision=%" PRIu64 ".\n",
		command.command_id.c_str(), command.action.c_str(), command.char_id, reason, revision);
}

void process_claim(const PersistentAgentCommand& command) {
	PersistentAgentRecord before;
	if (!persistent_agent_state_load(command.char_id, before)) {
		reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION, 0);
		return;
	}
	const char* rollout_reason = nullptr;
	uint64 policy_revision = 0;
	if (!before.character_exists || !rollout_permitted(before.account_id, before.char_id, false,
		rollout_reason, policy_revision)) {
		const char* reason = before.character_exists ? rollout_reason : "CHARACTER_NOT_FOUND";
		reject_command_reason(command, reason, before.revision);
		persistent_agent_state_record_rollout_event(before.account_id, before.char_id,
			"ROLLOUT_REJECTED", reason, command.command_id);
		return;
	}
	if (!configured_identity_allowlisted(before.account_id, before.char_id)) {
		reject_command(command, PersistentOwnershipResult::OWNERSHIP_CONFLICT, before.revision);
		return;
	}
	if (before.control_owner == "CLIENT") {
		reject_command(command, PersistentOwnershipResult::ACTIVE_CLIENT, before.revision);
		return;
	}
	if (before.control_owner == "OPENKORE" &&
		(before.character_online || map_id2sd(before.account_id) != nullptr || chrif_search(before.account_id) != nullptr)) {
		reject_command(command, PersistentOwnershipResult::ACTIVE_OPENKORE, before.revision);
		return;
	}
	PersistentAgentRecord record;
	PersistentOwnershipResult result = PersistentOwnershipResult::STORAGE_ERROR;
	if (!persistent_agent_state_begin_claim(command, record, result)) {
		reject_command(command, result, record.revision);
		return;
	}
	ShowStatus("PersistentAgent: OWNERSHIP_ACCEPTED command=%s action=claim_agent aid=%u cid=%u state=CLAIMING_AGENT revision=%" PRIu64 ".\n",
		command.command_id.c_str(), record.account_id, record.char_id, record.revision);
	if (!persistent_agent_state_complete_claim(record, command.command_id)) {
		reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION, record.revision);
		return;
	}
	if (!request_load(record, command.command_id))
		reject_command(command, PersistentOwnershipResult::OWNERSHIP_CONFLICT, record.revision);
}

void process_release(const PersistentAgentCommand& command) {
	auto existing = runtimes.find(command.char_id);
	PersistentAgentRecord before;
	if (persistent_agent_state_load(command.char_id, before) && before.ownership_state == "QUARANTINED") {
		const bool local_runtime_active = existing != runtimes.end() &&
			(existing->second.sd != nullptr || existing->second.resident || existing->second.auth_pending ||
				existing->second.releasing || existing->second.farm_active || existing->second.navigation_active ||
				existing->second.npc_active || existing->second.service_active || existing->second.quest_active);
		if (local_runtime_active || map_id2sd(before.account_id) != nullptr || chrif_search(before.account_id) != nullptr) {
			reject_command(command, PersistentOwnershipResult::OWNERSHIP_CONFLICT, before.revision);
			return;
		}
	}
	bool resume_farm_on_failure = false;
	if (existing != runtimes.end() && existing->second.farm_active &&
		existing->second.record.revision == command.expected_revision) {
		stop_farm_runtime(existing->second, true);
		resume_farm_on_failure = true;
	}
	PersistentAgentRecord record;
	PersistentOwnershipResult result = PersistentOwnershipResult::STORAGE_ERROR;
	if (!persistent_agent_state_begin_release(command, record, result)) {
		if (resume_farm_on_failure)
			existing->second.farm_active = true;
		reject_command(command, result, record.revision);
		return;
	}
	if (record.runtime_state == "QUARANTINED")
		ShowStatus("PersistentAgent: QUARANTINE_RELEASE_ACCEPTED command=%s aid=%u cid=%u revision=%" PRIu64 ".\n",
			command.command_id.c_str(), record.account_id, record.char_id, record.revision);
	ShowStatus("PersistentAgent: OWNERSHIP_ACCEPTED command=%s action=release_agent aid=%u cid=%u state=RELEASING_AGENT revision=%" PRIu64 ".\n",
		command.command_id.c_str(), record.account_id, record.char_id, record.revision);
	auto runtime = runtimes.find(command.char_id);
	if (runtime == runtimes.end()) {
		bool online = true;
		if (!persistent_agent_state_character_online(command.char_id, online) || online ||
			!persistent_agent_state_complete_release(record, command.command_id)) {
			reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION, record.revision);
			return;
		}
		ShowStatus("PersistentAgent: OWNERSHIP_CONFIRMED command=%s action=release_agent aid=%u cid=%u owner=OPENKORE entity=0 revision=%" PRIu64 ".\n",
			command.command_id.c_str(), record.account_id, record.char_id, record.revision);
		return;
	}
	runtime->second.record = record;
	runtime->second.release_command_id = command.command_id;
	release(runtime->second, true);
}

void process_start_farm(const PersistentAgentCommand& command) {
	auto runtime = runtimes.find(command.char_id);
	if (runtime == runtimes.end() || !runtime->second.resident || runtime->second.sd == nullptr ||
		runtime->second.sd->fd != 0 || runtime->second.farm_active) {
		reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION,
			runtime == runtimes.end() ? 0 : runtime->second.record.revision);
		return;
	}
	std::string target_map;
	int32 mob_id = 0;
	bool requested_loot = false;
	bool requested_skill = false;
	bool requested_survival = false;
	bool requested_death_recovery = false;
	uint16 requested_skill_id = 0;
	if (!parse_farm_payload(command.payload, target_map, mob_id, requested_loot, requested_skill,
		requested_skill_id, requested_survival, requested_death_recovery) ||
		target_map != mapindex_id2name(runtime->second.sd->mapindex)) {
		reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION, runtime->second.record.revision);
		return;
	}
	PersistentAgentRecord record;
	PersistentOwnershipResult result = PersistentOwnershipResult::STORAGE_ERROR;
	if (!persistent_agent_state_start_farm(command, record, target_map, command.payload, result)) {
		reject_command(command, result, record.revision);
		return;
	}
	runtime->second.record = record;
	if (!activate_farm_runtime(runtime->second, command.payload, false) ||
		!persistent_agent_state_confirm_command(command.command_id, runtime->second.record.revision)) {
		stop_farm_runtime(runtime->second, true);
		quarantine(runtime->second, "AUTO_FARM_START_CONFIRM_FAILED");
	}
}

void process_start_navigation(const PersistentAgentCommand& command) {
	auto runtime = runtimes.find(command.char_id);
	if (runtime == runtimes.end() || !runtime->second.resident || runtime->second.sd == nullptr ||
		runtime->second.sd->fd != 0 || runtime->second.navigation_active ||
		(!runtime->second.farm_active && runtime->second.record.agent_mode != "PERSISTENT_IDLE")) {
		reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION,
			runtime == runtimes.end() ? 0 : runtime->second.record.revision);
		return;
	}
	std::vector<PersistentNavigationStep> route;
	std::string destination_map;
	std::string ignored_resume_mode;
	std::string ignored_resume_map;
	std::string ignored_resume_rules;
	if (!parse_navigation_payload(command.payload, route, destination_map, ignored_resume_mode,
		ignored_resume_map, ignored_resume_rules) || route.front().map !=
			mapindex_id2name(runtime->second.sd->mapindex)) {
		reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION, runtime->second.record.revision);
		return;
	}
	nlohmann::json stored;
	try {
		stored = nlohmann::json::parse(command.payload);
		if (runtime->second.farm_active) {
			stored["_resumeMode"] = "AUTO_FARM";
			stored["_resumeFarmMap"] = runtime->second.target_map;
			stored["_resumeFarmRules"] = nlohmann::json::parse(runtime->second.record.target_rules);
		} else {
			stored["_resumeMode"] = "PERSISTENT_IDLE";
		}
	} catch (...) {
		reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION, runtime->second.record.revision);
		return;
	}
	const std::string stored_rules = stored.dump();
	PersistentAgentRecord record;
	PersistentOwnershipResult result = PersistentOwnershipResult::STORAGE_ERROR;
	if (!persistent_agent_state_start_navigation(command, record, destination_map, stored_rules, result)) {
		reject_command(command, result, record.revision);
		return;
	}
	runtime->second.record = record;
	if (!activate_navigation_runtime(runtime->second, stored_rules, false) ||
		!persistent_agent_state_confirm_command(command.command_id, runtime->second.record.revision)) {
		stop_navigation_runtime(runtime->second);
		quarantine(runtime->second, "NAVIGATION_START_CONFIRM_FAILED");
	}
}

void process_talk_to_npc(const PersistentAgentCommand& command) {
	auto runtime = runtimes.find(command.char_id);
	if (runtime == runtimes.end() || !runtime->second.resident || runtime->second.sd == nullptr ||
		runtime->second.sd->fd != 0 || runtime->second.npc_active ||
		runtime->second.record.agent_mode != "PERSISTENT_IDLE") {
		reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION,
			runtime == runtimes.end() ? 0 : runtime->second.record.revision);
		return;
	}
	std::string npc_name;
	std::string target_map;
	std::string goal;
	if (!parse_npc_payload(command.payload, npc_name, target_map, goal) ||
		target_map != mapindex_id2name(runtime->second.sd->mapindex)) {
		reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION, runtime->second.record.revision);
		return;
	}
	PersistentAgentRecord record;
	PersistentOwnershipResult result = PersistentOwnershipResult::STORAGE_ERROR;
	if (!persistent_agent_state_start_npc(command, record, target_map, command.payload, result)) {
		reject_command(command, result, record.revision);
		return;
	}
	runtime->second.record = record;
	if (!activate_npc_runtime(runtime->second, command.payload, false) ||
		!persistent_agent_state_confirm_command(command.command_id, runtime->second.record.revision)) {
		stop_npc_runtime(runtime->second, true);
		quarantine(runtime->second, "NPC_INTERACTION_START_CONFIRM_FAILED");
	}
}

bool begin_npc_action(const PersistentAgentCommand& command, PersistentAgentRuntime& runtime,
	const char* phase, bool complete) {
	PersistentAgentRecord record;
	PersistentOwnershipResult result = PersistentOwnershipResult::STORAGE_ERROR;
	if (!persistent_agent_state_accept_npc_action(command, record, phase, complete, result)) {
		reject_command(command, result, record.revision);
		return false;
	}
	runtime.record = record;
	return true;
}

void process_dialog_next(const PersistentAgentCommand& command) {
	auto found = runtimes.find(command.char_id);
	if (found == runtimes.end() || !found->second.npc_active || found->second.sd == nullptr ||
		found->second.npc_phase != PersistentNpcPhase::WAIT_NEXT || found->second.sd->st == nullptr ||
		found->second.sd->st->state != STOP || found->second.sd->npc_id != found->second.npc_id) {
		reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION,
			found == runtimes.end() ? 0 : found->second.record.revision);
		return;
	}
	PersistentAgentRuntime& runtime = found->second;
	if (!begin_npc_action(command, runtime, "dialog", false))
		return;
	if (npc_scriptcont(runtime.sd, runtime.npc_id, false)) {
		quarantine(runtime, "NPC_NEXT_FAILED");
		return;
	}
	if (!persistent_agent_state_confirm_command(command.command_id, runtime.record.revision)) {
		quarantine(runtime, "NPC_NEXT_CONFIRM_FAILED");
		return;
	}
	ShowStatus("PersistentAgent: NPC_NEXT cid=%u npc=%s entity=1 revision=%" PRIu64 ".\n",
		runtime.record.char_id, runtime.npc_name.c_str(), runtime.record.revision);
	update_npc_dialog_phase(runtime);
}

void process_dialog_select(const PersistentAgentCommand& command) {
	auto found = runtimes.find(command.char_id);
	int32 index = 0;
	try {
		const nlohmann::json payload = nlohmann::json::parse(command.payload);
		if (payload.is_object() && payload.contains("index") && payload["index"].is_number_integer())
			index = payload["index"].get<int32>();
	} catch (...) {
		index = 0;
	}
	if (found == runtimes.end() || !found->second.npc_active || found->second.sd == nullptr ||
		found->second.npc_phase != PersistentNpcPhase::WAIT_MENU || found->second.sd->st == nullptr ||
		found->second.sd->st->state != RERUNLINE || !found->second.sd->state.menu_or_input ||
		index < 1 || index > found->second.sd->npc_menu || found->second.sd->npc_id != found->second.npc_id) {
		reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION,
			found == runtimes.end() ? 0 : found->second.record.revision);
		return;
	}
	PersistentAgentRuntime& runtime = found->second;
	const int32 option_count = runtime.sd->npc_menu;
	if (!begin_npc_action(command, runtime, "dialog", false))
		return;
	runtime.sd->npc_menu = index;
	if (npc_scriptcont(runtime.sd, runtime.npc_id, false)) {
		quarantine(runtime, "NPC_SELECT_FAILED");
		return;
	}
	runtime.npc_menu_selections++;
	if (!persistent_agent_state_confirm_command(command.command_id, runtime.record.revision)) {
		quarantine(runtime, "NPC_SELECT_CONFIRM_FAILED");
		return;
	}
	ShowStatus("PersistentAgent: NPC_SELECT cid=%u npc=%s index=%d options=%d selections=%u entity=1 revision=%" PRIu64 ".\n",
		runtime.record.char_id, runtime.npc_name.c_str(), index, option_count,
		runtime.npc_menu_selections, runtime.record.revision);
	update_npc_dialog_phase(runtime);
}

void process_dialog_close(const PersistentAgentCommand& command) {
	auto found = runtimes.find(command.char_id);
	if (found == runtimes.end() || !found->second.npc_active || found->second.sd == nullptr ||
		found->second.sd->npc_id != found->second.npc_id || found->second.sd->st == nullptr) {
		reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION,
			found == runtimes.end() ? 0 : found->second.record.revision);
		return;
	}
	PersistentAgentRuntime& runtime = found->second;
	const bool cancelled = runtime.npc_phase != PersistentNpcPhase::DIALOG_OPEN &&
		runtime.sd->st->state != CLOSE;
	if (!begin_npc_action(command, runtime, "complete", true))
		return;
	stop_npc_runtime(runtime, true);
	runtime.npc_phase = PersistentNpcPhase::COMPLETE;
	runtime.npc_dialog_completions++;
	if (cancelled)
		runtime.npc_cancels++;
	pc_makesavestatus(runtime.sd);
	chrif_save(runtime.sd, CSAVE_NORMAL | CSAVE_INVENTORY | CSAVE_CART);
	if (!persistent_agent_state_confirm_command(command.command_id, runtime.record.revision)) {
		quarantine(runtime, "NPC_CLOSE_CONFIRM_FAILED");
		return;
	}
	ShowStatus("PersistentAgent: NPC_COMPLETE cid=%u npc=%s cancelled=%d completions=%u cancels=%u entity=1 revision=%" PRIu64 ".\n",
		runtime.record.char_id, runtime.npc_name.c_str(), cancelled ? 1 : 0,
		runtime.npc_dialog_completions, runtime.npc_cancels, runtime.record.revision);
}

void process_service(const PersistentAgentCommand& command) {
	auto found = runtimes.find(command.char_id);
	if (found == runtimes.end() || !found->second.resident || found->second.sd == nullptr ||
		found->second.sd->fd != 0 || found->second.service_active ||
		found->second.record.agent_mode != "PERSISTENT_IDLE") {
		reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION,
			found == runtimes.end() ? 0 : found->second.record.revision);
		return;
	}
	PersistentServiceRequest request;
	if (!parse_service_payload(command.action, command.payload, request) ||
		request.target_map != mapindex_id2name(found->second.sd->mapindex)) {
		reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION, found->second.record.revision);
		return;
	}
	std::string stored_rules;
	try {
		nlohmann::json stored = nlohmann::json::parse(command.payload);
		stored["_serviceAction"] = command.action;
		stored_rules = stored.dump();
	} catch (...) {
		reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION, found->second.record.revision);
		return;
	}
	PersistentAgentRecord record;
	PersistentOwnershipResult result = PersistentOwnershipResult::STORAGE_ERROR;
	if (!persistent_agent_state_start_service(command, record, request.target_map, stored_rules, result)) {
		reject_command(command, result, record.revision);
		return;
	}
	found->second.record = record;
	if (!activate_service_runtime(found->second, command.action, command.command_id, stored_rules, false)) {
		fail_service(found->second, "SERVICE_START_INVALID");
		return;
	}
}

void process_start_quest(const PersistentAgentCommand& command) {
	auto found = runtimes.find(command.char_id);
	if (found == runtimes.end() || !found->second.resident || found->second.sd == nullptr ||
		found->second.sd->fd != 0 || found->second.record.agent_mode != "PERSISTENT_IDLE") {
		reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION,
			found == runtimes.end() ? 0 : found->second.record.revision);
		return;
	}
	PersistentAgentRuntime& runtime = found->second;
	PersistentQuestRequest request;
	if (!parse_quest_payload(command.payload, request)) {
		reject_command_reason(command, "QUEST_NOT_AVAILABLE_OR_PROFILE_INVALID", runtime.record.revision);
		return;
	}
	const std::shared_ptr<s_quest_db> definition = quest_search(request.quest_id);
	if (definition == nullptr || definition->objectives.empty() ||
		definition->objectives[0]->mob_id != request.mob_id ||
		definition->objectives[0]->count != request.target_count) {
		reject_command_reason(command, "QUEST_OBJECTIVE_MISMATCH", runtime.record.revision);
		return;
	}
	if (request.required_quest_id != 0 &&
		quest_check(runtime.sd, request.required_quest_id, HAVEQUEST) != Q_COMPLETE) {
		reject_command_reason(command, "QUEST_PREREQUISITE_INCOMPLETE", runtime.record.revision);
		return;
	}
	if (quest_check(runtime.sd, request.quest_id, HAVEQUEST) == Q_COMPLETE) {
		reject_command_reason(command, "QUEST_ALREADY_COMPLETED", runtime.record.revision);
		return;
	}
	PersistentAgentRecord record;
	PersistentOwnershipResult result = PersistentOwnershipResult::STORAGE_ERROR;
	if (!persistent_agent_state_start_quest(command, record, request.task_id, request.npc_map,
		command.payload, result)) {
		reject_command(command, result, record.revision);
		return;
	}
	runtime.record = record;
	runtime.quest_command_id = command.command_id;
	if (!activate_quest_runtime(runtime, command.payload, false) ||
		!persistent_agent_state_confirm_command(command.command_id, runtime.record.revision)) {
		stop_quest_runtime(runtime, true);
		quarantine(runtime, "AUTO_QUEST_START_CONFIRM_FAILED");
	}
}

void process_start_quest_sequence(const PersistentAgentCommand& command) {
	auto found = runtimes.find(command.char_id);
	if (found == runtimes.end() || !found->second.resident || found->second.sd == nullptr ||
		found->second.sd->fd != 0 || found->second.record.agent_mode != "PERSISTENT_IDLE") {
		reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION,
			found == runtimes.end() ? 0 : found->second.record.revision);
		return;
	}
	PersistentAgentRuntime& runtime = found->second;
	QuestSequenceRequest request;
	if (!parse_quest_sequence_payload(command.payload, request)) {
		reject_command_reason(command, "QUEST_SEQUENCE_INVALID", runtime.record.revision);
		return;
	}
	const char* rollout_reason = nullptr;
	uint64 policy_revision = 0;
	if (!rollout_permitted(runtime.record.account_id, runtime.record.char_id,
		request.sequence_id == "eden_course_a_v1", rollout_reason, policy_revision)) {
		reject_command_reason(command, rollout_reason, runtime.record.revision);
		persistent_agent_state_record_rollout_event(runtime.record.account_id, runtime.record.char_id,
			"ROLLOUT_REJECTED", rollout_reason, command.command_id);
		return;
	}
	for (const QuestSequenceStep& step : request.steps) {
		if (step.type != QuestSequenceStepType::CONFIRM_REWARD || step.rewards.empty())
			continue;
		bool rewards_present = true;
		for (const QuestSequenceReward& reward : step.rewards) {
			const int32 index = pc_search_inventory(runtime.sd, reward.item_id);
			if (index < 0 || runtime.sd->inventory.u.items_inventory[index].amount < reward.count) {
				rewards_present = false;
				break;
			}
		}
		if (rewards_present) {
			reject_command_reason(command, "QUEST_SEQUENCE_ALREADY_COMPLETED", runtime.record.revision);
			return;
		}
	}
	std::string stored_rules;
	if (!quest_sequence_store_baseline(runtime.sd, command.payload, stored_rules, request)) {
		reject_command_reason(command, "QUEST_SEQUENCE_BASELINE_FAILED", runtime.record.revision);
		return;
	}
	std::string target_map = mapindex_id2name(runtime.sd->mapindex);
	for (const QuestSequenceStep& step : request.steps)
		if (!step.map.empty()) {
			target_map = step.map;
			break;
		}
	PersistentAgentRecord record;
	PersistentOwnershipResult result = PersistentOwnershipResult::STORAGE_ERROR;
	if (!persistent_agent_state_start_quest(command, record, request.task_id, target_map,
		stored_rules, result)) {
		reject_command(command, result, record.revision);
		return;
	}
	runtime.record = record;
	runtime.quest_command_id = command.command_id;
	if (!activate_quest_sequence_runtime(runtime, stored_rules, false) ||
		!persistent_agent_state_confirm_command(command.command_id, runtime.record.revision)) {
		stop_quest_runtime(runtime, true);
		quarantine(runtime, "QUEST_SEQUENCE_START_CONFIRM_FAILED");
	}
	else if (request.sequence_id == "eden_course_a_v1")
		persistent_agent_state_record_rollout_event(runtime.record.account_id, runtime.record.char_id,
			"COURSE_A_STARTED", nullptr, command.command_id);
}

void process_stop_farm(const PersistentAgentCommand& command) {
	auto runtime = runtimes.find(command.char_id);
	if (runtime == runtimes.end() || !runtime->second.resident ||
		(!runtime->second.farm_active && !runtime->second.navigation_active && !runtime->second.npc_active &&
			!runtime->second.service_active && !runtime->second.quest_active &&
			runtime->second.record.agent_mode != "ROUTE_FAILED" &&
			runtime->second.record.agent_mode != "NPC_FAILED" &&
			runtime->second.record.agent_mode != "SERVICE_FAILED" &&
			runtime->second.record.agent_mode != "QUEST_FAILED")) {
		reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION,
			runtime == runtimes.end() ? 0 : runtime->second.record.revision);
		return;
	}
	PersistentAgentRecord record;
	PersistentOwnershipResult result = PersistentOwnershipResult::STORAGE_ERROR;
	if (!persistent_agent_state_stop_farm(command, record, result)) {
		reject_command(command, result, record.revision);
		return;
	}
	PersistentAgentRuntime& agent = runtime->second;
	const bool stopped_navigation = agent.navigation_active || agent.record.agent_mode == "ROUTE_FAILED";
	const bool stopped_npc = agent.npc_active || agent.record.agent_mode == "NPC_FAILED";
	const bool stopped_service = agent.service_active || agent.record.agent_mode == "SERVICE_FAILED";
	const bool stopped_quest = agent.quest_active || agent.record.agent_mode == "QUEST_FAILED";
	const std::string stopped_service_command = agent.service_active ? agent.service_command_id : std::string();
	const uint64 base_after = agent.sd->status.base_exp;
	const uint64 job_after = agent.sd->status.job_exp;
	stop_farm_runtime(agent, true);
	stop_navigation_runtime(agent);
	stop_npc_runtime(agent, true);
	stop_service_runtime(agent, true);
	stop_quest_runtime(agent, true);
	agent.record = record;
	if (!stopped_service_command.empty() && !persistent_agent_state_cancel_service_command(stopped_service_command,
		agent.record.revision, "SERVICE_CANCELLED")) {
		quarantine(agent, "SERVICE_CANCEL_COMMAND_UPDATE_FAILED");
		return;
	}
	if (!persistent_agent_state_confirm_command(command.command_id, agent.record.revision)) {
		quarantine(agent, "AUTO_FARM_STOP_CONFIRM_FAILED");
		return;
	}
	if (stopped_navigation) {
		ShowStatus("PersistentAgent: NAVIGATION_STOPPED aid=%u cid=%u mode=PERSISTENT_IDLE entity=1 revision=%" PRIu64 ".\n",
			agent.record.account_id, agent.record.char_id, agent.record.revision);
		return;
	}
	if (stopped_npc) {
		ShowStatus("PersistentAgent: NPC_STOPPED aid=%u cid=%u mode=PERSISTENT_IDLE entity=1 revision=%" PRIu64 ".\n",
			agent.record.account_id, agent.record.char_id, agent.record.revision);
		return;
	}
	if (stopped_service) {
		ShowStatus("PersistentAgent: SERVICE_STOPPED aid=%u cid=%u mode=PERSISTENT_IDLE entity=1 revision=%" PRIu64 ".\n",
			agent.record.account_id, agent.record.char_id, agent.record.revision);
		return;
	}
	if (stopped_quest) {
		ShowStatus("PersistentAgent: AUTO_QUEST_STOPPED aid=%u cid=%u mode=PERSISTENT_IDLE entity=1 revision=%" PRIu64 ".\n",
			agent.record.account_id, agent.record.char_id, agent.record.revision);
		return;
	}
	ShowStatus("PersistentAgent: AUTO_FARM_STOPPED aid=%u cid=%u kills=%u base_exp=%" PRIu64 "->%" PRIu64
		" job_exp=%" PRIu64 "->%" PRIu64 " pickups=%u pickup_failures=%u skill_casts=%u skill_hits=%u"
		" skill_kills=%u skill_fallbacks=%u hp_recoveries=%u sp_recoveries=%u recovery_skill_casts=%u"
		" sit_recoveries=%u recovery_failures=%u death_cycles=%u respawn_attempts=%u respawn_failures=%u"
		" mode=PERSISTENT_IDLE entity=1 revision=%" PRIu64 ".\n",
		agent.record.account_id, agent.record.char_id, agent.kills, agent.initial_base_exp, base_after,
		agent.initial_job_exp, job_after, agent.pickups, agent.pickup_failures, agent.skill_casts,
		agent.skill_hits, agent.skill_kills, agent.skill_fallbacks, agent.hp_recoveries,
		agent.sp_recoveries, agent.recovery_skill_casts, agent.sit_recoveries,
		agent.recovery_failures, agent.death_cycles, agent.respawn_attempts,
		agent.respawn_failures, agent.record.revision);
}

void process_commands() {
	std::vector<PersistentAgentCommand> commands;
	if (!persistent_agent_state_load_queued_commands(commands)) {
		ShowError("PersistentAgent: ownership command poll failed.\n");
		return;
	}
	for (const PersistentAgentCommand& command : commands) {
		if (command.action == "claim_agent")
			process_claim(command);
		else if (command.action == "release_agent")
			process_release(command);
		else if (command.action == "start_farm")
			process_start_farm(command);
		else if (command.action == "start_navigation")
			process_start_navigation(command);
		else if (command.action == "talk_to_npc")
			process_talk_to_npc(command);
		else if (command.action == "dialog_next")
			process_dialog_next(command);
		else if (command.action == "dialog_select")
			process_dialog_select(command);
		else if (command.action == "dialog_close")
			process_dialog_close(command);
		else if (command.action == "service_shop_buy" || command.action == "service_shop_sell" ||
			command.action == "service_storage_deposit" || command.action == "service_storage_withdraw" ||
			command.action == "service_save_point" || command.action == "service_transport")
			process_service(command);
		else if (command.action == "start_quest")
			process_start_quest(command);
		else if (command.action == "start_quest_sequence")
			process_start_quest_sequence(command);
		else if (command.action == "stop" || command.action == "cancel_task")
			process_stop_farm(command);
		else
			reject_command(command, PersistentOwnershipResult::INVALID_TRANSITION, 0);
	}
}

static TIMER_FUNC(persistent_agent_npc_tick) {
	if (shutting_down)
		return 0;
	if (!char_server_available) {
		add_timer(gettick() + 250, persistent_agent_npc_tick, 0, 0);
		return 0;
	}
	for (auto& pair : runtimes) {
		PersistentAgentRuntime& runtime = pair.second;
		map_session_data* sd = runtime.sd;
		if (!runtime.npc_active)
			continue;
		if (!runtime.resident || runtime.releasing || sd == nullptr || sd->fd != 0 || !sd->state.active ||
			runtime.record.control_owner != "SERVER_AGENT" ||
			runtime.record.ownership_state != "SERVER_AGENT") {
			stop_npc_runtime(runtime, true);
			quarantine(runtime, "NPC_LIFECYCLE_INVALID");
			continue;
		}
		if (status_isdead(*sd)) {
			fail_npc(runtime, "NPC_CHARACTER_DEAD");
			continue;
		}
		if (DIFF_TICK(gettick(), runtime.npc_started_tick) >= npc_timeout_ms) {
			runtime.npc_retries++;
			if (runtime.npc_retries > static_cast<uint32>(npc_max_retries)) {
				fail_npc(runtime, "NPC_DIALOG_TIMEOUT");
				continue;
			}
			stop_npc_runtime(runtime, true);
			runtime.npc_active = true;
			runtime.npc_phase = PersistentNpcPhase::APPROACHING;
			runtime.npc_started_tick = gettick();
			runtime.npc_last_progress_tick = gettick();
			runtime.npc_last_x = sd->x;
			runtime.npc_last_y = sd->y;
			ShowWarning("PersistentAgent: NPC_RETRY cid=%u npc=%s reason=DIALOG_TIMEOUT retry=%u/%d entity=1.\n",
				runtime.record.char_id, runtime.npc_name.c_str(), runtime.npc_retries, npc_max_retries);
			continue;
		}
		npc_data* nd = npc_name2id(runtime.npc_name.c_str());
		if (nd == nullptr) {
			fail_npc(runtime, "NPC_NOT_FOUND");
			continue;
		}
		if (nd->subtype != NPCTYPE_SCRIPT || nd->m != sd->m || nd->prev == nullptr ||
			nd->class_ < 0 || (nd->sc.option & OPTION_HIDE)) {
			fail_npc(runtime, runtime.npc_id != 0 ? "NPC_DISAPPEARED" : "NPC_UNAVAILABLE");
			continue;
		}
		if (runtime.npc_id != 0) {
			if (runtime.npc_id != nd->id || sd->npc_id != runtime.npc_id || sd->st == nullptr) {
				fail_npc(runtime, "NPC_DIALOG_CONTEXT_LOST");
				continue;
			}
			continue;
		}
		if (sd->x != runtime.npc_last_x || sd->y != runtime.npc_last_y) {
			runtime.npc_last_x = sd->x;
			runtime.npc_last_y = sd->y;
			runtime.npc_last_progress_tick = gettick();
		}
		if (distance_bl(sd, nd) <= 4) {
			unit_stop_walking(sd, USW_ALL);
			runtime.npc_phase = PersistentNpcPhase::DIALOG_OPEN;
			ShowStatus("PersistentAgent: NPC_REACHED cid=%u npc=%s map=%s x=%d y=%d distance=%d entity=1.\n",
				runtime.record.char_id, runtime.npc_name.c_str(), runtime.npc_map.c_str(), sd->x, sd->y,
				distance_bl(sd, nd));
			const int32 click_result = npc_click(sd, nd);
			if (click_result != 0 || sd->npc_id != nd->id || sd->st == nullptr) {
				fail_npc(runtime, "NPC_CLICK_REJECTED");
				continue;
			}
			runtime.npc_id = nd->id;
			ShowStatus("PersistentAgent: NPC_DIALOG_OPEN cid=%u npc=%s click=%d entity=1.\n",
				runtime.record.char_id, runtime.npc_name.c_str(), click_result);
			update_npc_dialog_phase(runtime);
			continue;
		}
		const bool stuck = runtime.npc_walk_started &&
			DIFF_TICK(gettick(), runtime.npc_last_progress_tick) >= navigation_stuck_ms;
		if (unit_is_walking(sd) && !stuck)
			continue;
		if (stuck)
			unit_stop_walking(sd, USW_ALL);
		int16 target_x = std::max<int16>(0, nd->x - 3);
		int16 target_y = nd->y;
		if (sd->x < nd->x)
			target_x = nd->x - 4;
		else if (sd->x > nd->x)
			target_x = nd->x + 4;
		else if (sd->y < nd->y)
			target_y = nd->y - 4;
		else if (sd->y > nd->y)
			target_y = nd->y + 4;
		const int32 walk_result = unit_walktoxy(sd, target_x, target_y, 0);
		if (walk_result != 0) {
			runtime.npc_walk_started = true;
			runtime.npc_last_progress_tick = gettick();
			ShowStatus("PersistentAgent: NPC_APPROACH cid=%u npc=%s from=(%d,%d) to=(%d,%d) retry=%u entity=1.\n",
				runtime.record.char_id, runtime.npc_name.c_str(), sd->x, sd->y, target_x, target_y,
				runtime.npc_retries);
			continue;
		}
		runtime.npc_retries++;
		ShowWarning("PersistentAgent: NPC_RETRY cid=%u npc=%s reason=%s retry=%u/%d entity=1.\n",
			runtime.record.char_id, runtime.npc_name.c_str(), stuck ? "STUCK" : "PATH_INVALID",
			runtime.npc_retries, npc_max_retries);
		if (runtime.npc_retries > static_cast<uint32>(npc_max_retries))
			fail_npc(runtime, stuck ? "NPC_STUCK" : "NPC_UNREACHABLE");
	}
	add_timer(gettick() + 250, persistent_agent_npc_tick, 0, 0);
	return 0;
}

const char* quest_sequence_dialog_state(const map_session_data* sd) {
	if (sd == nullptr || sd->st == nullptr || sd->npc_id == 0)
		return "CLOSED";
	if (sd->st->state == RERUNLINE && sd->state.menu_or_input)
		return sd->npc_menu > 0 ? "WAIT_MENU" : "WAIT_INPUT";
	if (sd->st->state == STOP)
		return "WAIT_NEXT";
	return "OPEN";
}

void complete_quest_sequence(PersistentAgentRuntime& runtime) {
	map_session_data* sd = runtime.sd;
	const std::string sequence_id = runtime.quest_sequence_id;
	const uint64 task_id = runtime.quest_task_id;
	const uint32 steps = static_cast<uint32>(runtime.quest_sequence_steps.size());
	pc_makesavestatus(sd);
	chrif_save(sd, CSAVE_NORMAL | CSAVE_INVENTORY | CSAVE_CART);
	stop_quest_runtime(runtime, true);
	if (!persistent_agent_state_complete_quest(runtime.record)) {
		quarantine(runtime, "QUEST_SEQUENCE_COMPLETE_STATE_CAS_FAILED");
		return;
	}
	if (sequence_id == "eden_course_a_v1") {
		const uint64 duration_ms = runtime.quest_sequence_started_tick == 0 ? 0 :
			static_cast<uint64>(DIFF_TICK(gettick(), runtime.quest_sequence_started_tick));
		persistent_agent_state_record_rollout_event(runtime.record.account_id, runtime.record.char_id,
			"COURSE_A_COMPLETED", nullptr, runtime.quest_command_id, duration_ms);
	}
	ShowStatus("PersistentAgent: QUEST_SEQUENCE_COMPLETE cid=%u task=%" PRIu64 " sequence=%s steps=%u base_exp=%" PRIu64 " job_exp=%" PRIu64 " zeny=%d mode=PERSISTENT_IDLE fd=%d entity=1 revision=%" PRIu64 ".\n",
		runtime.record.char_id, task_id, sequence_id.c_str(), steps, sd->status.base_exp,
		sd->status.job_exp, sd->status.zeny, sd->fd, runtime.record.revision);
}

bool start_quest_sequence_navigation(PersistentAgentRuntime& runtime, const QuestSequenceStep& step,
	bool restored) {
	std::vector<PersistentNavigationStep> route = step.route;
	if (route.empty())
		return false;
	if (step.type == QuestSequenceStepType::GO_NPC || step.type == QuestSequenceStepType::RETURN_NPC) {
		npc_data* nd = npc_name2id(step.npc_name.c_str());
		map_data* npc_map = nd == nullptr ? nullptr : map_getmapdata(nd->m);
		if (nd == nullptr || npc_map == nullptr || step.map != npc_map->name)
			return false;
		int16 target_x = nd->x;
		int16 target_y = nd->y;
		const bool route_ends_in_portal = !route.back().portal_to.empty();
		bool approach_found = route.back().portal_to.empty() && route.back().map == step.map &&
			distance_xy(route.back().x, route.back().y, nd->x, nd->y) <= AREA_SIZE &&
			map_getcell(nd->m, route.back().x, route.back().y, CELL_CHKPASS);
		if (approach_found) {
			target_x = route.back().x;
			target_y = route.back().y;
		}
		for (int16 radius = 1; radius <= AREA_SIZE && !approach_found; radius++) {
			for (int16 dx = -radius; dx <= radius && !approach_found; dx++) {
				for (int16 dy = -radius; dy <= radius; dy++) {
					if (std::max(std::abs(dx), std::abs(dy)) != radius)
						continue;
					const int16 candidate_x = nd->x + dx;
					const int16 candidate_y = nd->y + dy;
					walkpath_data path;
					const bool same_map_reachable = runtime.sd != nullptr && runtime.sd->m == nd->m &&
						path_search(&path, nd->m, runtime.sd->x, runtime.sd->y, candidate_x, candidate_y,
							0, CELL_CHKNOPASS);
					if (map_getcell(nd->m, candidate_x, candidate_y, CELL_CHKPASS) &&
						(route_ends_in_portal || runtime.sd == nullptr || runtime.sd->m != nd->m ||
							same_map_reachable)) {
						target_x = candidate_x;
						target_y = candidate_y;
						approach_found = true;
						break;
					}
				}
			}
		}
		if (!approach_found)
			return false;
		if (!route.back().portal_to.empty()) {
			if (route.back().portal_to != step.map)
				return false;
			route.push_back({ step.map, target_x, target_y, "" });
		} else {
			if (route.back().map != step.map)
				return false;
			route.back().x = target_x;
			route.back().y = target_y;
		}
	}
	nlohmann::json route_json = nlohmann::json::array();
	for (const PersistentNavigationStep& route_step : route) {
		nlohmann::json encoded = {
			{ "map", route_step.map }, { "x", route_step.x }, { "y", route_step.y },
		};
		if (!route_step.portal_to.empty())
			encoded["portalTo"] = route_step.portal_to;
		route_json.push_back(std::move(encoded));
	}
	nlohmann::json rules = {
		{ "route", std::move(route_json) }, { "_resumeMode", "AUTO_QUEST" },
	};
	const std::string phase = quest_navigation_phase(runtime.quest_sequence_step);
	if (runtime.record.task_phase != phase &&
		!persistent_agent_state_set_quest_phase(runtime.record, phase.c_str()))
		return false;
	if (!activate_navigation_runtime(runtime, rules.dump(), restored))
		return false;
	runtime.record.agent_mode = "AUTO_QUEST";
	runtime.quest_navigation_active = true;
	runtime.quest_navigation_token = runtime.navigation_token;
	runtime.quest_navigation_task_id = runtime.quest_task_id;
	runtime.quest_navigation_sequence_step = runtime.quest_sequence_step;
	runtime.quest_navigation_sequence_id = runtime.quest_sequence_id;
	runtime.navigation_retry_limit = step.route_retry_limit;
	runtime.navigation_timeout_ms = step.route_timeout_ms;
	ShowStatus("PersistentAgent: QUEST_NAVIGATION_%s cid=%u task=%" PRIu64
		" sequence=%s step=%u type=%s destination=%s route_steps=%u retry_limit=%u timeout_ms=%u token=%" PRIu64
		" entity=1 revision=%" PRIu64 ".\n",
		restored ? "RESTORED" : "ACCEPTED", runtime.record.char_id, runtime.quest_task_id,
		runtime.quest_sequence_id.c_str(), runtime.quest_sequence_step,
		quest_sequence_step_name(step.type), step.map.c_str(), static_cast<uint32>(route.size()),
		runtime.navigation_retry_limit, runtime.navigation_timeout_ms, runtime.navigation_token,
		runtime.record.revision);
	return true;
}

void process_quest_sequence_step(PersistentAgentRuntime& runtime) {
	map_session_data* sd = runtime.sd;
	if (runtime.quest_navigation_active)
		return;
	if (runtime.quest_sequence_step >= runtime.quest_sequence_steps.size()) {
		complete_quest_sequence(runtime);
		return;
	}
	const QuestSequenceStep& step = runtime.quest_sequence_steps[runtime.quest_sequence_step];
	if (step.type == QuestSequenceStepType::GO_NPC || step.type == QuestSequenceStepType::RETURN_NPC) {
		npc_data* nd = npc_name2id(step.npc_name.c_str());
		if (nd == nullptr) {
			fail_quest(runtime, "QUEST_SEQUENCE_NPC_MISSING");
			return;
		}
		if (!start_quest_sequence_navigation(runtime, step, runtime.record.task_phase ==
			quest_navigation_phase(runtime.quest_sequence_step)))
			fail_quest(runtime, "QUEST_SEQUENCE_ROUTE_FAILED");
		return;
	}
	if (step.type == QuestSequenceStepType::TALK_NPC) {
		npc_data* nd = npc_name2id(step.npc_name.c_str());
		if (nd == nullptr) {
			fail_quest(runtime, "QUEST_SEQUENCE_NPC_MISSING");
			return;
		}
		if (step.map != mapindex_id2name(sd->mapindex)) {
			fail_quest(runtime, "QUEST_SEQUENCE_NPC_MAP_INVALID");
			return;
		}
		if (distance_bl(sd, nd) > 4) {
			if (!unit_is_walking(sd) && quest_walk_toward(sd, nd->x, nd->y) == 0 &&
				++runtime.quest_retries > static_cast<uint32>(quest_max_retries))
				fail_quest(runtime, "QUEST_SEQUENCE_NPC_RANGE_INVALID");
			return;
		}
		if (npc_click(sd, nd) != 0) {
			fail_quest(runtime, "QUEST_SEQUENCE_NPC_CLICK_FAILED");
			return;
		}
		runtime.npc_name = step.npc_name;
		runtime.npc_map = step.map;
		runtime.npc_id = nd->id;
		if (!advance_quest_sequence(runtime))
			quarantine(runtime, "QUEST_SEQUENCE_STEP_CAS_FAILED");
		return;
	}
	if (step.type == QuestSequenceStepType::DIALOG_NEXT) {
		if (step.expected_dialog != quest_sequence_dialog_state(sd) || sd->st == nullptr ||
			sd->st->state != STOP || sd->npc_id != runtime.npc_id) {
			ShowWarning("PersistentAgent: QUEST_SEQUENCE_DIALOG_STATE cid=%u step=%u expected=%s actual=%s "
				"script_state=%d npc_id=%d expected_npc_id=%d menu_or_input=%d npc_menu=%d.\n",
				runtime.record.char_id, runtime.quest_sequence_step, step.expected_dialog.c_str(),
				quest_sequence_dialog_state(sd), sd->st != nullptr ? sd->st->state : -1,
				sd->npc_id, runtime.npc_id, sd->state.menu_or_input, sd->npc_menu);
			fail_quest(runtime, "QUEST_SEQUENCE_DIALOG_STATE_MISMATCH");
			return;
		}
		if (npc_scriptcont(sd, runtime.npc_id, false)) {
			fail_quest(runtime, "QUEST_SEQUENCE_DIALOG_NEXT_FAILED");
			return;
		}
		if (!advance_quest_sequence(runtime))
			quarantine(runtime, "QUEST_SEQUENCE_STEP_CAS_FAILED");
		return;
	}
	if (step.type == QuestSequenceStepType::DIALOG_MENU_SELECT) {
		if (step.expected_dialog != quest_sequence_dialog_state(sd) || sd->st == nullptr ||
			sd->st->state != RERUNLINE || !sd->state.menu_or_input || sd->npc_id != runtime.npc_id ||
			step.menu_index < 1 || step.menu_index > sd->npc_menu) {
			fail_quest(runtime, "QUEST_SEQUENCE_INVALID_MENU");
			return;
		}
		const int32 options = sd->npc_menu;
		sd->npc_menu = step.menu_index;
		if (npc_scriptcont(sd, runtime.npc_id, false)) {
			fail_quest(runtime, "QUEST_SEQUENCE_MENU_SELECT_FAILED");
			return;
		}
		runtime.npc_menu_selections++;
		ShowStatus("PersistentAgent: QUEST_SEQUENCE_MENU cid=%u sequence=%s step=%u index=%d options=%d "
			"selections=%u post_state=%s npc_id=%d expected_npc_id=%d entity=1.\n",
			runtime.record.char_id, runtime.quest_sequence_id.c_str(), runtime.quest_sequence_step,
			step.menu_index, options, runtime.npc_menu_selections, quest_sequence_dialog_state(sd),
			sd->npc_id, runtime.npc_id);
		if (!advance_quest_sequence(runtime))
			quarantine(runtime, "QUEST_SEQUENCE_STEP_CAS_FAILED");
		return;
	}
	if (step.type == QuestSequenceStepType::ACCEPT_QUEST ||
		step.type == QuestSequenceStepType::WAIT_QUEST_STATE ||
		step.type == QuestSequenceStepType::COMPLETE_QUEST) {
		const int32 native_state = quest_check(sd, step.quest_id, HAVEQUEST);
		if (!quest_sequence_state_matches(sd, step)) {
			if (native_state >= 0 && step.expected_state != QUEST_EXPECT_HUNTING_COMPLETE &&
				native_state != step.expected_state)
				fail_quest(runtime, "QUEST_SEQUENCE_STATE_MISMATCH");
			return;
		}
		const bool dialog_checkpoint = step.type == QuestSequenceStepType::WAIT_QUEST_STATE &&
			sd->st != nullptr && sd->npc_id == runtime.npc_id;
		if (dialog_checkpoint) {
			const int32 expected = step.expected_state == Q_COMPLETE ? Q_COMPLETE : Q_ACTIVE;
			const int32 count = step.expected_state == QUEST_EXPECT_HUNTING_COMPLETE ? step.count : 0;
			if (step.expected_state != -1 &&
				!persistent_agent_state_quest_checkpointed(runtime.record.char_id, step.quest_id, expected, count))
				return;
			if (!advance_quest_sequence(runtime))
				quarantine(runtime, "QUEST_SEQUENCE_STEP_CAS_FAILED");
			return;
		}
		if (!runtime.quest_save_pending) {
			chrif_save(sd, CSAVE_NORMAL | CSAVE_INVENTORY);
			runtime.quest_save_pending = true;
			return;
		}
		const int32 expected = step.expected_state == Q_COMPLETE ? Q_COMPLETE : Q_ACTIVE;
		const int32 count = step.expected_state == QUEST_EXPECT_HUNTING_COMPLETE ? step.count : 0;
		if (step.expected_state != -1 &&
			!persistent_agent_state_quest_checkpointed(runtime.record.char_id, step.quest_id, expected, count))
			return;
		sd->save_quest = false;
		runtime.quest_save_pending = false;
		if (!advance_quest_sequence(runtime))
			quarantine(runtime, "QUEST_SEQUENCE_STEP_CAS_FAILED");
		return;
	}
	if (step.type == QuestSequenceStepType::GO_MAP) {
		if (!start_quest_sequence_navigation(runtime, step, runtime.record.task_phase ==
			quest_navigation_phase(runtime.quest_sequence_step)))
			fail_quest(runtime, "QUEST_SEQUENCE_ROUTE_FAILED");
		return;
	}
	if (step.type == QuestSequenceStepType::USE_ITEM) {
		const int32 index = pc_search_inventory(sd, step.item_id);
		if (index < 0 || sd->inventory.u.items_inventory[index].amount <= 0) {
			fail_quest(runtime, "QUEST_SEQUENCE_ITEM_MISSING");
			return;
		}
		const std::string map_before = mapindex_id2name(sd->mapindex);
		if (pc_useitem(sd, index) == 0) {
			fail_quest(runtime, "QUEST_SEQUENCE_ITEM_USE_REJECTED");
			return;
		}
		ShowStatus("PersistentAgent: QUEST_SEQUENCE_ITEM_USED cid=%u task=%" PRIu64
			" sequence=%s step=%u item=%u map=%s->%s entity=1.\n",
			runtime.record.char_id, runtime.quest_task_id, runtime.quest_sequence_id.c_str(),
			runtime.quest_sequence_step, step.item_id, map_before.c_str(),
			mapindex_id2name(sd->mapindex));
		if (!advance_quest_sequence(runtime))
			quarantine(runtime, "QUEST_SEQUENCE_STEP_CAS_FAILED");
		return;
	}
	if (step.type == QuestSequenceStepType::KILL_MONSTER) {
		if (quest_check(sd, step.quest_id, HUNTING) == 2) {
			stop_farm_runtime(runtime, false);
			runtime.record.agent_mode = "AUTO_QUEST";
			if (!runtime.quest_save_pending) {
				chrif_save(sd, CSAVE_NORMAL | CSAVE_INVENTORY);
				runtime.quest_save_pending = true;
				return;
			}
			if (!persistent_agent_state_quest_checkpointed(runtime.record.char_id,
				step.quest_id, Q_ACTIVE, step.count))
				return;
			sd->save_quest = false;
			runtime.quest_save_pending = false;
			if (!advance_quest_sequence(runtime))
				quarantine(runtime, "QUEST_SEQUENCE_STEP_CAS_FAILED");
			return;
		}
		if (!runtime.farm_active) {
			if (step.map != mapindex_id2name(sd->mapindex)) {
				fail_quest(runtime, "QUEST_SEQUENCE_COMBAT_MAP_MISMATCH");
				return;
			}
			nlohmann::json farm = {
				{ "targetMap", step.map }, { "mobId", step.mob_id }, { "lootEnabled", false },
				{ "skillEnabled", false }, { "skillId", 0 }, { "survivalEnabled", false },
				{ "deathRecoveryEnabled", false },
			};
			if (!activate_farm_runtime(runtime, farm.dump(), false)) {
				fail_quest(runtime, "QUEST_SEQUENCE_COMBAT_START_FAILED");
				return;
			}
			runtime.target_leash_x = step.leash_x;
			runtime.target_leash_y = step.leash_y;
			runtime.target_leash_range = step.leash_range;
			runtime.record.agent_mode = "AUTO_QUEST";
		}
		return;
	}
	if (step.type == QuestSequenceStepType::COLLECT_ITEM) {
		if (!quest_sequence_checkpoint_matches(runtime, step))
			return;
		if (!runtime.quest_save_pending) {
			chrif_save(sd, CSAVE_NORMAL | CSAVE_INVENTORY);
			runtime.quest_save_pending = true;
			return;
		}
		runtime.quest_save_pending = false;
		if (!advance_quest_sequence(runtime))
			quarantine(runtime, "QUEST_SEQUENCE_STEP_CAS_FAILED");
		return;
	}
	if (step.type == QuestSequenceStepType::CONFIRM_REWARD) {
		if (!quest_sequence_reward_matches(runtime, step)) {
			fail_quest(runtime, "QUEST_SEQUENCE_REWARD_MISSING");
			return;
		}
		if (!runtime.quest_save_pending) {
			pc_makesavestatus(sd);
			chrif_save(sd, CSAVE_NORMAL | CSAVE_INVENTORY | CSAVE_CART);
			runtime.quest_save_pending = true;
			return;
		}
		runtime.quest_save_pending = false;
		if (!advance_quest_sequence(runtime))
			quarantine(runtime, "QUEST_SEQUENCE_STEP_CAS_FAILED");
	}
}

static TIMER_FUNC(persistent_agent_quest_tick) {
	if (shutting_down)
		return 0;
	if (!char_server_available) {
		add_timer(gettick() + 250, persistent_agent_quest_tick, 0, 0);
		return 0;
	}
	for (auto& pair : runtimes) {
		PersistentAgentRuntime& runtime = pair.second;
		map_session_data* sd = runtime.sd;
		if (!runtime.quest_active)
			continue;
		if (!runtime.resident || runtime.releasing || sd == nullptr || sd->fd != 0 || !sd->state.active ||
			runtime.record.control_owner != "SERVER_AGENT" ||
			runtime.record.ownership_state != "SERVER_AGENT") {
			stop_quest_runtime(runtime, true);
			quarantine(runtime, "AUTO_QUEST_LIFECYCLE_INVALID");
			continue;
		}
		if (status_isdead(*sd)) {
			fail_quest(runtime, "QUEST_CHARACTER_DEAD");
			continue;
		}
		if (DIFF_TICK(gettick(), runtime.quest_phase_started_tick) >= quest_timeout_ms) {
			const char* timeout_reason = runtime.quest_phase == PersistentQuestPhase::KILL_MONSTER
				? "TARGET_MONSTER_UNRESOLVED_OR_TIMEOUT" :
				(runtime.quest_phase == PersistentQuestPhase::COLLECT_ITEM
					? "COLLECT_ITEM_TIMEOUT" : "QUEST_STEP_TIMEOUT");
			fail_quest(runtime, timeout_reason);
			continue;
		}
		if (sd->prev == nullptr && !attach_map_block(sd)) {
			fail_quest(runtime, "QUEST_MAP_ATTACH_FAILED");
			continue;
		}
		if (runtime.quest_sequence_active) {
			process_quest_sequence_step(runtime);
			continue;
		}
		npc_data* nd = nullptr;
		if (runtime.quest_phase == PersistentQuestPhase::GO_NPC ||
			runtime.quest_phase == PersistentQuestPhase::TALK_NPC ||
			runtime.quest_phase == PersistentQuestPhase::ACCEPT_QUEST ||
			runtime.quest_phase == PersistentQuestPhase::RETURN_NPC ||
			runtime.quest_phase == PersistentQuestPhase::COMPLETE_QUEST ||
			runtime.quest_phase == PersistentQuestPhase::CONFIRM_REWARD) {
			nd = npc_name2id(runtime.quest_npc_name.c_str());
			if (nd == nullptr) {
				fail_quest(runtime, "QUEST_NPC_MISSING");
				continue;
			}
		}
		if (runtime.quest_phase == PersistentQuestPhase::GO_NPC ||
			runtime.quest_phase == PersistentQuestPhase::RETURN_NPC) {
			if (runtime.quest_npc_map != mapindex_id2name(sd->mapindex)) {
				fail_quest(runtime, "QUEST_ROUTE_FAILED");
				continue;
			}
			if (distance_bl(sd, nd) <= AREA_SIZE) {
				if (!set_quest_phase(runtime, runtime.quest_phase == PersistentQuestPhase::GO_NPC
					? PersistentQuestPhase::TALK_NPC : PersistentQuestPhase::COMPLETE_QUEST))
					quarantine(runtime, "QUEST_PHASE_CAS_FAILED");
				continue;
			}
			if (unit_is_walking(sd))
				continue;
			int16 target_x = nd->x;
			int16 target_y = nd->y;
			if (sd->x < nd->x)
				target_x = nd->x - 4;
			else if (sd->x > nd->x)
				target_x = nd->x + 4;
			if (quest_walk_toward(sd, target_x, target_y) == 0) {
				runtime.quest_retries++;
				if (runtime.quest_retries > static_cast<uint32>(quest_max_retries))
					fail_quest(runtime, "QUEST_ROUTE_FAILED");
			} else {
				runtime.quest_walk_started = true;
			}
			continue;
		}
		if (runtime.quest_phase == PersistentQuestPhase::TALK_NPC) {
			if (npc_click(sd, nd) != 0) {
				fail_quest(runtime, "QUEST_NPC_CLICK_FAILED");
				continue;
			}
			if (!set_quest_phase(runtime, PersistentQuestPhase::ACCEPT_QUEST))
				quarantine(runtime, "QUEST_PHASE_CAS_FAILED");
			continue;
		}
		if (runtime.quest_phase == PersistentQuestPhase::ACCEPT_QUEST) {
			if (quest_check(sd, runtime.quest_id, HAVEQUEST) >= 0) {
				if (sd->st != nullptr || sd->npc_id != 0) {
					if (!advance_quest_dialog(runtime))
						continue;
					if (sd->npc_id != 0)
						npc_event_dequeue(sd, true);
				}
				if (!runtime.quest_save_pending) {
					chrif_save(sd, CSAVE_NORMAL);
					runtime.quest_save_pending = true;
					continue;
				}
				if (!persistent_agent_state_quest_checkpointed(runtime.record.char_id,
					runtime.quest_id, Q_ACTIVE, 0))
					continue;
				sd->save_quest = false;
				runtime.quest_save_pending = false;
				if (!set_quest_phase(runtime, PersistentQuestPhase::GO_MAP))
					quarantine(runtime, "QUEST_PHASE_CAS_FAILED");
				continue;
			}
			if (!advance_quest_dialog(runtime))
				continue;
			if (quest_check(sd, runtime.quest_id, HAVEQUEST) < 0) {
				fail_quest(runtime, "QUEST_ACCEPT_REJECTED");
				continue;
			}
			// Persist the native quest row before advancing the durable task phase.  A
			// shutdown may otherwise restore AUTO_QUEST intent without the accepted
			// quest because the inter-server quest save is asynchronous.
			if (!runtime.quest_save_pending) {
				chrif_save(sd, CSAVE_NORMAL);
				runtime.quest_save_pending = true;
			}
			continue;
		}
		if (runtime.quest_phase == PersistentQuestPhase::GO_MAP) {
			if (runtime.quest_objective_map != mapindex_id2name(sd->mapindex)) {
				fail_quest(runtime, "QUEST_ROUTE_FAILED");
				continue;
			}
			if (distance_xy(sd->x, sd->y, runtime.quest_objective_x, runtime.quest_objective_y) > 2) {
				if (!unit_is_walking(sd) &&
					quest_walk_toward(sd, runtime.quest_objective_x, runtime.quest_objective_y) == 0) {
					runtime.quest_retries++;
					if (runtime.quest_retries > static_cast<uint32>(quest_max_retries))
						fail_quest(runtime, "QUEST_ROUTE_FAILED");
				}
				continue;
			}
			nlohmann::json farm = {
				{ "targetMap", runtime.quest_objective_map },
				{ "mobId", runtime.target_mob_id },
				{ "lootEnabled", runtime.quest_collect_count > 0 },
				{ "skillEnabled", false },
				{ "skillId", 0 },
				{ "survivalEnabled", false },
				{ "deathRecoveryEnabled", false },
			};
			if (!activate_farm_runtime(runtime, farm.dump(), false)) {
				fail_quest(runtime, "QUEST_COMBAT_START_FAILED");
				continue;
			}
			runtime.record.agent_mode = "AUTO_QUEST";
			if (!set_quest_phase(runtime, PersistentQuestPhase::KILL_MONSTER))
				quarantine(runtime, "QUEST_PHASE_CAS_FAILED");
			continue;
		}
		if (runtime.quest_phase == PersistentQuestPhase::KILL_MONSTER) {
			if (quest_check(sd, runtime.quest_id, HUNTING) != 2)
				continue;
			if (!runtime.quest_save_pending) {
				chrif_save(sd, CSAVE_NORMAL | CSAVE_INVENTORY);
				runtime.quest_save_pending = true;
				continue;
			}
			if (!persistent_agent_state_quest_checkpointed(runtime.record.char_id,
				runtime.quest_id, Q_ACTIVE, runtime.quest_target_count))
				continue;
			sd->save_quest = false;
			runtime.quest_save_pending = false;
			ShowStatus("PersistentAgent: QUEST_OBJECTIVE_COMPLETE cid=%u quest=%d progress=%d/%d kills=%u entity=1.\n",
				runtime.record.char_id, runtime.quest_id,
				quest_objective_count(sd, runtime.quest_id), runtime.quest_target_count, runtime.kills);
			if (runtime.quest_collect_count == 0 ||
				inventory_item_amount(sd, runtime.quest_collect_item_id) >=
					static_cast<uint32>(runtime.quest_collect_count)) {
				stop_farm_runtime(runtime, false);
				if (!set_quest_phase(runtime, PersistentQuestPhase::RETURN_NPC))
					quarantine(runtime, "QUEST_PHASE_CAS_FAILED");
			} else if (!set_quest_phase(runtime, PersistentQuestPhase::COLLECT_ITEM)) {
				quarantine(runtime, "QUEST_PHASE_CAS_FAILED");
			}
			continue;
		}
		if (runtime.quest_phase == PersistentQuestPhase::COLLECT_ITEM) {
			const uint32 amount = inventory_item_amount(sd, runtime.quest_collect_item_id);
			if (amount < static_cast<uint32>(runtime.quest_collect_count))
				continue;
			ShowStatus("PersistentAgent: QUEST_COLLECT_COMPLETE cid=%u quest=%d item=%u amount=%u required=%d entity=1.\n",
				runtime.record.char_id, runtime.quest_id, runtime.quest_collect_item_id, amount,
				runtime.quest_collect_count);
			stop_farm_runtime(runtime, false);
			if (!set_quest_phase(runtime, PersistentQuestPhase::RETURN_NPC))
				quarantine(runtime, "QUEST_PHASE_CAS_FAILED");
			continue;
		}
		if (runtime.quest_phase == PersistentQuestPhase::COMPLETE_QUEST) {
			if (npc_click(sd, nd) != 0) {
				fail_quest(runtime, "QUEST_COMPLETE_NPC_CLICK_FAILED");
				continue;
			}
			if (!set_quest_phase(runtime, PersistentQuestPhase::CONFIRM_REWARD))
				quarantine(runtime, "QUEST_PHASE_CAS_FAILED");
			continue;
		}
		if (runtime.quest_phase == PersistentQuestPhase::CONFIRM_REWARD) {
			int32 native_state = quest_check(sd, runtime.quest_id, HAVEQUEST);
			uint32 reward_amount = inventory_item_amount(sd, runtime.quest_reward_item_id);
			if (native_state != Q_COMPLETE) {
				if (!advance_quest_dialog(runtime))
					continue;
				native_state = quest_check(sd, runtime.quest_id, HAVEQUEST);
				reward_amount = inventory_item_amount(sd, runtime.quest_reward_item_id);
			}
			if (native_state != Q_COMPLETE) {
				fail_quest(runtime, pc_inventoryblank(sd) == 0
					? "REWARD_INVENTORY_FULL" : "QUEST_COMPLETE_REJECTED");
				continue;
			}
			if (reward_amount < runtime.quest_initial_reward_amount +
				static_cast<uint32>(runtime.quest_reward_item_count)) {
				fail_quest(runtime, "QUEST_REWARD_NOT_CONFIRMED");
				continue;
			}
			if (!runtime.quest_save_pending) {
				pc_makesavestatus(sd);
				chrif_save(sd, CSAVE_NORMAL | CSAVE_INVENTORY | CSAVE_CART);
				runtime.quest_save_pending = true;
				continue;
			}
			if (!persistent_agent_state_quest_checkpointed(runtime.record.char_id,
				runtime.quest_id, Q_COMPLETE, runtime.quest_target_count))
				continue;
			sd->save_quest = false;
			runtime.quest_save_pending = false;
			const uint64 base_after = sd->status.base_exp;
			const uint64 job_after = sd->status.job_exp;
			const int32 zeny_after = sd->status.zeny;
			stop_quest_runtime(runtime, true);
			runtime.quest_phase = PersistentQuestPhase::COMPLETE;
			if (!persistent_agent_state_complete_quest(runtime.record)) {
				quarantine(runtime, "QUEST_COMPLETE_STATE_CAS_FAILED");
				continue;
			}
			ShowStatus("PersistentAgent: AUTO_QUEST_COMPLETE cid=%u task=%" PRIu64 " quest=%d native_state=%d reward_item=%u amount=%u->%u base_exp=%" PRIu64 "->%" PRIu64 " job_exp=%" PRIu64 "->%" PRIu64 " zeny=%d->%d mode=PERSISTENT_IDLE fd=%d entity=1 revision=%" PRIu64 ".\n",
				runtime.record.char_id, runtime.quest_task_id, runtime.quest_id, native_state,
				runtime.quest_reward_item_id, runtime.quest_initial_reward_amount, reward_amount,
				runtime.quest_initial_base_exp, base_after, runtime.quest_initial_job_exp, job_after,
				runtime.quest_initial_zeny, zeny_after, sd->fd, runtime.record.revision);
		}
	}
	add_timer(gettick() + 250, persistent_agent_quest_tick, 0, 0);
	return 0;
}

static TIMER_FUNC(persistent_agent_service_tick) {
	if (shutting_down)
		return 0;
	if (!char_server_available) {
		add_timer(gettick() + 250, persistent_agent_service_tick, 0, 0);
		return 0;
	}
	for (auto& pair : runtimes) {
		PersistentAgentRuntime& runtime = pair.second;
		map_session_data* sd = runtime.sd;
		if (!runtime.service_active)
			continue;
		if (!runtime.resident || runtime.releasing || sd == nullptr || sd->fd != 0 || !sd->state.active ||
			runtime.record.control_owner != "SERVER_AGENT" || runtime.record.ownership_state != "SERVER_AGENT") {
			stop_service_runtime(runtime, true);
			quarantine(runtime, "SERVICE_LIFECYCLE_INVALID");
			continue;
		}
		if (status_isdead(*sd)) {
			fail_service(runtime, "SERVICE_CHARACTER_DEAD");
			continue;
		}
		if (DIFF_TICK(gettick(), runtime.service_started_tick) >= service_timeout_ms) {
			runtime.service_retries++;
			if (runtime.service_retries > static_cast<uint32>(service_max_retries)) {
				fail_service(runtime, "SERVICE_TIMEOUT");
				continue;
			}
			unit_stop_walking(sd, USW_ALL);
			runtime.service_walk_started = false;
			runtime.service_started_tick = gettick();
			runtime.service_last_progress_tick = gettick();
			ShowWarning("PersistentAgent: SERVICE_RETRY cid=%u action=%s reason=TIMEOUT retry=%u/%d entity=1.\n",
				runtime.record.char_id, runtime.service_action.c_str(), runtime.service_retries,
				service_max_retries);
			continue;
		}
		npc_data* nd = npc_name2id(runtime.service_npc_name.c_str());
		if (nd == nullptr) {
			fail_service(runtime, "SERVICE_NPC_NOT_FOUND");
			continue;
		}
		if (nd->m != sd->m || nd->prev == nullptr || nd->class_ < 0 || (nd->sc.option & OPTION_HIDE)) {
			fail_service(runtime, runtime.service_walk_started ? "SERVICE_NPC_DISAPPEARED" : "SERVICE_NPC_UNAVAILABLE");
			continue;
		}
		if (sd->x != runtime.service_last_x || sd->y != runtime.service_last_y) {
			runtime.service_last_x = sd->x;
			runtime.service_last_y = sd->y;
			runtime.service_last_progress_tick = gettick();
		}
		if (distance_bl(sd, nd) <= 4) {
			unit_stop_walking(sd, USW_ALL);
			if (!persistent_agent_state_mark_service_executing(runtime.record)) {
				quarantine(runtime, "SERVICE_EXECUTING_CAS_FAILED");
				continue;
			}
			runtime.service_phase = PersistentServicePhase::EXECUTING;
			ShowStatus("PersistentAgent: SERVICE_EXECUTING cid=%u action=%s npc=%s entity=1 revision=%" PRIu64 ".\n",
				runtime.record.char_id, runtime.service_action.c_str(), runtime.service_npc_name.c_str(),
				runtime.record.revision);
			const char* failure = execute_service(runtime, nd);
			if (failure != nullptr) {
				fail_service(runtime, failure);
				continue;
			}
			pc_makesavestatus(sd);
			chrif_save(sd, CSAVE_NORMAL | CSAVE_INVENTORY | CSAVE_CART);
			const std::string action = runtime.service_action;
			const std::string command_id = runtime.service_command_id;
			stop_service_runtime(runtime, true);
			runtime.service_phase = PersistentServicePhase::COMPLETE;
			runtime.service_transactions++;
			if (!persistent_agent_state_complete_service(runtime.record, command_id)) {
				quarantine(runtime, "SERVICE_COMPLETE_CAS_FAILED");
				continue;
			}
			ShowStatus("PersistentAgent: SERVICE_CONFIRMED cid=%u action=%s command=%s transactions=%u mode=PERSISTENT_IDLE entity=1 revision=%" PRIu64 ".\n",
				runtime.record.char_id, action.c_str(), command_id.c_str(), runtime.service_transactions,
				runtime.record.revision);
			continue;
		}
		const bool stuck = runtime.service_walk_started &&
			DIFF_TICK(gettick(), runtime.service_last_progress_tick) >= navigation_stuck_ms;
		if (unit_is_walking(sd) && !stuck)
			continue;
		if (stuck)
			unit_stop_walking(sd, USW_ALL);
		int16 target_x = nd->x;
		int16 target_y = nd->y;
		if (sd->x < nd->x)
			target_x = nd->x - 4;
		else if (sd->x > nd->x)
			target_x = nd->x + 4;
		else if (sd->y < nd->y)
			target_y = nd->y - 4;
		else if (sd->y > nd->y)
			target_y = nd->y + 4;
		if (unit_walktoxy(sd, target_x, target_y, 0) != 0) {
			runtime.service_walk_started = true;
			runtime.service_last_progress_tick = gettick();
			ShowStatus("PersistentAgent: SERVICE_APPROACH cid=%u action=%s from=(%d,%d) to=(%d,%d) retry=%u entity=1.\n",
				runtime.record.char_id, runtime.service_action.c_str(), sd->x, sd->y, target_x, target_y,
				runtime.service_retries);
			continue;
		}
		runtime.service_retries++;
		ShowWarning("PersistentAgent: SERVICE_RETRY cid=%u action=%s reason=%s retry=%u/%d entity=1.\n",
			runtime.record.char_id, runtime.service_action.c_str(), stuck ? "STUCK" : "PATH_INVALID",
			runtime.service_retries, service_max_retries);
		if (runtime.service_retries > static_cast<uint32>(service_max_retries))
			fail_service(runtime, stuck ? "SERVICE_STUCK" : "SERVICE_UNREACHABLE");
	}
	add_timer(gettick() + 250, persistent_agent_service_tick, 0, 0);
	return 0;
}

static TIMER_FUNC(persistent_agent_navigation_tick) {
	if (shutting_down)
		return 0;
	if (!char_server_available) {
		add_timer(gettick() + 250, persistent_agent_navigation_tick, 0, 0);
		return 0;
	}
	for (auto& pair : runtimes) {
		PersistentAgentRuntime& runtime = pair.second;
		map_session_data* sd = runtime.sd;
		if (!runtime.navigation_active)
			continue;
		const uint64 navigation_token = runtime.navigation_token;
		if (!runtime.resident || runtime.releasing || sd == nullptr || sd->fd != 0 || !sd->state.active ||
			runtime.record.control_owner != "SERVER_AGENT" ||
			runtime.record.ownership_state != "SERVER_AGENT") {
			stop_navigation_runtime(runtime);
			quarantine(runtime, "NAVIGATION_LIFECYCLE_INVALID");
			continue;
		}
		if (status_isdead(*sd)) {
			fail_navigation(runtime, "NAVIGATION_DEAD", navigation_token);
			continue;
		}
		if (DIFF_TICK(gettick(), runtime.navigation_started_tick) > runtime.navigation_timeout_ms) {
			fail_navigation(runtime, "ROUTE_TIMEOUT", navigation_token);
			continue;
		}
		if (sd->prev == nullptr && !attach_map_block(sd)) {
			fail_navigation(runtime, "MAP_ATTACH_FAILED", navigation_token);
			continue;
		}
		if (runtime.survival_enabled && handle_survival(runtime))
			continue;
		if (runtime.navigation_step >= runtime.navigation_route.size()) {
			complete_navigation(runtime, navigation_token);
			continue;
		}
		PersistentNavigationStep& step = runtime.navigation_route[runtime.navigation_step];
		const std::string current_map = mapindex_id2name(sd->mapindex);
		const bool same_map_portal = !step.portal_to.empty() && step.map == step.portal_to;
		const bool same_map_portal_arrived = same_map_portal &&
			runtime.navigation_same_map_portal_armed &&
			runtime.navigation_step + 1 < runtime.navigation_route.size() &&
			distance_xy(sd->x, sd->y, runtime.navigation_route[runtime.navigation_step + 1].x,
				runtime.navigation_route[runtime.navigation_step + 1].y) <= MAX_WALKPATH;
		if (!step.portal_to.empty() && current_map == step.portal_to &&
			(!same_map_portal || same_map_portal_arrived)) {
			ShowStatus("PersistentAgent: PORTAL_REACHED cid=%u from=%s to=%s step=%u map=%s x=%d y=%d entity=1.\n",
				runtime.record.char_id, step.map.c_str(), step.portal_to.c_str(),
				runtime.navigation_step, current_map.c_str(), sd->x, sd->y);
			runtime.navigation_step++;
			runtime.navigation_retries = 0;
			runtime.navigation_walk_started = false;
			runtime.navigation_same_map_portal_armed = false;
			runtime.navigation_last_x = sd->x;
			runtime.navigation_last_y = sd->y;
			runtime.navigation_last_mapindex = sd->mapindex;
			runtime.navigation_last_progress_tick = gettick();
			if (runtime.navigation_step >= runtime.navigation_route.size())
				complete_navigation(runtime, navigation_token);
			continue;
		}
		if (current_map != step.map) {
			fail_navigation(runtime, "UNEXPECTED_MAP", navigation_token);
			continue;
		}
		if (!navigation_step_map_valid(step)) {
			fail_navigation(runtime, "INVALID_DESTINATION", navigation_token);
			continue;
		}
		if (!step.portal_to.empty() && navigation_warp(step) == nullptr) {
			fail_navigation(runtime, "PORTAL_NOT_FOUND", navigation_token);
			continue;
		}
		if (same_map_portal && runtime.navigation_step + 1 >= runtime.navigation_route.size()) {
			fail_navigation(runtime, "SAME_MAP_PORTAL_DESTINATION_MISSING", navigation_token);
			continue;
		}
		if (sd->mapindex != runtime.navigation_last_mapindex || sd->x != runtime.navigation_last_x ||
			sd->y != runtime.navigation_last_y) {
			runtime.navigation_last_mapindex = sd->mapindex;
			runtime.navigation_last_x = sd->x;
			runtime.navigation_last_y = sd->y;
			runtime.navigation_last_progress_tick = gettick();
		}
		if (step.portal_to.empty() && distance_xy(sd->x, sd->y, step.x, step.y) <= 1) {
			ShowStatus("PersistentAgent: ROUTE_STEP_REACHED cid=%u step=%u map=%s x=%d y=%d.\n",
				runtime.record.char_id, runtime.navigation_step, current_map.c_str(), sd->x, sd->y);
			runtime.navigation_step++;
			runtime.navigation_retries = 0;
			runtime.navigation_walk_started = false;
			if (runtime.navigation_step >= runtime.navigation_route.size())
				complete_navigation(runtime, navigation_token);
			continue;
		}
		const bool stuck = runtime.navigation_walk_started &&
			DIFF_TICK(gettick(), runtime.navigation_last_progress_tick) >= navigation_stuck_ms;
		if (unit_is_walking(sd) && !stuck)
			continue;
		if (stuck)
			unit_stop_walking(sd, USW_ALL);
		if (same_map_portal && distance_xy(sd->x, sd->y, step.x, step.y) <= MAX_WALKPATH)
			runtime.navigation_same_map_portal_armed = true;
		const int32 walk_result = quest_walk_toward(sd, step.x, step.y);
		if (walk_result != 0) {
			runtime.navigation_walk_started = true;
			runtime.navigation_last_progress_tick = gettick();
			ShowStatus("PersistentAgent: ROUTE_WALK cid=%u step=%u map=%s from=(%d,%d) to=(%d,%d) portal=%s retry=%u.\n",
				runtime.record.char_id, runtime.navigation_step, current_map.c_str(), sd->x, sd->y,
				step.x, step.y, step.portal_to.empty() ? "none" : step.portal_to.c_str(),
				runtime.navigation_retries);
			continue;
		}
		runtime.navigation_retries++;
		runtime.navigation_total_retries++;
		ShowWarning("PersistentAgent: ROUTE_RETRY cid=%u step=%u reason=%s retry=%u/%d map=%s x=%d y=%d target=(%d,%d).\n",
			runtime.record.char_id, runtime.navigation_step, stuck ? "STUCK" : "PATH_INVALID",
			runtime.navigation_retries, runtime.navigation_retry_limit, current_map.c_str(), sd->x, sd->y,
			step.x, step.y);
		if (runtime.navigation_retries > runtime.navigation_retry_limit)
			fail_navigation(runtime, stuck ? "STUCK_RETRY_EXHAUSTED" : "PATH_RETRY_EXHAUSTED", navigation_token);
	}
	add_timer(gettick() + 250, persistent_agent_navigation_tick, 0, 0);
	return 0;
}

static TIMER_FUNC(persistent_agent_farm_tick) {
	if (shutting_down)
		return 0;
	if (!char_server_available) {
		add_timer(gettick() + 200, persistent_agent_farm_tick, 0, 0);
		return 0;
	}
	for (auto& pair : runtimes) {
		PersistentAgentRuntime& runtime = pair.second;
		map_session_data* sd = runtime.sd;
		if (!runtime.farm_active)
			continue;
		if (!runtime.resident || runtime.releasing || sd == nullptr || sd->fd != 0 || !sd->state.active ||
			runtime.record.control_owner != "SERVER_AGENT" || runtime.record.ownership_state != "SERVER_AGENT") {
			stop_farm_runtime(runtime, true);
			quarantine(runtime, "AUTO_FARM_LIFECYCLE_INVALID");
			continue;
		}
		if (status_isdead(*sd)) {
			handle_death(runtime);
			continue;
		}
		if (runtime.dead || runtime.respawning) {
			runtime.dead = false;
			runtime.respawning = false;
		}
		if (sd->prev == nullptr || runtime.target_map != mapindex_id2name(sd->mapindex)) {
			stop_farm_runtime(runtime, true);
			quarantine(runtime, "AUTO_FARM_LIFECYCLE_INVALID");
			continue;
		}
		if (handle_survival(runtime))
			continue;
		if (runtime.target_id != 0) {
			mob_data* md = map_id2md(runtime.target_id);
			if (runtime.pending_skill_target_id == runtime.target_id && md != nullptr && md->prev != nullptr &&
				!status_isdead(*md) && md->status.hp < runtime.pending_skill_hp) {
				runtime.skill_hits++;
				ShowStatus("PersistentAgent: SKILL_HIT cid=%u skill=%u target=%d hp=%u->%u hits=%u.\n",
					runtime.record.char_id, runtime.skill_id, md->id, runtime.pending_skill_hp,
					md->status.hp, runtime.skill_hits);
				runtime.pending_skill_target_id = 0;
				runtime.pending_skill_hp = 0;
			}
			if (md == nullptr || md->prev == nullptr || md->m != sd->m || status_isdead(*md)) {
				if (runtime.skill_involved_target_id == runtime.target_id) {
					runtime.skill_kills++;
					ShowStatus("PersistentAgent: SKILL_KILL cid=%u skill=%u target=%d hp_before=%u skill_kills=%u.\n",
						runtime.record.char_id, runtime.skill_id, runtime.target_id,
						runtime.pending_skill_hp, runtime.skill_kills);
				}
				runtime.kills++;
				runtime.skill_involved_target_id = 0;
				runtime.pending_skill_target_id = 0;
				runtime.pending_skill_hp = 0;
				runtime.target_id = 0;
				unit_stop_attack(sd);
				ShowStatus("PersistentAgent: AUTO_FARM_KILL cid=%u kills=%u base_exp=%" PRIu64
					" job_exp=%" PRIu64 " entity=1.\n", runtime.record.char_id, runtime.kills,
					sd->status.base_exp, sd->status.job_exp);
			} else if (runtime.skill_enabled) {
				const uint16 learned_level = pc_checkskill(sd, runtime.skill_id);
				runtime.skill_level = learned_level;
				bool use_normal_attack = false;
				const char* fallback_reason = nullptr;
				if (learned_level == 0) {
					use_normal_attack = true;
					fallback_reason = "NOT_LEARNED";
				} else {
					const bool self_target = (skill_get_inf(runtime.skill_id) & INF_SELF_SKILL) != 0;
					const int32 skill_range = self_target ? skill_get_splash(runtime.skill_id, learned_level)
						: skill_get_range2(sd, runtime.skill_id, learned_level, true);
					if (distance_bl(sd, md) > skill_range || !battle_check_range(sd, md, skill_range)) {
						runtime.skill_range_waits++;
						walk_to_farm_target(runtime, sd, md, skill_range, 0);
						if (runtime.skill_range_waits == 1)
							ShowStatus("PersistentAgent: SKILL_RANGE_WAIT cid=%u skill=%u target=%d distance=%d range=%d.\n",
								runtime.record.char_id, runtime.skill_id, md->id, distance_bl(sd, md), skill_range);
						continue;
					}
					const s_skill_condition requirement = skill_get_requirement(sd, runtime.skill_id, learned_level);
					if (sd->battle_status.sp < requirement.sp) {
						use_normal_attack = true;
						fallback_reason = "INSUFFICIENT_SP";
					} else if (sd->scd.count(runtime.skill_id) != 0) {
						use_normal_attack = true;
						fallback_reason = "SKILL_COOLDOWN";
					} else if (DIFF_TICK(sd->ud.canact_tick, gettick()) > 0) {
						use_normal_attack = true;
						fallback_reason = "NATIVE_ACTION_DELAY";
					} else if (!skill_check_condition_castbegin(*sd, runtime.skill_id, learned_level)) {
						use_normal_attack = true;
						fallback_reason = "CAST_CONDITION";
					} else {
						unit_stop_walking(sd, USW_ALL);
						const uint32 hp_before = md->status.hp;
						const t_tick cast_tick = gettick();
						const int32 cast_result = unit_skilluse_id(sd, self_target ? sd->id : md->id,
							runtime.skill_id, learned_level);
						if (cast_result != 0) {
							runtime.skill_casts++;
							runtime.skill_involved_target_id = md->id;
							runtime.pending_skill_target_id = md->id;
							runtime.pending_skill_hp = hp_before;
							ShowStatus("PersistentAgent: SKILL_CAST cid=%u skill=%u lv=%u target=%d sp=%u cooldown_ms=%d casts=%u interval=%" PRId64 ".\n",
								runtime.record.char_id, runtime.skill_id, learned_level, md->id,
								sd->battle_status.sp, pc_get_skillcooldown(sd, runtime.skill_id, learned_level),
								runtime.skill_casts,
								runtime.last_skill_cast_tick == 0 ? 0 : DIFF_TICK(cast_tick, runtime.last_skill_cast_tick));
							runtime.last_skill_cast_tick = cast_tick;
							continue;
						}
						use_normal_attack = true;
						fallback_reason = "NATIVE_CAST_REJECTED";
					}
				}
				if (use_normal_attack) {
					runtime.skill_fallbacks++;
					if (runtime.skill_fallbacks <= 5 || runtime.skill_fallbacks % 25 == 0)
						ShowStatus("PersistentAgent: SKILL_FALLBACK cid=%u skill=%u reason=%s fallbacks=%u.\n",
							runtime.record.char_id, runtime.skill_id, fallback_reason, runtime.skill_fallbacks);
					if (distance_bl(sd, md) > sd->battle_status.rhw.range) {
						walk_to_farm_target(runtime, sd, md, sd->battle_status.rhw.range, 2);
					} else {
						unit_attack(sd, md->id, 1);
					}
				}
			} else if (distance_bl(sd, md) > sd->battle_status.rhw.range) {
				walk_to_farm_target(runtime, sd, md, sd->battle_status.rhw.range, 2);
			} else {
				unit_attack(sd, md->id, 1);
			}
		}
		if (runtime.loot_enabled && runtime.target_id == 0 && runtime.loot_id != 0) {
			flooritem_data* item = BL_CAST(BL_ITEM, map_id2bl(runtime.loot_id));
			if (item == nullptr || item->prev == nullptr || item->m != sd->m) {
				runtime.vanished_loot++;
				ShowStatus("PersistentAgent: LOOT_INVALIDATED cid=%u floor_id=%d vanished=%u.\n",
					runtime.record.char_id, runtime.loot_id, runtime.vanished_loot);
				runtime.loot_id = 0;
				unit_stop_walking(sd, USW_ALL);
			} else if (distance_bl(sd, item) > 2) {
				if (!unit_is_walking(sd)) {
					if (unit_walktobl(sd, item, 2, 2))
						runtime.loot_walks++;
					else {
						runtime.pickup_failures++;
						runtime.blocked_loot_id = item->id;
						runtime.blocked_loot_until = gettick() + 5000;
						runtime.loot_id = 0;
						ShowWarning("PersistentAgent: LOOT_SKIPPED cid=%u floor_id=%d item=%u reason=UNREACHABLE failures=%u.\n",
							runtime.record.char_id, item->id, item->item.nameid, runtime.pickup_failures);
					}
				}
			} else {
				const int32 floor_id = item->id;
				const t_itemid item_id = item->item.nameid;
				const int32 floor_amount = item->item.amount;
				const uint32 inventory_before = inventory_item_amount(sd);
				const char* failure_reason = loot_failure_reason(sd, item);
				pc_takeitem(sd, item);
				const bool removed = map_id2bl(floor_id) == nullptr;
				const uint32 inventory_after = inventory_item_amount(sd);
				if (removed && inventory_after >= inventory_before + floor_amount) {
					runtime.pickups++;
					ShowStatus("PersistentAgent: LOOT_PICKED cid=%u floor_id=%d item=%u amount=%d pickups=%u inventory_amount=%u->%u.\n",
						runtime.record.char_id, floor_id, item_id, floor_amount, runtime.pickups,
						inventory_before, inventory_after);
				} else {
					runtime.pickup_failures++;
					runtime.blocked_loot_id = floor_id;
					runtime.blocked_loot_until = gettick() + 5000;
					ShowWarning("PersistentAgent: LOOT_SKIPPED cid=%u floor_id=%d item=%u reason=%s failures=%u.\n",
						runtime.record.char_id, floor_id, item_id, failure_reason, runtime.pickup_failures);
				}
				runtime.loot_id = 0;
				unit_stop_walking(sd, USW_ALL);
			}
		}
		if (runtime.loot_enabled && runtime.target_id == 0 && runtime.loot_id == 0) {
			PersistentAgentLootSearch search = { sd, nullptr, INT_MAX, runtime.blocked_loot_id,
				runtime.blocked_loot_until };
			map_foreachinrange(find_loot, sd, runtime.target_range, BL_ITEM, &search);
			if (search.item != nullptr) {
				runtime.loot_id = search.item->id;
				unit_stop_attack(sd);
				ShowStatus("PersistentAgent: LOOT_TARGET cid=%u floor_id=%d item=%u distance=%d.\n",
					runtime.record.char_id, search.item->id, search.item->item.nameid, search.distance);
				if (search.distance > 2) {
					if (unit_walktobl(sd, search.item, 2, 2))
						runtime.loot_walks++;
					else {
						runtime.pickup_failures++;
						runtime.blocked_loot_id = search.item->id;
						runtime.blocked_loot_until = gettick() + 5000;
						runtime.loot_id = 0;
						ShowWarning("PersistentAgent: LOOT_SKIPPED cid=%u floor_id=%d item=%u reason=UNREACHABLE failures=%u.\n",
							runtime.record.char_id, search.item->id, search.item->item.nameid,
							runtime.pickup_failures);
					}
				}
				continue;
			}
		}
		if (runtime.target_id == 0) {
			PersistentAgentTargetSearch search = { sd, nullptr, runtime.target_mob_id, INT_MAX, 0, 0,
				&runtime.blocked_targets, runtime.target_leash_x, runtime.target_leash_y,
				runtime.target_leash_range };
			map_foreachinrange(find_target, sd, runtime.target_range, BL_MOB, &search);
			if (search.target != nullptr) {
				runtime.target_id = search.target->id;
				ShowStatus("PersistentAgent: AUTO_FARM_TARGET cid=%u target=%d mob=%d distance=%d.\n",
					runtime.record.char_id, search.target->id, search.target->mob_id, search.distance);
				if (runtime.skill_enabled) {
					const uint16 learned_level = pc_checkskill(sd, runtime.skill_id);
					const bool self_target = learned_level > 0 && (skill_get_inf(runtime.skill_id) & INF_SELF_SKILL) != 0;
					const int32 desired_range = learned_level == 0 ? sd->battle_status.rhw.range
						: (self_target ? skill_get_splash(runtime.skill_id, learned_level)
							: skill_get_range2(sd, runtime.skill_id, learned_level, true));
					if (search.distance > desired_range)
						walk_to_farm_target(runtime, sd, search.target, desired_range, 0);
				} else if (search.distance > sd->battle_status.rhw.range)
					walk_to_farm_target(runtime, sd, search.target, sd->battle_status.rhw.range, 2);
				else
					unit_attack(sd, search.target->id, 1);
			} else if (!runtime.scan_logged) {
				runtime.scan_logged = true;
				ShowStatus("PersistentAgent: AUTO_FARM_SCAN cid=%u range=%d scanned=%u matching=%u.\n",
					runtime.record.char_id, runtime.target_range, search.scanned, search.matching);
			}
		}
	}
	add_timer(gettick() + 200, persistent_agent_farm_tick, 0, 0);
	return 0;
}

static TIMER_FUNC(persistent_agent_poll) {
	if (shutting_down)
		return 0;
	if (!char_server_available) {
		add_timer(gettick() + poll_ms, persistent_agent_poll, 0, 0);
		return 0;
	}
	process_commands();
	for (auto it = runtimes.begin(); it != runtimes.end();) {
		PersistentAgentRuntime& runtime = it->second;
		if (runtime.releasing) {
			bool online = true;
			bool released = false;
			if (persistent_agent_state_character_online(runtime.record.char_id, online) && !online) {
				released = runtime.release_command_id.empty()
					? persistent_agent_state_complete_release(runtime.record)
					: persistent_agent_state_complete_release(runtime.record, runtime.release_command_id);
			}
			if (released) {
				runtime.releasing = false;
				if (!runtime.release_command_id.empty())
					ShowStatus("PersistentAgent: OWNERSHIP_CONFIRMED command=%s action=release_agent aid=%u cid=%u owner=OPENKORE entity=0 revision=%" PRIu64 ".\n",
						runtime.release_command_id.c_str(), runtime.record.account_id, runtime.record.char_id,
						runtime.record.revision);
				else
					ShowStatus("PersistentAgent: RELEASED aid=%u cid=%u owner=OPENKORE entity=0 revision=%" PRIu64 ".\n",
						runtime.record.account_id, runtime.record.char_id, runtime.record.revision);
				it = runtimes.erase(it);
				continue;
			}
			++it;
			continue;
		}
		if (runtime.sd != nullptr && !runtime.resident)
			attach(runtime);
		if (!runtime.resident) {
			++it;
			continue;
		}
		const char* rollout_reason = nullptr;
		uint64 policy_revision = 0;
		const bool eden_course_a = runtime.record.agent_mode == "AUTO_QUEST" &&
			runtime.record.target_rules.find("\"sequenceId\":\"eden_course_a_v1\"") != std::string::npos;
		if (!rollout_permitted(runtime.record.account_id, runtime.record.char_id, eden_course_a,
			rollout_reason, policy_revision)) {
			persistent_agent_state_record_rollout_event(runtime.record.account_id, runtime.record.char_id,
				rollout_reason != nullptr && strcmp(rollout_reason, "EMERGENCY_DISABLED") == 0
					? "EMERGENCY_DISABLE_TRIGGERED" : "ROLLOUT_REVOKED",
				rollout_reason);
			ShowWarning("PersistentAgent: ROLLOUT_RELEASE aid=%u cid=%u reason=%s policy_revision=%" PRIu64 ".\n",
				runtime.record.account_id, runtime.record.char_id, rollout_reason, policy_revision);
			release(runtime);
			++it;
			continue;
		}
		PersistentAgentRecord current;
		if (!persistent_agent_state_load(runtime.record.char_id, current)) {
			quarantine(runtime, "STATE_READ_FAILED");
			++it;
			continue;
		}
		if (!current.agent_enabled || current.control_owner != "SERVER_AGENT") {
			runtime.record.revision = current.revision;
			release(runtime);
		}
		++it;
	}
	add_timer(gettick() + poll_ms, persistent_agent_poll, 0, 0);
	return 0;
}

}

void persistent_agent_on_char_server_ready(bool first_ready) {
	load_config();
	if (!enabled) {
		ShowStatus("PersistentAgent: disabled.\n");
		return;
	}
	if (allowlist.empty() && character_allowlist.empty()) {
		ShowError("PersistentAgent: enabled with an empty allowlist; module disabled.\n");
		enabled = false;
		return;
	}
	if (!persistent_agent_state_schema_ready()) {
		ShowError("PersistentAgent: schema unavailable; module disabled.\n");
		enabled = false;
		return;
	}
	if (runtime_instance_id.empty() && !persistent_agent_state_create_runtime_instance(runtime_instance_id)) {
		ShowError("PersistentAgent: runtime instance creation failed; module disabled.\n");
		enabled = false;
		return;
	}
	const bool reconnecting = !first_ready && !char_server_available;
	char_server_available = true;
	if (reconnecting) {
		for (auto& pair : runtimes) {
			PersistentAgentRuntime& runtime = pair.second;
			map_session_data* sd = runtime.sd;
			if (!runtime.resident || runtime.releasing || sd == nullptr)
				continue;
			PersistentAgentRecord current;
			if (!persistent_agent_state_load(runtime.record.char_id, current) ||
				current.control_owner != "SERVER_AGENT" || current.ownership_state != "SERVER_AGENT" ||
				current.runtime_state != "ACTIVE" || current.runtime_instance_id != runtime_instance_id ||
				current.revision != runtime.record.revision) {
				quarantine(runtime, "CHAR_RECONNECT_RECONCILE_FAILED");
				continue;
			}
			chrif_char_online(sd);
			pc_makesavestatus(sd);
			chrif_save(sd, CSAVE_NORMAL | CSAVE_INVENTORY | CSAVE_CART);
			runtime.navigation_started_tick = gettick();
			runtime.navigation_last_progress_tick = gettick();
			runtime.npc_started_tick = gettick();
			runtime.npc_last_progress_tick = gettick();
			runtime.service_started_tick = gettick();
			runtime.service_last_progress_tick = gettick();
			runtime.quest_phase_started_tick = gettick();
			ShowStatus("PersistentAgent: CHAR_RECONNECT_RECONCILED aid=%u cid=%u owner=SERVER_AGENT mode=%s revision=%" PRIu64 " entity=1 save_replayed=1.\n",
				runtime.record.account_id, runtime.record.char_id, runtime.record.agent_mode.c_str(),
				runtime.record.revision);
		}
	}
	if (!timer_registered) {
		add_timer_func_list(persistent_agent_poll, "persistent_agent_poll");
		add_timer_func_list(persistent_agent_farm_tick, "persistent_agent_farm_tick");
		add_timer_func_list(persistent_agent_navigation_tick, "persistent_agent_navigation_tick");
		add_timer_func_list(persistent_agent_npc_tick, "persistent_agent_npc_tick");
		add_timer_func_list(persistent_agent_service_tick, "persistent_agent_service_tick");
		add_timer_func_list(persistent_agent_quest_tick, "persistent_agent_quest_tick");
		timer_registered = true;
		add_timer(gettick() + poll_ms, persistent_agent_poll, 0, 0);
		add_timer(gettick() + 200, persistent_agent_farm_tick, 0, 0);
		add_timer(gettick() + 250, persistent_agent_navigation_tick, 0, 0);
		add_timer(gettick() + 250, persistent_agent_npc_tick, 0, 0);
		add_timer(gettick() + 250, persistent_agent_service_tick, 0, 0);
		add_timer(gettick() + 250, persistent_agent_quest_tick, 0, 0);
	}
	if (!first_ready || !runtimes.empty())
		return;
	std::vector<PersistentAgentRecord> records;
	if (!persistent_agent_state_load_enabled(records)) {
		ShowError("PersistentAgent: state load failed.\n");
		return;
	}
	for (const PersistentAgentRecord& record : records)
		request_load(record);
}

void persistent_agent_on_auth_complete(map_session_data* sd) {
	if (!enabled || sd == nullptr)
		return;
	auto it = runtimes.find(sd->status.char_id);
	if (it == runtimes.end() || it->second.sd != sd)
		return;
	it->second.auth_pending = false;
	ShowStatus("PersistentAgent: AUTH_COMPLETE aid=%u cid=%u fd=%d.\n",
		sd->status.account_id, sd->status.char_id, sd->fd);
}

void persistent_agent_on_char_server_disconnect() {
	if (!enabled || !char_server_available)
		return;
	char_server_available = false;
	for (auto& pair : runtimes) {
		PersistentAgentRuntime& runtime = pair.second;
		map_session_data* sd = runtime.sd;
		if (!runtime.resident || runtime.releasing || sd == nullptr)
			continue;
		const uint64 old_navigation_token = runtime.navigation_token;
		unit_stop_attack(sd);
		unit_stop_walking(sd, USW_ALL);
		unit_skillcastcancel(sd, 0);
		runtime.navigation_walk_started = false;
		runtime.npc_walk_started = false;
		runtime.service_walk_started = false;
		runtime.quest_walk_started = false;
		if (runtime.navigation_active) {
			runtime.navigation_token++;
			if (runtime.quest_navigation_active)
				runtime.quest_navigation_token = runtime.navigation_token;
		}
		ShowWarning("PersistentAgent: CHAR_DISCONNECT_SAFE_PAUSED aid=%u cid=%u mode=%s revision=%" PRIu64
			" token=%" PRIu64 "->%" PRIu64 " entity=1.\n", runtime.record.account_id,
			runtime.record.char_id, runtime.record.agent_mode.c_str(), runtime.record.revision,
			old_navigation_token, runtime.navigation_token);
	}
	ShowWarning("PersistentAgent: char-server disconnected; commands, movement, combat, NPC and quest mutations paused.\n");
}

void persistent_agent_prepare_shutdown() {
	if (shutting_down)
		return;
	shutting_down = true;
	for (auto& pair : runtimes) {
		PersistentAgentRuntime& runtime = pair.second;
		if (!runtime.resident || runtime.sd == nullptr)
			continue;
		map_session_data* sd = runtime.sd;
		const bool route_active = runtime.navigation_active || runtime.quest_navigation_active;
		const uint64 old_navigation_token = runtime.navigation_token;
		const int32 old_walk_timer = sd->ud.walktimer;
		if (route_active)
			stop_navigation_runtime(runtime);
		else {
			unit_stop_attack(sd);
			unit_stop_walking(sd, USW_ALL);
			unit_skillcastcancel(sd, 0);
		}
		if (route_active)
			ShowStatus("PersistentAgent: SHUTDOWN_ROUTE_CANCELLED cid=%u token=%" PRIu64
				"->%" PRIu64 " walk_timer=%d->%d entity=1.\n", runtime.record.char_id,
				old_navigation_token, runtime.navigation_token, old_walk_timer, sd->ud.walktimer);
		pc_makesavestatus(sd);
		chrif_save(sd, CSAVE_NORMAL | CSAVE_INVENTORY | CSAVE_CART);
		if (!persistent_agent_state_mark_shutdown_pending(runtime.record, runtime_instance_id))
			ShowError("PersistentAgent: shutdown marker failed cid=%u.\n", runtime.record.char_id);
		else
			ShowStatus("PersistentAgent: SHUTDOWN_PENDING cid=%u instance=%s revision=%" PRIu64 ".\n",
				runtime.record.char_id, runtime_instance_id.c_str(), runtime.record.revision);
		runtime.resident = false;
		runtime.sd = nullptr;
	}
}

void persistent_agent_confirm_shutdown() {
	if (!shutting_down || runtime_instance_id.empty())
		return;
	for (auto& pair : runtimes) {
		PersistentAgentRuntime& runtime = pair.second;
		if (runtime.record.runtime_state != "SHUTDOWN_PENDING")
			continue;
		if (!persistent_agent_state_confirm_clean_shutdown(runtime.record, runtime_instance_id))
			ShowError("PersistentAgent: clean shutdown confirmation failed cid=%u.\n", runtime.record.char_id);
		else
			ShowStatus("PersistentAgent: CLEAN_SHUTDOWN_CONFIRMED cid=%u instance=%s revision=%" PRIu64 ".\n",
				runtime.record.char_id, runtime_instance_id.c_str(), runtime.record.revision);
	}
}

bool persistent_agent_read_status(uint32 char_id, PersistentAgentStatus& status) {
	auto it = runtimes.find(char_id);
	if (it == runtimes.end())
		return false;
	PersistentAgentRuntime& runtime = it->second;
	status.account_id = runtime.record.account_id;
	status.char_id = runtime.record.char_id;
	status.revision = runtime.record.revision;
	status.owner = runtime.record.control_owner == "SERVER_AGENT" ? PersistentControlOwner::SERVER_AGENT :
		(runtime.record.control_owner == "CLIENT" ? PersistentControlOwner::CLIENT : PersistentControlOwner::OPENKORE);
	if (runtime.respawning)
		status.mode = PersistentAgentMode::RESPAWNING;
	else if (runtime.dead)
		status.mode = PersistentAgentMode::DEAD;
	else if (runtime.recovering)
		status.mode = PersistentAgentMode::RECOVERING;
	else if (runtime.navigation_active)
		status.mode = PersistentAgentMode::NAVIGATING;
	else if (runtime.record.agent_mode == "ROUTE_FAILED")
		status.mode = PersistentAgentMode::ROUTE_FAILED;
	else if (runtime.service_active)
		status.mode = runtime.service_phase == PersistentServicePhase::EXECUTING
			? PersistentAgentMode::SERVICE_EXECUTING : PersistentAgentMode::SERVICE_APPROACHING;
	else if (runtime.record.agent_mode == "SERVICE_FAILED")
		status.mode = PersistentAgentMode::SERVICE_FAILED;
	else if (runtime.service_phase == PersistentServicePhase::COMPLETE)
		status.mode = PersistentAgentMode::SERVICE_COMPLETE;
	else if (runtime.quest_active)
		status.mode = PersistentAgentMode::AUTO_QUEST;
	else if (runtime.record.agent_mode == "QUEST_FAILED")
		status.mode = PersistentAgentMode::QUEST_FAILED;
	else if (runtime.npc_active) {
		if (runtime.npc_phase == PersistentNpcPhase::APPROACHING)
			status.mode = PersistentAgentMode::NPC_APPROACHING;
		else if (runtime.npc_phase == PersistentNpcPhase::WAIT_NEXT)
			status.mode = PersistentAgentMode::NPC_WAIT_NEXT;
		else if (runtime.npc_phase == PersistentNpcPhase::WAIT_MENU)
			status.mode = PersistentAgentMode::NPC_WAIT_MENU;
		else if (runtime.npc_phase == PersistentNpcPhase::WAIT_INPUT)
			status.mode = PersistentAgentMode::NPC_WAIT_INPUT;
		else
			status.mode = PersistentAgentMode::NPC_DIALOG_OPEN;
	} else if (runtime.record.agent_mode == "NPC_FAILED")
		status.mode = PersistentAgentMode::NPC_FAILED;
	else if (runtime.npc_phase == PersistentNpcPhase::COMPLETE)
		status.mode = PersistentAgentMode::NPC_COMPLETE;
	else if (runtime.navigation_destination_reached)
		status.mode = PersistentAgentMode::DESTINATION_REACHED;
	else if (runtime.record.agent_mode == "AUTO_FARM")
		status.mode = PersistentAgentMode::AUTO_FARM;
	else
		status.mode = PersistentAgentMode::PERSISTENT_IDLE;
	status.enabled = runtime.record.agent_enabled;
	status.resident = runtime.resident;
	status.releasing = runtime.releasing;
	if (runtime.sd != nullptr) {
		status.fd = runtime.sd->fd;
		status.map_id = runtime.sd->m;
		status.x = runtime.sd->x;
		status.y = runtime.sd->y;
		status.inventory_count = inventory_count(runtime.sd);
		status.equipment_count = equipment_count(runtime.sd);
		status.quest_count = runtime.sd->num_quests;
	}
	return true;
}
