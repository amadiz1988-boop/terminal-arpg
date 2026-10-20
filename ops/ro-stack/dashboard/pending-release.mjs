// G8L-211 W1 熱修（上線後 smoke，150128）：被 Native 拒絕的傳送／狩獵指令，Web 記憶體裡的 pendingRelocations 一定要釋放。
// fix4（中控裁定：W1 熱修 pending 競態第二輪——改設計，不再補）：照原廠「送封包前先進入等待狀態」。
// 原廠對照：roBrowser 送出請求前先登記「等待這個請求」，回來的結果封包只解自己那筆；等待狀態一定比回應先存在，所以沒有「早到結果快取」。
// 本專案：建立者在送出指令（HTTP 寫入指令列）之前用 send() 先建立帶 commandId 的 pending；結果來源（Web 結果推送、Native command frame、
// HTTP 受理回應走 settle()；玩家按壓的那一次讀取走 settleOnPress()）都只依 commandId 清自己那筆。結果沒有對應的 pending＝那筆已經結束（或不是 pending 的指令），
// 直接忽略：不記、不重開。送出失敗只撤回自己那筆記憶體 pending（durable 由呼叫者照舊清）。不讀 DB、不排計時器、不重送。
// fix5（審查 R1／R2）：原廠「送出後等到結果才解鎖、確定沒送出才撤回、清理與發起者綁在一起」。
//   R2 從寫入指令列起的失敗（寫入本身、喚醒後的受理讀、讀不到列）帶 admission 'unknown'：不是「沒送出」，pending 與 commandId 留著等推送結案，
//      呼叫者也不清 durable（sendUnknown）。只有寫入前的失敗才撤回。
//   R1 durable 清理在角色圍欄裡讀；刪除那一步再進一次圍欄，由 lifecycle 比對清理開始時的那一代：其間有停止／取消（世代＋1）就不刪。
import { commandOutcome } from './command-outcome.mjs';
import { admissionVerdict } from '../command-admission-mark.mjs';

// REJECTED（含 FAILED／CANCELLED）與 UNKNOWN_CLOSED（關閉但結果未定）：Native 不會再處理這筆指令，不釋放就永遠擋著。
// CONFIRMED 不在此釋放（行為不變：由停止／下一個流程處理）；PENDING／UNCERTAIN 仍在等結果。
export const releasesPending = (command) => {
  const outcome = commandOutcome(command);
  return outcome === 'REJECTED' || outcome === 'UNKNOWN_CLOSED';
};

// 送出例外是否「結果未定」（寫入指令列起才會帶）：是的話 pending 保留、呼叫者不撤回 durable／目標。
export const sendUnknown = (error) => admissionVerdict(error) === 'unknown';
const TERMINAL = ['CONFIRMED', 'REJECTED', 'FAILED', 'CANCELLED'];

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
    // 與所有 durable 寫入者同一條圍欄。讀完後刪除再進一次圍欄＝圍欄 token 檢查：清理開始後有較新的停止／取消（世代＋1），
    // lifecycle 丟 farm_intent_cancelled，舊快照不刪新標記（即使發起者已經結束、這段清理還在讀）。
    await serialize(charId, async () => {
      const durable = await readPersistedRelocation(pending.accountId);
      if (durableMatches(durable, charId, pending)) await serialize(charId, async () => {
        if (!pendingRelocations.has(charId) && !otherRequest(charId, pending)) await clearPersistedRelocation({ accountId: pending.accountId });
      });
    }).catch(() => {}); // 記憶體已釋放；檔案清除失敗或被較新的一代取代都不影響下一次按壓
    return true;
  }
  // 單一清理入口。row 是指令列或 command frame 的 command：只看 charId／commandId／status／reasonCode。
  function settle(row) {
    if (!row || !releasesPending(row)) return undefined;
    const charId = Number(row.charId);
    const pending = pendingRelocations.get(charId);
    if (!pending || !ownsCommand(pending, row.commandId)) return undefined; // 沒有自己那筆：已結束，不記、不重開
    return release(charId, pending); // 回傳清理本身（呼叫者可 await）
  }
  return {
    release,
    settle,
    onSettled: settle,
    // 玩家按壓時那一次讀取（沒有人看推送時的補位）：讀 pending 自己的指令一次；拒絕／關閉就釋放；town 等抵達的 CONFIRMED 也放。讀不到＝留著。
    async settleOnPress(charId, read) {
      const pending = pendingRelocations.get(charId);
      if (!pending?.commandId) return;
      const townArrival = pending.kind === 'town' && pending.stage === 'WAIT_WORLD_MAP_ARRIVAL';
      const command = await read(pending.commandId).catch(() => null);
      if (townArrival ? TERMINAL.includes(command?.status) : releasesPending(command)) await release(charId, pending);
    },
    // 建立 pending 的唯一入口：送出前登記。pending.commandId（或 activation.commandId）在送出前就定好；dispatch 是這次的送出（HTTP 寫入＋受理讀），
    // 回傳受理回應。request＝建立者自己的守門 token（沒有守門的呼叫者不帶）。
    async send(charId, pending, dispatch, request) {
      charId = Number(charId);
      if (request !== undefined) creators.set(pending, request);
      pendingRelocations.set(charId, pending);
      let admitted;
      try { admitted = await dispatch(); }
      catch (error) {
        // 確定沒送出（寫入前失敗）才撤回自己那筆；結果未定（已寫入／可能已寫入）留著，由推送或玩家按壓的那一次讀取結案。
        if (!sendUnknown(error) && pendingRelocations.get(charId) === pending) pendingRelocations.delete(charId);
        throw error;
      }
      // 受理回應也是結果來源之一：只依 commandId 結算；送出途中別的來源已清掉這筆就不再重開。
      const settled = admitted ? settle({ ...admitted, charId: admitted.charId ?? charId }) : undefined;
      if (settled) await settled;
      return admitted;
    },
  };
}
