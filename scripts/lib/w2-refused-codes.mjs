// W2 fix21 (整合預演 r4 M1, DECISIONS 2026-10-19「整合預演 r4 的三個 W2 退步」): every reason code the server marks `admission:'refused'`
// (or 'invalid') must reach the page and have a plain-language text there. This scans the production source for those codes, so a
// new refused site cannot be added without a text. Source only: no DB, no network.
// W2 fix22 (review21 M-3, DECISIONS 2026-10-19「review21 的三個 major」): the scan also covers (1) a refusal passed as a variable
// (`new HttpError(…, refusal)`), (2) every 4xx the manual-travel path can throw, because claimManualRefusal marks those refused after
// the fact, (3) the Native stop reasons settleStop passes through, (4) gacha-transaction's own refused sites, (5) the auction request
// validator. A refused site whose message is a variable must be listed in KNOWN_DYNAMIC, so a new one cannot slip in unseen.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
// DASH=<copy of dashboard.mjs>: the mutation runner points the scan at a mutant (the worktree stays untouched)
export const dashboardSource = process.env.DASH ? readFileSync(process.env.DASH, 'utf8').replaceAll('\r\n', '\n') : read('ops/ro-stack/dashboard.mjs');
const cjk = /[一-鿿]/;

// Arguments of every `<head>…)` call in `source`, split at top-level commas (quotes and brackets respected).
export function constructorCalls(source, head = 'new HttpError(') {
  const out = [];
  for (let from = 0; ;) {
    const at = source.indexOf(head, from);
    if (at < 0) break;
    let depth = 1, quote = null, arg = '';
    const args = [];
    for (let i = at + head.length; i < source.length && depth > 0; i++) {
      const ch = source[i];
      if (quote) { arg += ch; if (ch === '\\') arg += source[++i]; else if (ch === quote) quote = null; continue; }
      if (ch === "'" || ch === '"' || ch === '`') { quote = ch; arg += ch; continue; }
      if (ch === '(' || ch === '[' || ch === '{') { depth++; arg += ch; continue; }
      if (ch === ')' || ch === ']' || ch === '}') { depth--; if (depth === 0) break; arg += ch; continue; }
      if (ch === ',' && depth === 1) { args.push(arg.trim()); arg = ''; continue; }
      arg += ch;
    }
    if (arg.trim()) args.push(arg.trim());
    out.push({ line: source.slice(0, at).split('\n').length, args });
    from = at + head.length;
  }
  return out;
}

// The text of one top-level function (`function name(` … the closing brace at column 0).
export function functionSource(name, source = dashboardSource) {
  const start = source.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  if (start < 0) throw new Error(`function ${name} not found in the dashboard source`);
  const end = source.indexOf('\n}\n', start);
  return source.slice(start, end < 0 ? undefined : end + 3);
}

// The manual-travel path: claimManualRefusal marks any 4xx HttpError thrown while a press is prepared or dispatched as refused (when
// nothing was written), so every 4xx these functions can throw is a refusal the player can meet. The first block is the press itself,
// the rest are the functions it awaits that throw HttpError 4xx on their own. A name missing from the source fails the scan.
export const MANUAL_PATH_FUNCTIONS = [
  'queueManualRainbowIntent', 'queueManualRainbowIntentOnce', 'queueManualRainbowIntentPrepared', 'manualTravelReadRefusal',
  'worldMapSelectionRefusal', 'queuePlayerWorldMapTeleport', 'teleportStepCommand', 'manualStopRefusalCode',
  'releaseSettledTownPending', 'ensureIdleFarmSupplyPolicy', 'readFarmMapSupplyPreflight', 'farmSelectionActivation',
  'playerWorldMapAvailability', 'writePersistedRelocation', 'queueArrivedFarmActivation', 'queueOwnershipCommand',
  'readCharacterControllerStatus', 'readGrindTarget', 'loadNativeSupplyPolicy', 'nativeSupplyServicePlan', 'buildCanonicalFarmRules',
];

// Messages that are variables, and where their values come from (dynamicCodes() / refusedSentences() read those sources).
// The key is the constructor's message expression with whitespace collapsed.
export const KNOWN_DYNAMIC = Object.freeze({
  'blocker': 'startBlockers',
  "snapshot.reason || 'MERCHANT_CATALOG_UNAVAILABLE'": 'merchant',
  "reason === 'INSUFFICIENT_ZENY' ? `INSUFFICIENT_ZENY required=${selection.cost} current=${selection.currentZeny}` : reason": 'buttonStates',
  'error.message': 'auction',
  'equipRestriction': 'equipSentences',
  'SUPPLY_TRAVEL_BLOCKED_TEXT': 'publicCode SUPPLY_IN_PROGRESS',
  'executionProfile.reason': 'profileReasons',
  'gate.reason': 'rolloutReasons',
});
const collapse = (text) => text.replace(/\s+/g, ' ').trim();
const isLiteralMarker = (arg) => arg !== undefined && arg !== "''" && arg !== '""';
const dynamicPart = (expression) => collapse(expression).replace(/'[^']*'/g, '').replace(/[\s|?:.&]/g, '').length > 0;

// Every `new HttpError(status, message, 0, publicCode, marker)` whose marker is not the empty string: 'refused', 'invalid', or a variable
// that carries one of them (`refusal`). `literals` are the string literals in the message expression; `dynamic` is set when part of the
// message is a variable.
export function refusedSites() {
  const sites = [];
  for (const call of constructorCalls(dashboardSource)) {
    const [status, expression = '', , publicCode = "''", marker] = call.args;
    if (!isLiteralMarker(marker) || !/^\d{3}$/.test(status)) continue;
    const literals = [...expression.matchAll(/'([^']*)'/g)].map((m) => m[1]);
    sites.push({ line: call.line, status: Number(status), literals, expression: collapse(expression), publicCode: publicCode.slice(1, -1),
      dynamic: dynamicPart(expression), marker: collapse(marker) });
  }
  // 4xx the manual-travel path can throw (marked refused by claimManualRefusal after the fact), marked or not
  for (const name of MANUAL_PATH_FUNCTIONS) {
    for (const call of constructorCalls(functionSource(name))) {
      const [status, expression = ''] = call.args;
      if (!/^4\d\d$/.test(status)) continue;
      const literals = [...expression.matchAll(/'([^']*)'/g)].map((m) => m[1]);
      sites.push({ line: 0, status: Number(status), literals, expression: collapse(expression), publicCode: '', dynamic: dynamicPart(expression),
        marker: `manual path (${name})` });
    }
  }
  const itemAdmission = read('ops/ro-stack/item-action-admission.mjs');
  for (const match of itemAdmission.matchAll(/new HttpError\(\s*(\d{3})\s*,\s*'([^']*)'\s*,\s*0\s*,\s*'([^']*)'\s*,\s*(?:options\.resend \? '' : )?'(refused|invalid)'/g))
    sites.push({ line: 0, status: Number(match[1]), literals: [match[2]], expression: `'${match[2]}'`, publicCode: match[3], dynamic: false, marker: 'item-action-admission' });
  // direct JSON bodies: { error: 'X', admission: 'refused' }
  for (const match of dashboardSource.matchAll(/\{\s*error:\s*'([^']+)',\s*admission:\s*'refused'\s*\}/g))
    sites.push({ line: 0, status: 409, literals: [match[1]], expression: `'${match[1]}'`, publicCode: '', dynamic: false, marker: 'json body' });
  // gacha-transaction.mjs: fail(status, 'CODE', 'refused'|'invalid') throws a coded error with the mark
  for (const match of read('ops/ro-stack/gacha-transaction.mjs').matchAll(/\bfail\(\s*(\d{3})\s*,\s*'([^']+)'\s*,\s*'(?:refused|invalid)'\s*\)/g))
    sites.push({ line: 0, status: Number(match[1]), literals: [match[2]], expression: `'${match[2]}'`, publicCode: '', dynamic: false, marker: 'gacha-transaction' });
  return sites;
}

// Refused sites whose message is a variable and that KNOWN_DYNAMIC does not account for (the scan test requires this to be empty).
export function unaccountedDynamicSites() {
  return refusedSites().filter((site) => site.dynamic && !Object.hasOwn(KNOWN_DYNAMIC, site.expression) && !/^receipt\?\.reasonCode/.test(site.expression) &&
    !/^manualStopRefusalCode\(/.test(site.expression)).map((site) => `${site.marker} :${site.line} ${site.expression}`);
}

// The sites whose message is a variable. Each set is read from the source that produces it, not typed here, where it can be.
export function dynamicCodes() {
  const canary = read('ops/ro-stack/persistent-agent/web-canary.mjs');
  const startBlockers = [...canary.matchAll(/blockers\.startFarm = '([A-Za-z_]+)'/g)].map((m) => m[1]);
  const merchant = [...dashboardSource.matchAll(/unavailable\('([A-Z_]+)'\)/g)].map((m) => m[1]);
  const relocation = [...dashboardSource.matchAll(/new HttpError\(409, '(farm_relocation_in_progress)', 0, '', refusal\)/g)].map((m) => m[1]);
  // settleStop / findDurable: manualStopRefusalCode()'s own list plus its fallback, read from the function
  const stop = functionSource('manualStopRefusalCode');
  const stopReasons = [...[...stop.matchAll(/const known = \[([^\]]*)\]/g)].flatMap((m) => [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1])),
    ...[...stop.matchAll(/: '([A-Z_]+)'/g)].map((m) => m[1])];
  // the auction request validator throws plain Errors with these codes (dashboard.mjs rethrows error.message as a refused 422)
  const auction = [...functionSource('auctionCommandRequest', read('ops/ro-stack/dashboard/auction-contract.mjs').replace(/^export /gm, '')).matchAll(/new Error\('([A-Z_]+)'\)/g)].map((m) => m[1]);
  // buildCanonicalFarmRules() / the rollout gate on a farm start: reasons read from the modules that return them
  const profileReasons = [...read('ops/ro-stack/dashboard/farm-execution-profile.mjs').matchAll(/reason: '([A-Z_]+)'/g)].map((m) => m[1]);
  const rolloutReasons = [...read('ops/ro-stack/persistent-agent/rollout-gate.mjs').matchAll(/reason: '([a-z_]+)'/g)].map((m) => m[1]);
  return { startBlockers, merchant, relocation, stopReasons, auction, profileReasons, rolloutReasons,
    // worldMapSelectionRefusal(): the destination button states
    buttonStates: ['WORLD_MAP_TELEPORT_COOLDOWN', 'LEVEL_TOO_LOW', 'INSUFFICIENT_ZENY', 'PLAYER_STATE_UNAVAILABLE', 'ALREADY_ON_TARGET_MAP', 'FARM_MAP_NOT_ELIGIBLE'],
    // refused with the default reason of a blocked start
    fallbackBlocker: ['invalid_transition'] };
}

// Every code a player can be refused with: [{ code, status }] (ASCII codes only; Chinese sentences are plain text already).
export function refusedCodes() {
  const found = new Map();
  const add = (code, status, viaPublicCode = false) => {
    if (!code || cjk.test(code) || !/^[A-Za-z0-9_.:-]+$/.test(code)) return;
    const before = found.get(code);
    found.set(code, { status: Math.max(before?.status ?? 0, status), viaPublicCode: before ? before.viaPublicCode && viaPublicCode : viaPublicCode });
  };
  for (const site of refusedSites()) {
    for (const code of site.literals) add(code, site.status);
    // a site with a public code (INVENTORY_INDEX_UNAVAILABLE, SUPPLY_IN_PROGRESS) reaches the page by that code, not by its message
    add(site.publicCode, site.status, true);
  }
  for (const [, codes] of Object.entries(dynamicCodes())) for (const code of codes) add(code, 409);
  return [...found].map(([code, { status, viaPublicCode }]) => ({ code, status, viaPublicCode }));
}

// Chinese sentences a refused site sends as its message: they reach the page only if publicErrorMessage lets them through.
export function refusedSentences() {
  const out = new Set();
  for (const site of refusedSites()) for (const text of site.literals) if (cjk.test(text)) out.add(text);
  // a variable message that is a Chinese sentence: equipmentRestriction()'s returns (the supply guard's sentence has the public code SUPPLY_IN_PROGRESS)
  for (const match of functionSource('equipmentRestriction').matchAll(/return '([^']*)'/g)) if (cjk.test(match[1])) out.add(match[1]);
  return [...out];
}

// The production edge: what the browser would receive in body.code / body.error for an HttpError (same seams as test-g211-refusal-reason-code).
export function edgeBody(HttpError, codedErrorBody) {
  const section = (start, end) => { const a = dashboardSource.indexOf(start), b = dashboardSource.indexOf(end, a); if (a < 0 || b <= a) throw new Error(`seam ${start}`); return dashboardSource.slice(a, b); };
  const publicErrorMessage = runInNewContext(`${section('function publicErrorMessage(error) {', 'const requestBodyCache')};publicErrorMessage`, { Error });
  const refusal = runInNewContext(`${section('const PLAYER_REFUSAL_CODES', '// END PLAYER_REFUSAL_CODES')};playerRefusalCode`, { Set, String });
  const body = (error, status) => ({ ...refusal(error, status), ...codedErrorBody(error, status, HttpError, publicErrorMessage) });
  return { body, publicErrorMessage };
}
