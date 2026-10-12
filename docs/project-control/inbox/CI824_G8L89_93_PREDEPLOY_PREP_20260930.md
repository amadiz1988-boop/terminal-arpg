# 【CI-824-TW】89～93 發布前準備實證

OWNER = F｜M1 KRM Service Release
F_ROUTE = NOT_RESOLVED
F_RECEIVER_ACK = NOT_RECEIVED
PRODUCTION_TOUCHED = NO
PROJECT_CONTROL_ACCEPTANCE = PENDING

本摘要 supersede 前份 inbox 中「未 push／缺 b8d2a build receipt」的準備狀態；不構成 F ACK、ownership transfer、正式 deployment receipt 或 DONE。

## 已發布且回讀確認的 review source

| 項目 | GitHub branch | exact SHA |
|---|---|---|
| Web89＋92 | codex/ci824-g8l89-92-integration-review-v1 | 1a8d7ec590bf2509a0d2020e92679481f334e7bb |
| Tooling | codex/ci824-g8l89-92-tooling-review-v1 | 3ce6afa3540443583da4f4b546e04be21a38b0c4 |
| PC摘要初始 checkpoint | codex/ci824-g8l89-92-pc-review-v1 | 40d92266acbe5fea6619958b7af92ecaa8f16b86 |

Repository 是已驗證 `amadiz1988-boop/terminal-arpg`；三次非 force branch creation，main未變動。Web delta31檔、tooling7檔、摘要1檔，均 clean；沒有私有 binary delta、secret pattern 或無關 delta。`.local/pc-release-evidence-89-92/github-review-audit.json` 保存 exact path／patch hash 檢查。使用者重開程式後已重新唯讀回讀三個 remote SHA，未重推或重建。

完整 release tuple：Web `1a8d7ec590bf2509a0d2020e92679481f334e7bb`／Native `b8d2a10373df72c9d9f79fa47bfbb540f8ad94e4`／Assets `591f755faef9cc235c2d4d5f009ca072dbcbf7e9`。Native既有 authorized ref `codex/g8l89-teleport-native` 遠端 tip 已回讀吻合。

## Native gate

已先 bounded 查找既有 build receipts，無一綁 b8d2a；唯一一次 fresh canonical builder 輸出：

`.local/pc-native-build-b8d2a-20260930-01/build-receipt.json`

SHA256 `86746374AA7B64239D777E384EEFD53F082E871DC29493F1F04A003858B273A5`。

Release x64、source CLEAN、0 errors／145 warnings、32/32 required suites PASS：offline13、KRM domain7、focused12；Teleport fixture21檢查及 receipts26檢查 PASS。builder合約33/33 PASS。tooling ref／SHA明確綁上述3ce6afa3，config/source inputs／compiled artifacts／test logs 均由 canonical receipt hash 綁定。沒有啟動 runtime、restart或apply。二進位／receipt只留本機 ignored artifact，不進 public Git。

## Composite／manifest證據

S12 FINALIZED fence11＋S15 overlay＋`86430f46d8ca3623af22688beeccb2277c2cf7f5` live canonical；composite唯讀 gate PASS，6067 present、3 absent，current12→next13。

四個 effective live SHA256 已逐檔核對 Production raw bytes，並核對 normalized bytes 等於 canonical Git blob：

| 檔案 | effective live SHA256 |
|---|---|
| dashboard/app.js | CCD80AE70F8D20A54D1D6CA35096201ED0DCEB2D4FE63BCCD9D4A8F36BA1E476 |
| dashboard/index.html | C443363E779AD6E936FE728D5BA042D5EF35C20B91BA345A7FDDE068BB1BB796 |
| dashboard/ro-ui-kit.css | F17B18BC75B2AA4E0C8AAD60DF8AE447DA96C1DEE44A62FE3AEEE806393822CC |
| dashboard/styles.css | 038C3118B443FC6561AEE94BCF9062B73DA340A50C7B1DE9A1E8A5785EFF3525 |

完整表含 canonical Git raw hash、retired preimage及absence，見 `.local/pc-release-evidence-89-92/effective-live-binding.json`。沒有改舊 receipt、退回c823 bytes或force bypass。

manifest6055檔 digest `3476590D601FFA302820ED72551A18E1CC1A62413165106638E34B90CCE8007A`；missing／hash mismatch／unmanifested required／rollback uncovered全0。相對S12 payload只退休已核准JPG並加兩個Teleport backend檔；private immutable package不變。前輪affected tooling38/38、affected harness76/76 PASS仍對應同一tooling SHA；完整Node475 suite曾472 PASS／3 FAIL，三個已由76項affected test驗證窄修，未重跑整個suite。canonical准入要求bounded regression與完整Native required suites，未查到必須重跑全部Node suite的規定；不得宣稱全suite PASS。

`F/45e89061` 的 S16 preflight亦為eligible，但tuple是 `be5756c2／f2eb52a`，manifest6053檔。不能拿它的admission或build receipt當combined tuple的證據。最近durable state仍 `_15`、fence12、lease RELEASED、pending null、drift CLOSED；未發現S16 Production transaction claim／intent。F的source活動不代表他已收到本候選。

本輪完整combined readonly precheck因使用者重開程式中斷、未產出結果，已在回讀以上state／SHA／receipt後補跑；未重推、未重建。完整precheck結果另由本輪final-report與 `precheck-combined-v1.json` 投影，尚未有結果時不得寫PASS。

## 89～93 剩餘驗收分類

| 線 | 立即可做／本輪已做 | 真正依賴 deployment | route／identity或證據缺口 |
|---|---|---|---|
| 89 | combined Git provenance、Native required32 gate、manifest及effective live binding已完成；legal admission結果接續 | SMOKE30／class coverage／contract matrix／full live matrix、Desktop/Mobile Browser | F正式route／ACK；專用角色只能走既有核准test provisioning |
| 90 | 舊307名稱／圖示缺口已與最新prepared/published candidate中央索引比對：23有record/name/icon，284仍缺；供原owner逐項補合法metadata與private admission。核78964bb exact build receipt、item712 cleanup及dedicated fixture／runner準備 | real item712 cleanup、dedicated buy/sell/rejection、nonHub及Browser | 本輪bounded receipt scan未找到78964bb formal receipt，不宣称不存在於其他未授權位置；未找到可正式派原owner route。禁止一般掉落SELL allowlist擴張 |
| 91 | 核runner需要explicit inventoryIndex/costType及setup/cleanup；本輪發現b8d2a仍缺d29ee97c full refine fixture，不能把32-suite內69-check舊fixture當99-check新fixture。後續91候選須整合d29及核exact receipt，不重跑既有99/126/77 | real refine／stale rejection／cleanup residual0、Browser | 真正發布前仍須正確tuple；F/91 source owner正式收件路由待父协调 |
| 92 | combined source／Native Storage focused gate及manifest已準備；保留專用150108身份與既有20/45/15/77/38/19 source evidence，不重跑 | real storage entry/deposit/withdraw、free-ticket/40-Zeny/rejection、cleanup、Desktop/Mobile Browser | F route／ACK與唯一combined部署；不得再建第二Storage successor |
| 93 | exact2614 source中A～F矩陣存在，但auto-farm-validation與scenarios沒有import/consume；fixture只有角色註冊，須原owner在隔離source补A～F executor及合法deterministic setup/cleanup。核19776b3 exact clean Release receipt，缺有效receipt才建一次 | A～F authoritative loop／return/real target/hit及Browser | 本輪bounded receipt scan未找到19776b3 receipt；測試角色先走已核准DB provisioning，不能以signup429宣稱無法準備。Native fixture缺口須owner routing，不能擴權 |

307盤點僅為保存API snapshot與latest source索引差額，不是live PASS。root dirty index內容與published Web candidate Git blobs normalized相同；見 `g8l90-current-index-gap.json`。93 runner矩陣接線判定見 `g8l93-matrix-readiness.json`。尚未把各線無route視為已派工；父可正式派bounded child／既有owner，避免shared worktree、fixture與runtime碰撞。

94保持 `7077d9b7` source promotion候選，不搶本輪；順序89＋92→90/91/93→94。

SOURCE_READY != DEPLOYED != LIVE_PASS != DONE。
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS
MODEL = 使用者指定GPT-6.1 Sol／high／1×；未宣稱已切換既有F執行中模型
