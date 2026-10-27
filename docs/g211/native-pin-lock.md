# Native 相容性來源鎖

Web 的唯一 Native 版本鎖是 `native-contract/manifest.json` 的 `nativeSha`（完整 commit SHA），也是既有 vendored copy 的 provenance。不要另建鎖檔，也不要手改產生物。

## 更新

```bash
git -C "$NATIVE_SOURCE_REPO" fetch --no-write-fetch-head origin main
node scripts/g211-tt/sync-native-contract.mjs --native "$NATIVE_SOURCE_REPO" --ref origin/main
```

同步器先將 ref 解析一次為 commit；所有 copy（含 `standby-reasons.json`）及 manifest 均來自該 SHA。`standby-reasons.json` 缺、不是合法產物或 semanticHash 不符時不寫任何 pin／鎖，且不退回讀 C++。`--check` 不寫檔，對 manifest 的 SHA 重讀並比對 copy 與 manifest。依 Native 契約變動補齊 Web 消費端、文字與 flow-registry，再提交所有產生物及相容性修正。不要只把鎖前移來消除警告。

## CI

- 必過檢查建立 `manifest.nativeSha` 的獨立 detached worktree，所有現行 Native source root aliases 同源，`NATIVE_REF=HEAD` 即該不可變快照。共用 checkout 不切分支、不改檔。
- 缺鎖、非 full SHA、不是 commit 或取不到該 commit：快照步驟失敗，Native 消費 lane 不執行；不回退 main。
- 最新 main 僅供獨立 `continue-on-error` 步驟輸出 `WARN` 與 step summary。SHA 不同即提醒，摘要列出變動路徑；不能改寫必過檢查的環境或鎖。
- 乾淨 source snapshot 若缺 Hub import map cache，以該 SHA 的 `tools/shared-service-hub/build.py` 離線產生並放進本 run 快照；生成失敗也是必要步驟失敗。不可從共用 checkout 複製未追蹤的 cache。
- 每次只清理本 run 的快照、Hub 產物目錄與 refs。明確歷史 SHA／blob 的回歸及 release authority 仍保留其原有來源，不改為浮動 main。

原廠參照：rAthena [`3rdparty/CMakeLists.txt`](https://github.com/rathena/rathena/blob/master/3rdparty/CMakeLists.txt) 的 in-tree vendored dependency 隨父提交固定。Web／Native 分屬不同 repo，故重用已提交的 provenance SHA 連結兩個 snapshot，實現同一可重現原則。
