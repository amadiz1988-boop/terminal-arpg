# G106：Cursor 接手

2026-10-12。最新人類指示由 PC10 轉達：收尾後搬至 Cursor；完成可安全的小段，保存現況並停止。原持續擴展指令已被取代。

## 工作位置與版本

- 名稱：G106，Web presentation／ammo／CR supply test-entry。
- 原 worktree：C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007。
- 原分支：codex/g106-cr-supply-test-entry-20261012。
- origin：https://github.com/amadiz1988-boop/terminal-arpg.git。
- Web742：74290a56ce7015c9b951f713f326bd6625ef9e22；父版：4272b63059566e18898a79be4dd179f1014bd54d。
- 本次只新增 HANDOFF.md。交接提交 SHA 以本分支最新 git log -1 --format=%H -- HANDOFF.md 取得；精確 SHA、push 與 origin 回讀另交 PC10 集中回件。
- 修改前 tracked source／index 無差異；保留既有 untracked public/ro/client/effects/。
- 本 worktree 的專用 Git index 位於 .git/worktrees/g106-presentation-integration-20261007/index；共用主目錄 index／HANDOFF 未操作。

## 已完成

1. Web742 修正 Bullet13200 的 Web category 為 equipment，恢復普通裝備入口；沿用 server-resolved identity、index／generation、Native command 與最終回執。QUEUED 仍不能計入 CONFIRMED。
2. CR1／CR2 Admin 補給設定入口已在祖先 e25e1b70b43750dcd801df2df9dd2b132063548c 實作 snapshot／prepare／restore、CAS 與 Native policy 讀回。quantity 子版427將 minAmount／maxAmount 改為 Native 1..30000 數量；CR2 stock300 可設 min301／max333，HP60%保持原值。
3. 原 UI 來源含右上角卡片合成師／五疼遊戲文字移除（2e5c2c51）及三個原版藥水圖示還原（b634297d）。歷史真正 Player Browser 驗收收據已保存，適用範圍限各收據來源／角色／日期。
4. 補給提示／動畫與合法 Browser 登入交接已完成只讀來源查核，交 PC10；未新增 UI 或 auth 功能。

## 未完成與已知風險

- Web742 的本次 HUNT 正式採用、部署 receipt、健康與 CR1／CR2 完整真實玩家驗收：本次未查，UNKNOWN；來源完成不能換算成部署或 Browser PASS。
- Ammo：待原 owner 在正式採用後核對 fresh index／generation、Native CONFIRMED／result revision、ammo bit0x008000 與真 Browser 狩獵。G106 沒有實際裝備或操作角色。
- CR supply：新入口 Admin Browser／live Native／真正補給、返程、恢復掛機及 restore 均 NOT_RUN。HTTP202 僅為待確認，需 final command／revision／exact actor／policy readback。
- UI 提示缺口：app.js 忽略既有 supplyReason，沒有「觸發補給條件」「前往世界樹補給」映射；SUPPLY_ITEM_LOW 沒有藥水品項／門檻詳情，UI 不可推造。
- 動畫缺口：影片結束保留 waiting overlay，等待選定地圖且 AUTO_FARM 才解除；手機有來源定義的全畫面黑背景。實際可見文字、時序與黑畫面持續時間仍 NOT_RUN。最小 UI 提案只在來源報告，尚未實作。
- CR2 登入：正常玩家表單 POST /api/account；既有 Admin support UI 僅能在同一個已通過 Cloudflare Access 的 Browser 建立 session，再導航同來源 /index.html。Admin host 的 / 會回 server-ops。Cookie 為 HttpOnly／host-only，切換來源不會帶入。
- localAdmin API 的 Set-Cookie 留在其 HTTP client；742沒有將該 session 一次性交接至隔離 IAB 的既有表單／endpoint。sessionId／username 是 metadata。PC 所報當時 Admin Browser 顯示 Access sign-in；CR2 現有正常登入憑證可用性【資料不足，無法確認】。
- 不以 evaluate／cookie setter、偽造身分、SQL、is_test／password 變更或放寬 support allowlist 取得驗收。Discord link／guild gate 照原規則。
- Registry checker 曾因 canonical C 預設路徑找不到3個 W-only runner而 FAIL；同一 checker API 顯式 root=W 後 PASS。詳細記錄保留在 ammo 收據，未修改 checker或共享 registry。
- W 的 AGENTS 為歷史大檔，docs/ARCHITECTURE.md 含已退休 OpenKore runtime 敘述；接手以最新人類指示、canonical policy與當前 source 為準，維持唯一 runtime／OpenKore0。本次未修改這些歷史文件。

## 測試與驗收

既有來源保持742且 tracked clean；沿用未受文件變更影響的有效結果。本輪只做文件／路徑／hash／版本／staged diff驗證，沒有重跑 gameplay、Browser或部署。

| 項目 | 狀態 | 證據界線 |
| --- | --- | --- |
| Ammo parent427重現 | FAIL，預期 | category etc != equipment，API入口0 checks；歷史 red |
| Ammo修正 | PASS，7 checks | 真實函式配 doubles；Native／SQL未執行 |
| 既有負重投影 | PASS，6 checks | SOURCE actual functions with doubles |
| quantity427 CR supply | PASS，每模式188 checks | SOURCE_SYNTHETIC；healTotal關／開兩模式 |
| Admin入口父版 | PASS，每模式158 checks | 後續採用含quantity427的742，不能只用e25 |
| Fixture／support／auth／HUNT settings | PASS | 原source-tests；auth5 tests、HUNT49 checks |
| Ammo syntax／diff／structure／正確W root registry | PASS | 既有ammo來源收據；structure violations0 |
| Support只讀查核 checker | PASS | NON_RUNTIME_CHANGE；不代表Browser/auth runtime |
| 原圖示／角落文字與負重真Browser | 歷史PASS | TEST_PLAYER2000163／150105，不能代替CR2 |
| 新CR設定／ammo Native／CR Browser／補給提示動畫 | NOT_RUN | 無本輪角色、HTTP、Browser或Production操作 |
| 本次HANDOFF | PASS | 10個檔案連結／9份證據hash／SHA祖先／staged diff；origin結果見集中回件 |

只供接手重現的命令，於上述 W 執行：

~~~powershell
node scripts/test-hunt-live-weight-projection.mjs --ammo
node scripts/test-hunt-live-weight-projection.mjs
node scripts/test-cr-supply-config-test.mjs
~~~

第二個healTotal模式沿既有source-tests的 PA_HUNT_SAFETY_V1_ENABLED=1 執行方式。這些都是source runner，不啟第二 runtime。

## 重要檔案與證據

來源入口：[dashboard.mjs](C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/ops/ro-stack/dashboard.mjs)、[CR transport](C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/ops/ro-stack/cr-supply-config-test.mjs)、[CR contract](C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/docs/project-control/cr-supply-config-test-entry.md)。

直接驗證：[ammo／weight runner](C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/scripts/test-hunt-live-weight-projection.mjs)、[CR runner](C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/scripts/test-cr-supply-config-test.mjs)、[ammo finding](C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/docs/debugging/findings/2026-10-12-ammo-entry-source.md)。

UI／auth查核位置：[app.js](C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/ops/ro-stack/dashboard/app.js)、[media](C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/ops/ro-stack/dashboard/heimdall-media.mjs)、[Admin support UI](C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/ops/ro-stack/dashboard/admin/server-ops.js)、[support authority](C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/ops/ro-stack/support-session.mjs)。

本機證據根 E：C:/Users/Administrator/.codex/visualizations/2026/10/07/01a11573-8fe3-7531-af21-116fa5af67b0/cr-supply-test-entry-20261012。下列路徑相對 E；保持外部證據原位，未把整份歷史或runtime複製進Git。

| 本機證據 | bytes | SHA256 |
| --- | ---: | --- |
| source-receipt.json | 5896 | c8203d55b4b3d71fc5ad8ff9d589a2cc9cace145741ebc24be3114eb677255e4 |
| quantity-fix/source-receipt.json | 4332 | a7415439e0181ac4f4cf59844bb1c8541fdda05b1b63bce24279894be15e5764 |
| ammo-entry-fix/source-receipt.json | 8753 | 7033a1a03758f5855880299387125a44a1643e895f7e69376b07a0cd0af9caeb |
| ammo-entry-fix/supply-animation-readonly.txt | 5341 | f3548e7c04b4c1096b535526ac2742032484ab68c219951b002c2d9420e25414 |
| support-browser-entry-readonly-20261012/source-research.txt | 10518 | 24effa85188449d1fe0372b83ff185f6ae899f4793ee28eca575b9a22f4a5c9f |
| support-browser-entry-readonly-20261012/source-research-receipt.json | 5971 | a8209ea6ec4f3df851f1f328a6591e774e16cce0b0575ac9a19761940f00450a |

歷史Browser證據根為 E 的父目錄：icons-banner-live-browser-20261012/browser-acceptance-receipt.json（17680 bytes，251b29bd68840f00cd851890ac5c0349a9074f0b77bfc6409bc6c20a1b04d715）；weightfix-successor-browser-20261012/browser-proof.json（17354 bytes，88f1342d60ca97eaad5ef8bbd306d7006aa76bf85250fbcde059a89f99bca802）。

## 保留的 BBOnline 素材

public/ro/client/effects/bbonline-card-synthesis 下兩個未追蹤檔案維持原位；發布權未確認，未stage／commit／push。assets.json沒有license／publicGitAllowed等發布權欄位，本次不建立授權推論。

| 檔案 | bytes | SHA256 |
| --- | ---: | --- |
| assets.json | 8585565 | 2c40359157707fbfbba8599e534c77326f2e2fcc3915086406ed0448f16c8170 |
| audio/EFF33.MP3 | 23534 | 94f77e6cb15fa1c6f2615b699409bca4a877230abcc013fe7c405651596db1b5 |

## 第一接續步驟與停止狀態

Cursor在原 W 先讀本檔，核對分支、742祖先、最新HANDOFF提交與origin同名ref，保留上列素材。由PC10提供目前exact release採用／部署收據和CR2合法Browser身分條件，再接回原HUNT／CR驗收與RESTORE鏈；沒有已驗證的輸入就保留UNKNOWN／NOT_RUN。CR1為2000102／150069，CR2為2000111／150075。

UI提示與Browser session交接缺口留待接手者取得具體scope後處理；本輪不啟新功能、分支或worktree，無刪除／rebase／force push／reset。push僅使用 git push --set-upstream origin codex/g106-cr-supply-test-entry-20261012；失敗保留原錯誤回報，不自行修復。

review處置：NO_FIX，本次保留UI／auth／正式驗收缺口並交接，最新指示要求收尾；所有證據指向已存在檔案，無額外設計。原始需求符合後停止，不啟新review。

HANDOFF_READY = 文件提交與origin回讀完成後成立。PRODUCT_DONE = NO。PRODUCTION_TOUCHED = NO。角色／Player API HTTP／Browser操作 = 0。集中回件PC10後停止，等Cursor接手。
