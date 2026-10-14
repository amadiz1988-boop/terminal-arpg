// G8L-222 supply weight API layer. GET/PUT /api/config per API_SPEC; the
// character weight and item names are not in that contract, so they sit behind
// this adapter. The mock adapter is for isolated previews only and never
// touches the network.
import { clone, defaultCanonicalConfig } from './config-schema.mjs';

const CODE_MESSAGES = Object.freeze({
  CONFIG_REVISION_CONFLICT: '設定已在其他地方更新，已載入最新版本並保留你的修改，請再按一次儲存',
  SUPPLY_WEIGHT_SUM_EXCEEDED: '藥水百分比總和超過負重上限，請調低後再儲存',
  SUPPLY_WEIGHT_INVALID: '藥水百分比格式有誤（範圍、小數位數、重複或不支援的藥水）',
  CONFIG_EXECUTOR_UNAVAILABLE: '伺服器尚未支援百分比補給，設定未啟用',
  SUPPLY_WEIGHT_NATIVE_UNAVAILABLE: '遊戲伺服器尚未支援百分比補給，為避免改用瓶數採購已拒絕儲存',
  SUPPLY_WEIGHT_MIGRATION_UNAVAILABLE: '無法取得角色負重或藥水重量，舊的瓶數設定維持原狀',
});

export class ConfigApiError extends Error {
  constructor(status, body) {
    const codes = [body?.code, body?.error, ...(Array.isArray(body?.details) ? body.details.map((entry) => entry?.code) : [])]
      .filter((code) => typeof code === 'string');
    const known = codes.find((code) => CODE_MESSAGES[code]);
    const paths = (Array.isArray(body?.details) ? body.details : []).map((entry) => entry?.path).filter(Boolean);
    let message = known ? CODE_MESSAGES[known] : (body?.error || 'HTTP ' + status) + (paths.length ? '（' + paths.join('、') + '）' : '');
    if (!known && status === 409) message = /角色/.test(String(body?.error)) ? '角色尚未建立，請先完成建立角色' : message;
    super(message);
    this.status = status; this.code = known ?? codes[0] ?? null; this.body = body;
  }
  get conflict() { return this.status === 409 && this.code === 'CONFIG_REVISION_CONFLICT'; }
}

async function request(method, body) {
  const response = await fetch('/api/config', { method, credentials: 'same-origin',
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new ConfigApiError(response.status, payload);
  return payload;
}

// Live adapter. bag() reads weight/maxWeight from the page context when the
// host provides them; otherwise the bag share is unknown and treated as 0.
export function createFetchAdapter(getContext = () => ({})) {
  return {
    mock: false,
    getConfig: () => request('GET'),
    putConfig: ({ expectedRevision, config }) => request('PUT', { expectedRevision, config }),
    bag() {
      const ctx = getContext?.() ?? {};
      return Number.isFinite(Number(ctx.maxWeight)) && Number(ctx.maxWeight) > 0
        ? { currentWeight: Number(ctx.weight), maxWeight: Number(ctx.maxWeight) } : null;
    },
    itemName: () => null,
  };
}

const MOCK_NAMES = Object.freeze({ 501: '紅色藥水', 502: '橙色藥水', 503: '黃色藥水', 504: '白色藥水', 645: '集中藥水', 656: '覺醒藥水', 657: '狂暴藥水' });

// In-memory adapter for ?mockSupply=1 previews. `fail` forces one error code on the next PUT.
export function createMockAdapter({ bag = { currentWeight: 240, maxWeight: 2400 }, weights = { 501: 50 }, fail = null } = {}) {
  let stored = defaultCanonicalConfig(3);
  stored.supply.potionWeights = { version: 1, rules: Object.entries(weights).map(([id, pct]) => ({ itemId: Number(id), weightPercent: pct })) };
  const execution = { editable: true, applied: false, capabilities: { 'supply.enabled': 'SUPPORTED', 'combat.huntSafety': 'SUPPORTED' } };
  let pendingFail = fail;
  return {
    mock: true,
    async getConfig() { return { config: clone(stored), execution: clone(execution) }; },
    async putConfig({ expectedRevision, config }) {
      if (pendingFail) { const code = pendingFail; pendingFail = null;
        throw new ConfigApiError(code === 'CONFIG_REVISION_CONFLICT' ? 409 : 422, { error: code, config: clone(stored) }); }
      if (expectedRevision !== stored.revision) throw new ConfigApiError(409, { error: 'CONFIG_REVISION_CONFLICT', config: clone(stored) });
      const sum = (config.supply.potionWeights?.rules ?? []).reduce((total, rule) => total + Math.round(rule.weightPercent * 100), 0);
      if (sum > config.supply.weightTriggerPercent * 100)
        throw new ConfigApiError(422, { error: '設定驗證失敗', details: [{ path: 'supply.potionWeights', code: 'SUPPLY_WEIGHT_SUM_EXCEEDED' }] });
      stored = { ...clone(config), revision: stored.revision + 1 };
      return { config: clone(stored), execution: clone(execution) };
    },
    bag: () => bag,
    itemName: (id) => MOCK_NAMES[id] ?? null,
  };
}
