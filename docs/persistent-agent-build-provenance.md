# Persistent Agent Build Provenance

## Canonical source definition

Persistent Agent PR14.1 的可重建基準由三個 authority 組成：

1. `terminal-arpg` 基準 commit `dd48a8a1af94926d2331bf0ea8d3ae35194ba32f`。
2. 鎖定 rAthena commit `e985006171d2eb320ee512a653f4c83aea3d81b6`。
3. `ops/ro-stack/persistent-agent/persistent-agent-source-manifest.json` 列出的 canonical overlay、sequence、schema 與 config。

`ops/ro-stack/persistent-agent/canonical/rathena/` 是 rAthena materialized source 的唯一人工維護 source truth。`persistent-agent-rollout.patch` 是由該 overlay 單向產生的 GENERATED artifact。正式流程禁止人工修改 rollout patch後再反向覆蓋canonical overlay。

`persistent-agent.patch` 是既有bootstrap delta。PR-1將其納入版本控制、固定raw SHA-256，並以它建立rollout patch的deterministic parent state。最終source tree hash仍以canonical overlay裁定。

## Asset roles

| Asset | Role | Rule |
| --- | --- | --- |
| terminal-arpg tracked production source | CANONICAL | 由repository commit固定 |
| locked rAthena source | CANONICAL | 只接受manifest指定commit的clean checkout |
| canonical rAthena overlay | CANONICAL | rAthena Agent source的唯一人工維護版本 |
| rollout patch | GENERATED | 只能由`persistent-agent:patch`產生 |
| materialized rAthena tree | DERIVED | locked base加bootstrap patch加rollout patch |
| Course A sequence、rollout gate、journal contract、SQL | CANONICAL | 由manifest semantic hash固定 |
| Condition AST與Haunted workline source | TEST_ONLY | 不屬PR14.1 baseline，不進本manifest |
| runtime binary | DERIVED | 由source manifest與Release x64 build產生 |
| fixture、測試CID、隔離ports | TEST_ONLY | 禁止進productionFiles或manifest values |
| 文件 | DOCUMENTATION | 不作runtime authority |

## Hash and encoding policy

- Patch與binary的artifact SHA-256計算raw bytes。
- JSON、MJS、SQL、PowerShell、C++與config的semantic SHA-256先將CRLF/CR正規化為LF，再以UTF-8 bytes計算。
- Git中的generated patch固定LF。
- canonical C++/header固定LF。Visual Studio project與filters checkout保留CRLF。
- `rawBytesSha256`與`normalizedLfUtf8`是不同命名空間，不得混用或以未標註的hash代替。

## Commands

設定本機鎖定來源位置後執行：

```powershell
$env:RATHENA_SOURCE_ROOT = '<clean locked rAthena checkout>'
npm run persistent-agent:version
npm run persistent-agent:patch
npm run test:persistent-agent:provenance
npm run persistent-agent:preflight
```

Release或CI需另傳`--expected-repository-sha <repository SHA>`，讓preflight精確比對目前HEAD。PR14.1 SHA是required runtime ancestor，manifest所在的Consolidation commit由部署者提供，避免manifest自我引用造成commit hash循環。

需要更新generated rollout patch時，先修改canonical overlay，再執行：

```powershell
npm run persistent-agent:patch -- --write
```

生成器先在disposable clean clone套用bootstrap patch，將canonical overlay materialize，生成rollout diff，再驗證apply、reverse apply與最終source hashes。正常成功輸出：

```text
PATCH_REPRODUCIBILITY_PASS
STACK_RECONSTRUCTION_PASS
```

Preflight另外驗證manifest schema、terminal base ancestor、rAthena base、patch raw hash、sequence/config semantic hash、Git tracking、artifact provenance、test-only contamination與四個fail-closed negative cases。任何失敗統一輸出`PRODUCTION_PREFLIGHT_FAIL`。

## Stack reconstruction

1. Checkout本PR repository SHA。
2. 準備clean rAthena checkout並確認HEAD符合manifest。
3. 驗證`npc/scripts_custom.conf`等locked-base authority hash。
4. 套用`persistent-agent.patch`。
5. 套用generated `persistent-agent-rollout.patch`。
6. 比對materialized target file semantic hashes。
7. 匯入manifest列出的SQL與Athena config templates。
8. 保持feature flags預設OFF、allowlist empty。
9. 以`Release|x64`建置`rAthena.sln`。
10. 對輸出binary建立或核對provenance metadata。

Manifest只記環境變數名稱、required/optional與預設行為，不記secret value、本機絕對路徑、temporary worktree、測試CID或隔離port。

## Artifact identity

`persistent-agent-artifact-provenance.json`記錄已完成Course A rollout rehearsal的PR14.1 `map-server.exe`：binary raw SHA-256、source manifest SHA-256、build configuration、toolchain、build timestamp、source commit、rAthena commit、patch SHA-256與immutable artifact identifier。大型binary位於Git外的版本化artifact directory。

PR-1另由clean reconstruction完成一次完整`rAthena.sln` Release x64 build，輸出hash與唯一artifact identifier記於`rebuildVerification`。兩顆binary的raw hash不同，兩者大小相同；binary build不宣稱bit-for-bit deterministic，provenance以每顆artifact自己的raw hash裁定。

`npm run persistent-agent:version`是read-only identity helper，可直接列出terminal-arpg、rAthena、patch、manifest、binary與sequence hashes。它不啟動或修改服務。

## Rollback implications

- PR13 verified rollback artifact與既有restore procedure維持不變。
- PR14.1 restore需先通過本manifest與patch preflight，再核對binary provenance。
- patch hash或source tree hash不一致時禁止部署或rollback restore。
- 版本切換只替換derived artifacts，不修改原生quest、inventory、equipment、character variable與ownership資料。
- 本PR只有build/provenance行為，Persistent Agent runtime semantics變更為零。

## Scope boundary

PR-1未收錄B工作線的Haunted、Condition AST、kill roaming delta，也未修改C工作線的Dashboard scalability內容。`dashboard.mjs`、`stack.config.psd1`與`ro-stack.ps1`僅以PR14.1 terminal base commit的hash納入identity，後續工作線合併時必須更新manifest並重新跑preflight。
