# G8L-106 卡片合成聲光整合

WORKLINE_ID = G8L-106 / BBONLINE_CARD_EFFECTS
SOURCE_BASE = c66b763cc3bfcf9c7f200d0902ceb66eb114f812
CANDIDATE_BRANCH = codex/ci824-bbonline-card-effects
CURRENT_PHASE = LOCAL_SOURCE_AND_BROWSER_PREVIEW
LAST_GOOD = accepted 7:3 filler, five landing motions, receipt-bound result and bounded image loader
CURRENT = fifteen-second reel; user-selected 650Hz-filtered EFF32 WAV with full duration and pause-before-restart; single EFF33 and end rays; one-second hold before artwork
FIRST_BROKEN_TRANSITION = BROWSER_ONLY_PRESENTATION; existing reel had no extracted BBOnline effects or sound
ROOT_CAUSE = presentation integration absent; original nearest-center audio trigger was later superseded by explicit frame-exit request
MINIMAL_FIX = one effects module, existing reveal/UI hooks and private fixture routes
FILES_CHANGED = effects/reveal/UI/CSS, browser fixture, two test scripts, CURRENT_STATUS and this report
TESTS = CURRENT PASS effects 6 and fixture syntax check; PRIOR PASS reveal 14 and card-art loader 5 (unchanged, not rerun)
LIVE_ACCEPTANCE = isolated Browser only; Native / Player Production NOT_RUN
GIT_CHECKPOINT = commit containing this report; local candidate only
PRODUCTION_TOUCHED = NO
READY / DONE = LOCAL_PREVIEW_READY / PARENT_DONE_NO

範圍卡：接入指定 BBOnline 素材並依使用者後續指示調整聲光；問題等級為正確。
驗收為離框即發聲、定格結束光芒及 EFF33 各一次、兩者完成後停留一秒再展示美術。
最小解沿用現有拉霸及結果展示，原始資料放私有目錄；不改 Native、抽取、費用、分類、其他 owner tooling 或 Production。預估九檔，約五百行新增及修改。

本輪最終規則：EFF32 使用使用者選定的 650 Hz 濾波 WAV，原速、完整長度單次播放，由卡片邊緣移出固定中央框觸發，前進與倒退皆適用。
選定來源 C:/Users/Administrator/Downloads/EFF32-analysis-20261006/EFF32-high-kept-650Hz.wav，SHA256 6c0ffe1dc4612f98e2678162269eaaf8a6aadb7d273955aa4518cd6e24a4713d；已以相同檔名複製至私有素材根的 audio/，未加入 Git。原始 MP3 保留。本次僅重開本工作線 loopback fixture，Production 服務未動。
取消固定循環與倍速選單。最新節奏修正：最快段只保留前兩秒，每 20 格 4400 ms；其餘十三秒在 normalized offset 0、0.12、0.28、0.46 的剩餘距離為 14、10、6.5、3 格，第 3 秒立即降至開場約 56% 速度，再銜接五種慢速停格動作。批量八條在 14.3 至 15 秒依序停止。
參考影片 https://www.youtube.com/watch?v=99rMtbi66iE 的指定片段已查看畫面；採十五秒與漸慢節奏，未宣稱逐影格速度或音軌量測一致。
使用者回報過卡後另一段尾音；曾試作 120 ms 截止，但使用者明確要求保留完整音檔，已撤回裁切與淡出。最終只增加重播前 pause，仍使用同一 Audio 實例。額外聽感的根因 UNKNOWN，不宣稱已證明重疊播放。
快速過卡會重啟同一音效，避免尾音累積；同一影格多條拉霸跨框時共用一次音效。
119 影格的 100035 光點循環至該條拉霸停止；31 影格的 100036 結束光芒只播一次。
最後一條可見拉霸停止時播放一次 EFF33，等所有光芒與 EFF33 完成後，再停一秒展示大圖。
點擊跳過會直接定格，保留結束光芒、音效及一秒停留；素材失敗可明確查看已確認回執結果。
100036 每影格的 288 個框線頂點保持原幾何；72 個光束頂點從卡片邊界向外延伸 1.45 倍，UV、色彩及影格保留。結束特效亮度為 1.8 倍。
排除 100045 紅框。EFF33 已依後續明確要求加入，取代首次交接中的排除規則。

素材來源：D:/BBOnline-extracted/card-synthesis；未複製素材進 Git。
assets.json SHA256 = 2c40359157707fbfbba8599e534c77326f2e2fcc3915086406ed0448f16c8170
EFF32.MP3 SHA256 = be0b763c4967f8071b91cb566159bea9a82f6f96d50a1dfa31771d4da646e6f4
EFF33.MP3 SHA256 = 94f77e6cb15fa1c6f2615b699409bca4a877230abcc013fe7c405651596db1b5
原遊戲 FPS 尚未核對，沿用拆包預覽 30 FPS。影片 wnZktTM2SKA 已查看過卡畫面；精確影音觸發點未量測，實作以使用者指定的離框規則為準。
開啟合成服務才載入一次 assets.json（8,585,565 bytes），只解碼三張所需貼圖；既有卡片美術仍受四槽載入限制。
正式私有素材准入與 release manifest 尚未接入，目標 URL 為 /ro/client/effects/bbonline-card-synthesis/；既有 Dashboard 靜態服務與 CSP 可承接。

Browser 證據保存在 C:/Users/Administrator/Documents/Codex-Research/g8l106-card-economy-v1/：
- bbonline-650Hz-audio-20261006.json：實際 currentSrc 為 EFF32-high-kept-650Hz.wav，播放時間遞增、無音訊錯誤；14998 ms 定格，EFF33 及大圖接續。聽感驗收待使用者回覆。
- 最新 bbonline-two-second-fast-20261006.json / .png：相對開始 0.5–1.5 秒、2.2–3.2 秒、3.8–4.8 秒、6.2–7.2 秒各區間實測 4.52、2.55、1.69、1.49 cards/s；14990 ms 定格、17501 ms 展示。以下為前版證據。
- bbonline-15seconds-final-20261006.json / .png：完整音效最終版，首次輪轉 1576 ms、定格 16566 ms，相差 14990 ms；展示於 19089 ms。EFF32 可完整播放至 0.9745 秒，輪轉播放器最多一個。
- bbonline-15seconds-batch-audio-20261006.json：三條同時輪轉最多一個音效播放器；跳過後三條定格，2512 ms 後顯示美術。最新自然批量時長由元件測試覆蓋，Browser 此次採跳過。
- bbonline-15seconds-short-sound-20261006.json 為已撤回的裁切試作，不代表最終音效；該輪提早定格原因未確認，不作自然時長證據。
- bbonline-half-again-20261006.json：再次減半後，開場實測跨卡間隔 205 至 219 ms，大圖正常接續；本輪 reveal 13 項重跑通過。
- bbonline-slower-entry-20261006.json：前一版節奏，開場跨卡約 100 至 125 ms；再次減半後以本輪 Browser 檢查為準。
- bbonline-frame-exit-20261006.json：自然播放，前進與倒退的離框事件、EFF33 完成及大圖先後順序；無 Browser error/warn。
- bbonline-rays-only-20261006.png：框線原大小，光束獨立延伸。
- bbonline-batch-20261005.json：50 張只顯示八條、跳過保留結束段；此證據早於離框音效調整。
- bbonline-sequence-20261005.json：EFF33 播完後 1005 ms 才展示大圖；此證據早於離框音效調整。

最新普通池自然播放已實測；Boss 結束段在前一版已測；最新 MVP 單獨 Browser 流程未完成。
完整 Web suite 的舊 G108 UI 斷言失敗沿用前份報告，本輪未重跑；不得將 24 個 bounded checks 寫成全套 Web 或 Native PASS。
新版使用者目視與聽感驗收尚待回覆，前版「看過了 同意」不涵蓋本次 BBOnline 調整。
DEMO_URL = http://127.0.0.1:65130/?qa
REMOTE_PUBLICATION = NOT_RUN
DEPLOYMENT = NOT_RUN; no lease acquired, no canonical refs moved, no production service restarted
G104_ADMISSION_CURRENT = NOT_REVERIFIED; prior hold remains a release prerequisite for Project Control to reconcile

Review 處置：倍速及固定循環音效改為離框觸發、整體放大改為僅延伸光束、十五秒時長及完整單一音源，均為 FIX_MINIMAL，來源是使用者明文修正。
舊 G108 斷言為 NO_FIX，維持其他 owner 範圍。原版 FPS、Production 私有准入與實際玩家驗收列為未完成項，未擴修。

DEBUG_TOOL_GATE = NOT_USED
DEBUG_TOOL_NOT_USED_REASON = BROWSER_ONLY_PRESENTATION
DEBUG_TOOL_NOT_USED_DETAIL = BBOnline sound and WebGL presentation only; source receipt, controller, Native and gameplay authority unchanged.
DEBUG_TOOL_EVIDENCE = latest 650Hz-audio Browser trace, six effects checks and fixture syntax check; prior timing/reveal checks unchanged; Production not exercised.
DEBUG_TOOL_CHECK = PASS sha256:5755f8cc979b5596
