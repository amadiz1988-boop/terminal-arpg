# NPC 固定回話語音

G8L-291 沿用既有 NPC 聊天推送。固定台詞以 NPC ID、原文與現行 Fish Audio 聲線匹配。命中時由網頁讀取對應的 Ogg Opus 音檔。聊天照常顯示字幕，純標點表示停頓，缺檔、拒播和聲線不符時沿用字幕流程。

## 候選素材

在獨立 staging 目錄執行 `node scripts/pack-npc-fixed-voice.mjs <索引資料夾> <npc-voices.json> <staging> [ffmpeg]`。打包器核對現行聲線與 Opus 檔頭，將音檔依內容雜湊命名。素材與生成清單走現有 Web 私有素材發布流程。

- `public/ro/audio/npc-fixed/*.ogg` 走既有靜態交付。
- `.local/ro-stack/npc-chat/fixed-voice.json` 是字幕索引，留在伺服器端。先核對檔案與清單成對，再啟用。
- 開關是 `npc-chat/config.json` 的 `fixedVoice`，預設關。`[帳號編號, …]` 只有名單上的帳號聽得到（上線前試聽），`true` 全部的人，`false` 或沒寫就是關。改完走既有 config-reload，玩家下次重整頁面生效。關著時不查音檔、不建播放器、零音檔請求，聊天窗的操作和版面照沒有語音的樣子。
- `deploy-211.ps1 -NpcVoiceInventory <清單> -NpcVoiceInventorySha <清單 SHA256>` 只放行清單釘住的音檔和字幕索引，不收開關檔。放好後可用 `node ops/ro-stack/deploy-211/npc-voice-release.mjs <根目錄> <清單> <清單 SHA256>` 直接核對正式機目錄。
- 驗收包括桌機、手機真機、字幕及語音、連續對話、靜音、缺檔和純標點。已生成音檔以外的台詞照原流程顯示字幕。

## 換聲音、補錄

私有資料夾（不進 repo）放 `lines.json`（[[NPC ID, 台詞], …]）、`npc-voices.json`（NPC ID → 模型代號）與 `clips/`。

1. `node scripts/plan-npc-voice.mjs <資料夾> [清單.tsv]`：併入清單，列出要補錄的句子。換了模型的人，舊聲音不再進包；代號寫 `-` 就只出字。
2. `node scripts/record-npc-voice.mjs <資料夾> [最多幾句] [同時幾句]`：金鑰走標準輸入。可續跑，不重錄，一句最多自動再試 2 次。
3. 用上面的打包指令重產索引、音檔和 `inventory.json`。

## 居民跑來打招呼

`odin-npc-voice.mjs`：固定語音開著、玩家碰過畫面才載入。頭上的話出現時用 `op: 'voice'` 問伺服器有沒有錄音，有才下載那一句。聊天中、別人正在說、別的影音在播、靜音、背景、距離超過 10 格、900 ms 內沒回來，都只出字。這個查詢不算聊天次數。

## 測試

- `node --test scripts/test-g291-npc-greet-voice.mjs`
- `node --test scripts/test-g291-npc-live-voice.mjs`（假的聲音伺服器，不花錢）

- `node --test scripts/test-g211-npc-chat.mjs`
- `node scripts/test-g291-npc-fixed-voice-browser.mjs <staging>` 使用 Edge 驗證桌機及手機尺寸。

## 播放延遲與字幕同步

新音檔用 `scripts/generate-npc-fixed-voice.mjs` 接 Fish Audio 時間戳串流。音檔旁的 `.timing.json` 保存綁定音檔雜湊及原文的時間資料。打包時優先採用此資料。傳入 ffmpeg 路徑或設定 `NPC_CAPTION_FFMPEG` 後，既有 Opus 由本機解碼偵測靜音，把有對上的標點接到音訊停頓，段內平均顯示。兩種來源都寫入固定語音清單，隨既有回覆推送送到前端。缺少有效時間資料時用原文標點和音檔長度估算。

有音檔網址的回覆直接準備播放，略過既有「想一下」延遲。從瀏覽器收到 `playing` 事件才開始有聲字幕。音訊載入失敗、拒播、靜音或 900 ms 內未開始播放，顯示字幕並結束該次等待。這是固定音檔的**開播等待上限**，與即時 TTS 生成時間分開計算。有聲字幕依音訊播放進度更新，有時間戳時按標記顯示。

瀏覽器驗收從收到聊天回覆量至首次 `playing`，另外記錄首次字幕出現與 `playing` 的差距。桌機和手機尺寸的 Edge 本機單次驗證使用真實 Opus 檔；數字不代表正式機端到端延遲、手機真機或高分位延遲。

## 即時語音（liveVoice）

NPC 現場想的回話、告別句，以及沒有錄音的備用台詞，用同一位 NPC 配好的聲音現場產生（`npc-live-voice.mjs`）。有錄音的句子照舊放錄音，不花錢。

- **開關**：`npc-chat/config.json` 的 `liveVoice`，寫法同 `fixedVoice`，預設關。金鑰只在伺服器端（`FISH_API_KEY`，由 `dashboard-service.ps1` 從本機使用者加密檔讀入）；沒有金鑰就等於關。
- **兩條路分開**：付費模型 `s3-pro` 只寫在 `npc-live-voice.mjs`；補錄（`generate-npc-fixed-voice.mjs`）寫死 `s3-pro-free`，不收模型參數。
- **上限**：`liveVoiceDailyTwd` 全服每日 50 元、`liveVoicePersonTwd` 每帳號每日 10 元。送出前先扣、存進 `usage.json` 才送；存不進去就不送。重開機不歸零，台灣時間換日歸零，用量檔讀不回來當天不花錢。沒產生的退回；逾時或中途離開的不退（不確定有沒有計費）。
- **怎麼送**：字先到，聲音一句一句經既有推送補上，手機照時間軸逐字顯示。4 秒（`liveVoiceMs`）沒回來就只出字。送下一句、關窗、靜音、切到背景都會停止產生。
- **時間軸缺漏**：聲音照播，字照字數和標點平均分在聲音長度裡。
- **隱私**：只送 NPC 要說的那句，角色名換成「你」；不記內容。聲音只留在記憶體最多 200 句、30 分鐘，一字不差的才沿用。
- **餘額不足**：停 10 分鐘再試，統計記 `noMoney`；不儲值。
- **統計**：`usage.json`、`daily.jsonl` 的 `voiceOut`（次數、位元組、台幣、失敗、碰上限、沒有時間軸）。

## 響度

`node scripts/level-npc-voice.mjs <資料夾> <ffmpeg>` 把錄音調到約 -18 LUFS、峰值不超過 -1 dB，寫進 `loud/`；有這個資料夾時打包只用調好的。即時語音請 Fish 拉平響度再加 2 dB（`prosody`）：同一個聲音每次產生的大小聲本來就不同，事先量的固定增益補不準。

### 固定語音相容性

同一聊天窗沿用同一個音訊元素。點擊開窗時沿用現有的靜音初始化慣例。可播放的 Ogg 音檔支援 Range 及內容雜湊快取。不支援該格式或 900 ms 內沒有播放時，維持字幕，後續不補播。舊版 iOS 若需 AAC 素材，先依真機驗收決定支援範圍。

## 玩家體驗審查第一批

- 有聲字幕依瀏覽器音訊的實際播放進度顯示，暫停也暫停字幕，結尾顯示全文。舊音檔的段內對時是估算。音檔長度未就緒時先顯示首字，長度補齊後接續。點字幕可看全文。純字幕沿用原節奏。
- 送出下一句時立即停止上一句。求助資訊不等待音檔，靜音回覆維持原本的字幕節奏。
- 固定音檔仍以開播同步字幕為準。等不到音訊就顯示字幕，該句不補播。開場預載、組合句、多段播放和即時語音見上。

- 真機驗收涵蓋鍵盤開啟時收到求助資訊。畫面空間有限時，從求助第一行顯示，後續可捲動。
- 後續體驗：玩家送出後，讓 NPC 用既有動作立即回應。
