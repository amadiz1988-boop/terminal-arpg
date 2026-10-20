// Frozen copy of origin/main a91d7cba6 ops/ro-stack/dashboard/supply-weight-api.mjs = the module a tab opened BEFORE the W1 deploy is still running.
// Used only by scripts/test-g211-supply-switch-removal.mjs (review m1). Only change: the state-write import path. Do not edit.
// G8L-222 supply weight API layer: GET/PUT /api/config per API_SPEC.
// Previews swap in their own transport through mount({ adapter }).
import {stateFetch} from '../../ops/ro-stack/dashboard/state-write.mjs';

const CODE_MESSAGES = Object.freeze({
  CONFIG_REVISION_CONFLICT: '設定已在其他地方更新，已載入最新版本並保留你的修改，請再按一次儲存',
  SUPPLY_WEIGHT_SUM_EXCEEDED: '藥水百分比加身上物品必須低於回城負重，請調低後再儲存',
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
  const response = await stateFetch('/api/config', { method, credentials: 'same-origin',
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new ConfigApiError(response.status, payload);
  return payload;
}

// GET /api/config display fields (API_SPEC): carriedWeight, maxWeight, zeny and
// supplyShop[itemId]{name,weight,price}. Unknown or invalid values stay null/absent;
// the UI never substitutes a guess.
export function supplyFacts(payload) {
  const int = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
  const maxWeight = int(payload?.maxWeight) > 0 ? payload.maxWeight : null;
  const supplyShop = {};
  const shop = payload?.supplyShop;
  for (const [id, row] of Object.entries(shop && typeof shop === 'object' ? shop : {})) {
    if (int(row?.weight) > 0 && int(row?.price) !== null)
      supplyShop[id] = { name: typeof row.name === 'string' && row.name ? row.name : null, weight: row.weight, price: row.price };
  }
  return { carriedWeight: maxWeight === null ? null : int(payload?.carriedWeight), maxWeight, zeny: int(payload?.zeny), supplyShop };
}

export function createFetchAdapter() {
  return {
    getConfig: () => request('GET'),
    putConfig: ({ expectedRevision, config }) => request('PUT', { expectedRevision, config }),
  };
}
