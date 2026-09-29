# Ghost Island TEST SERVER configuration (no secrets).
# Isolated from Production: own folder, own MariaDB instance, own ports, own
# databases (test_*). Values under PersistentAgent* mirror the Production
# stack.config.psd1 read on 2026-09-29, except the allowlists, which only name
# test-server fixture accounts and characters.
@{
  Root = 'C:\Users\Administrator\ghost-island-test'
  NativeRoot = 'C:\Users\Administrator\source\ghost-island-rathena-m1-combat-engagement-v1'
  ProductionRoot = 'C:\Users\Administrator\ghost-island-production'
  ProductionRuntimeRoot = 'C:\Users\Administrator\ghost-island-production\ro-stack\.local\ro-stack'
  MariaDbBin = 'C:\Program Files\MariaDB 12.3\bin'
  ProductionDbPort = 3307
  ProductionDatabase = 'ragnarok'
  ProductionDbUser = 'rathena_local'
  ForbiddenPorts = @(3307, 5122, 6122, 6901, 8788)

  DbPort = 3308
  MainDatabase = 'test_gi_server'
  LogDatabase = 'test_gi_server_log'
  DatabaseUser = 'gi_test'
  InterServerUser = 'gi_test_internal'
  LoginPort = 16901
  CharacterPort = 16122
  MapPort = 15122
  DashboardPort = 18788
  # Cores 6-11 of 12, below-normal priority, so Production keeps priority.
  ProcessorAffinity = 0xFC0

  # Fixture accounts and characters (Seed action).
  ResidentAccounts = @(
    @{ AccountId = 2100001; UserId = 'gi_resident_001'; CharId = 190001; Name = 'Aldric'; Class = 1; BaseLevel = 40; JobLevel = 30; Map = 'payon'; X = 162; Y = 233; SaveMap = 'payon'; SaveX = 162; SaveY = 233 }
  )
  PlayerAccounts = @(
    @{ AccountId = 2100101; UserId = 'gi_testplayer_01'; CharId = 190101; Name = 'TestPlayerOne'; Class = 1; BaseLevel = 40; JobLevel = 30; Map = 'payon'; X = 160; Y = 230; SaveMap = 'payon'; SaveX = 162; SaveY = 233 },
    @{ AccountId = 2100102; UserId = 'gi_testplayer_02'; CharId = 190102; Name = 'TestPlayerTwo'; Class = 1; BaseLevel = 40; JobLevel = 30; Map = 'payon'; X = 164; Y = 230; SaveMap = 'payon'; SaveX = 162; SaveY = 233 }
  )

  PersistentAgentEnabled = $true
  PersistentAgentServerCommandAllowlist = @()
  PersistentAgentAccountAllowlist = @(2100001, 2100101, 2100102)
  PersistentAgentCharacterAllowlist = @(190001, 190101, 190102)
  PersistentAgentPollMilliseconds = 500
  PersistentAgentFarmMapAllowlist = @('pay_dun00','prt_fild05','prt_fild07')
  PersistentAgentFarmMobAllowlist = @(1076,1052)
  PersistentAgentLootEnabled = $true
  PersistentAgentSkillEnabled = $true
  PersistentAgentSkillAllowlist = @(5)
  PersistentAgentSurvivalEnabled = $true
  PersistentAgentHpThresholdPercent = 70
  PersistentAgentHpSafePercent = 80
  PersistentAgentSpThresholdPercent = 0
  PersistentAgentSpSafePercent = 0
  PersistentAgentHpItemAllowlist = @(501)
  PersistentAgentSpItemAllowlist = @()
  PersistentAgentRecoverySkillAllowlist = @()
  PersistentAgentDeathRecoveryEnabled = $true
  PersistentAgentRespawnDelayMilliseconds = 1500
  PersistentAgentRespawnMaxAttempts = 5
  PersistentAgentNavigationEnabled = $true
  PersistentAgentNavigationMapAllowlist = @('pay_arche','prt_fild05','prt_fild07','pay_dun00','payon','pay_gld','moc_fild02','moc_fild01','prt_fild09')
  PersistentAgentNavigationMaxRetries = 6
  PersistentAgentNavigationStuckMilliseconds = 5000
  PersistentAgentNpcEnabled = $false
  PersistentAgentNpcMapAllowlist = @()
  PersistentAgentNpcAllowlist = @()
  PersistentAgentNpcTimeoutMilliseconds = 15000
  PersistentAgentNpcMaxRetries = 3
  PersistentAgentServiceEnabled = $true
  PersistentAgentServiceMapAllowlist = @('prt_fild05','prt_in','payon','prontera','izlude','g8l_hub')
  PersistentAgentServiceNpcAllowlist = @('Tool Dealer#Extended_Prt','Tool Dealer#pay3','kaf_prontera2','kaf_payon','Kafra Employee#iz')
  PersistentAgentRefineNpcAllowlist = @('Hollgrehenn','G8L_HubRefine')
  PersistentAgentServiceItemAllowlist = @(501,502,503,504,506,601,602)
  PersistentAgentServiceDestinationAllowlist = @()
  PersistentAgentServiceTimeoutMilliseconds = 15000
  PersistentAgentServiceMaxRetries = 3
  PersistentAgentQuestEnabled = $false
  PersistentAgentQuestIdAllowlist = @()
  PersistentAgentQuestTaskAllowlist = @()
  PersistentAgentQuestSequenceAllowlist = @()
  PersistentAgentQuestRewardItemAllowlist = @()
  PersistentAgentQuestTimeoutMilliseconds = 60000
  PersistentAgentQuestMaxRetries = 3
  PersistentAgentSupplyEnabled = $true
  PersistentAgentSupplyItem = 501
  PersistentAgentSupplyMin = 5
  PersistentAgentSupplyTarget = 15
  PersistentAgentSupplyNpc = 'Tool Dealer#Extended_Prt'
  PersistentAgentSupplyGraceMilliseconds = 3000
  PersistentAgentSupplyMaxRetries = 3
  PersistentAgentRouteDeath = '[{"map":"pay_arche","x":36,"y":131,"portalTo":"pay_dun00"},{"map":"pay_dun00","x":73,"y":78}]'
  PersistentAgentRouteSupplyOut = '{}'
  PersistentAgentRouteSupplyBack = '{}'
  PersistentAgentLiveStatusEnabled = $true
  PersistentAgentLiveStatusExportMilliseconds = 1000
  PersistentAgentHuntRelocationItems = @(601)
  PersistentAgentM1SupplyEnabled = $true
}

