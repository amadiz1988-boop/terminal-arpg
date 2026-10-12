---
name: ro-asset-index
description: 維護 RO 道具、裝備、技能、怪物、NPC、地圖與紙娃娃的 ID、繁中名稱、alias、素材來源及共用 resolver。用於 RO 內容圖片或名稱查核、索引修改與授權 Client 抽取；一般 UI 樣式調整依當前重製設計處理。
---

# RO Asset Index

修改 Dashboard 中 RO 內容物件的名稱或素材前，先讀相關集中索引。文字基準為 `6e15f1cb`，本版依 G8L-155／G8L-157 修訂，沿用 main 既有索引與 resolver。

## 範圍與權威

- 管理 item、equipment、skill、monster、NPC、map、paper-doll 的 ID、名稱、alias 與 provenance。
- UI 採現行重製設計。原廠 RO 內容素材仍需身份驗證；使用者指定生成圖或自製 UI 素材標示實際來源，不標成 verified Client asset。
- 玩家控制路徑為 Web → SERVER_AGENT／PA → rAthena；OpenKore 僅供歷史語意與繁中名稱參考。本 skill 不授予交易、資料庫寫入、正式部署或服務重啟權限。
- Client／GRF 保持唯讀。抽取輸出指定 worktree 的 `tmp/` 或核定私有目錄；授權素材入庫與發布依現行私有資產政策，抽取完成不等同可推公開 Git。

## 來源順序與衝突

1. 授權 Client：GRF、itemInfo、collection、texture、ACT／SPR／PAL、BMP／TGA／PNG、音效、map、LUB／LUA 與 tables。
2. Repository 鎖定 rAthena：numeric ID、Aegis 名稱、type、class、stat、View ID、equip location、NPC script、map、drop。
3. Repository 鎖定 OpenKore twRO：繁中名稱、alias、map 與歷史 automation 名稱。
4. 前三層缺欄位時查版本相符的官方資料或可信 Wiki，記 URL 與查核日期。
5. 前述來源都缺繁中名稱時保留英文，標記 `translationStatus: "english-fallback"`。

素材身份及呈現名稱依本次核定 Client 快照核對；玩法、數值與指令結果由 rAthena 裁定。衝突保留於 aliases／provenance，禁止用 Client 顯示資料覆寫伺服器權威。

## 必要流程

1. 讀工作樹狀態及相關 `docs/ro-asset-index/` 索引。
2. 依 numeric ID、Aegis／internal name、localized alias 的順序定位物件。
3. 交叉核對 Client、鎖定 rAthena 與 OpenKore 參考，禁止只憑翻譯檔名推定身份。
4. 抽取需求內 GRF entry，保留 archive、internal path、SHA256、尺寸、轉換方法、輸出位置與查核日期。
5. 修改對應的最小索引，經 `ops/ro-stack/ro-asset-resolver.mjs` 呈現；維持集中映射。
6. 執行下列唯讀 validator 與受影響測試，缺件記 `assetStatus: "missing"`，名稱缺件記 english-fallback。

```sh
node .agents/skills/ro-asset-index/scripts/validate-indexes.mjs
```

Validator 只檢查七份索引的 schemaVersion、entries、狀態欄位、grade、aliases 及 provenance；不證明素材檔存在、hash 正確或 Browser 顯示通過。

## 索引與 resolver

七份索引位於 `docs/ro-asset-index/`：items.json、equipment.json、skills.json、monsters.json、npcs.json、maps.json、paper-doll.json。新增欄位前讀 [index-schema.md](references/index-schema.md)。

共用入口為 resolveItemAsset、resolveEquipmentAsset、resolveSkillAsset、resolveMonsterAsset、resolveNpcAsset、resolveMapAsset、resolvePaperDollAsset。回傳 canonical name、asset、source、fallback、translationStatus、assetStatus 與 verificationGrade；missing 回 `diagnosticCode: "MISSING_RO_ASSET"`。

新增圖片路徑必須先入集中索引；有核實繁中名稱時使用繁中。來源無法核實時保持 missing，指定生成圖與原廠內容身份分開標記。

## 驗證等級

- A：原廠 Client 素材及 Client 繁中名稱都已驗證。
- B：Client 素材已驗證，名稱以鎖定 rAthena／OpenKore 核對。
- C：版本相符 Wiki 補缺欄位。
- D：僅有英文 fallback。
- X：身份或素材未解決。生成圖不以 A／B 冒充官方來源。

## 紙娃娃覆蓋

- 覆蓋需求內可取得裝備，包含未穿戴物品，缺件明記 `paperDollAssetStatus: "missing"`。
- Headgear 先依 Client View ID 與 slot，再依 ItemID；共用 View ID 的 ItemID 重用已驗證素材。
- 武器／盾牌依 visual type、job、sex、action 與已驗證 item-specific override；所有角色頁使用共用 resolver／manifest。
- 身體、髮型、頭飾、武器與盾牌 URL 各帶 SHA256 content version；manifest 明確 revalidate，避免混用 stale layers。
- 覆蓋測試包含未穿戴裝備與兩個共用 View ID 的 ItemID。

## 最小依賴與抽取

需求涉及對應類別時才讀 references：

- [pilot-item-icons.json](references/pilot-item-icons.json)：已驗證 Client alias。
- [dashboard-iteminfo-resource-overrides.json](references/dashboard-iteminfo-resource-overrides.json)：ItemID 與歷史 Client resource 對照。
- [dashboard-runtime-item-requirements.json](references/dashboard-runtime-item-requirements.json)：非手寫 catalog 的 runtime-awarded equipment。
- [dashboard-monster-jobname-mappings.json](references/dashboard-monster-jobname-mappings.json)：monster Aegis 與歷史 Client ACT／SPR resource。
- [dashboard-headgear-view-mappings.json](references/dashboard-headgear-view-mappings.json)：View ID、slot、ItemID、sprite stem。
- [dashboard-paper-doll-visual-mappings.json](references/dashboard-paper-doll-visual-mappings.json)：weapon／shield、job、sex 與 item override。

以上 references 保留 `b0f01cf8` 的來源日期與 hash；使用新 Client 版本前重新核實，不將歷史對照當作本次 fresh PASS。

抽取器 [extract-pilot-monsters.ps1](scripts/extract-pilot-monsters.ps1)、[extract-dashboard-headgear.ps1](scripts/extract-dashboard-headgear.ps1)、[extract-first-job-paper-doll.ps1](scripts/extract-first-job-paper-doll.ps1) 來自 `b0f01cf8`。它們會寫輸出，與唯讀 validator 分開執行；先確認 ClientDir、GrfLibraryDir、OutDir、mapping，怪物抽取另需 MapInfoDir。可用參數覆寫歷史預設路徑，缺 GRF DLL／mapping／ACT／SPR 時依工具錯誤停止。

本次只補上述最小依賴；item/headgear builder、全覆蓋 sync 命令與其渲染依賴尚未修復，不列為可用命令。現有 build-pilot-monsters 使用 sharp 與 ro-client-image 模組，先確認依賴再執行。本輪未抽取、生成或發布任何素材。

## 名稱、詳情與交易邊界

Runtime 物品清單、loot 統計及補給規則共用 item resolver。保留 [1]／[2] slot suffix；核實拼法差異以 aliases 與回歸測試維護。

物品詳情從鎖定 twRO itemsdescriptions.txt 對應集中索引，保留換行、僅移除 RO 色碼；來源缺說明時顯示 `【資料不足，無法確認】`。獨立 collection／card 大圖依索引實際 assetRole 及來源尺寸查核，不把放大 icon 當成已驗證大圖。

Card compound 依索引裝備 location、slot count 與 occupied card IDs 判定呈現，保留雙擊使用。命令依 Web → SERVER_AGENT／PA → rAthena 執行與驗證，Browser state 不得自行決定插卡成功。
