// G8L-222 preview-only transport. Answers GET/PUT /api/config in memory with a payload
// shaped like API_SPEC (carriedWeight, maxWeight, zeny, supplyShop); never touches the network.
// The values below are sample data for screenshots and tests, not game data.
import { clone, defaultCanonicalConfig } from '../../config-schema.mjs';
import { ConfigApiError } from '../../supply-weight-api.mjs';

const SAMPLE_SHOP = Object.freeze({ 501: { name: '紅色藥水', weight: 7, price: 50 }, 502: { name: '橙色藥水', weight: 10, price: 200 },
  503: { name: '黃色藥水', weight: 13, price: 550 }, 504: { name: '白色藥水', weight: 15, price: 1200 } });

// `carriedWeight: null` previews the unknown-weight state; `fail` forces one error code on the next PUT.
export function createMockAdapter({ carriedWeight = 240, maxWeight = 2400, zeny = 500000, weights = { 501: 50 }, fail = null } = {}) {
  let stored = defaultCanonicalConfig(3);
  stored.supply.potionWeights = { version: 1, rules: Object.entries(weights).map(([id, pct]) => ({ itemId: Number(id), weightPercent: pct })) };
  const execution = { editable: true, applied: false, capabilities: { 'supply.weightTriggerPercent': 'SUPPORTED', 'combat.huntSafety': 'SUPPORTED' } };
  let pendingFail = fail;
  return {
    async getConfig() {
      return { config: clone(stored), execution: clone(execution), carriedWeight, maxWeight, zeny, supplyShop: clone(SAMPLE_SHOP) };
    },
    async putConfig({ expectedRevision, config }) {
      if (pendingFail) { const code = pendingFail; pendingFail = null;
        throw new ConfigApiError(code === 'CONFIG_REVISION_CONFLICT' ? 409 : 422, { error: code, config: clone(stored) }); }
      if (expectedRevision !== stored.revision) throw new ConfigApiError(409, { error: 'CONFIG_REVISION_CONFLICT', config: clone(stored) });
      const carried = carriedWeight === null ? 0 : Math.ceil(carriedWeight * 10000 / maxWeight);
      const sum = (config.supply.potionWeights?.rules ?? []).reduce((total, rule) => total + Math.round(rule.weightPercent * 100), 0);
      // Strictly below the threshold (22:13): equal to the threshold is rejected.
      if (sum + carried >= config.supply.weightTriggerPercent * 100)
        throw new ConfigApiError(422, { error: '設定驗證失敗', details: [{ path: 'supply.potionWeights', code: 'SUPPLY_WEIGHT_SUM_EXCEEDED' }] });
      stored = { ...clone(config), revision: stored.revision + 1 };
      return { config: clone(stored), execution: clone(execution) };
    },
  };
}
