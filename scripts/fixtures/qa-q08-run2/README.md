# Q08 真實 run2 replay

來源：`g211-qa-g2/evidence/run2/pushes.jsonl`（2026-10-29）、`http.jsonl:50` 的 `/api/social` body。

`pushes-1.jsonl` 接 `pushes-2.jsonl` 逐位元等於原始 pushes.jsonl，未過濾、改寫、重排或補造事件。拆檔只為讓每檔低於 1MB。總長 1168040 bytes、2361 records；SHA256 `017515b23376c24c6863cda01e6ebfb10e41021e6abba2ad80a8d03a17a341da`。完整重播包含 6 full、1861 delta、355 combat、22 service、111 heartbeat、4 itemfacts、1 command、1 patch。

social HTTP response 於 02:10:24.872 UTC 完成，比第一個 full 02:10:24.998 早 126ms；body 落盤時間 .999 不代表回應晚於 full。測試保留 social 先離線、再重播原始推送的順序。

捕獲沒有 expose social gate 的 agentEnabled 等全部內部值。測試 admission baseline 的 enabled=true 是明示前置條件；不能以這份整合測試冒充正式機內部 predicate 已量得。反向案例另外測 enabled=false/owner/revision/resident/revoke，不把 resident 單獨等同可聊。
