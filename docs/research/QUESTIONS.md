# G8L-125 轉蛋裁定紀錄

## 2026-10-14 21:23 台灣時間：卡片兌換來源

來源：使用者裁定，由專案管家 21:30 轉達本 run。

「轉蛋兌換時，卡片可直接從倉庫扣用（不必先領到背包）。」

QUESTIONS #7 的背包／倉庫來源已確認：兩者皆可；已插卡裝備是否可兌換仍 OPEN，未由此裁定補定。原始問題彙整位於本機 `g8l125-questions/QUESTIONS.md`，同筆裁定另同步 Linear G8L-125。

實際功能：BLOCKED_NATIVE_CONTRACT。現有 Native 只接受 `inventoryGeneration`，`policy_ready=false`，只提供 REJECTED／mutated=false 收據，尚無扣卡或發幣成功路徑。Web `GACHA_REDEEM_SOURCES` 保存已確認來源政策；此常數不代表交易已可用。

Native 尚需定義倉庫 item identity／index／generation、帳號權限、原子扣卡與發幣、冪等收據及 before/after 權威讀回。卡片清單（#5）、批次（#6）、比例（#8）仍待裁定，Web 不自行填值。其他未決事項沿原紀錄。

詳見 [Web 交易契約與缺口](gacha-web-transaction-v1.md)。
