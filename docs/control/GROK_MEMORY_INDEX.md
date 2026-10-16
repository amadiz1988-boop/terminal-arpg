# Grok Bot 開發記憶總索引

GitHub 固定入口：[main/docs/control/GROK_MEMORY_INDEX.md](https://github.com/amadiz1988-boop/terminal-arpg/blob/main/docs/control/GROK_MEMORY_INDEX.md)。測試工具見 [GROK_TEST_TOOL_INDEX.md](./GROK_TEST_TOOL_INDEX.md)。本機路徑提供歷史資料定位，讀取其內容仍需 Windows 主機存取能力。

更新日期：2026-10-15，Asia/Taipei。涵蓋 2026 年 9 月底至 10 月中，Codex 與使用者共同確認的 UI、素材、世界樹服務及相關研究。交接整理沿用 G8L-178；本文件不改變該卡原 Done 狀態。

本次只整理文件，沒有實作、部署、建立分支或 worktree。下列工作樹 HEAD、保留 Git ref、檔案存在性為本次讀取結果；歷史測試與人類選定事項保留原日期。正式環境、最新功能驗收及完整遠端同步狀態未重新查核，不由本索引宣稱完成。

## 1. Grok Bot 從這裡開始

1. 先讀目前採用 main 的 `AGENTS.md`、任務最新 Linear 與部署 receipt。以下歷史報告不取代當前權威。
2. 讀 main 的 [HANDOFF_PC10.md](./HANDOFF_PC10.md)，取得 repo、工具、正式機與協作入口。正式機欄位保留 2026-10-13 快照，不能照抄當時的 lease、fence 或部署命令。本機 H 的 `91ce771c` 是歷史版本，main 已經由 PR #40 收錄後續修正版；以連結所指檔案的實際內容為準。
3. 依本索引的主題讀原設計、選定版、manifest 與交接，再視需要讀對應原工作窗。不要整份展開所有歷史。
4. 分清「使用者已決定」「研究提案」「本機／隔離驗證」「正式玩家驗收」「本次只確認檔案存在」。沒有原始證據的項目維持 UNKNOWN／待確認。
5. 本機素材由指定 media／manifest 查閱，不整目錄讀取或打包。私人素材與程式 Git 分開保存，不從未准入預覽直接複製正式機。

測試工具能力、位置、說明書與採用限制集中於 [GROK_TEST_TOOL_INDEX.md](./GROK_TEST_TOOL_INDEX.md)，含 G8L-184 現行手冊、補給／Action Trace、合法 fixture、Browser 與 G8L-97 歷史平台入口。

Grok 必須能讀取這台 Windows 主機的檔案。若其執行端沒有該能力，C／D／E 槽路徑只提供定位，內容仍須由已授權本機讀取端傳回。

## 2. 路徑根目錄

表中的 `H/` 等縮寫均展開為此表完整路徑，斜線後接相對路徑即可定位。

| 縮寫 | 完整路徑與用途 |
| --- | --- |
| H | `C:/Users/Administrator/.codex/worktrees/g8l178-handoff`；本索引及已保存交接／設計文件所在工作樹 |
| M | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg`；歷史 Web 主資料夾，其 checkout 不能自動當成最新 main |
| N | `C:/Users/Administrator/source/ghost-island-rathena`；Native 原始碼與 Hub 工具，讀取前核當前分支 |
| R | `C:/Users/Administrator/.codex/worktrees`；既有 worktree 根 |
| A | `C:/Users/Administrator/Pictures/ROIMG`；使用者提供圖片、生成畫格、影片及音樂的主要來源 |
| E106 | `C:/Users/Administrator/Documents/Codex-Research/g8l106-card-economy-v1`；卡圖、合成 UI 與驗證證據 |
| Q90 | `C:/Users/Administrator/.codex/visualizations/2026/09/30/01a0f1c5-68bd-7773-ac73-f5ac8eb6e936`；商人分類／名稱／圖示與完整回件包 |
| S | `C:/Users/Administrator/.codex/sessions`；原始工作窗 JSONL 或 JSONL.ZST |
| K | `C:/Users/Administrator/.codex/memories`；記憶 registry 與工作摘要，僅作歷史檢索入口 |

Web repo：`https://github.com/amadiz1988-boop/terminal-arpg.git`。Native repo：`https://github.com/amadiz1988-boop/ghost-island-rathena.git`，PRIVATE。素材 repo：`C:/Users/Administrator/source/ghost-island-assets`，PRIVATE。本索引沒有重新驗證目前正式素材 release 的全部 bytes。

## 3. 原工作窗、分支與 SHA

SHA 角色請看「說明」；資料夾目前 HEAD、選定 implementation 與正式發布 SHA 是不同證據。保留 ref 的存在只證明本機 Git 可讀，不代表目前仍有同名遠端或已部署。

| 主題／原工作窗 | 既有目錄或保留來源 | 分支與完整 SHA | 說明 |
| --- | --- | --- | --- |
| PC10，`01a12b4d-544b-7b93-bfc8-b377e045cb89` | H | `docs/G8L-178-pc10-handoff`；`91ce771cda95496973e299aced89b88042875a40` | 本索引施工前 HEAD；原遠端分支已刪除，未重建 |
| 商人分類原 G90，`01a0f1c5-68bd-7773-ac73-f5ac8eb6e936` | `R/g8l90-merchant-tooling` | `codex/g90-merchant-category-f35-20261010`；`0fccd8081d09a0334f266263b4f78a6e3b73a721` | 本次工作樹 HEAD；最新歷史回件指向同一 source |
| 商人來源／工具查核，`01a0ed3d-aea9-7570-a71b-a9c8cf1bc398` | K 的 G8L-90 摘要；Q90 原包 | 查核窗無另行核定產品 SHA | 原 root release 與商品來源核對；不授予後續產品 ownership |
| G106 呈現整合，`01a11573-8fe3-7531-af21-116fa5af67b0` | `R/g106-presentation-integration-20261007` | `codex/g106-cr-supply-test-entry-20261012`；`2060ac96c7342e10152fa3a5cd092cc8b4ba77ba` | 本次 HEAD；根目錄 `HANDOFF.md` 存在 |
| G106 卡片聲光選定版 | `R/ci824-card-synthesis-web` | `codex/ci824-bbonline-card-effects`；`a4ff50ee5be25a769686edc6008997b350586bcc` | 本次 HEAD；定稿報告選定 implementation 是 `2f82a877028d53595e3b721cfe9f579c911a30c3`，不要把後續 HEAD 全當成選定差異 |
| 卡片經濟 Native | `R/ci824-card-economy-native` | `codex/ci824-card-economy`；`54b355c3e4c971edb17ec5ee920baf44873fcfd4` | 本次 HEAD；原 session ID 未單獨核定，以工具 README／決策表定位 |
| 符文研究與七福神設計，`01a11be0-5b25-7011-87fd-2dd535a8bd40` | 原 cwd M；第 7 節 session | 符文盤無核定 implementation SHA；後續轉蛋 ref `codex/gacha-world-tree-entry-v1` 為 `77d438be5c9315b20a0188c44f06e66b90250848` | 同一工作窗的兩項不同成果；符文提案不能由轉蛋程式證明完成 |
| G125 轉蛋後續實作 | `R/g125-krmfix-run` | `feat/G8L-125-gacha-web-transaction`；`8e76c540df996d0a1d6092b1a6bd300b212a815e` | 本次 HEAD；有本機 evidence／temp untracked，僅讀取、不採入本文件提交 |
| 全站玻璃 UI，G8L-95／GAME_UI_GLASS_V1 | H 的 source report；本機保留 ref | `codex/g8l95-game-ui-glass-v1`；`10374a3ad4812ff4372c0df60bfe19fdb1c45c33` | 原 session ID 未核定；report 的 source／isolated proof 與正式狀態分開 |
| UI 主題圖片 | `H/docs/project-control/web-ui-theme-private-asset-release-v1.2.0.md` | 素材來源 Web SHA `be2254139ba41856ebd58f78aa5bd83203985e3a` | 這是該素材 release 記錄的 source art SHA，原工作窗與完整功能 branch 待確認 |
| 黃仁勳倉庫，`01a0e77d-7c83-7381-9dde-2b391d5174d1` | 原 cwd M；本機保留 ref | `codex/kafra-jensen-film-v1`；`6bf015ad6aa16d685f752fa0bfe2338f61d04523` | 原 session 已封存為 `.jsonl.zst`；記錄為隔離驗證成果 |
| Forge Brothers 精煉 | `R/forge-brothers-refine-v1/terminal-arpg` | `codex/forge-brothers-refine-v1`；`462433c42baab3d9d800de2c46fe897b9b09c3db` | 本次工作樹 HEAD；手機方形舞台另有 `codex/refine-glass-square-stage-v1`／`2dd5c0c961ff07107403a6cee6d133d81f25e0e2` 保留 ref |
| 精煉權威／UI 調查，`01a0df36-48e9-7fb2-9bb8-682df9624e3c` | K 對應 refine summary | 早期調查，不能當目前 release SHA | 用於追原需求與 Native boundary；新整合狀態看當前任務 |
| 海姆達爾 A2 | H 的 A2 交接；本機保留 ref | `codex/rainbow-bridge-heimdall-theme-v1`；`3a5284529080c5a8e899f7fa28c22059821efcca` | 原 session ID 未核定；報告另列 private checkpoint `a0937d618522d673395eb2ce761054d20f59f02f` |
| G111 彩虹橋／手機地圖 | `R/ci824-world-tree-npc-template` | `codex/g111-rainbow-world-map-integration`；`2512d0965344d6b65b98fe2483add694b4dc6de7` | 本次 HEAD；不能把此視覺交付當作服務 generator 整批完成 |
| 拍賣 Web 後續 | 本機保留 ref；H 的素材 manifest | `feat/G8L-112-auction-web`；`9293867338096fd787d096c9fdef1a4d79b2d065` | 本次 ref；原七大罪美術工作窗與選定 implementation SHA 未單獨核定 |
| BGM 工作窗，`01a0fd04-c3d4-7d21-8f2e-4a5ea1e93ae4` | `R/ro-style-bgm-playlist-v1/terminal-arpg` | `codex/ro-style-bgm-playlist-v1`；`b8f6b80fd584e3ad65e4da4ad96c3c66e1524cc1` | 本次 HEAD；原 session 已封存為 `.jsonl.zst` |
| 舊 town-service／背景調查 | `R/ui-background-theme-v1/terminal-arpg` | `codex/town-service-ui-v1`；`557f456f74a90b9d61cf4e618cba5626f2de722e` | 本次 HEAD；舊背景方案不能覆蓋後來選定的全站 UI |
| HUNT 接手窗，`01a12b4d-b41e-7753-b815-b4d48185a15e` | `R/hunt-settings-v3-native/HANDOFF.md` | `codex/hunt-recovery-return-20261012`；`0bc395ed3a1befb06cb612439a3ce3e90f15de48` | 本次 HEAD，為歷史交接 checkpoint；不能替代最新部署交易 |

G106 呈現整合曾選定來源 `93dbeeb4b89bbe5c4445ecd8f6f6a6fc62a86161`，以 G112 `20bec6c1afdc56a565bd297ed89b77bb8c632005` 背包成果為基礎。只作原語意整合依據，不直接把兩個舊 tree 覆蓋最新 main。

## 4. 保留的共同設計決策

- 2026-10-12 使用者解除原廠 UI 造型與還原前置要求，採現行重製設計。素材 ID、來源與集中 resolver 仍保留；見 `H/AGENTS.md`、`H/docs/control/G8L-157_ASSET_SKILL_RESTORATION.md`。
- 使用者指定的人物、已選動畫、音色及手機行為，依具名選定版保留。研究比較、效果數值範例與未選草圖不能自動變成需求。
- Web UI 只呈現與送 intent；交易結果、費用、物品與庫存由 Native／rAthena 裁定。動畫結束、HTTP 202、fixture 成功都不等於交易完成。
- 已接受的背包五分類為 `all/consumables/equipment/cards/other`，桌機五排、手機三排；G106 整合明文要求保留 G112 的讀取、布局及動畫節奏。
- 音樂與喇叭／縮小等 UI 控制沿共用 service audio／volume 行為。早期 `masterVolume` 只有 Web 呈現、沒有後端保存的缺口曾回報；當前是否已解決須依新來源與驗收確認。
- 視覺／Browser fixture、功能 source、正式 TEST_PLAYER、使用者目視／聽感、部署 receipt 分開列。只沿用仍適用證據，不重做全部歷史。
- main 是唯一主線；目前 G8L 任務／分支及 Grok Bot 路由依最新規則。索引不喚醒舊 owner、不產生整合、合併、啟停或發布授權。

## 5. UI 與素材主題索引

### 5.1 全站玻璃 UI、角色主題與登入

設計：`H/docs/project-control/game-ui-glass-v1-source-report.md`、`H/docs/project-control/ui-theme-system-v1.md`。
UI：`H/ops/ro-stack/dashboard/game-glass.css`、`ui-theme.js`、`ui-theme.css`、`character-create-glass.css`。
Manifest：`H/docs/project-control/ui-themes-manifest-v1.json`、`web-ui-theme-private-asset-release-v1.2.0.md`、`login-background-lofi-v1-private-assets.json`、`login-background-lofi-v1-provenance.json`，皆在 `docs/project-control/`。

已記錄：四個角色主題加 default；視窗內圖像裁切、文字可讀性、輪替及缺圖 fallback；登入 Lo-fi 有獨立來源表。角色主題素材 release 原記錄有 32 個 derivative，不能當 32 個可選主題。
設計階段差異：舊 UI Theme 文件說明主題與地板背景分開；後來 GAME_UI_GLASS_V1 報告明載不再載入 floor theme。接手看當前 main 的 HTML／樣式採用，不能把兩階段全部疊回。
素材：`A/LOGIN BACKGROUND`；角色主題原圖的 folder/file/hash 在 ui-themes manifest。原始圖片完整根路徑待 source owner 補核，不以 ROIMG 下不存在的角色資料夾填空。
待確認：目前採用版、登入／選角保留範圍、實機音訊與正式玩家驗收；歷史 source report 的 DEPLOYED=NO 不作今天狀態。

### 5.2 世界樹商人，G8L-90

先讀：`Q90/g90-checker-binding-correction-20261010/final-handoff-index.json` 與 `return.txt`。
來源設計：`N/tools/shared-service-hub/README.md`、`merchant-research.json`、`N/tools/pa-command-contract/MerchantNativeContract.md`。
分類：`R/g8l90-merchant-tooling/ops/ro-stack/dashboard/merchant-category-map.json`。
UI：同工作樹的 `ops/ro-stack/dashboard/merchant-frozen-ui.mjs`、`merchant-ui.mjs`、`merchant-ui.css`；API 投影 `ops/ro-stack/merchant-category-projection.mjs`。

已核對分類數：熱門補給 8、消耗道具 15、料理材料 27、武器 106、防具 73、彈藥箭矢 10、技能用品 25、寵物用品 29、生活雜貨 55；合計 348 項、9 類。G90 是任務號，不是 90 個分類。
決策：只聚合既有普通 NPC Zeny 商店商品；保持怪物專屬裝備與精煉材料取得價值。伺服器按需回傳分類，先載熱門 8 項，不能全載 348 再前端隱藏；保留 Native 價格／BUY／SELL／receipt。
素材：`A/商人/ro_style/merchant-mobile-with-123.mp4`、`merchant-ui-assets-manifest.json`、`商人UI設計與部署交接報告-20260927.md`；音樂原始來源 `A/商人/123.mp3`。
商品圖示：`Q90/g90-icon-preparation-20261008/private-delta-package`，含 assets／manifest／provenance；本次已確認 231 張 PNG。另讀同層 `delivery.txt`、`package-manifest.json`。
歷史已完成：source checkpoint、分類／名稱準備與 42 項直接證據。2026-10-10 總索引明列 sourceBrowser=NOT_RUN、liveBrowser=NOT_RUN、productDone=false。
待確認：目前 main 是否已採納、正式素材 custody／admission、現行多商店 scope 與 Native 買賣／Player Browser 驗收。舊整合目錄已不存在時按第 8 節讀 Git object，不新建 worktree。

### 5.3 精煉／Sindri and Brok

設計：`H/docs/project-control/refine-glass-square-stage-v1.md`；原美術報告 `A/SindriandBrok/FORGE_BROTHERS_REFINE_V1_REPORT.md`。
UI：`H/ops/ro-stack/dashboard/refine-frozen-ui.mjs`、`refine-ui.mjs`、`refine-session.mjs`、`refine-ui.css`、`krm-frozen.css`。
素材：`A/SindriandBrok/ro_style/forge_loop.mp4`、`A/SindriandBrok/refine_sounds`；NPC 與 Native 費用／結果另由正式契約核收。
人類決策：選定第三版手機方形舞台，倒影填剩餘空白；桌機布局保留，按鈕玻璃化。原素材與樣式交易權威不混用。
歷史已完成：source 與 mock Browser 桌機／手機呈現報告存在；不代表實際精煉、拒絕零 mutation 或 Production 已驗收。
待確認：現行 Native bridge、精準 inventoryIndex／inventoryGeneration、價格／材料／結果 readback、早期樣式與新 main 的相容性。舊報告的 deployment 指令不再作現行執行入口。

### 5.4 倉庫／黃仁勳 Kafra

UI：`H/ops/ro-stack/dashboard/kafra-surface.mjs`、`kafra-film.mjs`、`kafra-ui.mjs`、`kafra-ui.css`、`kafra-themes.mjs`。
來源表：`H/ops/ro-stack/dashboard/kafra-themes-manifest.json`；交易 `kafra-contract.mjs`。
素材：`A/kafra/JENSEN_FILM/films`、`frames`、`audio`；參考人物圖與 `A/kafra/ORIGINAL` 依 manifest 指定。
人類決策：使用黃仁勳主角、多套卡普拉造型、每次服務開啟換造型且避免連續重複；包含進場及交易後震撼效果。輪換依 open event，不能用 timer 代替。
歷史已完成：`6bf015ad` 來源與隔離桌機／手機成果；記憶摘要記載 54／54 測試、29／29 素材，原始報告需接手者核收，本次未重跑。
待確認：當前素材 manifest、真實存／取與重試冪等、Media Range、手機音訊；原隔離驗收不能計入正式交易 PASS。

### 5.5 卡片合成／五疼遊戲，G8L-106

先讀：`R/ci824-card-synthesis-web/docs/project-control/g8l106-card-alchemist-closure-20261006.md`、`g8l106-selected-release-handoff-20261006.md`、`g8l106-bbonline-card-effects-20261006.md`。
UI：該工作樹 `ops/ro-stack/dashboard/` 的 `card-synthesis-ui.mjs`／`.css`、`card-synthesis-reveal.mjs`、`card-synthesis-effects.mjs`、`card-synthesis-particle-preview.mjs`、`card-alchemist-film.mjs`／`.css`、`card-synthesis-pools.json`。
決策：粒子 v7、三張卡可視寬度、去除高速 blur、十五秒輪轉、五種停格、單一 650 Hz 過卡音源；最多八條可見拉霸；Native receipt 決定結果，7:3 裝飾過場比例不決定 RNG。
合成師：使用者 2026-10-06「就先用這個版本吧」；五疼遊戲八秒影片、開場與結果關閉後震撼、六句台詞、液態玻璃；桌機視窗左／角色右，手機角色上／視窗下。
素材：`A/card-alchemist/WUTENG_FILM/films/wuteng-loop.mp4`、`wuteng-poster.jpg`、`wuteng-bgm.mp3`；原畫格 `frames/idle.png`、`greet.png`、`shock.png`，製作腳本 `film.py`。
卡圖：`E106/card-art-private-candidate` 與 `E106/index632-private-admission.json`；Web path／原來源／hash 以 manifest 為準。
BBOnline：`D:/BBOnline-extracted/card-synthesis/README.txt`、`assets.json`、`audio/EFF32-high-kept-650Hz.wav`、`audio/EFF33.MP3`、`textures/`。未採用的聲音試作與紅框光效不自動加回。
歷史已完成：選定呈現與 direct tests／部分 isolated Browser；報告保留原 FAIL／NOT_RUN。證據集中 E106，本次沒有把舊統計改成新 PASS。
待確認：當前 accepted implementation、卡片經濟與 Native 真交易、三池全流程、手機音訊、弱網與素材准入；G114 介面完成不能代替 G106 卡片產品完成。

### 5.6 卡片符文盤研究

原工作窗：第 7 節 `01a11be0`，第 10 行是人類原始構想，第 43 行是完整提案。
參考圖與筆記：`C:/Users/Administrator/.codex/visualizations/2026/10/08/01a11be0-5b25-7011-87fd-2dd535a8bd40/mm2ro/README.md`；同目錄 `00.jpg` 至 `25.jpg`，本次確認共 26 張。
既有經濟：`R/ci824-card-economy-native/tools/card-economy/README.md`、`card-pool-decisions.json`、`out/card-pool-classification.csv`。檔名是連字號形式，不沿用舊摘要的 underscore 拼法。
Native 重用入口：`N/db/re/item_combos.yml`、`N/src/common/mmo.hpp`（本次可讀 `MAX_SLOTS=4`），及既有卡片合成權威／receipt／idempotency。
提案內容：獨立於裝備插卡的符文盤、標籤／具名／順序配方、狩獵／防禦／輔助／自身 BUFF／隊伍共鳴；示例點數、3／4／5 格與效果都不是已確認產品數值。
已完成：研究對話與外部圖片筆記可讀。未找到符文盤專屬 UI 定稿、implementation SHA 或素材包；前節卡片合成 UI 只能作重用參考。
待人類確認：卡片消耗或可取出、固定格數及解鎖方式、配方／點數／平衡、PvP／WoE 規則。普通裝備套卡誤觸與 ordered recipe 能力仍須原範圍研究，不能直接宣稱 item_combos 足夠。

### 5.7 七福神轉蛋／零福與波旬，G8L-125

設計：`R/g125-krmfix-run/docs/project-control/world-tree-gacha-v1-report.md`；H 亦保存該歷史報告與 `world-tree-gacha-v1-private-assets.json`。
UI 原型：`R/g125-krmfix-run/ops/ro-stack/dashboard/poc/gacha-v1/` 的 `check.html`、`index.html`、`app.js`、`styles.css`、`gacha-client.mjs`；原型不等於正式 Native 交易。
素材：`A/gacha-lucky-gods/films`、`frames`、`item-icons`、`manifest.json`、`pools.json`、`share-gif-20261009`；兌換背景在 `A/hunt-exchange-zerofuku/films`、`frames`、`manifest.json`。
決策：世界樹選單新增轉蛋入口；七台機台；兌換背景為零福與波旬；手機縮小收到下方，震撼鏡頭保持兩人臉可見。費用／獎池／機率沿原已確認規格，新變更由人類確認。
歷史已完成：研究窗後續轉蛋 source `77d438be` 與動畫／GIF；本次存在的後續 worktree HEAD 是 `8e76c540`，不能由歷史 report 的「交易未實作」推論今天功能不存在。
待確認：當前 G125／G171／相關 successor 採用、真實兌換與抽獎、重試冪等、正式素材 release、desktop／mobile acceptance；本索引未操作正式角色或機台。

### 5.8 七大罪拍賣 UI

來源：`H/docs/project-control/world-tree-auction-v1-private-assets.json`；配對當前 G8L-112／G8L-133 回件與保留 ref，不整包套用舊拍賣候選。
素材：`A/auction-sins/films`、`frames`、`manifest.json`、`share-gif-20261008`；有角色影片及音樂原始檔。
決策資料：manifest 依 Asia/Taipei 星期安排傲慢／憤怒／嫉妒／貪婪／色慾／暴食／怠惰及 BGM 排序。
已完成：本次查到素材與來源表；manifest 自述驗證範圍只有存在、大小、hash、weekday playlist，`publicGitTracked=false`、`redistributionLicense=NOT_VERIFIED`。
待確認：原美術工作窗、選定 implementation 與新版 catalog／readback 相容性、目前正式玩家流程；素材表不替拍賣交易或散布准入背書。

### 5.9 彩虹橋／海姆達爾／世界樹

設計：`H/docs/project-control/a2-heimdall-final-source-integration-v1.md`、`g111-rainbow-private-assets.json`。
UI：`H/ops/ro-stack/dashboard/heimdall-media.mjs`、`service-entry-heimdall.mjs`、`world-map-teleport-presentation.mjs`、`world-map-grid.js`。
素材：`A/海姆達爾`、`海姆達爾_大圖`、`海姆達爾_傳送動畫`、`海姆達爾_驗收`；`A/世界樹/worldmap-bg.webp`。只按 report／manifest 選 bytes，沒有重產或部署。
決策：媒體只呈現；Native arrival／currentMap 才證明抵達；影片完成或失敗後進目的地等待提示，不能靠固定 delay 宣告抵達。G111 手機圖與目的地清單保留各自版面。
歷史已完成：A2 source 與 isolated Browser、G111 手機布局；今日補給回狩獵與黑畫面問題以最新 bug／玩家證據判定。
已核缺口：舊 A2 報告的 `C:/Users/Administrator/source/ghost-island-assets/heimdall/v1` 根目前不存在；來源 checkpoint `a0937d6` 與部署目標留在舊報告。接手先查保留 Git object／新資產位置，不直接拿 ROIMG 影片冒充相同 bytes。

### 5.10 轉職／Valkyrie、音樂與寵物

Valkyrie：`H/ops/ro-stack/dashboard/valkyrie-film.mjs`／`.css`，原始素材 `A/valkyrie/VALKYRIE_FILM`。G106 原呈現整合含轉職場景；真實轉職 eligibility／Native authority 看目前 G108，不以影片證明成功。
BGM：`R/ro-style-bgm-playlist-v1/terminal-arpg/docs/project-control/custom-bgm-v1-private-assets.json`；共用 UI 在 `H/ops/ro-stack/dashboard/service-audio.mjs`。原工作窗有素材分離／等待發布安排的歷史紀錄，本次不恢復排程或部署。
音樂實體：`E:/G8L BGM/06-game-ready` 已確認存在；原音樂／參考在 A 與 `A/奧丁之眼`。檔名、增益處理與 game-ready 成品依 BGM manifest，不把每個原 MP3 當成待部署版本。
寵物：`A/御三家`；來源 manifest、原始／可重建分類見 `H/docs/control/G8L-155_ASSET_REPORT.md`。記憶中的小火龍 ro-v3 為局部原型，完整 species／動作／方向／Browser 選定待確認。
待確認：上述後續選定版、原工作窗與接入狀態；本索引不啟動素材生成、BGM 處理或寵物重製。

### 5.11 RO 內容索引、私有素材與共用入口

內容索引：`H/docs/ro-asset-index/` 的 items、equipment、skills、monsters、npcs、maps、paper-doll JSON；共用 resolver `H/ops/ro-stack/ro-asset-resolver.mjs`。
規則及工具：`H/.agents/skills/ro-asset-index/SKILL.md`、`H/docs/control/G8L-155_ASSET_REPORT.md`、`G8L-157_ASSET_SKILL_RESTORATION.md`。
已完成：G157 修訂入口保留 ID、來源、alias、集中 resolver 與 missing，移除原廠 UI 前置；不是整份舊 tree 還原。G155 是歷史 307 檔案實例盤點，不表示全機素材總數。
待確認：各圖示、卡圖、角色主題與影片目前 pinned package／manifest／consumer；只讀來源不能代替正式素材准入。

## 6. 接手時集中處理的待確認事項

| 問題 | 保留的依據／下一步 | 層級 |
| --- | --- | --- |
| 符文是否消耗、格數、配方平衡、PvP／WoE | 原研究窗與第 5.6 節；先集中取得人類功能決策 | 人類產品決策 |
| 原 UI 主題、Glass、海姆達爾、七大罪的部分 session ID／選定版未齊 | 按已有 Workline、ref／SHA、report 定位原回件；缺欄保持待確認 | 歷史追溯 |
| 舊主題與新全站 Glass 相互衝突 | 對比當前 main 實際採用，不恢復已退休 floor／原廠 UI 要求 | Source 採用 |
| 最新已上線 UI／素材／交易是否等於候選 | 讀最新 Linear 與 Git／runtime receipts；本次沒有量測 Production | 正式驗收 |
| 卡片合成、轉蛋、拍賣的真實交易／裝飾動畫分界 | Native command＋receipt＋revision＋readback；不用 preview／動畫猜結果 | 玩家功能 |
| media Range、首開延遲、音量保存、手機音訊 | 沿現有直接測試與當前允許的 Browser scope 核對 | 體驗驗收 |
| 舊 private heimdall 根已不存在 | 用原 SHA／manifest 查現有 asset 根；保留缺口 | 素材追溯 |
| Grok 無本機讀取能力 | 由已授權本機 reader 讀指定文件／摘要；不擴散 secret 或整包素材 | 接手入口 |

## 7. 原工作窗與記憶檢索

先讀 `K/MEMORY.md` 的相關主題，再讀它指向的摘要。摘要會過時，作定位用；新收據或具名後繼裁示優先。不要修改 Codex memory files。

| 工作窗 | 原始紀錄／可讀替代 |
| --- | --- |
| 符文研究、MM2RO 圖片、七福神設計 | `S/2026/10/08/rollout-2026-10-08T22-17-30-01a11be0-5b25-7011-87fd-2dd535a8bd40.jsonl` |
| G90 商人分類／完整回件 | `S/2026/09/30/rollout-2026-09-30T18-04-02-01a0f1c5-68bd-7773-ac73-f5ac8eb6e936.jsonl`；優先讀 Q90 的 return／index |
| G106 呈現整合 | `S/2026/10/07/rollout-2026-10-07T16-20-57-01a11573-8fe3-7531-af21-116fa5af67b0.jsonl`；`R/g106-presentation-integration-20261007/HANDOFF.md` |
| 黃仁勳 Kafra | `S/2026/09/28/rollout-2026-09-28T18-09-15-01a0e77d-7c83-7381-9dde-2b391d5174d1.jsonl.zst`；K 的 `2026-09-28T10-09-15-hRPr-kafra_jensen_huang_animated_storage_ui.md` 摘要在 rollout_summaries |
| BGM | `S/2026/10/02/rollout-2026-10-02T22-29-03-01a0fd04-c3d4-7d21-8f2e-4a5ea1e93ae4.jsonl.zst`；依 K 的同 thread_id 摘要定位 |
| PC10 | `S/2026/10/12/rollout-2026-10-12T12-27-22-01a12b4d-544b-7b93-bfc8-b377e045cb89_01a12e5d-80d2-7912-a0c3-d5e71ee42ffa.jsonl` |
| PC9 決策 | `C:/Users/Administrator/Documents/Codex-Research/pc9-backup-migration-20261003/pc9-g31-next-admin-operation-package-20261004.md`；同目錄 `pc9-to-next-control-handoff-20261011.md` |

`.jsonl.zst` 為 Zstandard 封存，原 `.jsonl` 消失不等於對話資料不存在。使用支援封存的 reader 讀取對應必要段落；本次未解壓成新的整份歷史副本。

## 8. 路徑失效時的只讀找回方式

先使用已存在 repo 的 Git object，不另建 branch／worktree。以下只讀範例以 H 為 Git object database；Native 與 private assets 換成各自 repo。

```powershell
git -C C:/Users/Administrator/.codex/worktrees/g8l178-handoff show 0fccd8081d09a0334f266263b4f78a6e3b73a721:ops/ro-stack/dashboard/merchant-category-map.json
git -C C:/Users/Administrator/.codex/worktrees/g8l178-handoff show a4ff50ee5be25a769686edc6008997b350586bcc:docs/project-control/g8l106-card-alchemist-closure-20261006.md
git -C C:/Users/Administrator/.codex/worktrees/g8l178-handoff show 6bf015ad6aa16d685f752fa0bfe2338f61d04523:ops/ro-stack/dashboard/kafra-themes-manifest.json
```

索引的 source SHA、保留 branch 名及素材 manifest 足以縮小查找。Git 沒有該 object 時如實記缺口，交現有 owner 查原 remote／private package；不拿相似圖、舊 checkout HEAD 或口頭描述替代 exact source。

## 9. 給 Grok Bot 的接手指示

> 先讀現行 main 的 AGENTS 與本索引，再讀本任務對應的最新交接、選定版及素材 manifest。保留人類已選 UI、動畫、音色與手機行為；未定功能集中列待確認。按原工作窗與 SHA 找 LAST_GOOD，沿已完成且適用的直接證據處理新差異。研究、fixture、source、正式 Player、Browser、人類目視及部署證據分開，不依舊狀態重新派工、重做或恢復部署。完成本次資料核收後，由你依目前合法任務與 owner 路由接續；此索引本身只授資料定位。

## 10. 本次檢查與 Git 交付

- 現有任務分支：`docs/G8L-178-pc10-handoff`；本文件前父 SHA `91ce771cda95496973e299aced89b88042875a40`。本文件最終 commit SHA 由當次回報及 CONTROL_LOG／Linear 記錄，不在檔內遞迴更新自身 SHA。
- 開始日誌：`origin/control-log` commit `b2173967f7e3135608b19c6152ecae83d1c07f9d`，已同步 G8L-178。實際 session 記錄 `model=gpt-6.1-sol effort=xhigh`，模型建議不等於切換。
- 僅新增本檔；既有 HANDOFF_PC10、程式、素材、secret、正式機、未追蹤 hooks 均保留。無 branch／worktree 新增。
- 檢查範圍：UTF-8、Markdown、檔案與原 session 存在性、指定 Git ref／SHA、商品分類數及文件 diff。沒有重跑歷史測試、Player／Browser／Native、materializer、build、部署或全素材 hash。
- 原 `origin/docs/G8L-178-pc10-handoff` 已刪除；依使用者不新增分支要求，不為推送重建該遠端分支。文件先保存並在既有本機分支提交；正式納入 main 由 Grok 在現有合法路由處理。
- 全專案進行中分支數未盤點。文件交付完成不把商人、符文盤、卡片、轉蛋、拍賣或其他產品任務改成 Done。

## 11. 回應延遲量測工具（G8L-211）

- 位置：`tools/g211-latency/`（說明見該目錄 `README.md`）。量「DB/伺服器狀態變化 → 畫面實際改變」的端對端延遲，分 390/1280 寬、0/1/多人（10、41）觀看負擔，記 p50/p95/max。
- 怎麼跑：`npm install`、`npx playwright install chromium`、`node verify-accounts.mjs`，再 `node measure.mjs --pid <PID> --base http://127.0.0.1:8788 --levels 0,1,10 --widths 1280,390 --out <新資料夾>`；多角色「修改前／修改後」用 `after-run.ps1 -PID <PID> -URL <base> -OutDir <新資料夾>`。憑證只從 `RO_SECRETS_DIR`／env 讀，不進 repo。
- 測試角色：只用 `is_test=1`，不碰 150075；`roster.json` 是固定名單，前後兩輪用同一份名單和 `scenario.mjs`；每個角色只開一個觀看視窗（10 人要 10 個不同角色，41 人要 41 個）；不足時用 `provision.mjs` 走正常註冊／創角補足。劇本需要另行授權的 GM fixture 窗口（≤30 分鐘、寫 START/RESULT、關後確認回 503），不可與其他量測重疊。
- 以後直接重用這套工具，不要重做。
