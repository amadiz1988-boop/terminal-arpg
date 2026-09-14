# Course A Limited Rollout Ops Closure

## 基準

- PR14 original：`440d752ac9d98d1237bcf69505bedc04e2198ae6`
- PR14.1 canonical：`dd48a8a1af94926d2331bf0ea8d3ae35194ba32f`
- PR14.1 rollout patch SHA-256：`E83504ADF818437F65E90F5023A45E8FB5855CD303C0AB7C029DC2180C2196CB`
- rAthena source base：`e985006171d2eb320ee512a653f4c83aea3d81b6`
- Readiness：[persistent-agent-course-a-rollout-readiness.md](persistent-agent-course-a-rollout-readiness.md)
- Artifact manifest：[persistent-agent-course-a-artifact-manifest.json](persistent-agent-course-a-artifact-manifest.json)
- Audit helper：`ops/ro-stack/persistent-agent/audit-course-a-rollout.ps1`

## Telemetry Coverage

分類結果：`DIRECT=6`、`DERIVABLE=9`、`MISSING=0`。

| Metric | 類別 | Source 與 query／signature | Cadence | 正常基準 | Alert | Rollout stop |
| --- | --- | --- | --- | --- | --- | --- |
| Active Agent count | DIRECT | `persistent_agent_state`：enabled、owner/state均為SERVER_AGENT | 30秒 | 不超過核准allowlist | 大於預定active數 | 大於allowlist數或含未核准CID |
| Active AUTO_QUEST count | DIRECT | `persistent_agent_state.agent_mode='AUTO_QUEST'` | 30秒 | 不超過active Agent | 大於active Agent | 含未核准CID |
| Ownership claim failures | DIRECT | `persistent_agent_command`：`claim_agent`且REJECTED，依reason分組 | 60秒 | 非演練窗口為0 | 15分鐘內大於0 | owner/entity不一致或claim後建立第二控制者 |
| Ownership release failures | DIRECT | `persistent_agent_command`：`release_agent`且REJECTED | 60秒 | 0 | 任一失敗 | drain後仍有owner、runtime、entity或auth殘留 |
| CAS／revision conflicts | DERIVABLE | command `stale_revision`；map log `*_CAS_FAILED`、`RELEASE_CAS_FAILED` | 30秒log tail，60秒SQL | 0；測試stale command另行標記 | internal CAS failure大於0 | revision倒退或reconcile覆寫新revision |
| Restart recovery count | DIRECT | `persistent_agent_rollout_event.event_type='RESTART_RECOVERY'`；依server/phase/result補log維度 | 60秒 | 等於受控restart次數 | restart後5分鐘沒有success | 任一active CID無法恢復 |
| Stale callback rejection | DERIVABLE | map log `QUEST_NAVIGATION_STALE_RESULT_DISCARDED`，比對token與phase/revision | 即時log tail | steady state為0；中斷注入可大於0 | 非注入窗口出現 | 舊callback推進新phase |
| Duplicate entity detection | DERIVABLE | rAthena native `@who3`以`mapit_getallusers()`遍歷map-server authoritative `pc_db`；`audit-map-entity-count.ps1`解析完整快照並依CID計數 | 30秒；ownership切換、restart、release前後立即取樣 | 指定CID為0或1，依預期狀態決定 | `matching_entity_count`不等於`expected_count` | `matching_entity_count>1`立即停止rollout |
| Reward duplicate detection | DERIVABLE | rollout前用helper保存5583、2560、2456、15009 baseline；完成與replay後以原生inventory只讀查詢比較 | 任務開始、完成、replay後 | 每件增量0或1 | 任一超過baseline加1 | 任一duplicate大於0 |
| Route failure | DERIVABLE | state `ROUTE_FAILED`／last_error；log `QUEST_NAVIGATION_ROUTE_FAILED`、`STUCK_RETRY_EXHAUSTED`、`PATH_RETRY_EXHAUSTED` | 30秒 | 0 | 同route連續2次；樣本至少20時超過5% | failure造成task不可恢復 |
| Quest stuck duration | DERIVABLE | 連續audit結果比較task_phase、revision與`updated_at` | 30秒 | PR13平均完成約231秒 | 無進展480秒 | 無進展900秒且一次reconcile失敗 |
| Quarantine count | DIRECT | `persistent_agent_state.ownership_state='QUARANTINED'` | 30秒 | allowlisted CID為0 | 新增1 | 新增1且無已核准演練標記 |
| OpenKore collision | DERIVABLE | command `active_openkore`／`active_client`；OpenKore/login log `still recognizes your last connection` | 即時log tail | 正式流量為0 | 任一嘗試 | Agent期間OpenKore成功接管 |
| Second map-server collision | DERIVABLE | map process count、runtime instance、`DUPLICATE_OWNERSHIP` log與ownership row | 15秒 | 每個deployment只有1個active map | process大於1或duplicate guard觸發 | 第二entity建立或owner被改寫 |
| Crash／leak signal | DERIVABLE | process exit；Access violation、memory corruption、fatal log；controlled shutdown `No memory leaks found` | process即時，log 15秒 | crash=0、leak=0 | 非計畫process exit | crash、corruption或leak大於0 |

### Audit helper contract

`audit-course-a-rollout.ps1`只允許內建 `SELECT` 查詢，credential由MariaDB defaults file提供。它可：

- 輸出DIRECT SQL值與DERIVABLE log signals。
- 以AID unique、ownership/runtime/online不一致查詢檢查ownership leak旁證。
- 在rollout前使用`-CaptureRewardBaseline`保存四件reward baseline，後續讀取同一baseline偵測duplicate。
- 以`-DescribeOnly`輸出固定coverage分類，不連線DB。
- 輸出JSON供排程器每30秒保存並比較phase、revision與stuck duration。
- `audit-map-entity-count.ps1`讀取隔離operator帳號取得的native `@who3`完整快照，輸出CID、`matching_entity_count`、`expected_count`及`duplicate_detected`。此命令只在operator端執行，不暴露至WEB。

隔離runtime以CID 1500961驗證：native快照列出該CID一次，`matching_entity_count=1`、`expected_count=1`、`duplicate_detected=false`。來源為map-server當下`pc_db`列舉，故分類為`DERIVABLE`。

## PR13 Rollback Provenance

Git全分支查核未找到歷史PR13 commit，且PR14 commit的parent未包含PR13 rollout artifact。本輪已在獨立artifact repository從鎖定rAthena base套用兩份PR13 patch，建立canonical rollback source commit `b1f3ea711ce40f6f0bed2cd1c761c88a4602dd0f`。該commit只存在`.local/persistent-agent-artifacts/pr13/source`的`pr13-rollback-canonical` branch，未修改shared production repository。

現存map-server binary查核：

- `.tmp-persistent-agent-pr1/map-server.exe` 建於2026-09-13 23:07:25 +08:00，source已含PR14 lifecycle內容，不能作PR13 binary。
- `.tmp-pr14-patch-check2/map-server.exe` 建於2026-09-14 00:03:44 +08:00，屬PR14 clean patch build。
- `.tmp-persistent-character-poc/map-server.exe`屬更早lifecycle PoC，不能作PR13 binary。

`new-pr13-rollback-artifact.ps1`已從正式rollout patch精確截取PR14第二個`persistent_agent.cpp` diff以前的內容，產生derived PR13 patch。

Derived patch已成功套用，PR13 source確認不含`CHAR_DISCONNECT_SAFE_PAUSED`、`CHAR_RECONNECT_RECONCILED`或`char_server_available`。完整Release x64 solution build PASS；新`map-server.exe` SHA-256為`E75AD2BDFC7D68777036D99F5F6F952CD5193B428A7A124F3DC9C582C56856BC`。

Immutable artifact位於`.local/rollback-artifacts/pr13-b1f3ea7-E75AD2BD-20260914T010710/`。內容包含read-only binary、兩份patch、完整Git bundle及runtime evidence。Git bundle SHA-256為`E31538C352FA71E0F2DCC9C71239A56F58DAB3783797C2249B2C72DE4BD20D1E`，`git bundle verify`為PASS。

Canonical PR13 binary已完成隔離Course A smoke與rollback restore smoke。Course A完成後quest 7132為complete，四件reward 5583、2560、2456、15009各為1；completed replay未新增sequence或reward。受控map-server restart產生`RESTART_RECOVERY`事件，恢復後同CID繼續AUTO_QUEST並完成；release後ownership回OPENKORE，OpenKore以同CID登入、save及logout成功。manifest狀態為`VERIFIED`。

## Operational Go Gate

| Gate | 結果 |
| --- | --- |
| 所有telemetry皆DIRECT或DERIVABLE | PASS；DIRECT=6、DERIVABLE=9、MISSING=0 |
| 所有rollout stop conditions可偵測 | PASS；duplicate entity由native `pc_db`快照稽核 |
| PR13 rollback source SHA唯一 | PASS；canonical candidate為`b1f3ea711ce40f6f0bed2cd1c761c88a4602dd0f` |
| PR13 rollback patch hash | PASS；derived patch已產生並記錄hash |
| PR13 rollback binary hash | PASS；Release x64 binary已重建並記錄hash |
| Rollback restore procedure | PASS；canonical PR13 binary受控restart、AUTO_QUEST恢復、release及OpenKore fallback已驗證 |
| Course A smoke | PASS；原生quest complete、四件reward各1、completed replay零增加 |

結論：`OPS_READY_FOR_LIMITED_ROLLOUT=YES`。營運能力維持完成；2026-09-14 Canary rehearsal 的產品開放判定另維持 `FINAL_LIMITED_ROLLOUT_NO_GO`，原因為 fresh A3R 在 step 29 `GO_MAP` route fail，未進 char-server restart 與 rollback rehearsal。

Blocker：無。PR14 runtime PASS與B的Haunted Cave integration不受本文件影響。
