// Rescue API layer for the Server Ops characters tab (G8L-220).
//
// Single place that knows rescue endpoints. Each action is config: method,
// path template, input fields and whether the backend route exists today.
// `available: false` actions are rendered disabled ("後端 API 尚未提供") and are
// never sent; when the backend spec lands, update `path`/`fields` and flip
// `available` here — no other file needs to change.
//
// Mock mode (local preview only) answers unavailable actions locally with a
// clearly labelled (MOCK) result; it never fakes an existing route.

export const RESCUE_ACTIONS = Object.freeze({
  liftQuarantine: Object.freeze({
    label: '解除隔離', desc: '送出安全恢復指令，由 SERVER_AGENT 把角色從隔離恢復到待機。',
    method: 'POST', path: '/api/admin/characters/:charId/quarantine-recovery',
    resultPath: '/api/admin/characters/:charId/quarantine-recovery/:commandId',
    available: true, source: 'EXISTING', fields: Object.freeze([]),
  }),
  activateAgent: Object.freeze({
    label: '交由 SERVER_AGENT 接管', desc: '讓 SERVER_AGENT 接管此角色並等待常駐確認（最多 90 秒）。',
    method: 'POST', path: '/api/admin/characters/:charId/agent/autonomy',
    available: true, source: 'EXISTING', fields: Object.freeze([]),
  }),
  stopAfk: Object.freeze({
    label: '停止掛機', desc: '停止目前的掛機／服務／任務，讓角色回到待機並釋放失敗狀態。',
    method: 'POST', path: '/api/admin/characters/:charId/rescue/stop-afk',
    available: false, source: 'PENDING_SPEC', fields: Object.freeze([]),
  }),
  setFarmMap: Object.freeze({
    label: '設定打怪地圖', desc: '改設角色的掛機地圖，之後由 SERVER_AGENT 前往。',
    method: 'POST', path: '/api/admin/characters/:charId/rescue/farm-map',
    available: false, source: 'PENDING_SPEC',
    fields: Object.freeze([{ name: 'mapId', label: '地圖 ID', placeholder: 'prt_fild08', pattern: '^[a-z0-9_]{1,31}$' }]),
  }),
  changeSupplies: Object.freeze({
    label: '更換補給', desc: '改設角色自動購買的補給品與數量。',
    method: 'POST', path: '/api/admin/characters/:charId/rescue/supplies',
    available: false, source: 'PENDING_SPEC',
    fields: Object.freeze([
      { name: 'itemId', label: '補給品 ID', placeholder: '501', pattern: '^[0-9]{1,6}$' },
      { name: 'quantity', label: '數量', placeholder: '50', pattern: '^[0-9]{1,4}$' },
    ]),
  }),
  overweightDeposit: Object.freeze({
    label: '超重存倉', desc: '角色超重時把背包物品存入倉庫，解除負重限制。',
    method: 'POST', path: '/api/admin/characters/:charId/rescue/overweight-deposit',
    available: false, source: 'PENDING_SPEC', fields: Object.freeze([]),
  }),
});

export function resolveRescuePath(template, params = {}) {
  return String(template).replace(/:([A-Za-z]+)/g, (_, key) => {
    const value = params[key];
    if (value === undefined || value === null || value === '') throw new Error(`missing_path_param:${key}`);
    return encodeURIComponent(String(value));
  });
}

// Returns null when valid, otherwise the first field error (Chinese).
export function validateRescueFields(action, values = {}) {
  for (const field of action?.fields ?? []) {
    const value = String(values[field.name] ?? '').trim();
    if (!value) return `請填寫${field.label}`;
    if (field.pattern && !new RegExp(field.pattern).test(value)) return `${field.label}格式不正確`;
  }
  return null;
}

export function isRescueMockEnabled(loc) {
  if (!loc) return false;
  const local = ['127.0.0.1', 'localhost'].includes(String(loc.hostname));
  return local && new URLSearchParams(loc.search ?? '').has('rescue-mock');
}

export function createRescueApi({ fetchImpl = globalThis.fetch, actions = RESCUE_ACTIONS, mock = false } = {}) {
  const action = (id) => actions[id] ?? null;
  const isAvailable = (id) => Boolean(action(id)) && (action(id).available || mock);
  async function request(method, path, body) {
    const response = await fetchImpl(path, {
      method,
      headers: { 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    let json = null; try { json = JSON.parse(text); } catch { json = null; }
    return { ok: response.ok, status: response.status, body: json };
  }
  // → { ok, status, body, mock?, code? }
  async function submit(id, charId, values = {}) {
    const a = action(id);
    if (!a) return { ok: false, status: 0, body: null, code: 'unknown_action' };
    const invalid = validateRescueFields(a, values);
    if (invalid) return { ok: false, status: 0, body: null, code: 'invalid_input', message: invalid };
    if (!a.available) {
      if (!mock) return { ok: false, status: 0, body: null, code: 'api_not_available' };
      return { ok: true, status: 200, mock: true, body: { ok: true, mock: true, action: id, charId, values } };
    }
    const fields = Object.fromEntries((a.fields ?? []).map((f) => [f.name, String(values[f.name]).trim()]));
    return request(a.method, resolveRescuePath(a.path, { charId }), a.fields?.length ? fields : null);
  }
  async function result(id, charId, commandId) {
    const a = action(id);
    if (!a?.resultPath) return { ok: false, status: 0, body: null, code: 'no_result_path' };
    return request('GET', resolveRescuePath(a.resultPath, { charId, commandId }));
  }
  return { actions, action, isAvailable, submit, result, mock };
}
