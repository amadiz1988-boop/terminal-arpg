// G8L-211 W1 熱修（上線後 smoke，150128）：被 Native 拒絕的傳送／狩獵指令，Web 記憶體裡的 pendingRelocations 一定要釋放。
// fix4（中控裁定：W1 熱修 pending 競態第二輪——改設計，不再補）：照原廠「送封包前先進入等待狀態」。
// 原廠對照：roBrowser 送出請求前先登記「等待這個請求」，回來的結果封包只解自己那筆；等待狀態一定比回應先存在，所以沒有「早到結果快取」。
// 本專案：建立者在送出指令（HTTP 寫入指令列）之前用 send() 先建立帶 commandId 的 pending；所有結果來源（Web 結果推送、Native command frame、
// HTTP 受理回應、玩家按壓的那一次讀取）都走 settle()，只依 commandId 清自己那筆。結果沒有對應的 pending＝那筆已經結束（或不是 pending 的指令），
// 直接忽略：不記、不重開。送出失敗只撤回自己那筆記憶體 pending（durable 由呼叫者照舊清）。不讀 DB、不排計時器、不重送。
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

// relocationRequests：charId -> 這次受理的 request token（建立者的守門）。pending 記住建立它的 token，清理時分得出「自己的守門」與「較新的請求」。
export function createPendingRelease({ pendingRelocations, relocationRequests, readPersistedRelocation, clearPersistedRelocation,
  serialize = (_charId, work) => work() }) {
  const creators = new WeakMap(); // pending -> 建立它的 request token
  // 是不是「這個 pending 自己那筆」durable 意圖：同角色＋同地圖＋同種類，且 pending 有帶的身分（activation／requestId）也相同。
  const durableMatches = (durable, charId, pending) => durable?.characterId === charId && durable.targetMap === pending.targetMap &&
    (pending.kind === 'town' ? durable.kind === 'world-map-town' : durable.kind === 'world-map-farm' || durable.kind === 'route-farm') &&
    (!pending.activation?.commandId || key(durable.activation?.commandId) === key(pending.activation.commandId)) &&
    (pending.requestId == null || durable.requestId === pending.requestId);
  // 守門還在時，只有建立者自己的守門不擋清理；別的（較新的）請求正在寫意圖就不清。
  const otherRequest = (charId, pending) => {
    if (!relocationRequests.has(charId)) return false;
    const creator = creators.get(pending);
    return creator === undefined || relocationRequests.get?.(charId) !== creator;
  };
  async function release(charId, pending) {
    if (pendingRelocations.get(charId) !== pending) return false;
    pendingRelocations.delete(charId); // 同步：釋放的同一刻玩家再按就不會 409
    // 與所有 durable 寫入者同一條圍欄：讀與刪之間不會有別的寫入插進來；新的停止／按壓已在圍欄裡取消（世代＋1）就不清。
    await serialize(charId, async () => {
      const durable = await readPersistedRelocation(pending.accountId);
      if (durableMatches(durable, charId, pending) && !pendingRelocations.has(charId) && !otherRequest(charId, pending))
        await clearPersistedRelocation({ accountId: pending.accountId });
    });
    return true;
  }
  // 單一清理入口。row 是指令列或 command frame 的 command：只看 charId／commandId／status／reasonCode。
  function settle(row) {
    if (!row || !releasesPending(row)) return undefined;
    const charId = Number(row.charId);
    const pending = pendingRelocations.get(charId);
    if (!pending || !ownsCommand(pending, row.commandId)) return undefined; // 沒有自己那筆：已結束，不記、不重開
    return release(charId, pending).catch(() => {}); // 檔案清除失敗不影響記憶體已釋放；下一次按壓不再被擋
  }
  return {
    release,
    settle,
    onSettled: settle,
    // 建立 pending 的唯一入口：送出前登記。pending.commandId（或 activation.commandId）在送出前就定好；dispatch 是這次的送出（HTTP 寫入＋受理讀），
    // 回傳受理回應。request＝建立者自己的守門 token（沒有守門的呼叫者不帶）。
    async send(charId, pending, dispatch, request) {
      charId = Number(charId);
      if (request !== undefined) creators.set(pending, request);
      pendingRelocations.set(charId, pending);
      let admitted;
      try { admitted = await dispatch(); }
      catch (error) {
        if (pendingRelocations.get(charId) === pending) pendingRelocations.delete(charId); // 沒送出去：撤回自己那筆
        throw error;
      }
      // 受理回應也是結果來源之一：只依 commandId 結算；送出途中別的來源已清掉這筆就不再重開。
      const settled = admitted ? settle({ ...admitted, charId: admitted.charId ?? charId }) : undefined;
      if (settled) await settled;
      return admitted;
    },
  };
}
