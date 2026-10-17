// G8L-211: Admin authority never comes from the Host header. Exactly two ways in:
// (a) a direct loopback socket (no cf-*/proxy headers) presenting RO_LOCAL_ADMIN_TOKEN;
// (b) a Cloudflare Access application JWT (Cf-Access-Jwt-Assertion) verified here:
//     RS256 signature against the team's public keys, iss, aud and exp.
// The tunnel connects from 127.0.0.1, so a loopback socket alone is never authority.
// Host still routes the Admin surface (redirect, UI link) but grants nothing; the local
// token in (a) also needs a localhost Host, checked first (refuses only, never grants).
// Tool routes (isAdminToolRoute) take only (a).
import { createPublicKey, verify as verifySignature } from 'node:crypto';
import { directLoopbackRequest } from './dashboard-query-monitor.mjs';

export const ACCESS_JWT_HEADER = 'cf-access-jwt-assertion';
export const ACCESS_EDGE = 'CLOUDFLARE_ACCESS_EDGE';
export const LOCAL_ADMIN_TOKEN = 'LOCAL_ADMIN_TOKEN';
const TEAM_DOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/;
const AUD_TAG = /^[0-9a-f]{64}$/;
const MAX_AUDIENCES = 4;

// Deploy settings: RO_CF_ACCESS_TEAM_DOMAIN (<team>.cloudflareaccess.com) and
// RO_CF_ACCESS_AUD (the Admin Access application's AUD tag, comma-separated if
// several). Missing or malformed values disable path (b): fail closed, never open.
export function cloudflareAccessConfig(env = process.env) {
  const team = String(env.RO_CF_ACCESS_TEAM_DOMAIN ?? '').trim().toLowerCase()
    .replace(/^https:\/\//, '').replace(/\/$/, '');
  const audiences = String(env.RO_CF_ACCESS_AUD ?? '').split(',')
    .map(value => value.trim().toLowerCase()).filter(Boolean);
  if (!TEAM_DOMAIN.test(team)) return { enabled: false, reason: 'team_domain_missing_or_invalid' };
  if (!audiences.length || audiences.length > MAX_AUDIENCES || !audiences.every(aud => AUD_TAG.test(aud)))
    return { enabled: false, reason: 'aud_missing_or_invalid' };
  return { enabled: true, issuer: `https://${team}`, certsUrl: `https://${team}/cdn-cgi/access/certs`,
    audiences: Object.freeze(audiences) };
}

// Public keys are fetched lazily and shared by every request: steady state is 0
// network calls per request. A refetch happens only when the cache is older than
// refreshAfterMs (in the background: a cached kid never waits on it) or a token
// names an unknown kid (that request waits), single-flight and never more than
// once per minFetchIntervalMs. A failed refetch keeps the last good keys until
// maxStaleMs; after that every token is rejected until a fetch succeeds. If the
// first fetch after start fails, Access logins are refused until the next attempt
// (at most minFetchIntervalMs later): fail closed.
export function createAccessKeyCache({ certsUrl, fetchImpl = globalThis.fetch, clock = Date.now,
  maxKeys = 16, maxBytes = 65_536, refreshAfterMs = 3_600_000, minFetchIntervalMs = 60_000,
  maxStaleMs = 86_400_000, timeoutMs = 5_000 }) {
  let keys = new Map(), fetchedAt = null, lastAttempt = null, inflight = null;
  const counters = { fetches: 0, failures: 0, rejectedKeys: 0 };
  async function load() {
    counters.fetches++;
    const response = await fetchImpl(certsUrl, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'application/json' } });
    if (!response.ok || !response.body) throw new Error('access_certs_http');
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { await reader.cancel().catch(() => {}); throw new Error('access_certs_too_large'); }
      chunks.push(value);
    }
    const list = JSON.parse(Buffer.concat(chunks).toString('utf8'))?.keys;
    if (!Array.isArray(list)) throw new Error('access_certs_shape');
    const next = new Map();
    for (const jwk of list) {
      if (next.size >= maxKeys) { counters.rejectedKeys++; continue; }
      if (jwk?.kty !== 'RSA' || typeof jwk.kid !== 'string' || !jwk.kid || jwk.kid.length > 128 ||
          (jwk.alg !== undefined && jwk.alg !== 'RS256') || (jwk.use !== undefined && jwk.use !== 'sig')) {
        counters.rejectedKeys++; continue;
      }
      try { next.set(jwk.kid, createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' })); }
      catch { counters.rejectedKeys++; }
    }
    if (!next.size) throw new Error('access_certs_empty');
    keys = next;
    fetchedAt = clock();
  }
  function refresh() {
    if (inflight) return inflight;
    if (lastAttempt !== null && clock() - lastAttempt < minFetchIntervalMs) return null;
    lastAttempt = clock();
    inflight = load().catch(() => { counters.failures++; }).finally(() => { inflight = null; });
    return inflight;
  }
  return {
    async key(kid) {
      const usable = () => fetchedAt !== null && clock() - fetchedAt < maxStaleMs;
      if (usable() && keys.has(kid)) {
        if (clock() - fetchedAt >= refreshAfterMs) refresh();
        return keys.get(kid);
      }
      await refresh();
      return usable() ? keys.get(kid) ?? null : null;
    },
    stats: () => ({ ...counters, keys: keys.size, fetchedAt }),
  };
}

const decodeJson = part => {
  try { return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')); } catch { return null; }
};
const BASE64URL = /^[A-Za-z0-9_-]+$/;

// Claims are checked before any key lookup, so garbage tokens never trigger a
// cert fetch; nothing is trusted until the signature verifies.
export function createAccessJwtVerifier({ issuer, audiences, keys, clock = Date.now,
  maxTokenBytes = 8_192, leewaySeconds = 60 }) {
  return async function verifyAccessJwt(token) {
    const reject = reason => ({ ok: false, reason });
    if (typeof token !== 'string' || !token || token.length > maxTokenBytes) return reject('malformed');
    const parts = token.split('.');
    if (parts.length !== 3 || !parts.every(part => BASE64URL.test(part))) return reject('malformed');
    const header = decodeJson(parts[0]), claims = decodeJson(parts[1]);
    if (!header || !claims || typeof claims !== 'object') return reject('malformed');
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return reject('algorithm');
    if (claims.iss !== issuer) return reject('issuer');
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.some(value => typeof value === 'string' && audiences.includes(value.toLowerCase())))
      return reject('audience');
    const now = clock() / 1000;
    if (typeof claims.exp !== 'number' || !(claims.exp > now)) return reject('expired');
    for (const name of ['nbf', 'iat'])
      if (claims[name] !== undefined && (typeof claims[name] !== 'number' || claims[name] > now + leewaySeconds))
        return reject('not_yet_valid');
    const key = await keys.key(header.kid);
    if (!key) return reject('unknown_key');
    let valid = false;
    try {
      valid = verifySignature('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`),
        key, Buffer.from(parts[2], 'base64url'));
    } catch { valid = false; }
    return valid ? { ok: true, claims } : reject('signature');
  };
}

export function createCloudflareAccessVerifier({ env = process.env, fetchImpl, clock } = {}) {
  const config = cloudflareAccessConfig(env);
  if (!config.enabled) return { enabled: false, reason: config.reason, verify: null, stats: () => null };
  const keys = createAccessKeyCache({ certsUrl: config.certsUrl, fetchImpl, clock });
  return { enabled: true, reason: null, stats: keys.stats,
    verify: createAccessJwtVerifier({ issuer: config.issuer, audiences: config.audiences, keys, clock }) };
}

// Tool routes (testtool design v3 §2.0-2): test fixtures (GM, M1, CR supply), test
// identities and fixture navigation. They act on test characters for scripts, never
// for a person in a browser, so they take only a direct loopback socket with
// RO_LOCAL_ADMIN_TOKEN and never an Access JWT. Human routes (recovery, rescue,
// support session, roster, /admin pages) take either way in.
const TOOL_ROUTE = /^\/api\/admin\/(?:test-fixture|test-identity)(?:\/|$)|^\/api\/admin\/characters\/[^/]+\/agent\/fixture-navigation\/?$/i;
// Admin paths are classified after normalization (percent-decoding, lower case), the way
// the /i route regexes behind the entry match them: /api/ADMIN/... meets the same gate.
// The raw path is tested too, so normalization only ever adds matches, never removes one.
function adminPathForms(pathname) {
  const raw = String(pathname ?? '');
  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch { /* undecodable: the raw form only */ }
  return decoded === raw ? [raw.toLowerCase()] : [raw.toLowerCase(), decoded.toLowerCase()];
}
const ADMIN_API = /^\/api\/admin(?:\/|$)/;
export const isAdminApiPath = pathname => adminPathForms(pathname).some(path => ADMIN_API.test(path));
export const isAdminToolRoute = pathname => adminPathForms(pathname).some(path => TOOL_ROUTE.test(path));
// "Really local": a direct loopback socket whose Host also names this machine. The
// Host check only ever refuses (a DNS-rebound browser page reaches 127.0.0.1 with
// its own Host); it never grants anything.
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
export function directLocalRequest(request) {
  return directLoopbackRequest(request) && LOCAL_HOST.test(String(request.headers?.host ?? ''));
}

// resolve() runs once per request at the HTTP entry (only does work when the
// Access assertion header is present); identity() is the synchronous answer every
// admin gate reads, tool() the stricter one for tool routes. One request records at
// most one local-token failure.
export function createAdminAuth({ verify = null, tokenGate, clientAddress, localActor, localToken }) {
  const resolved = new WeakMap();
  function identity(request) {
    if (!request || typeof request !== 'object') return null;
    if (resolved.has(request)) return resolved.get(request);
    let found = null;
    // Host before the token gate (review residual R2): a DNS-rebound page reaching 127.0.0.1
    // with its own Host gets no identity and never counts a failure against the local lockout.
    if (directLocalRequest(request)) {
      const actor = localActor();
      const supplied = String(request.headers?.['x-ro-local-admin-token'] ?? '');
      if (actor && supplied && tokenGate.allow(clientAddress(request), supplied, localToken()))
        found = Object.freeze({ actorAdminId: actor, authMethod: LOCAL_ADMIN_TOKEN });
    }
    resolved.set(request, found);
    return found;
  }
  return {
    async resolve(request) {
      const assertion = request?.headers?.[ACCESS_JWT_HEADER];
      if (assertion === undefined) return null;
      const result = verify ? await verify(String(assertion)) : { ok: false, reason: 'access_jwt_disabled' };
      const found = result.ok ? Object.freeze({ actorAdminId: ACCESS_EDGE, authMethod: ACCESS_EDGE }) : null;
      resolved.set(request, found);
      return found;
    },
    identity,
    tool(request) {
      const found = identity(request);
      return found?.authMethod === LOCAL_ADMIN_TOKEN && directLocalRequest(request) ? found : null;
    },
  };
}

// Fixture routes act only on is_test characters (150069 and every real player: 403).
// One primary-key lookup per admin fixture request; never on a player hot path.
export function createFixtureTargetGuard({ sql }) {
  return async function isTestCharacter(charId, accountId = null) {
    const id = Number(charId);
    if (!Number.isSafeInteger(id) || id <= 0) return false;
    const row = await sql(`SELECT c.account_id,COALESCE(f.is_test,0) FROM \`char\` c
      LEFT JOIN web_account_flags f ON f.account_id=c.account_id
      WHERE c.char_id=${id} LIMIT 1;`);
    const [account, flag] = String(row ?? '').trim().split('\t');
    return Number(account) > 0 && (accountId === null || Number(account) === Number(accountId)) &&
      Number(flag) === 1;
  };
}
