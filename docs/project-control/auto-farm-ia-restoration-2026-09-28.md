# 掛機監控／設定資訊架構恢復

WORKLINE_ID = PLAYER_WEB_AUTO_FARM_MONITOR_SETTINGS_INFORMATION_ARCHITECTURE_V1

CURRENT_STATUS = SOURCE_READY_NOT_INTEGRATED

## 來源與範圍

- 歷史核准 tip：`ebdf423a9e44fa82799297da86d37603013386bf`，分支 `codex/auto-farm-ia-v1`。
- 恢復基線：`94604916a769909d0bd36ee9962748f3a8e3e206`，施工前遠端 main 與此 SHA 相同。
- 隔離分支：`codex/auto-farm-ia-restoration-v1`。
- 移入 `0a397b54`、`7fe9c785`、`2575f5a8`、`ebdf423a` 的已核准 UI 差異。
- `2575f5a8` 保留移除設定摘要標頭及手機分類 4x2 排列的使用者決定。
- 未整檔覆蓋舊版 app、未修改 canonical dirty tree、未修改 F candidate。

## 恢復內容

- 同列：監控、設定、玩家狩獵、角色自主、彩虹橋；重新進入掛機預設監控。
- 監控順序：LOG、合併統計／掉落區、小地圖。
- LOG 保留收合按鈕；標題列顯示所在地圖、座標、既有即時／毫秒狀態，不包含三個遊戲動作。
- 目標地圖移入統計標題列。桌機八個統計同列，掉落區八欄；手機統計兩排四欄，掉落區三欄。此處依歷史 tip CSS 精確恢復。
- 掛機設定八類：掛機、戰鬥、技能、HP/SP、補給、移動／翅膀、恢復、進階。
- 系統設定六類：聲音、戰鬥顯示、介面／主題、寵物、帳號、伺服器。
- 設定欄位權限、儲存 API、指令 handler 與 gameplay 語意均保留。

## 新版能力保留

- `config-editor.js` 的 readonly output、locked guard、數字 input/change 不重建 DOM 的修正完整保留。
- `config-capabilities.mjs`、`config-schema.mjs`、Dashboard API、Controller、Native 均未變更。
- 新版世界地圖分類、確認窗及 Kafra/傳送控制不變。
- 任務 HTML 區塊與基線逐字一致（LF 正規化），SHA256：
  `e26bb9d39f1d8e3fe7a03fe5ea458d791ab1447ffc3607f1d20989abfdc1fccc`。
- 世界地圖 heading 至 arrival toast 前區塊 SHA256：
  `eef873ea36552e529bd7b3422efa0447f475902fe26cedf21213e06da823631c`，與基線相同。
- `app.js` 僅有 LOG 位置文字、掛機目標文字、既有按鈕文字的核准差異；新 gameplay log 與其 handler 保留。

## 驗證

- 原始 `scripts/test-auto-farm-monitor-settings-ia.mjs` 自核准 tip 恢復：6/6 PASS。
- 合併執行 IA、M1 config capability、config schema、player gameplay log、world-map teleport presentation、UI theme：32/32 PASS。
- Active Web entrypoint：PASS。
- 四個變更的 runtime JS/MJS syntax、`git diff --check`：PASS。
- `scripts/test-combat-attack-mode-readonly.mjs`：1440x900 與 390x844 PASS。包含唯讀拒絕、數字 blur 後單擊保存、重新載入、invalid value、鍵盤、array numeric，12 次本機 fixture 寫入。僅調整等待條件與補給分頁開啟，不修改原斷言。
- `scripts/test-auto-farm-monitor-settings-browser.mjs`：完整現行 index/app/CSS 的本機 Chromium 實際互動 PASS，兩個 viewport 各 16 張截圖；八個掛機分類、六個系統分類均可切換，無水平溢出與 pageerror。
- SSE fixture 透過既有 `combat_delta` handler 驗證 LOG 毫秒顯示；31/32ms 僅為本機 fixture，無正式環境延遲主張。
- 外部請求均封鎖。本機 HTTP fixture 無 Production proxy、無 Dashboard runtime、無 DB。測完自動關閉。

初次檢查的環境缺口已分別處理：Playwright 由工作區附帶套件解析；私有資產由 immutable v1.2.0 套件驗證後 materialize，5139 檔、缺失 0、hash mismatch 0。未將二進位資產加入 Git。舊 damage-floats/foldable live harness 因缺少正式 fixture credentials 未執行；本輪不擴張為 gameplay live acceptance。

## 可重現證據

在已完成私有資產 materialize、可解析 Playwright 的 checkout 執行：

```text
node --test scripts/test-auto-farm-monitor-settings-ia.mjs scripts/test-m1-config-capability-gate.mjs scripts/test-openkore-config-schema.mjs scripts/test-player-gameplay-log.mjs scripts/test-world-map-teleport-presentation.mjs scripts/test-ui-theme.mjs
node scripts/test-combat-attack-mode-readonly.mjs
node scripts/test-auto-farm-monitor-settings-browser.mjs
node scripts/test-active-web-entrypoint.mjs
```

本機輸出：`.local/auto-farm-ia-browser/report.json` 及 32 張 PNG，均不提交 public Git。

主要截圖 SHA256：

| 檔名 | SHA256 |
| --- | --- |
| 1440x900-monitor.png | 7adccc2ac86105645bc62ef8d9c8639aa51b9f8bcaf26be9f3c06f9b2f1c0a40 |
| 390x844-monitor.png | af8171bed13ca7360606378ba09410ee82b0293faa4844ee66f5f52946d3610d |
| 390x844-farm-combat.png | a3a77c27f968922beaa40448a12941646526943a614e1f70c6576da1438ee966 |
| 390x844-system-sound.png | f8ee2f33854c75c0fca19283c77d9a96851de087a52bcde04e959f891a1cdd12 |

## 交付邊界

USER_APPROVED_UI_FROZEN = YES

VISUAL_FIDELITY_PASS = YES（已核准結構及本機 Browser 證據）

PRODUCTION_TOUCHED = NO

F_WORKTREE_TOUCHED = NO

PLAYER_STATE_MUTATED = NO

RUNTIME_RESTARTED = NO

本 checkpoint 僅供 Project Control 交付 F 整合；未合併 main，未部署。整合版本仍需 F 的 superset、manifest 與後續正式 Browser acceptance。FINAL_RETURN 等待中控 durable ACK，不在本文件宣稱工作線已正式 CLOSED。
