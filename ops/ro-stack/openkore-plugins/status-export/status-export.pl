package GhostIsland::StatusExport;

use strict;
use utf8;
use AI;
use Plugins;
use Globals qw($accountID $char $field $messageSender $monstersList $net $npcsList $playersList $questList %ai_v %clan %config %itemHandType_lut %itemSlotCount_lut %mon_control %talk);
use Commands;
use Misc;
use Network;
use Settings;
use Skill;
use I18N qw(bytesToString);
use File::Spec;
use File::Path qw(make_path);
use Time::HiRes qw(time);
use Utils qw(calcPosition distance);
use JSON::Tiny qw(decode_json encode_json from_json true false);

my $name = 'ghost-island-status-export';
my $last_write = 0;
my $web_presence_active_until = 0;
my $web_presence_last_read = 0;
my $web_presence_mode = '';
my $web_presence_interest = 'NO_WEB';
my %web_presence_domains;
my $web_presence_status_interval = 0;
my $command_status_burst_until = 0;
my $web_presence_command_interval = 0;
my %domain_revision;
my %domain_signature;
my $last_command_check = 0;
my $job_route_key = '';
my $dialog_cancel_until = 0;
my $last_dialog_cancel = 0;
my $dialog_cancel_started_at = 0;
my $job_resume_pending = 0;
my $job_resume_after = 0;
my $last_job_route_retry = 0;
my $last_job_resume_retry = 0;
my $job_resume_started_at = 0;
my $job_resume_dialog_started_at = 0;
my $job_resume_recovery_attempts = 0;
my $last_job_respawn = 0;
my $onboarding_active = 0;
my $onboarding_completed = 0;
my $onboarding_phase = '';
my $onboarding_started_at = 0;
my $onboarding_last_action = 0;
my $onboarding_ai_mode = '';
my $onboarding_dialog_owned = 0;
my $onboarding_dialog_choice = 1;
my $onboarding_dialog_started_at = 0;
my $onboarding_dialog_phase = '';
my $onboarding_dialog_seen = 0;
my $onboarding_original_auto_talk;
my %onboarding_dialog_completed;
my $eden_active = 0;
my $eden_completed = 0;
my $eden_task_id = 'member';
my $eden_error = '';
my $eden_phase = '';
my $eden_started_at = 0;
my $eden_last_action = 0;
my $eden_phase_started_at = 0;
my $eden_dialog_owned = 0;
my $eden_dialog_seen = 0;
my $eden_dialog_started_at = 0;
my $eden_dialog_phase = '';
my $eden_select_step = 0;
my $eden_text_step = 0;
my $eden_original_auto_talk;
my $eden_original_items_take_auto;
my $eden_original_route_teleport;
my $eden_training_stage_hint = 0;
my $eden_last_quest_id = 0;
my $eden_target_missing_since = 0;
my $eden_route_stuck_count = 0;
my $eden_npc_failures = 0;
my $eden_dialog_attempts = 0;
my $eden_dialog_closed_at = 0;
my $eden_return_started_at = 0;
my $eden_exit_recovery_attempted = 0;
my $eden_return_kafra_dialog_owned = 0;
my $eden_return_kafra_dialog_seen = 0;
my $eden_return_kafra_dialog_started_at = 0;
my $eden_return_kafra_select_step = 0;
my $eden_return_kafra_choice = 0;
my $eden_return_kafra_attempts = 0;
my $eden_reward_dialog_quiet_since = 0;
my $eden_equip_target_id = 0;
my $eden_equip_attempts = 0;
my $eden_equip_last_action = 0;
my %eden_equip_skipped;
my $eden_supply_active = 0;
my $eden_supply_started_at = 0;
my $eden_supply_original_attack;
my $eden_supply_original_take;
my $eden_combat_safety_held = 0;
my $eden_original_teleport_hp;
my $eden_original_teleport_min_aggressives_in_lock;
my $eden_recovery_active = 0;
my $eden_recovery_started_at = 0;
my $eden_recovery_last_action = 0;
my $eden_combat_progress_key = '';
my $eden_combat_progress_count = 0;
my $eden_combat_deaths = 0;
my $eden_dead_seen = 0;
my $eden_mon_control_held = 0;
my %eden_original_mon_control;
my $eden_last_mvp_escape = 0;
my @task_events;
my $last_task_event_key = '';
my $last_task_map = '';
my $last_combat_at = 0;
my $last_task_x;
my $last_task_y;
my $last_position_changed_at = time;
my $onboarding_stuck_pending = 0;
my $last_stuck_recovery = 0;
my $archer_repair_attempts = 0;
my $last_archer_repair = 0;
my $expanded_repair_attempts = 0;
my $last_expanded_repair = 0;
my $supply_guard_checked = 0;
my $supply_retry_after = 0;
my $supply_storage_started_weight;
my %supply_buy_original_limits;
my $supply_route_failure_count = 0;
my $supply_route_failure_started_at = 0;
my $supply_route_abort_pending = 0;
my $supply_route_failure_from = '';
my $supply_route_failure_to = '';
my $route_failure_is_supply = 0;
my $navigation_route_resume_map = '';
my $navigation_route_resume_after = 0;
my $grind_target_guard_last_check = 0;
my $grind_target_guard_map = '';
my $grind_target_guard_idle_since = 0;
my $grind_target_guard_last_action = 0;
my $grind_target_guard_attempts = 0;
my $grind_target_guard_backoff_until = 0;
my $grind_target_guard_stall_seconds = 90.0;
my $grind_target_cache_loaded = 0;
my $grind_target_cached_map = '';
my $quest_runtime_agent;
my $quest_runtime_last_progress = 0;
my $quest_runtime_route_failures = 0;
my $quest_runtime_loaded = 0;
my $quest_runtime_supply_recovered = 0;
my $quest_runtime_recovered_from_disk = 0;
my $quest_runtime_seen_in_game = 0;
my $quest_runtime_disconnected = 0;
my $grind_hub_transition;
my $grind_hub_transition_loaded = 0;
my $grind_hub_last_action = 0;
my $grind_hub_route_failures = 0;
my $grind_hub_dialog_owned = 0;
my $grind_hub_dialog_seen = 0;
my $grind_hub_route_ready_grace = 1.0;
my $grind_hub_route_stall_seconds = 45.0;
# LEGACY_OPENKORE_COMPATIBILITY_HOTFIX (Kafra dialog close / MSI_BUSY gate)
# REMOVE_AFTER_SERVER_AGENT_GATE3_W4_MIGRATION
# rAthena keeps sd->npc_id set after a Kafra script ends with close3; only the
# client's CZ_CLOSE_DIALOG clears it. These bound the canonical close ack that
# the legacy hub flow must send before ai_useTeleport(2) can succeed.
my $grind_hub_npc_close_delay = 0.4;
my $grind_hub_npc_close_timeout = 8.0;
my $grind_hub_npc_close_id = '';
my $route_warp_pending;
my $route_warp_recovery_pending;
my %onboarding_phase_info = (
  starting => ['準備新生訓練', '正在確認角色與 Renewal 任務狀態。', ''],
  respawning => ['返回重生點', '角色已倒下，等待伺服器完成重生。', ''],
  ship_wounded => ['尋找受傷的劍士', '前往船艙內與受傷的劍士交談。', '受傷的劍士'],
  ship_exit => ['離開沉船船艙', '正在前往船艙出口。', '船艙出口'],
  island_captain => ['向船長報到', '正在前往漂流島船長的位置。', '船長 Carocc'],
  island_lumin => ['初次相遇', '正在尋找 Lumin 並聽取新生引導。', 'Lumin'],
  island_lumber => ['第一次戰鬥', '戰鬥中，正在取得任務所需木材。', '訓練怪物'],
  island_sailor => ['回報第一次戰鬥', '材料已備妥，正在返回水手身邊。', '水手'],
  sail_izlude => ['前往伊斯魯得島', '正在前往碼頭搭船。', '碼頭'],
  izlude_captain => ['抵達伊斯魯得島', '正在向學院引導員報到。', '學院引導員'],
  izlude_hun_intro => ['尋找 Hun', '正在前往 Hun 的位置。', 'Hun'],
  izlude_hun_drink => ['飲用清涼飲料', '正在使用任務提供的飲料。', 'Hun'],
  izlude_hun_finish => ['回報清涼飲料', '正在與 Hun 完成入學前教學。', 'Hun'],
  academy_route => ['前往新生學院', '正在前往克里圖拉學院櫃檯。', '新生學院櫃檯'],
  academy_registration => ['新生學院報到', '正在辦理克里圖拉學院新生登記。', '學院櫃檯'],
  academy_pet_intro => ['學院基礎介紹', '正在與學院講師完成基礎介紹。', '學院講師'],
  academy_training_route => ['前往訓練場', '正在前往新生學院訓練場。', '新生訓練場'],
  academy_training_heal => ['訓練中補給', '生命低於安全門檻，正在使用新手藥水。', ''],
  academy_basic_skill => ['提升基本技能', '正在使用技能點完成初心者基本技能。', ''],
  academy_training => ['新生戰鬥訓練', '戰鬥中，目標為初心者 Job Lv.10。', '訓練怪物'],
  academy_return => ['返回新生學院', '訓練條件已完成，正在返回學院。', '結業引導員'],
  academy_graduation => ['辦理一轉結業', '正在向結業引導員確認一轉資格。', '結業引導員'],
  academy_exit => ['離開新手村', '一轉已完成，正在前往普隆德拉原野 08。', '結業引導員'],
  returning_hunt => ['前往第一張掛機地圖', '正在前往普隆德拉原野 08，抵達後會自動開始掛機。', '普隆德拉原野 08'],
  awaiting_map => ['新生訓練完成', '已抵達普隆德拉原野 08並開始掛機。後續可依角色等級選擇推薦地圖。', '普隆德拉原野 08']
);
my %eden_phase_info = (
  route_officer => ['前往伊甸園傳送員', '正由普隆德拉南門前往伊甸園傳送員。', '伊甸園傳送員'],
  enter_headquarters => ['進入伊甸園總部', '正在使用遊戲內建伊甸園傳送服務。', '伊甸園傳送員'],
  route_secretary => ['尋找伊甸園秘書', '已抵達伊甸園總部，正在前往秘書 Lime Evenor。', '秘書 Lime Evenor'],
  register_member => ['辦理伊甸園入團', '正在依官方流程填寫成員資料。', '秘書 Lime Evenor'],
  equipment_accept => ['接取 Lv.12 裝備訓練', '正在與 Instructor Boya 對話並接取原生任務 7128。', 'Instructor Boya'],
  equipment_route_field => ['前往沙漠訓練地圖', '正在前往夢羅克南東方綠洲。', 'moc_fild11'],
  equipment_dog => ['與 Talking Dog 對話', '正在同步下一個原生沙漠訓練任務。', 'Talking Dog'],
  equipment_hunt_condor => ['擊殺 Condor', '正在完成原生任務 7129。', 'Condor 10 隻'],
  equipment_hunt_wolf => ['擊殺 Baby Desert Wolf', '正在完成原生任務 7130。', 'Baby Desert Wolf 10 隻'],
  equipment_hunt_scorpion => ['擊殺 Scorpion', '正在完成原生任務 7131。', 'Scorpion 5 隻'],
  equipment26_accept => ['接取 Lv.26 裝備訓練', '正在與 Instructor Boya 對話並接取原生任務 7138。', 'Instructor Boya'],
  equipment26_route_field => ['前往幽靈洞穴', '正在前往 Payon Cave 一樓。', 'pay_dun00'],
  equipment26_karl => ['與 Eden Member Karl 對話', '正在同步幽靈洞穴的原生任務階段。', 'Eden Member Karl'],
  equipment26_hunt_skeleton => ['擊殺 Skeleton', '正在完成原生任務 7139。', 'Skeleton 15 隻'],
  equipment26_hunt_poporing => ['擊殺 Poporing', '正在完成原生任務 7140。', 'Poporing 10 隻'],
  equipment26_report_boya => ['返回 Instructor Boya', '幽靈洞穴訓練完成，正在回報原生任務 7141。', 'Instructor Boya'],
  equipment26_reward => ['領取第二套裝備', '正在向 Administrator Michael 領取原生 Lv.26 裝備。', 'Administrator Michael'],
  equipment40_accept => ['接取 Lv.40 裝備訓練', '正在與 Instructor Boya 對話並接取原生任務 7147。', 'Instructor Boya'],
  equipment40_route_field => ['前往獸人村', '正在前往 Orc Village 與 Eden Member Hooksha 會合。', 'in_orcs01'],
  equipment40_hooksha => ['與 Eden Member Hooksha 對話', '正在同步獸人村的原生任務階段。', 'Eden Member Hooksha'],
  equipment40_hunt_baby => ['擊殺 Orc Baby', '正在完成原生任務 7148。', 'Orc Baby 10 隻'],
  equipment40_hunt_warrior => ['擊殺 Orc Warrior', '正在完成原生任務 7149。', 'Orc Warrior 10 隻'],
  equipment40_hunt_lady => ['擊殺 Orc Lady', '正在完成原生任務 7150。', 'Orc Lady 10 隻'],
  equipment40_report_boya => ['返回 Instructor Boya', '獸人村訓練完成，正在回報原生任務 7151。', 'Instructor Boya'],
  equipment40_reward => ['領取第三套裝備', '正在向 Administrator Michael 領取原生 Lv.40 裝備。', 'Administrator Michael'],
  equipment_sync_target => ['同步任務目標', '正在等候 OpenKore 收到原生 mob_goal 與 mob_count。', '任務怪物'],
  equipment_report_boya => ['返回 Instructor Boya', '沙漠訓練完成，正在回報原生任務 7132。', 'Instructor Boya'],
  equipment_reward => ['領取第一套裝備', '正在向 Administrator Michael 領取四件原生伊甸園裝備。', 'Administrator Michael'],
  equipment_closing_dialog => ['等待 NPC 對話結束', '裝備已發放，正在等待原生 TalkNPC 完整結束。', 'Administrator Michael'],
  equipment_supply => ['任務途中補給', '恢復品不足，正在回城販售戰利品並補齊消耗品。', '普隆德拉道具商'],
  equipment_returning_hunt => ['返回掛機地圖', '裝備已取得，正在前往目前等級的推薦掛機地圖。', '等級推薦地圖'],
  equipment_complete => ['Lv.12 裝備訓練完成', '四件原生伊甸園裝備已存入角色道具欄。', '第一套伊甸園裝備'],
  returning_hunt => ['返回掛機地圖', '伊甸園入團完成，正在前往目前等級的推薦掛機地圖。', '等級推薦地圖'],
  complete => ['伊甸園入團完成', '已取得伊甸園徽章並恢復等級推薦掛機。', '等級推薦地圖']
);
my %job_routes = (
  swordman => ['iz_ac01', 60, 67],
  mage => ['iz_ac01', 60, 67],
  archer => ['iz_ac01', 60, 67],
  acolyte => ['iz_ac01', 60, 67],
  merchant => ['iz_ac01', 60, 67],
  thief => ['iz_ac01', 60, 67],
  supernovice => ['iz_ac01', 60, 67],
  taekwon => ['iz_ac01', 60, 67],
  gunslinger => ['iz_ac01', 60, 67],
  ninja => ['iz_ac01', 60, 67],
);
my %grind_hubs = (
  prontera => {
    id => 'prontera', name => '普隆德拉', npcMap => 'prontera', npcX => 151, npcY => 29,
    saveMap => 'prontera', saveX => 150, saveY => 33,
    storageNpc => 'prontera 151 29', shopNpc => 'prt_in 126 76'
  },
  payon => {
    id => 'payon', name => '斐揚', npcMap => 'payon', npcX => 181, npcY => 104,
    saveMap => 'payon', saveX => 160, saveY => 58,
    storageNpc => 'payon 181 104', shopNpc => 'payon 159 96'
  },
  morocc => {
    id => 'morocc', name => '夢羅克', npcMap => 'morocc', npcX => 156, npcY => 97,
    saveMap => 'morocc', saveX => 156, saveY => 46,
    storageNpc => 'morocc 156 97', shopNpc => 'morocc 146 103'
  },
  geffen => {
    id => 'geffen', name => '吉芬', npcMap => 'geffen', npcX => 120, npcY => 62,
    saveMap => 'geffen', saveX => 119, saveY => 40,
    storageNpc => 'geffen 120 62', shopNpc => 'geffen_in 77 167'
  },
  izlude => {
    id => 'izlude', name => '伊斯魯德島', npcMap => 'izlude', npcX => 128, npcY => 148,
    saveMap => 'izlude', saveX => 94, saveY => 103,
    storageNpc => 'izlude 128 148', shopNpc => 'izlude_in 57 110'
  }
);
sub job_route_target {
  my ($job) = @_;
  return $job_routes{$job};
}

sub job_route_distance {
  return 3;
}

sub job_resume_target {
  my $level = $char ? number_or_zero($char->{lv}) : 1;
  return ['pay_dun00', 73, 78] if $level >= 26;
  return ['moc_fild11', 180, 253] if $level >= 12;
  return ['prt_fild08', 170, 374];
}
Plugins::register($name, 'Exports the authoritative OpenKore status packet snapshot.', \&unload, \&unload);
my $hooks = Plugins::addHooks(
  ['mainLoop_pre', \&process_route_warp_recovery],
  ['mainLoop_pre', \&export_status],
  ['packet_mapChange', \&eden_map_change_guard],
  ['checkMonsterAutoAttack', \&quest_runtime_filter_candidate],
  ['shouldDropTarget', \&quest_runtime_drop_target],
  ['AI_storage_auto_limit_reached', \&prefer_sell_before_storage],
  ['ai_canStartStorageSellBuy', \&guard_auto_supply_start],
  ['AI_storage_auto_queued', \&record_supply_storage_start],
  ['AI_storage_auto_completed', \&finish_supply_storage_cycle],
  ['AI_buy_auto_queued', \&reserve_storage_zeny],
  ['AI_buy_auto_completed', \&restore_supply_buy_limits],
  ['fail_calc_map_route', \&record_failed_map_route],
  ['packet_pubMsg', \&record_public_chat],
  ['packet_selfChat', \&record_self_chat],
  ['packet_privMsg', \&record_private_chat],
  ['packet_sentPM', \&record_sent_private_chat],
  ['packet_partyMsg', \&record_party_chat],
  ['packet_guildMsg', \&record_guild_chat],
  ['packet_clanMsg', \&record_clan_chat],
  ['packet_pre/battleground_message', \&record_battleground_chat],
  ['packet_sysMsg', \&record_system_chat],
  ['npc_chat', \&record_channel_chat],
  ['packet_emotion', \&record_emotion],
  ['packet_skillfail', \&record_social_failure],
  ['attack_start', \&record_attack_started],
  ['packet_attack', \&record_attack_packet],
  ['packet_skilluse', \&record_skill_use_packet],
  ['packet_useitem', \&record_route_warp_item_use],
  ['Network::Receive::map_changed', \&record_route_warp_map_change],
  ['npc_talk', \&record_task_npc_talk],
  ['npc_talk_done', \&record_grind_hub_npc_close_prompt],
  ['packet/npc_image', \&record_grind_hub_npc_close_ack],
  ['quest_mission_updated', \&record_task_mission],
  ['route', \&record_route_status]
);

sub route_warp_navigation_active {
  return 0 if $grind_hub_transition && $grind_hub_transition->{active};
  return 0 if !number_or_zero($config{route_warpByItem})
    && !number_or_zero($config{saveMap_warp});
  return AI::inQueue('route', 'mapRoute', 'teleport') ? 1 : 0;
}

sub record_route_warp_item_use {
  my (undef, $args) = @_;
  return if !$char || !$field || !route_warp_navigation_active();
  return if !defined($args->{userID}) || $args->{userID} ne $accountID;
  return if number_or_zero($args->{itemID}) != 602
    || number_or_zero($args->{success}) != 1;
  return if !$char->{pos};
  $route_warp_pending = {
    map => $field->baseName,
    x => number_or_zero($char->{pos}{x}),
    y => number_or_zero($char->{pos}{y}),
    usedAt => time
  };
}

sub record_route_warp_map_change {
  if ($grind_hub_transition && $grind_hub_transition->{active}
    && ($grind_hub_transition->{stage} || '') eq 'verifying') {
    $grind_hub_transition->{verificationArrived} = true;
    $grind_hub_transition->{verificationMap} = $field ? $field->baseName : '';
    $grind_hub_transition->{verificationX} =
      $char && $char->{pos} ? number_or_zero($char->{pos}{x}) : 0;
    $grind_hub_transition->{verificationY} =
      $char && $char->{pos} ? number_or_zero($char->{pos}{y}) : 0;
    $grind_hub_transition->{updatedAt} = int(time * 1000);
    grind_hub_transition_write_state();
    $route_warp_pending = undef;
    return;
  }

  my $pending = $route_warp_pending;
  $route_warp_pending = undef;
  return if !$pending || time - number_or_zero($pending->{usedAt}) > 15;
  return if !$char || !$char->{pos} || !$field;
  my $same_map = $field->baseName eq ($pending->{map} || '');
  my $same_position = abs(number_or_zero($char->{pos}{x}) - number_or_zero($pending->{x})) <= 2
    && abs(number_or_zero($char->{pos}{y}) - number_or_zero($pending->{y})) <= 2;
  return if !$same_map || !$same_position;
  $route_warp_recovery_pending = {
    map => $field->baseName,
    x => number_or_zero($char->{pos}{x}),
    y => number_or_zero($char->{pos}{y})
  };
}

# LEGACY_OPENKORE_COMPATIBILITY_HOTFIX (Kafra dialog close / MSI_BUSY gate)
# REMOVE_AFTER_SERVER_AGENT_GATE3_W4_MIGRATION
# The server only sends ZC_CLOSE_DIALOG after a script runs close/close3; the
# NPC session is still open server-side until the client answers with
# CZ_CLOSE_DIALOG. Capture the NPC id as soon as the prompt arrives so the
# close gate can send the canonical ack even though %talk is already cleared.
sub record_grind_hub_npc_close_prompt {
  my (undef, $args) = @_;
  return if !$grind_hub_transition || !$grind_hub_transition->{active};
  return if ($grind_hub_transition->{stage} || '') ne 'saving'
    && ($grind_hub_transition->{stage} || '') ne 'closing';
  return if !$grind_hub_dialog_owned;
  my $id = defined($args->{ID}) ? $args->{ID} : '';
  $grind_hub_npc_close_id = $id if defined($id) && $id ne '';
  return 1;
}

# A close3 script asks rAthena to clear its cutin once the client acknowledges
# the close (npc_scriptcont(..., closing=true) -> clif_cutin(sd, "", 255)).
# Receiving that image-clear packet is a server-generated ack that the NPC
# session was actually ended, so verification no longer races sd->npc_id.
sub record_grind_hub_npc_close_ack {
  my (undef, $args) = @_;
  return if !$grind_hub_transition || !$grind_hub_transition->{active};
  return if number_or_zero($args->{type}) != 255;
  return if !number_or_zero($grind_hub_transition->{npcDialogCloseRequestedAt});
  return if $grind_hub_transition->{npcDialogClosedAt};
  $grind_hub_transition->{npcDialogClosedAt} = int(time * 1000);
  $grind_hub_transition->{npcDialogCloseAck} = 'image_clear';
  grind_hub_transition_write_state();
  return 1;
}

sub process_route_warp_recovery {
  return if !$route_warp_recovery_pending;
  my $recovery = $route_warp_recovery_pending;
  $route_warp_recovery_pending = undef;
  configModify('route_warpByItem', 0, 1);
  configModify('saveMap_warp', 0, 1);
  AI::clear();
  Commands::run('ai auto');
  append_task_event(
    'recovery',
    '停用無進展回城捷徑',
    '蝴蝶翅膀回到原地，已停用回城捷徑並改用一般地圖路線。',
    $recovery->{map} || '',
    join('|', 'route_warp_same_position', $recovery->{map} || '',
      number_or_zero($recovery->{x}), number_or_zero($recovery->{y}), int(time))
  );
}

sub record_attack_started {
  $last_combat_at = time;
  if ($quest_runtime_agent && quest_runtime_policy_mode() eq 'NO_ATTACK') {
    $quest_runtime_agent->{prohibitedAttackStarts} =
      number_or_zero($quest_runtime_agent->{prohibitedAttackStarts}) + 1;
    quest_runtime_write_state();
  }
}

sub record_attack_packet {
  my (undef, $args) = @_;
  return if !$char || !defined($args->{sourceID}) || $args->{sourceID} ne $accountID;
  $last_combat_at = time;
  if ($quest_runtime_agent && quest_runtime_policy_mode() eq 'NO_ATTACK') {
    $quest_runtime_agent->{prohibitedAttackPackets} =
      number_or_zero($quest_runtime_agent->{prohibitedAttackPackets}) + 1;
    quest_runtime_write_state();
  }
}

sub record_skill_use_packet {
  my (undef, $args) = @_;
  return if !$quest_runtime_agent || quest_runtime_policy_mode() ne 'NO_ATTACK';
  return if !defined($args->{sourceID}) || $args->{sourceID} ne $accountID;
  return if defined($args->{targetID}) && $args->{targetID} eq $accountID;
  $quest_runtime_agent->{offensiveSkillPackets} =
    number_or_zero($quest_runtime_agent->{offensiveSkillPackets}) + 1;
  quest_runtime_write_state();
}

sub prefer_sell_before_storage {
  my (undef, $args) = @_;
  return if !$config{sellAuto} || !$config{sellAuto_npc};
  # OpenKore checks storage before selling when both share the weight trigger.
  # Defer that first storage attempt so the normal sell -> buy -> storage chain
  # can liquidate loot before evaluating the character's buying power.
  $args->{return} = 1;
}

sub eden_equipment_task_active {
  return $eden_active
    && ($eden_task_id eq 'equipment12' || $eden_task_id eq 'equipment26'
      || $eden_task_id eq 'equipment40');
}

sub guard_auto_supply_start {
  my (undef, $args) = @_;
  if ($quest_runtime_agent && $quest_runtime_agent->{active}
    && (($quest_runtime_agent->{objective}{type} || '') eq 'COMBAT_HOLD')) {
    $args->{return} = 1;
    return;
  }
  if (eden_equipment_task_active() && !$eden_supply_active) {
    $args->{return} = 1;
    return;
  }
  $args->{return} = 1 if time < $supply_retry_after;
}

sub record_failed_map_route {
  my (undef, $args) = @_;
  if ($grind_hub_transition && $grind_hub_transition->{active}) {
    $grind_hub_route_failures++;
    return;
  }
  if ($quest_runtime_agent && $quest_runtime_agent->{active}) {
    $quest_runtime_route_failures++;
    return;
  }
  if ($eden_active) {
    $onboarding_stuck_pending = 1;
    $eden_route_stuck_count++;
    return;
  }
  my $is_supply = AI::inQueue('sellAuto', 'buyAuto', 'storageAuto') ? 1 : 0;
  my $lock_map = $config{lockMap} || '';
  return if !$is_supply && $lock_map eq '' && !$job_route_key;

  my $now = time;
  my $from = $args->{map_from} || '';
  my $to = $args->{map_to} || '';
  if (!$supply_route_failure_started_at
    || $from ne $supply_route_failure_from
    || $to ne $supply_route_failure_to
    || $now - $supply_route_failure_started_at > 30) {
    $supply_route_failure_started_at = $now;
    $supply_route_failure_count = 0;
  }
  $supply_route_failure_count++;
  $supply_route_failure_from = $from;
  $supply_route_failure_to = $to;
  if ($supply_route_failure_count >= 3) {
    $route_failure_is_supply = $is_supply;
    $supply_route_abort_pending = 1;
  }
}

sub process_supply_route_abort {
  return if !$supply_route_abort_pending;
  $supply_route_abort_pending = 0;
  $supply_route_failure_count = 0;
  $supply_route_failure_started_at = 0;
  my $retry_at = time + 300;
  if ($route_failure_is_supply) {
    $supply_retry_after = $retry_at;
  } else {
    $navigation_route_resume_map = $config{lockMap} || '';
    $navigation_route_resume_after = $retry_at;
    configModify('lockMap', '', 1) if $navigation_route_resume_map ne '';
    $job_route_key = '';
  }
  AI::clear();
  Commands::run('ai auto');
  append_task_event(
    'recovery',
    $route_failure_is_supply ? '補給路線已暫停' : '導航路線已暫停',
    $route_failure_is_supply
      ? '連續3次無法計算補給路線，5分鐘後再嘗試；角色已恢復一般行動。'
      : '連續3次無法計算導航路線，已停止重算；5分鐘後再安全重試。',
    $supply_route_failure_to,
    join('|', $route_failure_is_supply ? 'supply_route_backoff' : 'navigation_route_backoff',
      $supply_route_failure_from, $supply_route_failure_to, int($retry_at))
  );
  $route_failure_is_supply = 0;
}

sub process_navigation_route_resume {
  return if !$navigation_route_resume_after || time < $navigation_route_resume_after;
  my $map = $navigation_route_resume_map;
  $navigation_route_resume_after = 0;
  $navigation_route_resume_map = '';
  return if $map eq '' || ($config{lockMap} || '') ne '';
  configModify('lockMap', $map, 1);
  append_task_event(
    'recovery',
    '重新嘗試導航',
    '導航冷卻已結束，正在重新計算原掛機地圖路線。',
    $map,
    join('|', 'navigation_route_resume', $map, int(time))
  );
}

sub grind_target_recovery_busy {
  return 1 if ($grind_hub_transition && $grind_hub_transition->{active})
    || ($quest_runtime_agent && $quest_runtime_agent->{active})
    || $onboarding_active || $eden_active || $job_resume_pending
    || $job_route_key || $eden_supply_active || $dialog_cancel_until
    || $talk{ID} || $navigation_route_resume_after;
  return 1 if !AI::isIdle() && !AI::is('sitAuto');
  return 0;
}

sub reset_grind_target_recovery {
  $grind_target_guard_idle_since = 0;
  $grind_target_guard_attempts = 0;
  $grind_target_guard_backoff_until = 0;
}

sub nudge_stalled_grind_target {
  return 0 if !$char || !$field;
  my $pos = calcPosition($char);
  my @offsets = ([1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [-1, 1], [1, -1], [-1, -1]);
  foreach my $offset (@offsets) {
    my $x = number_or_zero($pos->{x}) + $offset->[0];
    my $y = number_or_zero($pos->{y}) + $offset->[1];
    next if !$field->isWalkable($x, $y)
      || $field->isCellOccupied({x => $x, y => $y});
    Commands::run('move ' . $field->baseName . " $x $y 0");
    return 1;
  }
  return 0;
}

sub process_persisted_grind_target_recovery {
  return if !$char || !$field || !$net || $net->getState() != Network::IN_GAME;
  my $now = time;
  return if $now - $grind_target_guard_last_check < 2.0;
  $grind_target_guard_last_check = $now;

  my $target_map = persisted_grind_target_map();
  if ($target_map ne $grind_target_guard_map) {
    $grind_target_guard_map = $target_map;
    reset_grind_target_recovery();
  }
  return if $target_map eq '';
  if (grind_target_recovery_busy()) {
    $grind_target_guard_idle_since = 0;
    return;
  }

  my $current_map = $field->baseName;
  my $lock_map_missing = ($config{lockMap} || '') ne $target_map;
  my $automation_paused = AI::state() != AI::AUTO();
  my $forced_sit = $ai_v{sitAuto_forcedBySitCommand} ? 1 : 0;
  my $outside_target_idle = $current_map ne $target_map && AI::isIdle();
  my $combat_idle_seconds = $last_combat_at
    ? $now - $last_combat_at
    : $now - $last_position_changed_at;
  my $on_target_idle_stalled = $current_map eq $target_map
    && AI::state() == AI::AUTO()
    && AI::isIdle()
    && !$char->{sitting}
    && number_or_zero($char->{hp}) > 0
    && $now - $last_position_changed_at >= $grind_target_guard_stall_seconds
    && $combat_idle_seconds >= $grind_target_guard_stall_seconds;
  if (!$lock_map_missing && !$automation_paused && !$forced_sit
    && !$outside_target_idle && !$on_target_idle_stalled) {
    reset_grind_target_recovery();
    return;
  }

  $grind_target_guard_idle_since = $now if !$grind_target_guard_idle_since;
  return if $now - $grind_target_guard_idle_since < 3.0;
  return if $now < $grind_target_guard_backoff_until;
  return if $now - $grind_target_guard_last_action < 5.0;
  if ($grind_target_guard_attempts >= 3) {
    $grind_target_guard_backoff_until = $now + 60;
    $grind_target_guard_attempts = 0;
    append_task_event(
      'recovery',
      '掛機目標恢復暫停',
      '連續3次恢復仍無導航進展，已冷卻60秒後再檢查，避免重複送出移動。',
      $target_map,
      join('|', 'grind_target_recovery_backoff', $target_map,
        int($grind_target_guard_backoff_until))
    );
    return;
  }

  configModify('lockMap', $target_map, 1) if $lock_map_missing;
  configModify('route_randomWalk', 1, 1)
    if number_or_zero($config{route_randomWalk}) != 1;
  configModify('teleportAuto_idle', 1, 1)
    if number_or_zero($config{teleportAuto_idle}) != 1;
  AI::clear() if AI::is('sitAuto') || $on_target_idle_stalled;
  Commands::run('stand') if $char->{sitting} && ($forced_sit || $current_map ne $target_map);
  Commands::run('ai auto') if $automation_paused || $on_target_idle_stalled;
  my $nudged = $on_target_idle_stalled ? nudge_stalled_grind_target() : 0;
  $grind_target_guard_attempts++;
  $grind_target_guard_last_action = $now;
  $grind_target_guard_idle_since = $now;
  if ($on_target_idle_stalled) {
    append_task_event(
      'recovery',
      '掛機閒置自動喚醒',
      '角色在掛機地圖長時間沒有移動或戰鬥，已重整 AI'
        . ($nudged ? '並移動一步。' : '；目前位置沒有可用的相鄰格。'),
      $target_map,
      join('|', 'grind_target_idle_recovery', $target_map,
        $grind_target_guard_attempts, int($now))
    );
  } else {
    append_task_event(
      'recovery',
      '恢復掛機目標',
      "偵測到執行中的導航狀態未接上已保存目標，正在恢復 $target_map。",
      $target_map,
      join('|', 'grind_target_recovery', $target_map,
        $grind_target_guard_attempts, int($now))
    );
  }
}

sub record_supply_storage_start {
  $supply_storage_started_weight = Misc::percent_weight($char)
    if $char && !defined($supply_storage_started_weight);
}

sub finish_supply_storage_cycle {
  return if !$char || !defined($supply_storage_started_weight);
  my $current_weight = Misc::percent_weight($char);
  my $return_weight = number_or_zero($config{itemsMaxWeight_sellOrStore});
  if ($return_weight > 0
    && $current_weight >= $return_weight
    && $current_weight >= $supply_storage_started_weight) {
    $supply_retry_after = time + 300;
    append_task_event(
      'recovery',
      '補給暫停重試',
      '本次補給未降低負重，5分鐘後再嘗試，角色先留在目前流程。',
      '',
      join('|', 'supply_backoff', int($current_weight), int($supply_retry_after))
    );
  } else {
    $supply_retry_after = 0;
  }
  undef $supply_storage_started_weight;
}

sub reserve_storage_zeny {
  return if !$char || !$config{storageAuto};
  my $reserve = number_or_zero($config{minStorageZeny});
  return if $reserve < 1;
  for (my $index = 0; exists $config{"buyAuto_$index"}; $index++) {
    next if $config{"buyAuto_${index}_disabled"};
    my $price = number_or_zero($config{"buyAuto_${index}_price"});
    my $maximum = number_or_zero($config{"buyAuto_${index}_maxAmount"});
    next if $price < 1 || $maximum < 1;
    my $item_id = number_or_zero($config{"buyAuto_$index"});
    next if $item_id < 1;
    my $current = $char->inventory->sumByNameID(
      $item_id,
      $config{"buyAuto_${index}_onlyIdentified"}
    );
    my $available = number_or_zero($char->{zeny}) - $reserve;
    $available = 0 if $available < 0;
    my $safe_maximum = $current + int($available / $price);
    next if $safe_maximum >= $maximum;
    $supply_buy_original_limits{$index} = {
      maxAmount => $config{"buyAuto_${index}_maxAmount"},
      batchSize => $config{"buyAuto_${index}_batchSize"}
    };
    $config{"buyAuto_${index}_maxAmount"} = $safe_maximum;
    $config{"buyAuto_${index}_batchSize"} = $safe_maximum - $current;
  }
}

sub restore_supply_buy_limits {
  for my $index (keys %supply_buy_original_limits) {
    $config{"buyAuto_${index}_maxAmount"} =
      $supply_buy_original_limits{$index}{maxAmount};
    $config{"buyAuto_${index}_batchSize"} =
      $supply_buy_original_limits{$index}{batchSize};
  }
  %supply_buy_original_limits = ();
}

sub unload {
  &restore_supply_buy_limits;
  grind_hub_transition_load_state();
  grind_hub_restore_background_ai();
  quest_runtime_restore_hold_settings();
  quest_runtime_restore_policy(0);
  Plugins::delHooks($hooks);
}

sub number_or_zero {
  my ($value) = @_;
  return defined($value) ? 0 + $value : 0;
}

sub json_string {
  my ($value) = @_;
  $value = '' if !defined($value);
  $value =~ s/\\/\\\\/g;
  $value =~ s/"/\\"/g;
  $value =~ s/\r/\\r/g;
  $value =~ s/\n/\\n/g;
  $value =~ s/\t/\\t/g;
  return '"' . $value . '"';
}

sub quest_runtime_root {
  my @control_folders = Settings::getControlFolders();
  return if !@control_folders;
  return File::Spec->catdir($control_folders[0], '..');
}

sub web_presence_marker_path {
  my ($mode) = @_;
  my $root = quest_runtime_root();
  return $root
    ? File::Spec->catfile($root, 'commands',
      $mode eq 'high'
        ? 'web-presence-high.json'
        : $mode eq 'hidden'
          ? 'web-presence-hidden.json'
          : 'web-presence-low.json')
    : undef;
}

sub sync_web_presence_marker {
  my ($entries) = @_;
  my %present = map { $_ => 1 } @{$entries || []};
  my $detected_mode = $present{'web-presence-high.json'}
    ? 'high'
    : $present{'web-presence-low.json'}
      ? 'low'
      : $present{'web-presence-hidden.json'} ? 'hidden' : '';
  if (!$detected_mode) {
    $web_presence_active_until = 0;
    $web_presence_last_read = 0;
    $web_presence_mode = '';
    $web_presence_interest = 'NO_WEB';
    %web_presence_domains = ();
    $web_presence_status_interval = 0;
    $web_presence_command_interval = 0;
    return;
  }
  my $now = time;
  $web_presence_last_read = 0 if $web_presence_mode ne $detected_mode;
  return if $now - $web_presence_last_read < 1.0;
  $web_presence_last_read = $now;
  my $path = web_presence_marker_path($detected_mode);
  return if !$path;
  open(my $file, '<:raw', $path) or return;
  local $/;
  my $content = <$file>;
  close($file);
  my $marker = eval { decode_json($content) };
  my $expires_at = $marker && ref($marker) eq 'HASH'
    ? number_or_zero($marker->{expiresAt}) / 1000
    : 0;
  if ($expires_at > $now) {
    $web_presence_active_until = $expires_at;
    $web_presence_mode = $detected_mode;
    my $interest = $marker->{interest} || '';
    $web_presence_interest = $interest =~ /^(?:IDLE_PAGE|COMBAT_PAGE|QUEST_PAGE|INVENTORY_PAGE|SOCIAL_PAGE|OTHER_GAME_PAGE|HIDDEN)$/
      ? $interest
      : $detected_mode eq 'high'
        ? 'COMBAT_PAGE'
        : $detected_mode eq 'hidden' ? 'HIDDEN' : 'OTHER_GAME_PAGE';
    %web_presence_domains = map { $_ => 1 }
      grep { /^(?:combat|vitals|quest|inventory|ownership|map|social|journal|events|fullState)$/ }
      @{ ref($marker->{domains}) eq 'ARRAY' ? $marker->{domains} : [] };
    my $status_ms = number_or_zero($marker->{statusExportMs});
    my $command_ms = number_or_zero($marker->{commandPollMs});
    $web_presence_status_interval = $status_ms >= 250 && $status_ms <= 30000
      ? $status_ms / 1000
      : 0;
    $web_presence_command_interval = $command_ms >= 200 && $command_ms <= 5000
      ? $command_ms / 1000
      : 0;
    return;
  }
  $web_presence_active_until = 0;
  $web_presence_mode = '';
  $web_presence_interest = 'NO_WEB';
  %web_presence_domains = ();
  $web_presence_status_interval = 0;
  $web_presence_command_interval = 0;
  unlink($path);
}

sub web_high_frequency_active {
  return $web_presence_active_until > time && $web_presence_mode eq 'high' ? 1 : 0;
}

sub web_viewer_active {
  return $web_presence_active_until > time ? 1 : 0;
}

sub web_observation_interest {
  return web_viewer_active() ? $web_presence_interest : 'NO_WEB';
}

sub web_observation_domain_active {
  my ($domain) = @_;
  return web_viewer_active() && $web_presence_domains{$domain} ? 1 : 0;
}

sub web_status_interval {
  my $interest = web_observation_interest();
  return 0.10 if time < $command_status_burst_until;
  return $web_presence_status_interval
    if web_viewer_active() && $web_presence_status_interval > 0;
  return 0.30 if $interest eq 'COMBAT_PAGE';
  return 1.00 if $interest eq 'QUEST_PAGE';
  return 2.00 if $interest eq 'INVENTORY_PAGE'
    || $interest eq 'SOCIAL_PAGE'
    || $interest eq 'OTHER_GAME_PAGE';
  return 5.00 if $interest eq 'IDLE_PAGE';
  return 10.00 if $interest eq 'HIDDEN';
  return 30.00;
}

sub web_command_interval {
  my $interest = web_observation_interest();
  return $web_presence_command_interval
    if web_viewer_active() && $web_presence_command_interval > 0;
  return 0.25 if $interest eq 'COMBAT_PAGE';
  return 0.50 if $interest eq 'QUEST_PAGE'
    || $interest eq 'INVENTORY_PAGE'
    || $interest eq 'SOCIAL_PAGE'
    || $interest eq 'OTHER_GAME_PAGE';
  return 1.00;
}

sub observe_domain_revision {
  my ($domain, $signature) = @_;
  $signature = '' if !defined($signature);
  if (!exists($domain_signature{$domain}) || $domain_signature{$domain} ne $signature) {
    $domain_signature{$domain} = $signature;
    $domain_revision{$domain} = number_or_zero($domain_revision{$domain}) + 1;
  }
  return number_or_zero($domain_revision{$domain});
}

sub quest_runtime_state_path {
  my $root = quest_runtime_root();
  return $root ? File::Spec->catfile($root, 'quest-runtime-agent.json') : undef;
}

sub quest_runtime_write_state {
  return 0 if !$quest_runtime_agent;
  my $path = quest_runtime_state_path();
  return 0 if !$path;
  my $temporary = $path . '.tmp';
  open(my $file, '>:raw', $temporary) or return 0;
  print $file encode_json($quest_runtime_agent);
  close($file) or return 0;
  return rename($temporary, $path) ? 1 : 0;
}

sub quest_runtime_load_state {
  return if $quest_runtime_loaded;
  $quest_runtime_loaded = 1;
  my $path = quest_runtime_state_path();
  return if !$path || !-f $path;
  open(my $file, '<:raw', $path) or return;
  local $/;
  my $content = <$file>;
  close($file);
  my $loaded = eval { decode_json($content) };
  return if !$loaded || ref($loaded) ne 'HASH';
  $quest_runtime_agent = $loaded;
  $quest_runtime_recovered_from_disk = 1;
  # An active persisted policy is restored before any combat AI can run.
  quest_runtime_apply_policy($quest_runtime_agent->{combatPolicy}, 0);
}

# LEGACY_OPENKORE_COMPATIBILITY_HOTFIX
# REMOVE_AFTER_SERVER_AGENT_GATE3_W4_MIGRATION
# The grind hub transition below is a temporary compatibility shim for the
# legacy OpenKore controller. It exists only until SERVER_AGENT Gate 3 + W4
# replaces the legacy map-change path. It is not the future navigation
# architecture and must not be extended into a routing engine.
sub grind_hub_transition_path {
  my $root = quest_runtime_root();
  return $root ? File::Spec->catfile($root, 'grind-hub-transition.json') : undef;
}

sub grind_target_path {
  my $root = quest_runtime_root();
  return $root ? File::Spec->catfile($root, 'grind-target.json') : undef;
}

sub persisted_grind_target_map {
  return $grind_target_cached_map if $grind_target_cache_loaded;
  $grind_target_cache_loaded = 1;
  $grind_target_cached_map = '';
  my $path = grind_target_path();
  return '' if !$path || !-f $path;
  open(my $file, '<:raw', $path) or return '';
  local $/;
  my $content = <$file>;
  close($file);
  my $target = eval { decode_json($content) };
  return '' if !$target || ref($target) ne 'HASH';
  my $map = $target->{mapId} || '';
  $grind_target_cached_map = $map =~ /^[a-z0-9_]{1,31}$/ ? $map : '';
  return $grind_target_cached_map;
}

sub invalidate_grind_target_cache {
  $grind_target_cache_loaded = 0;
  $grind_target_cached_map = '';
}

sub grind_hub_transition_valid {
  my ($state) = @_;
  return 0 if !$state || ref($state) ne 'HASH';
  my $target_map = $state->{target}{mapId} || '';
  my $hub_id = $state->{hub}{id} || '';
  return 0 if $target_map !~ /^[a-z0-9_]{1,31}$/;
  return 0 if !$grind_hubs{$hub_id};
  my $expected = $grind_hubs{$hub_id};
  foreach my $key (qw(npcMap npcX npcY saveMap saveX saveY storageNpc shopNpc)) {
    return 0 if !defined($state->{hub}{$key});
    my $actual_value = $state->{hub}{$key};
    my $expected_value = $expected->{$key};
    return 0 if "$actual_value" ne "$expected_value";
  }
  return 1;
}

sub grind_hub_write_json_file {
  my ($path, $value) = @_;
  return 0 if !$path;
  my $temporary = $path . '.tmp';
  open(my $file, '>:raw', $temporary) or return 0;
  print $file encode_json($value);
  close($file) or return 0;
  return rename($temporary, $path) ? 1 : 0;
}

sub grind_hub_transition_write_state {
  my $path = grind_hub_transition_path();
  return grind_hub_write_json_file($path, $grind_hub_transition);
}

sub grind_hub_transition_load_state {
  return if $grind_hub_transition_loaded;
  $grind_hub_transition_loaded = 1;
  my $path = grind_hub_transition_path();
  return if !$path || !-f $path;
  open(my $file, '<:raw', $path) or return;
  local $/;
  my $content = <$file>;
  close($file);
  my $loaded = eval { decode_json($content) };
  return if !grind_hub_transition_valid($loaded);
  $grind_hub_transition = $loaded;
}

sub grind_hub_set_stage {
  my ($stage, $title, $detail, $target) = @_;
  $grind_hub_transition->{stage} = $stage;
  $grind_hub_transition->{updatedAt} = int(time * 1000);
  grind_hub_transition_write_state();
  append_task_event('action', $title, $detail, $target,
    join('|', 'grind_hub', $stage, $grind_hub_transition->{target}{mapId} || ''));
}

sub grind_hub_restore_previous_target {
  my $path = grind_target_path();
  return if !$path;
  my $previous = $grind_hub_transition->{previousTarget};
  if ($previous && ref($previous) eq 'HASH' && $previous->{mapId}) {
    grind_hub_write_json_file($path, $previous);
  } elsif (-f $path) {
    unlink($path);
  }
}

sub grind_hub_background_ai_keys {
  return qw(attackAuto route_randomWalk itemsTakeAuto teleportAuto_idle);
}

sub grind_hub_quiesce_background_ai {
  return if !$grind_hub_transition;
  my $changed = 0;
  if (!exists($grind_hub_transition->{priorAiSettings})) {
    my %snapshot;
    foreach my $key (grind_hub_background_ai_keys()) {
      $snapshot{$key} = number_or_zero($config{$key});
    }
    $grind_hub_transition->{priorAiSettings} = \%snapshot;
    $changed = 1;
  }
  foreach my $key (grind_hub_background_ai_keys()) {
    next if number_or_zero($config{$key}) == 0;
    configModify($key, 0, 1);
    $changed = 1;
  }
  grind_hub_transition_write_state() if $changed;
}

sub grind_hub_restore_background_ai {
  return if !$grind_hub_transition;
  my $prior = $grind_hub_transition->{priorAiSettings};
  if ($prior && ref($prior) eq 'HASH') {
    foreach my $key (grind_hub_background_ai_keys()) {
      next if !exists($prior->{$key});
      configModify($key, number_or_zero($prior->{$key}), 1);
    }
    delete $grind_hub_transition->{priorAiSettings};
  }
  if (defined($grind_hub_transition->{priorAttackAuto})) {
    configModify('attackAuto', $grind_hub_transition->{priorAttackAuto}, 1);
    delete $grind_hub_transition->{priorAttackAuto};
  }
  grind_hub_transition_write_state();
}

sub grind_hub_restore_prior_route_settings {
  my $prior = $grind_hub_transition->{priorConfig} || {};
  my %optional = (
    lockMap_x => 'lockMapX',
    lockMap_y => 'lockMapY',
    lockMap_randX => 'lockMapRandX',
    lockMap_randY => 'lockMapRandY',
    route_warpByItem => 'routeWarpByItem',
    route_warpByItem_chaining => 'routeWarpByItemChaining',
    route_warpByItem_minDistance => 'routeWarpByItemMinDistance',
    route_warpItem_minGain => 'routeWarpItemMinGain',
    saveMap_warp => 'saveMapWarp',
    saveMap_warp_minDistance => 'saveMapWarpMinDistance'
  );
  foreach my $key (keys %optional) {
    my $value = $prior->{ $optional{$key} };
    next if !defined($value) || $value eq '';
    configModify($key, number_or_zero($value), 1);
  }
}

sub grind_hub_transition_fail {
  my ($reason) = @_;
  my $prior = $grind_hub_transition->{priorConfig} || {};
  grind_hub_restore_previous_target();
  configModify('lockMap', $prior->{lockMap} || '', 1);
  configModify('saveMap', $prior->{saveMap} || '', 1);
  configModify('saveMap_x', $prior->{saveMapX} || '', 1);
  configModify('saveMap_y', $prior->{saveMapY} || '', 1);
  configModify('storageAuto_npc', $prior->{storageNpc} || '', 1);
  configModify('sellAuto_npc', $prior->{sellNpc} || '', 1);
  grind_hub_restore_prior_route_settings();
  grind_hub_restore_background_ai();
  $grind_hub_transition->{routeStarted} = 0;
  $grind_hub_transition->{active} = false;
  $grind_hub_transition->{stage} = 'failed';
  $grind_hub_transition->{error} = $reason;
  $grind_hub_transition->{updatedAt} = int(time * 1000);
  grind_hub_transition_write_state();
  $grind_hub_dialog_owned = 0;
  $grind_hub_dialog_seen = 0;
  $grind_hub_npc_close_id = '';
  AI::clear();
  Commands::run('ai auto');
  append_task_event('error', '掛機據點變更已停止',
    "卡普拉據點變更未完成：$reason。已恢復原掛機目標。",
    $grind_hub_transition->{hub}{name} || '',
    join('|', 'grind_hub_failed', $reason, int(time)));
}

sub grind_hub_transition_finish {
  my $hub = $grind_hub_transition->{hub};
  my $target_map = $grind_hub_transition->{target}{mapId};
  configModify('saveMap', $hub->{saveMap}, 1);
  configModify('saveMap_x', $hub->{saveX}, 1);
  configModify('saveMap_y', $hub->{saveY}, 1);
  configModify('storageAuto_npc', $hub->{storageNpc}, 1);
  configModify('sellAuto_npc', $hub->{shopNpc}, 1);
  configModify('buyAuto_0_npc', $hub->{shopNpc}, 1) if $config{buyAuto_0};
  configModify('route_warpByItem', 1, 1);
  configModify('route_warpByItem_chaining', 0, 1);
  configModify('route_warpByItem_minDistance', 150, 1);
  configModify('route_warpItem_minGain', 40, 1);
  configModify('saveMap_warp', 1, 1);
  configModify('saveMap_warp_minDistance', 80, 1);
  configModify('lockMap', $target_map, 1);
  grind_hub_restore_background_ai();
  $grind_hub_transition->{routeStarted} = 0;
  $grind_hub_transition->{active} = false;
  $grind_hub_transition->{stage} = 'complete';
  $grind_hub_transition->{completedAt} = int(time * 1000);
  grind_hub_transition_write_state();
  $grind_hub_dialog_owned = 0;
  $grind_hub_dialog_seen = 0;
  $grind_hub_npc_close_id = '';
  AI::clear();
  Commands::run('ai auto');
  append_task_event('action', '據點登記完成',
    '儲存點與補給城市已更新，正在前往新的掛機地圖。',
    $grind_hub_transition->{target}{name} || $target_map,
    join('|', 'grind_hub_complete', $target_map));
}

sub accept_grind_hub_transition {
  my ($argument) = @_;
  my $command = eval { decode_json($argument) };
  return (0, '掛機據點指令格式錯誤') if !$command || ref($command) ne 'HASH';
  $grind_hub_transition_loaded = 0;
  $grind_hub_transition = undef;
  grind_hub_transition_load_state();
  return (0, '掛機據點計畫缺失或未通過白名單')
    if !grind_hub_transition_valid($grind_hub_transition);
  return (0, '掛機地圖與據點計畫不一致')
    if ($command->{mapId} || '') ne ($grind_hub_transition->{target}{mapId} || '')
      || ($command->{hubId} || '') ne ($grind_hub_transition->{hub}{id} || '');
  $grind_hub_transition->{active} = true;
  $grind_hub_transition->{stage} ||= 'requested';
  # LEGACY_OPENKORE_COMPATIBILITY_HOTFIX: a fresh command must never inherit
  # a previous run's Kafra dialog-close / verification evidence.
  delete $grind_hub_transition->{saveSelected};
  delete $grind_hub_transition->{verificationStartedAt};
  delete $grind_hub_transition->{verificationArrived};
  delete $grind_hub_transition->{verificationMap};
  delete $grind_hub_transition->{npcDialogCloseRequestedAt};
  delete $grind_hub_transition->{npcDialogClosedAt};
  delete $grind_hub_transition->{npcDialogCloseMs};
  delete $grind_hub_transition->{npcDialogCloseNpcId};
  delete $grind_hub_transition->{npcDialogCloseAck};
  delete $grind_hub_transition->{npcDialogCloseTimeout};
  $grind_hub_dialog_owned = 0;
  $grind_hub_dialog_seen = 0;
  $grind_hub_npc_close_id = '';
  grind_hub_transition_write_state();
  return (1, '已開始變更掛機據點');
}

sub process_grind_hub_dialog {
  return 0 if !$grind_hub_dialog_owned;
  if (!$talk{ID}) {
    if ($grind_hub_dialog_seen) {
      if (!$grind_hub_transition->{saveSelected}) {
        grind_hub_transition_fail('卡普拉對話結束前未執行儲存');
        return 1;
      }
      return process_grind_hub_npc_close_gate();
    }
    if (time - number_or_zero($grind_hub_transition->{dialogStartedAt}) >= 30) {
      grind_hub_transition_fail('卡普拉對話逾時');
    }
    return 1;
  }
  $grind_hub_dialog_seen = 1;
  return 1 if time - $grind_hub_last_action < 0.35;
  my $stage = $ai_v{'npc_talk'}{'talk'} || '';
  if ($stage eq 'next') {
    $messageSender->sendTalkContinue($talk{ID});
  } elsif ($stage eq 'select' && $talk{responses}) {
    my $save_index = -1;
    for (my $index = 0; $index < @{$talk{responses}}; $index++) {
      my $response = bytesToString($talk{responses}[$index] || '');
      if ($response =~ /^\s*Save\s*$/i) {
        $save_index = $index;
        last;
      }
    }
    if ($save_index < 0) {
      grind_hub_transition_fail('目標卡普拉沒有儲存服務');
      return 1;
    }
    $messageSender->sendTalkResponse($talk{ID}, $save_index + 1);
    $grind_hub_transition->{saveSelected} = true;
    grind_hub_transition_write_state();
  } elsif ($stage eq 'close') {
    $grind_hub_npc_close_id = $talk{ID};
    return process_grind_hub_npc_close_gate();
  } else {
    return 1;
  }
  $grind_hub_last_action = time;
  return 1;
}

# LEGACY_OPENKORE_COMPATIBILITY_HOTFIX (Kafra dialog close / MSI_BUSY gate)
# REMOVE_AFTER_SERVER_AGENT_GATE3_W4_MIGRATION
# After "Save" the Kafra script calls savepoint + F_KafEnd, which ends with
# close3. rAthena then only marks the script CLOSE and sends ZC_CLOSE_DIALOG;
# sd->npc_id stays set until the client answers CZ_CLOSE_DIALOG. Task::TalkNPC
# normally sends that delayed cancel (AFTER_NPC_CLOSE), but the legacy hub flow
# drives the dialog manually and used to jump straight to ai_useTeleport(2),
# which rAthena rejected with MSI_BUSY while sd->npc_id was still set.
# This gate sends the canonical close ack, waits for bounded evidence that the
# NPC session ended, and only then starts verification.
sub grind_hub_npc_close_complete {
  return 0 if !$grind_hub_transition;
  return 1 if $grind_hub_transition->{npcDialogClosedAt};
  return 0 if $talk{ID};
  my $talk_stage = $ai_v{'npc_talk'}{'talk'} || '';
  return 0 if $talk_stage ne '' && $talk_stage ne 'close';
  return 0 if AI::inQueue('NPC');
  my $requested = number_or_zero($grind_hub_transition->{npcDialogCloseRequestedAt});
  return 0 if !$requested;
  # Bounded fallback only: prefer the explicit server ack (image clear) above.
  return 0 if time * 1000 - $requested < 1500;
  $grind_hub_transition->{npcDialogCloseAck} ||= 'bounded_client_clear';
  return 1;
}

sub process_grind_hub_npc_close_gate {
  my $state = $grind_hub_transition;
  my $now = time;
  my $npc_id = $grind_hub_npc_close_id ne '' ? $grind_hub_npc_close_id
    : ($ai_v{'npc_talk'}{'ID'} || $talk{ID} || '');
  if (!$state->{npcDialogCloseRequestedAt}) {
    if (!number_or_zero($state->{npcDialogCloseNpcId}) && $npc_id ne '') {
      $state->{npcDialogCloseNpcId} = unpack('V', $npc_id);
    }
    if ($npc_id ne '' && $now - $grind_hub_last_action >= $grind_hub_npc_close_delay) {
      $messageSender->sendTalkCancel($npc_id);
      $state->{npcDialogCloseRequestedAt} = int($now * 1000);
      $grind_hub_last_action = $now;
      if (($state->{stage} || '') ne 'closing') {
        grind_hub_set_stage('closing', '關閉卡普拉對話',
          '儲存點已登記，正在安全結束卡普拉 NPC 對話後再驗證。',
          $state->{hub}{name} || '');
      } else {
        grind_hub_transition_write_state();
      }
    }
    return 1;
  }
  if (grind_hub_npc_close_complete()) {
    $state->{npcDialogClosedAt} ||= int($now * 1000);
    $state->{npcDialogCloseMs} = number_or_zero($state->{npcDialogClosedAt})
      - number_or_zero($state->{npcDialogCloseRequestedAt});
    delete $state->{npcDialogCloseTimeout};
    $grind_hub_dialog_owned = 0;
    $grind_hub_dialog_seen = 0;
    $grind_hub_npc_close_id = '';
    $state->{verificationStartedAt} = int($now * 1000);
    $state->{verificationArrived} = false;
    grind_hub_set_stage('verifying', '驗證城市儲存點',
      'NPC 對話已確實結束，正在使用蝴蝶翅膀確認伺服器實際儲存點。',
      $state->{hub}{name} || '');
    AI::clear();
    Commands::run('ai manual');
    ai_useTeleport(2);
    return 1;
  }
  if ($now * 1000 - number_or_zero($state->{npcDialogCloseRequestedAt})
    >= $grind_hub_npc_close_timeout * 1000) {
    $state->{npcDialogCloseTimeout} = true;
    $messageSender->sendTalkCancel($npc_id) if $npc_id ne '';
    $grind_hub_dialog_owned = 0;
    $grind_hub_dialog_seen = 0;
    $grind_hub_npc_close_id = '';
    grind_hub_transition_fail('KAFRA_DIALOG_CLOSE_TIMEOUT 卡普拉對話關閉逾時');
    return 1;
  }
  return 1;
}


sub process_grind_hub_transition {
  grind_hub_transition_load_state();
  return 0 if !$grind_hub_transition || !$grind_hub_transition->{active};
  return 0 if ($quest_runtime_agent && $quest_runtime_agent->{active})
    || $onboarding_active || $eden_active;
  if (!exists($grind_hub_transition->{priorAttackAuto})) {
    $grind_hub_transition->{priorAttackAuto} = number_or_zero($config{attackAuto});
  }
  my $background_ai_was_active = number_or_zero($config{attackAuto}) != 0
    || number_or_zero($config{route_randomWalk}) != 0
    || number_or_zero($config{itemsTakeAuto}) != 0;
  grind_hub_quiesce_background_ai();
  if ($background_ai_was_active) {
    AI::clear();
    Commands::run('ai auto');
  }
  my $hub = $grind_hub_transition->{hub};
  my $stage = $grind_hub_transition->{stage} || 'requested';
  if ($stage eq 'requested') {
    AI::clear();
    configModify('lockMap', '', 1);
    Commands::run('ai auto');
    $grind_hub_transition->{startedAt} = int(time * 1000);
    $grind_hub_transition->{routeArmedAt} = time;
    $grind_hub_transition->{routeStarted} = 0;
    $grind_hub_transition->{routeProgressAt} = time;
    $grind_hub_transition->{routeProgressMap} = $field ? $field->baseName : '';
    my $start_position = calcPosition($char);
    $grind_hub_transition->{routeProgressX} = number_or_zero($start_position->{x});
    $grind_hub_transition->{routeProgressY} = number_or_zero($start_position->{y});
    grind_hub_set_stage('routing', '前往據點卡普拉',
      '正在使用遊戲內建路線前往目標城市，可用時會採用卡普拉傳送。',
      $hub->{name});
    return 1;
  }
  if ($stage eq 'routing') {
    if ($grind_hub_route_failures >= 3
      || time * 1000 - number_or_zero($grind_hub_transition->{startedAt}) >= 300000) {
      grind_hub_transition_fail('無法抵達目標城市卡普拉');
      return 1;
    }
    my $npc = nearby_npc_at($hub->{npcMap}, $hub->{npcX}, $hub->{npcY}, 6);
    if ($npc) {
      AI::clear();
      Commands::run('ai manual');
      grind_hub_set_stage('saving', '登記城市儲存點',
        '已抵達卡普拉，正在登記復活與蝙蝶翅膀回城點。',
        $hub->{name});
      return 1;
    }
    my $position = calcPosition($char);
    if (!$grind_hub_transition->{routeStarted}) {
      my $route_ready = AI::isIdle() || AI::is('sitAuto');
      if (!$route_ready
        && time - number_or_zero($grind_hub_transition->{routeArmedAt})
          >= $grind_hub_route_ready_grace) {
        AI::clear();
        Commands::run('ai auto');
        $route_ready = 1;
      }
      return 1 if !$route_ready;
      Commands::run('stand') if $char->{sitting};
      AI::clear();
      Commands::run('ai auto');
      Commands::run("move $hub->{npcMap} $hub->{npcX} $hub->{npcY} 3");
      $grind_hub_transition->{routeStarted} = 1;
      $grind_hub_transition->{routeStartedAt} = time;
      $grind_hub_transition->{routeProgressAt} = time;
      $grind_hub_transition->{routeProgressMap} = $field->baseName;
      $grind_hub_transition->{routeProgressX} = number_or_zero($position->{x});
      $grind_hub_transition->{routeProgressY} = number_or_zero($position->{y});
      $grind_hub_transition->{routeMoveCount} =
        number_or_zero($grind_hub_transition->{routeMoveCount}) + 1;
      grind_hub_transition_write_state();
      append_task_event('action', '開始據點路線',
        '已暫停隨機走動與背景撿取，正在前往目標城市卡普拉。',
        $hub->{name},
        join('|', 'grind_hub_route_start', $hub->{id}, int(time)));
      return 1;
    }
    my $progressed = $field->baseName ne ($grind_hub_transition->{routeProgressMap} || '')
      || abs(number_or_zero($position->{x})
        - number_or_zero($grind_hub_transition->{routeProgressX})) > 0
      || abs(number_or_zero($position->{y})
        - number_or_zero($grind_hub_transition->{routeProgressY})) > 0;
    if ($progressed) {
      my $map_changed =
        $field->baseName ne ($grind_hub_transition->{routeProgressMap} || '');
      $grind_hub_transition->{routeProgressMap} = $field->baseName;
      $grind_hub_transition->{routeProgressX} = number_or_zero($position->{x});
      $grind_hub_transition->{routeProgressY} = number_or_zero($position->{y});
      $grind_hub_transition->{routeProgressAt} = time;
      grind_hub_transition_write_state() if $map_changed;
      return 1;
    }
    if (!$talk{ID}
      && time - number_or_zero($grind_hub_transition->{routeProgressAt})
        >= $grind_hub_route_stall_seconds) {
      grind_hub_transition_fail('據點路線無進展');
      return 1;
    }
    return 1;
  }
  if ($stage eq 'saving') {
    return 1 if process_grind_hub_dialog();
    my $npc = nearby_npc_at($hub->{npcMap}, $hub->{npcX}, $hub->{npcY}, 6);
    if (!$npc) {
      $grind_hub_transition->{stage} = 'routing';
      grind_hub_transition_write_state();
      Commands::run('ai auto');
      return 1;
    }
    if (time - $grind_hub_last_action >= 0.7) {
      $grind_hub_dialog_owned = 1;
      $grind_hub_dialog_seen = 0;
      $grind_hub_transition->{dialogStartedAt} = time;
      grind_hub_transition_write_state();
      $messageSender->sendTalk($npc->{ID});
      $grind_hub_last_action = time;
    }
    return 1;
  }
  if ($stage eq 'closing') {
    # LEGACY_OPENKORE_COMPATIBILITY_HOTFIX: dialog is closed but the server-side
    # NPC session is only released after the canonical CZ_CLOSE_DIALOG ack.
    return 1 if process_grind_hub_dialog();
    return 1;
  }
  if ($stage eq 'verifying') {
    if ($grind_hub_transition->{verificationArrived}) {
      # LEGACY_OPENKORE_COMPATIBILITY_HOTFIX (verification authority)
      # REMOVE_AFTER_SERVER_AGENT_GATE3_W4_MIGRATION
      # The butterfly wing lands on the server-authoritative save point, so
      # verificationMap is the acceptance evidence. config saveMap is
      # deliberately left at the pre-transition value by the dashboard handoff
      # (for rollback), so it must not gate acceptance; finish() persists the
      # confirmed hub save point once verification proves the server changed it.
      if (($grind_hub_transition->{verificationMap} || '') eq $hub->{saveMap}) {
        grind_hub_transition_finish();
      } else {
        grind_hub_transition_fail('伺服器儲存點與目標城市不一致');
      }
    } elsif (time * 1000
      - number_or_zero($grind_hub_transition->{verificationStartedAt}) >= 20000) {
      grind_hub_transition_fail('伺服器未回傳新儲存點');
    }
    return 1;
  }
  grind_hub_transition_fail('據點狀態無法辨識');
  return 1;
}

sub quest_runtime_event_dir {
  my $root = quest_runtime_root();
  return $root ? File::Spec->catdir($root, 'quest-events') : undef;
}

sub quest_runtime_emit {
  my ($type, $payload) = @_;
  return 0 if !$quest_runtime_agent || !$quest_runtime_agent->{identity};
  my $directory = quest_runtime_event_dir();
  return 0 if !$directory;
  make_path($directory) if !-d $directory;
  my $sequence = number_or_zero($quest_runtime_agent->{eventSequence}) + 1;
  $quest_runtime_agent->{eventSequence} = $sequence;
  my $identity = $quest_runtime_agent->{identity};
  my $event_id = join(':', 'evt', $identity->{questSessionId},
    number_or_zero($identity->{generation}), $sequence);
  my $event = {
    eventId => $event_id,
    type => $type,
    identity => $identity,
    payload => $payload || {},
    observedAt => int(time * 1000)
  };
  my $base = sprintf('%020d-%06d', int(time * 1000), $sequence);
  my $pending = File::Spec->catfile($directory, $base . '.pending');
  my $target = File::Spec->catfile($directory, $base . '.event');
  open(my $file, '>:raw', $pending) or return 0;
  print $file encode_json($event);
  close($file) or return 0;
  return 0 if !rename($pending, $target);
  quest_runtime_write_state();
  return 1;
}

sub quest_runtime_policy_mode {
  return '' if !$quest_runtime_agent || !$quest_runtime_agent->{combatPolicy};
  return $quest_runtime_agent->{combatPolicy}{mode} || '';
}

sub quest_runtime_is_blocked_threat {
  my ($target) = @_;
  return 0 if !$quest_runtime_agent || !$target;
  my $name_id = number_or_zero($target->{nameID});
  my $actor_name = eval { $target->name } || $target->{name} || '';
  my %blocked = map { (number_or_zero($_), 1) }
    @{ $quest_runtime_agent->{combatPolicy}{targets} || [] };
  my %blocked_names = map { ("$_", 1) }
    @{ $quest_runtime_agent->{combatPolicy}{names} || [] };
  return 1 if $blocked{$name_id};
  return $blocked_names{$actor_name} ? 1 : 0;
}

sub quest_runtime_target_allowed {
  my ($target) = @_;
  my $mode = quest_runtime_policy_mode();
  return 1 if !$mode || $mode eq 'NORMAL';
  return 0 if $mode eq 'NO_ATTACK';
  my $name_id = number_or_zero($target ? $target->{nameID} : 0);
  my $actor_name = '';
  $actor_name = eval { $target->name } || ($target ? $target->{name} : '') || '';
  if ($mode eq 'TARGET_WHITELIST') {
    my %allowed = map { (number_or_zero($_), 1) }
      @{ $quest_runtime_agent->{combatPolicy}{targets} || [] };
    my %allowed_names = map { ("$_", 1) }
      @{ $quest_runtime_agent->{combatPolicy}{names} || [] };
    return 1 if $allowed{$name_id};
    return $allowed_names{$actor_name} ? 1 : 0;
  }
  if ($mode eq 'THREAT_AVOID') {
    return 0 if quest_runtime_is_blocked_threat($target);
    return $quest_runtime_agent->{combatPolicy}{engageAllowedTargets} ? 1 : 0;
  }
  return 0;
}

sub eden_target_allowed {
  my ($target) = @_;
  return 1 if !$eden_active || $eden_task_id ne 'equipment40' || !$target;
  my $quest_id = eden_equipment_quest_id();
  my %target_by_quest = (
    7148 => 1686,
    7149 => 1023,
    7150 => 1273
  );
  my $required_id = $target_by_quest{$quest_id};
  return 0 if !$required_id;
  return number_or_zero($target->{nameID}) == $required_id ? 1 : 0;
}

sub clear_eden_target_ignores {
  foreach my $monster (@{ $monstersList ? $monstersList->getItems : [] }) {
    next if !$monster->{eden_target_ignore};
    if ($monster->{eden_target_had_ignore}) {
      $monster->{ignore} = $monster->{eden_target_prior_ignore};
    } else {
      delete $monster->{ignore};
    }
    delete $monster->{eden_target_ignore};
    delete $monster->{eden_target_had_ignore};
    delete $monster->{eden_target_prior_ignore};
  }
}

sub apply_eden_target_guard {
  return if !$eden_active || $eden_task_id ne 'equipment40';
  foreach my $monster (@{ $monstersList ? $monstersList->getItems : [] }) {
    if (!eden_target_allowed($monster)) {
      if (!$monster->{eden_target_ignore}) {
        $monster->{eden_target_had_ignore} = exists($monster->{ignore}) ? 1 : 0;
        $monster->{eden_target_prior_ignore} = $monster->{ignore}
          if exists($monster->{ignore});
      }
      $monster->{eden_target_ignore} = 1;
      $monster->{ignore} = 1;
    } elsif ($monster->{eden_target_ignore}) {
      if ($monster->{eden_target_had_ignore}) {
        $monster->{ignore} = $monster->{eden_target_prior_ignore};
      } else {
        delete $monster->{ignore};
      }
      delete $monster->{eden_target_ignore};
      delete $monster->{eden_target_had_ignore};
      delete $monster->{eden_target_prior_ignore};
    }
  }
}

sub set_eden_mon_control {
  my ($key, $attack_auto, $teleport_auto) = @_;
  if (!exists($eden_original_mon_control{$key})) {
    $eden_original_mon_control{$key} = exists($mon_control{$key})
      ? { existed => 1, value => { %{$mon_control{$key}} } }
      : { existed => 0 };
  }
  $mon_control{$key} = {
    %{ $mon_control{$key} || {} },
    attack_auto => $attack_auto
  };
  $mon_control{$key}{teleport_auto} = $teleport_auto
    if defined($teleport_auto);
}

sub hold_eden_target_policy {
  return if !$eden_active || $eden_task_id ne 'equipment40';
  my $quest_id = eden_equipment_quest_id();
  my %target_by_quest = (
    7148 => [1686, 'orc baby'],
    7149 => [1023, 'orc warrior'],
    7150 => [1273, 'orc lady']
  );
  my $required = $target_by_quest{$quest_id};
  return if !$required;
  $eden_mon_control_held = 1;
  set_eden_mon_control('all', -1);
  foreach my $entry (values %target_by_quest) {
    set_eden_mon_control($entry->[0], -1);
    set_eden_mon_control($entry->[1], -1);
  }
  set_eden_mon_control($required->[0], 1);
  set_eden_mon_control($required->[1], 1);
  set_eden_mon_control(1190, -1, 1);
  set_eden_mon_control('orc lord', -1, 1);
  set_eden_mon_control(1189, -1, 1);
  set_eden_mon_control('orc archer', -1, 1);
}

sub process_eden_mvp_escape {
  return 0 if !$eden_active || $eden_task_id ne 'equipment40'
    || !$field || $field->baseName ne 'gef_fild10';
  foreach my $monster (@{ $monstersList ? $monstersList->getItems : [] }) {
    my $mob_id = number_or_zero($monster->{nameID});
    next if $mob_id != 1190 && $mob_id != 1189;
    return 1 if AI::inQueue('teleport');
    if (time - $eden_last_mvp_escape >= 1.0) {
      AI::clear();
      Commands::run('ai auto');
      ai_useTeleport(1);
      $eden_last_mvp_escape = time;
      append_task_event(
        'recovery',
        '避開獸人酋長群',
        '偵測到 Orc Lord 或其 Orc Archer 護衛，立即使用蒼蠅翅膀離開。',
        'Orc Lord',
        join('|', 'eden_orc_lord_escape', $mob_id, int(time))
      );
    }
    return 1;
  }
  return 0;
}

sub restore_eden_target_policy {
  return if !$eden_mon_control_held;
  foreach my $key (keys %eden_original_mon_control) {
    my $entry = $eden_original_mon_control{$key};
    if ($entry->{existed}) {
      $mon_control{$key} = $entry->{value};
    } else {
      delete $mon_control{$key};
    }
  }
  %eden_original_mon_control = ();
  $eden_mon_control_held = 0;
}

sub eden_map_change_guard {
  return if !eden_equipment_task_active() || !$field;
  my $quest_id = eden_equipment_quest_id() || $eden_last_quest_id;
  my %hunt_stage = (
    7129 => ['moc_fild11', 1009, 'equipment_hunt_condor'],
    7130 => ['moc_fild11', 1107, 'equipment_hunt_wolf'],
    7131 => ['moc_fild11', 1001, 'equipment_hunt_scorpion'],
    7139 => ['pay_dun00', 1076, 'equipment26_hunt_skeleton'],
    7140 => ['pay_dun00', 1031, 'equipment26_hunt_poporing'],
    7148 => ['gef_fild10', 1686, 'equipment40_hunt_baby'],
    7149 => ['gef_fild10', 1023, 'equipment40_hunt_warrior'],
    7150 => ['gef_fild10', 1273, 'equipment40_hunt_lady']
  );
  my $stage = $hunt_stage{$quest_id};
  return if !$stage || $field->baseName ne $stage->[0];
  my $mission = eden_equipment_mission($quest_id, $stage->[1]);
  return if !$mission
    || number_or_zero($mission->{mob_count}) >= number_or_zero($mission->{mob_goal});
  AI::clear();
  configModify('lockMap', $stage->[0], 1)
    if ($config{lockMap} || '') ne $stage->[0];
  configModify('teleportAuto_idle', 1, 1)
    if number_or_zero($config{teleportAuto_idle}) != 1;
  set_eden_phase($stage->[2]);
  Commands::run('ai auto');
}

sub quest_runtime_filter_candidate {
  my (undef, $args) = @_;
  return if !$args->{monster};
  if (!eden_target_allowed($args->{monster})) {
    $args->{return} = 0;
    return;
  }
  return if !$quest_runtime_agent;
  $args->{return} = 0 if !quest_runtime_target_allowed($args->{monster});
}

sub quest_runtime_drop_target {
  my (undef, $args) = @_;
  return if !$args->{target};
  if (!eden_target_allowed($args->{target})) {
    $args->{target}{eden_target_had_ignore} =
      exists($args->{target}{ignore}) ? 1 : 0;
    $args->{target}{eden_target_prior_ignore} = $args->{target}{ignore}
      if exists($args->{target}{ignore});
    $args->{target}{eden_target_ignore} = 1;
    $args->{target}{ignore} = 1;
    $args->{return} = 1;
    return;
  }
  return if !$quest_runtime_agent;
  $args->{return} = 1 if !quest_runtime_target_allowed($args->{target});
}

sub quest_runtime_unavoidable_threat {
  my $objective = $quest_runtime_agent->{objective} || {};
  return 0 if ($objective->{unavoidableThreatPolicy} || '') ne 'REROUTE';
  return 0 if quest_runtime_policy_mode() ne 'THREAT_AVOID';
  my $range = number_or_zero($objective->{blockedThreatRange});
  $range = 2 if $range < 1;
  foreach my $monster (@{ $monstersList ? $monstersList->getItems : [] }) {
    next if !quest_runtime_is_blocked_threat($monster);
    next if distance(calcPosition($char), calcPosition($monster)) > $range;
    my $name = eval { $monster->name } || $monster->{name} || '';
    quest_runtime_fail('UNAVOIDABLE_THREAT',
      "高威脅目標 ${name} 已進入不可安全繞行距離，返回路線 checkpoint");
    return 1;
  }
  return 0;
}

sub quest_runtime_restore_policy {
  my ($emit) = @_;
  return if !$quest_runtime_agent;
  my $mode = quest_runtime_policy_mode();
  my $released = defined($quest_runtime_agent->{priorAttackAuto})
    || ($mode && $mode ne 'NORMAL');
  if (defined($quest_runtime_agent->{priorAttackAuto})) {
    configModify('attackAuto', $quest_runtime_agent->{priorAttackAuto}, 1);
  }
  my $prior_options = $quest_runtime_agent->{priorAttackOptions} || {};
  foreach my $key (keys %{$prior_options}) {
    configModify($key, number_or_zero($prior_options->{$key}), 1);
  }
  my $prior_mon_control = $quest_runtime_agent->{priorMonControl} || {};
  foreach my $key (keys %{$prior_mon_control}) {
    my $entry = $prior_mon_control->{$key};
    if ($entry->{existed}) {
      $mon_control{$key} = $entry->{value};
    } else {
      delete $mon_control{$key};
    }
  }
  delete $quest_runtime_agent->{priorAttackAuto};
  delete $quest_runtime_agent->{priorAttackOptions};
  delete $quest_runtime_agent->{priorMonControl};
  delete $quest_runtime_agent->{combatPolicy};
  quest_runtime_emit('TRIAL_POLICY_RELEASED', {}) if $emit && $released;
}

sub quest_runtime_restore_hold_settings {
  return if !$quest_runtime_agent;
  if (exists($quest_runtime_agent->{priorLockMap})) {
    configModify('lockMap', $quest_runtime_agent->{priorLockMap}, 1);
    delete $quest_runtime_agent->{priorLockMap};
  }
  if (exists($quest_runtime_agent->{priorRandomWalk})) {
    configModify('route_randomWalk', $quest_runtime_agent->{priorRandomWalk}, 1);
    delete $quest_runtime_agent->{priorRandomWalk};
  }
  if (exists($quest_runtime_agent->{priorIdleTeleport})) {
    configModify('teleportAuto_idle', $quest_runtime_agent->{priorIdleTeleport}, 1);
    delete $quest_runtime_agent->{priorIdleTeleport};
  }
}

sub quest_runtime_hold_navigation_settings {
  return if !$quest_runtime_agent;
  if (!exists($quest_runtime_agent->{priorLockMap})) {
    $quest_runtime_agent->{priorLockMap} = $config{lockMap};
  }
  if (!exists($quest_runtime_agent->{priorRandomWalk})) {
    $quest_runtime_agent->{priorRandomWalk} = number_or_zero($config{route_randomWalk});
  }
  if (!exists($quest_runtime_agent->{priorIdleTeleport})) {
    $quest_runtime_agent->{priorIdleTeleport} = number_or_zero($config{teleportAuto_idle});
  }
  configModify('lockMap', undef, 1) if $config{lockMap};
  configModify('route_randomWalk', 0, 1)
    if number_or_zero($config{route_randomWalk}) != 0;
  configModify('teleportAuto_idle', 0, 1)
    if number_or_zero($config{teleportAuto_idle}) != 0;
}

sub quest_runtime_suspend_background_automation {
  return if !$quest_runtime_agent || exists($quest_runtime_agent->{priorBackgroundAutomation});
  my $prior = {
    storageAuto => number_or_zero($config{storageAuto}),
    sellAuto => number_or_zero($config{sellAuto}),
    autoTalkCont => number_or_zero($config{autoTalkCont}),
    buyAutoDisabled => {}
  };
  configModify('storageAuto', 0, 1) if number_or_zero($config{storageAuto}) != 0;
  configModify('sellAuto', 0, 1) if number_or_zero($config{sellAuto}) != 0;
  configModify('autoTalkCont', 0, 1) if number_or_zero($config{autoTalkCont}) != 0;
  for (my $index = 0; exists $config{"buyAuto_$index"}; $index++) {
    my $key = "buyAuto_${index}_disabled";
    $prior->{buyAutoDisabled}{$index} = number_or_zero($config{$key});
    configModify($key, 1, 1) if number_or_zero($config{$key}) != 1;
  }
  $quest_runtime_agent->{priorBackgroundAutomation} = $prior;
  $messageSender->sendTalkCancel($talk{ID}) if $talk{ID};
  AI::clear();
}

sub quest_runtime_restore_background_automation {
  return if !$quest_runtime_agent || !exists($quest_runtime_agent->{priorBackgroundAutomation});
  my $prior = $quest_runtime_agent->{priorBackgroundAutomation} || {};
  configModify('storageAuto', number_or_zero($prior->{storageAuto}), 1);
  configModify('sellAuto', number_or_zero($prior->{sellAuto}), 1);
  configModify('autoTalkCont', number_or_zero($prior->{autoTalkCont}), 1)
    if exists($prior->{autoTalkCont});
  my $disabled = $prior->{buyAutoDisabled} || {};
  foreach my $index (keys %{$disabled}) {
    configModify("buyAuto_${index}_disabled", number_or_zero($disabled->{$index}), 1);
  }
  delete $quest_runtime_agent->{priorBackgroundAutomation};
}

sub quest_runtime_apply_policy {
  my ($policy, $emit) = @_;
  return if !$quest_runtime_agent || !$policy || ref($policy) ne 'HASH';
  my $mode = $policy->{mode} || 'NORMAL';
  if ($mode eq 'NORMAL') {
    quest_runtime_restore_policy($emit);
    $quest_runtime_agent->{combatPolicy} = { mode => 'NORMAL', targets => [] };
    quest_runtime_write_state();
    return;
  }
  if (!defined($quest_runtime_agent->{priorAttackAuto})) {
    $quest_runtime_agent->{priorAttackAuto} = number_or_zero($config{attackAuto});
  }
  if (!exists($quest_runtime_agent->{priorAttackOptions})) {
    $quest_runtime_agent->{priorAttackOptions} = {
      map { ($_ => number_or_zero($config{$_})) }
      qw(attackAuto_routeToLock attackAuto_outOfLock attackAuto_party attackAuto_followTarget)
    };
  }
  if (!exists($quest_runtime_agent->{priorMonControl})) {
    $quest_runtime_agent->{priorMonControl} = {};
  }
  $quest_runtime_agent->{combatPolicy} = $policy;
  my @blocked_mon_control = ();
  if ($mode eq 'NO_ATTACK'
    || ($mode eq 'THREAT_AVOID' && !$policy->{engageAllowedTargets})) {
    @blocked_mon_control = ('all');
  } elsif ($mode eq 'THREAT_AVOID') {
    push @blocked_mon_control, map { "$_" } @{ $policy->{targets} || [] };
    push @blocked_mon_control, map { lc("$_") } @{ $policy->{names} || [] };
  }
  foreach my $key (@blocked_mon_control) {
    if (!exists($quest_runtime_agent->{priorMonControl}{$key})) {
      $quest_runtime_agent->{priorMonControl}{$key} = exists($mon_control{$key})
        ? { existed => 1, value => { %{$mon_control{$key}} } }
        : { existed => 0 };
    }
    $mon_control{$key} = { %{ $mon_control{$key} || {} }, attack_auto => -1 };
  }
  if ($mode eq 'NO_ATTACK'
    || ($mode eq 'THREAT_AVOID' && !$policy->{engageAllowedTargets})) {
    configModify('attackAuto', 0, 1) if number_or_zero($config{attackAuto}) != 0;
    foreach my $key (qw(attackAuto_routeToLock attackAuto_outOfLock attackAuto_party attackAuto_followTarget)) {
      configModify($key, 0, 1) if number_or_zero($config{$key}) != 0;
    }
  } else {
    my $prior = number_or_zero($quest_runtime_agent->{priorAttackAuto});
    configModify('attackAuto', $prior, 1)
      if number_or_zero($config{attackAuto}) != $prior;
    my $prior_options = $quest_runtime_agent->{priorAttackOptions} || {};
    foreach my $key (keys %{$prior_options}) {
      configModify($key, number_or_zero($prior_options->{$key}), 1)
        if number_or_zero($config{$key}) != number_or_zero($prior_options->{$key});
    }
  }
  quest_runtime_emit('TRIAL_POLICY_APPLIED', { policy => $policy }) if $emit;
  quest_runtime_write_state();
}

sub quest_runtime_command_is_stale {
  my ($command) = @_;
  return 0 if !$quest_runtime_agent || !$quest_runtime_agent->{identity};
  my $old = $quest_runtime_agent->{identity};
  my $new = $command->{identity} || {};
  return 0 if ($old->{questSessionId} || '') ne ($new->{questSessionId} || '');
  return 1 if number_or_zero($new->{generation}) < number_or_zero($old->{generation});
  return 1 if number_or_zero($new->{generation}) == number_or_zero($old->{generation})
    && number_or_zero($new->{sourceRevision}) <= number_or_zero($old->{sourceRevision});
  return 0;
}

sub quest_runtime_accept_command {
  my ($command) = @_;
  return (0, 'invalid_protocol') if !$command || ref($command) ne 'HASH'
    || number_or_zero($command->{protocolVersion}) != 1;
  my $identity = $command->{identity};
  return (0, 'invalid_identity') if !$identity || ref($identity) ne 'HASH'
    || number_or_zero($identity->{charId}) < 1
    || number_or_zero($identity->{accountId}) < 1
    || !$identity->{questSessionId} || !$identity->{objectiveId}
    || number_or_zero($identity->{generation}) < 1
    || number_or_zero($identity->{sourceRevision}) < 1;
  return (0, 'account_identity_mismatch')
    if $ENV{RO_ACCOUNT_ID} && number_or_zero($ENV{RO_ACCOUNT_ID}) != number_or_zero($identity->{accountId});
  return (0, 'character_id_mismatch')
    if $ENV{RO_CHARACTER_ID} && number_or_zero($ENV{RO_CHARACTER_ID}) != number_or_zero($identity->{charId});
  return (0, 'stale_command') if quest_runtime_command_is_stale($command);
  my $preserved_hold;
  if ($quest_runtime_agent && $quest_runtime_agent->{objective}{preserveNavigationHold}) {
    $preserved_hold = {
      map { exists($quest_runtime_agent->{$_}) ? ($_ => $quest_runtime_agent->{$_}) : () }
      qw(priorLockMap priorRandomWalk priorIdleTeleport priorBackgroundAutomation)
    };
    quest_runtime_restore_policy(0);
  } elsif ($quest_runtime_agent) {
    quest_runtime_restore_hold_settings();
    quest_runtime_restore_policy(0);
    quest_runtime_restore_background_automation();
  }
  $quest_runtime_agent = {
    %{$command},
    eventSequence => 0,
    stage => 'accepted',
    startedAt => time,
    attempts => 0
    , avoidanceMoves => 0
    , prohibitedAttackStarts => 0
    , prohibitedAttackPackets => 0
    , offensiveSkillPackets => 0
  };
  if ($preserved_hold) {
    $quest_runtime_agent->{$_} = $preserved_hold->{$_}
      foreach keys %{$preserved_hold};
  }
  $quest_runtime_route_failures = 0;
  $quest_runtime_supply_recovered = 1;
  quest_runtime_suspend_background_automation()
    if (($command->{objective}{type} || '') ne 'SUPPLY');
  my $command_policy = (($command->{objective}{type} || '') eq 'SUPPLY')
    ? { mode => 'NORMAL', targets => [] }
    : ($command->{combatPolicy} || { mode => 'NORMAL', targets => [] });
  quest_runtime_apply_policy($command_policy, 1);
  quest_runtime_write_state();
  quest_runtime_emit('QUEST_OBJECTIVE_START', {
    stageType => $command->{missionStage}{type} || 'NAVIGATION'
  });
  return (1, 'Quest Runtime objective 已接收');
}

sub quest_runtime_finish {
  my ($type, $payload) = @_;
  quest_runtime_emit($type, $payload || {});
  my $preserve_navigation_hold = $quest_runtime_agent->{objective}{preserveNavigationHold} ? 1 : 0;
  quest_runtime_restore_hold_settings() if !$preserve_navigation_hold;
  quest_runtime_restore_policy(1);
  quest_runtime_restore_background_automation() if !$preserve_navigation_hold;
  if (defined($quest_runtime_agent->{supplyPriorAttackAuto})) {
    configModify('attackAuto', $quest_runtime_agent->{supplyPriorAttackAuto}, 1);
    delete $quest_runtime_agent->{supplyPriorAttackAuto};
  }
  $quest_runtime_agent->{active} = 0;
  $quest_runtime_agent->{stage} = 'terminal';
  quest_runtime_write_state();
}

sub quest_runtime_fail {
  my ($reason, $detail, $event_type) = @_;
  AI::clear();
  quest_runtime_finish($event_type || 'NEEDS_ATTENTION', {
    reason => $reason,
    detail => $detail || '',
    stageType => 'RESULT'
  });
  append_task_event('recovery', '任務需要處理', $reason, '',
    join('|', 'quest_runtime_attention', $reason));
}

sub quest_runtime_required_items {
  my $objective = $quest_runtime_agent->{objective} || {};
  my $requirements = $objective->{requirements} || {};
  my $items = $requirements->{items} || $objective->{items} || [];
  return ref($items) eq 'ARRAY' ? $items : [];
}

sub quest_runtime_supply_passes {
  my @inventory;
  foreach my $requirement (@{ quest_runtime_required_items() }) {
    my $item_id = number_or_zero($requirement->{itemId});
    my $minimum = number_or_zero($requirement->{minimumAmount});
    $minimum = number_or_zero($requirement->{minAmount}) if $minimum < 1;
    my $amount = inventory_amount($item_id);
    push @inventory, { itemId => $item_id, amount => $amount, minimumAmount => $minimum };
    return (0, \@inventory) if $item_id < 1 || $minimum < 1 || $amount < $minimum;
  }
  return (@inventory ? 1 : 0, \@inventory);
}

sub quest_runtime_buy_configured {
  my ($item_id) = @_;
  for (my $index = 0; exists $config{"buyAuto_$index"}; $index++) {
    next if $config{"buyAuto_${index}_disabled"};
    return 1 if number_or_zero($config{"buyAuto_$index"}) == number_or_zero($item_id);
  }
  return 0;
}

sub quest_runtime_execute_server_command {
  my ($command) = @_;
  return if ref($command) ne 'HASH';
  my $name = $command->{name} || '';
  my $arguments = $command->{arguments} || [];
  return if $name !~ /^terminal_[a-z0-9_]{1,22}_sync$/ || ref($arguments) ne 'ARRAY'
    || @{$arguments} > 16;
  foreach my $argument (@{$arguments}) {
    return if !defined($argument) || $argument !~ /^[A-Za-z0-9_.:-]{1,64}$/;
  }
  my $line = "c \@$name";
  $line .= ' ' . join(' ', @{$arguments}) if @{$arguments};
  Commands::run($line);
  return 1;
}

sub quest_runtime_process_supply {
  return 1 if !$char->inventory->isReady();
  my ($passes, $inventory) = quest_runtime_supply_passes();
  if ($passes) {
    quest_runtime_finish('SUPPLY_COMPLETE', {
      authorityConfirmed => true,
      preflightStatus => 'PASS',
      inventory => $inventory,
      stageType => 'SUPPLY'
    });
    return 0;
  }
  my $prepare_command = $quest_runtime_agent->{objective}{prepareCommand};
  if (ref($prepare_command) eq 'HASH'
    && ($quest_runtime_agent->{stage} || '') eq 'accepted') {
    if (!quest_runtime_execute_server_command($prepare_command)) {
      quest_runtime_fail('SUPPLY_ROUTE_PREPARATION_INVALID',
        '任務補給離場指令格式錯誤');
      return 0;
    }
    $quest_runtime_agent->{stage} = 'supply_preparing';
    $quest_runtime_agent->{supplyPrepareStartedAt} = time;
    quest_runtime_emit('QUEST_OBJECTIVE_PROGRESS', {
      stageType => 'SUPPLY', status => 'PREPARING_ROUTE',
      action => $prepare_command->{name}
    });
    quest_runtime_write_state();
    return 1;
  }
  if (($quest_runtime_agent->{stage} || '') eq 'supply_preparing') {
    my $prepare_from_map = $quest_runtime_agent->{objective}{prepareFromMap} || '';
    if ($prepare_from_map !~ /^[a-z0-9_]{1,31}$/) {
      quest_runtime_fail('SUPPLY_ROUTE_PREPARATION_INVALID',
        '任務補給離場地圖格式錯誤');
      return 0;
    }
    if ($field && $field->baseName ne $prepare_from_map) {
      $quest_runtime_agent->{stage} = 'accepted';
      quest_runtime_write_state();
    } elsif (time - number_or_zero($quest_runtime_agent->{supplyPrepareStartedAt}) >= 10) {
      quest_runtime_fail('SUPPLY_ROUTE_PREPARATION_FAILED',
        '無法離開封閉任務地圖前往補給商店');
      return 0;
    } else {
      return 1;
    }
  }
  if ($quest_runtime_agent->{stage} eq 'accepted') {
    my $items = quest_runtime_required_items();
    if (!@{$items}) {
      quest_runtime_fail('SUPPLY_REQUIREMENT_MISSING', '沒有可驗證的補給需求');
      return 0;
    }
    foreach my $item (@{$items}) {
      if (!quest_runtime_buy_configured($item->{itemId})) {
        quest_runtime_fail('SUPPLY_ITEM_UNAVAILABLE', 'buyAuto 未設定指定補品');
        return 0;
      }
    }
    if (number_or_zero($char->{zeny}) < 1) {
      quest_runtime_fail('INSUFFICIENT_ZENY', '角色沒有可用 Zeny');
      return 0;
    }
    my $item_limit = number_or_zero($config{itemsMaxNum_sellOrStore});
    if ($item_limit > 0 && $char->inventory->size() >= $item_limit) {
      quest_runtime_fail('INVENTORY_FULL', '道具欄已達補給門檻');
      return 0;
    }
    if (!exists($quest_runtime_agent->{priorLockMap})) {
      $quest_runtime_agent->{priorLockMap} = $config{lockMap};
    }
    if (!exists($quest_runtime_agent->{priorRandomWalk})) {
      $quest_runtime_agent->{priorRandomWalk} = number_or_zero($config{route_randomWalk});
    }
    configModify('lockMap', undef, 1) if $config{lockMap};
    configModify('route_randomWalk', 0, 1)
      if number_or_zero($config{route_randomWalk}) != 0;
    $quest_runtime_agent->{supplyPriorAttackAuto} = number_or_zero($config{attackAuto});
    configModify('attackAuto', 0, 1);
    AI::clear();
    Commands::run('ai auto');
    AI::queue($config{sellAuto} ? 'sellAuto' : 'buyAuto');
    $quest_runtime_agent->{stage} = 'supply_active';
    $quest_runtime_agent->{supplyStartedAt} = time;
    $quest_runtime_agent->{sawSupplyQueue} = 1;
    $quest_runtime_supply_recovered = 1;
    quest_runtime_emit('SUPPLY_ACTIVE', {
      stageType => 'SUPPLY',
      temporaryObjective => $quest_runtime_agent->{objective}
    });
    quest_runtime_write_state();
    return 1;
  }
  if (time - number_or_zero($quest_runtime_agent->{supplyStartedAt}) >= 180) {
    quest_runtime_fail('SUPPLY_ROUTE_OR_MERCHANT_FAILED',
      '補給導航、商店或購買流程超時');
    return 0;
  }
  if (AI::inQueue('sellAuto', 'buyAuto', 'storageAuto', 'route', 'mapRoute', 'teleport', 'NPC')) {
    delete $quest_runtime_agent->{queueEmptyAt};
    return 1;
  }
  $quest_runtime_agent->{queueEmptyAt} ||= time;
  if (time - $quest_runtime_agent->{queueEmptyAt} >= 15) {
    my $reason = number_or_zero($char->{zeny}) < 1
      ? 'INSUFFICIENT_ZENY' : 'SUPPLY_STILL_INSUFFICIENT';
    quest_runtime_fail($reason,
      '伺服器道具欄已同步，但補給需求仍未通過');
    return 0;
  }
  quest_runtime_write_state();
  return 1;
}

sub quest_runtime_process_navigation {
  my $objective = $quest_runtime_agent->{objective} || {};
  return 0 if quest_runtime_unavoidable_threat();
  if (!exists($quest_runtime_agent->{priorLockMap})) {
    $quest_runtime_agent->{priorLockMap} = $config{lockMap};
  }
  if (!exists($quest_runtime_agent->{priorRandomWalk})) {
    $quest_runtime_agent->{priorRandomWalk} = number_or_zero($config{route_randomWalk});
  }
  configModify('lockMap', undef, 1) if $config{lockMap};
  configModify('route_randomWalk', 0, 1)
    if number_or_zero($config{route_randomWalk}) != 0;
  my $map = $objective->{map} || '';
  if ($map !~ /^[a-z0-9_]{1,31}$/) {
    quest_runtime_fail('INVALID_NAVIGATION_OBJECTIVE', '目標地圖格式錯誤');
    return 0;
  }
  my $x = number_or_zero($objective->{x});
  my $y = number_or_zero($objective->{y});
  my $range = number_or_zero($objective->{range});
  $range = 5 if $range < 1;
  my $position = calcPosition($char);
  my $waypoints = ref($objective->{waypoints}) eq 'ARRAY' ? $objective->{waypoints} : [];
  my $waypoint_index = number_or_zero($quest_runtime_agent->{waypointIndex});
  while ($waypoint_index < scalar(@{$waypoints})) {
    my $waypoint = $waypoints->[$waypoint_index] || {};
    my $waypoint_range = number_or_zero($objective->{waypointRange});
    $waypoint_range = 1 if $waypoint_range < 1;
    last if !$field || $field->baseName ne $map
      || abs($position->{x} - number_or_zero($waypoint->{x})) > $waypoint_range
      || abs($position->{y} - number_or_zero($waypoint->{y})) > $waypoint_range;
    $waypoint_index += 1;
    $quest_runtime_agent->{waypointIndex} = $waypoint_index;
    AI::clear();
    quest_runtime_write_state();
  }
  my $navigation_x = $x;
  my $navigation_y = $y;
  if ($waypoint_index < scalar(@{$waypoints})) {
    $navigation_x = number_or_zero($waypoints->[$waypoint_index]{x});
    $navigation_y = number_or_zero($waypoints->[$waypoint_index]{y});
  }
  my $arrived = $field && $field->baseName eq $map;
  $arrived = $arrived && abs($position->{x} - $x) <= $range
    && abs($position->{y} - $y) <= $range if $x > 0 && $y > 0;
  $arrived = 0 if $waypoint_index < scalar(@{$waypoints});
  if ($arrived) {
    quest_runtime_finish('QUEST_OBJECTIVE_COMPLETE', {
      stageType => 'NAVIGATION', map => $map,
      x => number_or_zero($position->{x}), y => number_or_zero($position->{y})
    });
    return 0;
  }
  if ($quest_runtime_agent->{stage} eq 'accepted') {
    AI::clear();
    my $command = "move $map";
    $command .= " $navigation_x $navigation_y" if $navigation_x > 0 && $navigation_y > 0;
    Commands::run($command);
    $quest_runtime_agent->{stage} = 'navigating';
    $quest_runtime_agent->{navigationStartedAt} = time;
    quest_runtime_write_state();
  }
  my $timeout_seconds = number_or_zero($objective->{timeoutSeconds});
  $timeout_seconds = 180 if $timeout_seconds < 30 || $timeout_seconds > 600;
  if ($quest_runtime_route_failures >= 3
    || time - number_or_zero($quest_runtime_agent->{navigationStartedAt}) >= $timeout_seconds) {
    quest_runtime_fail('NAVIGATION_FAILED', '導航重試已達安全上限');
    return 0;
  }
  if (!$arrived && !AI::inQueue('route', 'mapRoute', 'attack')) {
    my $command = "move $map";
    $command .= " $navigation_x $navigation_y" if $navigation_x > 0 && $navigation_y > 0;
    Commands::run($command);
  }
  if (time - $quest_runtime_last_progress >= 2) {
    $quest_runtime_last_progress = time;
    quest_runtime_emit('QUEST_OBJECTIVE_PROGRESS', {
      stageType => 'NAVIGATION', map => $field ? $field->baseName : '',
      x => number_or_zero($position->{x}), y => number_or_zero($position->{y})
    });
  }
  return 1;
}

sub quest_runtime_process_combat_hold {
  my $objective = $quest_runtime_agent->{objective} || {};
  my $completion_quest = number_or_zero($objective->{completionQuestId});
  if ($completion_quest > 0 && $questList->{$completion_quest}) {
    quest_runtime_finish('QUEST_OBJECTIVE_COMPLETE', {
      stageType => $quest_runtime_agent->{missionStage}{type} || 'TRIAL',
      status => 'SERVER_AUTHORITY_CONFIRMED',
      completionQuestId => $completion_quest
    });
    return 0;
  }
  if (!exists($quest_runtime_agent->{priorLockMap})) {
    $quest_runtime_agent->{priorLockMap} = $config{lockMap};
  }
  if (!exists($quest_runtime_agent->{priorRandomWalk})) {
    $quest_runtime_agent->{priorRandomWalk} = number_or_zero($config{route_randomWalk});
  }
  if (!exists($quest_runtime_agent->{priorIdleTeleport})) {
    $quest_runtime_agent->{priorIdleTeleport} = number_or_zero($config{teleportAuto_idle});
  }
  configModify('lockMap', undef, 1) if $config{lockMap};
  configModify('route_randomWalk', 0, 1)
    if number_or_zero($config{route_randomWalk}) != 0;
  configModify('teleportAuto_idle', 0, 1)
    if number_or_zero($config{teleportAuto_idle}) != 0;
  if (($quest_runtime_agent->{stage} || '') eq 'accepted') {
    AI::clear();
    Commands::run('ai auto');
    $quest_runtime_agent->{stage} = 'combat_hold';
    $quest_runtime_agent->{holdStartedAt} = time;
    quest_runtime_write_state();
  }
  if (($objective->{type} || '') eq 'SERVER_COMMAND'
    && ref($objective->{serverCommand}) eq 'HASH'
    && number_or_zero($quest_runtime_agent->{serverCommandAttempts}) < 3
    && time - number_or_zero($quest_runtime_agent->{serverCommandSentAt}) >= 3) {
    quest_runtime_execute_server_command($objective->{serverCommand});
    $quest_runtime_agent->{serverCommandAttempts} =
      number_or_zero($quest_runtime_agent->{serverCommandAttempts}) + 1;
    $quest_runtime_agent->{serverCommandSentAt} = time;
    quest_runtime_write_state();
  }
  quest_runtime_process_hostile_avoidance()
    if $quest_runtime_agent->{combatPolicy}{avoidHostiles};
  if (time - $quest_runtime_last_progress >= 2) {
    $quest_runtime_last_progress = time;
    my $position = calcPosition($char);
    quest_runtime_emit('QUEST_OBJECTIVE_PROGRESS', {
      stageType => $quest_runtime_agent->{missionStage}{type} || 'TRIAL',
      map => $field ? $field->baseName : '',
      x => number_or_zero($position->{x}), y => number_or_zero($position->{y}),
      status => 'WAITING_FOR_ALLOWED_TARGET'
    });
  }
  return 1;
}

sub quest_runtime_inside_trial_boundary {
  my ($x, $y) = @_;
  my $boundary = $quest_runtime_agent->{objective}{trialBoundary};
  return 1 if !$boundary || ref($boundary) ne 'HASH';
  return 0 if ($boundary->{map} || '') ne ''
    && (!$field || $field->baseName ne $boundary->{map});
  return $x >= number_or_zero($boundary->{minX})
    && $x <= number_or_zero($boundary->{maxX})
    && $y >= number_or_zero($boundary->{minY})
    && $y <= number_or_zero($boundary->{maxY});
}

sub quest_runtime_process_hostile_avoidance {
  return 0 if !$char || !$field || !$monstersList;
  my $policy = $quest_runtime_agent->{combatPolicy} || {};
  my $danger_range = number_or_zero($policy->{avoidHostilesRange});
  $danger_range = 5 if $danger_range < 2;
  my $position = calcPosition($char);
  my $position_key = number_or_zero($position->{x}) . ',' . number_or_zero($position->{y});
  if (($quest_runtime_agent->{lastAvoidancePositionKey} || '') eq $position_key
    && time - number_or_zero($quest_runtime_agent->{lastAvoidanceMoveAt}) >= 1.5
    && ($quest_runtime_agent->{lastAvoidanceTargetKey} || '') ne '') {
    my $blocked = $quest_runtime_agent->{blockedAvoidanceTargets} ||= {};
    my $key = $quest_runtime_agent->{lastAvoidanceTargetKey};
    $blocked->{$key} = number_or_zero($blocked->{$key}) + 1;
  }
  my @monsters = @{ $monstersList->getItems || [] };
  my @nearby = grep {
    distance($position, calcPosition($_)) <= $danger_range
  } @monsters;
  if (!@nearby) {
    if (($quest_runtime_agent->{avoidanceState} || '') =~ /^(THREAT|MOVING|FALLBACK)$/) {
      $quest_runtime_agent->{avoidanceState} = 'SAFE';
      quest_runtime_emit('HOSTILE_SAFE_POSITION', {
        stageType => 'TRIAL', status => 'SAFE_POSITION',
        map => $field->baseName,
        x => number_or_zero($position->{x}), y => number_or_zero($position->{y})
      });
      quest_runtime_write_state();
    }
    return 0;
  }
  my $avoidance_elapsed = time - number_or_zero($quest_runtime_agent->{lastAvoidanceMoveAt});
  if (($quest_runtime_agent->{objective}{type} || '') eq 'NO_KILL_ROUTE'
    && number_or_zero($quest_runtime_agent->{lastAvoidanceMoveAt}) > 0
    && $avoidance_elapsed >= 1.5 && $avoidance_elapsed < 5) {
    return 0;
  }
  if (($quest_runtime_agent->{avoidanceState} || '') !~ /^(THREAT|MOVING)$/) {
    $quest_runtime_agent->{avoidanceState} = 'THREAT';
    quest_runtime_emit('HOSTILE_THREAT_DETECTED', {
      stageType => 'TRIAL', status => 'THREAT_DETECTED',
      map => $field->baseName, nearbyThreats => scalar(@nearby)
    });
    quest_runtime_emit('HOSTILE_AVOIDANCE_STARTED', {
      stageType => 'TRIAL', status => 'AVOIDING_HOSTILES',
      map => $field->baseName, nearbyThreats => scalar(@nearby)
    });
  }
  return 1 if time - number_or_zero($quest_runtime_agent->{lastAvoidanceMoveAt}) < 1.5;
  my $current_min = 999;
  foreach my $monster (@monsters) {
    my $d = distance($position, calcPosition($monster));
    $current_min = $d if $d < $current_min;
  }
  my $objective = $quest_runtime_agent->{objective} || {};
  my $route_destination = ($objective->{type} || '') eq 'NO_KILL_ROUTE'
    && number_or_zero($objective->{x}) > 0
    && number_or_zero($objective->{y}) > 0;
  my $current_destination_distance = $route_destination
    ? distance($position, { x => number_or_zero($objective->{x}), y => number_or_zero($objective->{y}) })
    : 0;
  my ($best_x, $best_y, $best_score, $best_min, $best_destination_distance);
  for my $radius (2, 3, 5, 8, 12) {
    for my $dx (-$radius .. $radius) {
      for my $dy (-$radius .. $radius) {
        next if abs($dx) != $radius && abs($dy) != $radius;
        my $x = number_or_zero($position->{x}) + $dx;
        my $y = number_or_zero($position->{y}) + $dy;
        next if !quest_runtime_inside_trial_boundary($x, $y);
        next if !$field->isWalkable($x, $y)
          || $field->isCellOccupied({ x => $x, y => $y });
        my $minimum = 999;
        my $density = 0;
        foreach my $monster (@monsters) {
          my $d = distance({ x => $x, y => $y }, calcPosition($monster));
          $minimum = $d if $d < $minimum;
          $density++ if $d <= $danger_range;
        }
        my $destination_distance = $route_destination
          ? distance({ x => $x, y => $y }, { x => number_or_zero($objective->{x}), y => number_or_zero($objective->{y}) })
          : 0;
        my $route_progress = $route_destination
          ? $current_destination_distance - $destination_distance
          : 0;
        my $target_key = "$x,$y";
        my $blocked_count = number_or_zero(
          ($quest_runtime_agent->{blockedAvoidanceTargets} || {})->{$target_key}
        );
        my $score = $route_destination && $minimum >= 2
          ? ($route_progress * 1000) + ($minimum * 10) - ($density * 50) - $radius - ($blocked_count * 5000)
          : ($minimum * 100) - ($density * 25) - $radius;
        if (!defined($best_score) || $score > $best_score) {
          ($best_x, $best_y, $best_score, $best_min, $best_destination_distance) =
            ($x, $y, $score, $minimum, $destination_distance);
        }
      }
    }
  }
  my $safe_route_progress = $route_destination
    && defined($best_destination_distance)
    && $best_destination_distance < $current_destination_distance
    && $best_min >= 2;
  if (defined($best_score) && ($best_min > $current_min || $safe_route_progress)) {
    if (($objective->{type} || '') eq 'NO_KILL_ROUTE') {
      AI::clear();
      $char->sendMove($best_x, $best_y);
    } else {
      Commands::run('move ' . $field->baseName . " $best_x $best_y 0");
    }
    $quest_runtime_agent->{avoidanceState} = 'MOVING';
    $quest_runtime_agent->{avoidanceMoves} =
      number_or_zero($quest_runtime_agent->{avoidanceMoves}) + 1;
    $quest_runtime_agent->{lastAvoidanceMoveAt} = time;
    $quest_runtime_agent->{lastAvoidancePositionKey} = $position_key;
    $quest_runtime_agent->{lastAvoidanceTargetKey} = "$best_x,$best_y";
    quest_runtime_emit('ROUTE_REPLANNED', {
      stageType => 'TRIAL', status => 'AVOIDING_HOSTILES',
      map => $field->baseName, x => $best_x, y => $best_y,
      boundaryEnforced => $quest_runtime_agent->{objective}{trialBoundary} ? 1 : 0
    });
    quest_runtime_write_state();
    return 1;
  }
  if (($quest_runtime_agent->{avoidanceState} || '') ne 'FALLBACK') {
    $quest_runtime_agent->{avoidanceState} = 'FALLBACK';
    quest_runtime_emit('HOSTILE_DEFENSIVE_FALLBACK', {
      stageType => 'TRIAL', status => 'DEFENSIVE_RECOVERY',
      map => $field->baseName, nearbyThreats => scalar(@nearby)
    });
    quest_runtime_write_state();
  }
  return 0;
}

sub quest_runtime_process_no_kill_route {
  my $objective = $quest_runtime_agent->{objective} || {};
  if (($quest_runtime_agent->{stage} || '') eq 'accepted') {
    if (!quest_runtime_execute_server_command($objective->{serverCommand})) {
      quest_runtime_fail('SERVER_COMMAND_INVALID', '潛行生存試煉啟動指令格式錯誤');
      return 0;
    }
    AI::clear();
    $quest_runtime_agent->{stage} = 'no_kill_starting';
    $quest_runtime_agent->{navigationStartedAt} = time;
    quest_runtime_write_state();
    return 1;
  }
  my $completion_quest = number_or_zero($objective->{completionQuestId});
  if ($completion_quest > 0 && $questList->{$completion_quest}) {
    my $position = calcPosition($char);
    quest_runtime_finish('QUEST_OBJECTIVE_COMPLETE', {
      stageType => 'TRIAL', status => 'SERVER_AUTHORITY_CONFIRMED',
      map => $field ? $field->baseName : '',
      x => number_or_zero($position->{x}), y => number_or_zero($position->{y})
    });
    return 0;
  }
  if (time - number_or_zero($quest_runtime_agent->{navigationStartedAt}) >= 180) {
    quest_runtime_fail('NO_KILL_ROUTE_FAILED', '未能在安全時限內抵達 Barcardi');
    return 0;
  }
  my $map = $objective->{map} || '';
  my $x = number_or_zero($objective->{x});
  my $y = number_or_zero($objective->{y});
  my $position = calcPosition($char);
  my $near_destination = $field && $field->baseName eq $map
    && distance($position, { x => $x, y => $y }) <= 10;
  if ($quest_runtime_agent->{combatPolicy}{avoidHostiles} && !$near_destination) {
    my $avoiding = quest_runtime_process_hostile_avoidance();
    return 1 if $avoiding || ($quest_runtime_agent->{avoidanceState} || '') eq 'FALLBACK';
  }
  return 1 if $talk{ID};
  my $arrival_range = exists($objective->{range})
    ? number_or_zero($objective->{range}) : 3;
  my $arrived = $field && $field->baseName eq $map
    && abs($position->{x} - $x) <= $arrival_range
    && abs($position->{y} - $y) <= $arrival_range;
  if ($arrived && !$quest_runtime_agent->{completionServerCommandSent}
    && ref($objective->{completionServerCommand}) eq 'HASH') {
    if (!quest_runtime_execute_server_command($objective->{completionServerCommand})) {
      quest_runtime_fail('SERVER_COMMAND_INVALID', '任務終點伺服器驗證指令格式錯誤');
      return 0;
    }
    $quest_runtime_agent->{completionServerCommandSent} = 1;
    quest_runtime_write_state();
    return 1;
  }
  if (!$arrived && $objective->{directStepMovement}
    && $field && $field->baseName eq $map
    && time - number_or_zero($quest_runtime_agent->{lastDirectRouteStepAt}) >= 1.5) {
    my $step_x = $position->{x};
    my $step_y = $position->{y};
    my $delta_x = $x - number_or_zero($position->{x});
    my $delta_y = $y - number_or_zero($position->{y});
    $step_x += $delta_x > 8 ? 8 : $delta_x < -8 ? -8 : $delta_x;
    $step_y += $delta_y > 8 ? 8 : $delta_y < -8 ? -8 : $delta_y;
    if (quest_runtime_inside_trial_boundary($step_x, $step_y)
      && $field->isWalkable($step_x, $step_y)) {
      AI::clear();
      $char->sendMove($step_x, $step_y);
      $quest_runtime_agent->{lastDirectRouteStepAt} = time;
      quest_runtime_write_state();
      return 1;
    }
  }
  if (!$arrived && !AI::inQueue('route', 'mapRoute')) {
    Commands::run("move $map $x $y 0");
    $quest_runtime_agent->{stage} = 'no_kill_navigating';
    quest_runtime_write_state();
  }
  if (time - $quest_runtime_last_progress >= 2) {
    $quest_runtime_last_progress = time;
    quest_runtime_emit('QUEST_OBJECTIVE_PROGRESS', {
      stageType => 'TRIAL', status => 'NO_KILL_ROUTE_ACTIVE',
      map => $field ? $field->baseName : '',
      x => number_or_zero($position->{x}), y => number_or_zero($position->{y})
    });
  }
  return 1;
}

sub quest_runtime_process_server_command {
  my $objective = $quest_runtime_agent->{objective} || {};
  my $action = $objective->{action} || '';
  if (($quest_runtime_agent->{stage} || '') eq 'accepted') {
    quest_runtime_hold_navigation_settings()
      if $objective->{preserveNavigationHold};
    if (!quest_runtime_execute_server_command($objective->{serverCommand})) {
      quest_runtime_fail('SERVER_COMMAND_INVALID', '任務伺服器指令格式錯誤');
      return 0;
    }
    $quest_runtime_agent->{stage} = ($objective->{after} || '') eq 'COMBAT_HOLD'
      ? 'combat_hold' : 'server_command_sent';
    $quest_runtime_agent->{serverCommandSentAt} = time;
    $quest_runtime_agent->{serverCommandAttempts} = 1;
    quest_runtime_emit('QUEST_OBJECTIVE_PROGRESS', {
      stageType => $quest_runtime_agent->{missionStage}{type} || 'DIALOG',
      status => 'SERVER_COMMAND_SENT', action => $action
    });
    quest_runtime_write_state();
  }
  return quest_runtime_process_combat_hold()
    if ($objective->{after} || '') eq 'COMBAT_HOLD';
  if (time - number_or_zero($quest_runtime_agent->{serverCommandSentAt}) >= 1) {
    quest_runtime_finish('QUEST_OBJECTIVE_COMPLETE', {
      stageType => $quest_runtime_agent->{missionStage}{type} || 'DIALOG',
      status => 'SERVER_COMMAND_SENT', action => $action
    });
    return 0;
  }
  return 1;
}

sub process_quest_runtime_agent {
  quest_runtime_load_state();
  return 0 if !$quest_runtime_agent || !$quest_runtime_agent->{identity};
  return 0 if exists($quest_runtime_agent->{active}) && !$quest_runtime_agent->{active};
  $quest_runtime_agent->{active} = 1 if !exists($quest_runtime_agent->{active});
  my $stage_type = $quest_runtime_agent->{missionStage}{type} || '';
  if (($quest_runtime_recovered_from_disk || $quest_runtime_disconnected)
    && $stage_type eq 'TRIAL') {
    my $reason = $quest_runtime_recovered_from_disk
      ? 'AGENT_RESTART_DURING_TRIAL' : 'MAP_SERVER_RECONNECT_DURING_TRIAL';
    $quest_runtime_recovered_from_disk = 0;
    $quest_runtime_disconnected = 0;
    quest_runtime_fail($reason,
      'Trial 的瞬時戰鬥狀態不可跨重啟延續，已返回 checkpoint',
      'QUEST_OBJECTIVE_FAILED');
    return 0;
  }
  $quest_runtime_recovered_from_disk = 0;
  $quest_runtime_disconnected = 0;
  if (($quest_runtime_agent->{objective}{type} || '') eq 'COMBAT_HOLD') {
    configModify('lockMap', undef, 1) if $config{lockMap};
    configModify('route_randomWalk', 0, 1)
      if number_or_zero($config{route_randomWalk}) != 0;
    configModify('teleportAuto_idle', 0, 1)
      if number_or_zero($config{teleportAuto_idle}) != 0;
    AI::clear() if AI::inQueue('route', 'mapRoute')
      && !$quest_runtime_agent->{combatPolicy}{avoidHostiles};
  }
  my $mode = quest_runtime_policy_mode();
  if (($quest_runtime_agent->{stage} || '') eq 'supply_active'
    && defined($quest_runtime_agent->{supplyPriorAttackAuto})
    && !$quest_runtime_supply_recovered) {
    configModify('attackAuto', 0, 1) if number_or_zero($config{attackAuto}) != 0;
    if (!AI::inQueue('sellAuto', 'buyAuto', 'storageAuto', 'route', 'mapRoute', 'teleport', 'NPC')) {
      AI::queue($config{sellAuto} ? 'sellAuto' : 'buyAuto');
      $quest_runtime_agent->{supplyStartedAt} = time;
      quest_runtime_write_state();
    }
    $quest_runtime_supply_recovered = 1;
  }
  if ($mode eq 'NO_ATTACK') {
    configModify('attackAuto', 0, 1) if number_or_zero($config{attackAuto}) != 0;
    if (AI::inQueue('attack')) {
      $char->sendAttackStop;
      AI::dequeue() while AI::inQueue('attack');
    }
  }
  if (number_or_zero($char->{hp}) <= 0) {
    if ($quest_runtime_agent->{stage} ne 'dead') {
      $quest_runtime_agent->{stage} = 'dead';
      quest_runtime_emit('CHARACTER_DEAD', {
        stageType => 'DEATH', map => $field ? $field->baseName : '',
        x => number_or_zero(calcPosition($char)->{x}),
        y => number_or_zero(calcPosition($char)->{y})
      });
      quest_runtime_restore_policy(1);
      quest_runtime_write_state();
    }
    return 1;
  }
  if ($quest_runtime_agent->{stage} eq 'dead') {
    quest_runtime_emit('RESPAWNED', {
      stageType => 'DEATH',
      authority => {
        currentJob => number_or_zero($char->{jobID}),
        baseLevel => number_or_zero($char->{lv}),
        jobLevel => number_or_zero($char->{lv_job}),
        hp => number_or_zero($char->{hp}), maxHp => number_or_zero($char->{hp_max}),
        sp => number_or_zero($char->{sp}), maxSp => number_or_zero($char->{sp_max}),
        dead => 0, observedAt => int(time * 1000)
      }
    });
    quest_runtime_emit('READY_TO_RESUME', { stageType => 'RESULT' });
    $quest_runtime_agent->{active} = 0;
    quest_runtime_write_state();
    return 0;
  }
  my $objective = $quest_runtime_agent->{objective} || {};
  return quest_runtime_process_supply()
    if $stage_type eq 'SUPPLY' || ($objective->{type} || '') eq 'SUPPLY';
  return quest_runtime_process_combat_hold()
    if ($objective->{type} || '') eq 'COMBAT_HOLD';
  return quest_runtime_process_server_command()
    if ($objective->{type} || '') eq 'SERVER_COMMAND';
  return quest_runtime_process_no_kill_route()
    if ($objective->{type} || '') eq 'NO_KILL_ROUTE';
  return quest_runtime_process_navigation()
    if ($objective->{type} || '') eq 'GO_MAP' || $stage_type eq 'NAVIGATION';
  quest_runtime_fail('OBJECTIVE_EXECUTOR_UNAVAILABLE',
    '目前正式 OpenKore 執行器尚未支援此目標類型');
  return 0;
}

sub append_task_event {
  my ($type, $title, $detail, $target, $key) = @_;
  $type ||= 'info';
  $title ||= '任務更新';
  $detail ||= '';
  $target ||= '';
  $key ||= join('|', $type, $title, $detail, $target);
  return if $key eq $last_task_event_key;
  $last_task_event_key = $key;
  push @task_events, {
    at => int(time * 1000), type => $type, title => $title,
    detail => $detail, target => $target,
    map => $field ? $field->baseName : ''
  };
  shift @task_events while @task_events > 80;
}

sub task_event_json {
  my ($event) = @_;
  return '{"at":' . number_or_zero($event->{at})
    . ',"type":' . json_string($event->{type})
    . ',"title":' . json_string($event->{title})
    . ',"detail":' . json_string($event->{detail})
    . ',"target":' . json_string($event->{target})
    . ',"map":' . json_string($event->{map}) . '}';
}

sub clear_skill_automation_slot {
  my ($prefix) = @_;
  foreach my $suffix ('', '_lvl', '_dist', '_maxDist', '_maxCastTime',
    '_minCastTime', '_isSelfSkill', '_sp', '_hp', '_timeout', '_disabled',
    '_whenStatusInactive', '_notWhileSitting', '_zeny',
    '_whenEquip_Right_Hand_Type', '_inInventoryID') {
    configModify($prefix . $suffix, undef, 1);
  }
}

sub skill_automation_json {
  my ($prefix, $mode) = @_;
  my $handle = $config{$prefix} || '';
  return 'null' if !$handle || number_or_zero($config{$prefix . '_disabled'});
  my $sp = $config{$prefix . '_sp'} || '';
  my $hp = $config{$prefix . '_hp'} || '';
  my ($minimum_sp) = $sp =~ /^(\d+)\.\./;
  my ($hp_below) = $hp =~ /\.\.(\d+)%$/;
  return '{"mode":' . json_string($mode)
    . ',"handle":' . json_string($handle)
    . ',"level":' . number_or_zero($config{$prefix . '_lvl'})
    . ',"minimumSp":' . number_or_zero($minimum_sp)
    . ',"hpBelow":' . number_or_zero($hp_below)
    . ',"conditionReady":' . (Misc::checkSelfCondition($prefix) ? 'true' : 'false')
    . ',"selfTarget":' . (number_or_zero($config{$prefix . '_isSelfSkill'}) ? 'true' : 'false')
    . '}';
}

sub record_task_npc_talk {
  my ($hook, $args) = @_;
  return if !$onboarding_active && !$eden_active;
  my $npc = $args->{name} || $talk{name} || 'NPC';
  my $message = $args->{msg} || $talk{msg} || '';
  $message =~ s/\^[a-fA-F0-9]{6}//g;
  $message =~ s/^\s+|\s+$//g;
  my @lines = grep { $_ !~ /^\s*$/ && $_ !~ /^\[[^\]]+\]\s*$/ } split(/\r?\n/, $message);
  return if !@lines;
  $message = $lines[-1];
  $message = substr($message, -500) if length($message) > 500;
  return if $message eq '';
  my %dialog_translations = (
    'Shall we go to the garden of Criatura Academy?' => '要前往克里圖拉學院的庭園嗎？',
    'All right, come this way.' => '好，請跟我來。'
  );
  if (exists $dialog_translations{$message}) {
    $message = $dialog_translations{$message};
  } elsif ($message =~ /[A-Za-z]{3}/ && $message !~ /[\x{4e00}-\x{9fff}]/) {
    my $info = $eden_active
      ? $eden_phase_info{$eden_phase}
      : $onboarding_phase_info{$onboarding_phase};
    $message = $info ? $info->[1] : 'NPC 已回應目前任務。';
  }
  $npc =~ s/#.*$//;
  $npc = '新生學院引導員' if $npc =~ /Adept Adventurer/i;
  $npc = '學院櫃檯人員' if $npc =~ /Academy Receptionist/i;
  $npc = '學院結業導師' if $npc =~ /Academy Graduation/i;
  $npc = '伊甸園傳送員' if $npc =~ /Eden Teleport Officer/i;
  $npc = '秘書 Lime Evenor' if $npc =~ /Secretary Lime Evenor/i;
  append_task_event('dialog', "與 $npc 對話", $message, $npc,
    join('|', 'dialog', $npc, $message));
}

sub record_task_mission {
  my ($hook, $args) = @_;
  return if !$onboarding_active && !$eden_active;
  my $count = number_or_zero($args->{count});
  my $goal = number_or_zero($args->{goal});
  my $mob_id = number_or_zero($args->{mobID});
  append_task_event('battle', '任務戰鬥進度', "目標怪物 $mob_id：$count / $goal",
    '任務目標', join('|', 'mission', number_or_zero($args->{questID}), $mob_id, $count, $goal));
}

sub record_route_status {
  my ($hook, $args) = @_;
  if ($quest_runtime_agent && ($args->{status} || '') eq 'stuck') {
    $quest_runtime_route_failures++;
  }
  return if (!$onboarding_active && !$eden_active) || ($args->{status} || '') ne 'stuck';
  $onboarding_stuck_pending = 1;
  if ($eden_active && ($eden_task_id eq 'equipment12' || $eden_task_id eq 'equipment26'
      || $eden_task_id eq 'equipment40')) {
    $eden_route_stuck_count++;
    fail_eden_task('route_failed') if $eden_route_stuck_count >= 3;
  }
}

sub actor_json {
  my ($actor, $engaged) = @_;
  my $pos = calcPosition($actor);
  return join('',
    '{"id":', json_string(unpack('H*', $actor->{ID} || '')),
    ',"name":', json_string($actor->name),
    ',"x":', number_or_zero($pos->{x}),
    ',"y":', number_or_zero($pos->{y}),
    ',"engaged":', $engaged ? 'true' : 'false',
    '}'
  );
}

sub inventory_json {
  my ($item) = @_;
  my $weapon_type = '';
  my @card_ids = unpack('v*', $item->{cards} || '');
  if ($itemHandType_lut{$item->{nameID}}
    && defined($itemHandType_lut{$item->{nameID}}{type})) {
    $weapon_type = $itemHandType_lut{$item->{nameID}}{type};
  }
  return join('',
    '{"binId":', number_or_zero($item->{binID}),
    ',"itemKey":', json_string(unpack('H*', $item->{ID} || '')),
    ',"itemId":', number_or_zero($item->{nameID}),
    ',"name":', json_string($item->{name}),
    ',"amount":', number_or_zero($item->{amount}),
    ',"equipped":', $item->{equipped} ? 'true' : 'false',
    ',"equipMask":', number_or_zero($item->{equipped}),
    ',"equipTarget":', number_or_zero($item->{type_equip}),
    ',"itemType":', number_or_zero($item->{type}),
    ',"weaponType":', json_string($weapon_type),
    ',"refine":', number_or_zero($item->{upgrade}),
    ',"slotCount":', number_or_zero($itemSlotCount_lut{$item->{nameID}}),
    ',"cardIds":[', join(',', map { number_or_zero($_) } @card_ids), ']',
    ',"identified":', $item->{identified} ? 'true' : 'false',
    ',"usable":', $item->usable ? 'true' : 'false',
    ',"equippable":', $item->equippable ? 'true' : 'false',
    ',"mergeable":', $item->mergeable ? 'true' : 'false',
    '}'
  );
}

sub inventory_item_from_argument {
  my ($argument) = @_;
  return undef if !$char || !$char->inventory->isReady();
  if ($argument =~ /^id:([a-f0-9]+)$/i) {
    return $char->inventory->getByID(pack('H*', $1));
  }
  return $char->inventory->get(0 + $argument) if $argument =~ /^\d+$/;
  return undef;
}

sub nearby_npc_at {
  my ($map, $x, $y, $range) = @_;
  return undef if !$char || !$field || !$npcsList;
  return undef if $field->baseName ne $map;
  my $char_pos = calcPosition($char);
  foreach my $npc (@{ $npcsList->getItems }) {
    my $pos = calcPosition($npc);
    next if number_or_zero($pos->{x}) != $x || number_or_zero($pos->{y}) != $y;
    return $npc if abs($char_pos->{x} - $x) <= $range && abs($char_pos->{y} - $y) <= $range;
  }
  return undef;
}

sub nearby_job_npc {
  my ($job) = @_;
  return undef if !$job_routes{$job};
  my ($map, $x, $y) = @{ $job_routes{$job} };
  return nearby_npc_at($map, $x, $y, 6);
}

sub onboarding_map_matches {
  my ($map, $base) = @_;
  return 0 if !defined($map);
  return $map =~ /^\Q$base\E(?:0[1-4]|_[a-d])?$/ ? 1 : 0;
}

sub is_onboarding_map {
  my ($map) = @_;
  return onboarding_map_matches($map, 'iz_int')
    || onboarding_map_matches($map, 'int_land')
    || onboarding_map_matches($map, 'izlude')
    || onboarding_map_matches($map, 'iz_ac01')
    || $map eq 'new_1-3';
}

sub quest_state {
  my ($quest_id) = @_;
  return 0 if !$questList || !exists $questList->{$quest_id};
  return $questList->{$quest_id}{active} ? 1 : 2;
}

sub inventory_amount {
  my ($name_id) = @_;
  return 0 if !$char || !$char->inventory->isReady();
  my $item = $char->inventory->getByNameID($name_id);
  return $item ? number_or_zero($item->{amount}) : 0;
}

sub quest_runtime_agent_json {
  return 'null' if !$quest_runtime_agent || !$quest_runtime_agent->{identity};
  my $identity = $quest_runtime_agent->{identity};
  return '{'
    . '"questSessionId":' . json_string($identity->{questSessionId})
    . ',"objectiveId":' . json_string($identity->{objectiveId})
    . ',"generation":' . number_or_zero($identity->{generation})
    . ',"sourceRevision":' . number_or_zero($identity->{sourceRevision})
    . ',"stage":' . json_string($quest_runtime_agent->{stage})
    . ',"active":' . ($quest_runtime_agent->{active} ? 'true' : 'false')
    . ',"combatPolicy":' . json_string(quest_runtime_policy_mode() || 'NORMAL')
    . ',"movementPolicy":' . json_string($quest_runtime_agent->{combatPolicy}{avoidHostiles} ? 'AVOID_HOSTILES' : 'NORMAL')
    . ',"avoidanceState":' . json_string($quest_runtime_agent->{avoidanceState} || '')
    . ',"avoidanceMoves":' . number_or_zero($quest_runtime_agent->{avoidanceMoves})
    . ',"prohibitedAttackStarts":' . number_or_zero($quest_runtime_agent->{prohibitedAttackStarts})
    . ',"prohibitedAttackPackets":' . number_or_zero($quest_runtime_agent->{prohibitedAttackPackets})
    . ',"offensiveSkillPackets":' . number_or_zero($quest_runtime_agent->{offensiveSkillPackets})
    . '}';
}

sub grind_hub_transition_json {
  return 'null' if !$grind_hub_transition;
  return '{'
    . '"active":' . ($grind_hub_transition->{active} ? 'true' : 'false')
    . ',"stage":' . json_string($grind_hub_transition->{stage})
    . ',"error":' . json_string($grind_hub_transition->{error})
    . ',"hubId":' . json_string($grind_hub_transition->{hub}{id})
    . ',"hubName":' . json_string($grind_hub_transition->{hub}{name})
    . ',"targetMap":' . json_string($grind_hub_transition->{target}{mapId})
    . ',"saveConfirmed":' . ($grind_hub_transition->{saveSelected} ? 'true' : 'false')
    . ',"npcDialogCloseRequestedAt":' . number_or_zero($grind_hub_transition->{npcDialogCloseRequestedAt})
    . ',"npcDialogClosedAt":' . number_or_zero($grind_hub_transition->{npcDialogClosedAt})
    . ',"npcDialogCloseMs":' . number_or_zero($grind_hub_transition->{npcDialogCloseMs})
    . ',"npcDialogCloseAck":' . json_string($grind_hub_transition->{npcDialogCloseAck})
    . ',"npcDialogCloseTimeout":' . ($grind_hub_transition->{npcDialogCloseTimeout} ? 'true' : 'false')
    . ',"verificationArrived":' . ($grind_hub_transition->{verificationArrived} ? 'true' : 'false')
    . '}';
}

sub is_eden_eligible_job {
  my ($job_id) = @_;
  $job_id = number_or_zero($job_id);
  return $job_id != 0;
}

sub set_onboarding_phase {
  my ($phase) = @_;
  return if $onboarding_phase eq $phase;
  $onboarding_phase = $phase;
  my $info = $onboarding_phase_info{$phase};
  append_task_event('action', $info->[0], $info->[1], $info->[2], "phase|$phase") if $info;
}

sub process_stuck_recovery {
  return if !$onboarding_stuck_pending || (!$onboarding_active && !$eden_active) || !$char || !$field;
  return if time - $last_stuck_recovery < 2.0;
  my $pos = calcPosition($char);
  my @offsets = ([1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]);
  foreach my $offset (@offsets) {
    my $x = number_or_zero($pos->{x}) + $offset->[0];
    my $y = number_or_zero($pos->{y}) + $offset->[1];
    next if !$field->isWalkable($x, $y) || $field->isCellOccupied({x => $x, y => $y});
    my $seconds = int(time - $last_position_changed_at);
    Commands::run('move ' . $field->baseName . " $x $y 0");
    append_task_event('recovery', '尋路自動修正', "原地停留 ${seconds} 秒，改向一步後重新尋路。", '',
      join('|', 'stuck', $field->baseName, $pos->{x}, $pos->{y}, int(time)));
    $last_stuck_recovery = time;
    last;
  }
  $onboarding_stuck_pending = 0;
}

sub update_task_position {
  return if !$char || !$field;
  my $pos = calcPosition($char);
  my $map = $field->baseName;
  if ($map ne $last_task_map
    || !defined($last_task_x) || !defined($last_task_y)
    || number_or_zero($pos->{x}) != $last_task_x
    || number_or_zero($pos->{y}) != $last_task_y) {
    if ($last_task_map ne '' && $map ne $last_task_map) {
      append_task_event('map', '抵達新地圖', "目前位置：$map（$pos->{x}, $pos->{y}）", '',
        join('|', 'map', $map));
    }
    $last_task_map = $map;
    $last_task_x = number_or_zero($pos->{x});
    $last_task_y = number_or_zero($pos->{y});
    $last_position_changed_at = time;
  }
}

sub onboarding_action_ready {
  my ($delay) = @_;
  $delay = 0.7 if !defined($delay);
  return time - $onboarding_last_action >= $delay;
}

sub set_onboarding_ai {
  my ($mode) = @_;
  return if $onboarding_ai_mode eq $mode;
  Commands::run("ai $mode");
  $onboarding_ai_mode = $mode;
}

sub onboarding_move {
  my ($map, $x, $y, $distance) = @_;
  set_onboarding_ai('manual');
  return if !AI::isIdle() || !onboarding_action_ready(1.0);
  Commands::run("move $map $x $y $distance");
  $onboarding_last_action = time;
}

sub onboarding_talk_at {
  my ($map, $x, $y, $range, $choice) = @_;
  set_onboarding_ai('manual');
  my $npc = nearby_npc_at($map, $x, $y, $range);
  if (!$npc) {
    my $char_pos = calcPosition($char);
    my $approach_x = $x;
    my $approach_y = $y;
    my $delta_x = number_or_zero($char_pos->{x}) - $x;
    my $delta_y = number_or_zero($char_pos->{y}) - $y;
    if (abs($delta_x) >= abs($delta_y)) {
      $approach_x += $delta_x < 0 ? -1 : 1;
      $approach_y = number_or_zero($char_pos->{y});
    } else {
      $approach_x = number_or_zero($char_pos->{x});
      $approach_y += $delta_y < 0 ? -1 : 1;
    }
    my $approach = $field->closestWalkableSpot(
      { x => $approach_x, y => $approach_y },
      $range > 1 ? $range : 1
    );
    onboarding_move(
      $map,
      $approach ? $approach->{x} : $x,
      $approach ? $approach->{y} : $y,
      0
    );
    return;
  }
  return if !AI::isIdle() || !onboarding_action_ready(0.7);
  $onboarding_dialog_owned = 1;
  $onboarding_dialog_choice = $choice || 1;
  $onboarding_dialog_started_at = time;
  $onboarding_dialog_phase = $onboarding_phase;
  $onboarding_dialog_seen = 0;
  Commands::run('talk ' . number_or_zero($npc->{binID}));
  $onboarding_last_action = time;
}

sub process_onboarding_dialog {
  if (!$talk{ID}) {
    if ($onboarding_dialog_owned && $onboarding_dialog_seen) {
      $onboarding_dialog_completed{$onboarding_dialog_phase} = 1;
      $onboarding_dialog_owned = 0;
      $onboarding_dialog_seen = 0;
      return 0;
    }
    if ($onboarding_dialog_owned && time - $onboarding_dialog_started_at > 20.0) {
      $onboarding_dialog_owned = 0;
    }
    return 0;
  }
  return 0 if !$onboarding_active || !$onboarding_dialog_owned;
  $onboarding_dialog_seen = 1;
  return 1 if !onboarding_action_ready(0.25);
  my $stage = $ai_v{'npc_talk'}{'talk'} || '';
  if ($stage eq 'next') {
    $messageSender->sendTalkContinue($talk{ID});
  } elsif ($stage eq 'select' && $talk{responses}) {
    my $count = scalar @{ $talk{responses} };
    my $choice = $onboarding_dialog_choice;
    $choice = 1 if $choice < 1 || $choice > $count;
    $messageSender->sendTalkResponse($talk{ID}, $choice);
  } elsif ($stage eq 'close') {
    $onboarding_dialog_completed{$onboarding_phase} = 1;
    $messageSender->sendTalkCancel($talk{ID});
  } else {
    return 1;
  }
  $onboarding_last_action = time;
  return 1;
}

sub finish_onboarding {
  set_onboarding_ai('manual');
  if (defined($onboarding_original_auto_talk)) {
    configModify('autoTalkCont', $onboarding_original_auto_talk, 1);
  }
  $onboarding_active = 0;
  $onboarding_completed = 1;
  set_onboarding_phase('returning_hunt');
  $job_resume_pending = 1;
  $job_resume_after = time + 1;
  $last_job_resume_retry = 0;
  $job_route_key = '';
  $onboarding_dialog_owned = 0;
  $onboarding_dialog_seen = 0;
}

sub process_archer_onboarding_repair {
  return if !$field || !$char || number_or_zero($char->{jobID}) != 3;
  return if !$char->inventory->isReady();
  my $bow = $char->inventory->getByNameID(1742);
  return if !$bow;
  return if number_or_zero($char->{lv}) >= 4
    && $bow->{equipped}
    && $field->baseName eq 'prt_fild08';
  return if $archer_repair_attempts >= 4 || time - $last_archer_repair < 3;
  $messageSender->sendChat('@terminal_archer_repair');
  $archer_repair_attempts++;
  $last_archer_repair = time;
}

sub set_eden_phase {
  my ($phase) = @_;
  return if $eden_phase eq $phase;
  $eden_phase = $phase;
  $eden_phase_started_at = time;
  $eden_route_stuck_count = 0;
  $eden_dialog_attempts = 0;
  $eden_dialog_closed_at = 0;
  my $info = $eden_phase_info{$phase};
  append_task_event('action', $info->[0], $info->[1], $info->[2], "eden_phase|$phase") if $info;
}

sub restore_eden_settings {
  clear_eden_target_ignores();
  restore_eden_target_policy();
  configModify('autoTalkCont', $eden_original_auto_talk, 1)
    if defined($eden_original_auto_talk);
  configModify('itemsTakeAuto', $eden_original_items_take_auto, 1)
    if defined($eden_original_items_take_auto);
  configModify('route_teleport', $eden_original_route_teleport, 1)
    if defined($eden_original_route_teleport);
  if ($eden_combat_safety_held) {
    configModify('teleportAuto_hp', $eden_original_teleport_hp, 1);
    configModify('teleportAuto_minAggressivesInLock',
      $eden_original_teleport_min_aggressives_in_lock, 1);
  }
  $eden_original_route_teleport = undef;
  $eden_combat_safety_held = 0;
  $eden_original_teleport_hp = undef;
  $eden_original_teleport_min_aggressives_in_lock = undef;
}

sub hold_eden_route_teleport {
  $eden_original_route_teleport = $config{route_teleport}
    if !defined($eden_original_route_teleport);
  configModify('route_teleport', 0, 1)
    if number_or_zero($config{route_teleport}) != 0;
}

sub hold_eden_combat_safety {
  return if !eden_equipment_task_active();
  if (!$eden_combat_safety_held) {
    $eden_original_teleport_hp = number_or_zero($config{teleportAuto_hp});
    $eden_original_teleport_min_aggressives_in_lock =
      number_or_zero($config{teleportAuto_minAggressivesInLock});
    $eden_combat_safety_held = 1;
  }
  configModify('teleportAuto_hp', 50, 1)
    if number_or_zero($config{teleportAuto_hp}) != 50;
  configModify('teleportAuto_minAggressivesInLock', 4, 1)
    if number_or_zero($config{teleportAuto_minAggressivesInLock}) != 4;
}

sub reset_eden_combat_guard {
  $eden_recovery_active = 0;
  $eden_recovery_started_at = 0;
  $eden_recovery_last_action = 0;
  $eden_combat_progress_key = '';
  $eden_combat_progress_count = 0;
  $eden_combat_deaths = 0;
  $eden_dead_seen = 0;
  $eden_last_mvp_escape = 0;
}

sub eden_current_combat_progress {
  return if !eden_equipment_task_active();
  my $quest_id = eden_equipment_quest_id();
  my %targets = (
    7129 => 1009,
    7130 => 1107,
    7131 => 1001,
    7139 => 1076,
    7140 => 1031,
    7148 => 1686,
    7149 => 1023,
    7150 => 1273
  );
  my $mob_id = $targets{$quest_id};
  return if !$mob_id;
  my $mission = eden_equipment_mission($quest_id, $mob_id);
  return if !$mission || number_or_zero($mission->{mob_goal}) < 1;
  return ($quest_id . '|' . $mob_id,
    number_or_zero($mission->{mob_count}),
    number_or_zero($mission->{mob_goal}));
}

sub sync_eden_combat_progress {
  my ($key, $count) = eden_current_combat_progress();
  return if !defined($key);
  if ($eden_combat_progress_key ne $key
    || $count > $eden_combat_progress_count) {
    $eden_combat_progress_key = $key;
    $eden_combat_progress_count = $count;
    $eden_combat_deaths = 0;
  }
}

sub record_eden_combat_death {
  return if $eden_dead_seen;
  $eden_dead_seen = 1;
  my ($key, $count, $goal) = eden_current_combat_progress();
  return if !defined($key) || $count >= $goal;
  sync_eden_combat_progress();
  $eden_combat_deaths++;
  append_task_event(
    'recovery',
    '任務戰鬥死亡',
    "相同任務進度已連續死亡 $eden_combat_deaths / 2 次。",
    '任務目標',
    join('|', 'eden_combat_death', $key, $count, $eden_combat_deaths)
  );
  fail_eden_task('combat_power_insufficient')
    if $eden_combat_deaths >= 2;
}

sub process_eden_recovery {
  return 0 if !eden_equipment_task_active() || $eden_supply_active;
  my $max_hp = number_or_zero($char->{hp_max});
  return 0 if $max_hp < 1;
  my $hp_percent = number_or_zero($char->{hp}) * 100 / $max_hp;
  my @aggressives = ai_getAggressives();

  if (!$eden_recovery_active && $hp_percent >= 60) {
    return 0;
  }
  if (!$eden_recovery_active) {
    AI::clear();
    Commands::run('ai manual');
    $eden_recovery_active = 1;
    $eden_recovery_started_at = time;
    $eden_recovery_last_action = 0;
    append_task_event(
      'recovery',
      '低生命值暫停任務',
      sprintf('目前 HP %.0f%%，原地恢復至 90%% 後再繼續。', $hp_percent),
      '',
      join('|', 'eden_hp_recovery_start', $eden_task_id, int($hp_percent))
    );
  }
  if ($hp_percent >= 90) {
    Commands::run('stand') if $char->{sitting};
    if ($eden_phase_started_at > 0 && $eden_recovery_started_at > 0) {
      $eden_phase_started_at += time - $eden_recovery_started_at;
    }
    $eden_recovery_active = 0;
    $eden_recovery_started_at = 0;
    $eden_recovery_last_action = 0;
    $eden_last_action = 0;
    append_task_event(
      'action',
      '生命值恢復完成',
      sprintf('目前 HP %.0f%%，繼續原任務進度。', $hp_percent),
      '',
      join('|', 'eden_hp_recovery_complete', $eden_task_id, int($hp_percent))
    );
    return 1;
  }
  if (time - $eden_recovery_started_at >= 600.0) {
    fail_eden_task('hp_recovery_timeout');
    return 1;
  }
  if (@aggressives) {
    Commands::run('stand') if $char->{sitting};
    if (!AI::inQueue('teleport')
      && time - $eden_recovery_last_action >= 1.0) {
      AI::clear();
      Commands::run('ai auto');
      ai_useTeleport(1);
      $eden_recovery_last_action = time;
      append_task_event(
        'recovery',
        '恢復期間遭到攻擊',
        '立即使用蒼蠅翅膀脫離，留在任務地圖尋找安全恢復位置。',
        '',
        join('|', 'eden_hp_recovery_escape', $eden_task_id, int($hp_percent))
      );
    }
    return 1;
  }
  return 1 if AI::inQueue('teleport');
  if (AI::state() != AI::MANUAL()) {
    AI::clear();
    Commands::run('ai manual');
  }
  if (!$char->{sitting} && time - $eden_recovery_last_action >= 3.0) {
    Commands::run('sit');
    $eden_recovery_last_action = time;
  }
  return 1;
}

sub supply_guard_path {
  my @control_folders = Settings::getControlFolders();
  return if !@control_folders;
  return File::Spec->catfile($control_folders[0], '..', 'supply-guard.txt');
}

sub write_supply_guard {
  my $path = supply_guard_path();
  return 0 if !$path;
  my $temporary = $path . '.tmp';
  open(my $file, '>:encoding(UTF-8)', $temporary) or return 0;
  print $file 'attackAuto=' . number_or_zero($eden_supply_original_attack) . "\n";
  print $file 'itemsTakeAuto=' . number_or_zero($eden_supply_original_take) . "\n";
  close($file) or return 0;
  return rename($temporary, $path) ? 1 : 0;
}

sub clear_supply_guard {
  my $path = supply_guard_path();
  unlink($path) if $path && -f $path;
}

sub recover_interrupted_supply {
  return if $supply_guard_checked;
  my $path = supply_guard_path();
  if (!$path || !-f $path) {
    $supply_guard_checked = 1;
    return;
  }
  open(my $file, '<:encoding(UTF-8)', $path) or return;
  my %saved;
  while (my $line = <$file>) {
    chomp($line);
    my ($key, $value) = split(/=/, $line, 2);
    $saved{$key} = $value if defined($key) && defined($value) && $value =~ /^\d+$/;
  }
  close($file);
  configModify('attackAuto', $saved{attackAuto}, 1)
    if defined($saved{attackAuto});
  configModify('itemsTakeAuto', $saved{itemsTakeAuto}, 1)
    if defined($saved{itemsTakeAuto});
  clear_supply_guard();
  $supply_guard_checked = 1;
  append_task_event(
    'recovery',
    '補給中斷復原',
    '已還原自動攻擊與拾取設定。',
    '',
    'supply_guard_recovered'
  );
}

sub fail_eden_task {
  my ($error) = @_;
  return if !$eden_active;
  AI::clear();
  Commands::run('ai manual');
  Commands::run('stand') if $char && $char->{sitting};
  configModify('attackAuto', $eden_supply_original_attack, 1)
    if $eden_supply_active && defined($eden_supply_original_attack);
  restore_eden_settings();
  $eden_error = $error;
  $eden_active = 0;
  $eden_completed = 0;
  $eden_dialog_owned = 0;
  $eden_dialog_seen = 0;
  $eden_reward_dialog_quiet_since = 0;
  reset_eden_equip_state();
  $eden_supply_active = 0;
  $eden_supply_started_at = 0;
  $eden_recovery_active = 0;
  $eden_recovery_started_at = 0;
  $eden_recovery_last_action = 0;
  clear_supply_guard();
  append_task_event('recovery', '伊甸園任務停止', $error, '', "eden_error|$error");
}

sub reset_eden_equip_state {
  $eden_equip_target_id = 0;
  $eden_equip_attempts = 0;
  $eden_equip_last_action = 0;
  %eden_equip_skipped = ();
}

sub eden_reward_equip_items {
  return () if !$char || !$char->inventory->isReady();
  my @groups = (
    [5583],
    [2560],
    [2458, 2457, 2456],
    [15011, 15010, 15009],
    [1193, 13424, 13051, 16005, 1748, 1651, 13113, 26100,
      1192, 13423, 13050, 16004, 1747, 1650, 13112, 1699]
  );
  my @items;
  foreach my $group (@groups) {
    foreach my $item_id (@{$group}) {
      my $item = $char->inventory->getByNameID($item_id);
      next if !$item || !$item->equippable;
      push @items, $item;
      last;
    }
  }
  if (number_or_zero($char->{jobID}) == 3) {
    my $arrow = $char->inventory->getByNameID(1750);
    push @items, $arrow if $arrow && $arrow->equippable;
  }
  return @items;
}

sub equip_eden_rewards {
  return 0 if !$char || !$char->inventory->isReady();
  foreach my $item (eden_reward_equip_items()) {
    my $item_id = number_or_zero($item->{nameID});
    my $item_name = $item->{name} || $item_id;
    if ($item->{equipped}) {
      if ($eden_equip_target_id == $item_id) {
        append_task_event(
          'action', '已穿上伊甸園裝備', "$item_name 已確認穿戴。",
          '裝備欄', join('|', 'eden_auto_equip_confirmed', $eden_task_id, $item_id)
        );
        $eden_equip_target_id = 0;
        $eden_equip_attempts = 0;
        $eden_equip_last_action = 0;
      }
      next;
    }
    next if $eden_equip_skipped{$item_id};
    if ($eden_equip_target_id != $item_id) {
      $eden_equip_target_id = $item_id;
      $eden_equip_attempts = 0;
      $eden_equip_last_action = 0;
    }
    if ($eden_equip_attempts >= 3) {
      return 0 if time - $eden_equip_last_action < 1.0;
      $eden_equip_skipped{$item_id} = 1;
      append_task_event(
        'error', '伊甸園裝備穿戴失敗',
        "$item_name 連續 3 次未取得穿戴確認，已停止重試這件裝備。",
        '裝備欄', join('|', 'eden_auto_equip_failed', $eden_task_id, $item_id)
      );
      $eden_equip_target_id = 0;
      $eden_equip_attempts = 0;
      $eden_equip_last_action = 0;
      next;
    }
    return 0 if $eden_equip_last_action
      && time - $eden_equip_last_action < 1.0;
    $item->equip;
    $eden_equip_attempts++;
    $eden_equip_last_action = time;
    append_task_event(
      'action', '自動穿上伊甸園裝備',
      "正在穿上 $item_name（第 $eden_equip_attempts 次）。",
      '裝備欄', join('|', 'eden_auto_equip', $eden_task_id, $item_id, $eden_equip_attempts)
    );
    return 0;
  }
  reset_eden_equip_state();
  return 1;
}

sub eden_reward_dialog_ready {
  if ($talk{ID}) {
    $eden_reward_dialog_quiet_since = 0;
    process_eden_exit_dialog();
    return 0;
  }
  if ((AI::action() || '') eq 'NPC' || AI::inQueue('NPC')) {
    $eden_reward_dialog_quiet_since = 0;
    return 0;
  }
  $eden_reward_dialog_quiet_since = time if !$eden_reward_dialog_quiet_since;
  return time - $eden_reward_dialog_quiet_since >= 1.0;
}

sub start_eden_equipment26_chain {
  return 0 if $eden_task_id ne 'equipment12';
  my $level = number_or_zero($char->{lv});
  return 0 if $level < 26;
  $eden_task_id = 'equipment26';
  $eden_active = 1;
  $eden_completed = 0;
  $eden_error = '';
  $eden_started_at = time;
  $eden_last_action = 0;
  $eden_phase_started_at = 0;
  $eden_dialog_owned = 0;
  $eden_dialog_seen = 0;
  $eden_dialog_phase = '';
  $eden_select_step = 0;
  $eden_text_step = 0;
  $eden_training_stage_hint = 12;
  $eden_last_quest_id = 0;
  $eden_target_missing_since = 0;
  $eden_route_stuck_count = 0;
  $eden_npc_failures = 0;
  $eden_supply_active = 0;
  $eden_supply_started_at = 0;
  reset_eden_combat_guard();
  $job_resume_pending = 0;
  append_task_event(
    'action',
    '接續 Lv.26 裝備訓練',
    '角色等級符合條件，正在接續下一階段原生伊甸園任務。',
    'Instructor Boya',
    'eden_equipment26_chain'
  );
  set_eden_phase('equipment26_accept');
  return 1;
}

sub process_eden_supply {
  my $equipment_task = $eden_active
    && ($eden_task_id eq 'equipment12' || $eden_task_id eq 'equipment26'
      || $eden_task_id eq 'equipment40');
  return 0 if !$equipment_task && !$job_resume_pending;
  return 0 if !$char->inventory->isReady();
  my $red_potions = inventory_amount(501);
  if (!$eden_supply_active) {
    return 0 if $red_potions >= 200;
    if ($field && $field->baseName eq 'moc_para01') {
      set_eden_phase('equipment_supply');
      eden_exit_step();
      return 1;
    }
    configModify('teleportAuto_idle', 0, 1)
      if number_or_zero($config{teleportAuto_idle}) != 0;
    $eden_supply_original_attack = $config{attackAuto};
    $eden_supply_original_take = $config{itemsTakeAuto};
    if (!write_supply_guard()) {
      append_task_event(
        'recovery',
        '補給安全鎖建立失敗',
        '保留目前戰鬥設定並略過本次補給。',
        '',
        'supply_guard_write_failed'
      );
      return 0;
    }
    configModify('attackAuto', 0, 1)
      if number_or_zero($config{attackAuto}) != 0;
    configModify('itemsTakeAuto', 0, 1)
      if number_or_zero($config{itemsTakeAuto}) != 0;
    $messageSender->sendTalkCancel($talk{ID}) if $talk{ID};
    $eden_dialog_owned = 0;
    $eden_dialog_seen = 0;
    AI::clear();
    Commands::run('ai auto');
    AI::queue('sellAuto');
    $eden_supply_active = 1;
    $eden_supply_started_at = time;
    set_eden_phase('equipment_supply');
    return 1;
  }
  if ($red_potions >= 200) {
    configModify('attackAuto', $eden_supply_original_attack, 1)
      if defined($eden_supply_original_attack);
    configModify('itemsTakeAuto', $eden_supply_original_take, 1)
      if defined($eden_supply_original_take);
    undef $eden_supply_original_attack;
    undef $eden_supply_original_take;
    $eden_supply_active = 0;
    $eden_supply_started_at = 0;
    $eden_last_action = 0;
    clear_supply_guard();
    append_task_event(
      'action',
      '補給完成',
      "紅色藥水已補至 $red_potions 個，正在返回任務地圖。",
      $equipment_task
        ? ($eden_task_id eq 'equipment40' ? 'gef_fild10'
          : $eden_task_id eq 'equipment26' ? 'pay_dun00' : 'moc_fild11')
        : job_resume_target()->[0],
      join('|', 'eden_supply_complete', $eden_task_id, $red_potions)
    );
    return 0;
  }
  if (time - $eden_supply_started_at >= 180.0) {
    if ($equipment_task) {
      fail_eden_task('insufficient_zeny');
    } else {
      AI::clear();
      Commands::run('ai manual');
      configModify('attackAuto', $eden_supply_original_attack, 1)
        if defined($eden_supply_original_attack);
      configModify('itemsTakeAuto', $eden_supply_original_take, 1)
        if defined($eden_supply_original_take);
      undef $eden_supply_original_attack;
      undef $eden_supply_original_take;
      $job_resume_pending = 0;
      $eden_supply_active = 0;
      clear_supply_guard();
      append_task_event('recovery', '補給停止', 'insufficient_zeny', '',
        'hunt_supply_insufficient_zeny');
    }
    return 1;
  }
  return 1 if AI::inQueue('sellAuto', 'buyAuto', 'storageAuto', 'route', 'mapRoute', 'teleport', 'NPC');
  return 1;
}

sub start_eden_equipment40_chain {
  return 0 if $eden_task_id ne 'equipment26';
  return 0 if number_or_zero($char->{lv}) < 40;
  $eden_task_id = 'equipment40';
  $eden_active = 1;
  $eden_completed = 0;
  $eden_error = '';
  $eden_started_at = time;
  $eden_last_action = 0;
  $eden_phase_started_at = 0;
  $eden_dialog_owned = 0;
  $eden_dialog_seen = 0;
  $eden_reward_dialog_quiet_since = 0;
  reset_eden_equip_state();
  $eden_dialog_phase = '';
  $eden_select_step = 0;
  $eden_text_step = 0;
  $eden_training_stage_hint = 23;
  $eden_last_quest_id = 0;
  $eden_target_missing_since = 0;
  $eden_route_stuck_count = 0;
  $eden_npc_failures = 0;
  $eden_supply_active = 0;
  $eden_supply_started_at = 0;
  reset_eden_combat_guard();
  $job_resume_pending = 0;
  append_task_event('action', '接續 Lv.40 裝備訓練',
    '角色已完成前置訓練，正在接續獸人村補課任務。',
    'Instructor Boya', 'eden_equipment40_chain');
  set_eden_phase('equipment40_accept');
  return 1;
}

sub eden_equipment_rewards_complete {
  foreach my $item_id (5583, 2560, 2456, 15009) {
    return 0 if inventory_amount($item_id) < 1;
  }
  return 1;
}

sub eden_equipment26_rewards_complete {
  return inventory_amount(2457) > 0 && inventory_amount(15010) > 0;
}

sub eden_equipment40_rewards_complete {
  return inventory_amount(2458) > 0 && inventory_amount(15011) > 0;
}

sub eden_equipment_quest_id {
  return 0 if !$questList;
  my @quest_ids = $eden_task_id eq 'equipment40'
    ? (7147, 7148, 7149, 7150, 7151)
    : $eden_task_id eq 'equipment26'
      ? (7138, 7139, 7140, 7141)
      : (7128, 7129, 7130, 7131, 7132);
  foreach my $quest_id (@quest_ids) {
    if (exists $questList->{$quest_id}) {
      $eden_last_quest_id = $quest_id;
      return $quest_id;
    }
  }
  return 0;
}

sub eden_equipment_mission {
  my ($quest_id, $mob_id) = @_;
  return undef if !$questList || !exists $questList->{$quest_id}{missions};
  foreach my $mission (values %{ $questList->{$quest_id}{missions} }) {
    return $mission if number_or_zero($mission->{mob_id}) == $mob_id;
  }
  return undef;
}

sub eden_equipment_hunt {
  my ($quest_id, $mob_id, $phase) = @_;
  my $mission = eden_equipment_mission($quest_id, $mob_id);
  if (!$mission || number_or_zero($mission->{mob_goal}) < 1) {
    if (!$eden_target_missing_since) {
      $eden_target_missing_since = time;
      set_eden_phase('equipment_sync_target');
    } elsif (time - $eden_target_missing_since >= 15.0) {
      fail_eden_task('target_unresolved');
    }
    return 1;
  }
  $eden_target_missing_since = 0;
  my $count = number_or_zero($mission->{mob_count});
  my $goal = number_or_zero($mission->{mob_goal});
  if ($count >= $goal) {
    if ($eden_phase ne 'equipment_dog') {
      Commands::run('ai manual');
      AI::clear();
      set_eden_phase('equipment_dog');
    }
    eden_talk_at('moc_fild11', 180, 253, 7);
    return 1;
  }
  my $entering_hunt = $eden_phase ne $phase;
  if ($entering_hunt) {
    AI::clear();
    Commands::run('ai manual');
  }
  set_eden_phase($phase);
  configModify('teleportAuto_idle', 1, 1)
    if number_or_zero($config{teleportAuto_idle}) != 1;
  configModify('lockMap', 'moc_fild11', 1) if ($config{lockMap} || '') ne 'moc_fild11';
  Commands::run('ai auto')
    if $entering_hunt || AI::action() eq 'manual' || AI::isIdle();
  return 1;
}

sub eden_equipment26_hunt {
  my ($quest_id, $mob_id, $phase) = @_;
  my $mission = eden_equipment_mission($quest_id, $mob_id);
  if (!$mission || number_or_zero($mission->{mob_goal}) < 1) {
    if (!$eden_target_missing_since) {
      $eden_target_missing_since = time;
      set_eden_phase('equipment_sync_target');
    } elsif (time - $eden_target_missing_since >= 15.0) {
      fail_eden_task('target_unresolved');
    }
    return 1;
  }
  $eden_target_missing_since = 0;
  my $count = number_or_zero($mission->{mob_count});
  my $goal = number_or_zero($mission->{mob_goal});
  if ($count >= $goal) {
    my $entering_report = $eden_phase ne 'equipment26_karl';
    if ($entering_report) {
      configModify('lockMap', '', 1) if ($config{lockMap} || '') ne '';
      Commands::run('ai manual') if AI::action() ne 'manual';
      AI::clear();
      set_eden_phase('equipment26_karl');
    }
    eden_move('pay_arche', 41, 136, 7);
    return 1;
  }
  my $entering_hunt = $eden_phase ne $phase;
  if ($entering_hunt) {
    AI::clear();
    Commands::run('ai manual');
  }
  set_eden_phase($phase);
  configModify('teleportAuto_idle', 1, 1)
    if number_or_zero($config{teleportAuto_idle}) != 1;
  configModify('lockMap', 'pay_dun00', 1) if ($config{lockMap} || '') ne 'pay_dun00';
  Commands::run('ai auto')
    if $entering_hunt || AI::action() eq 'manual' || AI::isIdle();
  return 1;
}

sub eden_action_ready {
  my ($delay) = @_;
  $delay = 0.7 if !defined($delay);
  return time - $eden_last_action >= $delay;
}

sub eden_move {
  my ($map, $x, $y, $distance) = @_;
  hold_eden_route_teleport();
  configModify('teleportAuto_idle', 0, 1)
    if number_or_zero($config{teleportAuto_idle}) != 0;
  return if !AI::isIdle() || !eden_action_ready(1.0);
  Commands::run("move $map $x $y $distance");
  $eden_last_action = time;
}

sub eden_talk_at {
  my ($map, $x, $y, $range) = @_;
  configModify('teleportAuto_idle', 0, 1)
    if number_or_zero($config{teleportAuto_idle}) != 0;
  my $npc = nearby_npc_at($map, $x, $y, $range);
  if (!$npc) {
    eden_move($map, $x, $y, 2);
    return;
  }
  return if $eden_dialog_closed_at && time - $eden_dialog_closed_at < 2.0;
  if ($eden_dialog_attempts >= 3) {
    append_task_event(
      'recovery',
      'NPC 對話無進展',
      '同一任務階段已完成三次 NPC 對話，伺服器任務狀態仍未推進。',
      $eden_phase_info{$eden_phase} ? $eden_phase_info{$eden_phase}[2] : '',
      join('|', 'eden_npc_no_progress', $eden_phase)
    );
    fail_eden_task('npc_no_progress');
    return;
  }
  return if !AI::isIdle() || !eden_action_ready(0.7);
  $eden_dialog_owned = 1;
  $eden_dialog_seen = 0;
  $eden_dialog_started_at = time;
  $eden_dialog_phase = $eden_phase;
  $eden_select_step = 0;
  $eden_text_step = 0;
  $eden_dialog_attempts++;
  if ($eden_dialog_attempts > 1) {
    append_task_event(
      'recovery',
      '重新確認 NPC 任務狀態',
      "前一次對話後任務階段未推進，進行第 $eden_dialog_attempts 次確認。",
      $eden_phase_info{$eden_phase} ? $eden_phase_info{$eden_phase}[2] : '',
      join('|', 'eden_npc_retry', $eden_phase, $eden_dialog_attempts)
    );
  }
  $messageSender->sendTalk($npc->{ID});
  $eden_last_action = time;
}

sub process_eden_dialog {
  if (!$talk{ID}) {
    if ($eden_dialog_owned && $eden_dialog_phase eq 'enter_headquarters'
      && $field && $field->baseName eq 'moc_para01') {
      $eden_dialog_owned = 0;
      $eden_dialog_seen = 0;
      return 0;
    }
    if ($eden_dialog_owned && $eden_dialog_seen) {
      # Task::TalkNPC must remain queued long enough to send its delayed
      # npc_talk_cancel after the server closes the dialog. Clearing the task
      # here leaves rAthena's NPC work state active and blocks movement/items.
      return 1 if AI::inQueue('NPC');
      $eden_dialog_owned = 0;
      $eden_dialog_seen = 0;
      $eden_dialog_closed_at = time;
      return 0;
    }
    if ($eden_dialog_owned && time - $eden_dialog_started_at > 30.0) {
      $eden_dialog_owned = 0;
      $eden_dialog_seen = 0;
      $eden_npc_failures++;
      if (($eden_task_id eq 'equipment12' || $eden_task_id eq 'equipment26'
          || $eden_task_id eq 'equipment40')
        && $eden_npc_failures >= 3) {
        fail_eden_task('npc_failed');
      }
    }
    return $eden_dialog_owned ? 1 : 0;
  }
  return 0 if !$eden_active || !$eden_dialog_owned;
  $eden_dialog_seen = 1;
  return 1 if !eden_action_ready(0.35);
  my $stage = $ai_v{'npc_talk'}{'talk'} || '';
  if ($stage eq 'next') {
    $messageSender->sendTalkContinue($talk{ID});
  } elsif ($stage eq 'select' && $talk{responses}) {
    my %choices = (
      enter_headquarters => [1],
      register_member => [2, 1],
      equipment_accept => [2, 1, 1],
      equipment26_accept => [2],
      equipment_dog => [2],
      equipment_reward => [1, 2],
      equipment26_reward => [1, 2],
      equipment40_accept => [1],
      equipment40_reward => [1, 2]
    );
    my $phase_choices = $choices{$eden_phase} || [1];
    my $choice = $phase_choices->[$eden_select_step] || 1;
    $messageSender->sendTalkResponse($talk{ID}, $choice);
    $eden_select_step++;
  } elsif ($stage eq 'text') {
    $messageSender->sendTalkText($talk{ID}, $char->{name});
    $eden_text_step++;
  } elsif ($stage eq 'close') {
    $messageSender->sendTalkCancel($talk{ID});
  } else {
    return 1;
  }
  $eden_last_action = time;
  return 1;
}

sub finish_eden_enrollment {
  AI::clear();
  Commands::run('ai manual');
  $eden_dialog_owned = 0;
  $eden_dialog_seen = 0;
  append_task_event('action', '伊甸園入團完成', '已取得伊甸園徽章。',
    '伊甸園徽章', 'eden_member_complete');
  my $level = number_or_zero($char->{lv});
  if ($level >= 12) {
    $eden_task_id = 'equipment12';
    $eden_active = 1;
    $eden_completed = 0;
    $eden_error = '';
    $eden_started_at = time;
    $eden_last_action = 0;
    $eden_phase_started_at = 0;
    $eden_training_stage_hint = 0;
    $eden_last_quest_id = 0;
    $eden_target_missing_since = 0;
    $eden_route_stuck_count = 0;
    $eden_npc_failures = 0;
    $eden_supply_active = 0;
    $eden_supply_started_at = 0;
    reset_eden_combat_guard();
    $eden_original_items_take_auto = $config{itemsTakeAuto};
    configModify('itemsTakeAuto', 0, 1)
      if number_or_zero($config{itemsTakeAuto}) != 0;
    set_eden_phase('equipment_accept');
    return;
  }
  configModify('autoTalkCont', 0, 1);
  $eden_active = 0;
  $eden_completed = 1;
  set_eden_phase('returning_hunt');
  configModify('teleportAuto_idle', 0, 1)
    if number_or_zero($config{teleportAuto_idle}) != 0;
  $eden_return_started_at = time;
  $eden_exit_recovery_attempted = 0;
  $job_resume_pending = 1;
  $job_resume_after = time + 1;
  $last_job_resume_retry = 0;
}

sub finish_eden_equipment {
  AI::clear();
  Commands::run('ai manual');
  $eden_reward_dialog_quiet_since = 0;
  reset_eden_equip_state();
  $eden_dialog_owned = 0;
  $eden_dialog_seen = 0;
  my $tier = $eden_task_id eq 'equipment40' ? '第三套'
    : $eden_task_id eq 'equipment26' ? '第二套' : '第一套';
  append_task_event('action', '任務完成', "由 rAthena 原生 NPC 發放${tier}伊甸園裝備。",
    '伊甸園裝備', 'eden_equipment_reward_complete');
  return if start_eden_equipment26_chain();
  return if start_eden_equipment40_chain();
  restore_eden_settings();
  $eden_active = 0;
  $eden_completed = 1;
  $eden_supply_active = 0;
  $eden_supply_started_at = 0;
  set_eden_phase('equipment_returning_hunt');
  configModify('teleportAuto_idle', 0, 1)
    if number_or_zero($config{teleportAuto_idle}) != 0;
  $eden_return_started_at = time;
  $eden_exit_recovery_attempted = 0;
  $job_resume_pending = 1;
  $job_resume_after = time + 1;
  $last_job_resume_retry = 0;
  $job_route_key = '';
}

sub process_eden_exit_dialog {
  return 0 if !$talk{ID};
  return 1 if !eden_action_ready(0.35);
  my $stage = $ai_v{'npc_talk'}{'talk'} || '';
  if ($stage eq 'next') {
    $messageSender->sendTalkContinue($talk{ID});
  } elsif ($stage eq 'select' && $talk{responses}) {
    $messageSender->sendTalkResponse($talk{ID}, 5);
  } elsif ($stage eq 'close') {
    $messageSender->sendTalkCancel($talk{ID});
  } else {
    return 1;
  }
  $eden_last_action = time;
  return 1;
}

sub process_eden {
  return 0 if !$eden_active || !$char || !$field || !$net
    || $net->getState() != Network::IN_GAME;
  my $member = inventory_amount(6219) > 0 || inventory_amount(22508) > 0;
  if ($eden_task_id eq 'member' && $member) {
    return 1 if !eden_reward_dialog_ready();
    finish_eden_enrollment();
    return 1;
  }
  if ($eden_task_id eq 'equipment12' && $member
    && $eden_dialog_phase eq 'register_member') {
    return 1 if process_eden_exit_dialog();
    $eden_dialog_owned = 0;
    $eden_dialog_seen = 0;
  }
  if (($eden_task_id eq 'equipment12' && eden_equipment_rewards_complete())
    || ($eden_task_id eq 'equipment26' && eden_equipment26_rewards_complete())
    || ($eden_task_id eq 'equipment40' && eden_equipment40_rewards_complete())) {
    set_eden_phase('equipment_closing_dialog')
      if $eden_phase ne 'equipment_closing_dialog';
    return 1 if !eden_reward_dialog_ready();
    finish_eden_equipment();
    return 1;
  }
  return 1 if process_eden_dialog();
  return 1 if time - $eden_started_at < 1.5;
  hold_eden_combat_safety();
  sync_eden_combat_progress();
  hold_eden_target_policy();
  apply_eden_target_guard();
  if (number_or_zero($char->{dead})) {
    record_eden_combat_death();
    return 1;
  }
  $eden_dead_seen = 0;
  return 1 if process_eden_mvp_escape();
  return 1 if process_eden_recovery();
  return 1 if process_eden_supply();
  if ((($eden_task_id eq 'equipment12'
      && $eden_phase =~ /^(?:route_officer|enter_headquarters|route_secretary|equipment_route_field|equipment_report_boya)$/)
    || ($eden_task_id eq 'equipment26'
      && $eden_phase =~ /^(?:route_officer|enter_headquarters|route_secretary|equipment26_route_field|equipment26_report_boya)$/)
    || ($eden_task_id eq 'equipment40'
      && $eden_phase =~ /^(?:route_officer|enter_headquarters|route_secretary|equipment40_route_field|equipment40_report_boya)$/))
    && $eden_phase_started_at > 0
    && time - $eden_phase_started_at >= 300.0) {
    fail_eden_task('route_failed');
    return 1;
  }

  my $map = $field->baseName;
  if ($eden_task_id eq 'equipment12' && $member) {
    my $quest_id = eden_equipment_quest_id();
    if ($quest_id == 7128) {
      $eden_training_stage_hint = 1;
    } elsif ($quest_id >= 7129 && $quest_id <= 7131) {
      $eden_training_stage_hint = $quest_id - 7127;
    } elsif ($quest_id == 7132) {
      $eden_training_stage_hint = $questList->{7132}{active} ? 5 : 11;
    } elsif ($eden_last_quest_id == 7132 && $eden_training_stage_hint == 5) {
      $eden_training_stage_hint = 11;
    }

    if ($map eq 'moc_fild11') {
      if ($quest_id == 7128) {
        if ($eden_phase ne 'equipment_dog') {
          Commands::run('ai manual');
          AI::clear();
          set_eden_phase('equipment_dog');
        }
        eden_talk_at('moc_fild11', 180, 253, 7);
      } elsif ($quest_id == 7129) {
        eden_equipment_hunt(7129, 1009, 'equipment_hunt_condor');
      } elsif ($quest_id == 7130) {
        eden_equipment_hunt(7130, 1107, 'equipment_hunt_wolf');
      } elsif ($quest_id == 7131) {
        eden_equipment_hunt(7131, 1001, 'equipment_hunt_scorpion');
      } else {
        configModify('lockMap', '', 1) if ($config{lockMap} || '') ne '';
        if ($eden_phase ne 'equipment_report_boya') {
          Commands::run('ai manual');
          AI::clear();
          set_eden_phase('equipment_report_boya');
        }
        eden_move('prontera', 124, 76, 3);
      }
      return 1;
    }

    if ($map eq 'moc_para01') {
      configModify('lockMap', '', 1) if ($config{lockMap} || '') ne '';
      if ($eden_training_stage_hint == 11
        || ($quest_id == 7132 && !$questList->{7132}{active})) {
        if ($char->inventory->size() > 96) {
          fail_eden_task('inventory_full');
          return 1;
        }
        set_eden_phase('equipment_reward');
        eden_talk_at('moc_para01', 112, 96, 7);
      } elsif ($quest_id == 7132 || $eden_training_stage_hint == 5) {
        set_eden_phase('equipment_report_boya');
        eden_talk_at('moc_para01', 25, 35, 7);
      } elsif ($quest_id >= 7128 && $quest_id <= 7131) {
        set_eden_phase('equipment_route_field');
        eden_exit_step();
      } else {
        set_eden_phase('equipment_accept');
        eden_talk_at('moc_para01', 25, 35, 7);
      }
      return 1;
    }

    if ($quest_id >= 7128 && $quest_id <= 7131) {
      set_eden_phase('equipment_route_field');
      eden_move('moc_fild11', 180, 253, 7);
      return 1;
    }
  }

  if ($eden_task_id eq 'equipment26' && $member) {
    my $quest_id = eden_equipment_quest_id();
    if ($quest_id == 7138) {
      $eden_training_stage_hint = 13;
    } elsif ($quest_id == 7139) {
      $eden_training_stage_hint = 14;
    } elsif ($quest_id == 7140) {
      $eden_training_stage_hint = 15;
    } elsif ($quest_id == 7141) {
      $eden_training_stage_hint = $questList->{7141}{active} ? 16 : 22;
    } elsif ($eden_last_quest_id == 7141 && $eden_training_stage_hint == 16) {
      $eden_training_stage_hint = 22;
    }

    if ($map eq 'pay_dun00') {
      if ($quest_id == 7139) {
        eden_equipment26_hunt(7139, 1076, 'equipment26_hunt_skeleton');
      } elsif ($quest_id == 7140) {
        eden_equipment26_hunt(7140, 1031, 'equipment26_hunt_poporing');
      } else {
        if ($eden_phase ne 'equipment26_karl') {
          Commands::run('ai manual');
          AI::clear();
          set_eden_phase('equipment26_karl');
        }
        eden_move('pay_arche', 41, 136, 7);
      }
      return 1;
    }

    if ($map eq 'pay_arche') {
      if ($quest_id >= 7138 && $quest_id <= 7140) {
        if ($quest_id >= 7139
          && number_or_zero($char->{hp}) < number_or_zero($char->{hp_max}) * 0.8) {
          if ($eden_phase ne 'equipment26_karl') {
            Commands::run('ai manual');
            AI::clear();
            set_eden_phase('equipment26_karl');
          }
          eden_talk_at('pay_arche', 41, 136, 7);
          return 1;
        }
        if ($quest_id == 7139 || $quest_id == 7140) {
          my $mob_id = $quest_id == 7139 ? 1076 : 1031;
          my $mission = eden_equipment_mission($quest_id, $mob_id);
          if ($mission && number_or_zero($mission->{mob_count})
              < number_or_zero($mission->{mob_goal})) {
            set_eden_phase($quest_id == 7139
              ? 'equipment26_hunt_skeleton' : 'equipment26_hunt_poporing');
            eden_move('pay_dun00', 73, 78, 20);
            return 1;
          }
        }
        if ($eden_phase ne 'equipment26_karl') {
          Commands::run('ai manual') if AI::action() ne 'manual';
          AI::clear();
          set_eden_phase('equipment26_karl');
        }
        eden_talk_at('pay_arche', 41, 136, 7);
      } else {
        set_eden_phase('equipment26_report_boya');
        eden_move('prontera', 124, 76, 3);
      }
      return 1;
    }

    if ($map eq 'moc_para01') {
      configModify('lockMap', '', 1) if ($config{lockMap} || '') ne '';
      if ($eden_training_stage_hint >= 22) {
        if ($char->inventory->size() > 94) {
          fail_eden_task('inventory_full');
          return 1;
        }
        set_eden_phase('equipment26_reward');
        eden_talk_at('moc_para01', 112, 96, 7);
      } elsif ($quest_id == 7141 || $eden_training_stage_hint == 16) {
        set_eden_phase('equipment26_report_boya');
        eden_talk_at('moc_para01', 25, 35, 7);
      } elsif ($quest_id >= 7138 && $quest_id <= 7140) {
        set_eden_phase('equipment26_route_field');
        eden_exit_step();
      } else {
        set_eden_phase('equipment26_accept');
        eden_talk_at('moc_para01', 25, 35, 7);
      }
      return 1;
    }

    if ($quest_id >= 7138 && $quest_id <= 7140) {
      set_eden_phase('equipment26_route_field');
      eden_move('pay_arche', 41, 136, 7);
      return 1;
    }
  }

  if ($eden_task_id eq 'equipment40' && $member) {
    my $quest_id = eden_equipment_quest_id();
    if ($quest_id == 7147) {
      $eden_training_stage_hint = 24;
    } elsif ($quest_id == 7148) {
      $eden_training_stage_hint = 25;
    } elsif ($quest_id == 7149) {
      $eden_training_stage_hint = 26;
    } elsif ($quest_id == 7150) {
      $eden_training_stage_hint = 27;
    } elsif ($quest_id == 7151) {
      $eden_training_stage_hint = $questList->{7151}{active} ? 28 : 37;
    } elsif ($eden_last_quest_id == 7151 && $eden_training_stage_hint == 28) {
      $eden_training_stage_hint = 37;
    }

    if ($map eq 'gef_fild10') {
      if ($quest_id == 7148) {
        eden_equipment40_hunt(7148, 1686, 'equipment40_hunt_baby');
      } elsif ($quest_id == 7149) {
        eden_equipment40_hunt(7149, 1023, 'equipment40_hunt_warrior');
      } elsif ($quest_id == 7150) {
        eden_equipment40_hunt(7150, 1273, 'equipment40_hunt_lady');
      } else {
        set_eden_phase('equipment40_hooksha');
        eden_move('in_orcs01', 38, 175, 7);
      }
      return 1;
    }

    if ($map eq 'in_orcs01') {
      if ($quest_id == 7147) {
        set_eden_phase('equipment40_hooksha');
        eden_talk_at('in_orcs01', 38, 175, 7);
      } elsif ($quest_id >= 7148 && $quest_id <= 7150) {
        my %hunt_stage = (
          7148 => [1686, 'equipment40_hunt_baby'],
          7149 => [1023, 'equipment40_hunt_warrior'],
          7150 => [1273, 'equipment40_hunt_lady']
        );
        my ($mob_id, $phase) = @{ $hunt_stage{$quest_id} };
        my $mission = eden_equipment_mission($quest_id, $mob_id);
        if ($mission
          && number_or_zero($mission->{mob_goal}) > 0
          && number_or_zero($mission->{mob_count}) >= number_or_zero($mission->{mob_goal})) {
          set_eden_phase('equipment40_hooksha');
          eden_talk_at('in_orcs01', 38, 175, 7);
        } else {
          eden_equipment40_hunt($quest_id, $mob_id, $phase);
        }
      } else {
        set_eden_phase('equipment40_report_boya');
        eden_move('prontera', 124, 76, 3);
      }
      return 1;
    }

    if ($map eq 'moc_para01') {
      configModify('lockMap', '', 1) if ($config{lockMap} || '') ne '';
      if ($eden_training_stage_hint >= 37) {
        if ($char->inventory->size() > 94) {
          fail_eden_task('inventory_full');
          return 1;
        }
        set_eden_phase('equipment40_reward');
        eden_talk_at('moc_para01', 112, 96, 7);
      } elsif ($quest_id == 7151 || $eden_training_stage_hint == 28) {
        set_eden_phase('equipment40_report_boya');
        eden_talk_at('moc_para01', 25, 35, 7);
      } elsif ($quest_id >= 7147 && $quest_id <= 7150) {
        set_eden_phase('equipment40_route_field');
        eden_exit_step();
      } else {
        set_eden_phase('equipment40_accept');
        eden_talk_at('moc_para01', 25, 35, 7);
      }
      return 1;
    }

    if ($quest_id >= 7147 && $quest_id <= 7150) {
      set_eden_phase('equipment40_route_field');
      eden_move('in_orcs01', 38, 175, 7);
      return 1;
    }
  }

  if ($map eq 'moc_para01') {
    my $npc = nearby_npc_at('moc_para01', 27, 35, 6);
    if ($npc) {
      set_eden_phase('register_member');
      eden_talk_at('moc_para01', 27, 35, 6);
    } else {
      set_eden_phase('route_secretary');
      eden_move('moc_para01', 27, 35, 2);
    }
    return 1;
  }

  if ($map eq 'prontera') {
    my $npc = nearby_npc_at('prontera', 124, 76, 6);
    if ($npc) {
      set_eden_phase('enter_headquarters');
      eden_talk_at('prontera', 124, 76, 6);
    } else {
      set_eden_phase('route_officer');
      eden_move('prontera', 124, 76, 2);
    }
    return 1;
  }

  set_eden_phase('route_officer');
  eden_move('prontera', 124, 76, 3);
  return 1;
}

sub process_onboarding {
  return 0 if !$char || !$field || !$net || $net->getState() != Network::IN_GAME;
  my $map = $field->baseName;
  if (!$onboarding_active) {
    my $job_id = number_or_zero($char->{jobID});
    my $graduate_resume = $job_id >= 1
      && $job_id <= 6
      && onboarding_map_matches($map, 'iz_ac01');
    return 0 if !$graduate_resume
      && ($job_id != 0 || !is_onboarding_map($map));
    $onboarding_active = 1;
    $onboarding_started_at = time;
    $onboarding_last_action = 0;
    $onboarding_ai_mode = '';
    %onboarding_dialog_completed = ();
    $onboarding_dialog_owned = 0;
    $onboarding_dialog_seen = 0;
    $onboarding_original_auto_talk = $config{autoTalkCont};
    configModify('lockMap', '', 1) if ($config{lockMap} || '') ne '';
    configModify('autoTalkCont', 0, 1) if number_or_zero($config{autoTalkCont}) != 0;
    Commands::run('ai manual');
    $onboarding_ai_mode = 'manual';
    $job_route_key = '';
    $job_resume_pending = 0;
    set_onboarding_phase('starting');
    return 1;
  }

  return 1 if process_onboarding_dialog();
  return 1 if time - $onboarding_started_at < 2.0;

  if (number_or_zero($char->{dead})) {
    set_onboarding_phase('respawning');
    return 1;
  }

  if (number_or_zero($char->{jobID}) != 0) {
    if (onboarding_map_matches($map, 'iz_ac01')) {
      set_onboarding_phase('academy_exit');
      onboarding_talk_at($map, 60, 67, 6, 1);
    } elsif (onboarding_map_matches($map, 'izlude')) {
      finish_onboarding();
    } else {
      finish_onboarding();
    }
    return 1;
  }

  if (onboarding_map_matches($map, 'iz_int')) {
    if (quest_state(21001) == 0) {
      set_onboarding_phase('ship_wounded');
      onboarding_talk_at($map, 56, 32, 6, 1);
    } else {
      set_onboarding_phase('ship_exit');
      onboarding_move($map, 56, 15, 0);
    }
    return 1;
  }

  if (onboarding_map_matches($map, 'int_land')) {
    my $island_quest = quest_state(21008);
    if ($island_quest == 0
      && !$onboarding_dialog_completed{island_captain}
      && inventory_amount(611) == 0) {
      set_onboarding_phase('island_captain');
      onboarding_talk_at($map, 78, 103, 6, 1);
    } elsif (quest_state(7471) == 0
      && !$onboarding_dialog_completed{island_lumin}) {
      set_onboarding_phase('island_lumin');
      onboarding_talk_at($map, 73, 100, 6, 1);
    } elsif ($island_quest == 1 && inventory_amount(6008) < 2) {
      set_onboarding_phase('island_lumber');
      set_onboarding_ai('auto');
    } elsif ($island_quest == 1) {
      set_onboarding_phase('island_sailor');
      onboarding_talk_at($map, 58, 69, 6, 1);
    } else {
      set_onboarding_phase('sail_izlude');
      onboarding_move($map, 49, 57, 0);
    }
    return 1;
  }

  if (onboarding_map_matches($map, 'izlude')) {
    if (quest_state(7472) == 0
      && !$onboarding_dialog_completed{izlude_captain}) {
      set_onboarding_phase('izlude_captain');
      onboarding_talk_at($map, 198, 213, 6, 1);
    } elsif (quest_state(7473) == 0
      && !$onboarding_dialog_completed{izlude_hun_intro}
      && !$onboarding_dialog_completed{izlude_hun_finish}) {
      set_onboarding_phase('izlude_hun_intro');
      onboarding_talk_at($map, 122, 207, 5, 1);
    } elsif (quest_state(7473) == 1 && inventory_amount(531) > 0) {
      set_onboarding_phase('izlude_hun_drink');
      if (onboarding_action_ready(0.7) && $char->inventory->isReady()) {
        my $juice = $char->inventory->getByNameID(531);
        $juice->use if $juice;
        $onboarding_last_action = time;
      }
    } elsif (quest_state(7473) == 1
      && !$onboarding_dialog_completed{izlude_hun_finish}) {
      set_onboarding_phase('izlude_hun_finish');
      onboarding_talk_at($map, 122, 207, 5, 1);
    } else {
      set_onboarding_phase('academy_route');
      my $academy = $map =~ /_([a-d])$/ ? "iz_ac01_$1" : 'iz_ac01';
      onboarding_move($academy, 100, 39, 5);
    }
    return 1;
  }

  if (onboarding_map_matches($map, 'iz_ac01')) {
    if (quest_state(4269) != 2
      && inventory_amount(18730) == 0
      && !$onboarding_dialog_completed{academy_registration}) {
      set_onboarding_phase('academy_registration');
      onboarding_talk_at($map, 100, 39, 6, 1);
    } elsif (number_or_zero($char->{lv_job}) < 10
      && quest_state(2293) == 0
      && !$onboarding_dialog_completed{academy_pet_intro}) {
      set_onboarding_phase('academy_pet_intro');
      onboarding_talk_at($map, 45, 80, 6, 1);
    } elsif (number_or_zero($char->{lv_job}) < 10) {
      set_onboarding_phase('academy_training_route');
      onboarding_move('new_1-3', 95, 171, 5);
    } elsif (number_or_zero($char->{skills}{NV_BASIC}{lv}) < 9) {
      set_onboarding_phase('academy_basic_skill');
      if (number_or_zero($char->{points_skill}) > 0
        && number_or_zero($char->{skills}{NV_BASIC}{up})
        && onboarding_action_ready(0.5)) {
        $messageSender->sendAddSkillPoint(1);
        $onboarding_last_action = time;
      }
    } else {
      set_onboarding_phase('academy_graduation');
      onboarding_talk_at($map, 60, 67, 6, 1);
    }
    return 1;
  }

  if ($map eq 'new_1-3') {
    my $hp = number_or_zero($char->{hp});
    my $hp_max = number_or_zero($char->{hp_max});
    if ($hp_max > 0
      && $hp * 100 < $hp_max * 60
      && inventory_amount(569) > 0
      && onboarding_action_ready(0.7)
      && $char->inventory->isReady()) {
      set_onboarding_phase('academy_training_heal');
      my $potion = $char->inventory->getByNameID(569);
      $potion->use if $potion;
      $onboarding_last_action = time;
    } elsif (number_or_zero($char->{skills}{NV_BASIC}{lv}) < 9
      && number_or_zero($char->{points_skill}) > 0
      && number_or_zero($char->{skills}{NV_BASIC}{up})
      && onboarding_action_ready(0.5)) {
      set_onboarding_phase('academy_basic_skill');
      $messageSender->sendAddSkillPoint(1);
      $onboarding_last_action = time;
    } elsif (number_or_zero($char->{lv_job}) < 10) {
      set_onboarding_phase('academy_training');
      set_onboarding_ai('auto');
    } else {
      if ($onboarding_phase ne 'academy_return') {
        set_onboarding_phase('academy_return');
        set_onboarding_ai('manual');
        AI::clear();
        $onboarding_last_action = 0;
      }
      onboarding_move('iz_ac01', 49, 73, 5);
    }
    return 1;
  }

  if ($map =~ /^(?:prt_fild08|moc_fild11|pay_dun00)$/
    && number_or_zero($char->{jobID}) == 0) {
    my ($training_map, $training_x, $training_y) = @{ job_resume_target() };
    if ($map ne $training_map && number_or_zero($char->{lv}) < 45) {
      set_onboarding_phase('supernovice_relocating');
      set_onboarding_ai('manual');
      onboarding_move($training_map, $training_x, $training_y, 10);
    } else {
      set_onboarding_phase(number_or_zero($char->{lv}) < 45
        ? 'supernovice_training' : 'supernovice_ready');
      configModify('lockMap', $training_map, 1)
        if ($config{lockMap} || '') ne $training_map;
      set_onboarding_ai('auto');
    }
    return 1;
  }

  return 0;
}

sub eden_equipment40_hunt {
  my ($quest_id, $mob_id, $phase) = @_;
  my $mission = eden_equipment_mission($quest_id, $mob_id);
  if (!$mission || number_or_zero($mission->{mob_goal}) < 1) {
    if (!$eden_target_missing_since) {
      $eden_target_missing_since = time;
      set_eden_phase('equipment_sync_target');
    } elsif (time - $eden_target_missing_since >= 15.0) {
      fail_eden_task('target_unresolved');
    }
    return 1;
  }
  $eden_target_missing_since = 0;
  if (number_or_zero($mission->{mob_count}) >= number_or_zero($mission->{mob_goal})) {
    my $entering_report = $eden_phase ne 'equipment40_hooksha';
    if ($entering_report) {
      configModify('lockMap', '', 1) if ($config{lockMap} || '') ne '';
      Commands::run('ai manual') if AI::action() ne 'manual';
      AI::clear();
      set_eden_phase('equipment40_hooksha');
    }
    eden_move('in_orcs01', 38, 175, 7);
    return 1;
  }
  my $entering_hunt = $eden_phase ne $phase;
  if ($entering_hunt) {
    AI::clear();
    Commands::run('ai manual');
  }
  set_eden_phase($phase);
  configModify('teleportAuto_idle', 1, 1)
    if number_or_zero($config{teleportAuto_idle}) != 1;
  configModify('lockMap', 'gef_fild10', 1)
    if ($config{lockMap} || '') ne 'gef_fild10';
  Commands::run('ai auto')
    if $entering_hunt || AI::action() eq 'manual' || AI::isIdle();
  return 1;
}

sub process_expanded_onboarding_repair {
  return if !$field || !$char || !$char->inventory->isReady();
  my $job_id = number_or_zero($char->{jobID});
  my ($minimum_level, $weapon_id, $ammo_id);
  if ($job_id == 24) {
    ($minimum_level, $weapon_id, $ammo_id) = (10, 13101, 13200);
  } elsif ($job_id == 25) {
    ($minimum_level, $weapon_id, $ammo_id) = (12, 13010, 13250);
  } else {
    return;
  }
  my $weapon = $char->inventory->getByNameID($weapon_id);
  my $ammo = $char->inventory->getByNameID($ammo_id);
  return if !$weapon || !$ammo;
  return if number_or_zero($char->{lv}) >= $minimum_level
    && $weapon->{equipped}
    && $ammo->{equipped};
  return if $expanded_repair_attempts >= 4 || time - $last_expanded_repair < 3;
  $messageSender->sendChat('@terminal_expanded_repair');
  $expanded_repair_attempts++;
  $last_expanded_repair = time;
}

sub process_dialog_cancel {
  return if !$dialog_cancel_until;
  if (!$talk{ID}) {
    $dialog_cancel_until = 0;
    $dialog_cancel_started_at = 0;
    return;
  }
  $dialog_cancel_started_at = time if !$dialog_cancel_started_at;
  if (time - $dialog_cancel_started_at >= 15.0) {
    $dialog_cancel_until = 0;
    $dialog_cancel_started_at = 0;
    fail_job_resume('dialog_timeout') if $job_resume_pending;
    return;
  }
  $dialog_cancel_until = time + 3 if time > $dialog_cancel_until;
  return if time - $last_dialog_cancel < 0.35;
  $messageSender->sendTalkCancel($talk{ID});
  $last_dialog_cancel = time;
}

sub fail_job_resume {
  my ($reason) = @_;
  AI::clear();
  configModify('teleportAuto_idle', 1, 1)
    if number_or_zero($config{teleportAuto_idle}) != 1;
  Commands::run('ai auto');
  reset_eden_equip_state();
  $job_resume_pending = 0;
  $job_resume_after = 0;
  $job_resume_started_at = 0;
  $job_resume_dialog_started_at = 0;
  $job_resume_recovery_attempts = 0;
  $eden_return_kafra_dialog_owned = 0;
  $eden_return_kafra_dialog_seen = 0;
  $eden_return_kafra_dialog_started_at = 0;
  $eden_return_kafra_select_step = 0;
  $eden_return_kafra_choice = 0;
  $eden_return_kafra_attempts = 0;
  $eden_error = $reason if $eden_completed;
  append_task_event(
    'error',
    '返回掛機地圖已停止',
    "回程防護已停止重試：$reason。角色已恢復目前地圖的自動操作。",
    $field ? $field->baseName : '',
    join('|', 'job_resume_failed', $reason, int(time))
  );
}

sub eden_exit_step {
  return if !AI::isIdle() || !eden_action_ready(1.5);
  Commands::run('move moc_para01 30 10 0');
  $eden_last_action = time;
}

sub eden_return_kafra_destination {
  my ($map) = @_;
  return 1 if $map eq 'prt_fild05';
  return 2 if $map eq 'prt_fild07';
  return 3 if $map eq 'prt_fild04';
  return 4 if $map =~ /^pay_/;
  return 5 if $map =~ /^(?:moc_|iz_)/;
  return 0;
}

sub process_eden_return_kafra_dialog {
  return 0 if !$eden_return_kafra_dialog_owned;
  if (!$talk{ID}) {
    if ($eden_return_kafra_dialog_seen) {
      $eden_return_kafra_dialog_owned = 0;
      $eden_return_kafra_dialog_seen = 0;
      $eden_return_kafra_dialog_started_at = 0;
      $eden_return_kafra_select_step = 0;
      $eden_return_kafra_choice = 0;
      return 0;
    }
    if (time - $eden_return_kafra_dialog_started_at >= 15.0) {
      $eden_return_kafra_dialog_owned = 0;
      $eden_return_kafra_dialog_started_at = 0;
      $eden_return_kafra_attempts++;
      return 0;
    }
    return 1;
  }
  $eden_return_kafra_dialog_seen = 1;
  return 1 if !eden_action_ready(0.35);
  my $stage = $ai_v{'npc_talk'}{'talk'} || '';
  if ($stage eq 'next') {
    $messageSender->sendTalkContinue($talk{ID});
  } elsif ($stage eq 'select' && $talk{responses}) {
    my $choice = $eden_return_kafra_select_step == 0
      ? $eden_return_kafra_choice : 1;
    $messageSender->sendTalkResponse($talk{ID}, $choice);
    $eden_return_kafra_select_step++;
  } elsif ($stage eq 'close') {
    $messageSender->sendTalkCancel($talk{ID});
    $eden_return_kafra_dialog_owned = 0;
    $eden_return_kafra_dialog_seen = 0;
    $eden_return_kafra_dialog_started_at = 0;
    $eden_return_kafra_select_step = 0;
    $eden_return_kafra_choice = 0;
    $eden_return_kafra_attempts++;
  } else {
    return 1;
  }
  $eden_last_action = time;
  return 1;
}

sub eden_return_to_hunt_step {
  return if !AI::isIdle() || !eden_action_ready(1.5);
  my ($target_map) = @{ job_resume_target() };
  my $choice = eden_return_kafra_destination($target_map);
  if (number_or_zero($char->{lv}) <= 40 && $choice) {
    if ($eden_return_kafra_attempts >= 2) {
      fail_job_resume('eden_kafra_failed');
      return;
    }
    my $npc = nearby_npc_at('moc_para01', 35, 23, 5);
    if (!$npc) {
      Commands::run('move moc_para01 35 23 5');
      $eden_last_action = time;
      return;
    }
    $eden_return_kafra_dialog_owned = 1;
    $eden_return_kafra_dialog_seen = 0;
    $eden_return_kafra_dialog_started_at = time;
    $eden_return_kafra_select_step = 0;
    $eden_return_kafra_choice = $choice;
    $messageSender->sendTalk($npc->{ID});
    append_task_event(
      'action',
      '使用伊甸園卡普拉回程',
      '伊甸園總部禁止使用蝴蝶翅膀，正在使用館內免費傳送服務。',
      $target_map,
      join('|', 'eden_return_kafra', $target_map, $eden_return_kafra_attempts + 1)
    );
    $eden_last_action = time;
    return;
  }
  Commands::run('move moc_para01 30 10 0');
  $eden_last_action = time;
}

sub process_job_resume {
  return if !$job_resume_pending || !$field || !$char;
  return if time < $job_resume_after;
  return if !$char->inventory->isReady();
  $job_resume_started_at = time if !$job_resume_started_at;
  if (time - $job_resume_started_at >= 600.0) {
    fail_job_resume('route_timeout');
    return;
  }
  return if process_eden_return_kafra_dialog();
  if ($talk{ID}) {
    $job_resume_dialog_started_at = time if !$job_resume_dialog_started_at;
    if (($ai_v{'npc_talk'}{'talk'} || '') eq 'close'
      || time - $job_resume_dialog_started_at >= 15.0) {
      $dialog_cancel_started_at = time if !$dialog_cancel_started_at;
      $dialog_cancel_until = time + 3 if $dialog_cancel_until < time;
    }
    return;
  }
  $job_resume_dialog_started_at = 0;
  return if process_eden_supply();
  if ($job_resume_pending == 1) {
    Commands::run('ai manual');
    if ($eden_completed
      && ($eden_task_id eq 'equipment12' || $eden_task_id eq 'equipment26'
        || $eden_task_id eq 'equipment40')) {
      return if !equip_eden_rewards();
    }
    if ($char->{sitting}) {
      Commands::run('stand');
      $job_resume_pending = 2;
      return;
    }
    $job_resume_pending = 2;
  }
  if ($job_resume_pending == 2) {
    return if $char->{sitting};
    if ($field->baseName eq 'moc_para01') {
      eden_return_to_hunt_step();
    } else {
      my ($map, $x, $y) = @{ job_resume_target() };
      Commands::run("move $map $x $y 10");
    }
    $last_job_resume_retry = time;
    $job_resume_pending = 3;
    return;
  }
  if ($job_resume_pending == 3) {
    my ($map, $x, $y) = @{ job_resume_target() };
    if ($field->baseName eq $map) {
      configModify('lockMap', $map, 1);
      configModify('teleportAuto_idle', 1, 1)
        if number_or_zero($config{teleportAuto_idle}) != 1;
      if ($eden_completed && defined($eden_original_auto_talk)) {
        configModify('autoTalkCont', $eden_original_auto_talk, 1);
      }
      Commands::run('ai auto');
      $job_resume_pending = 0;
      $job_resume_started_at = 0;
      $job_resume_dialog_started_at = 0;
      $job_resume_recovery_attempts = 0;
      $eden_return_kafra_dialog_owned = 0;
      $eden_return_kafra_dialog_seen = 0;
      $eden_return_kafra_dialog_started_at = 0;
      $eden_return_kafra_select_step = 0;
      $eden_return_kafra_choice = 0;
      $eden_return_kafra_attempts = 0;
      set_onboarding_phase('awaiting_map') if $onboarding_completed;
      set_eden_phase('complete') if $eden_completed && $eden_phase eq 'returning_hunt';
      set_eden_phase('equipment_complete')
        if $eden_completed && $eden_phase eq 'equipment_returning_hunt';
      return;
    }
    if (time - $last_position_changed_at >= 10.0
      && time - $last_job_resume_retry >= 8.0) {
      if ($job_resume_recovery_attempts >= 4) {
        fail_job_resume('route_stuck');
        return;
      }
      append_task_event(
        'recovery',
        '重新同步移動狀態',
        '返回掛機地圖時偵測到角色停滯，正在清除舊路線並重新計算。',
        $map,
        join('|', 'job_resume_retry', $field->baseName,
          $job_resume_recovery_attempts + 1, int(time))
      );
      AI::clear();
      if ($field->baseName eq 'moc_para01') {
        eden_return_to_hunt_step();
      } else {
        Commands::run("move $map $x $y 10");
      }
      $job_resume_recovery_attempts++;
      $eden_exit_recovery_attempted++;
      $eden_last_action = time;
      $last_job_resume_retry = time;
      return;
    }
    if (time - $last_job_resume_retry >= 8.0) {
      if ($field->baseName eq 'moc_para01') {
        eden_return_to_hunt_step();
      } else {
        return if !AI::isIdle();
        my ($map, $x, $y) = @{ job_resume_target() };
        Commands::run("move $map $x $y 10");
      }
      $last_job_resume_retry = time;
    }
  }
}

sub process_job_death {
  return if !$char || !$char->{dead};
  return if !$job_route_key && !$job_resume_pending && !$onboarding_active && !$eden_active;
  return if time - $last_job_respawn < 1.5;
  Commands::run('respawn');
  $last_job_respawn = time;
}

sub process_job_route_retry {
  return if !$job_route_key || !$field || !$char || $talk{ID};
  return if $char->{dead};
  return if nearby_job_npc($job_route_key);
  return if !AI::isIdle() || time - $last_job_route_retry < 1.5;
  my ($map, $x, $y) = @{ job_route_target($job_route_key) };
  my $distance = job_route_distance($job_route_key);
  Commands::run("move $map $x $y $distance");
  $last_job_route_retry = time;
}

sub append_social_event {
  my ($type, $sender, $message, $channel, $target) = @_;
  $channel ||= 'public';
  my $path = $ENV{RO_SOCIAL_LOG};
  return if !$path;
  if (open(my $file, '>>:encoding(UTF-8)', $path)) {
    print $file '{"at":' . int(time * 1000)
      . ',"type":' . json_string($type)
      . ',"channel":' . json_string($channel)
      . ',"sender":' . json_string($sender)
      . ',"message":' . json_string($message)
      . ',"target":' . json_string($target || '')
      . ',"map":' . json_string($field ? $field->baseName : '')
      . "}\n";
    close($file);
  }
}

sub record_public_chat {
  my (undef, $args) = @_;
  append_social_event(
    'chat',
    defined($args->{pubMsgUser}) && length($args->{pubMsgUser}) ? $args->{pubMsgUser} : '未知角色',
    defined($args->{pubMsg}) ? $args->{pubMsg} : ''
  );
}

sub record_self_chat {
  my (undef, $args) = @_;
  return if !defined($args->{user}) || !defined($args->{msg});
  append_social_event('chat', $args->{user}, $args->{msg}, 'public');
}

sub record_private_chat {
  my (undef, $args) = @_;
  my $sender = $args->{privMsgUser} || $args->{MsgUser} || '未知角色';
  my $message = defined($args->{privMsg}) ? $args->{privMsg} : ($args->{Msg} || '');
  append_social_event('chat', $sender, $message, 'private', $char ? $char->{name} : '');
}

sub record_sent_private_chat {
  my (undef, $args) = @_;
  return if ($args->{to} || '') =~ /^#/;
  append_social_event('chat', $char->{name}, $args->{msg} || '', 'private', $args->{to} || '');
}

sub record_party_chat {
  my (undef, $args) = @_;
  append_social_event('chat', $args->{MsgUser} || '未知角色', $args->{Msg} || '', 'party');
}

sub record_guild_chat {
  my (undef, $args) = @_;
  append_social_event('chat', $args->{MsgUser} || '未知角色', $args->{Msg} || '', 'guild');
}

sub record_clan_chat {
  my (undef, $args) = @_;
  append_social_event('chat', $args->{MsgUser} || '未知角色', $args->{Msg} || '', 'clan');
}

sub record_battleground_chat {
  my (undef, $args) = @_;
  append_social_event('chat', $args->{name} || '未知角色', $args->{message} || '', 'battleground');
}

sub record_system_chat {
  my (undef, $args) = @_;
  my $message = $args->{Msg} || '';
  my %aliases = (Global => 'global', Map => 'map', Trade => 'trade', Support => 'support', Ally => 'ally');
  if ($message =~ /^\[([^\]]+)\]\s+([^:]+?)\s*:\s*(.*)$/ && $aliases{$1}) {
    append_social_event('chat', $2, $3, $aliases{$1});
  } else {
    append_social_event('system', '系統', $message, 'system');
  }
}

sub record_channel_chat {
  my (undef, $args) = @_;
  my $message = bytesToString($args->{message} || '');
  my %aliases = (Global => 'global', Map => 'map', Trade => 'trade', Support => 'support', Ally => 'ally');
  return if $message !~ /^\[([^\]]+)\]\s+(.+?)\s*:\s*(.*)$/ || !$aliases{$1};
  my ($alias, $sender, $text) = ($1, $2, $3);
  $sender =~ s/\s+\([^)]*\)$//;
  append_social_event('chat', $sender, $text, $aliases{$alias});
}

sub record_emotion {
  my (undef, $args) = @_;
  my $sender;
  if ($char && defined($args->{ID}) && $args->{ID} eq $accountID) {
    $sender = $char->{name};
  } elsif ($playersList && defined($args->{ID})) {
    my $player = $playersList->getByID($args->{ID});
    $sender = $player->name if $player;
  }
  return if !defined($sender);
  append_social_event('emotion', $sender, defined($args->{emotion}) ? $args->{emotion} : '');
}

sub record_social_failure {
  my (undef, $args) = @_;
  return if !$char || number_or_zero($args->{skillID}) != 1 || number_or_zero($args->{btype}) != 1;
  append_social_event('error', $char->{name}, '需要基本技能 Lv.2 才能使用表情');
}

sub process_commands {
  my $command_dir = $ENV{RO_COMMAND_DIR};
  return if !$command_dir || !-d $command_dir || !$char;
  my $now = time;
  my $check_interval = web_command_interval();
  return if $now - $last_command_check < $check_interval;
  $last_command_check = $now;
  opendir(my $dir, $command_dir) or return;
  my @entries = readdir($dir);
  closedir($dir);
  sync_web_presence_marker(\@entries);
  my @files = sort grep { /^[a-f0-9-]+\.cmd$/ && -f File::Spec->catfile($command_dir, $_) } @entries;
  foreach my $file (@files) {
    my $path = File::Spec->catfile($command_dir, $file);
    open(my $input, '<:encoding(UTF-8)', $path) or next;
    my $action = <$input> // '';
    my $argument = <$input> // '';
    close($input);
    chomp($action, $argument);
    my $ok = 0;
    my $defer = 0;
    my $message = '無效指令';
    if ($action eq 'social_public') {
      if (!$net || $net->getState() != Network::IN_GAME) {
        $message = '角色目前不在線上';
      } elsif (!length($argument) || length($argument) > 80 || $argument =~ /^[@\/]/ || $argument =~ /[\x{00}-\x{1F}\x{7F}]/) {
        $message = '訊息格式不符';
      } else {
        $messageSender->sendChat($argument);
        $ok = 1;
        $message = '已送出一般頻道訊息';
      }
    } elsif ($action eq 'social_private') {
      my ($target, $text) = split(/\t/, $argument, 2);
      if (!$net || $net->getState() != Network::IN_GAME) {
        $message = '角色目前不在線上';
      } elsif (!$target || !$text) {
        $message = '密語格式不符';
      } else {
        Misc::sendMessage($messageSender, 'pm', $text, $target);
        $ok = 1;
        $message = '已送出密語';
      }
    } elsif ($action eq 'social_party') {
      if (!$char->{party}{joined}) {
        $message = '目前沒有隊伍';
      } else {
        $messageSender->sendPartyChat($argument);
        $ok = 1;
        $message = '已送出隊伍頻道訊息';
      }
    } elsif ($action eq 'social_guild') {
      if (!$char->{guild} || !$char->{guild}{name}) {
        $message = '目前沒有公會';
      } else {
        $messageSender->sendGuildChat($argument);
        $ok = 1;
        $message = '已送出公會頻道訊息';
      }
    } elsif ($action eq 'social_clan') {
      if (!$clan{clan_name}) {
        $message = '目前沒有家族';
      } else {
        $messageSender->sendClanChat($argument);
        $ok = 1;
        $message = '已送出家族頻道訊息';
      }
    } elsif ($action eq 'social_battleground') {
      $messageSender->sendBattlegroundChat($argument);
      $ok = 1;
      $message = '已送出戰場頻道訊息';
    } elsif ($action =~ /^social_(map|global|trade|support|ally)$/) {
      my $channel = '#' . $1;
      if ($1 eq 'ally' && (!$char->{guild} || !$char->{guild}{name})) {
        $message = '目前沒有公會同盟';
      } else {
        $messageSender->sendPrivateMsg($channel, $argument);
        $ok = 1;
        $message = '已送出頻道訊息';
      }
    } elsif ($action eq 'social_emotion') {
      my %allowed = map { $_ => 1 } (0, 1, 2, 3, 4, 5, 7, 9, 10, 12, 14, 15, 16, 17, 20, 21, 23, 26, 28, 29, 30, 33, 36, 45, 46);
      if (!$net || $net->getState() != Network::IN_GAME) {
        $message = '角色目前不在線上';
      } elsif ($argument !~ /^\d+$/ || !$allowed{0 + $argument}) {
        $message = '無效的表情';
      } else {
        $messageSender->sendEmotion(0 + $argument);
        $ok = 1;
        $message = '已送出 RO 表情';
      }
    } elsif ($action eq 'quest_runtime_apply') {
      # The command file is already decoded by the UTF-8 file handle.
      my $command = eval { from_json($argument) };
      my ($accepted, $reason) = quest_runtime_accept_command($command);
      $ok = $accepted;
      $message = $reason;
    } elsif ($action eq 'quest_server_command') {
      my $command = eval { from_json($argument) };
      if (quest_runtime_execute_server_command($command)) {
        if (grep { ($_ || '') eq 'commit' } @{ $command->{arguments} || [] }) {
          quest_runtime_restore_hold_settings();
          quest_runtime_restore_background_automation();
        }
        $ok = 1;
        $message = '已送出任務伺服器驗證';
      } else {
        $message = '任務伺服器指令格式錯誤';
      }
    } elsif ($action eq 'grind_hub_transition') {
      invalidate_grind_target_cache();
      my ($accepted, $reason) = accept_grind_hub_transition($argument);
      $ok = $accepted;
      $message = $reason;
    } elsif ($action eq 'supply_cycle_reload' && $argument eq '1') {
      invalidate_grind_target_cache();
      Commands::run('reload config');
      Commands::run('reload pickupitems');
      Commands::run('reload items_control');
      $ok = 1;
      $message = '回城補給設定已套用';
    } elsif ($action eq 'skill' && $argument =~ /^\d+$/) {
      my ($handle) = grep {
        number_or_zero($char->{skills}{$_}{ID}) == number_or_zero($argument)
      } keys %{ $char->{skills} };
      my $skill = $handle ? $char->{skills}{$handle} : undef;
      if (!$net || $net->getState() != Network::IN_GAME) {
        $defer = 1;
        $message = '等待角色進入遊戲';
      } elsif (!keys %{ $char->{skills} }) {
        $defer = 1;
        $message = '等待技能資料同步';
      } elsif (!$skill || !number_or_zero($skill->{up}) || number_or_zero($char->{points_skill}) < 1) {
        $message = '此技能目前無法提升';
      } else {
        $messageSender->sendAddSkillPoint(number_or_zero($argument));
        $ok = 1;
        $message = '已送出技能配點';
      }
    } elsif ($action eq 'skill_auto_attack') {
      if ($argument eq 'off') {
        clear_skill_automation_slot('attackSkillSlot_0');
        $ok = 1;
        $message = '已關閉自動攻擊技能';
      } elsif ($argument =~ /^([A-Z0-9_]+),(\d+),(\d+),([01]),(\d+),([A-Za-z0-9_+]*),(\d+),(\d+)$/) {
        my ($handle, $requested_level, $minimum_sp, $self_target,
          $zeny_cost, $weapon_types, $ammo_id, $ammo_amount) =
          ($1, $2, $3, $4, $5, $6, $7, $8);
        my $learned = $char->{skills}{$handle};
        my $skill = Skill->new(auto => $handle);
        my $target_type = $skill ? $skill->getTargetType() : undef;
        my $target_valid = $self_target
          ? defined($target_type) && $target_type == Skill::TARGET_SELF()
          : defined($target_type) && $target_type == Skill::TARGET_ENEMY();
        my @required_weapon_types = grep { length($_) } split(/\+/, $weapon_types);
        my $weapon_ok = @required_weapon_types ? 0 : 1;
        if (@required_weapon_types && $char->inventory->isReady()) {
          foreach my $item (@{ $char->inventory }) {
            next if !$item->{equipped};
            my $entry = $itemHandType_lut{$item->{nameID}};
            next if !$entry || !defined($entry->{type});
            if (grep { $_ eq $entry->{type} } @required_weapon_types) {
              $weapon_ok = 1;
              last;
            }
          }
        }
        my $ammo = $ammo_id && $char->inventory->isReady()
          ? $char->inventory->getByNameID($ammo_id) : undef;
        my $ammo_ok = !$ammo_id || ($ammo && $ammo->{equipped}
          && number_or_zero($ammo->{amount}) >= $ammo_amount);
        if (!$learned || number_or_zero($learned->{lv}) < 1 || !$target_valid
          || $minimum_sp > 95 || number_or_zero($char->{zeny}) < $zeny_cost
          || !$weapon_ok || !$ammo_ok) {
          $message = '自動攻擊技能條件不符';
        } else {
          my $level = $requested_level > number_or_zero($learned->{lv})
            ? number_or_zero($learned->{lv}) : $requested_level;
          my $range = number_or_zero($skill->getRange());
          $range = 1 if $range < 1;
          $range = 20 if $range > 20;
          configModify('attackSkillSlot_0', $handle, 1);
          configModify('attackSkillSlot_0_lvl', $level, 1);
          configModify('attackSkillSlot_0_dist', $self_target ? 1 : $range, 1);
          configModify('attackSkillSlot_0_maxDist', $self_target ? 1 : $range, 1);
          configModify('attackSkillSlot_0_isSelfSkill', $self_target, 1);
          configModify('attackSkillSlot_0_sp', $minimum_sp . '..100%', 1);
          configModify('attackSkillSlot_0_zeny',
            $zeny_cost ? '>= ' . $zeny_cost : undef, 1);
          my $weapon_condition = join(', ', @required_weapon_types);
          configModify('attackSkillSlot_0_whenEquip_Right_Hand_Type',
            $weapon_condition || undef, 1);
          configModify('attackSkillSlot_0_inInventoryID',
            $ammo_id ? $ammo_id . ' >= ' . $ammo_amount : undef, 1);
          configModify('attackSkillSlot_0_disabled', 0, 1);
          Commands::run('stand') if $char->{sitting};
          $ok = 1;
          $message = '已啟用自動攻擊技能';
        }
      }
    } elsif ($action eq 'skill_auto_self') {
      if ($argument eq 'off') {
        clear_skill_automation_slot('useSelf_skill_0');
        if ($config{'useSelf_skill_1'}) {
          configModify('useSelf_skill_0', $config{'useSelf_skill_1'}, 1);
          configModify('useSelf_skill_0_disabled', 1, 1);
        }
        $ok = 1;
        $message = '已關閉自動恢復技能';
      } elsif ($argument =~ /^([A-Z0-9_]+),(\d+),(\d+),(\d+)$/) {
        my ($handle, $requested_level, $minimum_sp, $hp_below) = ($1, $2, $3, $4);
        my $learned = $char->{skills}{$handle};
        my $skill = Skill->new(auto => $handle);
        my $target_type = $skill ? $skill->getTargetType() : undef;
        my $target_valid = defined($target_type)
          && ($target_type == Skill::TARGET_SELF() || $target_type == Skill::TARGET_ACTORS());
        if (!$learned || number_or_zero($learned->{lv}) < 1 || !$target_valid
          || $minimum_sp > 95 || $hp_below < 5 || $hp_below > 95) {
          $message = '自動恢復技能條件不符';
        } else {
          my $level = $requested_level > number_or_zero($learned->{lv})
            ? number_or_zero($learned->{lv}) : $requested_level;
          configModify('useSelf_skill_0', $handle, 1);
          configModify('useSelf_skill_0_lvl', $level, 1);
          configModify('useSelf_skill_0_sp', $minimum_sp . '..100%', 1);
          configModify('useSelf_skill_0_hp', '0..' . $hp_below . '%', 1);
          configModify('useSelf_skill_0_timeout', 1, 1);
          configModify('useSelf_skill_0_disabled', 0, 1);
          $ok = 1;
          $message = '已啟用自動恢復技能';
        }
      }
    } elsif ($action eq 'skill_auto_buff') {
      if ($argument eq 'off') {
        clear_skill_automation_slot('useSelf_skill_1');
        clear_skill_automation_slot('useSelf_skill_0')
          if number_or_zero($config{'useSelf_skill_0_disabled'});
        $ok = 1;
        $message = '已關閉自動輔助技能';
      } elsif ($argument =~ /^([A-Z0-9_]+),(\d+),(\d+),(EFST_[A-Z0-9_]+)$/) {
        my ($handle, $requested_level, $minimum_sp, $status) = ($1, $2, $3, $4);
        my %allowed_status = (
          SM_ENDURE => 'EFST_ENDURE',
          AL_ANGELUS => 'EFST_ANGELUS',
          AC_CONCENTRATION => 'EFST_CONCENTRATION',
          MC_LOUD => 'EFST_SHOUT'
        );
        my $learned = $char->{skills}{$handle};
        my $skill = Skill->new(auto => $handle);
        my $target_type = $skill ? $skill->getTargetType() : undef;
        my $target_valid = defined($target_type)
          && $target_type == Skill::TARGET_SELF();
        if (!$learned || number_or_zero($learned->{lv}) < 1) {
          $message = '角色尚未習得自動輔助技能';
        } elsif (!$target_valid) {
          $message = '輔助技能目標類型不符';
        } elsif (!$allowed_status{$handle} || $allowed_status{$handle} ne $status) {
          $message = '輔助技能狀態來源不符';
        } elsif ($minimum_sp > 95) {
          $message = '輔助技能最低 SP 不符';
        } else {
          my $level = $requested_level > number_or_zero($learned->{lv})
            ? number_or_zero($learned->{lv}) : $requested_level;
          if (!$config{'useSelf_skill_0'}) {
            configModify('useSelf_skill_0', $handle, 1);
            configModify('useSelf_skill_0_disabled', 1, 1);
          }
          configModify('useSelf_skill_1', $handle, 1);
          configModify('useSelf_skill_1_lvl', $level, 1);
          configModify('useSelf_skill_1_sp', $minimum_sp . '..100%', 1);
          configModify('useSelf_skill_1_whenStatusInactive', $status, 1);
          configModify('useSelf_skill_1_notWhileSitting', 1, 1);
          configModify('useSelf_skill_1_timeout', 2, 1);
          configModify('useSelf_skill_1_disabled', 0, 1);
          $ok = 1;
          $message = '已啟用自動輔助技能';
        }
      }
    } elsif ($action eq 'eden_join' && $argument eq '1') {
      if (!is_eden_eligible_job($char->{jobID})) {
        $message = '請先完成一轉，再加入伊甸園';
      } elsif (inventory_amount(6219) > 0 || inventory_amount(22508) > 0) {
        $message = '角色已經是伊甸園成員';
      } elsif ($onboarding_active || $eden_active) {
        $message = 'command_rejected';
      } else {
        $messageSender->sendTalkCancel($talk{ID}) if $talk{ID};
        Commands::run('ai manual');
        AI::clear();
        configModify('lockMap', '', 1) if ($config{lockMap} || '') ne '';
        $eden_original_auto_talk = $config{autoTalkCont};
        configModify('autoTalkCont', 0, 1) if number_or_zero($config{autoTalkCont}) != 0;
        $eden_active = 1;
        $eden_completed = 0;
        $eden_task_id = 'member';
        $eden_error = '';
        $eden_phase = '';
        $eden_started_at = time;
        $eden_last_action = 0;
  $eden_dialog_owned = 0;
  $eden_dialog_seen = 0;
  $eden_reward_dialog_quiet_since = 0;
  reset_eden_equip_state();
  $eden_dialog_phase = '';
        $eden_select_step = 0;
        $eden_text_step = 0;
        $eden_return_started_at = 0;
        $eden_exit_recovery_attempted = 0;
        $eden_training_stage_hint = 0;
        $eden_last_quest_id = 0;
        $eden_target_missing_since = 0;
        $eden_route_stuck_count = 0;
        $eden_npc_failures = 0;
        $eden_supply_active = 0;
        $eden_supply_started_at = 0;
        $job_resume_pending = 0;
        $job_route_key = '';
        set_eden_phase('route_officer');
        $ok = 1;
        $message = '已開始伊甸園入團流程';
      }
    } elsif ($action eq 'eden_equipment12' && $argument =~ /^(0|1|2|3|4|5|11)$/) {
      if ($onboarding_active || $eden_active) {
        $message = 'command_rejected';
      } elsif (number_or_zero($char->{lv}) < 12) {
        $message = 'prerequisite_incomplete';
      } elsif ($argument >= 12 || eden_equipment_rewards_complete()) {
        $message = 'already_completed';
      } elsif ($char->inventory->size() > 96) {
        $message = 'inventory_full';
      } else {
        $messageSender->sendTalkCancel($talk{ID}) if $talk{ID};
        Commands::run('ai manual');
        AI::clear();
        configModify('lockMap', '', 1) if ($config{lockMap} || '') ne '';
        $eden_original_auto_talk = $config{autoTalkCont};
        $eden_original_items_take_auto = $config{itemsTakeAuto};
        configModify('autoTalkCont', 0, 1)
          if number_or_zero($config{autoTalkCont}) != 0;
        configModify('itemsTakeAuto', 0, 1)
          if number_or_zero($config{itemsTakeAuto}) != 0;
        $eden_active = 1;
        $eden_completed = 0;
        $eden_task_id = 'equipment12';
        $eden_error = '';
        $eden_phase = '';
        $eden_started_at = time;
        $eden_last_action = 0;
        $eden_phase_started_at = 0;
        $eden_dialog_owned = 0;
        $eden_dialog_seen = 0;
        $eden_dialog_phase = '';
        $eden_select_step = 0;
        $eden_text_step = 0;
        $eden_training_stage_hint = number_or_zero($argument);
        $eden_last_quest_id = 0;
        $eden_target_missing_since = 0;
        $eden_route_stuck_count = 0;
        $eden_npc_failures = 0;
        $eden_supply_active = 0;
        $eden_supply_started_at = 0;
        $eden_return_started_at = 0;
        $eden_exit_recovery_attempted = 0;
        $job_resume_pending = 0;
        $job_route_key = '';
        reset_eden_combat_guard();
        set_eden_phase('route_officer');
        $ok = 1;
        $message = '已開始 Lv.12 伊甸園裝備訓練';
      }
    } elsif ($action eq 'eden_equipment26' && $argument =~ /^(0|13|14|15|16|22)$/) {
      if ($onboarding_active || $eden_active) {
        $message = 'command_rejected';
      } elsif (number_or_zero($char->{lv}) < 26) {
        $message = 'not_available';
      } elsif ($argument >= 23) {
        $message = 'already_completed';
      } elsif ($char->inventory->size() > 94) {
        $message = 'inventory_full';
      } else {
        $messageSender->sendTalkCancel($talk{ID}) if $talk{ID};
        Commands::run('ai manual');
        AI::clear();
        configModify('lockMap', '', 1) if ($config{lockMap} || '') ne '';
        $eden_original_auto_talk = $config{autoTalkCont};
        $eden_original_items_take_auto = $config{itemsTakeAuto};
        configModify('autoTalkCont', 0, 1)
          if number_or_zero($config{autoTalkCont}) != 0;
        configModify('itemsTakeAuto', 0, 1)
          if number_or_zero($config{itemsTakeAuto}) != 0;
        $eden_active = 1;
        $eden_completed = 0;
        $eden_task_id = 'equipment26';
        $eden_error = '';
        $eden_started_at = time;
        $eden_last_action = 0;
        $eden_phase_started_at = 0;
        $eden_dialog_owned = 0;
        $eden_dialog_seen = 0;
        $eden_dialog_phase = '';
        $eden_select_step = 0;
        $eden_text_step = 0;
        $eden_training_stage_hint = number_or_zero($argument);
        $eden_last_quest_id = 0;
        $eden_target_missing_since = 0;
        $eden_route_stuck_count = 0;
        $eden_npc_failures = 0;
        $eden_supply_active = 0;
        $eden_supply_started_at = 0;
        $eden_return_started_at = 0;
        $eden_exit_recovery_attempted = 0;
        $job_resume_pending = 0;
        $job_route_key = '';
        reset_eden_combat_guard();
        set_eden_phase('route_officer');
        $ok = 1;
        $message = '已開始 Lv.26 伊甸園裝備訓練';
      }
    } elsif ($action eq 'eden_equipment40' && $argument =~ /^(0|24|25|26|27|28|37)$/) {
      if ($onboarding_active || $eden_active) {
        $message = 'command_rejected';
      } elsif (number_or_zero($char->{lv}) < 40) {
        $message = 'not_available';
      } elsif ($argument >= 38) {
        $message = 'already_completed';
      } elsif ($char->inventory->size() > 94) {
        $message = 'inventory_full';
      } else {
        $messageSender->sendTalkCancel($talk{ID}) if $talk{ID};
        Commands::run('ai manual');
        AI::clear();
        configModify('lockMap', '', 1) if ($config{lockMap} || '') ne '';
        $eden_original_auto_talk = $config{autoTalkCont};
        $eden_original_items_take_auto = $config{itemsTakeAuto};
        configModify('autoTalkCont', 0, 1)
          if number_or_zero($config{autoTalkCont}) != 0;
        configModify('itemsTakeAuto', 0, 1)
          if number_or_zero($config{itemsTakeAuto}) != 0;
        $eden_active = 1;
        $eden_completed = 0;
        $eden_task_id = 'equipment40';
        $eden_error = '';
        $eden_started_at = time;
        $eden_last_action = 0;
        $eden_phase_started_at = 0;
        $eden_dialog_owned = 0;
        $eden_dialog_seen = 0;
        $eden_dialog_phase = '';
        $eden_select_step = 0;
        $eden_text_step = 0;
        $eden_training_stage_hint = number_or_zero($argument) || 23;
        $eden_last_quest_id = 0;
        $eden_target_missing_since = 0;
        $eden_route_stuck_count = 0;
        $eden_npc_failures = 0;
        $eden_supply_active = 0;
        $eden_supply_started_at = 0;
        $eden_return_started_at = 0;
        $eden_exit_recovery_attempted = 0;
        $job_resume_pending = 0;
        $job_route_key = '';
        reset_eden_combat_guard();
        set_eden_phase('route_officer');
        $ok = 1;
        $message = '已開始 Lv.40 伊甸園獸人村補課訓練';
      }
    } elsif ($action eq 'onboarding_resume' && $argument eq '1') {
      if (number_or_zero($char->{jobID}) != 0 || $onboarding_completed) {
        $message = '新生訓練已結束';
      } else {
        $messageSender->sendTalkCancel($talk{ID}) if $talk{ID};
        Commands::run('ai manual');
        AI::clear();
        configModify('lockMap', '', 1) if ($config{lockMap} || '') ne '';
        $onboarding_active = 0;
        $onboarding_phase = '';
        $onboarding_started_at = 0;
        $onboarding_last_action = 0;
        $onboarding_ai_mode = '';
        $onboarding_dialog_owned = 0;
        $onboarding_dialog_seen = 0;
        %onboarding_dialog_completed = ();
        $job_resume_pending = 0;
        $job_route_key = '';
        append_task_event(
          'recovery',
          '恢復新生訓練',
          '伺服器正在依官方任務進度返回正確階段。',
          '當前新生任務',
          join('|', 'onboarding_resume', int(time))
        );
        $messageSender->sendChat('@terminal_onboarding_resume');
        $ok = 1;
        $message = '已請求恢復新生訓練';
      }
    } elsif ($action eq 'job_resume' && $argument eq '1') {
      $messageSender->sendTalkCancel($talk{ID}) if $talk{ID};
      if ($talk{ID}) {
        $dialog_cancel_started_at = time;
        $dialog_cancel_until = time + 3;
      }
      Commands::run('ai manual');
      AI::clear();
      configModify('lockMap', '', 1) if ($config{lockMap} || '') ne '';
      configModify('teleportAuto_idle', 0, 1)
        if number_or_zero($config{teleportAuto_idle}) != 0;
      $job_resume_pending = 1;
      $job_resume_after = time + 0.5;
      $last_job_resume_retry = 0;
      $job_resume_started_at = time;
      $job_resume_dialog_started_at = 0;
      $job_resume_recovery_attempts = 0;
      $eden_return_kafra_dialog_owned = 0;
      $eden_return_kafra_dialog_seen = 0;
      $eden_return_kafra_dialog_started_at = 0;
      $eden_return_kafra_select_step = 0;
      $eden_return_kafra_choice = 0;
      $eden_return_kafra_attempts = 0;
      $eden_return_started_at = time;
      $ok = 1;
      $message = '已開始前往等級推薦掛機地圖';
    } elsif ($action eq 'job_route' && $job_routes{$argument}) {
      my ($map, $x, $y) = @{ job_route_target($argument) };
      my $distance = job_route_distance($argument);
      Commands::run('ai manual');
      Commands::run("move $map $x $y $distance");
      $dialog_cancel_until = 0;
      $job_resume_pending = 0;
      $job_resume_after = 0;
      $last_job_route_retry = time;
      $job_route_key = $argument;
      $ok = 1;
      $message = '已開始前往轉職 NPC';
    } elsif ($action eq 'job_talk' && $job_routes{$argument}) {
      my $npc = nearby_job_npc($argument);
      if (!$npc) {
        $message = '尚未抵達轉職 NPC';
      } else {
        Commands::run('talk ' . number_or_zero($npc->{binID}));
        $dialog_cancel_until = 0;
        $job_route_key = $argument;
        $ok = 1;
        $message = '已開啟 NPC 對話';
      }
    } elsif ($action eq 'npc_next' && ($ai_v{'npc_talk'}{'talk'} || '') eq 'next' && $talk{ID}) {
      $messageSender->sendTalkContinue($talk{ID});
      $ok = 1;
      $message = '已繼續 NPC 對話';
    } elsif ($action eq 'npc_select' && $argument =~ /^\d+$/ && $talk{ID} && $talk{responses}
      && number_or_zero($argument) >= 1 && number_or_zero($argument) <= scalar @{ $talk{responses} }) {
      $messageSender->sendTalkResponse($talk{ID}, number_or_zero($argument));
      $ok = 1;
      $message = '已送出 NPC 選項';
    } elsif ($action eq 'npc_close' && $talk{ID}) {
      $messageSender->sendTalkCancel($talk{ID});
      $dialog_cancel_until = time + 3;
      $ok = 1;
      $message = '已關閉 NPC 對話';
    } elsif ($action eq 'test_onboarding_accelerate' && $argument eq '10') {
      my $username = $config{username} || '';
      my $job_level = number_or_zero($char->{lv_job});
      if ($username !~ /^jobtest_ob_/i || number_or_zero($char->{jobID}) != 0
        || $onboarding_phase ne 'academy_training' || $job_level < 5 || $job_level >= 10) {
        $message = '測試加速條件不符';
      } else {
        $messageSender->sendChat('@jlvl +' . (10 - $job_level));
        append_task_event('action', '測試流程加速', '已確認自然狩獵與經驗取得，測試角色使用伺服器管理指令補至 Job Lv.10。', '',
          join('|', 'test_accelerate', $job_level));
        $ok = 1;
        $message = '已送出測試角色 Job 等級加速';
      }
    } elsif ($action eq 'stat' && $argument =~ /^(str|agi|vit|int|dex|luk)$/) {
      Commands::run("st add $argument");
      $ok = 1;
      $message = '已送出能力配點指令';
    } elsif ($action eq 'reset_stats' && $argument eq '1') {
      $messageSender->sendChat('@resetstat');
      $ok = 1;
      $message = '已送出能力重置指令';
    } elsif ($action eq 'card' && $argument =~ /^(id:[a-f0-9]+|\d+),(id:[a-f0-9]+|\d+)$/i) {
      my $card = inventory_item_from_argument($1);
      my $target = inventory_item_from_argument($2);
      if (!$card || !$target || !$card->mergeable || !$target->equippable) {
        $message = '卡片或裝備狀態不符';
      } else {
        $messageSender->sendCardMerge($card->{ID}, $target->{ID});
        $ok = 1;
        $message = '已送出卡片插入指令';
      }
    } else {
      my $item = inventory_item_from_argument($argument);
      if (!$item) {
      $message = '道具已不存在';
      } elsif ($action eq 'use' && $item->usable) {
        $item->use;
        $ok = 1;
        $message = '已送出使用指令';
      } elsif ($action eq 'equip' && $item->equippable && !$item->{equipped}) {
        $item->equip;
        $ok = 1;
        $message = '已送出裝備指令';
      } elsif ($action eq 'unequip' && $item->{equipped}) {
        $item->unequip;
        $ok = 1;
        $message = '已送出卸下指令';
      } else {
        $message = '道具狀態不允許此操作';
      }
    }
    next if $defer;
    if ($ok && $action =~ /^(?:stat|skill|use|equip|unequip|card|reset_stats)$/) {
      $command_status_burst_until = time + 2;
    }
    if (!$ok && $action =~ /^social_(.+)$/) {
      my $channel = $1 eq 'emotion' ? 'public' : $1;
      append_social_event('error', $char->{name}, $message, $channel);
    }
    my $result_path = $path;
    $result_path =~ s/\.cmd$/.result/;
    if (open(my $result, '>:encoding(UTF-8)', $result_path)) {
      print $result '{"ok":' . ($ok ? 'true' : 'false')
        . ',"action":' . json_string($action)
        . ',"message":' . json_string($message) . '}';
      close($result);
    }
    unlink($path);
  }
}

sub export_status {
  if (!$char || !$net || $net->getState() != Network::IN_GAME) {
    $quest_runtime_disconnected = 1 if $quest_runtime_seen_in_game;
    return;
  }
  $quest_runtime_seen_in_game = 1;
  process_supply_route_abort();
  process_navigation_route_resume();
  recover_interrupted_supply();
  update_task_position();
  process_stuck_recovery();
  process_dialog_cancel();
  process_commands();
  my $grind_hub_handled = process_grind_hub_transition();
  my $quest_runtime_handled = $grind_hub_handled ? 0 : process_quest_runtime_agent();
  process_archer_onboarding_repair();
  process_expanded_onboarding_repair();
  process_job_death() if !$grind_hub_handled && !$quest_runtime_handled;
  my $onboarding_handled = ($grind_hub_handled || $quest_runtime_handled) ? 0 : process_onboarding();
  my $eden_handled = $onboarding_handled ? 0 : process_eden();
  if (!$grind_hub_handled && !$quest_runtime_handled && !$onboarding_handled && !$eden_handled) {
    process_job_route_retry();
    process_job_resume();
    process_persisted_grind_target_recovery();
  }
  my $now = time;
  my $status_interval = web_status_interval();
  return if $now - $last_write < $status_interval;
  $last_write = $now;
  my %snapshot = (
    updatedAt => int($now * 1000),
    lastCombatAt => int($last_combat_at * 1000),
    jobId => number_or_zero($char->{jobID}),
    baseLevel => number_or_zero($char->{lv}), jobLevel => number_or_zero($char->{lv_job}),
    baseExp => number_or_zero($char->{exp}), jobExp => number_or_zero($char->{exp_job}),
    zeny => number_or_zero($char->{zeny}),
    hairStyle => number_or_zero($char->{hair_style}), hairColor => number_or_zero($char->{hair_color}),
    str => number_or_zero($char->{str}), agi => number_or_zero($char->{agi}), vit => number_or_zero($char->{vit}),
    int => number_or_zero($char->{int}), dex => number_or_zero($char->{dex}), luk => number_or_zero($char->{luk}),
    statusPoint => number_or_zero($char->{points_free}), skillPoint => number_or_zero($char->{points_skill}),
    basicSkillLevel => number_or_zero($char->{skills}{NV_BASIC}{lv}),
    basicSkillUpgradable => number_or_zero($char->{skills}{NV_BASIC}{up}),
    attack => number_or_zero($char->{attack}), attackBonus => number_or_zero($char->{attack_bonus}),
    matkMin => number_or_zero($char->{attack_magic_min}), matkMax => number_or_zero($char->{attack_magic_max}),
    def => number_or_zero($char->{def}), defBonus => number_or_zero($char->{def_bonus}),
    mdef => number_or_zero($char->{def_magic}), mdefBonus => number_or_zero($char->{def_magic_bonus}),
    hit => number_or_zero($char->{hit}), flee => number_or_zero($char->{flee}), fleeBonus => number_or_zero($char->{flee_bonus}),
    critical => number_or_zero($char->{critical}), aspd => number_or_zero($char->{attack_speed}),
    strBonus => number_or_zero($char->{str_bonus}), agiBonus => number_or_zero($char->{agi_bonus}), vitBonus => number_or_zero($char->{vit_bonus}),
    intBonus => number_or_zero($char->{int_bonus}), dexBonus => number_or_zero($char->{dex_bonus}), lukBonus => number_or_zero($char->{luk_bonus}),
    weight => number_or_zero($char->{weight}), maxWeight => number_or_zero($char->{weight_max}),
    baseExpMax => number_or_zero($char->{exp_max}), jobExpMax => number_or_zero($char->{exp_job_max}),
    hp => number_or_zero($char->{hp}), maxHp => number_or_zero($char->{hp_max}),
    sp => number_or_zero($char->{sp}), maxSp => number_or_zero($char->{sp_max})
  );
  my $web_interest = web_observation_interest();
  my $include_combat = $web_interest eq 'COMBAT_PAGE'
    || web_observation_domain_active('combat') ? 1 : 0;
  my $include_inventory = $web_interest eq 'INVENTORY_PAGE'
    || web_observation_domain_active('inventory') ? 1 : 0;
  my $include_quest = $web_interest eq 'QUEST_PAGE'
    || web_observation_domain_active('quest') ? 1 : 0;
  my $include_events = ($include_combat || $include_quest) ? 1 : 0;
  my $char_pos = calcPosition($char);
  my @monsters = $include_combat && $monstersList ? map {
    actor_json($_, ($_->{dmgFromYou} || $_->{dmgToYou} || $_->{missedFromYou} || $_->{missedYou}) ? 1 : 0)
  } @{ $monstersList->getItems } : ();
  my @players = $include_combat && $playersList ? map { actor_json($_, 0) } @{ $playersList->getItems } : ();
  my @inventory = $include_inventory && $char->inventory->isReady()
    ? map { inventory_json($_) } @{ $char->inventory }
    : ();
  my @skills = $include_inventory ? map {
    my $handle = $_;
    my $skill = $char->{skills}{$handle};
    '{"id":' . number_or_zero($skill->{ID})
      . ',"handle":' . json_string($handle)
      . ',"level":' . number_or_zero($skill->{lv})
      . ',"upgradable":' . number_or_zero($skill->{up})
      . ',"sp":' . number_or_zero($skill->{sp}) . '}'
  } sort keys %{ $char->{skills} } : ();
  my @npc_responses = $include_quest && $talk{responses} ? map { json_string($_) } @{ $talk{responses} } : ();
  my @task_event_json = $include_events ? map { task_event_json($_) } @task_events : ();
  my @quest_missions;
  if ($include_quest && $questList) {
    foreach my $quest_id (sort { $a <=> $b } keys %{$questList}) {
      my $missions = $questList->{$quest_id}{missions};
      next if !$missions;
      foreach my $mission_id (sort { $a <=> $b } keys %{$missions}) {
        my $mission = $missions->{$mission_id};
        push @quest_missions, '{"questId":' . number_or_zero($quest_id)
          . ',"mobId":' . number_or_zero($mission->{mob_id})
          . ',"mobName":' . json_string($mission->{mob_name} || $mission->{mob_name_original} || '')
          . ',"count":' . number_or_zero($mission->{mob_count})
          . ',"goal":' . number_or_zero($mission->{mob_goal}) . '}';
      }
    }
  }
  my $npc_stage = $ai_v{'npc_talk'}{'talk'} || '';
  my $job_route_json = 'null';
  if ($job_route_key && $job_routes{$job_route_key}) {
    my ($route_map, $route_x, $route_y) = @{ $job_routes{$job_route_key} };
    my $route_pos = calcPosition($char);
    my $arrived = $field && $field->baseName eq $route_map
      && abs($route_pos->{x} - $route_x) <= 6
      && abs($route_pos->{y} - $route_y) <= 6;
    $job_route_json = '{"job":' . json_string($job_route_key)
      . ',"map":' . json_string($route_map)
      . ',"x":' . $route_x . ',"y":' . $route_y
      . ',"arrived":' . ($arrived ? 'true' : 'false') . '}';
  }
  my @control_folders = Settings::getControlFolders();
  return if !@control_folders;
  my $vitals_revision = observe_domain_revision('vitals', join('|', map {
    number_or_zero($snapshot{$_})
  } qw(hp maxHp sp maxSp weight maxWeight baseLevel jobLevel baseExp jobExp zeny)));
  my $map_revision = observe_domain_revision('map', join('|',
    $field ? $field->baseName : '',
    number_or_zero($char_pos->{x}),
    number_or_zero($char_pos->{y})
  ));
  my $combat_revision = $include_combat
    ? observe_domain_revision('combat', join('|',
        number_or_zero($snapshot{attack}),
        number_or_zero($snapshot{def}),
        number_or_zero($snapshot{hit}),
        number_or_zero($snapshot{flee}),
        number_or_zero($snapshot{critical}),
        @monsters,
        @players
      ))
    : number_or_zero($domain_revision{combat});
  my $inventory_revision = $include_inventory
    ? observe_domain_revision('inventory', join('|', @inventory, @skills))
    : number_or_zero($domain_revision{inventory});
  my $quest_revision = $include_quest
    ? observe_domain_revision('quest', join('|',
        @quest_missions,
        $eden_active,
        $eden_completed,
        $eden_task_id,
        $eden_phase,
        $eden_error,
        $onboarding_active,
        $onboarding_completed,
        $onboarding_phase,
        $npc_stage,
        $talk{name} || '',
        $talk{msg} || ''
      ))
    : number_or_zero($domain_revision{quest});
  my $events_revision = $include_events
    ? observe_domain_revision('events', join('|', @task_event_json))
    : number_or_zero($domain_revision{events});
  my @included_domains = ('vitals', 'map');
  push @included_domains, ('combat', 'events') if $include_combat;
  push @included_domains, 'inventory' if $include_inventory;
  push @included_domains, ('quest', 'journal', 'events') if $include_quest;
  my %included_domain_seen;
  @included_domains = grep { !$included_domain_seen{$_}++ } @included_domains;
  my $combat_projection_json = $include_combat
    ? ',"monsters":[' . join(',', @monsters) . ']'
      . ',"players":[' . join(',', @players) . ']'
    : '';
  my $inventory_projection_json = $include_inventory
    ? ',"inventory":[' . join(',', @inventory) . ']'
      . ',"skills":[' . join(',', @skills) . ']'
      . ',"skillAutomation":{"attack":' . skill_automation_json('attackSkillSlot_0', 'attack')
      . ',"self":' . skill_automation_json('useSelf_skill_0', 'selfRecovery')
      . ',"buff":' . skill_automation_json('useSelf_skill_1', 'selfBuff') . '}'
    : '';
  my $event_projection_json = $include_events
    ? ',"taskEvents":[' . join(',', @task_event_json) . ']'
    : '';
  my $quest_projection_json = $include_quest
    ? ',"questRuntimeAgent":' . quest_runtime_agent_json()
      . ',"questMissions":[' . join(',', @quest_missions) . ']'
      . ',"edenJourney":{"active":' . ($eden_active ? 'true' : 'false')
      . ',"completed":' . ($eden_completed ? 'true' : 'false')
      . ',"taskId":' . json_string($eden_task_id)
      . ',"phase":' . json_string($eden_phase)
      . ',"error":' . json_string($eden_error)
      . ',"resumePending":' . number_or_zero($job_resume_pending)
      . ',"recovering":' . ($eden_recovery_active ? 'true' : 'false')
      . ',"combatDeaths":' . number_or_zero($eden_combat_deaths)
      . ',"sitting":' . ($char->{sitting} ? 'true' : 'false')
      . ',"member":' . ((inventory_amount(6219) > 0 || inventory_amount(22508) > 0) ? 'true' : 'false') . '}'
      . ',"jobRoute":' . $job_route_json
      . ',"onboarding":{"active":' . ($onboarding_active ? 'true' : 'false')
      . ',"completed":' . ($onboarding_completed ? 'true' : 'false')
      . ',"phase":' . json_string($onboarding_phase)
      . ',"questStates":{"21001":' . quest_state(21001)
      . ',"7471":' . quest_state(7471)
      . ',"21008":' . quest_state(21008)
      . ',"7472":' . quest_state(7472)
      . ',"7473":' . quest_state(7473)
      . ',"4269":' . quest_state(4269)
      . ',"2293":' . quest_state(2293)
      . ',"7128":' . quest_state(7128)
      . ',"7129":' . quest_state(7129)
      . ',"7130":' . quest_state(7130)
      . ',"7131":' . quest_state(7131)
      . ',"7132":' . quest_state(7132) . '}}'
      . ',"npcDialog":{"active":' . ($npc_stage ? 'true' : 'false')
      . ',"stage":' . json_string($npc_stage)
      . ',"name":' . json_string($talk{name} || '')
      . ',"message":' . json_string($talk{msg} || '')
      . ',"responses":[' . join(',', @npc_responses) . ']}'
    : '';
  my $snapshot_path = $ENV{RO_STATUS_SNAPSHOT} || File::Spec->catfile($control_folders[0], '..', 'status.json');
  if (open(my $file, '>:encoding(UTF-8)', $snapshot_path)) {
    my @pairs = map { '"' . $_ . '":' . number_or_zero($snapshot{$_}) } sort keys %snapshot;
    print $file '{' . join(',', @pairs)
      . ',"grindHubTransitionVersion":1'
      . ',"webViewMode":' . json_string(web_high_frequency_active()
        ? 'high' : $web_presence_mode eq 'hidden' ? 'hidden' : web_viewer_active() ? 'low' : 'none')
      . ',"webInterest":' . json_string($web_interest)
      . ',"statusIntervalMs":' . int($status_interval * 1000)
      . ',"includedDomains":[' . join(',', map { json_string($_) } @included_domains) . ']'
      . ',"domainRevisions":{"combat":' . $combat_revision
      . ',"vitals":' . $vitals_revision
      . ',"quest":' . $quest_revision
      . ',"inventory":' . $inventory_revision
      . ',"ownership":' . number_or_zero($domain_revision{ownership})
      . ',"social":' . number_or_zero($domain_revision{social})
      . ',"journal":' . $quest_revision
      . ',"events":' . $events_revision
      . ',"map":' . $map_revision . '}'
      . ',"name":' . json_string($char->{name})
      . ',"map":' . json_string($field ? $field->baseName : '')
      . ',"mapWidth":' . number_or_zero($field ? $field->width : 0)
      . ',"mapHeight":' . number_or_zero($field ? $field->height : 0)
      . ',"playerX":' . number_or_zero($char_pos->{x})
      . ',"playerY":' . number_or_zero($char_pos->{y})
      . $combat_projection_json
      . $inventory_projection_json
      . ',"supplyCycle":{"enabled":' . (($config{storageAuto} || $config{sellAuto}) ? 'true' : 'false')
      . ',"returnWeight":' . number_or_zero($config{itemsMaxWeight_sellOrStore})
      . ',"storage":' . ($config{storageAuto} ? 'true' : 'false')
      . ',"sell":' . ($config{sellAuto} ? 'true' : 'false')
      . ',"buy":' . (($config{buyAuto_0} && !$config{buyAuto_0_disabled}) ? 'true' : 'false')
      . ',"stage":' . json_string(AI::action() || '') . '}'
      . $event_projection_json
      . ',"grindHubTransition":' . grind_hub_transition_json()
      . $quest_projection_json
      . '}';
    close($file);
  }
}

1;
