// G8L-197 「回世界樹」 and off-hub World Tree entries without a Native SERVICE_ENTER kind (轉蛋).
// Travel reuses the existing World Map town path: POST /api/world-map-teleport {mapId:'g8l_hub', requestId}
// sends stop_farm first when farming, then world_map_teleport kind=town; a town arrival never
// starts farming. Arrival counts only from the live controller (fresh, g8l_hub, PERSISTENT_IDLE).
// The overlay is bounded and never opens a function UI by itself.
// During the supply cycle the button is disabled: the server-queued teleport would be rejected
// (SUPPLY_IN_PROGRESS) until supply interruption exists in Native (G8L-197 design 4.3, Q6).
import {serviceRequest} from './service-entry-session.mjs';
import {serviceEntryMessage} from './service-entry-messages.mjs';
import {teleportLock} from './world-tree-teleport-lock.mjs';
export const HUB_MAP = 'g8l_hub';
export const HUB_RETURN_TIMEOUT_MS = 75000; // Dashboard relocation deadline is 60 s.
export const HUB_RETURN_MESSAGES = Object.freeze({
  ARRIVED: '已回到世界樹',
  ALREADY_ON_HUB: '角色已在世界樹',
  TRAVELING: '正在傳送到世界樹…',
  HUB_RETURN_TIMEOUT: '等待伺服器確認抵達世界樹逾時，請查看角色目前地圖後再重試。',
  HUB_RETURN_BUSY: '正在傳送到世界樹，請稍候。',
  SERVER_AGENT_REQUIRED: '角色自主尚未接管此角色，無法回到世界樹。',
  farm_relocation_in_progress: '角色正在進行其他傳送，請等目前傳送結束後再重試。',
  WORLD_MAP_BUSY: '角色正在進行其他傳送或行動，請等目前動作結束後再重試。',
  WORLD_MAP_TELEPORT_COOLDOWN: '傳送冷卻中，請稍候幾秒再重試。',
  WORLD_MAP_TELEPORT_REJECTED: '傳送被伺服器拒絕，請稍後再重試。',
  SUPPLYING: '補給中，請稍候',
  SUPPLY_IN_PROGRESS: '角色正在補給中，目前無法中斷，請等補給結束後再重試。',
  invalid_transition: '角色目前的行動無法中斷，請稍候再重試。',
  PLAYER_STATE_UNAVAILABLE: '角色狀態尚未就緒，請稍後再重試。',
});
export function hubReturnMessage(code) {
  const text = String(code ?? '').trim();
  return Object.hasOwn(HUB_RETURN_MESSAGES, text) ? HUB_RETURN_MESSAGES[text] : serviceEntryMessage(text);
}
export const atHub = c => c?.liveStatus?.fresh === true && c.liveStatus.map === HUB_MAP;
const atHubIdle = c => atHub(c) && c.agentMode === 'PERSISTENT_IDLE';
// Fresh live supplyPhase (web-canary supplyCyclePhases) marks the supply cycle.
export const supplying = c => c?.liveStatus?.fresh === true && Boolean(c.liveStatus.supplyPhase);
export const HUB_RETURN_LABEL = '回世界樹';
export function hubReturnButtonState(c) {
  return supplying(c) ? {disabled:true, label:HUB_RETURN_MESSAGES.SUPPLYING}
    : {disabled:false, label:HUB_RETURN_LABEL};
}
export function createHubReturn({request = serviceRequest, wait = ms => new Promise(r => setTimeout(r, ms)),
  now = Date.now, overlay = {show() {}, hide() {}}, notify = () => {}, timeoutMs = HUB_RETURN_TIMEOUT_MS,
  pollMs = 750, commandPollMs = 3000, lock = {acquire() {}, release() {}}, newId = () => crypto.randomUUID()} = {}) {
  let busy = false;
  async function run(charId) {
    if (busy) { notify(HUB_RETURN_MESSAGES.HUB_RETURN_BUSY); return {status:'BUSY'}; }
    busy = true;
    let shown = false;
    try {
      if (!Number.isSafeInteger(charId) || charId <= 0) throw Error('SERVICE_CHARACTER_UNAVAILABLE');
      const controllerPath = `/api/ro/agents/${charId}/controller`;
      // Already on the World Tree: no command, no overlay.
      const controller = await request(controllerPath);
      if (atHub(controller)) { notify(HUB_RETURN_MESSAGES.ALREADY_ON_HUB); return {status:'ALREADY_ON_HUB'}; }
      if (supplying(controller)) { notify(HUB_RETURN_MESSAGES.SUPPLYING); return {status:'SUPPLYING'}; }
      // The teleport animation locks every World Tree entry until it ends (G8L-197 6b).
      lock.acquire('hub-return'); overlay.show(HUB_RETURN_MESSAGES.TRAVELING); shown = true;
      // One press = one request id; the server returns the original result for a duplicate (13:21).
      const result = await request('/api/world-map-teleport', {method:'POST',
        headers:{'Content-Type':'application/json'}, body:JSON.stringify({mapId:HUB_MAP, requestId:newId()})});
      if (result?.reason === 'ALREADY_ON_TARGET_MAP') { notify(HUB_RETURN_MESSAGES.ALREADY_ON_HUB); return {status:'ALREADY_ON_HUB'}; }
      const command = result?.command;
      const deadline = now() + timeoutMs;
      let nextCommandPollAt = 0;
      while (now() < deadline) {
        // The first command (stop_farm or world_map_teleport) surfaces its own rejection reason.
        if (command?.commandId && now() >= nextCommandPollAt) {
          const status = (await request(`/api/ro/agents/${charId}/ownership/commands/${command.commandId}`))?.command;
          if (['REJECTED', 'FAILED'].includes(status?.status)) throw Error(status.reasonCode || 'WORLD_MAP_TELEPORT_REJECTED');
          nextCommandPollAt = now() + commandPollMs;
        }
        if (atHubIdle(await request(controllerPath))) { notify(HUB_RETURN_MESSAGES.ARRIVED); return {status:'ARRIVED'}; }
        await wait(pollMs);
      }
      throw Error('HUB_RETURN_TIMEOUT');
    } catch (error) {
      const reason = error?.message || 'HUB_RETURN_TIMEOUT';
      notify(hubReturnMessage(reason), 'error');
      return {status:'FAILED', reason};
    } finally {
      if (shown) { overlay.hide(); lock.release('hub-return'); }
      busy = false;
    }
  }
  return {run, get busy() { return busy; }};
}
function domOverlay() {
  let node = null;
  return {
    show(text) {
      if (!node) {
        node = document.createElement('div'); node.className = 'world-tree-travel-overlay';
        node.setAttribute('role', 'status'); node.setAttribute('aria-live', 'polite');
        node.append(document.createElement('p')); document.body.append(node);
      }
      node.firstChild.textContent = text; node.hidden = false;
      document.body.classList.add('world-tree-travel-active');
    },
    hide() { if (node) node.hidden = true; document.body.classList.remove('world-tree-travel-active'); },
  };
}
function toast(text) {
  const node = document.querySelector('#worldMapArrivalToast');
  if (!node) return;
  node.textContent = text; node.classList.remove('hidden');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => node.classList.add('hidden'), 3000);
}
export const worldTreeReturn = typeof document === 'undefined' ? null
  : createHubReturn({overlay:domOverlay(), notify:toast, lock:teleportLock});
export const currentCharId = () => Number(globalThis.window?.getServiceEntryIdentity?.());
if (worldTreeReturn) {
  const button = document.querySelector('#returnWorldTree');
  // app.js already polls the controller; follow its in-memory copy, no extra request.
  const sync = () => {
    if (!button || worldTreeReturn.busy) return;
    const {disabled, label} = hubReturnButtonState(globalThis.window?.getServiceEntryController?.());
    button.disabled = disabled || teleportLock.held;
    if (button.textContent !== label) button.textContent = label;
    button.title = disabled ? label : '';
  };
  setInterval(sync, 500);
  button?.addEventListener('click', async () => {
    button.disabled = true; button.setAttribute('aria-busy', 'true');
    try { await worldTreeReturn.run(currentCharId()); }
    finally { button.removeAttribute('aria-busy'); sync(); }
  });
}
