# 清主線固定紅的測試
全程繁體中文回報，簡短。PR #1096 已審過，不要再改它；從最新 origin/main 開新分支。只開 PR，不合併、不部署。
1. 先做，單獨一個 PR：`ops/ro-stack/dashboard/odin-undersea-glsl.mjs` 有 28 處 smoothstep 上下界寫反（規格未定義）。改成等價的合法寫法，畫面要與現在相同（附前後逐點差或截圖），加一支掃描測試，整個 dashboard 再出現就會紅。不改預設。
2. 另一個 PR：清掉固定紅的測試：odin-seam-gap、rbl-assets、rbl-vendor、odin-transition-smooth、odin-explore-touch、notify-runner、liquid-glass、dashboard-asset-build。逐條先分清楚程式壞還是測試過期；測試過期才改測試，每條附一個故意改壞會紅的證明，不可放寬到失去作用。缺私有素材跑不了的列出來就好。每清好 3～4 條推一次。
回報：PR 編號、完整 head、修前修後紅綠清單。
