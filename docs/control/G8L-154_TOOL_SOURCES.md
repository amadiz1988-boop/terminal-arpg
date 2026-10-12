# G8L-154 原樣工具來源清單

日期：2026-10-12。狀態：使用者已選定 56ba8214 原始 Git blobs；三個核心檔案與 14 個指定本機包裝腳本已原樣收錄。本段收錄完成，靜態相容性缺口如下，本文件不代表部署就緒。

## 收錄規則

來源檔保持不變。來源註記在本文件，不寫進脚本。Git blob 以原始 bytes 建立，關閉內容過濾，避免 CRLF/LF 或 BOM 自動轉換。未執行脚本、未部署、未合併 main、未加入計時。

## 14 個本機腳本

來源根目錄：`C:/Users/Administrator/.codex/visualizations/2026/10/07/01a1166b-d3f9-7210-af5d-893ef57d6ba1/next-release-readonly-20261010/hunt-cycle-e783-web427-release-20261012/web742-skill516`。每個來源完整路徑為此根目錄加表列檔名。來源不在 Git 工作樹；不為它捏造 origin branch 或 commit。

收錄目錄：`ops/ro-stack/deployment-wrappers/web742-skill516/`。兩組 v1/v2 是不同檔名，全部保存，不選擇或替代。

| 檔名 | bytes | 原始 SHA-256 |
| --- | ---: | --- |
| archive-plan-only.mjs | 1967 | `530c790fb18c30633d664df694c8c7a67b59ed88c1061d2c950b99e9a020de3e` |
| bind-finite-limits-v2.mjs | 3253 | `fa355e639625d49b0e9ed94e1980c738f1045d7e24a897cb8f6d68f2b347c14c` |
| bind-finite-limits.mjs | 3189 | `6ee1f5db41899b392ad75fb8c9bb520b45d376230be209ebb6de790b1281aa4d` |
| concentrate-review.mjs | 7283 | `eafbf50ea9a56c727f442199413b3318b5d638de024a44ae9b92c8502560e8b1` |
| formal-admit-once.mjs | 2726 | `1b55a20cf8f07bb683281fa5d94466b38a82ad11783bd99a43afa1def37bd16c` |
| formal-apply-once.mjs | 4684 | `1cc811883069c2880e65574d066db551181c4357cdaec13ce2086cd601a2e420` |
| formal-health-once.mjs | 5408 | `ce12557bbceb6e78ae6928f94028ef8c972ef99435820c9cbf7c2a9e9112d1cb` |
| prepare-apply-capacity.mjs | 2701 | `1bc177233b315989ec16ed8c7400a3eb25335d2d6e0698386d30da2b5f523f97` |
| prepare-named-admission.mjs | 4377 | `6cd824bb164f2835edcf7ab3e158970f44a0b34621c6407ae51088d3ab732244` |
| publish-named-authority-once.mjs | 3989 | `49deeeaca56c7012276e4cb76f9c8965db7aa0d2ed4af6617b6ce76fc693445d` |
| qualify-preapply.mjs | 6352 | `c7d80c2c86fcf78203c81ff297c97b14fce1fe7bb114d391b616c37290bb3c5c` |
| read-seal-and-cutover.mjs | 4266 | `44f088d22f6481b43051c0da0f7085c1df85a6f104f2793a032b45644aa89dc1` |
| seal-once-v2.mjs | 1916 | `fa764a16b142bca71ab144767758a56c5cbc8b414e588234e73890af0442db07` |
| seal-once.mjs | 1907 | `e65477e24fafba5c639d284b31d9abf158e063175102344ae0761738e0eeb883` |

這些檔案仍引用本機 S 工具路徑、concentrated-package.json、封存、receipt、authority 等外部資料。原樣收錄不構成可攜化或可執行部署驗收。publish-named-authority-once.mjs 會使用外部 publication_argv，prepare-named-admission.mjs 內含歷史 force-with-lease argv；本次僅保存字節，不執行，也不授權沿用歷史發布命令。

## 核心檔案採用版本

採用 A：origin/codex/canonical-deployment-tooling-v2，SHA `56ba8214de58dd246f2a3d32bb91408fd9ae148e`。本次 ls-remote 核對一致。依使用者確認，以 `git show 56ba8214:<路徑>` 的二進位 stdout 直接寫入，未使用 S 副本、未轉換換行。三檔位於 `ops/ro-stack/`，Git blob IDs 逐一等於下表。

未採用 B：本機 `C:/Users/Administrator/.codex/worktrees/g106-release-consumer-prep`，branch `codex/g106-recovery-consumers-v1`，HEAD `4eaddc277b540bb8b062a0735a763a80be7a5d70`。三檔完整路徑為此目錄下 `ops/ro-stack/krm-release-executor.mjs`、`ops/ro-stack/krm-release-bundle.mjs`、`ops/ro-stack/krm-executor-contract.mjs`。本機 bytes 為獨立來源，HEAD 不自動證明工作檔等同 Git blob。副本保留，未修改或刪除；逐檔原始 SHA-256 見後方盤點表。

S 副本：`C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline`，HEAD `d0e0ecc7568bc52a891749c14e692d6ae89dad0e`。下列三檔正規化換行後相同於候選 A；原始 bytes 不同，不能冒稱逐字節相同。

| 檔案 | A Git blob | A SHA-256 | S 比 B 新增/刪除行（忽略換行格式） |
| --- | --- | --- | --- |
| krm-release-executor.mjs | `a5f434a4bcd47b538f1ae2492fb31f3d3d74ced8` | `a9601db94429842a977fdbf28b5474ca387760fb8fa950a93c666523967b6194` | +16/-10 |
| krm-release-bundle.mjs | `14ff9e736571526a9b15838e88dc5898ca1f66a8` | `e1d75763b6440207b6ba1a7d388e12a512864ed51c8d70af219590103875e5d9` | +76/-40 |
| krm-executor-contract.mjs | `c6f7f8207fd96efc1390127c3e705beb74816df0` | `83cd6cea9e41d9ba94cb929bed406c24fca11dd89727edefe34febbaa9a4f3cb` | +48/-44 |

差異摘要：executor 增加 acceptance continuation 與 verifier identity／closure 傳遞；bundle 接入有限封存及 archive limits；contract 改變 Native ADOPT generation 驗證及 user_visual notification/驗收來源檢查。這些有行為差異，使用者已明確選定 A；下方比較保留作為來源證據，沒有套用額外修改。

## 登記 worktree 同名版本盤點

範圍：git worktree list 已登記目錄；不是全磁碟搜尋。每列列出本機原始 bytes，未把換行不同的檔案合併成同一版本。

### krm-release-executor.mjs：29 份，26 組原始 SHA-256

| 本機來源完整路徑 | branch | HEAD | bytes | SHA-256 |
| --- | --- | --- | ---: | --- |
| `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg/.local/pc-release-tooling-89-92/ops/ro-stack/krm-release-executor.mjs` | `codex/ci824-g8l89-92-tooling-review-v1` | `3ce6afa3540443583da4f4b546e04be21a38b0c4` | 68712 | `85ed3ee1f79ffe3ab0908f9b3c033c207aea1e1aa09f6c0238035c762894608d` |
| `C:/Users/Administrator/.codex/worktrees/ci824-successor10-tooling/ops/ro-stack/krm-release-executor.mjs` | `codex/ci824-successor10-tooling` | `9e7871cbd347e57cb1fe447dbbc1bb8415f70254` | 64071 | `bd14bcbca0a924455ca8820a1fcc21d1eed128813c4ea8985efa854d66c3d59c` |
| `C:/Users/Administrator/.codex/worktrees/g104-preseal-identity-20261006/ops/ro-stack/krm-release-executor.mjs` | `codex/g104-preseal-identity-20261006` | `51d6bdc468237404e7d3a4ca77275cedb64a8188` | 129730 | `25aa1bfd42b309d656140abc9ca62c88eca56171e940b2d37cb9cd7fed8c94f6` |
| `C:/Users/Administrator/.codex/worktrees/g106-release-consumer-prep/ops/ro-stack/krm-release-executor.mjs` | `codex/g106-recovery-consumers-v1` | `4eaddc277b540bb8b062a0735a763a80be7a5d70` | 137412 | `918ad3eb54ede23faae981e9f9bf54953cfdf5ca812a5bd1a76448dd2cfca82a` |
| `C:/Users/Administrator/.codex/worktrees/g108-current-baseline-seal-repair-20261005/ops/ro-stack/krm-release-executor.mjs` | `codex/g108-terminal-native-adopt-20261006` | `7316e3232284ecdff8f02019bf773dc707ece7e3` | 125003 | `968c4aed8ae893c16d8c94c709e44456b34eb009234105906b1fb7c248184458` |
| `C:/Users/Administrator/.codex/worktrees/g108-frozen-a93-release-20261005/terminal-arpg/ops/ro-stack/krm-release-executor.mjs` | `HEAD` | `a93e9761acc2f9b5fa979c3402d943f84128d346` | 86849 | `f5423c70d53df4738088d89582c9c03077459a884cde724134d1b674727c55e4` |
| `C:/Users/Administrator/.codex/worktrees/g108-native-evidence-reuse-20261005/terminal-arpg/ops/ro-stack/krm-release-executor.mjs` | `codex/g104-flat-predecessor-history-v1-20261005` | `8efd5781744b90ac03b044f0bfba338a59528402` | 86849 | `f5423c70d53df4738088d89582c9c03077459a884cde724134d1b674727c55e4` |
| `C:/Users/Administrator/.codex/worktrees/g111-krm-tooling-7316/ops/ro-stack/krm-release-executor.mjs` | `codex/g111-krm-producer-bound-predecessor` | `34f1f374a5b49057e803952c21eaaa7ba7e99f8c` | 124830 | `c294ba8e3e653710232d9a50949536583581d0db6d10be52d2f954b9c5a4df74` |
| `C:/Users/Administrator/.codex/worktrees/g112-savepoint-tool/ops/ro-stack/krm-release-executor.mjs` | `codex/g112-savepoint-tool` | `90b1d4bcee4ea8c6696a1170b3b0a2c2fff6f191` | 126852 | `d9110e149d12a3afa71f38f2b5a1dd4d72947924f45f3cb9fd8d4aebad61097d` |
| `C:/Users/Administrator/.codex/worktrees/g8l70-tooling/terminal-arpg/ops/ro-stack/krm-release-executor.mjs` | `codex/g8l71-chat-tooling` | `3570786557a814384919c9497a10a66365082b67` | 61005 | `6bc544bd1a16b63c8ffac84642793041acfcdc98de691adcbe9b40ab9dffe74b` |
| `C:/Users/Administrator/.codex/worktrees/g8l89-teleport/tooling/ops/ro-stack/krm-release-executor.mjs` | `codex/g8l89-krm-composite-predecessor` | `2ddc6df81e7213250fca4e55e67fd19f705357d7` | 68376 | `26f93bd46de330b5c109c082125d235c403ce68b3fe740a1c875fbbe8b21595c` |
| `C:/Users/Administrator/.codex/worktrees/g8l92-successor-tooling/ops/ro-stack/krm-release-executor.mjs` | `codex/g8l92-successor-tooling` | `cdefc70a6887883841d0b4b0cac789ad4ceff91d` | 64101 | `642df726af76b558017aee494a46ff8cee4168924bb526962a7c5d26ca32aece` |
| `C:/Users/Administrator/.codex/worktrees/g8l92-tooling-v2/ops/ro-stack/krm-release-executor.mjs` | `codex/g8l95-web-only-governance-v1` | `309638416e5ea4ac8b23435fab211efcd3145081` | 72524 | `a2c74878aa4dc51aae4fc419e810e323159866841ff0a24436579d9e0b4d7611` |
| `C:/Users/Administrator/.codex/worktrees/g8l95-mp4-guard/terminal-arpg/ops/ro-stack/krm-release-executor.mjs` | `codex/g8l95-inherited-mp4-guard-v1` | `4827769a1244580439ee8cba22adf0c3efe3766c` | 72538 | `5636e87d190b804a745ceafbcf36b775c3ef9ba507fe8401d27225b5db3c4a3e` |
| `C:/Users/Administrator/.codex/worktrees/g8l96-safe-deployment-v2/terminal-arpg/ops/ro-stack/krm-release-executor.mjs` | `codex/g108-v2-real-seal-binding-v1` | `04a94d7723d32aeb833b901398de7e5d065b5a68` | 86644 | `8c1ff6e2a4ab774513e40afb5b7690ea41365f2573937de1efe3bee026adba63` |
| `C:/Users/Administrator/.codex/worktrees/g93-formatter-authority/terminal-arpg/ops/ro-stack/krm-release-executor.mjs` | `codex/g93-formatter-authority-admission-v1` | `44d87f907527d5bbf2d2a4b2106906689bd98995` | 78984 | `272f5b5044c294bcaf99e3bc83c2694f84b083b94b191072a9cc37f03196abf4` |
| `C:/Users/Administrator/.codex/worktrees/g95-exact-bundle-review/terminal-arpg/ops/ro-stack/krm-release-executor.mjs` | `codex/g95-v2-authority-admission-v1` | `dd0cb9be1292652b2025681db6cc0d01066130bf` | 78984 | `272f5b5044c294bcaf99e3bc83c2694f84b083b94b191072a9cc37f03196abf4` |
| `C:/Users/Administrator/.codex/worktrees/g95-failed-closure-health/terminal-arpg/ops/ro-stack/krm-release-executor.mjs` | `codex/g8l95-failed-closure-health-v1` | `313c6fecfb1a3b748727f0715db95e92118cc5bd` | 79498 | `1723265c5e5a6c30d60cef9db792959bc3d08ff37885672a47f986f524980830` |
| `C:/Users/Administrator/.codex/worktrees/g95-postapply-terminal/terminal-arpg/ops/ro-stack/krm-release-executor.mjs` | `codex/g95-terminal-prefix-resume-v1` | `6f3253c0d8071b3468f9fbe21d9c1ca7ad38f933` | 81693 | `6261616bb5d76b37a606204c214f19ed1e1b89b4f4b581d30e9810ce3c2d0d9c` |
| `C:/Users/Administrator/.codex/worktrees/g95-v2-authority/terminal-arpg/ops/ro-stack/krm-release-executor.mjs` | `codex/g95-v2-authority` | `ed1e5ba2adb02a9793868f4992557d019fbd8553` | 78984 | `272f5b5044c294bcaf99e3bc83c2694f84b083b94b191072a9cc37f03196abf4` |
| `C:/Users/Administrator/.codex/worktrees/krm-g8l58-recovery/terminal-arpg/ops/ro-stack/krm-release-executor.mjs` | `codex/g8l58-operational-recovery-v2` | `b7d76d210d1e608b62141a9434087bd81dd5b440` | 53113 | `ee6ef238e27d8f723629c2ed580f62d384436d48b035d8d3f304e981abf5fd50` |
| `C:/Users/Administrator/.codex/worktrees/krm-release-tooling/terminal-arpg/ops/ro-stack/krm-release-executor.mjs` | `codex/krm-release-tooling-v1` | `0faa1043f21064540b896841fbc66c78a63d5da2` | 31301 | `d6e50375714f162e11f6476b0a793943e8af551ab7676f050858ea16a7e47010` |
| `C:/Users/Administrator/.codex/worktrees/krm-runtime-recovery/terminal-arpg/ops/ro-stack/krm-release-executor.mjs` | `codex/krm-runtime-recovery-v1` | `a84c093155952d9f1936c6aa1e7c66fba57f638a` | 49011 | `a6b8856327630379366ebd02058b240d709e070329b5bc167fa9cd06ccd5f569` |
| `C:/Users/Administrator/.codex/worktrees/krm-service-release/terminal-arpg/ops/ro-stack/krm-release-executor.mjs` | `codex/krm-service-release-v2` | `03a454471644558ae9cb1cc6d46ec793ca158e5d` | 38761 | `982f70945ca3f44b2b11a686cb11c0e0e437967377b4660f5b13d9a97986ab26` |
| `C:/Users/Administrator/.codex/worktrees/krm-successor-rollover/terminal-arpg/ops/ro-stack/krm-release-executor.mjs` | `codex/krm-successor-rollover-v1` | `7eb1c7c73dbe6f38276efbd0441da57de2271b1d` | 36853 | `8d493b1712b8ac94e9c051d9ec63958609783ebc63d51ed958052cee7cd8c621` |
| `C:/Users/Administrator/.codex/worktrees/krm-successor04-tooling/terminal-arpg/ops/ro-stack/krm-release-executor.mjs` | `codex/g8l62-governed-start-ownership` | `efc5a6073a84fd1c4e0816fedc8c7f52330e4b87` | 60163 | `330d18f1a86cdb11b0b91a22008faebbceb2e43883df747a7704ab3273f9f700` |
| `C:/Users/Administrator/.codex/worktrees/krm-successor05-sealed-tooling/terminal-arpg/ops/ro-stack/krm-release-executor.mjs` | `HEAD` | `371576b80367c33c972bc947d659318ae4118dbe` | 49708 | `40f8b92105300ecfab62ef87e42e6cc6fd578735cb6d349e212bb69d44778030` |
| `C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline/ops/ro-stack/krm-release-executor.mjs` | `codex/struct-w1-bounded-release-baseline` | `d0e0ecc7568bc52a891749c14e692d6ae89dad0e` | 138018 | `a849da3c8680210c919eb579e68387060b0b9900ffc50ac33cad7b5527a94dba` |
| `C:/Users/Administrator/Documents/Codex-Research/g8l104-post-g95-integration-v1/accepted-adoption-live-plan-20261003-v1/product-source-f4659c/ops/ro-stack/krm-release-executor.mjs` | `codex/g104-product-superset-preservation-v1` | `2ed51e7b753d0c162fab49bce5f00a11a10a4665` | 83168 | `3a7aca44aeffe0ff369fe704fd65a0d89322d83102b11aceac793d15e3b90e7d` |

### krm-release-bundle.mjs：29 份，22 組原始 SHA-256

| 本機來源完整路徑 | branch | HEAD | bytes | SHA-256 |
| --- | --- | --- | ---: | --- |
| `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg/.local/pc-release-tooling-89-92/ops/ro-stack/krm-release-bundle.mjs` | `codex/ci824-g8l89-92-tooling-review-v1` | `3ce6afa3540443583da4f4b546e04be21a38b0c4` | 28369 | `3636e21e2a855ecda0e9729332f9594cb8a7e5a3609cbee5df7ccf5cfb4d4b04` |
| `C:/Users/Administrator/.codex/worktrees/ci824-successor10-tooling/ops/ro-stack/krm-release-bundle.mjs` | `codex/ci824-successor10-tooling` | `9e7871cbd347e57cb1fe447dbbc1bb8415f70254` | 26403 | `f8bbca3bd343d321f236251526bbd74c3d8772fe3ffb78f0c8c2adde31bc43f1` |
| `C:/Users/Administrator/.codex/worktrees/g104-preseal-identity-20261006/ops/ro-stack/krm-release-bundle.mjs` | `codex/g104-preseal-identity-20261006` | `51d6bdc468237404e7d3a4ca77275cedb64a8188` | 39639 | `e377ee2fab3c1d85414d558cce0659f6048ff84eec179f5b0e6bb71bf2224e32` |
| `C:/Users/Administrator/.codex/worktrees/g106-release-consumer-prep/ops/ro-stack/krm-release-bundle.mjs` | `codex/g106-recovery-consumers-v1` | `4eaddc277b540bb8b062a0735a763a80be7a5d70` | 45260 | `8de7816aa9a601715808b15da969610fde62cea4dece6d794aab247a4e15e8e2` |
| `C:/Users/Administrator/.codex/worktrees/g108-current-baseline-seal-repair-20261005/ops/ro-stack/krm-release-bundle.mjs` | `codex/g108-terminal-native-adopt-20261006` | `7316e3232284ecdff8f02019bf773dc707ece7e3` | 38295 | `e5807c463bc1407697ab7e58f2f056165855a15c85a191d1f6a94b873b260c9c` |
| `C:/Users/Administrator/.codex/worktrees/g108-frozen-a93-release-20261005/terminal-arpg/ops/ro-stack/krm-release-bundle.mjs` | `HEAD` | `a93e9761acc2f9b5fa979c3402d943f84128d346` | 34627 | `0cc3100f5d6e7b79d18c009972619b720dc4fe39916903db5dd95b1ffea170cc` |
| `C:/Users/Administrator/.codex/worktrees/g108-native-evidence-reuse-20261005/terminal-arpg/ops/ro-stack/krm-release-bundle.mjs` | `codex/g104-flat-predecessor-history-v1-20261005` | `8efd5781744b90ac03b044f0bfba338a59528402` | 34627 | `0cc3100f5d6e7b79d18c009972619b720dc4fe39916903db5dd95b1ffea170cc` |
| `C:/Users/Administrator/.codex/worktrees/g111-krm-tooling-7316/ops/ro-stack/krm-release-bundle.mjs` | `codex/g111-krm-producer-bound-predecessor` | `34f1f374a5b49057e803952c21eaaa7ba7e99f8c` | 38185 | `ca60c072c852f8a15dd059f11cfa05863440ef9db5b1c13e8df15877f6dbca05` |
| `C:/Users/Administrator/.codex/worktrees/g112-savepoint-tool/ops/ro-stack/krm-release-bundle.mjs` | `codex/g112-savepoint-tool` | `90b1d4bcee4ea8c6696a1170b3b0a2c2fff6f191` | 39737 | `3062d7709b64ee82034f855998dbe58ca493dd218babd729d232e3596a233088` |
| `C:/Users/Administrator/.codex/worktrees/g8l70-tooling/terminal-arpg/ops/ro-stack/krm-release-bundle.mjs` | `codex/g8l71-chat-tooling` | `3570786557a814384919c9497a10a66365082b67` | 23457 | `3f594399a9381199ee4b66b817e031af8cd7cb0856fb343a125c1b5eebe052b3` |
| `C:/Users/Administrator/.codex/worktrees/g8l89-teleport/tooling/ops/ro-stack/krm-release-bundle.mjs` | `codex/g8l89-krm-composite-predecessor` | `2ddc6df81e7213250fca4e55e67fd19f705357d7` | 27946 | `500bd0a258f685c71b1c3a2b623269166c6e1773f62aedd0243cd23cc5a23804` |
| `C:/Users/Administrator/.codex/worktrees/g8l92-successor-tooling/ops/ro-stack/krm-release-bundle.mjs` | `codex/g8l92-successor-tooling` | `cdefc70a6887883841d0b4b0cac789ad4ceff91d` | 26446 | `508dd9fb599ccdc2fb89394db84bd39504699f69fc940176639f7f58b92e3734` |
| `C:/Users/Administrator/.codex/worktrees/g8l92-tooling-v2/ops/ro-stack/krm-release-bundle.mjs` | `codex/g8l95-web-only-governance-v1` | `309638416e5ea4ac8b23435fab211efcd3145081` | 29767 | `e952d252045f7b9b87454834bb19cceeffa2e5dcc7e96996d3bbf873e851e41f` |
| `C:/Users/Administrator/.codex/worktrees/g8l95-mp4-guard/terminal-arpg/ops/ro-stack/krm-release-bundle.mjs` | `codex/g8l95-inherited-mp4-guard-v1` | `4827769a1244580439ee8cba22adf0c3efe3766c` | 29791 | `2eeb831e9282ec1248e6295d16f47812d855147a3e05e6e918c45bc73adc3e3e` |
| `C:/Users/Administrator/.codex/worktrees/g8l96-safe-deployment-v2/terminal-arpg/ops/ro-stack/krm-release-bundle.mjs` | `codex/g108-v2-real-seal-binding-v1` | `04a94d7723d32aeb833b901398de7e5d065b5a68` | 34558 | `8bafc83938fde382d58a0ec9358ed0976e767fe45401fc9984b748204538cff5` |
| `C:/Users/Administrator/.codex/worktrees/g93-formatter-authority/terminal-arpg/ops/ro-stack/krm-release-bundle.mjs` | `codex/g93-formatter-authority-admission-v1` | `44d87f907527d5bbf2d2a4b2106906689bd98995` | 29791 | `2eeb831e9282ec1248e6295d16f47812d855147a3e05e6e918c45bc73adc3e3e` |
| `C:/Users/Administrator/.codex/worktrees/g95-exact-bundle-review/terminal-arpg/ops/ro-stack/krm-release-bundle.mjs` | `codex/g95-v2-authority-admission-v1` | `dd0cb9be1292652b2025681db6cc0d01066130bf` | 29791 | `2eeb831e9282ec1248e6295d16f47812d855147a3e05e6e918c45bc73adc3e3e` |
| `C:/Users/Administrator/.codex/worktrees/g95-failed-closure-health/terminal-arpg/ops/ro-stack/krm-release-bundle.mjs` | `codex/g8l95-failed-closure-health-v1` | `313c6fecfb1a3b748727f0715db95e92118cc5bd` | 29791 | `2eeb831e9282ec1248e6295d16f47812d855147a3e05e6e918c45bc73adc3e3e` |
| `C:/Users/Administrator/.codex/worktrees/g95-postapply-terminal/terminal-arpg/ops/ro-stack/krm-release-bundle.mjs` | `codex/g95-terminal-prefix-resume-v1` | `6f3253c0d8071b3468f9fbe21d9c1ca7ad38f933` | 29791 | `2eeb831e9282ec1248e6295d16f47812d855147a3e05e6e918c45bc73adc3e3e` |
| `C:/Users/Administrator/.codex/worktrees/g95-v2-authority/terminal-arpg/ops/ro-stack/krm-release-bundle.mjs` | `codex/g95-v2-authority` | `ed1e5ba2adb02a9793868f4992557d019fbd8553` | 29791 | `2eeb831e9282ec1248e6295d16f47812d855147a3e05e6e918c45bc73adc3e3e` |
| `C:/Users/Administrator/.codex/worktrees/krm-g8l58-recovery/terminal-arpg/ops/ro-stack/krm-release-bundle.mjs` | `codex/g8l58-operational-recovery-v2` | `b7d76d210d1e608b62141a9434087bd81dd5b440` | 20711 | `dcc37a2f143e6fc2cb42f879dda04e645a5b614ba058d985eaf4c89faa3aba23` |
| `C:/Users/Administrator/.codex/worktrees/krm-release-tooling/terminal-arpg/ops/ro-stack/krm-release-bundle.mjs` | `codex/krm-release-tooling-v1` | `0faa1043f21064540b896841fbc66c78a63d5da2` | 9160 | `3da3a8f31c525ed499c0e3e18be1129a2fb00d4906b9dcea4a27e50b17fee2cf` |
| `C:/Users/Administrator/.codex/worktrees/krm-runtime-recovery/terminal-arpg/ops/ro-stack/krm-release-bundle.mjs` | `codex/krm-runtime-recovery-v1` | `a84c093155952d9f1936c6aa1e7c66fba57f638a` | 16245 | `6e4f4ee010a61aa53ce29c4dc740c89be14d7730183c77b82ff15444d1851ce5` |
| `C:/Users/Administrator/.codex/worktrees/krm-service-release/terminal-arpg/ops/ro-stack/krm-release-bundle.mjs` | `codex/krm-service-release-v2` | `03a454471644558ae9cb1cc6d46ec793ca158e5d` | 15756 | `a42fc021d3858ffff0e31f03916db356beebbf5a0202d12c8d6cec5e3e4acd49` |
| `C:/Users/Administrator/.codex/worktrees/krm-successor-rollover/terminal-arpg/ops/ro-stack/krm-release-bundle.mjs` | `codex/krm-successor-rollover-v1` | `7eb1c7c73dbe6f38276efbd0441da57de2271b1d` | 12928 | `506108eadfe30735207a14f6bfbecd621c8a17ba9be851e9970489e7d809de12` |
| `C:/Users/Administrator/.codex/worktrees/krm-successor04-tooling/terminal-arpg/ops/ro-stack/krm-release-bundle.mjs` | `codex/g8l62-governed-start-ownership` | `efc5a6073a84fd1c4e0816fedc8c7f52330e4b87` | 22613 | `a0f36c0e1bed99d4adbc25b95fd19d5d43cbfc23a7a6f36f5c67706e1c37e008` |
| `C:/Users/Administrator/.codex/worktrees/krm-successor05-sealed-tooling/terminal-arpg/ops/ro-stack/krm-release-bundle.mjs` | `HEAD` | `371576b80367c33c972bc947d659318ae4118dbe` | 20615 | `aabcd053280f924fa7695bcde6c3f6b47ccdb9e9aea5be8fb72389c6c6d55bb5` |
| `C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline/ops/ro-stack/krm-release-bundle.mjs` | `codex/struct-w1-bounded-release-baseline` | `d0e0ecc7568bc52a891749c14e692d6ae89dad0e` | 48970 | `bef0f3d0da975aab0138f7ba628b1102942c822ec722798e73d6ed27efa32150` |
| `C:/Users/Administrator/Documents/Codex-Research/g8l104-post-g95-integration-v1/accepted-adoption-live-plan-20261003-v1/product-source-f4659c/ops/ro-stack/krm-release-bundle.mjs` | `codex/g104-product-superset-preservation-v1` | `2ed51e7b753d0c162fab49bce5f00a11a10a4665` | 29791 | `2eeb831e9282ec1248e6295d16f47812d855147a3e05e6e918c45bc73adc3e3e` |

### krm-executor-contract.mjs：29 份，25 組原始 SHA-256

| 本機來源完整路徑 | branch | HEAD | bytes | SHA-256 |
| --- | --- | --- | ---: | --- |
| `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg/.local/pc-release-tooling-89-92/ops/ro-stack/krm-executor-contract.mjs` | `codex/ci824-g8l89-92-tooling-review-v1` | `3ce6afa3540443583da4f4b546e04be21a38b0c4` | 40559 | `6e5fcf7246fc3ec913f4dd670a31b8b27156a864a0371e65f572b214a8d46bc5` |
| `C:/Users/Administrator/.codex/worktrees/ci824-successor10-tooling/ops/ro-stack/krm-executor-contract.mjs` | `codex/ci824-successor10-tooling` | `9e7871cbd347e57cb1fe447dbbc1bb8415f70254` | 29200 | `f0c6b560ad17811fd23cd1863af59a5f9e220322477a20c91276bb658ae2bba1` |
| `C:/Users/Administrator/.codex/worktrees/g104-preseal-identity-20261006/ops/ro-stack/krm-executor-contract.mjs` | `codex/g104-preseal-identity-20261006` | `51d6bdc468237404e7d3a4ca77275cedb64a8188` | 100156 | `23acc7d02126b8c75eb3b39e276a48d45ca05c78b2bf89e4b4be93c8c187b39c` |
| `C:/Users/Administrator/.codex/worktrees/g106-release-consumer-prep/ops/ro-stack/krm-executor-contract.mjs` | `codex/g106-recovery-consumers-v1` | `4eaddc277b540bb8b062a0735a763a80be7a5d70` | 182740 | `2e4ca74d7d922859a626c120efdd1c0656c5db4af48e6ba6b1e564e14df7dfa7` |
| `C:/Users/Administrator/.codex/worktrees/g108-current-baseline-seal-repair-20261005/ops/ro-stack/krm-executor-contract.mjs` | `codex/g108-terminal-native-adopt-20261006` | `7316e3232284ecdff8f02019bf773dc707ece7e3` | 107424 | `0b723166c62246a3d12a95bd4149f016ccf5f9365bdd6592ff0957b49cf9d380` |
| `C:/Users/Administrator/.codex/worktrees/g108-frozen-a93-release-20261005/terminal-arpg/ops/ro-stack/krm-executor-contract.mjs` | `HEAD` | `a93e9761acc2f9b5fa979c3402d943f84128d346` | 58201 | `ca89b71501b4bfadd57cf64f426cdede0b8d8980e52c534470ddd62103c9c0ce` |
| `C:/Users/Administrator/.codex/worktrees/g108-native-evidence-reuse-20261005/terminal-arpg/ops/ro-stack/krm-executor-contract.mjs` | `codex/g104-flat-predecessor-history-v1-20261005` | `8efd5781744b90ac03b044f0bfba338a59528402` | 58201 | `ca89b71501b4bfadd57cf64f426cdede0b8d8980e52c534470ddd62103c9c0ce` |
| `C:/Users/Administrator/.codex/worktrees/g111-krm-tooling-7316/ops/ro-stack/krm-executor-contract.mjs` | `codex/g111-krm-producer-bound-predecessor` | `34f1f374a5b49057e803952c21eaaa7ba7e99f8c` | 122304 | `81551d6938450f6585309259c63cdb007dc40c7aaca63cd419f2245470e94041` |
| `C:/Users/Administrator/.codex/worktrees/g112-savepoint-tool/ops/ro-stack/krm-executor-contract.mjs` | `codex/g112-savepoint-tool` | `90b1d4bcee4ea8c6696a1170b3b0a2c2fff6f191` | 128822 | `b522b010cb1962c6abca5b34cc20eebb58f0fba5e0e2c4341795571784270db3` |
| `C:/Users/Administrator/.codex/worktrees/g8l70-tooling/terminal-arpg/ops/ro-stack/krm-executor-contract.mjs` | `codex/g8l71-chat-tooling` | `3570786557a814384919c9497a10a66365082b67` | 26038 | `55d3857c01103570f0e3cb3e01ade4f99d12932221c357f5c2430f1ec5dad0b0` |
| `C:/Users/Administrator/.codex/worktrees/g8l89-teleport/tooling/ops/ro-stack/krm-executor-contract.mjs` | `codex/g8l89-krm-composite-predecessor` | `2ddc6df81e7213250fca4e55e67fd19f705357d7` | 37897 | `3040f12d544729a8f873ed0110995022a0efcb60aae4f0fc83c87254174deb0c` |
| `C:/Users/Administrator/.codex/worktrees/g8l92-successor-tooling/ops/ro-stack/krm-executor-contract.mjs` | `codex/g8l92-successor-tooling` | `cdefc70a6887883841d0b4b0cac789ad4ceff91d` | 29238 | `ad23bc56c0c7fb679d1ef472adc260cac06df3315bc5880777a030cdb49d9d21` |
| `C:/Users/Administrator/.codex/worktrees/g8l92-tooling-v2/ops/ro-stack/krm-executor-contract.mjs` | `codex/g8l95-web-only-governance-v1` | `309638416e5ea4ac8b23435fab211efcd3145081` | 44682 | `4ff505815e130cfe632044f455929927f765c189e3e4633758091ffaa85e3f2b` |
| `C:/Users/Administrator/.codex/worktrees/g8l95-mp4-guard/terminal-arpg/ops/ro-stack/krm-executor-contract.mjs` | `codex/g8l95-inherited-mp4-guard-v1` | `4827769a1244580439ee8cba22adf0c3efe3766c` | 44723 | `2c87d3b64f86207302595f2575d7f096b66e9eb5fb7c99316076f76fa23e93ad` |
| `C:/Users/Administrator/.codex/worktrees/g8l96-safe-deployment-v2/terminal-arpg/ops/ro-stack/krm-executor-contract.mjs` | `codex/g108-v2-real-seal-binding-v1` | `04a94d7723d32aeb833b901398de7e5d065b5a68` | 56044 | `698711a085de78f9b5f1cee3d4927f0f14bc99a2ff95a1748415a8c0cd695b61` |
| `C:/Users/Administrator/.codex/worktrees/g93-formatter-authority/terminal-arpg/ops/ro-stack/krm-executor-contract.mjs` | `codex/g93-formatter-authority-admission-v1` | `44d87f907527d5bbf2d2a4b2106906689bd98995` | 47965 | `86c256c43e8c852b2c10835b5a7ed83876147b5713fa56604021b8149b3d743a` |
| `C:/Users/Administrator/.codex/worktrees/g95-exact-bundle-review/terminal-arpg/ops/ro-stack/krm-executor-contract.mjs` | `codex/g95-v2-authority-admission-v1` | `dd0cb9be1292652b2025681db6cc0d01066130bf` | 47965 | `86c256c43e8c852b2c10835b5a7ed83876147b5713fa56604021b8149b3d743a` |
| `C:/Users/Administrator/.codex/worktrees/g95-failed-closure-health/terminal-arpg/ops/ro-stack/krm-executor-contract.mjs` | `codex/g8l95-failed-closure-health-v1` | `313c6fecfb1a3b748727f0715db95e92118cc5bd` | 47474 | `ef0ed3bf9a6d8a31a290ba59c1884f3b6db03409511a725cc5efc68fc88e19c1` |
| `C:/Users/Administrator/.codex/worktrees/g95-postapply-terminal/terminal-arpg/ops/ro-stack/krm-executor-contract.mjs` | `codex/g95-terminal-prefix-resume-v1` | `6f3253c0d8071b3468f9fbe21d9c1ca7ad38f933` | 48387 | `5888dd0cfffb25e260de079d5fbf873ae3666efa257e87d9be3302ce322f5a2a` |
| `C:/Users/Administrator/.codex/worktrees/g95-v2-authority/terminal-arpg/ops/ro-stack/krm-executor-contract.mjs` | `codex/g95-v2-authority` | `ed1e5ba2adb02a9793868f4992557d019fbd8553` | 47965 | `86c256c43e8c852b2c10835b5a7ed83876147b5713fa56604021b8149b3d743a` |
| `C:/Users/Administrator/.codex/worktrees/krm-g8l58-recovery/terminal-arpg/ops/ro-stack/krm-executor-contract.mjs` | `codex/g8l58-operational-recovery-v2` | `b7d76d210d1e608b62141a9434087bd81dd5b440` | 24572 | `0657b7951a396c967456c4c46477fe96dfa39a04c12e19d85a105eb559218e61` |
| `C:/Users/Administrator/.codex/worktrees/krm-release-tooling/terminal-arpg/ops/ro-stack/krm-executor-contract.mjs` | `codex/krm-release-tooling-v1` | `0faa1043f21064540b896841fbc66c78a63d5da2` | 6690 | `3926b17c38a62ab6306319a41eff4d1ac77d9a3803676745ab0cdd556d34169b` |
| `C:/Users/Administrator/.codex/worktrees/krm-runtime-recovery/terminal-arpg/ops/ro-stack/krm-executor-contract.mjs` | `codex/krm-runtime-recovery-v1` | `a84c093155952d9f1936c6aa1e7c66fba57f638a` | 19502 | `6c3e56a5cda70eb73245c9ff53347ace4b7e469ca7c73172186f3dd4bbdf272e` |
| `C:/Users/Administrator/.codex/worktrees/krm-service-release/terminal-arpg/ops/ro-stack/krm-executor-contract.mjs` | `codex/krm-service-release-v2` | `03a454471644558ae9cb1cc6d46ec793ca158e5d` | 18453 | `bdb90455197823312355f610822346261afe6a647283e109b9574126411265c7` |
| `C:/Users/Administrator/.codex/worktrees/krm-successor-rollover/terminal-arpg/ops/ro-stack/krm-executor-contract.mjs` | `codex/krm-successor-rollover-v1` | `7eb1c7c73dbe6f38276efbd0441da57de2271b1d` | 11235 | `a411c5e363f6cbbe6dd79b2629cc258256c8e614e27d1b3642a97092d35b8f17` |
| `C:/Users/Administrator/.codex/worktrees/krm-successor04-tooling/terminal-arpg/ops/ro-stack/krm-executor-contract.mjs` | `codex/g8l62-governed-start-ownership` | `efc5a6073a84fd1c4e0816fedc8c7f52330e4b87` | 25661 | `9dbed210182d1e35eea5b36cd7d383dfcc74cd59db3f6e944417fe75a8fed2ab` |
| `C:/Users/Administrator/.codex/worktrees/krm-successor05-sealed-tooling/terminal-arpg/ops/ro-stack/krm-executor-contract.mjs` | `HEAD` | `371576b80367c33c972bc947d659318ae4118dbe` | 24485 | `fe5d3581d5ece31a9687cd15cdd3a8fb15d7f717dfd7264a734de7c95b7dcdfe` |
| `C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline/ops/ro-stack/krm-executor-contract.mjs` | `codex/struct-w1-bounded-release-baseline` | `d0e0ecc7568bc52a891749c14e692d6ae89dad0e` | 183845 | `2f5262c77f2d6b0c478d59ec717e875db6cea6da852a4fa6d5a9efae6dd98226` |
| `C:/Users/Administrator/Documents/Codex-Research/g8l104-post-g95-integration-v1/accepted-adoption-live-plan-20261003-v1/product-source-f4659c/ops/ro-stack/krm-executor-contract.mjs` | `codex/g104-product-superset-preservation-v1` | `2ed51e7b753d0c162fab49bce5f00a11a10a4665` | 48387 | `5888dd0cfffb25e260de079d5fbf873ae3666efa257e87d9be3302ce322f5a2a` |

## 候選 B 到 S 的完整文字差異

以下是只讀比較，未套用；換行格式另以原始 SHA-256 判斷。

### krm-release-executor.mjs

```diff
--- G106/krm-release-executor.mjs
+++ S/krm-release-executor.mjs
@@ -35,5 +35,6 @@
 import {closeS16FailedTransaction,precheckS16FailedClosure} from './krm-successor16-failed-closure.mjs';

-import {loadRelease,validateCutover,canonicalLiveAuthority,assertBundleRelease,releaseReceiptIdentity,assertV2TransactionAuthority,assertG111BClosureAction} from './krm-v2-authority.mjs';
+import {loadRelease,validateCutover,canonicalLiveAuthority,assertBundleRelease,releaseReceiptIdentity,assertV2TransactionAuthority,assertG111BClosureAction,
+  assertAcceptanceContinuationState,acceptanceVerifierIdentity} from './krm-v2-authority.mjs';
 import {profileValidation} from './krm-accelerator-evidence.mjs';
 import {isHuntNativeRecovery,claimHuntNativeRecovery,claimHuntNativeAction,HUNT_BOOT_RECOVERY,huntBootClaim,assertHuntBootRuntime,assertHuntBootBudget,claimHuntBootRecovery,claimHuntBootAction,HUNT_POSTCOPY_RECOVERY,huntPostcopyClaim,claimHuntPostcopyRecovery,HUNT_RUNNING_RECOVERY,huntRunningClaim,assertHuntRunningGeneration,claimHuntRunningRecovery} from './krm-executor-contract.mjs';
@@ -167,5 +168,5 @@
   }
   if(!testMode||exists(at(txRoot,'release-data.json'))){
-    const d=validateCutover(read(at(txRoot,'release-data.json')));if(!testMode)canonicalLiveAuthority(d);
+    const d=validateCutover(read(at(txRoot,'release-data.json')));if(!testMode)ctx.executionAuthority=canonicalLiveAuthority(d);
     assertBundleRelease(d,opened.bundle,j.bundle_sha256,opened.manifest,opened.bundleRoot,opened.binding);
     check(d.release_id===transactionId&&d.owner_task_id===j.owner_task_id&&
@@ -1065,5 +1066,5 @@
     (!exists(at(txRoot,'journal.json')) || read(at(txRoot,'journal.json')).status==='HANDOFF')) {
     if(exists(at(txRoot,'journal.json')) && read(at(txRoot,'journal.json')).status!=='HANDOFF')ctx=context(root,transactionId,testMode);
-    else ctx=await rolloverBegin({root:assertRoot(root,testMode),transactionId,bundleFile,bundleSha256,testMode,afterDurable,adapterFactory,v2ReleaseData},
+    else ctx=await rolloverBegin({root:assertRoot(root,testMode),transactionId,bundleFile,bundleSha256,testMode,afterDurable,adapterFactory,v2ReleaseData,closureOptions:testMode?{testMode,pins:closurePins,postPins:closureAdapter?.postPins}:{}},
       {lock,authority,context,otherLocks});
   }
@@ -1072,10 +1073,12 @@
     check((bundleFile && bundleSha256)||exists(at(txRoot,'initialization.json')),'KRM_ADMITTED_BUNDLE_REQUIRED');
     ctx=await begin({root,transactionId,bundleFile,bundleSha256,testMode,afterDurable,v2ReleaseData},adapterFactory);}
-  if(bundleSha256)check(sameHash(bundleSha256,ctx.bundleHash),'KRM_TRANSACTION_BUNDLE_CHANGED');
+  if(bundleSha256)check(sameHash(bundleSha256,ctx.bundleHash),'KRM_TRANSACTION_BUNDLE_CHANGED');ctx.closureOptions=testMode?{testMode,pins:closurePins,postPins:closureAdapter?.postPins}:undefined;
   const release=isHuntNativeRecovery(ctx)?lockExecutor(ctx,{reclaimStale:false}):lock(ctx);let stage='prepare';
   try {
+    assertG111BClosureAction(ctx.executionAuthority,action);
+    assertAcceptanceContinuationState(ctx,ctx.executionAuthority);
     const terminal=at(ctx.txRoot,'closed.json');
     if(exists(terminal)) {
-      const ref=read(terminal).receipt,receipt=verifyReference(ctx.root,ref);verifyKrmFinalReceipt(receipt,ctx.root,{currentBytes:false,contract:ctx.contract});
+      const ref=read(terminal).receipt,receipt=verifyReference(ctx.root,ref);verifyKrmFinalReceipt(receipt,ctx.root,{currentBytes:false,contract:ctx.contract,closureOptions:ctx.closureOptions});
       return {result:'ALREADY_FINALIZED',transaction_id:transactionId,receipt:ref,mutated:false};
     }
@@ -1085,5 +1088,5 @@
       check(releaseProof.transaction_id===transactionId && releaseProof.lease_id===ctx.lease.lease_id &&
         sameHash(releaseProof.bundle_sha256,ctx.bundleHash),'KRM_RELEASE_PROOF_INVALID');
-      verifyKrmFinalReceipt(verifyReference(ctx.root,ref),ctx.root,{currentBytes:false,contract:ctx.contract});
+      verifyKrmFinalReceipt(verifyReference(ctx.root,ref),ctx.root,{currentBytes:false,contract:ctx.contract,closureOptions:ctx.closureOptions});
       check(!exists(at(ctx.root,KRM_PENDING))||read(at(ctx.root,KRM_PENDING)).transaction_id!==transactionId,
         'KRM_PENDING_NOT_CLOSED');
@@ -1353,4 +1356,5 @@
     const {sealed,copied}=sealAcceptanceEvidence(ctx,accepted,acceptanceFile);
     const hub=g108HubAmendment(ctx),job=g108JobWebAmendment(ctx),effective=g108JobEffectiveContract(KRM,job);
+    const acceptedResults=verifyAcceptanceGates(copied,ctx.txRoot,effective);
     const receipt=bind(ctx,{schema_version:'krm-deployment-receipt-v1',deploy_id:ctx.transactionId,result:'PROMOTED',
       ...(hub?{config_amendment:hub.reference,effective_config_identity:hub.identity,
@@ -1364,10 +1368,12 @@
         recoveryGeneration(ctx)?{runtime_generation:recoveryGeneration(ctx).reference}:{}),
       ...(ctx.bundle.predecessor?{handoff:reference(ctx.root,at(ctx.txRoot,'handoff.complete.json'))}:{}),
-      live_acceptance_results:verifyAcceptanceGates(copied,ctx.txRoot,effective),runtime:health,openkore_runtime_count:0,
+      live_acceptance_results:acceptedResults,runtime:health,openkore_runtime_count:0,
       previous_receipt:ctx.bundle.rollback.previous_receipt,accepted_capabilities:ctx.baseline.accepted_capabilities,
-      history_preserved:true,deployed_at:now(),...(ctx.v2ReleaseData?releaseReceiptIdentity(ctx.v2ReleaseData):{})});
+      history_preserved:true,deployed_at:now(),...(ctx.v2ReleaseData?releaseReceiptIdentity(ctx.v2ReleaseData):{}),
+      ...acceptanceVerifierIdentity(ctx.executionAuthority?.acceptance_continuation||acceptedResults.user_visual?.disposition==='NOTIFICATION_ONLY'
+        ?ctx.executionAuthority:null)});
     writeNew(finalPath,receipt);if(afterDurable)await afterDurable('final-receipt',ctx);
   }
-  const receipt=read(finalPath);verifyKrmFinalReceipt(receipt,ctx.root,{contract:ctx.contract});
+  const receipt=read(finalPath);verifyKrmFinalReceipt(receipt,ctx.root,{contract:ctx.contract,closureOptions:ctx.closureOptions});
   // Re-prove health even after a final receipt / state-write interruption.
   assertRuntime(await a.snapshot());for(const s of stagesFor(ctx.bundle))await verifyCompleted(ctx,a,s,verifyReference(ctx.root,receipt.stages[s]));
@@ -1624,5 +1630,5 @@
     validationProfile.phaseSync('entry_authority',()=>{
       const identity=canonicalLiveAuthority(releaseData,{continuationAction:postRebootContinuation?args.action.slice(3):undefined,recoveryAction:args.action.slice(3)});
-      if(identity.g106_technical_closure||identity.g105_technical_closure||identity.hunt_technical_closure||identity.refine_technical_closure)assertG111BClosureAction(identity,args.action.slice(3));
+      assertG111BClosureAction(identity,args.action.slice(3));
       return identity;
     });
```

### krm-release-bundle.mjs

```diff
--- G106/krm-release-bundle.mjs
+++ S/krm-release-bundle.mjs
@@ -1,2 +1,3 @@
+import {FiniteArchiveSeal,finiteBaselineRefs,verifyFiniteArchive,archiveLimits} from './krm-finite-archive.mjs';
 import {auctionWebSchema} from './krm-auction-web-schema.mjs';
 import { ACCEPTED_BASELINE_CLOSURE,verifyAcceptedBaseline } from './krm-executor-contract.mjs';
@@ -8,7 +9,7 @@
 import { fileURLToPath } from 'node:url';
 import { randomUUID } from 'node:crypto';
-import { KRM, assertKrmTuple,krmSqlSourceSha, krmDigest,krmAdditiveSqlRetention,krmServiceHistoryIndex,krmAuctionSchema,assertKrmSealBinding,assertKrmSealExecutor,restoreKrmSealBinding,krmNativeConfigPaths } from './krm-release-identity.mjs';
+import { KRM, assertKrmTuple,krmSqlSourceSha, krmDigest,krmAdditiveSqlRetention,krmServiceHistoryIndex,krmAuctionSchema,assertKrmSealBinding,assertKrmSealExecutor,restoreKrmSealBinding,krmNativeConfigPaths,withKrmSealCall } from './krm-release-identity.mjs';
 import { validateHeader,git } from './web-complete-manifest.mjs';
-import { precheckKrmRelease,measureKrmReleasePhase,attachKrmPhaseTimings } from './krm-release-precheck.mjs';
+import { precheckKrmRelease,measureKrmReleasePhase,attachKrmPhaseTimings,KRM_PRODUCTION } from './krm-release-precheck.mjs';
 import { inspectExistingNativeBuild } from './krm-successor-contract.mjs';
 import { STATE,check,equal,sameHash,hash,read,at,now,writeNew,reference,verifyReference,verifyHistoryReference,identities,assertRoot,predecessorEvidence,predecessorNativeRecovery,
@@ -26,5 +27,6 @@

 import {verifyAbortedLineage} from './krm-abort-lineage.mjs';
-import {HUNT_REPAIR_CONTINUATION,verifyHuntRepairTooling} from './krm-v2-authority.mjs';
+import {HUNT_REPAIR_CONTINUATION,verifyHuntRepairTooling,verifyAcceptanceContinuationTooling} from './krm-v2-authority.mjs';
+import {CF970,verifyCF970Tooling} from './krm-hunt-cf970-continuation.mjs';
 import {REFINE_CLOSURE_CONTINUATION,verifyRefineClosureTooling,HUNT_CLOSURE_CONTINUATION,verifyHuntClosureTooling,G105_UNSTARTED_CONTINUATION,verifyG105ContinuationTooling,G108_SERVICE_ROLLBACK,verifyG108ServiceRollbackTooling,G111_ASSETS_CONTINUATION,G111B_CLOSURE_CONTINUATION,G112_CLOSURE_CONTINUATION,G106_CLOSURE_CONTINUATION,verifyG111AssetsContinuationTooling} from './krm-v2-authority.mjs';

@@ -91,8 +93,8 @@
 // New output only. Historical JSON and every ordered history row remain exact.
 // The aliases are logical source names, never a search/fallback into live state.
-export function sealPredecessorObjects({productionRoot,output,predecessor:p,testMode=false}) {
+export function sealPredecessorObjects({productionRoot,output,predecessor:p,testMode=false,archive}) {
   check(p.evidence_closure===undefined || p.evidence_closure===CURRENT_BASELINE_CLOSURE || p.evidence_closure===ACCEPTED_BASELINE_CLOSURE,'KRM_EVIDENCE_CLOSURE_INVALID');
   assertRoot(productionRoot,testMode);
-  check(fs.existsSync(output) && !path.resolve(output).toLowerCase().startsWith(
+  check((archive || fs.existsSync(output)) && !path.resolve(output).toLowerCase().startsWith(
     path.resolve(productionRoot).toLowerCase()+path.sep),'KRM_SEAL_OUTSIDE_PRODUCTION_REQUIRED');
   check(p && Array.isArray(p.history),'KRM_EVIDENCE_TABLE_INVALID');
@@ -107,5 +109,5 @@
     const bytes=fs.statSync(source).size;
     if(!objects.has(sha)) {
-      copyVerified(source,at(output,destination),sha);
+      if(archive)archive.source(destination,source,sha);else copyVerified(source,at(output,destination),sha);
       objects.set(sha,{path:destination,sha256:sha,bytes});
     } else check(objects.get(sha).bytes===bytes,'KRM_EVIDENCE_OBJECT_SIZE_CHANGED');
@@ -131,6 +133,7 @@
       ...(o.live_amendment?{live_amendment:o.live_amendment}:{})}))}:{}),
     ...(p.aborted_lineage?{aborted_lineage:p.aborted_lineage}:{})};
+   if(p.source_config_amendment)predecessor.source_config_amendment=p.source_config_amendment;
   const predecessor_evidence={schema_version:PREDECESSOR_OBJECTS_V2,objects:[...objects.values()],aliases:[...aliases.values()]};
-  verifyPredecessorObjects({schema_version:BUNDLE_V2,predecessor,predecessor_evidence},output);
+  if(!archive)verifyPredecessorObjects({schema_version:BUNDLE_V2,predecessor,predecessor_evidence},output);
   return {predecessor,predecessor_evidence};
 }
@@ -187,23 +190,38 @@
   const timings=[];
   try {
-    const result=await measureKrmReleasePhase(timings,'SEAL_TOTAL',()=>sealKrmBundleMeasured(options,timings));
+    const result=await measureKrmReleasePhase(timings,'SEAL_TOTAL',()=>withKrmSealCall(options,callContext=>sealKrmBundleMeasured({...options,callContext},timings)));
     return {...result,phase_timings:timings.map(r=>({...r}))};
   } catch(error) { throw attachKrmPhaseTimings(error,'seal_phase_timings',timings); }
 }

-async function sealKrmBundleMeasured({manifestPath,nativeRoot,buildReceipt,productionRoot,owner,output,rollover=false,binding,testMode=false,testAdapters={}},timings) {
-  const KRM=binding?assertKrmSealBinding(binding,{manifestPath,buildReceipt,owner,rollover}):historicalKrm;
+// R1: a new seal over a FINALIZED predecessor binds the accepted terminal
+// baseline, so its work follows this release instead of every ancestor.
+// CURRENT_BASELINE_V1 and the legacy closure stay readable for existing seals;
+// an APPLIED predecessor has no terminal receipt and keeps its existing mode.
+export function assertNewSealEvidenceClosure(KRM,rollover) {
+  if(rollover && KRM.rollover?.predecessor?.terminal==='FINALIZED')
+    check(KRM.rollover.evidence_closure===ACCEPTED_BASELINE_CLOSURE,'KRM_NEW_SEAL_ACCEPTED_BASELINE_REQUIRED');
+}
+
+async function sealKrmBundleMeasured({manifestPath,nativeRoot,buildReceipt,productionRoot,owner,output,rollover=false,binding,testMode=false,testAdapters={},callContext,archivePlanOnly=false},timings) {
+  const KRM=binding?assertKrmSealBinding(binding,{manifestPath,nativeRoot,buildReceipt,productionRoot,owner,rollover},callContext):historicalKrm;
   check(testMode || Object.keys(testAdapters).length===0,'KRM_TEST_ADAPTER_FORBIDDEN');
+  // Canonical new seals reject the closure before the remote/executor source gate.
+  assertNewSealEvidenceClosure(KRM,rollover && !testMode && path.resolve(productionRoot).toLowerCase()===path.resolve(KRM_PRODUCTION).toLowerCase());
+  if(!archivePlanOnly && rollover && !testMode && KRM.rollover?.predecessor?.terminal==='FINALIZED')archiveLimits(KRM.rollover.archive_limits);
   if(binding && !testMode)assertKrmSealExecutor(binding,toolingRoot);
   assertRoot(productionRoot,testMode);
   check(owner===KRM.owner && !fs.existsSync(output),'KRM_SEAL_ARGUMENTS_INVALID');
   check(!path.resolve(output).toLowerCase().startsWith(path.resolve(productionRoot).toLowerCase()+path.sep),'KRM_SEAL_OUTSIDE_PRODUCTION_REQUIRED');
+  // Before precheck: a wrong closure fails before any history is read. Every
+  // non-test seal targets canonical Production (assertRoot); temp-root fixtures
+  // may still build CURRENT/legacy seals to cover the existing-seal readers.
   const proof=await measureKrmReleasePhase(timings,'PRECHECK',async()=>{
-    const result=await precheckKrmRelease({manifestPath,nativeRoot,buildReceipt,productionRoot,owner,rollover,binding,testMode,testAdapters});
+    const result=await precheckKrmRelease({manifestPath,nativeRoot,buildReceipt,productionRoot,owner,rollover,binding,testMode,testAdapters,callContext});
     check(result.eligible,'KRM_ADMISSION_FAILED:'+result.errors.join(','));
     return result;
   });
   return measureKrmReleasePhase(timings,'CONSTRUCT',
-    ()=>constructKrmBundle({manifestPath,nativeRoot,buildReceipt,productionRoot,owner,output,rollover,proof,binding,testMode}));
+    ()=>constructKrmBundle({manifestPath,nativeRoot,buildReceipt,productionRoot,owner,output,rollover,proof,binding,testMode,callContext,archivePlanOnly}));
 }

@@ -252,6 +270,6 @@

 // The production entry always obtains its own fresh admission before construction.
-function constructKrmBundle({manifestPath,nativeRoot,buildReceipt,productionRoot,owner,output,rollover=false,proof,binding,testMode=false}) {
-  const KRM=binding?assertKrmSealBinding(binding,{manifestPath,buildReceipt,owner,rollover}):historicalKrm;
+function constructKrmBundle({manifestPath,nativeRoot,buildReceipt,productionRoot,owner,output,rollover=false,proof,binding,testMode=false,callContext,archivePlanOnly=false}) {
+  const KRM=binding?assertKrmSealBinding(binding,{manifestPath,nativeRoot,buildReceipt,productionRoot,owner,rollover},callContext):historicalKrm;
   if(binding && !testMode)assertKrmSealExecutor(binding,toolingRoot);
   if(binding)check(proof.producer_binding_sha256===binding.inputs.contractSha256 && proof.producer_release_digest===binding.release.digest,'KRM_PRODUCER_PROOF_CHANGED');
@@ -266,17 +284,25 @@
   if(scoped)inspectExistingNativeBuild(build,nativeRoot,KRM);
   const beforeStateHash=hash(at(productionRoot,STATE));
-  fs.mkdirSync(output,{recursive:false});
+  const finite=rollover && proof.predecessor?.evidence_closure===ACCEPTED_BASELINE_CLOSURE;
+  const archive=finite?new FiniteArchiveSeal():null;
+  if(archive&&!archivePlanOnly)archiveLimits(KRM.rollover.archive_limits);
+  check(!archivePlanOnly||archive,'KRM_FINITE_ARCHIVE_PLAN_MODE');
+  const closure=archive?finiteBaselineRefs(proof.predecessor,r=>verifyReference(productionRoot,r)):null;
+  const copy=(source,target,sha)=>archive?archive.source(path.relative(output,target).replaceAll('\\','/'),source,sha):copyVerified(source,target,sha);
+  const value=(file,v)=>archive?archive.value(path.relative(output,file).replaceAll('\\','/'),v):writeNew(file,v);
+  const ref=(root,file)=>archive?archive.reference(path.relative(root,file).replaceAll('\\','/')):reference(root,file);
+  if(!archive)fs.mkdirSync(output,{recursive:false});
   if(binding){
-    copyVerified(binding.inputs.contractFile,at(output,'producer-contract.json'),binding.inputs.contractSha256);
-    copyVerified(binding.inputs.releaseFile,at(output,'producer-release.json'),binding.inputs.releaseSha256);
-  }
-  copyVerified(manifestPath,at(output,'manifest.json'),proof.admission_manifest_sha256);
-  copyVerified(buildReceipt,at(output,'native-build.json'),hash(buildReceipt));
-  writeNew(at(output,'preflight.json'),proof);copyVerified(at(productionRoot,STATE),at(output,'baseline.json'),beforeStateHash);
+    copy(binding.inputs.contractFile,at(output,'producer-contract.json'),binding.inputs.contractSha256);
+    copy(binding.inputs.releaseFile,at(output,'producer-release.json'),binding.inputs.releaseSha256);
+  }
+  copy(manifestPath,at(output,'manifest.json'),proof.admission_manifest_sha256);
+  copy(buildReceipt,at(output,'native-build.json'),hash(buildReceipt));
+  value(at(output,'preflight.json'),proof);copy(at(productionRoot,STATE),at(output,'baseline.json'),beforeStateHash);
   const native=[...build.artifacts.map(r=>({path:'.local/ro-stack/rathena/'+r.path,
     source:'native/'+r.path,sha256:r.sha256,original:scoped?r.source_file:at(artifactRoot,r.path)})),
     ...build.config_artifacts.map(r=>({path:'.local/ro-stack/rathena/'+r.source_path,
       source:'native/'+r.source_path,sha256:r.sha256,original:scoped?r.source_file:at(nativeRoot,r.source_path)}))].map(r=>{
-    copyVerified(r.original,at(output,r.source),r.sha256);
+    copy(r.original,at(output,r.source),r.sha256);
     const {original,...sealed}=r;return {...sealed,preimage_sha256:proof.rollback_plan.native_preimages.find(x=>x.path===r.path)?.sha256};
   });
@@ -284,11 +310,11 @@
     const result=spawnSync('git',['show',krmSqlSourceSha(r,KRM)+':'+r.path],{cwd:sqlSourceRoot(r,KRM,nativeRoot,manifest.candidate_root),windowsHide:true,timeout:30000});
     check(result.status===0 && krmDigest(result.stdout)===r.git_blob_sha256,'KRM_SQL_SOURCE_CHANGED');
-    const source='sql/'+i+'.sql';fs.mkdirSync(at(output,'sql'),{recursive:true});
-    fs.writeFileSync(at(output,source),result.stdout,{flag:'wx'});
+    const source='sql/'+i+'.sql';if(archive)archive.bytes(source,result.stdout);else {fs.mkdirSync(at(output,'sql'),{recursive:true});
+      fs.writeFileSync(at(output,source),result.stdout,{flag:'wx'});}
     return {path:r.path,source,sha256:r.git_blob_sha256};
   });
   const payloadSources=new Map(krmPayloadSources(manifest,rollover?proof.predecessor:null,KRM.rollover?.config?.launcher_path).map(r=>[r.path,r.source]));
   const files=manifest.files.map(r=>{
-    const source=payloadSources.get(r.path);copyVerified(at(manifest.candidate_root,r.path),at(output,source),r.sha256);
+    const source=payloadSources.get(r.path);copy(at(manifest.candidate_root,r.path),at(output,source),r.sha256);
     return {path:r.path,source,sha256:r.sha256,source_class:r.source_class,
       preimage_sha256:r.production_preimage==='ABSENT'?null:r.production_preimage_sha256};
@@ -298,14 +324,15 @@
     const previous=read(at(productionRoot,'.local/ro-stack/krm-transactions/'+proof.predecessor.transaction_id+'/bundle/bundle.json'));
     const config=prepareRolloverConfig(productionRoot,manifest.candidate_root,manifest,{bundle:previous},KRM);
-    sealRolloverConfigPayloads(output,config);
+    if(archive)for(const payload of config.payloads||[{source:config.rows[0].source,bytes:config.bytes}])archive.bytes(payload.source,payload.bytes);
+    else sealRolloverConfigPayloads(output,config);
     let hubPackage=null;
     if(KRM.rollover?.hub_package) {
       const spec=KRM.rollover.hub_package,sourceManifest=at(spec.package_root,'manifest.json');
-      copyVerified(sourceManifest,at(output,'hub-package/manifest.json'),spec.manifest_sha256);
-      const packageManifest=read(at(output,'hub-package/manifest.json'));
+      copy(sourceManifest,at(output,'hub-package/manifest.json'),spec.manifest_sha256);
+      const packageManifest=read(sourceManifest);
       check(equal(packageManifest.files?.map(x=>x.path).sort(),[...HUB_FILES].sort()),'KRM_HUB_SEAL_MANIFEST_INVALID');
       const packageFiles=packageManifest.files.map(row=>{
         const destination='hub-package/'+row.path;
-        copyVerified(at(spec.package_root,row.path),at(output,destination),row.sha256);
+        copy(at(spec.package_root,row.path),at(output,destination),row.sha256);
         return {path:destination,sha256:row.sha256};
       });
@@ -314,5 +341,5 @@
     }
     const p=proof.predecessor;
-    const sealed=sealPredecessorObjects({productionRoot,output,predecessor:p,testMode});
+    const sealed=sealPredecessorObjects({productionRoot,output,predecessor:p,testMode,archive});
     recovery={...sealed,config:config.rows,config_identity_sha256:krmDigest(JSON.stringify(config.rows)),
       ...(config.launcher_update?{config_launcher_update:config.launcher_update}:{}),
@@ -324,7 +351,7 @@
       recovery.asset_delta=proof.asset_delta;recovery.asset_component={};
       for(const key of ['previous','candidate']) {
-        const ref=proof.asset_component[key],destination='assets/'+key+'-manifest.json';
-        copyVerified(ref.path,at(output,destination),ref.sha256);
-        recovery.asset_component[key]=reference(output,at(output,destination));
+        const componentRef=proof.asset_component[key],destination='assets/'+key+'-manifest.json';
+        copy(componentRef.path,at(output,destination),componentRef.sha256);
+        recovery.asset_component[key]=ref(output,at(output,destination));
       }
     }
@@ -335,13 +362,16 @@
     dashboard_ownership:'krm-dashboard-caller-ownership-v2',
     dashboard_caller_helper:{path:'ops/ro-stack/dashboard-caller-job.ps1',sha256:hash(at(toolingRoot,'ops/ro-stack/dashboard-caller-job.ps1'))},
-    preflight:reference(output,at(output,'preflight.json')),manifest:reference(output,at(output,'manifest.json')),
-    native_build:reference(output,at(output,'native-build.json')),baseline:reference(output,at(output,'baseline.json')),
+    preflight:ref(output,at(output,'preflight.json')),manifest:ref(output,at(output,'manifest.json')),
+    native_build:ref(output,at(output,'native-build.json')),baseline:ref(output,at(output,'baseline.json')),
     baseline_sha256:beforeStateHash,rollback:proof.rollback_plan,native,sql,files,
     ...(manifest.removed_files.length?{removed_files:manifest.removed_files.map(r=>({path:r.path,sha256:null,preimage_sha256:r.before_sha256,source_class:'PRIVATE_ASSET_RELEASE'}))}:{}),
     abort_tooling:['krm-abort.mjs','krm-abort-lineage.mjs'].map(p=>({path:'ops/ro-stack/'+p,sha256:hash(at(toolingRoot,'ops/ro-stack/'+p))})),
-    ...(binding?{producer_binding:{contract:reference(output,at(output,'producer-contract.json')),
-      release:reference(output,at(output,'producer-release.json'))}}:{}),
+    ...(binding?{producer_binding:{contract:ref(output,at(output,'producer-contract.json')),
+      release:ref(output,at(output,'producer-release.json'))}}:{}),
     executor_tooling:executorFiles.map(p=>({path:p,sha256:hash(at(toolingRoot,p))})),...recovery};
-  writeNew(at(output,'bundle.json'),b);
+  if(archive){const completed=archive.finish(b,closure,KRM.rollover.archive_limits,{planOnly:archivePlanOnly});
+    if(archivePlanOnly)return {archive_plan:completed.plan,production_touched:false,output_created:false};
+    archive.write(output,copyVerified,writeNew);
+  }else value(at(output,'bundle.json'),b);
   return {bundle:at(output,'bundle.json'),sha256:hash(at(output,'bundle.json')),file_count:files.length,production_touched:false};
 }
@@ -359,4 +389,5 @@
     verifyReference(dir,b.producer_binding.contract);verifyReference(dir,b.producer_binding.release);}
   const context=b.schema_version===BUNDLE_V2?verifyPredecessorObjects(b,dir):null;
+  verifyFiniteArchive(b,dir,KRM,r=>verifyReference(context||dir,r));
   const proof=verifyReference(dir,b.preflight),m=verifyReference(dir,b.manifest),state=verifyReference(dir,b.baseline);
   check(equal(b.rollback?.additive_sql_retention||null,krmAdditiveSqlRetention(KRM)),'KRM_SCHEMA_RETAINED_ROLLBACK_REQUIRED');
@@ -491,5 +522,5 @@
   } else check(!b.config && !b.config_identity_sha256 && !b.asset_delta && !b.asset_component &&
     b.sql_adoption_count===undefined && !b.config_mode && !b.native_mode && !b.web_mode && b.config_launcher_update===undefined,'KRM_CONFIG_WITHOUT_ROLLOVER');
-  let webRecoveryTooling=null,s16RecoveryTooling=null,g108RecoveryTooling=null;
+  let webRecoveryTooling=null,s16RecoveryTooling=null,g108RecoveryTooling=null,acceptanceTooling=null;
   if(!testMode) {
     const webAmended=sha256.toUpperCase()===WEB_RECOVERY_BUNDLE &&
@@ -503,5 +534,7 @@
     const g108Amended=sameHash(sha256,G108_PINS.bundle_sha256)&&git(toolingRoot,'rev-parse','HEAD')!==b.tooling?.git_sha&&
       path.resolve(file).toLowerCase()===path.resolve(root,'.local/ro-stack/krm-transactions',G108_PINS.transaction_id,'bundle/bundle.json').toLowerCase();
-    if(sameHash(sha256,HUNT_REPAIR_CONTINUATION.bundle_sha256)&&git(toolingRoot,'rev-parse','HEAD')!==b.tooling?.git_sha)
+    if(sameHash(sha256,CF970.bundle_sha256)&&git(toolingRoot,'rev-parse','HEAD')!==b.tooling?.git_sha)
+      verifyCF970Tooling({bundle:b,bundleHash:sha256,producerRelease:binding?.release,toolingRoot,executorFiles,hashFile:p=>hash(at(toolingRoot,p))});
+    else if(sameHash(sha256,HUNT_REPAIR_CONTINUATION.bundle_sha256)&&git(toolingRoot,'rev-parse','HEAD')!==b.tooling?.git_sha)
       verifyHuntRepairTooling({bundle:b,bundleHash:sha256,producerRelease:binding?.release,toolingRoot,executorFiles,hashFile:p=>hash(at(toolingRoot,p))});
     else if(sameHash(sha256,REFINE_CLOSURE_CONTINUATION.bundle_sha256)&&git(toolingRoot,'rev-parse','HEAD')!==b.tooling?.git_sha)
@@ -520,4 +553,6 @@
     else if(s10Amended)verifySuccessor10Amendment({bundle:b,bundleHash:sha256,toolingRoot,executorFiles,hashFile:p=>hash(at(toolingRoot,p))});
     else if(s16Amended)s16RecoveryTooling=verifySuccessor16Amendment({bundle:b,bundleHash:sha256,toolingRoot,executorFiles,hashFile:p=>hash(at(toolingRoot,p))});
+    else if(binding&&git(toolingRoot,'rev-parse','HEAD')!==b.tooling?.git_sha)
+      acceptanceTooling=verifyAcceptanceContinuationTooling({bundle:b,bundleHash:sha256,producerRelease:binding.release,root,toolingRoot,executorFiles,hashFile:p=>hash(at(toolingRoot,p))});
     else {
       check(git(toolingRoot,'rev-parse','HEAD')===b.tooling?.git_sha &&
@@ -576,4 +611,5 @@
   for(const r of [...b.native,...b.sql,...b.files,...(b.config||[])])check(sameHash(hash(at(dir,r.source)),r.sha256),'KRM_STAGED_BYTES_CHANGED');
   return {bundle:b,bundleRoot:dir,manifest:m,baseline:state,...(binding?{binding,contract:KRM}:{}),...(webRecoveryTooling?{webRecoveryTooling}:{}),
+    ...(acceptanceTooling?{acceptanceTooling}:{}),
     ...(s16RecoveryTooling?{s16RecoveryTooling}:{}),...(g108RecoveryTooling?{g108RecoveryTooling}:{})};
 }
```

### krm-executor-contract.mjs

```diff
--- G106/krm-executor-contract.mjs
+++ S/krm-executor-contract.mjs
@@ -5,7 +5,8 @@
 import { boundedPath, digest, readJson, decodeGovernanceJson } from './legacy-production-baseline.mjs';
 import { KRM,krmDigest,krmAdditiveSqlRetention,restoreKrmSealBinding,KRM_RETIRABLE_LOGIN_BACKGROUND as LOGIN_BACKGROUND } from './krm-release-identity.mjs';
-import { assertRecoveryLive } from './krm-runtime-recovery.mjs';
+import { assertRecoveryLive,assertRuntime,projectNativeGeneration,completedNativeStageGeneration } from './krm-runtime-recovery.mjs';
+export {assertRuntime};
 import {nativeNotStarted} from './krm-successor10-recovery.mjs';
-
+import {sealedSkill516} from './krm-skill516-config.mjs';
 import {verifyAbortedLineage} from './krm-abort-lineage.mjs';
 import {verifyFailedClosureTerminal as verifyS16FailedClosureTerminal,verifyFailedClosurePacket as verifyS16FailedClosurePacket,consumedFailureCount} from './krm-g95-failed-closure.mjs';
@@ -14,5 +15,5 @@
 import {webRuntimeSourceClass} from './web-runtime-source-policy.mjs';
 import {verifyStartOwnership} from './krm-launch-ownership.mjs';
-import {G106_RECOVERY,G106_SERVICE,G106_ROLLBACK_CONTINUATION} from './krm-v2-authority.mjs';
+import {G106_RECOVERY,G106_SERVICE,G106_ROLLBACK_CONTINUATION,verifyAcceptanceVerifierProvenance} from './krm-v2-authority.mjs';

 const historicalKrm=KRM;
@@ -74,9 +75,5 @@
 export const predecessorJournalStatus=p=>p.terminal?'FINALIZED':'APPLIED';

-// Composite predecessor (G8L-89): a FINALIZED KRM base followed by Web-only
-// overlays that promoted without a KRM journal. Each overlay is admitted only
-// from its own durable, hash-bound receipts; no journal is ever synthesized.
-// Every overlay consumed one fencing generation, so the next successor fence
-// continues after the last overlay rather than after the KRM base lease.
+// Terminal fences authenticate the final KRM base, overlays and failed closures.
 export const WEB_OVERLAY_SCHEMAS=Object.freeze(['web-only-login-final-v1','web-only-g95-final-v1','web-only-v2-final-v1']);
 export const WEB_OVERLAY_KEYS=Object.freeze(['final_receipt','closed','lease_released','dashboard_receipt']);
@@ -86,5 +83,5 @@
     webOverlays(p).reduce((n,o)=>n+consumedFailureCount(o.consumed_failed_evidence||[]),0)+1;
   if(composite?.state?.last_failed_transaction_closure===undefined)return next;
-  check(p.terminal && webOverlays(p).length>0,'KRM_TERMINAL_FAILED_FENCE_CONTEXT');
+  check(p.terminal && composite.chain?.last,'KRM_TERMINAL_FAILED_FENCE_CONTEXT');
   const proof=assertCompositeState(composite.root,composite.state,{chain:composite.chain,
     baseRelease:composite.baseRelease,scan:false,closureOptions:composite.closureOptions||{}});
@@ -92,7 +89,5 @@
   return proof.next_fence;
 }
-// A failed control transaction after the final overlay also consumed a fence.
-// Read the sealed predecessor state, then authenticate its immutable closure;
-// neither the current shared state nor a bare higher generation is authority.
+// Verify the sealed predecessor state before advancing its fence.
 export function verifiedPredecessorNextFence(bundle,base,lease,contract=historicalKrm,
   {root=bundle.production_root,closureOptions={testMode:bundle.test_mode}}={}) {
@@ -105,6 +100,4 @@
       pending.transaction_id===p.transaction_id && state.pending_krm_transaction===p.transaction_id,
       'KRM_APPLIED_FENCE_CONTEXT');
-    // An older failed-control marker belongs to the retained product history.
-    // This active journal already consumed that fence when it was applied.
     return predecessorNextFence(p,lease);
   }
@@ -112,6 +105,14 @@
   const old=predecessorEvidence(bundle,base,{path:'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/bundle.json',
     sha256:p.bundle_sha256}).value;
-  const effective=effectivePredecessor(bundle,base,old,lease,contract);
-  return predecessorNextFence(p,lease,{root,state,chain:effective.chain,baseRelease:old.release,closureOptions});
+  const effective=effectivePredecessor(bundle,base,old,lease,contract),ref=p.terminal?.final_receipt;
+  const chain=effective.chain||{last:{transaction_id:p.transaction_id,fence:lease.fencing_generation,
+    final_receipt:{path:ref?.original_path??ref?.path,sha256:ref?.sha256},web_sha:effective.release.web_sha,asset_sha:effective.release.asset_sha}};
+  const next=predecessorNextFence(p,lease,{root,state,chain,baseRelease:old.release,closureOptions});
+  if(!webOverlays(p).length && state.last_failed_transaction_closure.fencing_generation<lease.fencing_generation){
+    const latest=state.latest_deployment_transaction_state,j=verifyReference(base,p.journal);
+    check(latest?.transaction_id===p.transaction_id&&latest.status==='FINALIZED'&&latest.fence===lease.fencing_generation&&
+      latest.revision===j.revision&&sameHash(latest.receipt_sha256,ref.sha256),'KRM_TERMINAL_FINALIZED_CONTROL_CHANGED');
+  }
+  return next;
 }
 const OVERLAY_RECEIPT_FILES={final_receipt:'final-receipt.json',closed:'closed.json',lease_released:'lease-released.json'};
@@ -354,5 +355,4 @@
   }
 }
-// Effective predecessor Web rows for any caller holding the sealed bundle.
 export function effectivePredecessor(bundle,dir,oldBundle,lease,KRM=historicalKrm) {
   const p=bundle.predecessor;
@@ -365,5 +365,6 @@
   check(!terminal?.effective_config_identity||corrected&&sameHash(terminal.effective_config_identity,corrected.identity),
     'KRM_G108_HUB_EFFECTIVE_CONFIG');
-  const config=corrected?.config??oldBundle.config,config_identity_sha256=corrected?.identity??oldBundle.config_identity_sha256;
+  const amended=sealedSkill516(bundle,dir,oldBundle,KRM);
+  const config=amended?.config??corrected?.config??oldBundle.config,config_identity_sha256=amended?.identity??corrected?.identity??oldBundle.config_identity_sha256;
   const job=terminal?.web_amendment?verifyG108JobWebRecord(r=>predecessorEvidence(bundle,dir,r).value,
     terminal.web_amendment,oldBundle,lease):null;
@@ -386,6 +387,5 @@
     !(b.config||[]).some(c=>c.path.toLowerCase()===r.path.toLowerCase())).concat(s==='web'?(b.removed_files||[]):[]);
 export const adoptedAssetRows = b => b.asset_delta?.adopted || b.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE');
-// Adoption requires the entire effective Web representation and its existing
-// receipt lineage. Overlay caller ownership is a distinct, unsupported contract.
+// Adoption preserves the complete effective Web representation and receipt lineage.
 export function unchangedWebMatches(b,effective) {
   if(!b.predecessor || b.asset_delta || effective.chain || effective.receipt_supported===false || b.release.web_sha!==effective.release?.web_sha ||
@@ -667,10 +667,4 @@
   }
 }
-export function assertRuntime(r) {
-  check(r?.pass===true && ['login','char','map'].every(x=>r.counts?.[x]===1 && r.pids?.[x]>0) &&
-    r.dashboard_pid>0 && r.database_pid>0 && r.openkore_runtime_count===0 &&
-    r.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES','KRM_SINGLE_RUNTIME_REQUIRED');
-  return r;
-}
 // Resolve references made by the old journal only through hashbound copied
 // history. The old bundle is not validated against the new release tuple.
@@ -700,19 +694,20 @@
         x.path===r.path && sameHash(x.sha256,r.sha256) && sameHash(r.preimage_sha256,x.sha256))),
       'KRM_TERMINAL_NATIVE_ADOPTION_CHANGED');
-    const runtime=assertRuntime(receipt.runtime),services=Object.fromEntries(['login','char','map'].map(n=>{
-      const process=runtime.processes?.[n],row=old.native.find(r=>r.path.endsWith('/'+n+'-server.exe'));
-      check(process?.pid===runtime.pids[n] && Number.isFinite(Date.parse(process.started_at)) &&
-        typeof process.executable_path==='string' && row && runtime.native_port_owners?.[n]?.length===1 &&
-        runtime.native_port_owners[n][0]===process.pid,'KRM_TERMINAL_NATIVE_RUNTIME_INVALID');
-      return [n,{pid:process.pid,start_time:process.started_at,exe_path:process.executable_path,
-        exe_hash:row.sha256,config_identity:bundle.config_identity_sha256}];
-    }));
     // Project the sealed final snapshot into the existing in-memory adoption interface.
     // The durable reference remains the original final receipt, never a fabricated recovery file.
     return {attempt:null,result:p.terminal.final_receipt,generation:p.terminal.final_receipt,
-      value:{schema_version:'krm-runtime-generation-v1',transaction_id:p.transaction_id,bundle_sha256:p.bundle_sha256,
-        original_native_stage:verifyReference(base,p.journal).stages.native,runtime,services}};
+      value:projectNativeGeneration(bundle,receipt.runtime,{transaction_id:p.transaction_id,bundle_sha256:p.bundle_sha256,
+        original_native_stage:verifyReference(base,p.journal).stages.native})};
   }
   const prefix='.local/ro-stack/krm-transactions/'+p.transaction_id+'/operational-recovery/';
+  if(p.evidence_closure==='CURRENT_BASELINE_V1' && !p.history.some(r=>r.original_path===prefix+'attempt.json')) {
+    if(bundle.schema_version===BUNDLE_V2 && !isEvidenceContext(base))base=verifyPredecessorObjects(bundle,base);
+    const j=verifyReference(base,p.journal),lease=predecessorLease(p,base),state=verifyReference(base,p.state),pending=verifyReference(base,p.pending);
+    const old=predecessorEvidence(bundle,base,{path:'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/bundle.json',sha256:p.bundle_sha256}).value;
+    const owner=verifiedPredecessorOwner(p,base,old),stage=j.stages?.native,entry=predecessorEvidence(bundle,base,stage),r=entry.value;
+    // The completed stage remains the durable generation reference; no recovery files are created.
+    return {attempt:null,result:entry.ref,generation:entry.ref,value:completedNativeStageGeneration(bundle,
+      {predecessor:p,journal:j,lease,state,pending,old,stage:r,owner,stageCount:stagesFor(old).length})};
+  }
   const get=name=>{
     const matches=p.history.filter(r=>r.original_path===prefix+name);
@@ -751,4 +746,5 @@
   assertRecoveryLive(snapshot,root,bundle);
   check(snapshot.database_pid===g.runtime.database_pid &&
+    (!g.runtime.procdump_receipt?.runtimeGenerationId || snapshot.procdump_receipt?.runtimeGenerationId===g.runtime.procdump_receipt.runtimeGenerationId) &&
     ['login','char','map'].every(n=>{
       const p=snapshot.processes[n],old=g.services[n],row=bundle.native.find(r=>r.path.endsWith('/'+n+'-server.exe'));
@@ -1271,5 +1267,5 @@
   {...contract,web:{...contract.web,accepted_source_sha:G108_JOB_WEB.web_sha}}:contract;

-export function verifyKrmFinalReceipt(receipt,root,{currentBytes=true,contract=historicalKrm}={}) {
+export function verifyKrmFinalReceipt(receipt,root,{currentBytes=true,contract=historicalKrm,closureOptions}={}) {
   const KRM=contract;
   check(receipt?.schema_version==='krm-deployment-receipt-v1' && receipt.result==='PROMOTED' &&
@@ -1298,4 +1294,6 @@
       receipt.receipt_identity?.EXECUTOR_SCHEMA===d.executor.schema_version&&receipt.receipt_identity.EXECUTOR_SHA===d.cutover?.executor_exact_sha&&
       receipt.receipt_identity.MANIFEST_SCHEMA===d.schema_version&&receipt.receipt_identity.MANIFEST_DIGEST===d.digest,'V2_TERMINAL_RELEASE_IDENTITY');
+    if(receipt.live_acceptance_results?.user_visual?.disposition==='NOTIFICATION_ONLY'||receipt.verifier_provenance)
+      verifyAcceptanceVerifierProvenance(receipt,d);
   }
   check(['krm-admitted-bundle-v1',BUNDLE_V2].includes(bundle.schema_version) &&
@@ -1306,5 +1304,5 @@
     const recorded=verifyReference(root,receipt.runtime_generation);
     const adopted=bundle.native_mode==='ADOPT',recovery=adopted?predecessorNativeRecovery(bundle,bundleRoot):null;
-    const g=adopted && bundle.predecessor.terminal?recovery.value:recorded;
+    const g=adopted?recovery.value:recorded;
     check(g.schema_version==='krm-runtime-generation-v1' &&
       (adopted ? equal(receipt.runtime_generation,reference(root,at(bundleRoot,recovery.generation.path))) &&
@@ -1330,5 +1328,5 @@
     check(h.transaction_id===receipt.transaction_id && h.lease_id===receipt.lease_id && h.lease_id===old.lease_id &&
       sameHash(h.bundle_sha256,receipt.bundle.sha256) && sameHash(h.config_identity_sha256,bundle.config_identity_sha256) &&
-      h.fencing_generation===receipt.fencing_generation && h.fencing_generation===verifiedPredecessorNextFence(bundle,bundleRoot,old,KRM,{root}) &&
+      h.fencing_generation===receipt.fencing_generation && h.fencing_generation===verifiedPredecessorNextFence(bundle,bundleRoot,old,KRM,{root,...(closureOptions?{closureOptions}:{})}) &&
       equal(intent.original.lease,predecessorOriginalLease(bundle.predecessor,bundleRoot)) &&
       intent.next.lease.transaction_id===receipt.transaction_id &&
@@ -2308,15 +2306,20 @@
     const gate=a.gates?.[key];check(gate?.evidence?.path&&gate.evidence.sha256,'KRM_ACCEPTANCE_GATE_REQUIRED:'+key);
     const proof=verifyReference(base,gate.evidence);proofs[key]=proof;
+    check(key!=='user_visual'||(proof.status!=='NOT_OBSERVED'&&proof.disposition!=='NOTIFICATION_ONLY')||
+      gate.pass===false&&proof.pass===false,'KRM_VISUAL_NOTIFICATION_TRUTH');
     const deferred=key==='user_visual'&&gate.pass===false;
     check((deferred?proof.pass===false:gate.pass===true&&proof.pass===true)&&equal(proof.release,identities(KRM))&&
       (key==='user_visual'||proof.transaction_id===a.transaction_id),'KRM_ACCEPTANCE_EVIDENCE_INVALID:'+key);
     if(deferred){
-      const followup=a.transaction_id===G111_VISUAL_FOLLOWUP.transaction_id;
-      const d=followup?g111VisualFollowup(a,proof):a.transaction_id===G108_SERVICE_VISUAL_DEFERRAL.transaction_id?G108_SERVICE_VISUAL_DEFERRAL:
+      const notification=proof.status==='NOT_OBSERVED'&&proof.disposition==='NOTIFICATION_ONLY';
+      const followup=!notification&&a.transaction_id===G111_VISUAL_FOLLOWUP.transaction_id;
+      const d=notification?{status:'NOT_OBSERVED',disposition:'NOTIFICATION_ONLY'}:
+        followup?g111VisualFollowup(a,proof):a.transaction_id===G108_SERVICE_VISUAL_DEFERRAL.transaction_id?G108_SERVICE_VISUAL_DEFERRAL:
         a.release?.web_sha===G108_JOB_WEB.web_sha?{...G108_VISUAL_DEFERRAL,
         release:{...G108_VISUAL_DEFERRAL.release,web_sha:G108_JOB_WEB.web_sha}}:G108_VISUAL_DEFERRAL;
-      check(followup||a.transaction_id===d.transaction_id&&a.lease_id===d.lease_id&&sameHash(a.bundle_sha256,d.bundle_sha256)&&equal(a.release,d.release)&&
+      check(notification?proof.transaction_id===a.transaction_id&&proof.observed===false:
+        followup||a.transaction_id===d.transaction_id&&a.lease_id===d.lease_id&&sameHash(a.bundle_sha256,d.bundle_sha256)&&equal(a.release,d.release)&&
         equal(proof.authorization,d)&&proof.transaction_id===d.transaction_id&&proof.observed===false&&proof.status===d.status&&proof.disposition===d.disposition,
-        'KRM_G108_VISUAL_DEFERRAL_NOT_AUTHORIZED');
+        notification?'KRM_VISUAL_NOTIFICATION_INVALID':'KRM_G108_VISUAL_DEFERRAL_NOT_AUTHORIZED');
       const browser=proofs.browser;
       check(browser.mode==='TEST_PLAYER_REAL_APP'&&browser.desktop?.pass===true&&browser.mobile?.pass===true&&
@@ -2327,5 +2330,6 @@
         check(ref?.path&&sameHash(hash(at(path.dirname(at(base,a.gates.browser.evidence.path)),ref.path)),ref.sha256),'KRM_G108_BROWSER_SCREENSHOT_REQUIRED');
       }
-      return {pass:true,technical_pass:true,user_visual:{pass:false,observed:followup,status:d.status,disposition:d.disposition,authorization_id:d.authorization_id}};
+      return {pass:true,technical_pass:true,user_visual:{pass:false,observed:followup,status:d.status,disposition:d.disposition,
+        ...(d.authorization_id?{authorization_id:d.authorization_id}:{})}};
     }
   }
```

## 原樣保存驗證

14/14 來源與收錄檔逐 byte 相同，14/14 通過 node --check（只解析語法，不執行 import 或腳本）。原始 formal-apply-once.mjs 第 22、45 行及 formal-health-once.mjs 第 22、28、51 行包含額外 CR，git diff --check 回報 trailing whitespace；依原樣要求保留，不修改來源或收錄檔。本清單自身已移除 diff 展示空白行的行末空白。此處只代表原樣收錄與語法檢查，不代表部署功能通過。

## 2026-10-12 靜態介面相容性核對

範圍：讀取 56ba8214 的函式簽名、回傳欄位、CLI parser，以及原始 Q 目錄的 packet／review／seal-error JSON。未 import 核心模組、未執行 14 個腳本、未存取即時服務作功能驗證。語法檢查不證明依賴已齊全。

| 包裝腳本 | 使用的介面 | 結果／限制 |
| --- | --- | --- |
| archive-plan-only.mjs | sealKrmBundle(options)，archivePlanOnly:true | 參數存在；archive_plan、production_touched、output_created 回傳符合。依賴 binding、有限封存與外部輸入，未執行 |
| seal-once.mjs | sealKrmBundle(options)，archivePlanOnly:false | 函式簽名相容；使用舊 bound-inputs-capped.json，原始 seal-error.json 已記錄 KRM_FINITE_ARCHIVE_CAP_PLAN_UNRELATED，不標成可用 PASS |
| seal-once-v2.mjs | 同上，bound-inputs-capped-v2.json | 參數與 bundle、sha256、file_count 回傳相符；只核介面，未重跑封存 |
| read-seal-and-cutover.mjs | verifyBundle(file,sha256,root,false,binding)、stagesFor(bundle)、adoptsStage(bundle,stage) | 參數及 bundle／manifest／bundleRoot 回傳相符；另需 release-data／identity／v2-authority |
| formal-admit-once.mjs | packet.commands.admit：v2-admit | 原始 packet 的 production-root、owner、transaction、release、release-sha256、bundle、bundle-sha256 均被 parser 接受；V2_ADMITTED_BUNDLE_VERIFIED 回傳存在 |
| formal-apply-once.mjs | packet.commands.apply：v2-apply，加 execute true | CLI 參數符合；APPLIED_AWAITING_ACCEPTANCE 回傳存在；外部 packet 決定真正 executor，並非自動使用本次收錄位置 |
| formal-health-once.mjs | packet.commands.health：v2-health，加 execute true | CLI 參數符合；本腳本未解析 health 語意結果，主要保存 exit code／stdout／狀態；不能視為完整功能驗收 |
| bind-finite-limits.mjs | 不直接呼叫三個核心；loadKrmSealBinding(inputs) | 56ba8214 的 identity export 存在；舊固定 64MiB 額外上限與後续 seal-once 的歷史拒絕對應，保留不修 |
| bind-finite-limits-v2.mjs | 不直接呼叫三核心；loadKrmSealBinding(inputs) | 使用 plan.metadata_reserve_bytes；identity export 存在；外部 plan 與輸入仍須具備 |
| concentrate-review.mjs | 建立 executor CLI argv，未執行核心 | 產生的 v2-admit／apply／health flags 符合上述 parser；寫死歷史 transaction／source／hash，並非通用新批次輸入 |
| prepare-apply-capacity.mjs | 只讀 bundle／reader JSON，不直接呼叫核心 | 使用 archive_plan.files／physical_bytes 等既有欄位；固定歷史數值，不保證其他批次相容 |
| prepare-named-admission.mjs | Git 操作與 package／reader JSON，不直接呼叫核心 | 不屬三核心函式相容性；歷史 authority／25 admissions／路徑與 force-with-lease argv 原樣保留，未執行 |
| publish-named-authority-once.mjs | fixedExecutorIdentity(S)，Git publication argv | release-data export 存在；另要求 S HEAD 等於 review.source、71 files 與 fingerprint，當前 S HEAD d0e0ecc... 不等於原始 review 的 56ba8214，原樣重跑會不符前置斷言 |
| qualify-preapply.mjs | fixedExecutorIdentity、canonicalLiveAuthority、runtimeAdapter | 不直接呼叫三核心；56ba8214 的相關 exports 存在；同樣要求 S HEAD 56ba8214，而當前 S 為 d0e0ecc...；不執行 runtime snapshot |

介面佐證：executor 第 1551 行 parser、1626 起 v2 dispatch、1650 起 admit、1659 起 execute 與 executeKrm 呼叫；bundle 第 189／206 行 seal、372 起 plan／bundle 回傳、379 行 verifyBundle 及 612 行回傳；contract 第 380／381 行 stagesFor／adoptsStage。附屬 export 以 git show 56ba8214:ops/ro-stack/{krm-release-identity,krm-release-data,krm-v2-authority}.mjs 只讀核對。

### 相容性缺口（僅列出，未修）

1. 本機綁定：多數腳本仍寫死 S 工具目錄，formal 三腳本從外部 packet 取得 executor。收錄路徑改變不會自動讓它們使用本分支三檔。
2. 外部資料未收錄：腳本透過 import.meta.url 的目錄 D 讀取 bound-inputs、concentrated-admission-and-recovery、named-admission-review、receipt、sealed 等 JSON；新的收錄目錄只有腳本，且兩層上方 R 的相對配置也不同。單靠這 17 檔不能直接重建原來工作目錄。
3. 不完整依賴：三檔 import 的其他模組尚未全部存在於本分支。以下列出直接靜態／literal dynamic import 缺檔，不宣稱是完整遞迴 closure。依本次僅收指定 17 檔要求，未自行補入。
4. 歷史 binding：v1 的 64MiB 上限有既存拒絕紀錄；發布／preapply 對 HEAD、fingerprint、檔案數、transaction、receipt 等硬編碼也無法泛用於新批次。
5. 靜態 callable 介面未找到缺少參數或 export 的問題，但路徑、輸入、依賴與版本前置條件不滿足。整體判定為「原樣收錄完成；獨立執行未就緒」，不是 runtime PASS。

三個核心檔案均通過 node --check，原始 Git blob／工作檔位元組相等。14 個腳本與前次提交及原始 Q 目錄 bytes 持續一致。未執行部署、未測試正式環境、未加入計時。

### krm-release-executor.mjs

- `ops/ro-stack/krm-abort.mjs`
- `ops/ro-stack/krm-accelerator-evidence.mjs`
- `ops/ro-stack/krm-authority-adapter.mjs`
- `ops/ro-stack/krm-deploy-plan.mjs`
- `ops/ro-stack/krm-g95-failed-closure.mjs`
- `ops/ro-stack/krm-g95-postapply-closure.mjs`
- `ops/ro-stack/krm-g95-stale-lock-recovery.mjs`
- `ops/ro-stack/krm-g95-terminal-resume.mjs`
- `ops/ro-stack/krm-hunt-abort-closure.mjs`
- `ops/ro-stack/krm-launch-ownership.mjs`
- `ops/ro-stack/krm-live-state-collector.mjs`
- `ops/ro-stack/krm-release-data.mjs`
- `ops/ro-stack/krm-release-identity.mjs`
- `ops/ro-stack/krm-rollover-admission.mjs`
- `ops/ro-stack/krm-rollover.mjs`
- `ops/ro-stack/krm-runtime-recovery.mjs`
- `ops/ro-stack/krm-session-runner.mjs`
- `ops/ro-stack/krm-successor-contract.mjs`
- `ops/ro-stack/krm-successor10-recovery.mjs`
- `ops/ro-stack/krm-successor16-failed-closure.mjs`
- `ops/ro-stack/krm-successor16-recovery.mjs`
- `ops/ro-stack/krm-v2-authority.mjs`
- `ops/ro-stack/krm-web-column.mjs`
- `ops/ro-stack/krm-web-only-executor.mjs`
- `ops/ro-stack/krm-web-recovery.mjs`

### krm-release-bundle.mjs

- `ops/ro-stack/krm-abort-lineage.mjs`
- `ops/ro-stack/krm-auction-web-schema.mjs`
- `ops/ro-stack/krm-finite-archive.mjs`
- `ops/ro-stack/krm-hunt-cf970-continuation.mjs`
- `ops/ro-stack/krm-release-identity.mjs`
- `ops/ro-stack/krm-release-precheck.mjs`
- `ops/ro-stack/krm-rollover-admission.mjs`
- `ops/ro-stack/krm-runtime-recovery.mjs`
- `ops/ro-stack/krm-scoped-native-build.mjs`
- `ops/ro-stack/krm-successor-contract.mjs`
- `ops/ro-stack/krm-successor10-recovery.mjs`
- `ops/ro-stack/krm-successor16-recovery.mjs`
- `ops/ro-stack/krm-v2-authority.mjs`
- `ops/ro-stack/krm-web-column.mjs`
- `ops/ro-stack/krm-web-recovery.mjs`

### krm-executor-contract.mjs

- `ops/ro-stack/krm-abort-lineage.mjs`
- `ops/ro-stack/krm-g95-failed-closure.mjs`
- `ops/ro-stack/krm-launch-ownership.mjs`
- `ops/ro-stack/krm-release-data.mjs`
- `ops/ro-stack/krm-release-identity.mjs`
- `ops/ro-stack/krm-runtime-recovery.mjs`
- `ops/ro-stack/krm-skill516-config.mjs`
- `ops/ro-stack/krm-successor10-recovery.mjs`
- `ops/ro-stack/krm-v2-authority.mjs`
- `ops/ro-stack/krm-web-only-admission.mjs`
- `ops/ro-stack/web-runtime-source-policy.mjs`

## 第三段第 2 項：封存 v1

2026-10-12：seal-once.mjs 與 bind-finite-limits.mjs 原樣移至 ops/ro-stack/deployment-wrappers/web742-skill516/archive/；現行入口保留 v2。上文原始收錄路徑與相容性表是歷史紀錄。
任務分支 git grep 的檔名引用僅在本文件，未找到程式呼叫 v1；此結論不涵蓋外部排程或其他歷史 worktree。原 Q 目錄不變。兩檔 node --check 通過，移前移後 Git blob 相同。封存檔只供查閱，搬移後相對 D/R 路徑不得作為執行入口。
