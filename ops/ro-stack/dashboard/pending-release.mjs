// G8L-211 W1 熱修（上線後 smoke，150128）：被 Native 拒絕的傳送／狩獵指令，Web 記憶體裡的 pendingRelocations 一定要釋放。
// 原廠對照：roBrowser 以伺服器回來的結果封包為準解除「該請求」的鎖；請求有 id，只解自己的鎖。拒絕也是結果，用戶端回到可操作。
// 本專案的 pending 是「Web 代管這趟傳送進行中」的記憶體守門（擋住第二次按壓）；Native 的終態一到，這個守門就失去意義，必須跟著釋放。
// fix3（審查 4 MAJOR）：所有結果來源（Web 結果推送、Native command frame、HTTP 受理回應、玩家按壓的那一次讀取）都走 settle／install
// 這一個入口；只認自己的 commandId（或 activation.commandId）；結果比 pending 先到就先記下（有界），install 時立即套用；
// durable 清理排進既有的 farmOperations 圍欄（serialize），刪之前在圍欄內再比一次身分。不讀 DB、不排計時器、不重送。
import { commandOutcome } from './command-outcome.mjs';

// REJECTED（含 FAILED／CANCELLED）與 UNKNOWN_CLOSED（關閉但結果未定）：Native 不會再處理這筆指令，不釋放就永遠擋著。
// CONFIRMED 不在此釋放（行為不變：由停止／下一個流程處理）；PENDING／UNCERTAIN 仍在等結果。
export const releasesPending = (command) => {
  const outcome = commandOutcome(command);
  return outcome === 'REJECTED' || outcome === 'UNKNOWN_CLOSED';
};

const key = (commandId) => String(commandId ?? '').toLowerCase();
const ownsCommand = (pending, commandId) => {
  const id = key(commandId);
  return id !== '' && (key(pending?.commandId) === id || key(pending?.activation?.commandId) === id);
};
// 先到的終態結果最多記這麼多筆（留最新丟最舊）。結果與 install 之間只隔一次受理回應，正常只會用到幾筆。
export const EARLY_RESULT_LIMIT = 256;

export function createPendingRelease({ pendingRelocations, relocationRequests, readPersistedRelocation, clearPersistedRelocation,
  serialize = (_charId, work) => work(), earlyLimit = EARLY_RESULT_LIMIT }) {
  const early = new Map(); // commandId -> charId：終態（會釋放的）結果到了，但那時還沒有對應的 pending
  const remember = (row) => {
    const id = key(row.commandId);
    if (!id) return;
    early.delete(id);
    early.set(id, Number(row.charId));
    if (early.size > earlyLimit) early.delete(early.keys().next().value); // one in, at most one out
  };
  const takeEarly = (charId, pending) => {
    for (const id of [key(pending.commandId), key(pending.activation?.commandId)]) {
      if (id && early.get(id) === charId) { early.delete(id); return true; }
    }
    return false;
  };
  // 是不是「這個 pending 自己那筆」durable 意圖：同角色＋同地圖＋同種類，且 pending 有帶的身分（activation／requestId）也相同。
  const durableMatches = (durable, charId, pending) => durable?.characterId === charId && durable.targetMap === pending.targetMap &&
    (pending.kind === 'town' ? durable.kind === 'world-map-town' : durable.kind === 'world-map-farm' || durable.kind === 'route-farm') &&
    (!pending.activation?.commandId || key(durable.activation?.commandId) === key(pending.activation.commandId)) &&
    (pending.requestId == null || durable.requestId === pending.requestId);
  async function release(charId, pending) {
    if (pendingRelocations.get(charId) !== pending) return false;
    pendingRelocations.delete(charId); // 同步：釋放的同一刻玩家再按就不會 409
    // 與所有 durable 寫入者同一條圍欄：讀與刪之間不會有別的寫入插進來；新的停止／按壓已在圍欄裡取消（世代＋1）就不清。
    await serialize(charId, async () => {
      const durable = await readPersistedRelocation(pending.accountId);
      if (durableMatches(durable, charId, pending) && !pendingRelocations.has(charId) && !relocationRequests.has(charId))
        await clearPersistedRelocation({ accountId: pending.accountId });
    });
    return true;
  }
  // 單一清理入口。row 是指令列或 command frame 的 command：只看 charId／commandId／status／reasonCode。
  function settle(row) {
    if (!row || !releasesPending(row)) return undefined;
    const charId = Number(row.charId);
    const pending = pendingRelocations.get(charId);
    if (!pending || !ownsCommand(pending, row.commandId)) { remember(row); return undefined; }
    return release(charId, pending).catch(() => {}); // 檔案清除失敗不影響記憶體已釋放；下一次按壓不再被擋
  }
  return {
    release,
    settle,
    onSettled: settle,
    // 建立 pending 的唯一入口。admitted＝這次 HTTP 受理讀回的指令列（重送已結案的指令時本身就是終態）。
    // 結果已先到（推送／frame／受理回應）就立即釋放；在建立者自己的圍欄內 await，清理在同一個操作裡做完。
    async install(charId, pending, admitted = null) {
      charId = Number(charId);
      pendingRelocations.set(charId, pending);
      if (admitted && ownsCommand(pending, admitted.commandId) && Number(admitted.charId ?? charId) === charId && releasesPending(admitted))
        remember({ ...admitted, charId });
      if (!takeEarly(charId, pending)) return false;
      return release(charId, pending).catch(() => true);
    },
  };
}
