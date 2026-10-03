import { IdentityError } from './account-external-identity.mjs';

// Google sign-in through OpenID Connect authorization code flow. Only the
// stable subject, display name and avatar are used; email is not requested.
export const GOOGLE_PROVIDER = 'google';
export const GOOGLE_SCOPE = 'openid profile';
export const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';

const text = (value) => String(value ?? '').trim();

function validRedirectUri(value) {
  try {
    const url = new URL(value);
    return !url.username && !url.password && !url.search && !url.hash &&
      url.pathname === '/auth/google/callback' &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)));
  } catch {
    return false;
  }
}

export function googleAvatarUrl(value) {
  try {
    const url = new URL(text(value));
    return url.protocol === 'https:' && /(^|\.)googleusercontent\.com$/i.test(url.hostname) &&
      url.toString().length <= 512 ? url.toString() : null;
  } catch {
    return null;
  }
}

export function googleIdentityFromUserInfo(info) {
  const subject = text(info?.sub);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(subject)) throw new Error('google_identity_invalid');
  return Object.freeze({
    provider: GOOGLE_PROVIDER,
    providerUserId: subject,
    displayName: text(info?.name).slice(0, 128) || 'Google 使用者',
    avatarUrl: googleAvatarUrl(info?.picture),
  });
}

export function createGoogleOAuth({ clientId, clientSecret, redirectUri, fetchImpl = globalThis.fetch } = {}) {
  const config = Object.freeze({ clientId: text(clientId), clientSecret: text(clientSecret), redirectUri: text(redirectUri) });
  const configured = Boolean(config.clientId && config.clientSecret &&
    validRedirectUri(config.redirectUri) && typeof fetchImpl === 'function');
  const assertConfigured = () => {
    if (!configured) throw new IdentityError('google_oauth_not_configured', 503);
  };
  async function providerRequest(url, init, failureCode) {
    try {
      const response = await fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error('provider_rejected');
      return await response.json();
    } catch {
      // No raw provider response, request body, secret, code, or token in errors.
      throw new IdentityError(failureCode, 502);
    }
  }
  return Object.freeze({
    configured,
    redirectUri: config.redirectUri || null,
    scope: GOOGLE_SCOPE,
    authorizationUrl(state) {
      assertConfigured();
      const url = new URL(GOOGLE_AUTHORIZE_URL);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('client_id', config.clientId);
      url.searchParams.set('scope', GOOGLE_SCOPE);
      url.searchParams.set('state', text(state));
      url.searchParams.set('redirect_uri', config.redirectUri);
      url.searchParams.set('access_type', 'online');
      url.searchParams.set('prompt', 'select_account');
      return url.toString();
    },
    async exchangeCode(code) {
      assertConfigured();
      const payload = await providerRequest(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: config.clientId, client_secret: config.clientSecret,
          grant_type: 'authorization_code', code: text(code), redirect_uri: config.redirectUri,
        }),
      }, 'google_token_exchange_failed');
      if (!text(payload?.access_token) || String(payload?.token_type).toLowerCase() !== 'bearer' ||
          !String(payload?.scope).split(' ').includes('openid'))
        throw new IdentityError('google_token_invalid', 502);
      // Refresh and ID tokens are discarded. Access token is used only within callback.
      return payload.access_token;
    },
    async fetchIdentity(accessToken) {
      assertConfigured();
      const info = await providerRequest(GOOGLE_USERINFO_URL, {
        headers: { authorization: 'Bearer ' + text(accessToken) },
      }, 'google_identity_fetch_failed');
      try { return googleIdentityFromUserInfo(info); }
      catch { throw new IdentityError('google_identity_fetch_failed', 502); }
    },
  });
}
