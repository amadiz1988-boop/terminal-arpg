import { createDiscordOAuth } from './discord-oauth.mjs';
import { createHostRoutedOAuthAccountAuth, createOAuthAccountAuth, createOAuthRouteHandler } from './oauth-account-auth.mjs';

export const DISCORD_FLOW_COOKIE = 'gi_discord_flow';
export const DISCORD_ERRORS = Object.freeze({
  discord_oauth_not_configured: 'Discord 登入尚未設定。',
  discord_oauth_state_invalid: '驗證已失效或已使用，請重新開始。',
  discord_oauth_cancelled: '已取消 Discord 授權。',
  discord_account_not_linked: '此 Discord 尚未綁定任何帳號。',
  discord_identity_already_linked: '此 Discord 或 Ghost Island 帳號已有其他綁定。',
  discord_link_session_required: '請重新登入，再開始綁定。',
  discord_unlink_requires_alternative_login: '請先綁定另一種登入方式，再解除 Discord 綁定。',
  discord_account_unavailable: '此帳號目前無法登入。',
  discord_link_required: '需要綁定 Discord 才能繼續。',
  discord_guild_membership_unavailable: '官方 Discord 成員驗證尚未設定。',
  discord_guild_membership_required: '需要官方 Discord 成員資格才能繼續。',
  discord_reauth_identity_mismatch: '請使用此帳號已綁定的 Discord 驗證身分。',
  discord_registration_unavailable: '目前無法建立新帳號，請稍後再試。',
  discord_rate_limited: 'Discord 驗證嘗試過多，請稍後再試。',
  discord_oauth_failed: 'Discord 驗證未完成，請稍後重試。',
});
const flag = (value) => /^(1|true|yes|on)$/i.test(String(value ?? '').trim());

export function discordAccessGate({ linked, linkRequired, guildMembershipRequired, guildMember }) {
  if ((linkRequired || guildMembershipRequired) && !linked) return 'discord_link_required';
  if (guildMembershipRequired && guildMember !== true)
    return guildMember === false ? 'discord_guild_membership_required' : 'discord_guild_membership_unavailable';
  return null;
}

export function createDiscordAccountAuth({
  store, env = process.env, fetchImpl, now = () => Date.now(),
  invalidateSession = () => {}, guildMembershipChecker = null, provisionAccount = null,
}) {
  const linkRequired = flag(env.DISCORD_LINK_REQUIRED);
  const guildMembershipRequired = flag(env.DISCORD_GUILD_MEMBERSHIP_REQUIRED);
  const guildId = String(env.DISCORD_GUILD_ID ?? '');
  return createHostRoutedOAuthAccountAuth((redirectUri) => createOAuthAccountAuth({
    provider: 'discord', store,
    oauth: createDiscordOAuth({ clientId: env.DISCORD_CLIENT_ID, clientSecret: env.DISCORD_CLIENT_SECRET, redirectUri, fetchImpl }),
    now, invalidateSession, provisionAccount,
    requiresAccessCheck: linkRequired || guildMembershipRequired,
    async decorateView(view, account, identity) {
      let guildMember = null;
      if (guildMembershipRequired && identity && guildId && guildMembershipChecker) {
        try {
          guildMember = await guildMembershipChecker({
            accountId: account.accountId, providerUserId: identity.providerUserId, guildId,
          });
        } catch { guildMember = null; }
      }
      const result = { ...view, linkRequired, guildMembershipRequired };
      return { ...result, accessGate: account ? discordAccessGate({ ...result, guildMember }) : null };
    },
  }), env.DISCORD_REDIRECT_URI);
}

export function createDiscordRouteHandler(options) {
  return createOAuthRouteHandler({ ...options, provider: 'discord', errors: DISCORD_ERRORS });
}
