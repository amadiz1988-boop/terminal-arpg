# CI824 KRM UI restoration and Kafra composition

REPORT_TYPE = DECISION_REQUEST
WORKLINE_ID = CI824_M1_KRM_CONTROLLED_PRODUCTION_RELEASE_V1
CURRENT_PHASE = UI_FIDELITY_RESTORATION / SOURCE_CHECKPOINT
BACKEND_TRANSACTION_CHANGED = NO
PRODUCTION_TOUCHED = NO
READY_TO_RESUME_KRM_DEPLOYMENT = NO
PROJECT_CONTROL_DECISION_REQUIRED = YES

## 本次授權與界線

原始 continuation：
`C:\Users\Administrator\.codex\attachments\7996ddff-591c-44d1-90a8-99971034cdc9\貼上的文字.txt`。
Merchant / Refine 恢復封版呈現，保留既有 authoritative transaction。

2026-09-28 使用者追加：
「卡普拉版本你就自己按照已知資訊 還有對照精煉 商店的UI配置 去思考合適的配置吧」。
這項授權解除本工作線必須先取得歷史 Kafra approval 才可施工的阻擋。
後續「請把這個主題設定 做在系統設定那邊」指定四個造型選項移到系統設定。
此授權只適用 Kafra 配置，不擴張 Merchant / Refine frozen UI 或 Production 部署授權。

KAFRA_HISTORICAL_FROZEN = UNKNOWN
KAFRA_NEW_COMPOSITION_AUTHORIZED = YES
KAFRA_APPROVAL_EVIDENCE = 上述本對話直接使用者指示
不得將新配置倒推為 `6016b03` 的歷史使用者核准。

## 精確來源

- RELEASE_ROOT: `C:\Users\Administrator\.codex\worktrees\ci824-krm-release-v1\terminal-arpg`
- REFERENCE_ROOT: `C:\Users\Administrator\.codex\worktrees\forge-brothers-refine-v1\terminal-arpg`
- BASELINE: `db00a08cb2d7ad5c9e0d372667c191ed8f704338`
- BRANCH: `release/ci824-m1-krm-services-v1`
- Merchant / Refine approval、原交接報告與差異來源沿用
  [UI provenance audit](ci824-krm-ui-fidelity-hold-v1.md)。

REFERENCE_COMMIT = NO_COMPLETE_FROZEN_COMMIT。
原 worktree HEAD `2aefa4caf0ccfc6557d93f28c7e7f61eaaeb638e` 不含全部交接內容。
本次依交接指定的 visual functions / CSS fragments 取出，原 mixed dirty 檔案保持不變。
下列是本次鎖定的來源 bytes，無法倒推整檔在歷史核准當時的內容：

| 原檔案（REFERENCE_ROOT 下） | SHA-256 |
| --- | --- |
| ops/ro-stack/dashboard/town-service-ui.js | d10c4d067fe5a532d753aef01d6fb660967e9f576628d1cfd0b741113c0cfa92 |
| ops/ro-stack/dashboard/town-service.css | b9662cf1c3977cb92d3f06bc93a7a66057e77c95481031231dd919a42bfd9e11 |
| ops/ro-stack/dashboard/town-service-assets.json | bfbbfe6c01bab844f0f42f3b90c62ec1ae011a20ad819e48a0c0a99f697caff5 |

## 已完成的 presentation 接線

Merchant：L 型商店與道具欄、暖色玻璃、原影片 / poster / 完整語音、買賣分頁、
數量、合計、確定、關閉、聲音開關；手機沿用 640px 場景、16:9 影片、
4.9 秒近景與 6.7 秒退回。原 `.ro-subtabs` 共用規則一併做有界移植，
避免 current base 少了該規則而產生 7px 位移。
成交動畫只接 CONFIRMED receipt + readback；重開不重播上一筆成交提示。
關閉、切頁、頁面隱藏時停止影片、語音與短音效。

Refine：原 minimap surface、16:9 鍛造影片、三格、原按鈕、收合清單、
再次精煉與返回、結果圖、三次敲擊及音效。敲擊 0 / 420 / 840ms、最短 1400ms
為呈現計時，結果只由原 RefineController 已核對的 receipt 決定。
`forgeSparks` 保留原稿粒子散佈用的隨機值；交易與結果程式沒有 Browser RNG。
原 preview fixture、safe-limit table、模擬結果與導航執行器沒有進產品模組。
Inventory / Zeny readback、exact item index / generation 與 command ID 保持原契約。

Kafra：本次新授權配置，左側倉庫、右側人物、下方道具欄；手機保留分類列表、
人物與獨立背包區。既有 37 張圖直接使用，8 個分類 bitmap 直接使用。
點選物品後開啟數量確認，保留原 row 與完整 itemIdentity，不按 itemId 合併。
造型選項只在「系統設定 → 卡普拉造型」；裝置保存選擇，下次開啟套用，
每次開啟才前進一張，同次交易與讀回不輪換。沒有修改原始圖像 bytes。
手機背包 44×44 點擊區，倉庫列最少 44px 高；視窗會避開固定底部導覽。

共用三個入口仍使用 release 已有頁籤，再開啟小地圖服務 surface。
歷史 Town Service minimap marker / 自動走路入口沒有合併；不能宣稱整套入口一致。

## 私有素材

`ops/ro-stack/dashboard/krm-ui-assets.json` 記錄 48 件 exact source path、部署相對
路徑、SHA-256、bytes 與 PNG dimensions：Merchant 3、Kafra art 37、分類 tabs 8。
Kafra output URLs 使用 content hash。來源 provenance 保留在
`kafra-themes-manifest.json`；分類 tabs 有原 GRF / source hash。
Refine 原 private SHA `54929c86afac7396bfd4bf182af20727f4301c01` 的 24 件素材另行
逐檔核對 SHA-256。合計 72 件本機素材核對通過。

所有私有 binary 都在 ignored runtime 路徑，沒有加入 public Git。
可用 `scripts/materialize-krm-ui-reference-assets.mjs --reference-root <REFERENCE_ROOT>`
由明列來源重建 Merchant / Kafra 的本機素材，再以 `--check` 核對。
這是 LOCAL materialization，尚未建立 Merchant / Kafra 的 immutable private release
package，也沒有 Production prestage / manifest promotion。
原廠 Client 的全套行為與字型沒有重新驗收，Kafra 不宣稱 original-client fidelity A。
Skill 列出的舊 ro-ui-* 索引在 release 與上述 reference exact paths 不存在；使用現有
`RO_OFFICIAL_UI_ASSET_POLICY.md`、`docs/ro-asset-index/` 與交接 asset manifests，未全域搜尋。

## 驗證與實際範圍

FUNCTIONAL_PASS = ISOLATED_SOURCE_AND_PRESENTATION_ONLY
PRODUCTION_FUNCTIONAL_PASS = NOT_RUN
PRODUCTION_BROWSER_UI_PASS = NOT_RUN

| 驗證 | 結果與範圍 |
| --- | --- |
| Merchant / Refine / Kafra contract + controller | 54 / 54 PASS；包含 exact identity、generation、receipt/readback、不確定結果及重複送出 |
| Frozen reference comparison | 桌機 1440×900、390×844，同一資料與素材；初始 23 組 selector 的 geometry / font / padding / gap / color 一致 |
| Merchant 媒體 hooks | 4.9 / 6.7 秒 camera class、循環影片與非循環語音、靜音 / 恢復、cleanup 通過；音訊實際聆聽 NOT_MEASURED |
| Refine 操作 | 原清單收合；單一 Native option path 的 CONFIRMED + readback、返回不送交易、完成後關閉重開不重播結果 |
| Refine 原稿 state 比對 | 兩 viewport 的 selected / success 共 7 組控制 geometry 與 font 一致；process、再次只送一次、返回不送出與多 option 停用另驗；此比較中的結果是明示的隔離 receipt fixture |
| Kafra 合併 Browser | 桌機 1440×1000、390×844：存入 / 領出各 2 個、同 itemId 不同 index / refine 保留、連按僅一 POST |
| Kafra 錯誤與生命週期 | INVENTORY_FULL、UNCERTAIN 不在本地移動物品；關閉重開沿同 commandId 查詢，無新增 POST |
| Kafra 系統設定 | 四造型皆可選、localStorage 保存、重新開啟正確套用；倉庫內無造型選擇器 |
| 合併 UI 保留 | skills / gameplay log / original minimap；無水平溢位、無 pageerror |
| 後端不變核對 | 7 個契約 / API / read-model 檔案及 Merchant / Kafra controller 段落與 BASELINE 一致；Native 未修改 |

原始證據，均相對 RELEASE_ROOT：

- `.local/krm-ui-restoration/browser/comparison.json` 與 reference/restored PNG。
- `.local/krm-ui-restoration/integrated/results.json` 與三服務、系統設定 PNG。
- `.local/krm-ui-restoration/source-integrity.json`。
- `scripts/test-krm-frozen-browser.mjs`、`scripts/test-krm-release-browser.mjs` 可重跑。

隔離 runner 的 Refine proxy 明確僅投影一個 fixture option，標記
`SINGLE_NATIVE_OPTION_FIXTURE_ONLY`。它不證明正式多 option 流程，未改 Native projection。
Frozen reference runner 只在隔離路徑載入舊 preview；產品程式無該 import。

## 尚未解除的精確限制

1. **Merchant 多品項合計**：封版可填多列，現 transaction contract 一筆只處理一列。
   現保留外觀與數量，超過一列時顯示提示且不 POST。沒有自行分成多筆扣款，
   沒有將目前限制宣稱為原封版完整功能。多商店也不默選。
2. **Refine 多 option / service / 祝福**：封版沒有新候選的下拉與工具列，
   祝福為預留格。現只在單一明確 option / service 時接線；多個選項會停用送出。
   維持原預留格，未自行增加付費選擇或把某個 Native option 當成使用者選擇。
3. **Refine 風險警告**：原稿用本地 safe-limit table；現契約沒有 authoritative
   `breakOnFailure`。不引入本地 gameplay table；缺該欄位時不推算結果風險，
   因而無法宣稱所有風險 state 與原封版完全一致。需 PC 指定合法資料接線或授權介面變更。
4. **全場景 fidelity / live**：入口 parity、風險 / failure / uncertainty 完整對照、
   真人聽音與正式 Player Browser acceptance 尚未閉合。私有素材 package 與原 Native
   successor promotion admission 阻擋仍在。不能用本次 source / isolated PASS 解除部署 HOLD。

NEXT_MINIMAL_ACTION = PC 對 Merchant 多品項與 Refine option / 祝福 / 風險資訊作出
明確決策；若保留 UI 不變，提供能符合原介面的 authoritative service binding。
若需要新控制，須明確授權該視覺變更。Kafra 歷史 approval 缺口已由本次新配置授權取代，
無需再要求使用者選歷史候選。上述決策前保留候選 checkpoint，不修改 backend / Production。

## 最終欄位

MERCHANT_UI_FROZEN = YES
MERCHANT_REFERENCE = 原 Merchant 交接 + 本文 reference hashes
MERCHANT_UI_FIDELITY_PASS = PARTIAL / NO_FULL_PASS
MERCHANT_FUNCTIONAL_PASS = SINGLE_ITEM_ISOLATED_PASS / FULL_FLOW_NOT_ACCEPTED
REFINE_UI_FROZEN = YES
REFINE_REFERENCE = Forge Brothers 交接 + 本文 reference hashes
REFINE_UI_FIDELITY_PASS = PARTIAL / NO_FULL_PASS
REFINE_FUNCTIONAL_PASS = SINGLE_OPTION_ISOLATED_PASS / MULTI_OPTION_BLOCKED
KAFRA_UI_FROZEN = NEW_COMPOSITION_AUTHORIZED / HISTORICAL_UNKNOWN
KAFRA_REFERENCE = 本次使用者授權 + 本候選 source / Browser evidence
KAFRA_APPROVAL_EVIDENCE = 本次直接對話的配置授權與設定位置指示
KAFRA_UI_FIDELITY_PASS = NEW_LAYOUT_ISOLATED_CHECK_PASS / HISTORICAL_FIDELITY_NA
KAFRA_FUNCTIONAL_PASS = ISOLATED_PASS / PRODUCTION_NOT_RUN
BACKEND_TRANSACTION_CHANGED = NO
GIT_CHECKPOINT = 本報告所在 release branch 提交，以回覆中的 exact SHA 為準
PRODUCTION_TOUCHED = NO
READY_TO_RESUME_KRM_DEPLOYMENT = NO

FILES_CHANGED = dashboard 的 index.html、merchant-ui.mjs、refine-ui.mjs、
kafra-ui.mjs、kafra-ui.css；新增 krm-frozen-shared.mjs、krm-frozen.css、
merchant-frozen-ui.mjs、refine-frozen-ui.mjs、kafra-surface.mjs、kafra-themes.mjs、
kafra-themes-manifest.json、krm-ui-assets.json；Browser tests / asset materializer / 本紀錄。

Production deployment-state 唯讀查核仍為 Web `3b9a02c97befd301b72ecbbe48eb603106181ed6`、
Native `ac00001cb53bb013e52712329bbfae4539739380`。本輪沒有部署、取得 lease、
restart、SQL、Native build 或真實角色操作。這份 state 不替代全檔 drift / health / Browser 驗收。


## 2026-09-28 Kafra Jensen film and glass restyle

使用者於本日直接授權：倉庫改用黃仁勳穿原廠卡普拉服裝的動畫背景，每次開啟換一套服裝，
並具備與商店相同的震撼動作；倉庫視窗改用商店／精煉一致的玻璃風格，格局維持不變。

```text
KAFRA_DEFAULT_THEME = JENSEN (kind=film, 12 costumes from ORIGINAL kafra_01..09, kafra_do01, zonda_01, zonda_do01)
KAFRA_FILM = 1280x720 H.264 8 s, no audio; 0-5 s ambient loop, 5-8 s shock segment
SHOCK_TRIGGERS = Storage open, each new CONFIRMED receipt commandId
COSTUME_SELECTION = OPEN_EVENT_RANDOM_NO_REPEAT (theme key v2)
SFX = superseded by synthesized market audio below
PROVENANCE = kafra-themes-manifest.json JENSEN.provenance; private source Pictures/ROIMG/kafra/JENSEN_FILM
MEDIA_HTTP = content-hash Jensen URLs served video/mp4 + Range via service-entry-media-http.mjs
TRANSACTION_AUTHORITY_CHANGED = NO
KAFRA_PRESENTATION_BROWSER = ISOLATED_PASS (scripts/test-kafra-film-browser.mjs, 1440 / 390)
PRODUCTION = NOT_DEPLOYED
```

2026-09-28 補充：環境音
```text
KAFRA_AMBIENT = Web Audio gapless 30 s traditional-market crowd loop from user-provided videoplayback.mp4 (84-116 s)
KAFRA_AMBIENT_LICENSE = UNKNOWN_USER_SUPPLIED, PRIVATE_ONLY
KAFRA_SHOCK_AUDIO = synthesized soft low thump only, aligned to film 5.18 s hit; ambience ducks
KAFRA_RO_SFX = NONE (user removed level_up and item_pickup)
KAFRA_FILM_ELEMENT = always muted; sound toggle controls ambience and effects
AUDIO_PROVENANCE = see kafra-themes-manifest.json JENSEN.provenance.audio
```

2026-09-28 補充：取消主題選擇、手機體驗
```text
KAFRA_THEME_PICKER = REMOVED (Storage always JENSEN; ORIGINAL/COMIC/KID/MLF art removed from manifest and asset list)
KAFRA_PHONE = 250 px Jensen-centred film crop, host 700 px, 40 px sound button, shock close-up
KAFRA_MOBILE_DATA = ambience 22.05 kHz (1.32 MB, immutable cache); Save-Data skips ambience
KAFRA_BACKGROUND_TAB = film and audio pause when the page is hidden
```

2026-09-28 補充：分類按鈕與手機玻璃
```text
KAFRA_CATEGORY_TABS = drawn glass buttons (vertical on desktop, 8-up horizontal strip on phones); RO tab_item bitmaps retired
KAFRA_PHONE_GLASS = blurred costume poster behind panels, panel alpha 0.30
KAFRA_PRIVATE_ASSETS = 29 (Jensen 26 + Merchant 3)
```
