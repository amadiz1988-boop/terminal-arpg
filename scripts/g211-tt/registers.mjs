// G8L-211 TT-W: the non-command legacy registers - the fields table, the reason-code table and the Native files that are not
// pinned yet. Pure data (the ratchet loads it from `git show origin/main:` too). Same rules as the command table: `legacy` is a
// debt with a deadline; the lists only shrink, a deadline only moves earlier, a reason is deleted when its evidence disappears
// (tests/test-g211-tt-fields.mjs, -reasons.mjs measure the evidence).
export const OWNERS = Object.freeze(['J1', 'J2', 'J3', 'J4', 'W-HUNT', 'W2-F', 'W-GATE', 'W-ADMIT', 'W-RESULT', 'W-RESULT-a', 'W6-B', 'N-RESULT', 'N-PREFIX', 'TT-N', 'RETIRE']);

// Native notify keys (34, notify-fields.json once TT-N pins it). One group: the page does not apply pushed fields through
// StateApply yet (state-apply.js: "Nothing calls this file yet"); W6-B wires app.js.
export const FIELD_GROUPS = Object.freeze([
  Object.freeze({ scope: 'notify-fields', owner: 'W6-B', status: 'legacy', until: '2026-11-13', legacy: Object.freeze(['app-not-applying-state-apply']) }),
]);

// Reason codes (reason-codes.json). c1: a player code without Chinese text in the tables that exist today (measured list:
// pins/c1-missing.json, shrink only); c2: Native has no `t=command` terminal frame for most actions (N-RESULT);
// admission: the pre-acceptance refusal codes are not in the pinned file yet (TT-N adds the `admission` section).
export const CODE_GROUPS = Object.freeze([
  Object.freeze({ scope: 'c1-player-text', owner: 'W-RESULT', status: 'legacy', until: '2026-11-10', legacy: Object.freeze(['no-single-reason-text']) }),
  Object.freeze({ scope: 'c2-terminal-push', owner: 'N-RESULT', status: 'legacy', until: '2026-11-02', legacy: Object.freeze(['no-command-frame']) }),
  // C4 measured a real gap: Native classifies WORLD_MAP_TELEPORT_RESULT_UNKNOWN as UNCERTAIN, neither Web copy (command-outcome.mjs,
  // state-delta.js) does, so the page would treat an ACCEPTED row with that reason as PENDING. Product behaviour is not changed here;
  // W-RESULT adds the code to both copies and deletes it from `legacy`.
  Object.freeze({ scope: 'c4-classification', owner: 'W-RESULT', status: 'legacy', until: '2026-11-10', legacy: Object.freeze(['WORLD_MAP_TELEPORT_RESULT_UNKNOWN']) }),
  Object.freeze({ scope: 'admission-codes', owner: 'TT-N', status: 'legacy', until: '2026-10-29', legacy: Object.freeze(['admission-section-pending']) }),
]);

// Native generated files the Web copy cannot hold yet (TT-N not merged). Listed in manifest.json `pending` as well; the two
// lists must agree. A pending file is a deadline, not a skip: at `until` the ratchet goes red.
export const PENDING = Object.freeze([
  Object.freeze({ file: 'command-actions.json', owner: 'TT-N', until: '2026-10-30' }),
  Object.freeze({ file: 'notify-fields.json', owner: 'TT-N', until: '2026-10-30' }),
  // N-RESULT's generated list of result exits (M1 PLAN: gen-cmd-contract.py writes it in the N-RESULT pack, due 11-02, not in TT-N); the film column (`travel` rows need a stage:'travel' exit) is measured against it once pinned.
  Object.freeze({ file: 'result-sites.json', owner: 'N-RESULT', until: '2026-11-02' }),
]);

// Native actions the browser can never trigger (server-built); filled when command-actions.json is pinned. Only shrinks.
export const SERVER_ONLY = Object.freeze([]);

// UNCERTAIN codes the PAGE produces itself (not in Native's reason-codes.json); allowed extra in the two Web copies (C4).
export const WEB_ONLY_UNCERTAIN = Object.freeze(['MANUAL_TRAVEL_RESULT_UNKNOWN']);

// POST/PUT routes of the request handlers that are NOT player commands (review M1: the program's own route list is the source, so every
// route there must be a command-table row or be listed HERE with a reason; test-g211-tt-routes). The key is route-scan.mjs routeKey():
// "METHOD path", "METHOD regex:<source>" or "METHOD prefix:<path>". `queues: true` is MEASURED (the code behind the route reaches the Native
// command queue): such an entry is a debt - a command route nobody has given a row - so it carries an owner pack and a deadline and follows
// the ratchet (never new, deadline only earlier). A route that does not reach the queue needs only a reason.
const route = (key, why, extra = {}) => Object.freeze({ key, why, ...extra });
const DEBT = { queues: true, owner: 'W-GATE', until: '2026-11-06' }; // the row appears when the gate does (a G reason): W-GATE due 11-06
export const NOT_COMMAND_ROUTES = Object.freeze([
  route('POST /api/admin/support-sessions', 'admin surface: opens a support session; changes no game state'),
  route(String.raw`POST regex:^\/api\/admin\/support-sessions\/([0-9a-f-]{36})\/revoke$`, 'admin surface: ends a support session'),
  route('POST /api/support-session/revoke', 'the support holder ends their own session; changes no game state'),
  route('POST /api/account', 'web login / registration (serializedLoginOrRegister); an account, not a character command'),
  route(String.raw`POST regex:^\/api\/admin\/characters\/(\d{1,10})\/meta$`, 'admin surface: character metadata edit; not a player command'),
  route(String.raw`POST regex:^\/api\/admin\/server\/(status|start|stop|restart)$`, 'admin surface: stack control (status is read inside, start/stop/restart act on the stack); not a player command', { members: ['/api/admin/server/status', '/api/admin/server/start', '/api/admin/server/stop', '/api/admin/server/restart'] }),
  route('POST prefix:/api/auction/', 'auction watch list and mail meta/text (auctionService); auction trades are the service_auction_* rows of the generic ownership route', { members: ['/api/auction/watch', '/api/auction/mail/meta', '/api/auction/mail/text'] }),
  route(String.raw`POST regex:^\/api\/ro\/agents\/(\d+)\/persistent-life\/latest\/seen$`, 'marks the latest life summary as seen (one UPDATE on a web table); no Native command'),
  route('POST /api/web-experience/telemetry', 'client telemetry; changes no game state'),
  route('POST /api/web-presence', 'presence heartbeat; changes no game state'),
  route('POST /api/preferences', 'display preferences; changes no game state'),
  // fix3: the routes the first scan could not see (written without `request.method === 'POST'`, or without any method test = ANY, or DELETE).
  route('DELETE /api/account', 'logout: deletes the web session row and clears the cookie; ends a login, not a character command'),
  route('ANY prefix:/api/admin/', 'admin gate guards (throttle, host check, recovery transport, support boundary): they refuse before dispatch; the admin routes behind them are listed one by one'),
  route('ANY /api/probe', 'liveness probe: answers {ok:true}'),
  route('ANY /api/health', 'public world health read (publicWorldHealth)'),
  route('ANY /api/internal/probe', 'loopback-only probe: answers {ok:true}'),
  route('ANY /api/internal/state-sse-stats', 'loopback-only read of the push broker statistics (stateSseBroker.stats())'),
  route('ANY /api/internal/health', 'loopback-only service/runtime health read; the scan sees the quest dispatch bridge only because the health report calls its watchedAccountCount()', { reviewedSinks: ['questRuntimeDispatchBridge'] }),
  route('ANY /api/admin/web-experience/summary', 'admin surface: web-experience telemetry snapshot (read)'),
  route('ANY /api/admin/web-experience/observatory', 'admin surface: player web observatory snapshot (read)'),
  route('ANY /api/admin/web-experience/health', 'admin surface: web-experience health snapshot (read)'),
  route(String.raw`ANY regex:^\/api\/admin\/web-experience\/action\/([A-Za-z0-9._:-]{1,96})$`, 'admin surface: telemetry detail of one action (read)'),
  route(String.raw`ANY regex:^\/api\/admin\/web-experience\/health\/([A-Za-z0-9._:-]{1,96})$`, 'admin surface: health detail of one action (read)'),
  route('ANY /api/session', 'session view: account, Discord/Google link state, character entry (read; the write routes of the account are their own statements)'),
  route('ANY /api/events', 'the SSE stream of the push broker (viewer subscription); no command'),
  // measured debts (queues: true) - found by the route scan, not by the table. Owner/deadline are INFERENCE (the control confirms them).
  route('POST /api/characters', 'creates the character; the same request bootstraps the SERVER_AGENT claim (claim_agent) and the first hunt through bootstrapServerAgentOwnership - no row yet (PLAN 3.1 note: server-built actions belong to the row whose entry creates them)', DEBT),
  route(String.raw`POST regex:^\/api\/admin\/characters\/(\d{1,10})\/agent\/(autonomy|farm)$`, 'admin surface: claim / farm of one character through runAdminAgentAction, which reaches the Native command queue (claim_agent, farm) - written with `request.method !== \'POST\'` in the body, so the first scan never saw it (review R1); the admin surface needs its row or an explicit admin class: control decides', { ...DEBT, members: ['/api/admin/characters/:id/agent/autonomy', '/api/admin/characters/:id/agent/farm'] }),
  route('ANY /api/state', 'GET state snapshot with no method test; the scan measures a path to the queue through the quest page runtime (advanceQuestPageRuntime -> reconcile) and the connection observation cache - a view that may write is rule 12 territory, not judged here; control decides', DEBT),
  route('POST /api/social/voice','voice message upload: stores the file, then queues social_voice through the injected queueOwnershipCommand (voice-message-service.mjs:89); CONN-TRACKER F064 plans it into the command routes - no row yet', DEBT),
]);

// Handler modules the request handler hands (url, request) to (fix3). Their own routes are NOT read by the route scan unless `scanned` names
// a handler in route-scan.mjs HANDLERS: that part of the program is a known blind spot, so the NAMES are pinned - a new delegation is red until
// somebody registers it (and says what it serves). W-GATE turns the dispatch into a table lookup and makes the blind spot disappear.
const delegate = (name, why, extra = {}) => Object.freeze({ name, why, ...extra });
export const DELEGATED_HANDLERS = Object.freeze([
  delegate('discordRouteHandler', 'Discord OAuth login / link routes (account auth, not a character command); the routes inside are not read by the scan'),
  delegate('googleRouteHandler', 'Google OAuth login / link routes (account auth, not a character command); the routes inside are not read by the scan'),
  delegate('handleAdminFixtureNavigationRequest', 'admin test-fixture navigation routes; the routes inside are not read by the scan (blind spot)'),
  delegate('handleAdminTestFixtureCommand', 'admin test-fixture command route; the routes inside are not read by the scan (blind spot)'),
  delegate('handleCrSupplyConfigTest', 'test-only supply-config route; the routes inside are not read by the scan (blind spot)'),
  delegate('handleAdminRescueRequest', 'admin rescue routes; the routes inside are not read by the scan (blind spot)'),
  delegate('handleGachaRequest', 'the gacha routes: scanned as its own handler (gacha-transaction.mjs)', { scanned: 'handleGachaRequest' }),
  delegate('voiceMessages.handle', 'sub-routes under /api/social/ served by voice-message-service.mjs handle(); the upload POST /api/social/voice is a separate statement (a listed debt); the routes inside are not read by the scan'),
]);
