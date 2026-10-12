# G8L-162 Native forward 計畫

PLAN_ONLY。這份文件沒有執行 KRM、部署、重啟、回滾或讀寫 Production lease/state/journal。本輪到兩個 PR 和計畫交付即停止，等中控合併。

## 判定

現有 KRM 支援 `NATIVE_SUCCESSOR` 的 APPLIED forward predecessor。應建立新的 successor release，保留原 owner 與 lease_id，由 `rolloverBegin` 將 fence 40 推進至 41，留下 handoff intent、complete 和新交易 journal。舊交易、sealed bundle 和既有 receipt 不重寫。不需要把 HP60 已知失敗的舊交易假報 PASS 或先 finalize。

這個能力仍需中控為新 release 登記 canonical admission、exact executor、Native SHA、producer contract 與 rollback coverage。只有 source-level 支援已確認；G8L-162 新交易的實際 admission、candidate、bundle 和 live precheck 尚未建立。若中控維持「fence 必須永遠是 40」的限制，現有工具沒有在同一 sealed release 換 Native SHA 的路徑，採用為 BLOCKED。

`recover-runtime` 固定綁定 CI824_KRM_SERVICE_SUCCESSOR_20260928_03、既定 bundle 與 APPLIED rev10，並要求同一套 sealed bytes，不能用來替換本次 rev12 交易的 Native。`resume` 跳過已 COMPLETE 的 Native stage，也不能換 SHA。`v2-preflight` 的一般 offline snapshot 檢查要求 lease/pending=null，會拒絕當前 ACTIVE predecessor；此處應走 APPLIED forward seal gate 與 `v2-precheck`，不能造出空 lease snapshot。

## 已知輸入與證據範圍

以下採使用者 tuple 與既有唯讀 health artifact，沒有再次讀取 Production 控制檔。後續中控須用 collector 更新，若內容已變即重做計畫綁定。

- predecessor transaction：PC10_NATIVE_E783_WEB742_RECOVERY_20261012，APPLIED rev12，fence40。
- owner：HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1。
- lease_id：90a7785d-c967-40e0-963e-249b3ec2a6b9，ACTIVE。
- predecessor journal SHA256：9dcf7a44b96af6213db2a30b092c5b249e9aa450fbbfbe819936dfa0637c2e1c。
- predecessor bundle SHA256：936f5544b767fb886b1dbefebffcc180559a50b90cd4162dfde9d2027cf796a6。
- 原正式 Native：e783ec59ec552f70e7fe1f99b7734810302aec56；map binary SHA256：4f6f03e8d7af83ac30aceb3918d00586bd6f9cf53a039989184aba95e5209a40。
- Web 保留：74290a56ce7015c9b951f713f326bd6625ef9e22；assets 保留：9db78ab0fe3dc974835494c14167578526c538a1。
- config identity 保留：13ecec54499c6435ec1753a8e5168ee455024c33dfb1994be2588a66329c35d6。
- SQL RETAIN，schema_before=schema_after=b74ec1deedd57d472cbdf4d12ec2620919cfd7ae028d1ea1bb80f671d06d2e9e；本批沒有 migration。
- 最後成功 product 仍是 PC10_WEBB634_PRIVATE9DB_NATIVEB5FB_20261012、fence39；其 final receipt 587e98ec86b787b696b21f8fec63e058f0ace655adaf7c1757a4aadfb86cf90c。APPLIED payload e783/Web742 與成功 product 分開記錄。
- 本次 Native PR #1 head：208b9d6a707b12015e4f155e7a628b782a25b94b。中控合併後依 exact origin/main SHA 與 tree 決定可沿用或需重建；不得用不同 SHA 的 receipt 宣稱已綁定。
- 本次 Release x64 source build：PASS、0 error、284 秒；map SHA256=317bbed3f668fd3ff42668ca53782c25d7d8220009a7ca4678eaea912483c649。該 receipt 明記 DEPLOYABLE=false / DEDICATED_IDENTITY_UNBOUND，只證明 source 編譯；正式候選仍需 KRM Native build contract/receipt。

## 後續指令序列

建議 successor id：PC10_G8L162_HP60_NATIVE_FORWARD_20261012。此 id 尚未登記，不可直接執行。下面是工具實際支援的 action/flags；所有輸入路徑必須先由中控的合法 producer 產出，hash 和 SHA 由實際輸出決定。未填入的輸入為停止條件，沒有可宣稱的固定值。

1. 中控合併 Native #1、runner #18，核對 canonical Git ref、exact SHA、capacity、capability superset 與 build identity。新 release kind=NATIVE_SUCCESSOR，predecessor.transaction 指向 APPLIED rev12/fence40，receipt_sha256 填 journal snapshot，predecessor.product 保留原成功 product。producer predecessor spec 綁定 owner、原 lease_id、原 journal/bundle/state/lease/pending hashes 和全部 COMPLETE stage receipts。
2. Web/assets/config/SQL 採 ADOPT/RETAIN；Native 與 symbol/build receipt 綁定新 SHA。正式回復 preimages 應是目前 APPLIED 的 e783/Web742/config bytes，不得誤用 fence39 的 b5fb/Webb634 bytes。
3. 用授權 executor 執行下列命令。此檔只有文字範本，不自動執行。`$executor` 必須是中控登記的 exact tooling checkout；本次研究 checkout HEAD=d0e0ecc7568bc52a891749c14e692d6ae89dad0e，沒有替新 release 授權它。

```powershell
$production = 'C:/Users/Administrator/ghost-island-production/ro-stack'
$owner = 'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1'
$transaction = 'PC10_G8L162_HP60_NATIVE_FORWARD_20261012'
$leaseId = '90a7785d-c967-40e0-963e-249b3ec2a6b9'
# 由中控填入已發布且獲 canonical admission 的 exact executor 路徑。
$executor = '<AUTHORIZED_TOOLING_ROOT>/ops/ro-stack/krm-release-executor.mjs'
# 後續中控才更新 live snapshot。此命令不在本輪執行。
node $executor --action accelerator-collect --production-root $production

# 下列檔案須先由合法 release producer 完成，全部是絕對非 Production 輸入路徑。
$producerRelease = '<PRODUCER_RELEASE_JSON>'
$contract = '<PRODUCER_CONTRACT_JSON>'
$manifest = '<MANIFEST_JSON>'
$buildReceipt = '<KRM_BOUND_NATIVE_BUILD_RECEIPT_JSON>'
$nativeRoot = '<CLEAN_NATIVE_CANDIDATE_ROOT>'
$capacityPlan = '<SEAL_CAPACITY_PLAN_JSON>'
$capacityResult = '<SEAL_CAPACITY_RESULT_JSON>'
$sealedOutput = '<FRESH_NON_PRODUCTION_SEALED_DIRECTORY>'
function Sha256([string]$file) { (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() }
node $executor --action v2-materialize --production-root $production --transaction $transaction --owner $owner --seal-contract $contract --seal-contract-sha256 (Sha256 $contract) --release $producerRelease --release-sha256 (Sha256 $producerRelease) --manifest $manifest --manifest-sha256 (Sha256 $manifest) --build-receipt $buildReceipt --build-sha256 (Sha256 $buildReceipt) --native-root $nativeRoot --output $sealedOutput --capacity-plan $capacityPlan --capacity-plan-sha256 (Sha256 $capacityPlan) --capacity-result $capacityResult --capacity-result-sha256 (Sha256 $capacityResult)

# 封包 hash 決定後，由 producer 完成 cutover release 和 canonical admission。
$release = '<CANONICAL_CUTOVER_RELEASE_JSON>'
$bundle = '<SEALED_BUNDLE_JSON>'
$baseArgs = @('--production-root', $production, '--transaction', $transaction, '--owner', $owner,
  '--release', $release, '--release-sha256', (Sha256 $release),
  '--bundle', $bundle, '--bundle-sha256', (Sha256 $bundle))
node $executor @baseArgs --action v2-precheck
node $executor @baseArgs --action v2-admit
node $executor @baseArgs --action v2-seal
# v2-apply 自動映射 rollover，保留 lease_id 並合法產生 fence41。
# 此步會控制 canonical Native stop/copy/start，必須先取得中控發布接續授權。
node $executor @baseArgs --action v2-apply --execute true --lease-id $leaseId --fence 41
node $executor @baseArgs --action v2-health --execute true --lease-id $leaseId --fence 41

# 此時執行新 TEST_PLAYER 循環、購買/消耗 receipt 核對與真實桌機/手機 Browser。
# API、historical replay、source test 不可代替 Browser。Access 登入阻擋即停止精確回報。
$acceptance = '<NEW_FENCE41_TEST_PLAYER_AND_BROWSER_ACCEPTANCE_JSON>'
node $executor @baseArgs --action v2-acceptance --execute true --lease-id $leaseId --fence 41 --acceptance $acceptance --acceptance-sha256 (Sha256 $acceptance)
# 全部必要 gates PASS 才允許這一步；任何 bug 都先 STOP_RECOVER，回報中控。
node $executor @baseArgs --action v2-finalize --execute true --lease-id $leaseId --fence 41 --acceptance $acceptance --acceptance-sha256 (Sha256 $acceptance)
node $executor --action accelerator-collect --production-root $production
```

每個命令必須檢查 exit code 與 result；前一步失敗後不跑下一步。預期終點是新 successor receipt `result=PROMOTED`、新 journal FINALIZED、lease RELEASED、pending=null、drift CLOSED。舊 APPLIED journal 不等於新 successor 的 PROMOTED receipt。

## 停損與回滾計畫

使用者既有「驗收壞掉就停止、不要回滾」繼續適用。此計畫沒有授權回滾。新測試失敗時保留 ACTIVE lease、OPEN drift、原始 actor/receipt/runtime 證據，不 finalize、不盲目 resume/restart；中控決定 forward repair。

技術回復資料：successor seal/rollover 和 Native authority adapter 保存 exact Native/Web/config preimages 與 hash，SQL、交易及玩家活動保留。Native adapter 的失敗路徑留 STOP_RECOVER，沒有自動重啟或自動回復。

只有中控另行明確授權回滾、已核對新交易 revision 和備份 hash，才可研究以下既有 KRM abort 路徑，不能以手動複製 binary 取代。回復目標為 e783/Web742，仍含已知 HP60 bug，不能宣稱問題修好。新 release 必須證明 old_code_compatible；若設為 false 且已 native start，工具以 KRM_RETAINED_DATA_POST_START_ABORT_FORBIDDEN 拒絕。部分 mutation 或未知外部檔案亦須停止。

```powershell
$revision = <FRESH_VERIFIED_SUCCESSOR_JOURNAL_REVISION>
$abortProof = '<READONLY_ABORT_PRECHECK_RESULT_JSON>'
node $executor --action abort-precheck --production-root $production --transaction $transaction --owner $owner --lease-id $leaseId --fence 41 --revision $revision
# 將完整 precheck 輸出以 UTF-8 保存成 $abortProof，檢查 PASS 和 exact tuple 後才可提出執行決策。
# 另行獲授權後才可執行，這條命令本輪禁止使用。
node $executor @baseArgs --action v2-abort --execute true --lease-id $leaseId --fence 41 --revision $revision --proof $abortProof --proof-sha256 (Sha256 $abortProof)
```

abort 的結果是 ABORTED、lease 仍 ACTIVE，drift reason 為 KRM_ABORTED_SUCCESSOR_RESTORED，不能當作 RELEASED/PROMOTED。後續 closure 或 successor 必須繼續走 KRM；不得自行刪 pending/lease。正式回滾的 live 相容性尚未驗收，屬 NOT_MEASURED。

## 時間估算

已實測本次完整 Release x64 Rebuild 284 秒。從中控合併與 admission 都完成後估算：build/receipt 5 至 10 分鐘、seal/precheck 5 至 10 分鐘、canonical cutover/health 2 至 5 分鐘、玩家循環和 Browser 10 至 20 分鐘，合計 22 至 45 分鐘。這些部署時間為計畫估算，沒有執行；不包含中控合併、授權與互動 Access 登入等待。另行授權的 abort 估算 5 至 10 分鐘，未實測。

## 原始碼依據

研究 checkout：C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline，d0e0ecc7568bc52a891749c14e692d6ae89dad0e。

- ops/ro-stack/krm-release-data.mjs:65-80：NATIVE_SUCCESSOR APPLIED predecessor；180-186：一般 preflight 的 ACTIVE_LEASE guard。
- ops/ro-stack/krm-rollover-admission.mjs:28-76：verifyAppliedForwardPredecessor 的 journal、lease、pending、state、producer 和 COMPLETE stage 證據。
- ops/ro-stack/krm-rollover.mjs:38-199：雙 transaction lock、同 lease_id、fence+1、handoff 與 exact backup，原 journal 只作 hash-bound predecessor。
- ops/ro-stack/krm-release-identity.mjs:177-235：producer input binding 和 KRM Native build tuple，不能用本次 unbound source receipt 直接採用。
- ops/ro-stack/krm-release-executor.mjs:590-606：recover-runtime 的固定交易、rev10 與 sealed bytes；1065-1074：rollover；1115-1119：health/acceptance；1350-1428：finalize/receipt/lease closure；1553-1662：v2 CLI action/flags。
- ops/ro-stack/krm-authority-adapter.mjs:543-608：Native backup、唯一 canonical stop/copy/start 與 durable runtime receipt。
- ops/ro-stack/krm-abort.mjs:49-119,442-543：owned preimages、retained SQL、post-start compatibility guard、ABORTED 後 lease ACTIVE。
- 原 health/cutover artifacts：C:/Users/Administrator/.codex/visualizations/2026/10/07/01a1166b-d3f9-7210-af5d-893ef57d6ba1/next-release-readonly-20261010/hunt-cycle-e783-web427-release-20261012/web742-skill516。
