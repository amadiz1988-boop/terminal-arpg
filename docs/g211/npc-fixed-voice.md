# NPC 固定回話語音

G8L-291 沿用既有 NPC 聊天推送。固定台詞以 NPC ID、原文與現行 Fish Audio 聲線匹配。命中時由網頁讀取對應的 Ogg Opus 音檔。聊天照常顯示字幕，純標點表示停頓，缺檔、拒播和聲線不符時沿用字幕流程。

## 候選素材

在獨立 staging 目錄執行 `node scripts/pack-npc-fixed-voice.mjs <索引資料夾> <npc-voices.json> <staging>`。打包器核對現行聲線與 Opus 檔頭，將音檔依內容雜湊命名。素材與生成清單走現有 Web 私有素材發布流程。

- `public/ro/audio/npc-fixed/*.ogg` 走既有靜態交付。
- `runtime/npc-chat/fixed-voice.json` 對應正式 runtime 的 `npc-chat/fixed-voice.json`，留在伺服器端。先核對檔案與清單成對，再啟用。
- 在既有 `npc-chat/config.json` 保留原設定，加入 `"fixedVoice": true` 後走既有 config-reload。設為 `false` 並重讀即可關閉語音。
- 驗收包括桌機、手機真機、字幕及語音、連續對話、靜音、缺檔和純標點。已生成音檔以外的台詞照原流程顯示字幕。

## 測試

- `node --test scripts/test-g211-npc-chat.mjs`
- `node scripts/test-g291-npc-fixed-voice-browser.mjs <staging>` 使用 Edge 驗證桌機及手機尺寸。
