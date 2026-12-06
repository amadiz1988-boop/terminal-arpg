import { createGoogleOAuth } from './google-oauth.mjs';
import { createHostRoutedOAuthAccountAuth, createOAuthAccountAuth, createOAuthRouteHandler } from './oauth-account-auth.mjs';

export const GOOGLE_ERRORS = Object.freeze({
  google_oauth_not_configured: 'Google 登入尚未設定。',
  google_redirect_origin_mismatch: 'Google 登入網址設定不符。',
  google_oauth_state_invalid: '驗證已失效或已使用，請重新開始。',
  google_oauth_cancelled: '已取消 Google 授權。',
  google_account_not_linked: '此 Google 帳號尚未綁定任何帳號。',
  google_identity_already_linked: '此 Google 或 Ghost Island 帳號已有其他綁定。',
  google_link_session_required: '請重新登入，再開始綁定。',
  google_unlink_requires_alternative_login: '請先綁定另一種登入方式，再解除 Google 綁定。',
  google_account_unavailable: '此帳號目前無法登入。',
  google_reauth_identity_mismatch: '請使用此帳號已綁定的 Google 帳號驗證身分。',
  google_registration_unavailable: '目前無法建立新帳號，請稍後再試。',
  google_rate_limited: 'Google 驗證嘗試過多，請稍後再試。',
  google_oauth_failed: 'Google 驗證未完成，請稍後重試。',
});

export function createGoogleAccountAuth({
  store, env = process.env, fetchImpl, now = () => Date.now(),
  invalidateSession = () => {}, provisionAccount = null,
}) {
  return createHostRoutedOAuthAccountAuth((redirectUri) => createOAuthAccountAuth({
    provider: 'google', store, now, invalidateSession, provisionAccount,
    oauth: createGoogleOAuth({ clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, redirectUri, fetchImpl }),
  }), env.GOOGLE_REDIRECT_URI);
}

export function createGoogleRouteHandler(options) {
  return createOAuthRouteHandler({ ...options, provider: 'google', errors: GOOGLE_ERRORS });
}
