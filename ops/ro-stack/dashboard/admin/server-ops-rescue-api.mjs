// Rescue API layer for the Server Ops characters tab (G8L-220).
//
// Single place that knows the rescue endpoints. Field names follow the backend
// route ops/ro-stack/dashboard/admin-rescue.mjs (G8L-220 rescue API) exactly.
// Contract: a POST answers 202 = QUEUED only. Success is shown ONLY after the
// result GET says state=CONFIRMED with ok=true (quarantine: state=RECOVERED with
// ok=true). A request deadline leaves the result pending or unknown, not failed.
// The page never retries automatically with a new requestId.
//
// Classification and body building are pure; transport is injected so the node
// tests drive the state machine without a network.
import { defaultConfigRow, validateCanonicalConfig } from '../config-schema.mjs';
import {requestResponseJson} from '../http-read.mjs';

// Results of the four PA actions are keyed by the POST requestId (the 202 also
// returns the same path as resultUrl); quarantine results by commandId.
export const RESCUE_PATHS = Object.freeze({
  rescueState: '/api/admin/characters/:charId/rescue-state',
  commandResult: '/api/admin/characters/:charId/rescue-commands/:requestId',
});

// result: 'command'    → read RESCUE_PATHS.commandResult once (by requestId)
//         'quarantine' → read the action's own resultPath once (by commandId)
//         'sync'       → existing synchronous route, the POST response is final
export const RESCUE_ACTIONS = Object.freeze({
  liftQuarantine: Object.freeze({
    label: '解除隔離', desc: '離線安全解除隔離：Native 原子檢查後把角色恢復到待機（PERSISTENT_IDLE）。',
    method: 'POST', path: '/api/admin/characters/:charId/quarantine-recovery',
    resultPath: '/api/admin/characters/:charId/quarantine-recovery/:commandId',
    result: 'quarantine', timeoutMs: 60_000, needsRevision: false, available: true,
  }),
  stopAfk: Object.freeze({
    label: '停止掛機', desc: '送出 stop_farm，並取消既有 Web pending relocation／resume，角色回到待機。',
    method: 'POST', path: '/api/admin/characters/:charId/agent/stop',
    result: 'command', timeoutMs: 60_000, needsRevision: true, available: true,
  }),
  setGrindTarget: Object.freeze({
    label: '設定打怪地點並開始掛機', desc: '走既有地圖選擇流程：會安全停止、補給、移動，再開始指定地圖掛機。',
    method: 'POST', path: '/api/admin/characters/:charId/grind-target',
    result: 'command', timeoutMs: 180_000, needsRevision: true, available: true,
  }),
  setSupplyRules: Object.freeze({
    label: '修改補給設定', desc: '保存 canonical config.supply 並送出 configure_supply_policy；「已保存」與「Native 已套用」分開顯示。',
    method: 'POST', path: '/api/admin/characters/:charId/supply-rules',
    result: 'command', timeoutMs: 60_000, needsRevision: true, available: true,
  }),
  storageDeposit: Object.freeze({
    label: '存倉（單一物品）', desc: '經 Kafra 把一個指定物品存入倉庫；角色必須先停止掛機回到待機。',
    method: 'POST', path: '/api/admin/characters/:charId/storage-deposit',
    result: 'command', timeoutMs: 90_000, needsRevision: true, available: true,
  }),
  activateAgent: Object.freeze({
    label: '交由 SERVER_AGENT 接管', desc: '既有接管流程：SERVER_AGENT 接管並等待常駐確認（最多 90 秒）。',
    method: 'POST', path: '/api/admin/characters/:charId/agent/autonomy',
    result: 'sync', timeoutMs: 120_000, needsRevision: false, available: true,
  }),
});

export const MAP_ID_PATTERN = /^[a-z0-9_]{1,31}$/;
const KAFRA_MAX_QUANTITY = 30_000; // kafra-contract normalizeKafraPayload
const SUPPLY_MODES = new Set(['PERSISTENT_IDLE', 'AUTO_FARM']); // admin-rescue.mjs supply-rules gate

export function resolveRescuePath(template, params = {}) {
  return String(template).replace(/:([A-Za-z]+)/g, (_, key) => {
    const value = params[key];
    if (value === undefined || value === null || value === '') throw new Error(`missing_path_param:${key}`);
    return encodeURIComponent(String(value));
  });
}

export function newRequestId(cryptoImpl = globalThis.crypto) {
  if (cryptoImpl?.randomUUID) return cryptoImpl.randomUUID();
  const b = cryptoImpl.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const int = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);

// GET rescue-state body = { ok, charId, accountId, online, state, live, config, kafra }
//   state  – persistent_agent_state row (revision, agentMode, agentEnabled, controlOwner, ownershipState, …)
//   live   – live-status view (fresh, resident, revision, map, …)
//   config – full canonical config (revision, supply, …)
//   kafra  – Kafra snapshot (consistent, available, reason, revision, inventoryGeneration,
//            storageGeneration, inventory[{ inventoryIndex, itemId, amount, itemIdentity, name, storable }])
//            storable is decided by the backend (docs/admin-rescue-api.md); anything other than
//            boolean true is treated as not depositable and never sent.
// inventoryIndex ≥ 0, itemId > 0, amount > 0 must all be safe integers; otherwise the item is
// kept for display (stringified) but is never depositable and never sent.
function normalizeKafraItem(it) {
  const valid = Number.isSafeInteger(it?.inventoryIndex) && it.inventoryIndex >= 0
    && Number.isSafeInteger(it?.itemId) && it.itemId > 0
    && Number.isSafeInteger(it?.amount) && it.amount > 0;
  return { ...it, storable: valid && it.storable === true, storableKnown: typeof it?.storable === 'boolean', valid };
}
export function normalizeRescueState(body) {
  const b = body ?? {};
  const pa = b.state ?? null;
  const k = b.kafra ?? null;
  return {
    online: b.online === true,
    revision: int(pa?.revision),
    agentMode: String(pa?.agentMode ?? ''),
    serverAgent: Boolean(pa?.agentEnabled && pa.controlOwner === 'SERVER_AGENT' && pa.ownershipState === 'SERVER_AGENT'),
    live: { fresh: b.live?.fresh === true, resident: b.live?.resident === true, revision: int(b.live?.revision), map: b.live?.map ?? null },
    config: b.config ?? null,
    configRevision: int(b.config?.revision),
    supply: b.config?.supply ?? null,
    kafra: {
      consistent: k?.consistent === true,
      available: k?.available === true,
      reason: k?.reason ?? null,
      revision: int(k?.revision),
      inventoryGeneration: int(k?.inventoryGeneration),
      storageGeneration: int(k?.storageGeneration),
      items: Array.isArray(k?.inventory) ? k.inventory.map(normalizeKafraItem) : [],
    },
  };
}

// Backend admission checks the dialog can see in advance (admin-rescue.mjs submit).
// → error code that the action would get, or null.
export function rescueStateBlocker(actionId, rs) {
  if (!rs || RESCUE_ACTIONS[actionId]?.result !== 'command') return null;
  if (!rs.serverAgent) return 'SERVER_AGENT_REQUIRED';
  if (!rs.live.fresh || !rs.live.resident || rs.live.revision !== rs.revision) return 'agent_position_unavailable';
  if (actionId === 'setSupplyRules') {
    if (!SUPPLY_MODES.has(rs.agentMode)) return 'SUPPLY_REQUIRES_SAFE_STOP';
    if (rs.configRevision === null || !rs.supply) return 'rescue_state_unavailable';
  }
  if (actionId === 'storageDeposit') {
    if (!rs.kafra.consistent) return rs.kafra.reason ?? 'KAFRA_READBACK_STALE';
    if (!rs.kafra.available) return rs.kafra.reason ?? 'KAFRA_SERVICE_UNAVAILABLE';
    if (!rs.kafra.items.some((it) => it.storable)) return 'KAFRA_NO_STORABLE_ITEM';
  }
  return null;
}

// Validate operator input and build the exact POST body. → { body } | { error, detail? }
// The backend rejects unknown body keys (422 invalid_payload), so only the
// documented keys are ever sent.
export function buildRescueBody(actionId, { requestId, state, values = {} } = {}) {
  const action = RESCUE_ACTIONS[actionId];
  if (!action) return { error: 'unknown_action' };
  if (action.result === 'sync') return { body: null };
  const revision = state?.revision ?? null;
  if (action.needsRevision && revision === null) return { error: 'rescue_state_unavailable' };
  const body = { requestId };
  if (revision !== null) body.expectedRevision = revision;
  if (actionId === 'setGrindTarget') {
    const mapId = String(values.mapId ?? '').trim();
    if (!MAP_ID_PATTERN.test(mapId)) return { error: 'invalid_map_id' };
    body.mapId = mapId;
  } else if (actionId === 'setSupplyRules') {
    if (state.configRevision === null || !state.config || !state.supply) return { error: 'rescue_state_unavailable' };
    const errors = validateCanonicalConfig({ ...state.config, supply: values.supply });
    if (errors.length) return { error: 'invalid_supply', detail: `${errors[0].path}：${errors[0].message}` };
    body.configRevision = state.configRevision;
    body.supply = values.supply;
  } else if (actionId === 'storageDeposit') {
    const k = state.kafra;
    if (!k?.consistent || k.inventoryGeneration === null || k.storageGeneration === null) return { error: 'rescue_state_unavailable' };
    if (k.revision !== revision) return { error: 'KAFRA_SELECTION_STALE' };
    const item = k.items.find((it) => it.inventoryIndex === Number(values.inventoryIndex));
    if (!item) return { error: 'invalid_item' };
    if (!item.storable) return { error: 'KAFRA_ITEM_NOT_STORABLE' };
    const quantity = Number(values.quantity);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > Math.min(item.amount, KAFRA_MAX_QUANTITY)) return { error: 'invalid_quantity' };
    Object.assign(body, {
      itemId: item.itemId, inventoryIndex: item.inventoryIndex,
      inventoryGeneration: k.inventoryGeneration, storageGeneration: k.storageGeneration,
      quantity, itemIdentity: item.itemIdentity,
    });
  }
  return { body };
}

// One result GET → { phase: 'pending'|'confirmed'|'failed'|'unknown', code, status }
//   command    : body { ok, state: CONFIRMED|FAILED|PENDING|UNKNOWN, requestId, charId, command, afterState, backupId }
//   quarantine : body { ok, state: RECOVERED|FAILED|PENDING, commandStatus, reasonCode, expectedRevision, resultingRevision, afterState }
export function classifyRescueResult(kind, response) {
  const r = response ?? {};
  const body = r.body ?? {};
  if (!r.ok) {
    // Failure to read a receipt says nothing about the submitted mutation.
    return { phase: 'pending', status: `HTTP ${r.status || 'network'}`, code: body.error ?? `HTTP ${r.status || 'network'}` };
  }
  const st = String(body.state ?? '');
  if (kind === 'quarantine') {
    if (st === 'RECOVERED' && body.ok === true) return { phase: 'confirmed', status: st, state: st, resultingRevision: body.resultingRevision ?? null };
    if (st === 'FAILED') return { phase: 'failed', code: body.reasonCode || body.commandStatus || 'FAILED' };
    return { phase: 'pending', status: body.commandStatus || st || 'PENDING' };
  }
  const cmd = body.command ?? null;
  if (st === 'CONFIRMED' && body.ok === true) return { phase: 'confirmed', status: st, resultingRevision: cmd?.resultingRevision ?? null };
  if (st === 'CONFIRMED') return { phase: 'failed', code: 'readback_mismatch' };
  if (st === 'FAILED') return { phase: 'failed', code: cmd?.reasonCode || cmd?.status || 'FAILED' };
  if (st === 'UNKNOWN') return { phase: 'unknown', code: 'RESCUE_RESULT_UNKNOWN' };
  return { phase: 'pending', status: cmd?.status || st || 'PENDING' };
}

// Legacy export name and options retained; one read only. → { phase, code?, status?, polls }
export async function pollRescueResult({ fetchResult, kind, intervalMs = 1500, timeoutMs = 60_000, sleep, now = () => Date.now(), onProgress = () => {} }) {
  // One read for this Admin action. Pending remains explicit; no timed reconciliation.
  const result = classifyRescueResult(kind, await fetchResult());
  return {...result, polls: 1};
}

export function createRescueApi({ fetchImpl = globalThis.fetch, actions = RESCUE_ACTIONS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), intervalMs = 1500, requestId = () => newRequestId() } = {}) {
  const action = (id) => actions[id] ?? null;
  const isAvailable = (id) => Boolean(action(id)?.available);
  async function request(method, path, body, options = {}) {
    try {
      const {response, data} = await requestResponseJson(fetchImpl, path, {
        ...options, method, decode: async response => {
          const text = await response.text();
          try { return JSON.parse(text); } catch { return null; }
        },
        headers: { 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { ok: response.ok, status: response.status, body: data };
    } catch (error) {
      return { ok: false, status: 0, body: { error: 'network_error' }, cancelled: error?.name === 'AbortError', networkError: String(error?.message ?? error) };
    }
  }
  // GET rescue-state; `deployed=false` when the route does not exist (Dashboard's generic 404 not_found).
  async function readState(charId, options = {}) {
    const r = await request('GET', resolveRescuePath(RESCUE_PATHS.rescueState, { charId }), null, options);
    return { ...r, deployed: !(r.status === 404 && (r.body?.error === 'not_found' || !r.body)) && r.status !== 405, state: r.ok ? normalizeRescueState(r.body) : null };
  }
  // Only follow a resultUrl that points at this character's result route.
  const resultUrlFor = (charId, url, fallback) => url === fallback ? url : fallback;
  async function readResult(id, charId, pending, options = {}) {
    const a = action(id);
    const path = a?.result === 'quarantine' && pending.commandId
      ? resolveRescuePath(a.resultPath, {charId, commandId: pending.commandId})
      : a?.result === 'command' && pending.requestId
        ? resolveRescuePath(RESCUE_PATHS.commandResult, {charId, requestId: pending.requestId}) : null;
    if (!path || pending.resultUrl && pending.resultUrl !== path)
      return {...pending, phase: 'unknown', code: 'RESCUE_RESULT_UNKNOWN'};
    const response = await request('GET', path, null, options);
    const body = response.body;
    // Quarantine requestId identifies this GET's audit event, not the POST.
    const exact = body?.charId === Number(charId) && (a.result === 'quarantine'
      ? body.commandId === pending.commandId
      : body.requestId === pending.requestId && (!body.command || body.command.charId === Number(charId))
        && (!pending.commandId || body.command?.commandId === pending.commandId));
    if (response.ok && !exact) return {...pending, phase: 'unknown', code: 'RESCUE_RESULT_UNKNOWN', resultUrl: path};
    const result = classifyRescueResult(a.result, response);
    return {...pending, ...result, polls: 1, resultUrl: path};
  }
  // One submit followed by one result read. Only an explicit operator action reads the same ID again.
  async function run(id, charId, { state = null, values = {}, onProgress = () => {}, signal, isCurrent = () => true } = {}) {
    const owns = () => !signal?.aborted && isCurrent();
    const transport = {signal, isCurrent: owns};
    const progress = value => {if (owns()) onProgress(value);};
    const a = action(id);
    if (!a || !a.available) return { phase: 'failed', code: 'rescue_api_not_deployed' };
    const rid = requestId();
    const built = buildRescueBody(id, { requestId: rid, state, values });
    if (built.error) return { phase: 'failed', code: built.error, detail: built.detail, requestId: rid };
    if (!owns()) return {phase: 'cancelled', requestId: rid};
    // The quarantine backend uses the submitted requestId as commandId, even if acceptance is lost.
    const identity = {requestId: rid, commandId: a.result === 'quarantine' ? rid : null,
      resultUrl: a.result === 'quarantine' ? resolveRescuePath(a.resultPath, {charId, commandId: rid})
        : a.result === 'command' ? resolveRescuePath(RESCUE_PATHS.commandResult, {charId, requestId: rid}) : null};
    const unknown = () => ({...identity, phase: 'unknown', code: 'RESCUE_RESULT_UNKNOWN'});
    progress({phase: 'submitting', ...identity});
    const submitted = await request(a.method, resolveRescuePath(a.path, { charId }), built.body, transport);
    const body = submitted.body ?? {};
    if (!owns() || submitted.cancelled) return {...identity, phase: 'cancelled'};
    if (!submitted.status || submitted.status >= 500) return unknown();
    if (!submitted.ok) {
      // Match the rescue backend: auth/rate-limit responses do not prove non-admission.
      if (![400, 404, 409, 410, 412, 422].includes(submitted.status) || body.ok !== false ||
          !(body.blocker || body.error) || body.requestId != null && body.requestId !== rid) return unknown();
      return {...identity, phase: 'failed', code: body.blocker ?? body.error ?? `HTTP ${submitted.status}`};
    }
    if (a.result === 'sync') {
      if (typeof body.ok !== 'boolean') return unknown();
      return body.ok
        ? { ...identity, phase: 'confirmed', commandId: body.command?.commandId ?? null }
        : { ...identity, phase: 'failed', code: body.blocker ?? body.error ?? `HTTP ${submitted.status}` };
    }
    if (body.requestId !== rid || body.charId !== Number(charId)) return unknown();
    let resultUrl, commandId, configRevision = null;
    if (a.result === 'quarantine') {
      // Fresh 202 and idempotent replay both refer to this original command.
      if (!(body.ok === true && body.state === 'QUEUED' || body.ok === false && body.state === 'PENDING') || body.commandId !== rid) return unknown();
      commandId = rid;
      resultUrl = resultUrlFor(charId, body.resultUrl, identity.resultUrl);
    } else {
      // grind-target may legitimately have no command, or a different commandId.
      if (body.ok !== true || body.state !== 'QUEUED' || body.command && body.command.charId !== Number(charId)) return unknown();
      commandId = body.command?.commandId ?? null;
      configRevision = id === 'setSupplyRules' ? int(body.configRevision) : null;
      resultUrl = resultUrlFor(charId, body.resultUrl, identity.resultUrl);
    }
    progress({phase: configRevision !== null ? 'saved' : 'queued', status: body.command?.status ?? body.state ?? 'QUEUED', requestId: rid, resultUrl, commandId, configRevision});
    const final = await readResult(id, charId, {requestId: rid, commandId, configRevision, resultUrl}, transport);
    return owns() ? final : {...final, phase: 'cancelled'};
  }
  return { actions, action, isAvailable, readState, readResult, run };
}

// ---------------------------------------------------------------------------
// Dialog form helpers: per-action inputs (built from rescue-state) and the
// values collected back from them. `esc` is the page's HTML escaper.
export function rescueActionForm(actionId, character, rs, esc) {
  if (actionId === 'setGrindTarget')
    return `<label class="rescue-field">地圖 ID<input type="text" data-rescue-field="mapId" value="${esc(character.farmTarget || '')}" placeholder="prt_fild08" autocomplete="off" /></label>
      <div class="status-desc">此流程會安全停止、補給、移動，再開始指定地圖掛機；Native 確認前不顯示完成。</div>`;
  if (actionId === 'setSupplyRules') {
    const supply = rs?.supply ?? {};
    const rules = [...(supply.services?.buy?.rules ?? []), { item: '', minAmount: '', maxAmount: '', disabled: false }];
    return `<div class="rescue-grid">
        <label class="rescue-field">負重觸發 %<input type="number" min="40" max="88" data-supply="weightTriggerPercent" value="${esc(supply.weightTriggerPercent ?? '')}" /></label>
        <label class="rescue-field">背包格數觸發<input type="number" min="0" max="1000" data-supply="inventorySlotTrigger" value="${esc(supply.inventorySlotTrigger ?? '')}" /></label>
      </div>
      <div class="status-desc">購買規則（物品 ID／低於數量／補到數量，空白列＝新增；物品 ID 留空＝不加入）。其他欄位保留原值。</div>
      ${rules.map((r, i) => `<div class="rescue-grid buy-rule" data-buy-rule="${i}">
        <input type="text" aria-label="物品 ID" placeholder="物品 ID" data-rule="item" value="${esc(r.item ?? '')}" />
        <input type="number" aria-label="低於數量" placeholder="低於" min="0" data-rule="minAmount" value="${esc(r.minAmount ?? '')}" />
        <input type="number" aria-label="補到數量" placeholder="補到" min="0" data-rule="maxAmount" value="${esc(r.maxAmount ?? '')}" />
        <label class="inline"><input type="checkbox" data-rule="disabled"${r.disabled ? ' checked' : ''} /> 停用</label>
      </div>`).join('')}
      <div class="status-desc">configRevision ${esc(rs?.configRevision ?? '—')}。Web 只保存設定；整輪補給後負重 ≤80% 由 Native planner 負責，此處無法證明已生效。</div>`;
  }
  if (actionId === 'storageDeposit') {
    const items = rs?.kafra?.items ?? [];
    const first = items.find((it) => it.storable);
    if (!first) return '<div class="status-desc">Kafra snapshot 沒有可存倉物品。</div>';
    const max = (it) => (it.valid ? Math.min(it.amount, KAFRA_MAX_QUANTITY) : 0);
    return `<div class="kafra-items" role="radiogroup" aria-label="背包物品">${items.map((it) => `<label class="kafra-item${it.storable ? '' : ' disabled'}">
        <input type="radio" name="kafraItem" data-rescue-field="inventoryIndex" value="${esc(it.inventoryIndex)}" data-max="${esc(max(it))}"${it === first ? ' checked' : ''}${it.storable ? '' : ' disabled'} />
        <span>${esc(it.name || `物品 #${it.itemId}`)} #${esc(it.itemId)} × ${esc(it.amount)}</span>
        ${it.storable ? '<span class="badge tone-ok">可存倉</span>' : `<span class="badge tone-offline">不可存倉${it.storableKnown ? '' : '（後端未提供 storable）'}</span>`}
      </label>`).join('')}</div>
      <label class="rescue-field">數量<input type="number" min="1" max="${esc(max(first))}" data-rescue-field="quantity" value="${esc(max(first))}" /></label>
      <div class="status-desc">可否存倉由後端 storable 判定；601、602、箭矢彈藥、裝備與藥水不可存倉。每次一個精確物品；NPC 與倉庫選項由伺服器的新鮮 snapshot 決定。</div>`;
  }
  return '';
}
// Supply edits are applied onto the complete canonical supply from rescue-state:
// existing buy rules keep every untouched field (npc, batchSize, conditions, …)
// and a new row starts from the schema default buy row.
export function applySupplyEdits(supply, { fields = {}, rules = [] } = {}) {
  const next = structuredClone(supply);
  for (const [key, value] of Object.entries(fields)) if (value !== '') next[key] = Number(value);
  const existing = next.services?.buy?.rules ?? [];
  const edited = rules.map((r, i) => (r.item === '' ? null : {
    ...(i < existing.length ? existing[i] : defaultConfigRow('buy')),
    item: r.item,
    minAmount: r.minAmount === '' ? null : Number(r.minAmount),
    maxAmount: Number(r.maxAmount),
    disabled: Boolean(r.disabled),
  })).filter(Boolean);
  next.services = { ...(next.services ?? {}), buy: { ...(next.services?.buy ?? {}), rules: edited } };
  return next;
}
export function collectRescueValues(box, actionId, rs) {
  const scope = box.querySelector(`[data-fields-for="${actionId}"]`);
  const values = Object.fromEntries([...(scope?.querySelectorAll('[data-rescue-field]') ?? [])]
    .filter((i) => i.type !== 'radio' || i.checked).map((i) => [i.dataset.rescueField, i.value]));
  if (actionId === 'setSupplyRules' && rs?.supply) {
    const fields = Object.fromEntries([...scope.querySelectorAll('[data-supply]')].map((i) => [i.dataset.supply, i.value]));
    const rules = [...scope.querySelectorAll('[data-buy-rule]')].map((row) => {
      const get = (k) => row.querySelector(`[data-rule="${k}"]`);
      return { item: get('item').value.trim(), minAmount: get('minAmount').value, maxAmount: get('maxAmount').value, disabled: get('disabled').checked };
    });
    values.supply = applySupplyEdits(rs.supply, { fields, rules });
  }
  return values;
}
export const RESCUE_PROGRESS_TEXT = {
  submitting: () => '送出中…',
  queued: (p) => `已排隊（${p.status || 'QUEUED'}），等待 Native 確認…`,
  saved: (p) => `設定已保存（configRevision ${p.configRevision}），等待 Native 套用…`,
  pending: (p) => `等待 Native 確認（${p.status || 'PENDING'}）…`,
};
