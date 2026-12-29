// Runtime non-command register and the legacy static-scan projection. Sources are pinned to G0 base 39efee1e9.
const route = (key, why, extra = {}) => Object.freeze({ key, why, ...extra });
const DEBT = { queues: true, owner: 'W-GATE', until: '2027-01-31' }; // D64: follows W-GATE by followsExtension (the row appears when the gate does)
export const NOT_COMMAND_ROUTES = Object.freeze([
  route('POST /api/admin/local-player-sessions', 'local admin login: opens a loopback-only player session; changes no game state'),
  route('POST /api/admin/support-sessions', 'admin surface: opens a support session; changes no game state'),
  route(String.raw`POST regex:^\/api\/admin\/support-sessions\/([0-9a-f-]{36})\/revoke$`, 'admin surface: ends a support session'),
  route('POST /api/support-session/revoke', 'the support holder ends their own session; changes no game state'),
  route('POST /api/account', 'web login / registration (serializedLoginOrRegister); an account, not a character command'),
  route(String.raw`POST regex:^\/api\/admin\/characters\/(\d{1,10})\/meta$`, 'admin surface: character metadata edit; not a player command'),
  route(String.raw`POST regex:^\/api\/admin\/server\/(status|start|stop|restart)$`, 'admin surface: stack control (status is read inside, start/stop/restart act on the stack); not a player command', { members: ['/api/admin/server/status', '/api/admin/server/start', '/api/admin/server/stop', '/api/admin/server/restart'] }),
  route('POST /api/auction/mail/text', 'playerTextMail=false: always rejects MAIL_TEXT_DISABLED; no player write is admitted'),
  route(String.raw`POST regex:^\/api\/ro\/agents\/(\d+)\/persistent-life\/latest\/seen$`, 'marks the latest life summary as seen (one UPDATE on a web table); no Native command'),
  route('POST /api/web-experience/telemetry', 'client telemetry; changes no game state'),
  route('POST /api/web-presence', 'updates live SSE viewer interest; changes no game state'),
  route('POST /api/preferences', 'display preferences; changes no game state'),
  // fix3: the routes the first scan could not see (written without `request.method === 'POST'`, or without any method test = ANY, or DELETE).
  route('DELETE /api/account', 'logout: deletes the web session row and clears the cookie; ends a login, not a character command'),
  route('ANY prefix:/api/admin/', 'admin gate guards (throttle, host check, recovery transport, support boundary): they refuse before dispatch; the admin routes behind them are listed one by one'),
  route('ANY /api/probe', 'liveness probe: answers {ok:true}'),
  route('ANY /api/health', 'public world health read (publicWorldHealth)'),
  route('ANY /api/internal/probe', 'loopback-only probe: answers {ok:true}'),
  route('ANY /api/internal/state-sse-stats', 'loopback-only read of the push broker statistics (stateSseBroker.stats())'),
  route('ANY /api/internal/health', 'loopback-only service/runtime health read'),
  route('POST /api/internal/config-reload', 'loopback-only reload of rollout, policy and asset version settings (PK-W5); queues no game command'),
  route('ANY /api/admin/web-experience/summary', 'admin surface: web-experience telemetry snapshot (read)'),
  route('ANY /api/admin/web-experience/observatory', 'admin surface: player web observatory snapshot (read)'),
  route('ANY /api/admin/web-experience/health', 'admin surface: web-experience health snapshot (read)'),
  route(String.raw`ANY regex:^\/api\/admin\/web-experience\/action\/([A-Za-z0-9._:-]{1,96})$`, 'admin surface: telemetry detail of one action (read)'),
  route(String.raw`ANY regex:^\/api\/admin\/web-experience\/health\/([A-Za-z0-9._:-]{1,96})$`, 'admin surface: health detail of one action (read)'),
  route('ANY /api/session', 'session view: account, Discord/Google link state, character entry (read; the write routes of the account are their own statements)'),
  route('ANY /api/events', 'the SSE stream of the push broker (viewer subscription); no command'),
  // measured debts (queues: true) - found by the route scan, not by the table. Owner/deadline are INFERENCE (the control confirms them).
  // W-GATE Q6 (DECISIONS 2026-10-21): character creation and the admin agent surface are server sources, not player commands. They
  // reach the queue only through the SERVER_SOURCES id named here (command-gate.mjs); the gate binds the route to it (no row, no debt).
  route('POST /api/characters', 'creates the character: account/character lifecycle like POST /api/account (rAthena char-server CH_MAKE_CHAR, char_clif.cpp:1251, never a map-server command); the SERVER_AGENT claim and first hunt it queues are server-built and admitted only as char.bootstrap', { serverSource: 'char.bootstrap' }),
  route(String.raw`POST regex:^\/api\/admin\/characters\/(\d{1,10})\/agent\/(autonomy|farm)$`, 'admin surface: claim / farm of one character through runAdminAgentAction (rAthena GM commands: atcommand.cpp:11943 is_atcommand, a privileged table apart from the player packets); its claim_agent / farm writes are server-built and admitted only as admin.agent', { serverSource: 'admin.agent', members: ['/api/admin/characters/:id/agent/autonomy', '/api/admin/characters/:id/agent/farm'] }),
  route('ANY /api/state', 'state snapshot read with no method test; QUEST_PAGE only projects existing state'),
  route('POST /api/social/npc', 'G8L-211 NPC chat: a sentence (JSON) or a recording (audio/wav) to the chat service (npc-chat.mjs handle); queues no game command, the reply is pushed as a social frame'),
  route('POST /api/story', 'G8L-211 NPC story: one step of a scripted conversation (npc-story.mjs handle); queues no game command, the result is pushed as a social frame'),
  route('POST /api/social/voice','voice message upload: stores the file, then queues social_voice through the injected queueOwnershipCommand (voice-message-service.mjs:89). m3: the write is already social.voice (SERVER_SOURCES, J3, due 11-17); D64 followsExtension keeps this debt on the W-GATE day', DEBT),
]);

const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];
const TEMPLATE_PATHS = new Map([
  [String.raw`^\/api\/admin\/support-sessions\/([0-9a-f-]{36})\/revoke$`, '/api/admin/support-sessions/:uuid/revoke'],
  [String.raw`^\/api\/admin\/characters\/(\d{1,10})\/meta$`, '/api/admin/characters/:id/meta'],
  [String.raw`^\/api\/ro\/agents\/(\d+)\/persistent-life\/latest\/seen$`, '/api/ro/agents/:id/persistent-life/latest/seen'],
  [String.raw`^\/api\/admin\/web-experience\/action\/([A-Za-z0-9._:-]{1,96})$`, '/api/admin/web-experience/action/:key'],
  [String.raw`^\/api\/admin\/web-experience\/health\/([A-Za-z0-9._:-]{1,96})$`, '/api/admin/web-experience/health/:key'],
]);
const entry = (method, path, why, source, extra = {}) => Object.freeze({ method, path, why, source, ...extra });
// Expand only the old endpoint's exact members/methods. The static reminder's ANY admin guard is NOT a route.
const legacyRoutes = NOT_COMMAND_ROUTES.flatMap(row => {
  const space = row.key.indexOf(' '), method = row.key.slice(0, space), key = row.key.slice(space + 1);
  if (key === 'prefix:/api/admin/') return [];
  const paths = row.members ?? [key.startsWith('regex:') ? TEMPLATE_PATHS.get(key.slice(6)) : key];
  if (paths.some(path => !path)) throw new Error(`NON_COMMAND_ROUTE_UNMAPPED:${row.key}`);
  return (method === 'ANY' ? WRITE_METHODS : [method]).flatMap(method => paths.map(path => entry(method, path,
    row.why, `scripts/g211-tt/registers.mjs@39efee1e9 NOT_COMMAND_ROUTES[${row.key}]; dashboard.mjs handleDashboardRequest`,
    { ...(key.startsWith('regex:') && !row.members ? { pattern: key.slice(6) } : {}),
      ...(row.serverSource ? { serverSource: row.serverSource } : {}),
      ...(path === '/api/social/voice' ? { serverSource: 'social.voice' } : {}),
      ...(path === '/api/auction/mail/text' ? { serverSource: 'auction.prune' } : {}) })));
});
// Delegations were previously invisible to route-scan. Each live write is registered explicitly here.
export const NON_COMMAND_ROUTES = Object.freeze([
  ...legacyRoutes,
  ...['discord', 'google'].flatMap(provider => [
    entry('POST', `/api/account/${provider}/link`, 'OAuth account link', 'ops/ro-stack/oauth-account-auth.mjs:112-145'),
    entry('POST', `/api/account/${provider}/reauth`, 'OAuth reauthentication', 'ops/ro-stack/oauth-account-auth.mjs:112-145'),
    entry('DELETE', `/api/account/${provider}`, 'OAuth unlink', 'ops/ro-stack/oauth-account-auth.mjs:112-149'),
  ]),
  entry('POST', '/api/admin/characters/:id/agent/fixture-navigation', 'test-only fixed navigation', 'ops/ro-stack/dashboard.mjs:10051-10111', { serverSource: 'admin.navigation' }),
  ...['unload', 'reload'].map(action => entry('POST', `/api/admin/test-fixture/characters/:id/${action}`,
    'is_test character lifecycle', 'ops/ro-stack/dashboard/test-character-lifecycle.mjs:18-46', { serverSource: 'admin.fixture' })),
  entry('POST', '/api/admin/test-fixture/command', 'is_test fixture atcommand', 'ops/ro-stack/dashboard.mjs:10152-10195', { serverSource: 'admin.fixture' }),
  entry('POST', '/api/admin/test-fixture/m1-acceptance', 'is_test M1 fixture', 'ops/ro-stack/dashboard.mjs:10152-10195', { serverSource: 'admin.fixture' }),
  entry('POST', '/api/admin/test-fixture/cr-supply-config', 'CR supply fixture', 'ops/ro-stack/cr-supply-config-test.mjs:206-214', { serverSource: 'admin.supply' }),
  ...['agent/stop', 'grind-target', 'supply-rules', 'storage-deposit', 'quarantine-recovery'].map(action =>
    entry('POST', `/api/admin/characters/:id/${action}`, 'authenticated admin rescue', 'ops/ro-stack/dashboard/admin-rescue.mjs:307-311', { serverSource: 'admin.rescue' })),
  ...['unload', 'reload'].map(action => entry('POST', `/api/admin/characters/:id/${action}`,
    'real-character lifecycle (G8L-211)', 'ops/ro-stack/dashboard/admin-character-lifecycle.mjs', { serverSource: 'admin.character' })),
  entry('POST', '/api/social/blocks', 'voice block preference', 'ops/ro-stack/voice-message-service.mjs:253'),
  entry('POST', '/api/social/blocks/remove', 'voice unblock preference', 'ops/ro-stack/voice-message-service.mjs:255'),
  entry('POST', '/api/social/voice/:voice/report', 'voice report', 'ops/ro-stack/voice-message-service.mjs:257-260', { pattern: '^/api/social/voice/([^/]+)/report$' }),
]);
