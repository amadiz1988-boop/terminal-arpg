// Native 單一真相（逐字）：待機終態碼與玩家文字，直接從 Native 原始碼節錄解析，這裡不手打第二份中文。
// 來源：ghost-island-rathena 75af69f src/map/persistent_agent.cpp:862-878（note_goal_blocked 的 facts["message"]；D7=D 三碼＋SUPPLY_RETRY_EXHAUSTED、
// STORAGE_ITEM_REJECTED 兩碼），節錄存在 scripts/fixtures/native-note-goal-blocked-75af69f.cpp.txt（真實的 u8 \uXXXX 逸出）。
// Web 唯一的一份文字在 ops/ro-stack/dashboard/standby-reason-text.mjs；每個測試都拿它對這裡。要改先改 Native 並說明理由。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Native 的中文是 C++ u8"\uXXXX" 逸出，比對前先解開。
const decodeCppEscapes = (text) => text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));

// 解析 note_goal_blocked 的訊息區塊 → { 碼: 句 }（D7 三碼先、其後 else-if 的碼）；形狀不對回傳 null。碼→句的配對由原始碼的 ?: 與 else-if 決定。
export function nativeStandbyMessages(source) {
  const block = /if \(std::strcmp\(reason, "(\w+)"\) == 0 \|\| std::strcmp\(reason, "(\w+)"\) == 0 \|\|\s*std::strcmp\(reason, "(\w+)"\) == 0\) \{[\s\S]*?facts\["message"\] = std::strcmp\(reason, "(\w+)"\) == 0\s*\?\s*u8"([^"]*)"\s*:\s*std::strcmp\(reason, "(\w+)"\) == 0\s*\?\s*u8"([^"]*)"\s*:\s*u8"([^"]*)";/.exec(source);
  if (!block) return null;
  const [, c1, c2, c3, first, firstText, second, secondText, otherText] = block;
  const rest = [c1, c2, c3].filter((code) => code !== first && code !== second);
  if (rest.length !== 1) return null;
  const messages = { [first]: decodeCppEscapes(firstText), [second]: decodeCppEscapes(secondText), [rest[0]]: decodeCppEscapes(otherText) };
  const tail = source.slice(block.index + block[0].length);
  for (const [, code, text] of tail.matchAll(/\belse if \(std::strcmp\(reason, "(\w+)"\) == 0\)\s*facts\["message"\] = u8"([^"]*)";/g)) messages[code] = decodeCppEscapes(text);
  return messages;
}

// 掃 Native 的 src/map/persistent_agent*（--native-root 用）
export function nativeStandbyMessagesFromRoot(nativeRoot) {
  const dir = join(nativeRoot, 'src/map');
  const text = readdirSync(dir).filter((f) => /^persistent_agent.*\.(cpp|inc|hpp)$/.test(f)).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
  return nativeStandbyMessages(text);
}

const fixture = readFileSync(fileURLToPath(new URL('../fixtures/native-note-goal-blocked-75af69f.cpp.txt', import.meta.url)), 'utf8').replaceAll('\r\n', '\n');
export const NATIVE_FIXTURE_SOURCE = fixture;
export const NATIVE_STANDBY_REASONS = Object.freeze(nativeStandbyMessages(fixture));
// D7=D 的三碼（倉庫／背包格數已滿）
export const NATIVE_CAPACITY_BLOCK = Object.freeze(Object.fromEntries(
  ['STORAGE_FULL', 'INVENTORY_FULL_NO_STORAGE', 'INVENTORY_FULL_NOTHING_STORABLE'].map((code) => [code, NATIVE_STANDBY_REASONS[code]])));
