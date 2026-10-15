// G8L-112: pressing the World Tree auction card brings the character to the World Tree first.
// Order: a character off the World Tree uses the G8L-197 「回世界樹」 flow (world-tree-return.mjs: it stops the
// farm, plays the travel overlay, holds the shared World Tree lock and waits for the live controller). This module
// never calls the plain map teleport itself. A character already on the World Tree but not idle gets the player's
// own stop command (POST /api/automation {action:'stop'}). Then the live readback is polled until the existing
// auction gate (auctionEntryReady) passes; only then does the caller run the existing auction entry.
export const AUCTION_ENTRY_IDLE_TIMEOUT_MS = 20000;
export const AUCTION_ENTRY_MESSAGES = Object.freeze({
  CHECKING: '正在確認角色狀態…',
  RETURNING: '正在停止掛機並傳送回世界樹…',
  STOPPING: '正在停止掛機…',
  WAITING_IDLE: '已到世界樹，等待角色待機…',
  AUCTION_ENTRY_IDLE_TIMEOUT: '角色已在世界樹，但伺服器尚未確認待機，請稍候再按一次拍賣場。',
  AUCTION_ENTRY_CHARACTER_CHANGED: '角色已切換，請重新按一次拍賣場。',
  AUCTION_ENTRY_OWNER_UNAVAILABLE: '角色自主尚未接管此角色，無法自動前往拍賣場。',
  AUCTION_ENTRY_STOP_FAILED: '無法停止掛機，請稍後再按一次拍賣場。',
  AUCTION_ENTRY_STATUS_UNAVAILABLE: '暫時無法讀取角色狀態，請稍後再按一次拍賣場。',
  AUCTION_ENTRY_BUSY: '正在前往拍賣場，請稍候。',
});
export const HUB = 'g8l_hub';
// The unchanged G8L-112/#170 gate: owner + controller are the server agent, idle, fresh, resident, on the hub.
export function auctionEntryReady(ownership, controller, charId) {
  const live = controller?.liveStatus;
  return ownership?.charId === charId && ownership.owner === 'SERVER_AGENT' &&
    ownership.ownershipState === 'SERVER_AGENT' && ownership.agentEnabled === true &&
    ownership.agentMode === 'PERSISTENT_IDLE' && Number.isSafeInteger(ownership.revision) && ownership.revision >= 1 &&
    controller?.charId === charId && controller.available === true &&
    controller.controller === 'SERVER_AGENT' && controller.ownershipState === 'SERVER_AGENT' &&
    controller.agentEnabled === true && controller.revision === ownership.revision &&
    live?.fresh === true && live.resident === true && live.revision === ownership.revision &&
    live.map === HUB && live.phase === 'IDLE';
}
const serverOwned = (o, charId) => o?.charId === charId && o.owner === 'SERVER_AGENT' &&
  o.ownershipState === 'SERVER_AGENT' && o.agentEnabled === true;
const onHub = c => c?.liveStatus?.fresh === true && c.liveStatus.map === HUB;
export function auctionEntryMessage(code, fallback = text => text) {
  return Object.hasOwn(AUCTION_ENTRY_MESSAGES, code) ? AUCTION_ENTRY_MESSAGES[code] : fallback(code);
}
export function createAuctionAutoEntry({request, hubReturn, identity, wait = ms => new Promise(r => setTimeout(r, ms)),
  now = Date.now, pollMs = 500, idleTimeoutMs = AUCTION_ENTRY_IDLE_TIMEOUT_MS, progress = () => {}} = {}) {
  let busy = false;
  const read = async charId => {
    const [{ownership} = {}, controller] = await Promise.all([
      request(`/api/ro/agents/${charId}/ownership`), request(`/api/ro/agents/${charId}/controller`)]);
    return {ownership, controller};
  };
  async function run(charId) {
    if (busy) return {status:'BUSY', reason:'AUCTION_ENTRY_BUSY'};
    busy = true;
    const changed = () => Number(identity()) !== charId;
    try {
      if (!Number.isSafeInteger(charId) || charId <= 0) return {status:'FAILED', reason:'SERVICE_CHARACTER_UNAVAILABLE'};
      progress(AUCTION_ENTRY_MESSAGES.CHECKING);
      let state;
      try { state = await read(charId); } catch { return {status:'FAILED', reason:'AUCTION_ENTRY_STATUS_UNAVAILABLE'}; }
      if (changed()) return {status:'FAILED', reason:'AUCTION_ENTRY_CHARACTER_CHANGED'};
      if (auctionEntryReady(state.ownership, state.controller, charId)) return {status:'READY', moved:false};
      if (!serverOwned(state.ownership, charId)) return {status:'FAILED', reason:'AUCTION_ENTRY_OWNER_UNAVAILABLE'};
      let stopped = false;
      if (!onHub(state.controller)) {
        progress(AUCTION_ENTRY_MESSAGES.RETURNING);
        const result = await hubReturn.run(charId);
        if (!['ARRIVED', 'ALREADY_ON_HUB'].includes(result?.status))
          return {status:'FAILED', reason:result?.reason || (result?.status === 'BUSY' ? 'WORLD_TREE_TELEPORT_BUSY' : 'WORLD_MAP_TELEPORT_REJECTED')};
      }
      const deadline = now() + idleTimeoutMs;
      for (;;) {
        if (changed()) return {status:'FAILED', reason:'AUCTION_ENTRY_CHARACTER_CHANGED'};
        try { state = await read(charId); } catch { state = null; }
        if (state && auctionEntryReady(state.ownership, state.controller, charId)) return {status:'READY', moved:true};
        // On the World Tree but still running (supply, idle-hunt or a stale farm mode): the player's own stop, once.
        if (state && !stopped && onHub(state.controller) && state.ownership?.agentMode !== 'PERSISTENT_IDLE') {
          stopped = true; progress(AUCTION_ENTRY_MESSAGES.STOPPING);
          try { await request('/api/automation', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({action:'stop'})}); }
          catch { return {status:'FAILED', reason:'AUCTION_ENTRY_STOP_FAILED'}; }
        } else progress(AUCTION_ENTRY_MESSAGES.WAITING_IDLE);
        if (now() >= deadline) return {status:'FAILED', reason:'AUCTION_ENTRY_IDLE_TIMEOUT'};
        await wait(pollMs);
      }
    } finally { busy = false; }
  }
  return {run, get busy() { return busy; }};
}
