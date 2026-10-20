import {commandResults, commandOutcome, waitJoinPastDeadline} from './command-wait.mjs';
import {COMMAND_OUTCOME_TEXT} from './command-outcome.mjs';
// G8L-197 「回世界樹」 and off-hub World Tree entries without a Native SERVICE_ENTER kind (轉蛋).
// Travel reuses the existing World Map town path: POST /api/world-map-teleport {mapId:'g8l_hub', requestId}
// stops the farm first, including a supply cycle (user decision 12:05: a World Tree function interrupts
// supply), then world_map_teleport kind=town whose command_id is the request id; a town arrival never
// starts farming. Arrival is the response controller (fresh, g8l_hub, PERSISTENT_IDLE) or, without any further read, the pushed
// Native live fields map==='g8l_hub' && mode==='PERSISTENT_IDLE' (G8L-211 W2-B C3, waitJoin): the command row is not required.
// The shared World Tree lock is claimed synchronously before the first await and re-checked before
// the single POST. The request id stays in sessionStorage until the server confirms arrival or definitively
// refuses it. An uncertain outcome releases the overlay/lock and retains the id for an explicit player retry.
// A reload never resubmits it automatically. The overlay never opens a function UI by itself.
import {serviceRequest, postServiceCommand, serviceCommandScope} from './service-entry-session.mjs';
import {serviceEntryMessage} from './service-entry-messages.mjs';
import {teleportLock} from './world-tree-teleport-lock.mjs';
import {settledTravelRow} from './manual-travel-settled.mjs';
export const HUB_MAP = 'g8l_hub';
export const HUB_RETURN_TIMEOUT_MS = 75000; // Dashboard relocation deadline is 60 s.
export const HUB_RETURN_MESSAGES = Object.freeze({
  ARRIVED: '已回到世界樹',
  SUPERSEDED: '已由較新的操作接手傳送',
  ALREADY_ON_HUB: '角色已在世界樹',
  TRAVELING: '正在傳送到世界樹…',
  HUB_RETURN_TIMEOUT: '伺服器尚未確認抵達世界樹，請稍後手動重試。',
  HUB_RETURN_BUSY: '正在傳送到世界樹，請稍候。',
  WORLD_TREE_TELEPORT_BUSY: '另一個世界樹傳送正在進行，請等目前傳送結束後再重試。',
  SERVER_AGENT_REQUIRED: '角色自主尚未接管此角色，無法回到世界樹。',
  farm_relocation_in_progress: '角色正在進行其他傳送，請等目前傳送結束後再重試。',
  WORLD_MAP_BUSY: '角色正在進行其他傳送或行動，請等目前動作結束後再重試。',
  WORLD_MAP_TELEPORT_COOLDOWN: '傳送冷卻中，請稍候幾秒再重試。',
  WORLD_MAP_TELEPORT_REJECTED: '傳送被伺服器拒絕，請稍後再重試。',
  COMMAND_UNKNOWN_CLOSED: COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED,
  SUPPLY_IN_PROGRESS: '伺服器尚未能中斷補給，請稍後再重試。',
  invalid_transition: '角色目前的行動無法中斷，請稍候再重試。',
  PLAYER_STATE_UNAVAILABLE: '角色狀態尚未就緒，請稍後再重試。',
  // G6: the server ended the press with its own body (settled), so no pushed row follows; the press ends with one of these.
  MANUAL_TRAVEL_STOPPED_ONLY: '已停止目前的行動，傳送尚未送出，請再按一次回世界樹。',
  MANUAL_TRAVEL_RESULT_UNKNOWN: '傳送沒有完成；掛機是否已停止尚未確認，請確認角色狀態後再試',
  MANUAL_TRAVEL_SETTLEMENT_TIMEOUT: '傳送尚未確認完成，請稍後確認角色位置',
});
export function hubReturnMessage(code) {
  const text = String(code ?? '').trim();
  if (Object.hasOwn(HUB_RETURN_MESSAGES, text)) return HUB_RETURN_MESSAGES[text];
  // The shared refusal table (a settled 'ended' press carries whatever reason ended it) before the service-entry fallback line.
  return globalThis.StateDelta?.knownReasonText?.(text) ?? serviceEntryMessage(text);
}
export const atHub = c => c?.liveStatus?.fresh === true && c.liveStatus.map === HUB_MAP;
const atHubIdle = c => atHub(c) && c.agentMode === 'PERSISTENT_IDLE';
export const HUB_RETURN_LABEL = '回世界樹';
export const hubReturnPendingKey = charId => `world-tree-return-pending-${charId}`;
// Allowlist (user decision): only a named Dashboard business refusal ends this request id, i.e. a 4xx
// (except 408/425/429) whose error is a reason code such as WORLD_MAP_BUSY or farm_relocation_in_progress.
// Every 5xx, gateway/proxy body ("Bad Gateway", bare "HTTP n"), transport loss or unreadable page is an
// unknown outcome: retain the request id for an explicit retry without automatic reads or resubmission.
const REASON_CODE = /^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+$/;
export const definitiveRefusal = error => !error?.acceptanceUnknown && Number.isInteger(error?.status) && error.status >= 400 &&
  error.status < 500 && ![408, 425, 429].includes(error.status) && REASON_CODE.test(String(error.message ?? ''));
const refused = code => Object.assign(Error(code), {refused:true});
const memoryStorage = (map = new Map()) => ({getItem: k => map.get(k) ?? null,
  setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k)});
const NO_LOCK = {claim: () => ({}), owns: () => true, release() {}};
export function createHubReturn({request = serviceRequest, overlay = {show() {}, hide() {}}, notify = () => {}, timeoutMs = HUB_RETURN_TIMEOUT_MS,
  lock = NO_LOCK, newId = () => crypto.randomUUID(), results = null,
  storage = globalThis.sessionStorage ?? memoryStorage()} = {}) {
  let busy = false, active = null;
  function detach() {
    const scope = active; if (!scope) return;
    active = null; scope.abort.abort();
    if (scope.shown) overlay.hide();
    lock.release(scope.token); busy = false;
  }
  function pending(charId) {
    try {
      const value = JSON.parse(storage.getItem(hubReturnPendingKey(charId)) ?? 'null');
      return value?.charId === charId && typeof value.requestId === 'string' ? value : null;
    } catch { return null; }
  }
  // One submission; the response or command push carries the arrival projection.
  async function settle(charId, requestId, token, preservePendingTeleport, scope) {
    if (!lock.owns(token)) throw Error('WORLD_TREE_TELEPORT_BUSY');
    let result;
    try {
      result = await postServiceCommand(request, '/api/world-map-teleport', {method:'POST',
        headers:{'Content-Type':'application/json'}, body:JSON.stringify({mapId:HUB_MAP, requestId, commandId:requestId,
          ...(preservePendingTeleport ? {preservePendingTeleport:true} : {})})},
        {charId, commandId: requestId, results: results ?? commandResults(), signal: scope.abort.signal, isCurrent: scope.current,
          timeoutMs, onDeadline: () => { if (scope.current()) overlay.show(COMMAND_OUTCOME_TEXT.CHECKING); },
          until: (command, live) => (command?.commandId === requestId && command.charId === charId &&
            ['CONFIRMED','REJECTED','UNKNOWN_CLOSED'].includes(commandOutcome(command))) ||
            (live?.gone !== true && live?.map === HUB_MAP && live?.mode === 'PERSISTENT_IDLE')});
    } catch (error) {
      // G6: without a push channel the settled 409 reaches here; with one, postServiceCommand already closed the join with the same row.
      const ended = settledTravelRow(error, requestId, charId);
      if (ended) throw refused(ended.reasonCode);
      if (definitiveRefusal(error)) throw refused(error.message);
      throw error; // Uncertain outcome keeps the original request ID for an explicit retry.
    }
    if (!scope.current()) return null;
    if (result?.reason === 'ALREADY_ON_TARGET_MAP') return 'ALREADY_ON_HUB';
    const own = command => command?.commandId === requestId && command.charId === charId;
    const failed = command => own(command) && ['REJECTED','UNKNOWN_CLOSED'].includes(commandOutcome(command));
    // Response fast path (unchanged): the POST response itself carries the arrival controller.
    const response = result?.command ? {...result.command, controller: result.controller ?? result.command.controller} : null;
    if (own(response) && response.status === 'CONFIRMED' && atHubIdle(response.controller)) return 'ARRIVED';
    // Main's newer-intent rule on the response controller (unchanged): a newer revision already left for another map.
    const later = response?.controller;
    if (preservePendingTeleport && own(response) && response.status === 'CONFIRMED' && Number.isSafeInteger(response.resultingRevision) &&
        later?.liveStatus?.fresh === true && later.liveStatus.map && later.liveStatus.map !== HUB_MAP &&
        Number.isSafeInteger(later.revision) && later.revision > response.resultingRevision &&
        later.liveStatus.revision === later.revision) return 'SUPERSEDED';
    const bus = results ?? commandResults();
    if (own(response)) bus?.deliver?.({command: response});
    // C3 join: the pushed live fields decide arrival; the command row only adds failure and the newer-intent rule.
    const arrived = (command, live) => !failed(command) && live?.gone !== true && live?.map === HUB_MAP &&
      (live.mode === 'PERSISTENT_IDLE' || (live.mode === undefined && own(command) && command.status === 'CONFIRMED'));
    const superseded = (command, live) => preservePendingTeleport && own(command) && command.status === 'CONFIRMED' &&
      Number.isSafeInteger(command.resultingRevision) && typeof live?.map === 'string' && live.map && live.map !== HUB_MAP &&
      Number.isSafeInteger(live.rev) && live.rev > command.resultingRevision;
    // W2 fix5 (連線鐵律 8): the deadline is not a failure. The overlay and the lock stay, the overlay says 結果確認中 and the join
    // continues with no timer until the pushed result or arrival; HUB_RETURN_TIMEOUT remains only without a push channel.
    const joined = await waitJoinPastDeadline(bus, requestId,
      (command, live) => failed(command) || arrived(command, live) || superseded(command, live),
      {charId, timeoutMs, signal: scope.abort.signal, isCurrent: scope.current, onDeadline: () => overlay.show(COMMAND_OUTCOME_TEXT.CHECKING)});
    if (!scope.current()) return null;
    if (!joined) throw Error('HUB_RETURN_TIMEOUT');
    // A settled 'closed' press says its own thing (the stop's result is unknown); the generic closed line talks about bag, storage and money.
    if (failed(joined.command)) throw refused(commandOutcome(joined.command) === 'UNKNOWN_CLOSED'
      ? (joined.command.reasonCode === 'MANUAL_TRAVEL_RESULT_UNKNOWN' ? 'MANUAL_TRAVEL_RESULT_UNKNOWN' : 'COMMAND_UNKNOWN_CLOSED')
      : joined.command.reasonCode || 'WORLD_MAP_TELEPORT_REJECTED');
    if (arrived(joined.command, joined.live)) return 'ARRIVED';
    return 'SUPERSEDED';
  }
  async function run(charId, {preservePendingTeleport = false} = {}) {
    if (busy) { notify(HUB_RETURN_MESSAGES.HUB_RETURN_BUSY); return {status:'BUSY'}; }
    // Claimed before the first await: no other World Tree entry can start in between.
    const token = lock.claim('hub-return');
    if (!token) {
      const blockers = lock.reasons ?? [];
      notify(HUB_RETURN_MESSAGES.WORLD_TREE_TELEPORT_BUSY + (blockers.length ? `（${blockers.join('、')}）` : ''));
      return {status:'BUSY', blockers};
    }
    busy = true;
    const scope = {token, abort: serviceCommandScope(), shown: false}; active = scope;
    scope.current = () => active === scope && scope.abort.isCurrent() && lock.owns(token);
    const cancel = () => scope.abort.abort();
    if (token.signal?.aborted) cancel(); else token.signal?.addEventListener('abort', cancel, {once: true});
    const show = () => { if (!scope.shown) { overlay.show(HUB_RETURN_MESSAGES.TRAVELING); scope.shown = true; } };
    try {
      if (!Number.isSafeInteger(charId) || charId <= 0) throw Error('SERVICE_CHARACTER_UNAVAILABLE');
      let intent = pending(charId);
      if (!intent) {
        // Already on the World Tree: no command, no overlay.
        const controller = await request(`/api/ro/agents/${charId}/controller`);
        if (!scope.current()) return {status:'CANCELLED'};
        if (atHub(controller)) { notify(HUB_RETURN_MESSAGES.ALREADY_ON_HUB); return {status:'ALREADY_ON_HUB'}; }
        if (!lock.owns(token)) throw Error('WORLD_TREE_TELEPORT_BUSY');
        // One press = one request id, stored before the POST so a lost response or reload reuses it (13:21).
        intent = {charId, requestId:newId()};
        if (preservePendingTeleport) intent.preservePendingTeleport = true;
        storage.setItem(hubReturnPendingKey(charId), JSON.stringify(intent));
      }
      // The teleport animation locks every World Tree entry until the outcome is known (G8L-197 6b).
      show();
      const status = await settle(charId, intent.requestId, token, intent.preservePendingTeleport === true, scope);
      if (!scope.current()) return {status:'CANCELLED'};
      storage.removeItem(hubReturnPendingKey(charId));
      notify(HUB_RETURN_MESSAGES[status]);
      return {status};
    } catch (error) {
      if (!scope.current()) return {status:'CANCELLED'};
      const reason = error?.message || 'WORLD_MAP_TELEPORT_REJECTED';
      if (error?.refused) storage.removeItem(hubReturnPendingKey(charId));
      notify(hubReturnMessage(reason), 'error');
      return {status:'FAILED', reason};
    } finally {
      token.signal?.removeEventListener('abort', cancel);
      if (active === scope) { if (scope.shown) overlay.hide(); active = null; busy = false; }
      scope.abort.abort(); lock.release(token);
    }
  }
  return {run, pending, detach, get busy() { return busy; }};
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
  window.addEventListener('pagehide', () => worldTreeReturn.detach());
  window.addEventListener('merchant-scope-reset', () => worldTreeReturn.detach());
  const button = document.querySelector('#returnWorldTree');
  const press = async (event) => {
    // A service-page return opens the tab; it does not request another teleport.
    if (event?.detail?.worldTreePageOnly) return;
    if (button) { button.disabled = true; button.setAttribute('aria-busy', 'true'); }
    try { await worldTreeReturn.run(currentCharId(), {
      preservePendingTeleport: event?.detail?.preservePendingTeleport === true,
    }); }
    finally { button?.removeAttribute('aria-busy'); sync(); }
  };
  // Supply no longer disables the button: the press interrupts supply (user decision 12:05).
  // A pending request ID from before a reload is retained for the next explicit press.
  function sync() {
    if (worldTreeReturn.busy) return;
    if (button) button.disabled = teleportLock.held;
  }
  // Pending IDs are resumed only by the player's press, never on a timer.
  sync();
  button?.addEventListener('click', press);
  // app.js opens the function panel synchronously; both entries share this return and its lock.
  document.querySelectorAll('[data-tab="quests"]').forEach(entry => entry.addEventListener('click', press));
}
