// Copyright (c) rAthena Dev Teams - Licensed under GNU GPL

#ifndef PERSISTENT_AGENT_HPP
#define PERSISTENT_AGENT_HPP

#include <common/cbasetypes.hpp>

class map_session_data;

enum class PersistentControlOwner : uint8 {
	OPENKORE,
	SERVER_AGENT,
	CLIENT,
};

enum class PersistentAgentMode : uint8 {
	DEAD,
	RESPAWNING,
	RECOVERING,
	NAVIGATING,
	ROUTE_FAILED,
	DESTINATION_REACHED,
	NPC_APPROACHING,
	NPC_DIALOG_OPEN,
	NPC_WAIT_NEXT,
	NPC_WAIT_MENU,
	NPC_WAIT_INPUT,
	NPC_COMPLETE,
	NPC_FAILED,
	SERVICE_APPROACHING,
	SERVICE_EXECUTING,
	SERVICE_COMPLETE,
	SERVICE_FAILED,
	AUTO_QUEST,
	QUEST_FAILED,
	PERSISTENT_IDLE,
	AUTO_FARM,
};

struct PersistentAgentStatus {
	uint32 account_id = 0;
	uint32 char_id = 0;
	uint64 revision = 0;
	PersistentControlOwner owner = PersistentControlOwner::OPENKORE;
	PersistentAgentMode mode = PersistentAgentMode::PERSISTENT_IDLE;
	bool enabled = false;
	bool resident = false;
	bool releasing = false;
	int32 fd = -1;
	int16 map_id = -1;
	int16 x = 0;
	int16 y = 0;
	uint32 inventory_count = 0;
	uint32 equipment_count = 0;
	uint32 quest_count = 0;
};

void persistent_agent_on_char_server_ready(bool first_ready);
void persistent_agent_on_auth_complete(map_session_data* sd);
void persistent_agent_on_char_server_disconnect();
void persistent_agent_prepare_shutdown();
void persistent_agent_confirm_shutdown();
bool persistent_agent_read_status(uint32 char_id, PersistentAgentStatus& status);

#endif
