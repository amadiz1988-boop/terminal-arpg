import { randomBytes, createHash } from 'node:crypto';
import { IdentityError, OAUTH_INTENTS } from './account-external-identity.mjs';

// Shared OAuth account flow for every external login provider (Discord, Google).
// One provider = one oauth client + one provider-scoped identity store. The flow
// binds state to a browser cookie and the current session, consumes state before
// provider redemption, and rotates the session inside the identity transaction.
export const oauthStateHash = (value) => createHash('sha256').update(String(value ?? '').trim()).digest('hex');
const flowPattern = /^[A-Za-z0-9_-]{43}$/;
const cookieValue = (request, name) =>
  String(request.headers.cookie ?? '').split(';').map((s) => s.trim())
    .find((s) => s.startsWith(name + '='))?.slice(name.length + 1) ?? '';

export function createOAuthAccountAuth({
  provider, oauth, store, now = () => Date.now(), invalidateSession = () => {},
  provisionAccount = null, decorateView = async (view) => view, requiresAccessCheck = false,
}) {
  const views = new WeakMap();
  const code = (suffix) => provider + '_' + suffix;
  const flowCookieName = 'gi_' + provider + '_flow';
  const secure = oauth.redirectUri?.startsWith('https:') ?? false;
  const flowCookie = (value, maxAge = 600) =>
    flowCookieName + '=' + value + '; HttpOnly; SameSite=Lax; Path=/auth/' + provider + '; Max-Age=' + maxAge + (secure ? '; Secure' : '');
  const sessionCookie = (token) =>
    'ro_session=' + token + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800' + (secure ? '; Secure' : '');
  const sessionHash = (request) => oauthStateHash(cookieValue(request, 'ro_session'));
  function assertHost(request) {
    if (!oauth.configured) throw new IdentityError(code('oauth_not_configured'), 503);
    if (String(request.headers.host).toLowerCase() !== new URL(oauth.redirectUri).host.toLowerCase())
      throw new IdentityError(code('redirect_origin_mismatch'), 403);
  }
  function assertAccount(account) {
    if (!account || account.supportSessionId)
      throw new IdentityError(code('link_session_required'), 401);
  }
  return {
    provider,
    configured: oauth.configured,
    requiresAccessCheck,
    connectionView(account) {
      return views.get(account) ?? {accessGate: requiresAccessCheck ? code('access_unavailable') : null};
    },
    async view(account = null) {
      const row = account && !account.supportSessionId ? await store.identity(account.accountId) : null;
      const identity = row ? {
        provider, providerUserId: String(row.provider_user_id),
        displayName: row.display_name, avatarUrl: row.avatar_url,
        linkedAt: Number(row.linked_at),
        lastLoginAt: row.last_login_at == null ? null : Number(row.last_login_at),
      } : null;
      const view = await decorateView({
        configured: oauth.configured, linked: Boolean(identity), identity,
        managementAllowed: Boolean(account && !account.supportSessionId),
      }, account, identity);
      if (account) views.set(account, view);
      return view;
    },
    async begin(request, intent, account = null) {
      assertHost(request);
      if (!OAUTH_INTENTS.includes(intent)) throw new IdentityError(code('oauth_state_invalid'));
      if (intent !== 'LOGIN') assertAccount(account);
      const state = randomBytes(32).toString('base64url');
      const browser = randomBytes(32).toString('base64url');
      await store.createState({
        stateHash: oauthStateHash(state), browserHash: oauthStateHash(browser),
        sessionHash: sessionHash(request), intent,
        accountId: intent === 'LOGIN' ? null : Number(account.accountId),
        redirectUri: oauth.redirectUri, expiresAt: now() + 600000,
      }, now());
      return { location: oauth.authorizationUrl(state, { intent }), cookie: flowCookie(browser) };
    },
    async callback(request, url) {
      assertHost(request);
      const state = url.searchParams.get('state') ?? '';
      const browser = cookieValue(request, flowCookieName);
      if (!flowPattern.test(state) || !flowPattern.test(browser))
        throw new IdentityError(code('oauth_state_invalid'));
      const oldSessionHash = sessionHash(request);
      const record = await store.consumeState({
        stateHash: oauthStateHash(state), browserHash: oauthStateHash(browser),
        sessionHash: oldSessionHash, redirectUri: oauth.redirectUri, now: now(),
      });
      if (url.searchParams.has('error')) throw new IdentityError(code('oauth_cancelled'));
      const authorizationCode = url.searchParams.get('code') ?? '';
      if (!authorizationCode || authorizationCode.length > 2048) throw new IdentityError(code('oauth_failed'));
      const accessToken = await oauth.exchangeCode(authorizationCode);
      const identity = await oauth.fetchIdentity(accessToken);
      const token = randomBytes(32).toString('hex');
      const result = await store.finish({
        state: record, identity, oldSessionHash, newSessionHash: oauthStateHash(token), now: now(),
        provisionAccount: record.intent === 'LOGIN' && provisionAccount
          ? (query, providerIdentity, at) => provisionAccount(query, providerIdentity, { request, now: at, provider })
          : null,
      });
      invalidateSession(oldSessionHash);
      const status = record.intent === 'LINK' ? 'linked'
        : record.intent === 'REAUTH' ? 'reauthenticated'
          : result.registered ? 'registered' : 'logged_in';
      return { accountId: result.accountId, status, cookies: [sessionCookie(token), flowCookie('', 0)] };
    },
    clearFlowCookie: () => flowCookie('', 0),
    async unlink(request, account) {
      assertAccount(account);
      return store.unlink({ accountId: Number(account.accountId), sessionHash: sessionHash(request), now: now() });
    },
  };
}

// G8L-211: one provider may serve several public hosts (play + the tw.play relay). The env redirect URI may list several
// (space/comma separated); each gets its own unchanged flow above, and the request Host picks it, so the state row, the
// flow cookie and the token exchange all use one URI. Members other than begin/callback come from the first flow.
export function createHostRoutedOAuthAccountAuth(createAuth, redirectUris) {
  const uris = String(redirectUris ?? '').split(/[\s,]+/).filter(Boolean);
  const auths = (uris.length ? uris : ['']).map((uri) => createAuth(uri));
  const hostOf = (uri) => { try { return new URL(uri).host.toLowerCase(); } catch { return null; } };
  const pick = (request) => auths[uris.findIndex((uri) => hostOf(uri) === String(request.headers.host).toLowerCase())] ?? auths[0];
  return {
    ...auths[0],
    begin: (request, ...rest) => pick(request).begin(request, ...rest),
    callback: (request, url) => pick(request).callback(request, url),
  };
}

// Route adapter shared by the Dashboard and isolated HTTP acceptance tests.
export function createOAuthRouteHandler({ auth, errors, provider = auth?.provider, getAccount, originAllowed, allowStart = () => true }) {
  const code = (suffix) => provider + '_' + suffix;
  const paths = ['/auth/' + provider, '/auth/' + provider + '/callback', '/api/account/' + provider,
    '/api/account/' + provider + '/link', '/api/account/' + provider + '/reauth'];
  const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' };
  const send = (response, status, body, extra = {}) => {
    response.writeHead(status, { ...headers, 'content-type': 'application/json; charset=utf-8', ...extra });
    response.end(JSON.stringify(body));
  };
  const redirect = (response, location, cookies) => {
    response.writeHead(303, { ...headers, location, ...(cookies ? { 'set-cookie': cookies } : {}) });
    response.end();
  };
  return async function handle(url, request, response) {
    if (!paths.includes(url.pathname)) return false;
    const callback = url.pathname === paths[1];
    try {
      if (callback && request.method === 'GET') {
        const result = await auth.callback(request, url);
        redirect(response, '/?' + provider + '=' + result.status, result.cookies);
      } else if (url.pathname === paths[0] && request.method === 'GET') {
        // GET is login-only. Linking and re-authentication start with a same-origin POST.
        if (!allowStart(request)) throw new IdentityError(code('rate_limited'), 429);
        const result = await auth.begin(request, 'LOGIN');
        redirect(response, result.location, result.cookie);
      } else if (url.pathname === paths[2] && request.method === 'GET') {
        send(response, 200, { [provider]: await auth.view(await getAccount(request)) });
      } else if (
        ((url.pathname === paths[3] || url.pathname === paths[4]) && request.method === 'POST') ||
        (url.pathname === paths[2] && request.method === 'DELETE')
      ) {
        if (!originAllowed(request)) throw new IdentityError(code('csrf_rejected'), 403);
        const account = await getAccount(request);
        if (request.method === 'POST') {
          if (!allowStart(request)) throw new IdentityError(code('rate_limited'), 429);
          const result = await auth.begin(request, url.pathname === paths[4] ? 'REAUTH' : 'LINK', account);
          send(response, 200, { authorizationUrl: result.location }, { 'set-cookie': result.cookie });
        } else {
          await auth.unlink(request, account);
          send(response, 200, { unlinked: true, [provider]: await auth.view(account) });
        }
      } else send(response, 405, { error: 'method_not_allowed' });
    } catch (error) {
      const failure = Object.hasOwn(errors, error?.message) ? error.message : code('oauth_failed');
      if (callback) redirect(response, '/?' + provider + '=' + failure, auth.clearFlowCookie());
      else send(response, error?.statusCode ?? 503, { error: errors[failure], code: failure });
    }
    return true;
  };
}

// Character autonomy (not implemented yet) is only for accounts that linked both
// Google and Discord (user decision 2026-10-02). Any future server-side autonomy
// entry must call this; a hidden button is only a hint.
export function characterAutonomyEligibility({ google, discord } = {}) {
  const googleLinked = Boolean(google?.linked);
  const discordLinked = Boolean(discord?.linked);
  return Object.freeze({ eligible: googleLinked && discordLinked, googleLinked, discordLinked, implemented: false });
}
