// G8L-211 W1 熱修（上線後 smoke，150128）：被 Native 拒絕的傳送／狩獵指令，Web 記憶體裡的 pendingRelocations 一定要釋放。
// 原廠對照：roBrowser 收到 ZC 拒絕封包後解除操作鎖定，狀態以伺服器為準；拒絕也是結果，用戶端回到可操作。
// 本專案的 pending 是「Web 代管這趟傳送進行中」的記憶體守門（擋住第二次按壓）；Native 的終態推送（command frame／PA_RESULT 的終態列）
// 一到，這個守門就失去意義，必須跟著釋放。不讀 DB、不排計時器、不重送：只在終態推送當下（onSettled）或玩家下一次按壓的那一次讀取（release）執行。
import { commandOutcome } from './command-outcome.mjs';

// REJECTED（含 FAILED／CANCELLED）與 UNKNOWN_CLOSED（關閉但結果未定）：Native 不會再處理這筆指令，不釋放就永遠擋著。
// CONFIRMED 不在此釋放（行為不變：由停止／下一個流程處理）；PENDING／UNCERTAIN 仍在等結果。
export const releasesPending = (command) => {
  const outcome = commandOutcome(command);
  return outcome === 'REJECTED' || outcome === 'UNKNOWN_CLOSED';
};

const ownsCommand = (pending, commandId) => {
  const id = String(commandId ?? '').toLowerCase();
  return id !== '' && (String(pending?.commandId ?? '').toLowerCase() === id ||
    String(pending?.activation?.commandId ?? '').toLowerCase() === id);
};

export function createPendingRelease({ pendingRelocations, relocationRequests, readPersistedRelocation, clearPersistedRelocation }) {
  // 只清「同角色＋同地圖＋同種類」的 durable 意圖；新的按壓已經開始（pending 或請求中）就不清，避免清掉它剛寫的同一份意圖。
  const durableMatches = (durable, charId, pending) => durable?.characterId === charId && durable.targetMap === pending.targetMap &&
    (pending.kind === 'town' ? durable.kind === 'world-map-town' : durable.kind === 'world-map-farm' || durable.kind === 'route-farm');
  async function release(charId, pending) {
    if (pendingRelocations.get(charId) !== pending) return false;
    pendingRelocations.delete(charId); // 同步：釋放的同一刻玩家再按就不會 409
    const durable = await readPersistedRelocation(pending.accountId);
    if (durableMatches(durable, charId, pending) && !pendingRelocations.has(charId) && !relocationRequests.has(charId))
      await clearPersistedRelocation({ accountId: pending.accountId });
    return true;
  }
  return {
    release,
    // 指令終態推送（commandResultPush 的 onSettled）。row 是剛結案的指令列；只看它的 charId／commandId／status／reasonCode。
    onSettled(row) {
      const charId = Number(row?.charId);
      const pending = pendingRelocations.get(charId);
      if (!pending || !releasesPending(row) || !ownsCommand(pending, row.commandId)) return;
      void release(charId, pending).catch(() => {}); // 檔案清除失敗不影響記憶體已釋放；下一次按壓不再被擋
    },
  };
}
