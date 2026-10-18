// W2 fix21 (整合預演 r4 M1, DECISIONS 2026-10-19「整合預演 r4 的三個 W2 退步」): every reason code the server marks `admission:'refused'`
// (or 'invalid') must reach the page and have a plain-language text there. This scans the production source for those codes, so a
// new refused site cannot be added without a text. Source only: no DB, no network.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
// DASH=<copy of dashboard.mjs>: the mutation runner points the scan at a mutant (the worktree stays untouched)
export const dashboardSource = process.env.DASH ? readFileSync(process.env.DASH, 'utf8').replaceAll('\r\n', '\n') : read('ops/ro-stack/dashboard.mjs');
const cjk = /[一-鿿]/;

// `new HttpError(status, <message expr>, 0, <publicCode>, 'refused'|'invalid')`: the message expression may be a string literal,
// `a || 'LITERAL'`, or an identifier (then it is a dynamic site, covered by `dynamicCodes`).
export function refusedSites() {
  const sites = [];
  const re = /new HttpError\(\s*(\d{3})\s*,\s*([^,]+?)\s*,\s*0\s*,\s*('[^']*'|""|''),\s*'(refused|invalid)'\s*\)/g;
  for (const match of dashboardSource.matchAll(re)) {
    const literals = [...match[2].matchAll(/'([^']*)'/g)].map((m) => m[1]);
    sites.push({ status: Number(match[1]), literals, expression: match[2], publicCode: match[3].slice(1, -1) });
  }
  const itemAdmission = read('ops/ro-stack/item-action-admission.mjs');
  for (const match of itemAdmission.matchAll(/new HttpError\(\s*(\d{3})\s*,\s*'([^']*)'\s*,\s*0\s*,\s*'([^']*)'\s*,\s*(?:options\.resend \? '' : )?'(refused|invalid)'/g))
    sites.push({ status: Number(match[1]), literals: [match[2]], expression: `'${match[2]}'`, publicCode: match[3] });
  // direct JSON bodies: { error: 'X', admission: 'refused' }
  for (const match of dashboardSource.matchAll(/\{\s*error:\s*'([^']+)',\s*admission:\s*'refused'\s*\}/g))
    sites.push({ status: 409, literals: [match[1]], expression: `'${match[1]}'`, publicCode: '' });
  return sites;
}

// The sites whose message is a variable. Each set is read from the source that produces it, not typed here, where it can be.
export function dynamicCodes() {
  const canary = read('ops/ro-stack/persistent-agent/web-canary.mjs');
  const startBlockers = [...canary.matchAll(/blockers\.startFarm = '([A-Za-z_]+)'/g)].map((m) => m[1]);
  const merchant = [...dashboardSource.matchAll(/unavailable\('([A-Z_]+)'\)/g)].map((m) => m[1]);
  const relocation = [...dashboardSource.matchAll(/new HttpError\(409, '(farm_relocation_in_progress)', 0, '', refusal\)/g)].map((m) => m[1]);
  return { startBlockers, merchant, relocation,
    // worldMapSelectionRefusal(): the destination button states
    buttonStates: ['WORLD_MAP_TELEPORT_COOLDOWN', 'LEVEL_TOO_LOW', 'INSUFFICIENT_ZENY', 'PLAYER_STATE_UNAVAILABLE', 'ALREADY_ON_TARGET_MAP', 'FARM_MAP_NOT_ELIGIBLE'],
    // refused with the default reason of a blocked start
    fallbackBlocker: ['invalid_transition'] };
}

// Every code a player can be refused with: [{ code, status }] (ASCII codes only; Chinese sentences are plain text already).
export function refusedCodes() {
  const found = new Map();
  const add = (code, status) => { if (code && !cjk.test(code) && /^[A-Za-z0-9_.:-]+$/.test(code)) found.set(code, Math.max(found.get(code) ?? 0, status)); };
  for (const site of refusedSites()) for (const code of site.literals) add(code, site.status);
  const dynamic = dynamicCodes();
  for (const [group, codes] of Object.entries(dynamic)) for (const code of codes) add(code, group === 'merchant' ? 409 : 409);
  return [...found].map(([code, status]) => ({ code, status }));
}

// Chinese sentences a refused site sends as its message: they reach the page only if publicErrorMessage lets them through.
export function refusedSentences() {
  const out = new Set();
  for (const site of refusedSites()) for (const text of site.literals) if (cjk.test(text)) out.add(text);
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
