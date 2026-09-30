# 【CI-824-TW】89＋92 整合審閱候選；等待 F 正式收件

WORKLINE_ID = CI824_M1_KRM_CONTROLLED_PRODUCTION_RELEASE_V1
OWNER = F｜M1 KRM Service Release
CURRENT_BATON_OWNER = F（本工作未移轉 ownership）
ROUTE_STATUS = PENDING_VERIFIED_RECIPIENT
DELIVERED = NO
RECEIVER_ACK = NO
PROJECT_CONTROL_ACK = NO
PRODUCTION_TOUCHED = NO
READY / DONE = SOURCE_REVIEW_READY / NO

本檔僅為 Git tracked 審閱摘要及待轉送 envelope，不構成 OFFER、ACK、COMMIT、第二份 ledger 或正式 release admission。父端須透過已驗證的 F 工作視窗／canonical 收件機制轉送；本機未找到可驗證 recipient，不能冒充 F ACK 或啟動競爭發布。

## 已完成 checkpoint

- Web：`1a8d7ec590bf2509a0d2020e92679481f334e7bb`，branch `codex/ci824-g8l89-92-integration-review-v1`。以 Teleport `debedb7b` 語義合併 Storage `be5756c2`，保留 `86430f46` Login/Select live canonical 語義。隔離 worktree `.local/pc-release-89-92` clean；尚未 push、尚未 PC 正式接受。
- Native 審閱 tuple：`b8d2a10373df72c9d9f79fa47bfbb540f8ad94e4`，既有 `codex/g8l89-teleport-native`；包含 `f2eb52a` Storage 語義。不得以只綁定 `f2eb52a` 的現有 build receipt 代替此 SHA 的正式 Native gate。
- Tooling：`3ce6afa3540443583da4f4b546e04be21a38b0c4`，branch `codex/ci824-g8l89-92-tooling-review-v1`，基於 F 的 `4c562e40`。只窄修既有 composite live amendment 的退休背景 manifest、隔離測試 fixture／Windows harness，綁定 combined tuple；尚未 push／正式接受。
- 共用工具追蹤 checkpoint：`09ab43d96e0e4f7e89ffc8be5a8f994de9791660`。六個 exact 檔案內容已核對與 published `0795da50` 相同；保留其他既有 dirty 檔案。registry 追加獨立項目仍待 exact hunk 整合，沒有廣域 stage。

## 實測與 durable truth

- S14 已由 canonical cancel-handoff 取消；`cancelled.json` SHA256 `E28698EE1063E9422F4F19D554702AE4922FFC1163BC9A9784A78AEC9B413952`。未再次清理，未手刪 lock。
- Read-only composite-precheck：PASS。S12 FINALIZED fence11 ＋ S15 Web overlay ＋ `86430f46` live amendment；verified-present6067、absent3，current fence12，next13，Production touched=false。工具驗證 PASS 不等於 PC formal acceptance。
- Production state 仍為 `_15`，lease RELEASED、pending transaction null、fence12。canonical health 實測 PASS，login／char／map 各1、OpenKore0；沒有 rebuild、restart、apply。
- 退休背景／composite／manifest preparation 受影響測試38/38 PASS（退休背景9項）。三個 Windows／fixture harness 修正後76/76 PASS。先前完整 suite475項有472 PASS／3 FAIL，三個失敗均由上述窄修解決；未宣稱重跑全 suite PASS。
- Web Storage20、Service45、Service-entry admission19、Scenario runner77 PASS，Teleport source validation／receipt PASS。frozen CSS 既有 FAIL 與 untouched Storage baseline 的 assertion／actual／expected 相同，NEW_REGRESSION=false；沒有改掉 frozen UI assertion。
- Complete manifest6055檔，缺檔0、hash mismatch0、unmanifested required0、rollback uncovered0；6054檔 baseline 只刪已退休 JPG，另加兩個 Teleport backend 檔案。私有素材只 materialize 到 Git ignored 隔離候選，未 commit。
- Manifest digest：`3476590D601FFA302820ED72551A18E1CC1A62413165106638E34B90CCE8007A`。

本機證據（Git ignored，非正式 Production receipt）：`.local/pc-release-evidence-89-92/candidate-manifest-review.json`、`manifest-preparation-result.json`、`composite-precheck-final.json`、`affected-tooling-tests.log`、`affected-harness-tests.log`、`frozen-css-baseline-comparison.json`、`registry-addition.json`、`final-report.txt`。

## F 接續指示

WINDOW = 既有 F 正式發布視窗（recipient 待父端確認）
ROLE = 唯一既有 release owner
OBJECTIVE = 審阅 combined 89＋92 candidate，維持一個 governed Native successor
CURRENT SOURCE OF TRUTH = Production durable state、S12/S15 receipts、86430f46 live canonical、上述 exact checkpoints
WORKSPACE_ROOT = canonical terminal-arpg；兩個 .local 隔離 Git worktree 僅作審閱 source
ALLOWED_PATHS = 既有 KRM tooling／manifest、89/92 source、canonical release evidence
EXACT_FILES_FIRST = 上述 tooling 七檔與 Web merge 六檔；先 review exact diff
FORBIDDEN_SEARCH = 全磁碟／root recursive scan、backup archaeology
DO_NOT_TOUCH = 其他工作 dirty 檔、私有素材 Git、已取消 S14、現行 Production bytes／runtime，直到合法 admission
PHASES = 正式收件 ACK → semantic review／PC accept → GitHub exact refs → b8d2a fresh Native gate → canonical admission/seal/apply/health/acceptance/finalize
STOP_CONDITIONS = 原有 HARD STOP；普通 manifest、harness、receipt 缺陷窄修續行
TESTS = 沿上述最近 PASS 狀態接續；部署後 Teleport live matrix、Storage live acceptance、Desktop/Mobile real Browser
FINAL REPORT FORMAT = SOURCE／TEST／LIVE／DEPLOY／BLOCKER／NEXT／READY／DONE；附 canonical receipt、lease/fence 與 PC ACK

不能以無 active lease 直接推定 F 已移交；不能另起第二套發布。若 F 的 S16已更新，先依最新 durable truth 續接，勿重放本 review candidate。尚缺 GitHub provenance、此 Native SHA 的正式 build receipt、F 正式 route／ACK與 PC acceptance。Backend／Browser live 均未跑，不得標 DONE。

89/92 是本輪 combined candidate；90/91/93 仍 SOURCE_READY／DEPLOY_WAIT，尚未取得各線 live/browser 完成證據。94 `7077d9b7` 保留待後續 promotion，排序89＋92→90/91/93→94，不納入本候選。

LONG_TERM_PRODUCT_DIRECTION = Character Life & Social Simulation
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS（維持 PA execution authority、同一 runtime；沒有新增 Life/Social Director）

模型建議依使用者指定：GPT-6.1 Sol／high；未宣稱變更既有 F 執行中模型。
