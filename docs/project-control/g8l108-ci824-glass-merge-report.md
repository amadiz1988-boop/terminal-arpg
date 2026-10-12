# G8L-108 合併報告：CI-824 玻璃創角分支整合（給 Project Control）

日期：2026-10-03　工作線：G8L-108　Production：未觸碰（G104 HOLD 維持）

## 一、合併了什麼

| 項目 | 值 |
| --- | --- |
| 來源分支 | `codex/ci824-character-create-glass-v1`（合併前只存在本機，未推上 GitHub） |
| 來源工作樹 | `C:\Users\Administrator\.codex\worktrees\ci824-character-create-glass\terminal-arpg` |
| 來源 tip | `e4bce46660e3b2e0b8904d682cbbc9717b5955bb`（2026-10-02 12:42 +0800） |
| 共同基準 | `2fb04f83`（G95 logout telemetry 修正） |
| 目標分支 | `codex/g8l108-job-direct-integration-web` |
| 合併提交 | `86c89114ef3d5eb23b30a36f8b7e31fc6bf863a3`（merge，保留來源歷史） |
| 授權 | 使用者在 G108 視窗明確指示「直接將他的邏輯都追進來，在這邊整合」 |

帶入的 6 個提交：

| 提交 | 內容 | 影響範圍 |
| --- | --- | --- |
| `50871c80` | 玻璃創角卡、Renewal 初始 48 能力點、名稱 23 位元組上限、保留名稱、建立鎖、草稿還原 | 創角 UI、`createCharacter` |
| `80b8de74` | 角色選擇空白欄位、自願刪除角色（FREE_AGENT，char_num 移到 64..127）、48 點回填工具 | 選角 UI、`web_character_releases` |
| `835c50e9` | 刪除角色每帳號限一次 | `web_character_releases` 唯一鍵 |
| `12e58c83` | Google／Discord 登入、關閉密碼自助註冊、OAuth 重新驗證、刪除角色需 Google＋Discord 都綁定 | 登入、帳號身分、`account_external_identity` |
| `a4a6929a` | 隱私權頁 `privacy.html` | 靜態頁 |
| `e4bce466` | OAuth 憑證設定文件 | 文件 |

## 二、衝突處理（依 G108 已接受的 PC 決定）

- `createCharacter`：採玻璃版建立鎖與名稱檢查；移除一轉志願必填與 `terminal_target_job$` 寫入（PC: REMOVE_FIRST_JOB_INTENT_FROM_CHARACTER_CREATE）。SQL 仍用 G108 `newCharacterSql`（南門 prt_fild08 170,375、直接掛機標記），`status_point` 改為 48。
- `index.html`／`app.js`：採玻璃創角卡，刪除 `ro-create-jobs` 整段；草稿、驗證、payload 不含 targetJob。
- G95 app 身分雜湊與外觀合約、登入測試改為反映新版。
- `test-service-entry-admission` 補 `googleRouteHandler` 模擬（合併後請求處理多了 Google 路由）。

## 三、合併後的追加修改（使用者要求）

- 髮型／髮色改為整頁選擇器：42 個髮型一次以各自預設色排開，上方原版色塊只改預覽與選中的髮型（使用者選方案 A：原版調色盤）。
- 新增 `scripts/build-ro-hair-color-paperdolls.mjs` 與 `scripts/lib/ro-act-compose.mjs`：從授權客戶端 GRF 匯出的 ACT/SPR/PAL，以頭部錨點合成「男女 × 42 髮型 × 9 色」共 756 張。髮色 0 依 RO 客戶端行為使用 sprite 內建色盤。
- 產出放在私有資產 `public/ro/client/paperdoll/hair-color/`（758 檔、約 1.7 MB），G108 `.gitignore` 已排除，未進 Git。部署時需走私有資產准入，目前沒有任何環境有這批檔案以外的副本。
- 遊戲內裝備紙娃娃改用新合成圖（頭部接合、顯示角色實際髮色）。舊圖頭部懸空，只保留作讀不到新素材時的備援。

## 四、需要 Project Control 知道的風險與交叉影響

1. **G104 OAuth 適用性閘門**：`origin/codex/g104-oauth-applicability-minimal-fix-v1` 有「OAuth plan gate 依已准入 Product capability」（`116d09c9`）。G108 現在已包含 OAuth 登入產品功能（`12e58c83`），G104 判定 OAuth 是否適用時需以 G108 為準，避免一邊認為 OAuth 未上線、一邊已出貨。
2. **不要再單獨合併 `codex/ci824-character-create-glass-v1`**：內容已在 G108，另行合併會重複且會把一轉志願帶回來。建議把該分支標記為已被 G108 吸收。
3. **共用檔案衝突預告**：`origin/codex/g8l24-service-restore-identity-v1` 與 `origin/codex/world-tree-hub-service-switch-v1` 也修改 `dashboard.mjs`、`index.html`；未來合流時需以 G108 版為基準逐段處理。
4. **G95 app 身分雜湊已改變**：任何仍以舊雜湊驗證 `app.js` 的分支或部署檢查會失敗，屬預期。
5. **資料行為變更**：新角色初始能力點 0 → 48；刪除角色會把角色轉 FREE_AGENT 並佔用 `web_character_releases`；密碼自助註冊關閉。上線前需產品確認並設定 Google／Discord OAuth 憑證。
6. **未執行項目**：48 點回填工具（預設 dry-run）、OAuth 實際登入、刪除角色 live 流程、`test-login-ui.mjs`（需 live 8788）、Production 部署。
7. **G103**：維持 Backlog，未另開工作線；本次整合由 G108 擁有。

## 五、驗證

元件：建角合約 61、外觀合約 9、直接掛機 11、服務入口准入 19、服務入口 49、轉職 23、卡片合成 21、能力點回填 14、Google OAuth、Discord 身分儲存、商人／倉庫／精煉／世界地圖 皆 PASS。
Browser（隔離 real-app，桌面 1440×900＋390×844）：新角色 18 步（含髮型選擇）、世界樹 16、G107 完整 18、G24 還原 16 皆 PASS。
未通過但與本次無關：`test-world-map-fog-eligibility`、`test-world-map-teleport` 因工作樹缺私有 `map-info.json`（ENV_BLOCKED）。

