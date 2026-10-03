import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {cardSynthesisSnapshot, parsePools} from '../dashboard/card-synthesis-contract.mjs';
// Byte copy of Native conf/card_synthesis_pools.json (provenance in card-synthesis-pools.provenance.json).
const POOLS_URL = new URL('../dashboard/card-synthesis-pools.json', import.meta.url);
let cached;
export function loadCardSynthesisCatalog(read = () => fs.readFileSync(fileURLToPath(POOLS_URL), 'utf8')) {
  if (cached !== undefined) return cached;
  try { cached = parsePools(JSON.parse(read().replace(/^\uFEFF/, ''))); } catch { cached = null; }
  return cached;
}
export async function readCardSynthesisSnapshot(account, {readState, readLive, readModel, maxAgeMs, catalog = loadCardSynthesisCatalog()}) {
  const charId = Number(account?.characterId), accountId = Number(account?.accountId);
  if (!Number.isSafeInteger(charId) || charId <= 0 || !Number.isSafeInteger(accountId) || accountId <= 0)
    return {charId, accountId, consistent: false, available: false, reason: 'CARD_SYNTHESIS_CHARACTER_UNAVAILABLE'};
  const [state, live, model] = await Promise.all([readState(charId), readLive(charId), readModel(charId)]);
  return cardSynthesisSnapshot({charId, accountId, state, live, model, catalog, maxAgeMs});
}

