import {withStateLoadSignal} from './state-load-context.mjs';

// G8L-211: process-local counts, grouped by SQL operation/table, never by values.
export function queryType(statement) {
  const text = String(statement).replace(/^\s*(?:\/\*[\s\S]*?\*\/\s*)*/, '').trimStart();
  const operation = /^(SELECT|SHOW|DESCRIBE|EXPLAIN|WITH|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|REPLACE)\b/i.exec(text)?.[1]?.toUpperCase() ?? 'OTHER';
  const table = /\b(?:FROM|INTO|UPDATE|TABLE)\s+`?([a-z_][a-z0-9_]*)/i.exec(text)?.[1]?.toLowerCase();
  return `${operation}:${table ?? 'other'}`;
}

export function createQueryCounter() {
  const counts = new Map();
  return {
    count(statement) { const key = queryType(statement); counts.set(key, (counts.get(key) ?? 0) + 1); },
    snapshot: () => Object.fromEntries(counts),
  };
}

export function databaseQueueFull(error) {
  return error?.databaseWriteNotStarted === true || error?.message === 'Queue limit reached.' || error?.message === 'Queue limit reached';
}

// Entry and the character-select equipment read are the two session views a login or reconnect makes.
export function connectionAttemptPath(url, method) {
  if (!url) return false;
  return (method === 'POST' && url.pathname === '/api/account') || (method === 'GET' &&
    (['/api/state-stream', '/api/combat-stream'].includes(url.pathname) ||
      (url.pathname === '/api/session' && ['entry', 'equipment'].includes(url.searchParams.get('view')))));
}

// D5-A: bound connect work before auth SQL; never queue unauthenticated attempts.
export function createSsePreauthAdmission({poolSize = 8, concurrency, warn = console.warn} = {}) {
  const fallback = 2 * poolSize;
  const parsed = Number(concurrency);
  const valid = /^\d+$/.test(String(concurrency)) && Number.isInteger(parsed) && parsed >= 1 && parsed <= 64;
  const limit = valid ? parsed : fallback;
  if (concurrency !== undefined && !valid) warn('G211_SSE_PREAUTH_CONCURRENCY invalid; using 2 * DB poolSize');
  let inFlight = 0;
  return {
    async run(operation) {
      if (inFlight >= limit) throw Object.assign(new Error('SSE_ADMISSION_BUSY'), {code: 'SSE_ADMISSION_BUSY', statusCode: 503});
      inFlight += 1;
      // Track sibling SQL and raw pool waits; an acquisition timeout is not driver completion.
      try { return await withStateLoadSignal(new AbortController().signal, operation); }
      finally { inFlight -= 1; }
    },
  };
}

// One shape for "the pool is at its limit": raised by the pool itself or refused up front by admission.
export const DB_QUEUE_FULL_REPLY = Object.freeze({
  status: 503,
  body: Object.freeze({error: 'DB_QUEUE_FULL', code: 'DB_QUEUE_FULL'}),
  headers: Object.freeze({'retry-after': '1'}),
});

export function queueFullResponse(error, url, method) {
  if (error?.code === 'SSE_ADMISSION_BUSY')
    return {status: 503, body: {error: 'SSE_ADMISSION_BUSY', code: 'SSE_ADMISSION_BUSY'}, headers: {'retry-after': '1'}};
  return databaseQueueFull(error) && (error?.databaseWriteNotStarted === true || connectionAttemptPath(url, method))
    ? DB_QUEUE_FULL_REPLY : null;
}

// G8L-211: one rule for "really local". A loopback socket alone is not enough: the
// reverse-proxy/tunnel connects from 127.0.0.1, so forwarded requests carry proxy headers.
const PROXY_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'forwarded', 'true-client-ip'];
export function directLoopbackRequest(request) {
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket?.remoteAddress)) return false;
  const headers = request.headers ?? {};
  return !Object.keys(headers).some(name => name.startsWith('cf-') || PROXY_HEADERS.includes(name));
}

// G8L-211: the player's address behind a local proxy (rate limits, registration gate). Cloudflare tunnel: cf-connecting-ip,
// trusted only with cf-ray. tw.play relay (Tokyo Caddy over WireGuard to a loopback portproxy): Caddy drops client
// cf-* headers and appends the real peer as the last X-Forwarded-For hop. Any other peer is its own address.
// net-fixes: with the Dashboard listening on the WireGuard address itself, the relay peer is RO_DASHBOARD_RELAY_PEER
// (10.88.0.1; firewall admits only it): trust only its last X-Forwarded-For hop, never cf-* headers.
export function clientAddress(request) {
  const peer = String(request.socket?.remoteAddress ?? 'unknown');
  const headers = request.headers ?? {};
  const relayPeer = String(process.env.RO_DASHBOARD_RELAY_PEER ?? '').trim();
  if (relayPeer && request.socket?.remoteAddress === relayPeer) return String(headers['x-forwarded-for'] ?? '').split(',').pop().trim() || peer;
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer)) return peer;
  const cloudflare = String(headers['cf-connecting-ip'] ?? '').trim();
  if (cloudflare && headers['cf-ray']) return cloudflare;
  return String(headers['x-forwarded-for'] ?? '').split(',').pop().trim() || peer;
}

export function queryCounterResponse(request, counter, localAdmin) {
  if (!directLoopbackRequest(request)) return {status: 404, body: {error: 'not_found'}};
  if (!localAdmin(request)) return {status: 403, body: {error: 'admin_auth_required'}};
  return {status: 200, body: {queries: counter.snapshot()}};
}
