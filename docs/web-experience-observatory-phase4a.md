# Web Experience Observatory Phase 4A：Production Telemetry Canary

日期：2026-09-16  
狀態：`CANARY_IMPLEMENTED_DEFAULT_OFF`  
工作線：`C｜Web Experience Observatory Phase 4A`

## 1. 範圍

本輪只接入五個 action：

- `automation_start`
- `automation_stop`
- `minimap_marker_update`
- `quest_open`
- `inventory_open`

遙測只觀測，不改變遊戲、任務、道具欄、OpenKore、Persistent Agent 或 rAthena 行為。

## 2. Runtime 管線

`dashboard/app.js` 在指定操作完成可見結果後，使用匿名化 session 事件送至 `/api/web-experience/telemetry`。Dashboard 以帳號／角色 allowlist、測試帳號前綴或百分比判斷 canary 資格。遙測失敗採 fire-and-forget，玩家操作仍照常完成。

Server 端使用 `production-telemetry.mjs`：

1. 只接受五個 canary action。
2. 由 server 產生匿名 `anon_` key，不接受原始帳號識別值作為 telemetry user key。
3. `minimap_marker_update` 最多每個頁面每秒取樣一次，server 再以一秒視窗聚合。
4. 其他一般 action 以一秒視窗聚合，automation start／stop 依 registry 以 critical 近似全量記錄。
5. 聚合結果進記憶體 rolling aggregator，並非同步寫入 rolling NDJSON。
6. retention 以 HOT 24 小時為界，檔案大小與 rotated file 數量均有上限。
7. `status()` 與 live summary 同時提供 telemetry overhead p50／p95／p99、storage bytes/hour、`dropped`／`telemetryDropped` 與 sink error 計數。

## 3. Event contract

事件保留：`actionId`、`timestamp`、`durationMs`、`authorityDurationMs`、`visibleDurationMs`、`freshnessMs`、`success`、`error`、`reject`、`timeout`、`stale`、`anonymousUserKey`、`deviceClass`、`deploymentId`、`provenanceType`、`provenanceValue`、`authoritySource`。

缺少的測量欄位保留 `null`。禁止資料不進入事件 payload：password、session token、聊天內容、NPC 對話、完整背包品項、角色私有內容與原始輸入。

## 4. Deployment correlation

`deploymentIdentity()` 優先使用 `WEB_DEPLOYMENT_GIT_SHA`／`GIT_SHA`，否則以 Dashboard、前端 app 與 telemetry module 的 SHA256 建立 `FILE_HASH_BASED` identity。每一筆事件與 live 管理摘要都帶 deployment identity。

## 5. Feature flag 與 canary

預設關閉：

```text
WEB_EXPERIENCE_CANARY_ENABLED=0
WEB_EXPERIENCE_CANARY_ACCOUNTS=42,43
WEB_EXPERIENCE_CANARY_CHARACTERS=1001
WEB_EXPERIENCE_CANARY_USERS=jobtest_example
WEB_EXPERIENCE_CANARY_PERCENTAGE=0
```

開啟時，allowlist、測試帳號前綴 `jobtest_`／`gate2_` 或百分比任一條件成立即可進入 canary。沒有資格的 session 不會送 telemetry。

## 6. Admin data source

隔離管理頁保留 `SYNTHETIC` 與 `LIVE CANARY` 選擇。LIVE 使用 loopback 保護的：

- `GET /api/admin/web-experience/summary?window=1h|24h`
- `GET /api/admin/web-experience/action/:actionId?window=1h|24h`

LIVE 沒有資料的 action 保持 `GRAY`，不得與 synthetic evidence 混用。管理頁 footer 與 masthead 會標示目前資料來源。

## 7. Rollback

遙測程式只新增 Dashboard/Web 層，停用方式為 `WEB_EXPERIENCE_CANARY_ENABLED=0` 並回復 Dashboard/Web telemetry code。此功能不要求重啟 rAthena 或 OpenKore。正式切換前仍需依維護流程載入新版 Dashboard，並保留既有 Phase 2 canonical deployment artifact。

## 8. 驗證

```text
node ops/ro-stack/web-experience/test-production-telemetry.mjs
node ops/ro-stack/web-experience/admin-prototype/test-admin-observatory.mjs
node ops/ro-stack/web-experience/test-telemetry-aggregator.mjs
node --check ops/ro-stack/dashboard.mjs
node --check ops/ro-stack/dashboard/app.js
```

Production telemetry test 已覆蓋 canary eligibility、五個 action、10／10／20／20／100 樣本、LIVE data source、deployment correlation、rolling file、匿名欄位與私密欄位不落檔。現有服務未在本輪重啟，真實線上樣本需於維護窗口以 flag 開啟後收集。

## 9. Gate

- `LIVE_CANARY` 管線：程式與隔離測試 PASS。
- Production rollout：尚未開啟，因本輪未載入線上 Dashboard。
- Full rollout：`NO`，必須先收集指定 canary 樣本並檢查 latency、CPU、heap、檔案成長與 dropped count。
