// W2 fix21 (整合預演 r4 M1, DECISIONS 2026-10-19「整合預演 r4 的三個 W2 退步」): every reason code the server marks `admission:'refused'`
// (or 'invalid') must reach the page and have a plain-language text there. This scans the production source for those codes, so a
// new refused site cannot be added without a text. Source only: no DB, no network.
// W2 fix22 (review21 M-3, DECISIONS 2026-10-19「review21 的三個 major」): the scan also covers (1) a refusal passed as a variable
// (`new HttpError(…, refusal)`), (2) every 4xx the manual-travel path can throw, because claimManualRefusal marks those refused after
// the fact, (3) the Native stop reasons settleStop passes through, (4) gacha-transaction's own refused sites, (5) the auction request
// validator. A refused site whose message is a variable must be listed in KNOWN_DYNAMIC, so a new one cannot slip in unseen.
// W2 fix23 (review22 M-2): gacha-transaction is read with the same bracket-balanced call parser (a variable code is a dynamic site, not a
// skipped one), item-action-admission's attribute mark (`error.admission = 'refused'`) is resolved to the HttpError assigned to that
// variable (no such declaration = an unaccounted site), and every `admission: 'refused'` JSON body of the dashboard is read whatever its
// error is.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { PORTABLE_MOVED } from '../../ops/ro-stack/persistent-agent/portable-window.mjs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
// the mutation runner / self-test points the scan at a mutant copy of one source (the worktree stays untouched)
const readSource = (path, env) => process.env[env] ? readFileSync(process.env[env], 'utf8').replaceAll('\r\n', '\n') : read(path);
const withoutComments = (text) => text.split('\n').map((line) => line.replace(/(^|\s)\/\/.*$/, '$1')).join('\n');
// DASH=<copy of dashboard.mjs>: the mutation runner points the scan at a mutant (the worktree stays untouched)
export const dashboardSource = process.env.DASH ? readFileSync(process.env.DASH, 'utf8').replaceAll('\r\n', '\n') : read('ops/ro-stack/dashboard.mjs') + '\n' + read('ops/ro-stack/player-settings.mjs') + '\n' + read('ops/ro-stack/state-route.mjs') + '\n' + read('ops/ro-stack/persistent-agent/player-world-map-projection.mjs');
const cjk = /[一-鿿]/;
const gachaSource = () => readSource('ops/ro-stack/gacha-transaction.mjs', 'GACHA_SRC');
const itemActionSource = () => readSource('ops/ro-stack/item-action-admission.mjs', 'ITEM_ACTION_SRC');
export const commandAdmissionSource = () => readSource('ops/ro-stack/command-admission.mjs', 'COMMAND_ADMISSION_SRC');

// Arguments of every `<head>…)` call in `source`, split at top-level commas (quotes and brackets respected).
export function constructorCalls(source, head = 'new HttpError(') {
  const out = [];
  for (let from = 0; ;) {
    const at = source.indexOf(head, from);
    if (at < 0) break;
    if (/[\w$.]/.test(source[at - 1] ?? '')) { from = at + head.length; continue; } // `prefail(` / `x.fail(` are not this call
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
  'ensureIdleFarmSupplyPolicy', 'readFarmMapSupplyPreflight', 'farmSelectionActivation',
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
  "capability.rolloutReason ?? 'rollout_disabled'": 'rolloutReasons',
  // gacha-transaction.mjs admitGachaIntent(): the entry's reason (gacha-media readGachaEntry) and the Native quote's reason
  "entry.reason || 'GACHA_NATIVE_CONTRACT_PENDING'": 'gachaEntryReasons',
  "(count === 10 ? quote?.tenReason : quote?.reason) || 'GACHA_NATIVE_CONTRACT_PENDING'": 'gachaNativeReasons',
});
// The reason codes Native puts in a gacha machine quote (persistent_agent_live_gacha snapshot machines.<id>.admission.reasonCode /
// tenReasonCode; gacha-read-model.mjs passes them through untouched), so this repository cannot enumerate them. The ones it has met are listed
// here with where they appear; a code Native adds that is not here reaches the page anyway (the 'GACHA_' prefix) with the generic sentence.
//   GACHA_COSTUME_LOCKED, GACHA_INSUFFICIENT_CURRENCY: scripts/test-gacha-transaction.mjs:508-535; GACHA_COINS_REQUIRED: scripts/test-w2-fix15-reject-marks.mjs:360;
//   GACHA_POLICY_PENDING: the REJECTED receipt reason (scripts/test-gacha-transaction.mjs:92), shown through the same table.
export const NATIVE_GACHA_REASONS = Object.freeze(['GACHA_COSTUME_LOCKED', 'GACHA_INSUFFICIENT_CURRENCY', 'GACHA_COINS_REQUIRED', 'GACHA_POLICY_PENDING']);
const collapse = (text) => text.replace(/\s+/g, ' ').trim();
// Codes dashboard.mjs imports by name: a site that names one is read as the code itself.
const NAMED_CODES = Object.freeze({ PORTABLE_MOVED });
const named = (args) => args.map((arg) => (Object.hasOwn(NAMED_CODES, arg.trim()) ? `'${NAMED_CODES[arg.trim()]}'` : arg));
const isLiteralMarker = (arg) => arg !== undefined && arg !== "''" && arg !== '""';
const dynamicPart = (expression) => collapse(expression).replace(/'[^']*'/g, '').replace(/[\s|?:.&]/g, '').length > 0;

// Every `new HttpError(status, message, 0, publicCode, marker)` whose marker is not the empty string: 'refused', 'invalid', or a variable
// that carries one of them (`refusal`). `literals` are the string literals in the message expression; `dynamic` is set when part of the
// message is a variable.
export function refusedSites() {
  const sites = [];
  for (const call of constructorCalls(dashboardSource)) {
    const [status, expression = '', , publicCode = "''", marker] = named(call.args);
    if (!isLiteralMarker(marker) || !/^\d{3}$/.test(status)) continue;
    const literals = [...expression.matchAll(/'([^']*)'/g)].map((m) => m[1]);
    sites.push({ line: call.line, status: Number(status), literals, expression: collapse(expression), publicCode: publicCode.slice(1, -1),
      dynamic: dynamicPart(expression), marker: collapse(marker) });
  }
  // 4xx the manual-travel path can throw (marked refused by claimManualRefusal after the fact), marked or not
  for (const name of MANUAL_PATH_FUNCTIONS) {
    for (const call of constructorCalls(functionSource(name))) {
      const [status, expression = '', , publicCode = "''"] = named(call.args);
      if (!/^4\d\d$/.test(status)) continue;
      const literals = [...expression.matchAll(/'([^']*)'/g)].map((m) => m[1]);
      sites.push({ line: 0, status: Number(status), literals, expression: collapse(expression), publicCode: publicCode.slice(1, -1), dynamic: dynamicPart(expression),
        marker: `manual path (${name})` });
    }
  }
  sites.push(...itemActionSites(), ...jsonBodySites(), ...gachaSites(), ...commandAdmissionSites());
  return sites;
}

const siteOf = (call, marker, { codeAt = 1, publicAt = 3 } = {}) => {
  const expression = call.args[codeAt] ?? '';
  const literals = [...expression.matchAll(/'([^']*)'/g)].map((m) => m[1]);
  return { line: call.line, status: Number(call.args[0]), literals, expression: collapse(expression), publicCode: (call.args[publicAt] ?? "''").slice(1, -1),
    dynamic: dynamicPart(expression), marker };
};
const unresolved = (marker, what) => ({ line: 0, status: 409, literals: [], expression: what, publicCode: '', dynamic: true, marker });

// gacha-transaction.mjs: fail(status, message, 'refused'|'invalid') throws a coded error with the mark. The message may be a variable
// (the entry's / the Native quote's reason): then it is a dynamic site that KNOWN_DYNAMIC has to account for.
function gachaSites() {
  const source = withoutComments(gachaSource());
  return [...constructorCalls(source, 'fail(')
    .filter((call) => /^\d{3}$/.test(call.args[0]) && isLiteralMarker(call.args[2]))
    .map((call) => siteOf(call, 'gacha-transaction', { publicAt: 99 })), ...strayMarkSites(source, 'gacha-transaction')];
}

// command-admission's refuse(status, code, mark) is wired to HttpError(status, code, 0, code, mark).
function commandAdmissionSites() {
  const source = withoutComments(commandAdmissionSource());
  return [...constructorCalls(source, 'refuse(')
    .filter(call => /^\d{3}$/.test(call.args[0]) && isLiteralMarker(call.args[2]))
    .map(call => siteOf(call, 'command-admission', { publicAt: 1 })), ...strayMarkSites(source, 'command-admission')];
}

// item-action-admission.mjs: a constructor with a mark, or an attribute mark (`full.admission = 'refused'`) that belongs to the HttpError
// declared into that variable (the nearest earlier `const NAME = new HttpError(`); an assignment without such a declaration is unresolved.
function itemActionSites() {
  const source = withoutComments(itemActionSource());
  const sites = constructorCalls(source).filter((call) => /^\d{3}$/.test(call.args[0]) && isLiteralMarker(call.args[4])).map((call) => siteOf(call, 'item-action-admission'));
  for (const match of source.matchAll(/\b(\w+)\.admission\s*=\s*'(?:refused|invalid)'/g)) {
    const before = source.slice(0, match.index);
    const declared = [...before.matchAll(new RegExp('(?:const|let|var)\\s+' + match[1] + '\\s*=\\s*new HttpError\\(', 'g'))].pop();
    const call = declared ? constructorCalls(before.slice(declared.index))[0] : null;
    sites.push(call ? siteOf({ ...call, line: 0 }, 'item-action-admission') : unresolved('item-action-admission', `${match[1]}.admission = (no HttpError declared into ${match[1]})`));
  }
  sites.push(...strayMarkSites(source, 'item-action-admission'));
  return sites;
}

// The top-level `error:` value of the object literal that contains `index` ('' when that object has none).
function errorOfEnclosingObject(source, index) {
  let start = -1;
  for (let i = index - 1, depth = 0; i >= 0; i--) {
    if (source[i] === '}') depth++;
    else if (source[i] === '{' && depth-- === 0) { start = i; break; }
  }
  if (start < 0) return '';
  let depth = 0, quote = null, value = null, text = '';
  for (let i = start + 1; i < source.length; i++) {
    const ch = source[i];
    if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') { depth++; continue; }
    if (depth === 0 && value === null && /^error\s*:/.test(source.slice(i, i + 12)) && /[\s,{]/.test(source[i - 1])) { value = i + source.slice(i).indexOf(':') + 1; continue; }
    if (ch === ')' || ch === ']' || ch === '}') { if (depth-- === 0) { if (value !== null) text = source.slice(value, i); break; } continue; }
    if (ch === ',' && depth === 0 && value !== null) { text = source.slice(value, i); break; }
  }
  return text.trim();
}

// A mark token ('refused' / 'invalid') in gacha-transaction / item-action-admission that none of the recognised forms accounts for becomes an
// unresolved site (review23 m-1): `fail(…)`, `new HttpError(…)`, a plain `x.admission = 'refused'`, and refuse()/stampAdmission() (which only
// stamp an error some other scanned site made). `Object.assign(…, { admission: 'refused' })`, a ternary mark and the like are not on the list.
function strayMarkSites(source, marker) {
  const out = [];
  for (const match of source.matchAll(/'(?:refused|invalid)'/g)) {
    const statement = source.slice(source.lastIndexOf(';', match.index) + 1, match.index);
    const accounted = /(?:^|[^\w$.])fail\(/.test(statement) || /new HttpError\(/.test(statement) || /\.admission\s*=\s*$/.test(statement) ||
      /\b(?:refuse|stampAdmission)\(/.test(statement);
    if (!accounted) out.push(unresolved(marker, `unrecognised mark ${collapse(statement.slice(-80))}${match[0]}`));
  }
  return out;
}

// dashboard.mjs: every `admission: 'refused'` JSON body, with the `error:` of the same object (a literal, or a variable = unaccounted); and an
// `x.admission = 'refused'` assignment other than the ones claimManualRefusal makes (that function is the manual-travel class above).
function jsonBodySites() {
  const source = withoutComments(dashboardSource), sites = [];
  for (const match of source.matchAll(/admission:\s*'(?:refused|invalid)'/g)) {
    // the `error:` of the SAME object literal (before or after the mark), never the nearest one of a neighbouring object
    const expression = errorOfEnclosingObject(source, match.index);
    const literals = [...expression.matchAll(/'([^']*)'/g)].map((m) => m[1]);
    sites.push(!literals.length ? unresolved('json body', `json body without a literal error: ${expression || '(none)'}`)
      : { line: 0, status: 409, literals, expression: collapse(expression), publicCode: '', dynamic: false, marker: 'json body' });
  }
  const claim = functionSource('claimManualRefusal', source);
  const claimAt = source.indexOf(claim);
  for (const match of source.matchAll(/\b(\w+)\.admission\s*=\s*'(?:refused|invalid)'/g))
    if (!(match.index >= claimAt && match.index < claimAt + claim.length)) sites.push(unresolved('dashboard attribute mark', `${match[0]} outside claimManualRefusal`));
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
  // settleStop / findDurable: manualStopRefusalCode()'s own list plus its fallback, read from the function
  const stop = functionSource('manualStopRefusalCode');
  const stopReasons = [...[...stop.matchAll(/const known = \[([^\]]*)\]/g)].flatMap((m) => [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1])),
    ...[...stop.matchAll(/: '([A-Z_]+)'/g)].map((m) => m[1])];
  // the auction request validator throws plain Errors with these codes (dashboard.mjs rethrows error.message as a refused 422)
  const auction = [...functionSource('auctionCommandRequest', read('ops/ro-stack/dashboard/auction-contract.mjs').replace(/^export /gm, '')).matchAll(/new Error\('([A-Z_]+)'\)/g)].map((m) => m[1]);
  // buildCanonicalFarmRules() / the rollout gate on a farm start: reasons read from the modules that return them
  const profileReasons = [...read('ops/ro-stack/dashboard/farm-execution-profile.mjs').matchAll(/reason: '([A-Z_]+)'/g)].map((m) => m[1]);
  const rolloutReasons = [...read('ops/ro-stack/persistent-agent/rollout-gate.mjs').matchAll(/reason: '([a-z_]+)'/g)].map((m) => m[1]);
  // gacha: the entry's reason is every GACHA_ literal readGachaEntry() returns; the Native quote's reasons are NATIVE_GACHA_REASONS
  const gachaEntryReasons = [...functionSource('readGachaEntry', read('ops/ro-stack/gacha-media.mjs').replace(/^export /gm, '')).matchAll(/'(GACHA_[A-Z_]+)'/g)].map((m) => m[1]);
  return { startBlockers, merchant, stopReasons, auction, profileReasons, rolloutReasons, gachaEntryReasons, gachaNativeReasons: [...NATIVE_GACHA_REASONS],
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
    // W-HUNT-a: one entry per code AND status (PLAYER_STATE_UNAVAILABLE is a 409 button state and a 503 admission refusal): each
    // status of a code must reach the page on its own; merging them invented a "503 without public code" no site has.
    const key = `${code}|${status}`, before = found.get(key);
    found.set(key, { code, status, viaPublicCode: before ? before.viaPublicCode && viaPublicCode : viaPublicCode });
  };
  for (const site of refusedSites()) {
    for (const code of site.literals) add(code, site.status, code === site.publicCode); // message == public code: it reaches the page by the code
    // a site with a public code (INVENTORY_INDEX_UNAVAILABLE, SUPPLY_IN_PROGRESS) reaches the page by that code, not by its message
    add(site.publicCode, site.status, true);
  }
  for (const [, codes] of Object.entries(dynamicCodes())) for (const code of codes) add(code, 409);
  return [...found.values()].map(({ code, status, viaPublicCode }) => ({ code, status, viaPublicCode }));
}

// Chinese sentences a refused site sends as its message: they reach the page only if publicErrorMessage lets them through.
export function refusedSentences() {
  const out = new Set();
  // a site with a public code reaches the page by that code (the page has the sentence for it), not by its message text
  for (const site of refusedSites()) if (!site.publicCode) for (const text of site.literals) if (cjk.test(text)) out.add(text);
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
