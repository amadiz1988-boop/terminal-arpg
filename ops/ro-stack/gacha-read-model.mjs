import { GACHA_POLICY } from './dashboard/poc/gacha-v1/gacha-client.mjs';
import { validItemIdentity } from './dashboard/kafra-contract.mjs';

const int = (v, min = 0) => Number.isSafeInteger(v) && v >= min;
export const GACHA_MACHINES = ['refine', 'head_top_a', 'head_top_b', 'head_mid', 'head_low', 'multi', 'garment'];
export function gachaWeekStart(seconds) {
  const day = Math.floor((seconds + 28800) / 86400);
  return (day - ((day + 3) % 7 + 7) % 7) * 86400 - 28800;
}
// All timestamps in this adapter come from the SQL server, including now.
export function projectGachaNative({ accountId, charId, state, live, model, row }) {
  const closed = { accountId, charId, available: false, consistent: false };
  const s = row?.snapshot, c = model?.character, inventory = model?.inventory;
  if (!int(accountId, 1) || !int(charId, 1) || state?.accountId !== accountId || state.charId !== charId ||
      !state.agentEnabled || state.controlOwner !== 'SERVER_AGENT' || state.ownershipState !== 'SERVER_AGENT' ||
      !live?.fresh || live.accountId !== accountId || live.charId !== charId || live.map !== 'g8l_hub' ||
      s?.schema !== 'g8l125-gacha-read-model/1' || s.accountId !== accountId || s.charId !== charId ||
      s.poolVersion !== GACHA_POLICY.poolVersion || !int(s.revision) || !int(s.inventoryGeneration, 1) ||
      s.revision !== state.revision || s.revision !== live.revision || s.revision !== c?.revision ||
      s.revision !== row.revision || s.inventoryGeneration !== row.generation || s.inventoryGeneration !== c?.inventoryGeneration ||
      !int(row.ageMs) || row.ageMs > 15000 || !int(row.nowUnix) || !int(s.observedAtUnix) ||
      row.nowUnix < s.observedAtUnix || (row.pushed !== true && row.nowUnix - s.observedAtUnix > 15) || s.maxAgeMs !== 15000 ||
      s.weekStartUtc !== gachaWeekStart(row.nowUnix) || s.weekEndUtc !== s.weekStartUtc + 604800 ||
      s.wallet?.itemId !== 60000 || s.wallet.source !== 'inventory' || !int(s.wallet.balance) ||
      !Array.isArray(inventory) || new Set(inventory.map(r => r.inventoryIndex)).size !== inventory.length ||
      inventory.some(r => !int(r.inventoryIndex) || !int(r.amount, 1) || r.inventoryGeneration !== s.inventoryGeneration ||
        !validItemIdentity(r.itemIdentity) || r.itemId !== r.itemIdentity.itemId) ||
      typeof s.admission?.service_gacha_draw !== 'boolean' || typeof s.admission?.service_gacha_redeem !== 'boolean') return closed;
  const balance = inventory.filter(r => r.itemId === 60000 && !r.itemIdentity.bound && !r.itemIdentity.expireTime &&
    !r.itemIdentity.equip && !r.itemIdentity.equipSwitch).reduce((n, r) => n + r.amount, 0);
  if (balance !== s.wallet.balance) return closed;
  const machines = {};
  for (const id of GACHA_MACHINES) {
    const m = s.machines?.[id], p = m?.prices, a = m?.admission;
    if (!int(p?.weeklyCount) || ![p.nextDraw, p.tenDraw].every(v => v === null || int(v, 1)) ||
        !Array.isArray(p.tenDrawPrices) || typeof a?.canDraw !== 'boolean' || typeof a.canDrawTen !== 'boolean' ||
        (a.canDraw && !int(p.nextDraw, 1)) || (a.canDrawTen && !int(p.tenDraw, 1))) return closed;
    machines[id] = { available: a.canDraw || a.canDrawTen, prices: { '1': p.nextDraw, '10': p.tenDraw },
      admission: { '1': a.canDraw, '10': a.canDrawTen }, reason: a.reasonCode, tenReason: a.tenReasonCode };
  }
  if (s.admission.service_gacha_draw !== Object.values(machines).some(m => m.available)) return closed;
  return { ...s, machines, inventory, weeklyCount: s.machines.refine.prices.weeklyCount,
    available: true, consistent: true };
}

// pushedRow (PK-N5 1c): the export row's values from the GACHA snapshot Native pushed (service-snapshots.mjs gachaSnapshotRow);
// then this reads no SQL and the readers are the snapshot's too (one source).
export async function readGachaNativeModel(account, { sql, readState, readLive, readModel, decodeHex, pushedRow = null }) {
  const accountId = Number(account?.accountId), charId = Number(account?.characterId);
  if (!int(accountId, 1) || !int(charId, 1)) return null;
  if (pushedRow) {
    const [state, live, model] = await Promise.all([readState(charId), readLive(charId), readModel(charId, true)]);
    return projectGachaNative({ accountId, charId, state, live, model, row: pushedRow });
  }
  try {
    const [state, live, model, out] = await Promise.all([
      readState(charId), readLive(charId), readModel(charId, true),
      sql(`SELECT revision,inventory_generation,ROUND(TIMESTAMPDIFF(MICROSECOND,updated_at,CURRENT_TIMESTAMP(3))/1000),FLOOR(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))),HEX(snapshot_json) FROM persistent_agent_live_gacha WHERE account_id=${accountId} AND char_id=${charId} LIMIT 1;`),
    ]);
    if (!out) return null;
    const [revision, generation, ageMs, nowUnix, hex] = out.split('\t');
    return projectGachaNative({ accountId, charId, state, live, model, row: {
      revision: Number(revision), generation: Number(generation), ageMs: Number(ageMs), nowUnix: Number(nowUnix),
      snapshot: JSON.parse(decodeHex(hex)),
    } });
  } catch { return null; }
}
