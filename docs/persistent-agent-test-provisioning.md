# Persistent Agent Test Character Provisioning

## Purpose and Boundary

本契約為Persistent Agent runtime E2E、restart matrix與rollout rehearsal提供統一前置閘門。閘門只讀取測試環境的authoritative snapshot。驗證失敗時輸出`TEST_NOT_STARTED`與`PRECONDITION_FAIL`。它不啟動runtime、不修改角色資料、不清除cooldown、不重設quest，也不執行ownership transition。

實際狀態蒐集器由各隔離runtime harness負責。蒐集結果必須符合`persistent-agent-state-snapshot.schema.json`，再交給validator。SETUP與VALIDATE是兩個獨立操作；setup成功後仍須重新讀取authority並validate。

## Files and Entry Points

| 角色 | 路徑 |
| --- | --- |
| Scenario schema | `ops/ro-stack/persistent-agent/test-scenarios/persistent-agent-scenario.schema.json` |
| Snapshot schema | `ops/ro-stack/persistent-agent/test-scenarios/persistent-agent-state-snapshot.schema.json` |
| Golden contracts | `ops/ro-stack/persistent-agent/test-scenarios/golden/*.json` |
| Validator、reservation、evidence CLI | `scripts/persistent-agent-precondition.mjs` |
| Component/negative tests | `scripts/test-persistent-agent-precondition.mjs` |
| Local reservation registry | `.local/persistent-agent-test-reservations.json`，TEST_ONLY且不進Git |

統一入口：

```text
npm run persistent-agent:precondition -- validate --scenario <scenario.json> --bindings <bindings.json> --state <snapshot.json> --evidence <precondition-evidence.json>
npm run persistent-agent:precondition -- gate --scenario <scenario.json> --bindings <bindings.json> --state <snapshot.json> --registry <registry.json> --evidence <precondition-evidence.json>
npm run persistent-agent:precondition -- reserve --scenario <scenario.json> --bindings <bindings.json> --registry <registry.json>
npm run persistent-agent:precondition -- release --reservation-id <token> --cid <cid> --registry <registry.json>
npm run persistent-agent:precondition -- cleanup-stale --registry <registry.json>
npm run test:persistent-agent:precondition
```

`validate`完全不寫reservation。`gate`先以CID與AID取得獨占reservation，再驗證snapshot；任何precondition失敗都立即釋放reservation。PASS會保留reservation至scenario結束，caller必須用回傳token執行release。

## Scenario Contract

| 節點 | 內容 |
| --- | --- |
| Identity | `scenarioId`、`characterId`、`accountId`、`freshCharacter` |
| Native character | `expectedLevel`、`expectedJob`、`expectedMap`、`expectedZeny` |
| Ownership | `expectedOwnership`、`expectedMode` |
| Native quest | `questState`的quest id與預期state |
| Native variables | `charVars`名稱與預期值 |
| Inventory | item id與minimum、exact或maximum count |
| Cooldown | item/skill id、clear或active與允許剩餘時間 |
| Reward baseline | reward item id與預期count |
| Agent state | active task、sequence、revision baseline、runtime state |
| Entity state | 期望entity數與`mapit_getallusers_pc_db` authority |

Scenario可用`${UPPER_CASE_BINDING}`保留測試身份與B工作線尚未封版的Haunted值。CLI在validation前解析bindings；缺少binding直接`PRECONDITION_FAIL`。Bindings檔只屬於單次隔離測試，不進canonical manifest，也不得包含production secret。

## Fresh Character and Reservation

`FRESH_CHARACTER`必須同時滿足：

1. CID與AID未被其他active scenario reservation持有。
2. 無active Agent task與stale sequence。
3. ownership、mode、runtime state符合scenario baseline。
4. entity count符合native enumeration baseline。
5. quest與char variable符合baseline。
6. cooldown符合native authority snapshot。
7. reward baseline已讀取且符合。

Reservation registry使用exclusive lock file與atomic rename更新。相同CID或AID只能有一筆有效reservation。每筆含UUID token、scenario id、CID/AID、reservedAt與expiresAt。release必須同時匹配token與CID；過期資料由明確`cleanup-stale`或下一次reservation清理。Registry lock衝突回`INFRA_FAIL`，不等待、不猜測時序。

## Authoritative State

| State | Authority requirement |
| --- | --- |
| level、job、map、Zeny、online | rAthena/char DB與目前map session snapshot |
| quest | rAthena native quest state |
| char variables | native character registry table |
| inventory/reward baseline | rAthena native inventory |
| cooldown | native item/skill cooldown source，需提供authority與remainingMs |
| ownership、mode、task、sequence、revision、runtime state | Persistent Agent state repository |
| entity count | `@who3`使用的`mapit_getallusers()`與`pc_db` enumeration等價結果 |

DB online flag不能單獨證明entity count。Snapshot的entity authority不等於`mapit_getallusers_pc_db`時回`ENTITY_AUTHORITY_INVALID`。

## Cooldown Policy

一般fresh scenario使用`expectedClear=true`與`allowedRemainingMs=0`。原生item 22508 cooldown仍由rAthena裁定；validator只核對remainingMs。若scenario專門測cooldown，必須宣告`expectedActive=true`與`expectedRemainingMs`範圍。測試不得修改production cooldown、強制clear、bypass item-use validation或偽造成功。

## Failure Classification

| Classification | 定義 |
| --- | --- |
| `PRECONDITION_FAIL` | 測試尚未開始，baseline或reservation不符合 |
| `RUNTIME_FAIL` | runtime已開始，受測流程執行失敗 |
| `ASSERTION_FAIL` | runtime結果與明確assertion不符 |
| `INFRA_FAIL` | snapshot、registry、process或工具基礎設施無法提供可信結果 |
| `PASS` | 受測scenario與所有assertion完成 |

主要precondition code：`QUEST_STATE_MISMATCH`、`CHAR_VAR_MISMATCH`、`ZENY_TOO_LOW`、`ITEM_MISSING`、`ITEM_COOLDOWN_ACTIVE`、`OWNERSHIP_MISMATCH`、`ACTIVE_TASK_PRESENT`、`ENTITY_COUNT_MISMATCH`、`MAP_MISMATCH`、`REWARD_BASELINE_MISMATCH`、`CID_ALREADY_RESERVED`。所有fail輸出固定包含`runtimeExecutionStarted=false`。

## Evidence Metadata and Provenance

Precondition evidence自動取得scenario id、CID/AID、timestamp、repository HEAD、PR-1 manifest的terminal runtime base SHA、rAthena SHA、patch SHA、manifest raw SHA-256，以及指定binary的實測hash或artifact provenance的canonical binary hash。Evidence同時保存baseline snapshot、失敗碼與reservation metadata。

Completion evidence包含result classification、final revision、final ownership、reward delta及final entity count。版本資訊由manifest與Git自動讀取，人工文字不能作為唯一identity證據。

## Golden Scenarios

目前共9份：Course A normal、Course A map restart、Course A char restart、ownership collision、quarantine safe release、reward replay、Haunted normal entry、Haunted kill/search、Haunted reward choice。

Course A contracts鎖定7128至7132、`para_suv01=0`、Eden Group Mark 22508、四件reward baseline與native cooldown gate。Haunted三份目前只提供TEST_ONLY contract與binding欄位，不引用或修改B工作線的production sequence。未綁定B的immutable candidate資料前，不可把Haunted標成runtime PASS。

## Release Gate Integration

`npm run test:persistent-agent:release-gate`依序執行PR-1 provenance gate與本PR precondition component gate。Runtime harness接入順序固定如下：

```text
SETUP fixture
READ authoritative snapshot
RUN precondition gate
PASS and reserve CID
START runtime scenario
WRITE completion evidence
RELEASE reservation
```

本PR不改既有runtime harness。Course A、restart、rollout與Haunted後續接入時必須保留相同classification與fail-fast contract。

## Component Evidence

Component gate涵蓋有效scenario、reservation/release、stale reservation cleanup、native active cooldown正向案例、9份golden contract解析，以及8個指定負面案例。每個負面案例都驗證`TEST_NOT_STARTED`、`PRECONDITION_FAIL`、`runtimeExecutionStarted=false`與reservation清除。本PR沒有啟動rAthena、沒有執行runtime E2E，也沒有修改production core。
