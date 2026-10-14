# G8L-166 f10：HP60 producer 缺口與 Draft PR

本輪正式部署為 BLOCKED，停止在 producer 前置。原 producer 固定 e783／Web742 和 FINALIZED 前代，沒有 HP60／APPLIED rev12 入口。依使用者「需修改工具就開 PR 到 main 並停在 PR」的要求，只交付工具候選，不自行合併或執行新工具。實際 model=gpt-6 effort=UNKNOWN；環境未提供可查證 effort。

分支：https://github.com/amadiz1988-boop/terminal-arpg/tree/chore/G8L-166-hp60-native-web-release

PR：[Draft PR #25](https://github.com/amadiz1988-boop/terminal-arpg/pull/25)，保持未合併。

前輪報告：[b4f64424](https://github.com/amadiz1988-boop/terminal-arpg/blob/b4f64424d920a6278d30ec3439189e9371df1eec/docs/project-control/G8L-166_HP60_NATIVE_WEB_RELEASE.md)；已合併 [PR #24](https://github.com/amadiz1988-boop/terminal-arpg/pull/24)，main=01d95e56a787c3df6ecc4c1222427c5d8b28a8f9。原 main pin 與 deployment sequence 保留在該歷史版本。

## 證據與修正

原 `prepare-release.mjs` 固定 PC10_NATIVE_E783_WEB427_RECOVERY_20261012、Native e783、FINALIZED rev13；`prepare-release-web742-skill516.mjs` 固定 PC10_NATIVE_E783_WEB742_RECOVERY_20261012、Native e783、tooling56ba。兩者沒有可切換 HP60/APPLIED 的參數。檔案位於前輪已指向的 hunt-cycle-e783-web427-release-20261012 evidence 目錄；本輪沒有執行錯誤交易，沒有聲稱某個未執行命令返回錯誤碼。

新增固定 `hp60-authority-produce` 候選入口，重用原 importHp60Build、restoreKrmSealBinding、verifyAppliedForwardPredecessor、loadKrmSealBinding、sealReleaseData 與 archiveLimits。它只寫新非正式 metadata：native-build-input、native-build receipt、manifest、producer contract/release、seal-inputs 和 producer-evidence。沒有 compiler、runtime copy、Production state/lease/journal/receipt 寫入、restart 或 authority publication。

- 從實際 sealed 前代與 journal/lease/pending/state 生成 APPLIED rev12/fence40 spec，固定 Native208、owner 與原 lease90a7785d。
- 原八筆 build/test evidence、clean Native source、PE x64 binaries 和固定 profile 經既有 importer 重驗；原件保留，新 receipt 僅 READY_FOR_SEAL_NOT_ADMITTED。
- Web/assets/config/SQL 保留原值，補現行 preimage，僅 Native binary delta；保留原 SQL/rollback/data-recovery policy。
- 所有 digest/hash 都從工具實際 bytes 計算；沒有 placeholder bundle digest，真正 cutover digest 仍由 materialize 後的 PR24 prepare 生成。
- fresh output、metadata capacity plan/result、當批明確 archive limits 必須 hash-bound；不繼承前代 caps，不走無上限 legacy seal。seal 再核對真實閉包，原正式 gate 維持。
- producer 加入原固定 executor module graph；合併後必須使用新的 reviewed main SHA/fingerprint，不重用 main01 的 pin。

## 測試與第二個停止點

| 項目 | 結果 |
| --- | --- |
| producer 隔離正反例 | PASS 26/26；實際 binding/rebind/APPLIED verifier consumer。 |
| 直接相關 HP60 producer/publication/binding/build | PASS 117/117，0 fail、0 skip，3233.949ms。 |
| 原208 build evidence import/reinspection | PASS；KRM_HP60_INPUT 指向原 hash-bound seed，唯讀核驗。 |
| 擴大回歸容量 preflight | BLOCK：FIXTURE_FINALLY_REQUIRED，exit1。 |
| npm test／全部KRM | NOT_RUN；依前置失敗停止，沒有修計畫再試。 |
| diff-check／staged structure gate | PASS；staged codeFiles=4、registered=24、violations=0，commit hook PASS。 |
| 正式 producer CLI | NOT_RUN；新程式未合併，不以 fixture 輸入當正式輸入。 |

容量失敗是本輪準備的測試計畫漏 `finallyCleanup:true`。guard 程式在 scripts/storage-budget-guard.mjs:61 要求此欄位；保留原計畫與 BLOCK 結果，沒有更改 guard 或補欄位重跑。直接117項在本次擴大回歸容量檢查之前執行；不宣稱本次容量PASS。新增擴大回歸尚未開始，不能宣稱完整 regression PASS。該限制使本 PR 保持 Draft。

本機證據：.local/g8l166-f10/source-validation.json、test-capacity-plan.json、test-capacity-result.json。本輪 Python importer 測試產生 scripts/__pycache__/local_ingest_policy.cpython-311.pyc；自動核准審查拒絕刪除，僅回傳 blocked by policy。保留快取、不繞過、不納入 Git。

## 正式步驟與驗收

| 步驟 | f10 結果 |
| --- | --- |
| fetch／merge origin/main／普通 push、START | PASS；沿既有單一任務分支與 control-log。 |
| 原 successor producer 前置 | BLOCK；既有入口固定錯誤交易/前代，需工具 PR。 |
| 新 producer 四份正式 seal inputs | BLOCK，NOT_RUN；本輪只產生隔離測試輸入。 |
| hp60-authority-pin | NOT_RUN；f9 PASS 是歷史證據。 |
| hp60-authority-bind／binding檢查／seal容量檢查 | BLOCK，NOT_RUN。 |
| v2-materialize／prepare／publish | BLOCK，NOT_RUN。 |
| v2-precheck／v2-admit／v2-seal | BLOCK，NOT_RUN。 |
| 原lease／fence40→41 apply／health | BLOCK，NOT_RUN。 |
| desktop／mobile HP60、補給往返、CR1／CR2 | BLOCK，NOT_RUN；截圖 NONE。 |
| acceptance／finalize | BLOCK，NOT_RUN。 |
| PROMOTED／FINALIZED、lease關閉、drift關閉 | 未達成；本輪現況 UNKNOWN，未讀寫正式控制檔。 |
| Web6b189292、G8L-158素材排除、private package | BLOCK，NOT_RUN；未產生 Web deploy id。 |
| Web a～g | BLOCK，NOT_RUN：轉蛋／重整還原／藥水／視窗邊界／manifest／HUNT／Health。 |
| Server Control Center | NOT_RUN；沒有 Health、Stop 或 Start 操作。 |

目標 Native deploy id=PC10_G8L162_HP60_NATIVE_FORWARD_20261012，SHA=208b9d6a707b12015e4f155e7a628b782a25b94b。目標 Web SHA=6b18929200250339f9e32c60787006377b5fc0cb。兩者均未部署。指定 lease=90a7785d-c967-40e0-963e-249b3ec2a6b9，本轮未取得或接管。沒有新 final-receipt／PROMOTED 證據。

首頁載入、API p50/p95、操作反應、long task>50ms、掉幀：NOT_MEASURED。KRM_TIMING_SUMMARY=1 在直接測試時設定；測試 duration 是 source validation 成本。正式部署總耗時與每步耗時均 NOT_MEASURED，沒有正式最慢步驟，無法與舊39分鐘比較。START=2026-10-13 04:36:43 +08:00；停止區間與交件耗時另記 DONE／TEMP，不能当部署速度。

## 合併後入口與條件

本段為下一輪指令範本，本輪不執行。先由中控處理 Draft PR 的驗證缺口及審查合併，再在原工作樹的 clean exact reviewed main 呼叫。Published main/authority parent 改變即停止。原 HP60 seed 只作原 build/test evidence 載體，由新 producer 生成正式四份 binding；不把 seed 或 e783 inputs 交給 bind。

```powershell
$env:KRM_TIMING_SUMMARY = '1'
# 填入當次 reviewed main、authority parent、新非正式 output、原HP60 seed與當批已核容量/封存上限。
node ops/ro-stack/krm-release-executor.mjs --action hp60-authority-produce `
  --owner HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1 `
  --transaction PC10_G8L162_HP60_NATIVE_FORWARD_20261012 `
  --production-root C:/Users/Administrator/ghost-island-production/ro-stack `
  --tooling-sha $ReviewedMainSha --authority-parent $AuthorityParent `
  --inputs $OriginalHp60BuildInput --inputs-sha256 (FileHash $OriginalHp60BuildInput) `
  --output $FreshProducerOutput `
  --capacity-plan $ProducerCapacityPlan --capacity-plan-sha256 (FileHash $ProducerCapacityPlan) `
  --capacity-result $ProducerCapacityResult --capacity-result-sha256 (FileHash $ProducerCapacityResult) `
  --archive-limits $ApprovedCurrentArchiveLimits --archive-limits-sha256 (FileHash $ApprovedCurrentArchiveLimits)
# result必須KRM_HP60_PRODUCER_INPUTS_READY；OriginalInputsFile採輸出的seal-inputs.json。
# 再接b4f報告中的pin→bind→seal容量/檢查→materialize→prepare→publish→precheck→admit→seal→apply→health→驗收→finalize。
```

ProducerCapacityResult 必須是原 guard 真實 PASS，加當次 plan bytes 的 plan_sha256；不得偽造結果。Producer output 預算只計 metadata，不產生封存或完整 runtime 副本。seal另用其 exact bundle output plan，批准的 objects/references/physical_bytes maxima 仍由正式 sealer 核查；既有容量與回復規則保留。

## Finding 處置與交件

| Finding | 處置 | 原因 |
| --- | --- | --- |
| 原 producer 固定 e783/FINALIZED | FIX_MINIMAL | 補固定HP60 producer候選，直接consumer正反例PASS，依使用者要求只到PR。 |
| 擴大回歸計畫缺 finallyCleanup | RETURN_TO_USER | 回中控；本輪已觸發明文停止，保留BLOCK，不補欄位重試。 |
| 正式驗收／效能／Web／收尾缺證據 | NO_FIX | producer尚未正式執行且工具尚未合併，全部NOT_RUN，不造PASS。 |
| 刪除本輪Python快取被拒 | NO_FIX | 保留原件，遵守自動核准拒絕。 |

無新增玩法、數值、費用、獎池、UI或資料保存事項需人類決定。中控須處理驗證缺項、審查工具PR、發布新的 reviewed main；本輪不自行合併、部署或重試。只用G8L-166及原分支；本任務工作分支1條，另用control-log，全案活躍分支数UNKNOWN。

LAST_GOOD = main01的HP60 import/binding/admission consumer與f9 pin歷史PASS。
CURRENT = DRAFT_PR_ONLY，DEPLOYMENT_BLOCKED。
FIRST_BROKEN_TRANSITION = OriginalInputsFile之前缺固定HP60/APPLIED successor producer。
ROOT_CAUSE = 現有producer寫死e783與FINALIZED；f9依賴四份尚未生成的HP60 inputs。
MINIMAL_FIX = 固定HP60 metadata producer候選，保留既有驗證器；停在Draft PR。
FILES_CHANGED = HP60 producer／authority dispatch／executor一行分派／producer測試／debug registry／本報告。
TESTS = 直接117/117 PASS；擴大回歸前置BLOCK，npm／全部KRM NOT_RUN。
LIVE_ACCEPTANCE = NOT_RUN。
GIT_CHECKPOINT = 原G8L-166分支普通commit/push，Draft PR到main。
PRODUCTION_TOUCHED = NO。
READY / DONE = NO_FOR_DEPLOYMENT；SOURCE_DRAFT_FOR_REVIEW。
DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_IDS = g8l166-hp60-producer
DEBUG_TOOL_COMMAND = KRM_HP60_INPUT=<原hash-bound seed> node --test ops/ro-stack/tests/test-krm-hp60-producer.mjs ops/ro-stack/tests/test-krm-hp60-authority-publication.mjs ops/ro-stack/tests/test-krm-hp60-binding.mjs ops/ro-stack/tests/test-krm-hp60-build.mjs
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = SOURCE_AND_ISOLATED_FIXTURE 117/117；原208 evidence reinspection；擴大測試前置BLOCK、正式producer未執行。
DEBUG_TOOL_GAP_ID = GAP-G8L166-HP60-PRODUCER
DEBUG_TOOL_CHECK = PASS sha256:ca1daae746ffad2c