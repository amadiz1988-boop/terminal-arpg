# 塵捲風互動

疊在沙塵暴互動那一份上面（共用 `odin-weather-act.mjs`、`odin-gfx-weather-act.mjs`、測試頁）。畫面模組＋測試頁＋測試，**沒接進正式流程**，合併後遊戲不變。

新增：`ops/ro-stack/dashboard/odin-weather-dustdevil.mjs`。測試頁：`node tools/weather-act/serve.mjs`，網址加 `?kind=devil`。

## 玩家會看到

| 遠 | 近 | 最強（走進去） |
|---|---|---|
| ![](devil-far.jpg) | ![](devil-near.jpg) | ![](devil-peak.jpg) |

- 照路線在空地上晃，每秒約 1 格，走路追得上。腳邊的沙先往它那邊跑：![](devil-walk.jpg)
- 走進去被帶著轉一圈，再甩出來。沒有受擊抖動，玩家一推搖桿或點地就停：![](devil-spin.jpg)
- 三個人同時站進去它就散開，5 秒後在路線前面長回來（這條是設計，沒有真實依據）：![](devil-party.jpg)
- 坐下不會被轉，只沾沙：

![](devil-sit.jpg)

## 真實 ↔ 我們

影片由本機抽格看過（簡報分支 `evidence/evidence-2.md`）。**我在雲端沒有看到影片畫面**，請本機對照後再定稿。

| [足球場](https://www.youtube.com/watch?v=ZcdVZvPL8r0) | 我們怎麼做 |
|---|---|
| 0:02→0:22→1:20 一點塵、變濃、散掉，約 80 秒 | 最強那段裡 3～5 個，每個 60～120 秒 |
| 0:22～1:00 底部濃、邊緣毛 | 外觀由本機調；這裡只加底部紙屑、葉子與往內跑的沙 |
| 0:07～0:50 球員站著看，沒人逃 | `gazeOf` 給居民轉頭的方向，3 格內可遮臉（**動作要接進遊戲才看得到**） |

前兆 → 當下 → 之後：腳邊的沙開始跑 → 塵柱走過、紙屑跟著飛 → 散成薄塵，天一直是藍的。

## 手機成本（沒在手機上量）

- 互動多 **1 次繪製**，一般 12 件左右（上限 64）。等級 4 不畫。沒有新貼圖要下載。
- 畫面多被重畫幾次（24 人，不含漏斗本身）：近 0.04～0.06、走進去 0.09（俯視）～0.32（平視）。
- 路線一場只算一次；每格只算一個位置。
- 連線：0 個新路由、輪詢、SQL。路線表實測最大 1.9 KB，跟開始那則訊息一起送。

## 接點（給本機）

```js
const T = devilTable(e, (x, z) => walkable(x, z)); // e：{ id, pos: 大家站的空地, wind, strength, phases }；網頁端算好，伺服器用同一張
const d = devilAt(T, now, scatters);               // 沒有＝null；scatters：伺服器說散掉了 [{ k, at }]，留最近幾筆就好
funnel.frame({ ...o, event: devilEvent(T, d, now, ground) }); // 取代 odin-weather-stage.mjs 的 shaped()＋placeOf()（現在停在 9 格外）
act.frame({ ...o, jobs: devilJobs({ devil: d, now, hero, people, reactions, shed, scatters, calm }) }); // 畫散開那一下，scatters 要多帶 pos
```

- **伺服器**：`reachOf(d, [x, z], sitting)` 回 `'pull'`（2 格內拉一格）或 `'core'`（轉一圈甩一格）。同一人 10 秒最多一次。`crowdIn(d, people) >= 3` 就散開，並把 `{ k, at }` 推給大家。
- 轉圈：`reactions.push({ id, key, kind: 'spin', at, from, to }, now)`，畫角色時照 `pose` 的 `turn`（圈）、`lift`、`slide`。
- 沾沙：`coat.step(people, now, p => dustRate(d, p))`。提示：`devilHint(d, me)`。
- **每個人要用同一份地圖通行資料算路線**，不然路線會不同；伺服器推人請直接用收到的表，不要自己重算。
- 塵捲風要新增到通知遊戲伺服器的種類。野外圖沒有觀賞區之前只畫、不推人。

**還沒登記**：同沙塵暴那份，`odin-weather-dustdevil.mjs` 要加進檔案清單與發布清單，沒加之前 `dashboard-static-boundary.test.ts` 會紅。

## 沒做、沒驗

- 沒在真遊戲、真地圖、真手機看過；沒量每格時間。
- 風聲繞耳朵轉沒做（公開庫不放音檔）。
