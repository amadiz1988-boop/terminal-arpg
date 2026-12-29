@{
  StackVersion = '0.1.0'
  AuctionAssetRootRelative = '.local/ro-stack/private-assets/auction/49cddeb772ace2cdffca0db550bbefd48c9472ff76749f26a6610611fa87f8b4'
  RAthenaRepository = 'https://github.com/rathena/rathena.git'
  RAthenaCommit = 'e985006171d2eb320ee512a653f4c83aea3d81b6'
  OpenKoreRepository = 'https://github.com/OpenKore/openkore.git'
  OpenKoreCommit = '51de1ddfc4449ae5217f6886de702f87ca934030'
  MariaDbService = 'GhostIslandROMariaDB'
  MariaDbPort = 3307
  MainDatabase = 'ragnarok'
  LogDatabase = 'ragnarok_log'
  DatabaseUser = 'rathena_local'
  LoginPort = 6901
  CharacterPort = 6122
  MapPort = 5122
  PersistentAgentEnabled = $true
  PersistentAgentServerCommandAllowlist = @('terminal_onboarding_resume','terminal_onboarding_advance','terminal_academy_graduate')
  PersistentAgentAccountAllowlist = @(2000099,2000035,2000021,2000022,2000031,2000038,2000040,2000088,2000102,2000103,2000111,2000141,2000142,2000145)
  PersistentAgentCharacterAllowlist = @(150067,150035,150021,150022,150031,150040,150039,150056,150069,150070,150075,150097,150098,150099)
  PersistentAgentEdenCourseAEnabled = $true
  PersistentAgentResultWakePort = 39111
  # G8L-211 notify: Native TCP hub (map, PERSISTENT_AGENT_NOTIFY_*) <- dashboard relay (PERSISTENT_AGENT_EVENT_PORT). Must not be 39110/39111.
  PersistentAgentNotifyEnabled = $true
  PersistentAgentNotifyPort = 39112
  PersistentAgentEventPort = 39112
  # G8L-211 move direct (explore_move over the hub, 0 SQL). Turn on Native first (map restart), then Web (dashboard restart); off = DB path.
  PersistentAgentMoveDirect = $false
  WebMoveDirectEnabled = $false
  PersistentAgentPollTrace = $false
  PersistentAgentPollMilliseconds = 500
  PersistentAgentFarmMapAllowlist = @('pay_dun00','prt_fild05','prt_fild07')
  PersistentAgentFarmMobAllowlist = @(1076,1052)
  PersistentAgentLootEnabled = $true
  PersistentAgentSkillEnabled = $true
  PersistentAgentSkillAllowlist = @(5, 516)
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
  PersistentAgentServiceMapAllowlist = @('prt_fild05','prt_in','geffen_in','izlude_in','payon','alberta_in','cmd_in01','aldeba_in','prontera','geffen','izlude','alberta','comodo','aldebaran','g8l_hub')
  PersistentAgentServiceNpcAllowlist = @('Tool Dealer#Extended_Prt','Tool Dealer#Extended_Prt1','Tool Dealer#Extended_Gef','Tool Dealer#iz','Tool Dealer#pay3','Tool Dealer#Extended_Alb2','Tool Dealer#Extended_Cmd','Tool Dealer#Extended_Alde','kaf_prontera2','kaf_geffen','Kafra Employee#iz','kaf_payon','kaf_alberta2','kaf_comodo','kaf_aldebaran','Hollgrehenn','G8L_HubMerchant','G8L_HubRefine','#G8L_HubStorage','G8L_HubCardSynth','G8L_HubJobChange','G8L_HubAuction')
  PersistentAgentRefineNpcAllowlist = @('Hollgrehenn','G8L_HubRefine')
  PersistentAgentServiceItemAllowlist = @(501,502,503,504,506,512,513,515,516,517,519,522,528,535,537,567,577,579,580,581,601,602,610,611,643,645,656,657,678,712,713,717,719,720,721,722,723,726,728,729,730,734,735,736,737,740,741,742,744,745,746,748,902,910,911,912,919,925,934,964,965,1052,1062,1065,1092,1093,1101,1104,1107,1110,1113,1116,1119,1122,1123,1126,1129,1146,1151,1154,1157,1160,1201,1204,1207,1210,1213,1216,1219,1222,1245,1247,1248,1249,1250,1252,1254,1301,1351,1354,1357,1360,1401,1404,1407,1410,1451,1454,1457,1460,1463,1501,1504,1507,1510,1513,1516,1519,1522,1601,1604,1607,1610,1617,1619,1701,1704,1707,1710,1713,1714,1718,1721,1750,1751,1752,1770,1771,1801,1803,1805,1807,1809,1811,1901,1903,1905,1907,1909,1911,1950,1952,1954,1956,1958,1960,2101,2103,2105,2107,2113,2117,2139,2171,2201,2203,2205,2206,2208,2211,2212,2216,2218,2220,2222,2224,2226,2228,2230,2232,2239,2241,2242,2243,2301,2303,2305,2307,2309,2312,2314,2316,2321,2323,2325,2328,2330,2332,2335,2338,2340,2341,2401,2403,2405,2411,2416,2501,2503,2505,2512,2608,2609,2612,2613,2627,2628,2800,2801,2802,2803,2805,2806,2807,2808,5092,5112,5114,6095,6097,6098,6099,6100,6104,6105,6106,6107,6108,6109,6110,6111,6112,6113,6114,6115,6144,6186,6258,6360,6361,6362,6363,6493,6512,6513,6514,6515,7106,7154,7170,7433,7452,7453,7454,7455,7456,7457,7472,7473,7474,7475,7476,7482,7521,7522,7523,7524,7824,7931,7932,7933,7934,7935,7936,7937,7938,7939,10013,10014,11513,11515,11516,11602,11616,11621,11622,11623,11624,12046,12050,12051,12061,12075,12079,12095,12125,12126,12127,12734,12735,12736,12737,12738,12849,13000,13003,13102,13120,13122,13150,13151,13154,13155,13163,13165,13168,13189,13192,13193,13194,13195,13197,13198,13200,13201,13202,13203,13204,13205,13206,13207,13250,13251,13252,13253,13254,13255,13256,13257,13258,13259,13294,15053,23280,23288,25231,25232,25233,25377,28200,28201,1000291,1000292,1000293,1000294,1000295,1000321,1000552,1000889)
  PersistentAgentServiceDestinationAllowlist = @()
  PersistentAgentServiceTimeoutMilliseconds = 15000
  PersistentAgentServiceMaxRetries = 3
  # Gate2 supply (1:1 projection of PERSISTENT_AGENT_SUPPLY_*). Canary profile values.
  PersistentAgentSupplyEnabled = $true
  PersistentAgentSupplyItem = 501
  PersistentAgentSupplyMin = 5
  PersistentAgentSupplyTarget = 15
  PersistentAgentSupplyNpc = 'Tool Dealer#Extended_Prt'
  PersistentAgentSupplyGraceMilliseconds = 3000
  PersistentAgentSupplyMaxRetries = 3
  # Gate3 routes (1:1 projection of PERSISTENT_AGENT_ROUTE_*). Accepted g3 / g3b2 route JSON.
  PersistentAgentRouteDeath = '[{"map":"pay_arche","x":36,"y":131,"portalTo":"pay_dun00"},{"map":"pay_dun00","x":73,"y":78}]'
  PersistentAgentRouteSupplyOut = '{"pay_dun00":[{"map":"pay_dun00","x":21,"y":186,"portalTo":"pay_arche"},{"map":"pay_arche","x":81,"y":18,"portalTo":"payon"},{"map":"payon","x":16,"y":143,"portalTo":"pay_gld"},{"map":"pay_gld","x":16,"y":276,"portalTo":"moc_fild02"},{"map":"moc_fild02","x":67,"y":342,"portalTo":"moc_fild01"},{"map":"moc_fild01","x":22,"y":242,"portalTo":"prt_fild09"},{"map":"prt_fild09","x":224,"y":380,"portalTo":"prt_fild07"},{"map":"prt_fild07","x":132,"y":381,"portalTo":"prt_fild05"},{"map":"prt_fild05","x":289,"y":219}],"prt_fild08":[{"map":"prt_fild08","x":16,"y":187,"portalTo":"prt_fild07"},{"map":"prt_fild07","x":132,"y":381,"portalTo":"prt_fild05"},{"map":"prt_fild05","x":289,"y":219}],"mjolnir_06":[{"map":"mjolnir_06","x":265,"y":29,"portalTo":"gef_fild00"},{"map":"gef_fild00","x":381,"y":137,"portalTo":"prt_fild00"},{"map":"prt_fild00","x":165,"y":18,"portalTo":"prt_fild04"},{"map":"prt_fild04","x":378,"y":72,"portalTo":"prt_fild05"},{"map":"prt_fild05","x":289,"y":219}]}'
  PersistentAgentRouteSupplyBack = '{"pay_dun00":[{"map":"prt_fild05","x":134,"y":14,"portalTo":"prt_fild07"},{"map":"prt_fild07","x":206,"y":12,"portalTo":"prt_fild09"},{"map":"prt_fild09","x":383,"y":223,"portalTo":"moc_fild01"},{"map":"moc_fild01","x":301,"y":16,"portalTo":"moc_fild02"},{"map":"moc_fild02","x":378,"y":272,"portalTo":"pay_gld"},{"map":"pay_gld","x":374,"y":149,"portalTo":"payon"},{"map":"payon","x":228,"y":330,"portalTo":"pay_arche"},{"map":"pay_arche","x":36,"y":131,"portalTo":"pay_dun00"},{"map":"pay_dun00","x":73,"y":78}],"prt_fild08":[{"map":"prt_fild05","x":134,"y":14,"portalTo":"prt_fild07"},{"map":"prt_fild07","x":383,"y":239,"portalTo":"prt_fild08"},{"map":"prt_fild08","x":20,"y":239}],"mjolnir_06":[{"map":"prt_fild05","x":105,"y":381,"portalTo":"mjolnir_09"},{"map":"mjolnir_09","x":194,"y":367,"portalTo":"mjolnir_08"},{"map":"mjolnir_08","x":29,"y":346,"portalTo":"mjolnir_07"},{"map":"mjolnir_07","x":16,"y":377,"portalTo":"mjolnir_06"},{"map":"mjolnir_06","x":379,"y":377}]}'
  # Gate3 live status (1:1 projection of PERSISTENT_AGENT_LIVE_STATUS_*).
  PersistentAgentLiveStatusEnabled = $true
  PersistentAgentLiveStatusExportMilliseconds = 500
  # Gate3 hunt relocation items (1:1 projection of PERSISTENT_AGENT_HUNT_RELOCATION_ITEMS).
  PersistentAgentHuntRelocationItems = @(601)
  PersistentAgentM1SupplyEnabled = $true
  WebNativeSupplyPolicyEnabled = $true
  WebHuntSafetyEnabled = $true
  WebPotionEnabled = $false
  WebM1AcceptanceFixtureEnabled = $true
  # G8L-211 net-fixes: Tokyo relay over WireGuard. Dashboard on port 8788 also listens on 10.88.0.2 (replaces netsh portproxy);
  # X-Forwarded-For is trusted only from the relay peer 10.88.0.1. Empty both = loopback only (old behaviour).
  WebRelayListen = '10.88.0.2:8788'
  WebRelayPeer = '10.88.0.1'
  # 12/23 audit RS-1: the dashboard restarts by itself after a crash (dashboard-service.ps1 supervise).
  WebDashboardSupervisorEnabled = $true
}
