// Rescue API layer for the Server Ops characters tab (G8L-220).
//
// Single place that knows the rescue endpoints (spec: G8L-220 管理員救援 API).
// Each action is config: method, path template, result kind and timeout.
// Contract: a POST answers 202 = QUEUED only. Success is shown ONLY after the
// result GET confirms it (command.status=CONFIRMED with readback ok, or
// quarantine state=RECOVERED with ok=true). The page renders pending / failed /
// timeout states and never retries automatically with a new requestId.
//
// Pure helpers (classify / poll / body building) take injected fetch, sleep and
// clock so the node tests drive the state machine without a network.

export const RESCUE_PATHS = Object.freeze({
  rescueState: '/api/admin/characters/:charId/rescue-state',
  commandResult: '/api/admin/characters/:charId/rescue-commands/:commandId',
});

// result: 'command'    → poll RESCUE_PATHS.commandResult
//         'quarantine' → poll the action's own resultPath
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

const PENDING_COMMAND = new Set(['QUEUED', 'ACCEPTED', 'PENDING', 'EXECUTING', 'RUNNING', 'DISPATCHED']);
const FAILED_COMMAND = new Set(['REJECTED', 'FAILED', 'CANCELLED', 'CANCELED', 'EXPIRED', 'TIMEOUT', 'UNCERTAIN']);
export const MAP_ID_PATTERN = /^[a-z0-9_]{1,31}$/;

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

const int = (v) => (Number.isSafeInteger(Number(v)) && v !== '' && v !== null && v !== undefined ? Number(v) : null);

// rescue-state → the fields the dialog needs. Field names follow the spec text
// (PA revision, canonical config, Kafra snapshot); a few aliases are accepted
// because the GET body is not spelled out field-by-field in the spec.
export function normalizeRescueState(body) {
  const b = body ?? {};
  const kafra = b.kafra ?? b.kafraSnapshot ?? {};
  const rawItems = kafra.depositable ?? kafra.items ?? kafra.inventory ?? [];
  return {
    revision: int(b.revision ?? b.expectedRevision ?? b.agent?.revision ?? b.pa?.revision ?? b.state?.revision),
    agentMode: String(b.agentMode ?? b.agent?.agentMode ?? b.pa?.agentMode ?? b.state?.agentMode ?? ''),
    configRevision: int(b.config?.revision ?? b.configRevision),
    supply: b.config?.supply ?? b.config?.config?.supply ?? null,
    kafra: {
      available: Boolean(b.kafra ?? b.kafraSnapshot),
      inventoryGeneration: int(kafra.inventoryGeneration),
      storageGeneration: int(kafra.storageGeneration),
      items: (Array.isArray(rawItems) ? rawItems : []).map((it) => ({
        itemId: int(it.itemId ?? it.nameid ?? it.itemIdentity?.itemId),
        name: String(it.name ?? it.itemName ?? ''),
        amount: int(it.amount ?? it.quantity) ?? 0,
        inventoryIndex: int(it.inventoryIndex ?? it.index),
        itemIdentity: it.itemIdentity ?? it.identity ?? null,
      })).filter((it) => it.itemId !== null && it.inventoryIndex !== null && it.itemIdentity),
    },
  };
}

// Validate operator input and build the exact POST body. → { body } | { error }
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
    if (state?.configRevision === null || state?.configRevision === undefined || !state?.supply) return { error: 'rescue_state_unavailable' };
    const supply = values.supply;
    const bad = validateSupply(supply);
    if (bad) return { error: bad };
    body.configRevision = state.configRevision;
    body.supply = supply;
  } else if (actionId === 'storageDeposit') {
    const k = state?.kafra;
    const item = k?.items?.find((it) => it.inventoryIndex === int(values.inventoryIndex));
    if (!k || k.inventoryGeneration === null || k.storageGeneration === null) return { error: 'rescue_state_unavailable' };
    if (!item) return { error: 'invalid_item' };
    const quantity = int(values.quantity);
    if (quantity === null || quantity < 1 || quantity > item.amount) return { error: 'invalid_quantity' };
    Object.assign(body, {
      itemId: item.itemId, inventoryIndex: item.inventoryIndex,
      inventoryGeneration: k.inventoryGeneration, storageGeneration: k.storageGeneration,
      quantity, itemIdentity: item.itemIdentity,
    });
  }
  return { body };
}

function validateSupply(supply) {
  if (!supply || typeof supply !== 'object') return 'invalid_supply';
  const pct = Number(supply.weightTriggerPercent);
  if (supply.weightTriggerPercent !== undefined && !(Number.isInteger(pct) && pct >= 1 && pct <= 100)) return 'invalid_supply';
  for (const rule of supply.services?.buy?.rules ?? []) {
    const min = Number(rule.minAmount), max = Number(rule.maxAmount);
    if (!/^[0-9]{1,6}$/.test(String(rule.item ?? '')) || !Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max < min) return 'invalid_supply';
  }
  return null;
}

// One result GET → { phase: 'pending'|'confirmed'|'failed', code, status }
export function classifyRescueResult(kind, response) {
  const r = response ?? {};
  const body = r.body ?? {};
  if (!r.ok) {
    // 5xx / network: transient, keep polling until timeout. 4xx: final.
    if (!r.status || r.status >= 500) return { phase: 'pending', status: `HTTP ${r.status || 'network'}`, code: body.error ?? null };
    return { phase: 'failed', code: body.error ?? body.reasonCode ?? `HTTP ${r.status}` };
  }
  if (kind === 'quarantine') {
    const st = String(body.state ?? '').toUpperCase();
    if (st === 'RECOVERED') return body.ok === true ? { phase: 'confirmed', status: st, state: st } : { phase: 'failed', code: body.reasonCode || 'readback_mismatch' };
    if (st === 'FAILED') return { phase: 'failed', code: body.reasonCode || body.error || 'FAILED' };
    return { phase: 'pending', status: st || 'PENDING' };
  }
  const cmd = body.command ?? {};
  const st = String(cmd.status ?? body.status ?? body.state ?? '').toUpperCase();
  if (st === 'CONFIRMED') {
    if (body.ok === false) return { phase: 'failed', code: body.error || body.reasonCode || 'readback_mismatch' };
    return { phase: 'confirmed', status: st, resultingRevision: cmd.resultingRevision ?? body.resultingRevision ?? null };
  }
  if (FAILED_COMMAND.has(st)) return { phase: 'failed', code: cmd.reasonCode || cmd.rejectReason || body.reasonCode || body.error || st };
  return { phase: 'pending', status: PENDING_COMMAND.has(st) ? st : (st || 'PENDING') };
}

// Poll until confirmed / failed or the deadline passes. → { phase, code?, status?, polls }
export async function pollRescueResult({ fetchResult, kind, intervalMs = 1500, timeoutMs = 60_000, sleep, now = () => Date.now(), onProgress = () => {} }) {
  const start = now();
  let polls = 0;
  let last = { phase: 'pending', status: 'QUEUED' };
  while (now() - start < timeoutMs) {
    await sleep(intervalMs);
    polls += 1;
    last = classifyRescueResult(kind, await fetchResult());
    if (last.phase !== 'pending') return { ...last, polls };
    onProgress(last);
  }
  return { phase: 'timeout', status: last.status, code: 'confirmation_timeout', polls };
}

export function createRescueApi({ fetchImpl = globalThis.fetch, actions = RESCUE_ACTIONS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), intervalMs = 1500, requestId = () => newRequestId() } = {}) {
  const action = (id) => actions[id] ?? null;
  const isAvailable = (id) => Boolean(action(id)?.available);
  async function request(method, path, body) {
    try {
      const response = await fetchImpl(path, {
        method,
        headers: { 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const text = await response.text();
      let json = null; try { json = JSON.parse(text); } catch { json = null; }
      return { ok: response.ok, status: response.status, body: json };
    } catch (error) {
      return { ok: false, status: 0, body: { error: 'network_error' }, networkError: String(error?.message ?? error) };
    }
  }
  // GET rescue-state; `deployed=false` when the route does not exist yet.
  async function readState(charId) {
    const r = await request('GET', resolveRescuePath(RESCUE_PATHS.rescueState, { charId }));
    return { ...r, deployed: !(r.status === 404 && (r.body?.error === 'not_found' || !r.body)) && r.status !== 405, state: r.ok ? normalizeRescueState(r.body) : null };
  }
  // Full run: build body → POST → (202) poll → final phase.
  // onProgress({ phase:'submitting'|'queued'|'saved'|'pending', status, commandId, configRevision })
  async function run(id, charId, { state = null, values = {}, onProgress = () => {} } = {}) {
    const a = action(id);
    if (!a || !a.available) return { phase: 'failed', code: 'rescue_api_not_deployed' };
    const rid = requestId();
    const built = buildRescueBody(id, { requestId: rid, state, values });
    if (built.error) return { phase: 'failed', code: built.error, requestId: rid };
    onProgress({ phase: 'submitting' });
    const submitted = await request(a.method, resolveRescuePath(a.path, { charId }), built.body);
    const body = submitted.body ?? {};
    if (a.result === 'sync') {
      return submitted.ok && body.ok
        ? { phase: 'confirmed', requestId: rid, commandId: body.command?.commandId ?? null }
        : { phase: 'failed', code: body.blocker ?? body.error ?? `HTTP ${submitted.status}`, requestId: rid };
    }
    if (!submitted.ok || body.ok === false) return { phase: 'failed', code: body.error ?? body.blocker ?? `HTTP ${submitted.status}`, requestId: rid };
    const commandId = body.command?.commandId ?? body.commandId ?? null;
    if (!commandId) return { phase: 'failed', code: 'missing_command_id', requestId: rid };
    const configRevision = id === 'setSupplyRules' ? int(body.configRevision) : null;
    onProgress({ phase: configRevision !== null ? 'saved' : 'queued', status: body.state ?? 'QUEUED', commandId, configRevision });
    const resultPath = a.result === 'quarantine' ? a.resultPath : RESCUE_PATHS.commandResult;
    const final = await pollRescueResult({
      kind: a.result, intervalMs, timeoutMs: a.timeoutMs, sleep, now,
      fetchResult: () => request('GET', resolveRescuePath(resultPath, { charId, commandId })),
      onProgress: (p) => onProgress({ phase: 'pending', status: p.status, commandId, configRevision }),
    });
    return { ...final, requestId: rid, commandId, configRevision };
  }
  return { actions, action, isAvailable, readState, run };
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
        <label class="rescue-field">負重觸發 %<input type="number" min="1" max="100" data-supply="weightTriggerPercent" value="${esc(supply.weightTriggerPercent ?? '')}" /></label>
        <label class="rescue-field">背包格數觸發<input type="number" min="0" data-supply="inventorySlotTrigger" value="${esc(supply.inventorySlotTrigger ?? '')}" /></label>
      </div>
      <div class="status-desc">購買規則（物品 ID／最少／最多，空白列＝新增；物品 ID 留空＝不加入）</div>
      ${rules.map((r, i) => `<div class="rescue-grid buy-rule" data-buy-rule="${i}">
        <input type="text" aria-label="物品 ID" placeholder="物品 ID" data-rule="item" value="${esc(r.item ?? '')}" />
        <input type="number" aria-label="最少" placeholder="最少" min="0" data-rule="minAmount" value="${esc(r.minAmount ?? '')}" />
        <input type="number" aria-label="最多" placeholder="最多" min="0" data-rule="maxAmount" value="${esc(r.maxAmount ?? '')}" />
        <label class="inline"><input type="checkbox" data-rule="disabled"${r.disabled ? ' checked' : ''} /> 停用</label>
      </div>`).join('')}
      <div class="status-desc">configRevision ${esc(rs?.configRevision ?? '—')}。Web 只保存設定；整輪補給後負重 ≤80% 由 Native planner 負責，此處無法證明已生效。</div>`;
  }
  if (actionId === 'storageDeposit') {
    const items = rs?.kafra?.items ?? [];
    if (!items.length) return '<div class="status-desc">Kafra snapshot 沒有可存倉物品。</div>';
    return `<label class="rescue-field">物品<select data-rescue-field="inventoryIndex">${items.map((it) => `<option value="${it.inventoryIndex}">${esc(it.name || `物品 #${it.itemId}`)} #${it.itemId} × ${it.amount}</option>`).join('')}</select></label>
      <label class="rescue-field">數量<input type="number" min="1" data-rescue-field="quantity" value="${items[0].amount}" /></label>
      <div class="status-desc">每次一個精確物品；NPC 與倉庫選項由伺服器的新鮮 snapshot 決定。</div>`;
  }
  return '';
}
export function collectRescueValues(box, actionId, rs) {
  const scope = box.querySelector(`[data-fields-for="${actionId}"]`);
  const values = Object.fromEntries([...(scope?.querySelectorAll('[data-rescue-field]') ?? [])].map((i) => [i.dataset.rescueField, i.value]));
  if (actionId === 'setSupplyRules' && rs?.supply) {
    const supply = structuredClone(rs.supply);
    for (const input of scope.querySelectorAll('[data-supply]')) {
      if (input.value !== '') supply[input.dataset.supply] = Number(input.value);
    }
    const rules = [...scope.querySelectorAll('[data-buy-rule]')].map((row) => {
      const get = (k) => row.querySelector(`[data-rule="${k}"]`);
      return { item: get('item').value.trim(), minAmount: Number(get('minAmount').value), maxAmount: Number(get('maxAmount').value), disabled: get('disabled').checked };
    }).filter((r) => r.item !== '');
    supply.services = { ...(supply.services ?? {}), buy: { ...(supply.services?.buy ?? {}), rules } };
    values.supply = supply;
  }
  return values;
}
export const RESCUE_PROGRESS_TEXT = {
  submitting: () => '送出中…',
  queued: (p) => `已排隊（${p.status || 'QUEUED'}），等待 Native 確認…`,
  saved: (p) => `設定已保存（configRevision ${p.configRevision}），等待 Native 套用…`,
  pending: (p) => `等待 Native 確認（${p.status || 'PENDING'}）…`,
};
