// Report-only login / AFK smoke of the single-item deploy (G8L-216). Runs only through the
// separate `smoke` command: it never blocks a deploy and never triggers a rollback.
// The account comes from the existing TEST_PLAYER secrets file; the expected character is the
// fixed GM test character DEPLOY_SMOKE_CHAR_ID (default 150111). Account values are masked.
import fs from 'node:fs';
import { fail, redact, addSecret } from './source.mjs';

export const TEST_PLAYER_ENV = 'C:/Users/Administrator/.ro-secrets/test-player.env';
export const TEST_PLAYER_KEYS = Object.freeze({ user: 'RO_TEST_PLAYER_USERNAME', password: 'RO_TEST_PLAYER_PASSWORD' });
export const SMOKE_CHAR_ID = (env = process.env) => Number(env.DEPLOY_SMOKE_CHAR_ID || 150111);

export function readTestPlayer(file = TEST_PLAYER_ENV) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { throw fail('TEST_PLAYER_ENV_UNREADABLE'); }
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  const user = env[TEST_PLAYER_KEYS.user], password = env[TEST_PLAYER_KEYS.password];
  if (!user || !password) throw fail('TEST_PLAYER_CREDENTIALS_MISSING');
  addSecret(user); addSecret(password);
  return { user, password };
}

// Login, session readback (expected character), AFK state; AFK started here is stopped again in
// finally. An ownership conflict is a finding of the report, not an error of the deploy.
export async function smoke({ origin, secretsFile = TEST_PLAYER_ENV, charId = SMOKE_CHAR_ID(), fetchImpl = fetch, timeoutMs = 15000,
  afkWaitMs = 60000, pollMs = 1000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let u;
  try { u = new URL(origin); } catch { throw fail('SMOKE_ORIGIN_REJECTED'); }
  if (u.username || u.password || !(u.protocol === 'https:' || (u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname)))) throw fail('SMOKE_ORIGIN_REJECTED');
  const { user, password } = readTestPlayer(secretsFile ?? TEST_PLAYER_ENV);
  const call = async (method, p, { body, cookie } = {}) => {
    const r = await fetchImpl(u.origin + p, { method, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let json = null;
    try { json = await r.json(); } catch { /* non-JSON body */ }
    return { status: r.status, json, setCookie: r.headers.get('set-cookie') ?? '' };
  };
  const result = { report_only: true, blocks_deploy: false, account: '[MASKED]', expected_char_id: charId, login: { status: 'FAIL' }, afk_loop: { status: 'FAIL' } };
  let cookie = null, started = false;
  const state = () => call('GET', '/api/state?view=entry', { cookie });
  const running = (s) => s.status === 200 && s.json?.automation?.running === true;
  const automation = async (action) => {
    let r = await call('POST', '/api/automation', { body: { action }, cookie });
    if (r.json?.error === 'stale_revision') { await state(); r = await call('POST', '/api/automation', { body: { action }, cookie }); }
    return { http: r.status, error: r.json?.error ?? null, ok: r.status === 200 || r.status === 202 };
  };
  const waitFor = async (want) => {
    for (const end = performance.now() + afkWaitMs; ;) {
      const s = await state();
      if ((s.status === 200 && running(s) === want) || performance.now() >= end) return s;
      await sleep(pollMs);
    }
  };
  try {
    const login = await call('POST', '/api/account', { body: { username: user, password } });
    cookie = login.setCookie.match(/(?:^|[,;]\s*)(ro_session=[^;,\s]+)/)?.[1] ?? null;
    if (login.status !== 200 || !cookie || login.json?.registered) { result.login = { status: 'FAIL', http: login.status, error: login.json?.registered ? 'UNEXPECTED_REGISTRATION' : String(login.json?.error ?? 'NO_SESSION') }; return result; }
    const session = await call('GET', '/api/session?view=entry', { cookie }), got = session.json?.account?.characterId ?? null;
    result.login = { status: session.status === 200 && Number(got) === charId ? 'PASS' : 'FAIL', http: session.status, char_id: got, char_matches: Number(got) === charId };
    if (session.status !== 200) return result;
    const before = await state();
    if (before.status !== 200) { result.afk_loop = { status: 'FAIL', http: before.status, error: 'STATE_UNREADABLE' }; return result; }
    let s = before;
    if (!running(before)) {
      // Marked before the request: a start that times out may still have taken effect.
      started = true;
      const r = await automation('start');
      result.afk_start = r;
      // A definite refusal (HTTP status received) changed nothing, so there is nothing to stop.
      if (!r.ok) started = false;
      if (r.http === 409 || r.error === 'ownership_conflict') { result.afk_loop = { status: 'FINDING', finding: 'OWNERSHIP_CONFLICT', note: 'test account needs an admin claim; the smoke never claims' }; return result; }
      if (!r.ok) { result.afk_loop = { status: 'FAIL', http: r.http, error: r.error }; return result; }
      s = await waitFor(true);
    }
    result.afk_loop = { status: running(s) ? 'PASS' : 'FAIL', running: running(s), started_by_smoke: started };
    return result;
  } catch (e) {
    result.error = e.message;
    return result;
  } finally {
    if (started) {
      const stop = await automation('stop').catch((e) => ({ error: e.message }));
      const s = await waitFor(false).catch(() => null);
      result.afk_restore = { action: 'stop', http: stop.http ?? null, status: s && s.status === 200 && !running(s) ? 'PASS' : 'FAIL' };
    }
    if (cookie) result.logout = await call('DELETE', '/api/account', { cookie }).then((r) => r.status, () => 'FAILED');
    result.ok = result.login.status === 'PASS' && result.afk_loop.status === 'PASS' && (!started || result.afk_restore?.status === 'PASS');
    Object.assign(result, JSON.parse(redact(JSON.stringify(result))));
  }
}
