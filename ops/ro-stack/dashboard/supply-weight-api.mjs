// G8L-222 supply weight API layer: GET/PUT /api/config per API_SPEC.
// Previews swap in their own transport through mount({ adapter }).
import {stateFetch} from './state-write.mjs';
import {ReasonText} from './reason-text.generated.mjs';
import {requestResponseJson} from './http-read.mjs';

const CODE_MESSAGES = ReasonText.scope('supplyWeight'); // reason-text.json scope supplyWeight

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

async function request(method, body, scope = {}) {
  const {response, data} = await requestResponseJson(stateFetch, '/api/config', {...scope, method, credentials: 'same-origin',
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  if (!response.ok) throw new ConfigApiError(response.status, data);
  return data;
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
    getConfig: (scope) => request('GET', undefined, scope),
    // One commandId per save (the shared command admission, W-ADMIT-a); a settings save is never resent.
    putConfig: ({ expectedRevision, config }, scope) => request('PUT', { expectedRevision, config, commandId: crypto.randomUUID() }, scope),
  };
}
