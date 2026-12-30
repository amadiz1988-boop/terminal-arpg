// G8L-211 TT-W: the command table - ONE row per command a player can press, and the single source of
//   - which routes are player command routes (commandRoutes / commandRoutePatterns, read by item-action-admission.mjs),
//   - which actions the generic ownership route accepts (ownershipActionsFrom, read by dashboard.mjs).
// The test framework (scripts/test-g211-tt-*.mjs) runs every row through the same checks. Adding a command = adding a row here
// (plus its examples in scripts/g211-tt/command-examples.mjs); a route with no row, or a row with no route, turns CI red.
// Pure data: no imports, no DB, no network, no timers (the ratchet loads this file from `git show origin/main:` as well).
// Spec: docs/g211/tt.md. Row columns: g211-tt-plan PLAN.md §2.2.
//   status 'wired'  : the full A/B/C checks run (gate entry, 202 + one write, pushed result with a value, Chinese reason text).
//   status 'legacy' : only "the row is complete" and "every legacy reason is still true" run. A reason that stopped being true
//                     must be deleted (STALE_LEGACY); no reason left means the row must become 'wired'. `until` can only move earlier.
// reads-world / not-in-commandRoutes / not-gated are MEASURED both ways by test-g211-tt-table (a claim the scan cannot find is
// deleted, a true one the row lacks is added); the PLAN §3.1 R column was read from the code by eye and differed on 8 rows.
// legacy reasons (fixed set, LEGACY_REASONS): waits-native, reads-world, not-gated, no-native-result, stop-first-in-web,
//   no-reason-text, not-in-commandRoutes.
// DEADLINES (plan audit Top10 #1, control ruling 1): every legacy REASON has its own deadline = the due date of the pack that removes
//   it (REASON_OWNER; waits-native follows the row's own pack). A row's `until` = the LATEST of its own pack and its reasons' packs;
//   test-g211-tt-deadlines refuses an `until` earlier than any of them (it would turn red on a day nobody could fix it) and one
//   later than all of them (slack). A row may name another pack for a reason (`reasonOwner`, with a `why`): RETIRE rows (the route
//   is deleted, every reason goes with it) and the three hunt rows (Native farm_go stops first, W-HUNT admits with 0 SQL).
//   PACKAGE_DUE only moves earlier; a delay needs `extendedBy` (a DECISIONS card, once per pack) - the ratchet checks it.
//   D62 extends W-HUNT and its three rows once to 2026-11-17. D64 extends W-GATE once to 2026-11-17; G/R rows and the voice queues debt follow that day.
//   11/28 control lean (technical ruling, supersedes "no further delay" of D62/D64) moves W-HUNT, W-GATE, W6-B, J1, J3 and J4 to 2027-01-31 (extendedBy '11/28 control lean'); the real removals are separate work.
//   D67 extends W6-B once to 2026-11-27. The notify-fields register follows that day (field groups do not inherit a pack extension).
// film (control ruling 2, DECISIONS "g211-plan-fix 待裁 11 件" no. 1 and 2): ONE start signal for the travel film: the marker stage 'travel'. 'travel' = this
//   command has a film. While the command is not terminal the marker rides in the pushed result frame (command.stage === 'travel', ACCEPTED or
//   CONFIRMED, never the 202). service_enter that has to move is a travel too (entryMode is only window data). null = no film.
//   filmFollow (only on a film row): 'phase' = a player-started "supply first, then go to the hunting map" ends its supply leg with the command
//   already terminal; the way back is announced by Native in a PHASE/arv delta carrying the SAME marker and dest.by 'player' (an automatic
//   supply trip, dest.by not player, never plays). The page reads only that marker, never the phase name RETURN_TO_FARM. null/absent = none.
// native: the Native action name (string), or the list of names for a row that stands for a family (social.chat = the chat channels); every name
//   must be an enqueue-admitted command of the pinned Native registry (test-g211-tt-routes). registryFlow: the ONE F number the flow registry (#260) holds for
//   a route shared by several actions; the row's own `flow` stays the action's F (the table is where per-action F lives).
// The Native action names of a row: [] for a web row (or a dead route with none), else the one name or the family list.
export const nativeActionsOf = row => (Array.isArray(row.native) ? [...row.native] : row.native ? [row.native] : []);
// I-54 closes delivery, not gameplay: its only write is an already-terminal tombstone, never a Native queue entry.
export const writeActionsOf = row => row.protocol === 'abandon' ? ['abandon']
  : row.kind === 'web' && row.protocol === 'web-own' ? [...(row.webActions ?? [])] : nativeActionsOf(row);
export const isAbandonIntent = (path, body) => body?.action === 'abandon' && /^\/api\/ro\/agents\/\d+\/ownership\/commands$/.test(path);

export const LEGACY_REASONS = Object.freeze(['waits-native', 'reads-world', 'not-gated', 'no-native-result', 'stop-first-in-web',
  'no-reason-text', 'not-in-commandRoutes']);

const W = 'waits-native', R = 'reads-world', G = 'not-gated', N = 'no-native-result', S = 'stop-first-in-web', C = 'not-in-commandRoutes';
const HANDLER = Object.freeze({ file: 'ops/ro-stack/dashboard.mjs', dashboardFn: 'handleDashboardRequest' });
const GACHA_HANDLER = Object.freeze({ file: 'ops/ro-stack/gacha-transaction.mjs', dashboardFn: 'handleGachaRequest' });
const OWNERSHIP = '/api/ro/agents/:id/ownership/commands';

// Pack due dates: MASTER-PLAN §5.2 (B) column, 2026 (D13=C makes them an order, CI needs a date). Only moves earlier; a delay is
// `{ due, extendedBy: '<DECISIONS card>' }`, once per pack.
export const PACKAGE_DUE = Object.freeze(Object.fromEntries(Object.entries({
  'TT-N': '2026-10-29', 'W2-F': '2026-10-30', 'N-SKILLCFG': '2026-10-30', 'W-ADMIT': '2026-10-30', 'N-RESULT': '2026-11-02', 'W-HUNT': { due: '2027-01-31', extendedBy: '11/28 中控 lean' }, RETIRE: '2026-11-03',
  'W-GATE': { due: '2027-01-31', extendedBy: '11/28 中控 lean' }, J2: '2026-11-10', 'W-RESULT': '2026-11-10', 'W-RESULT-a': '2026-11-10', 'N-PREFIX': '2026-11-12', 'W6-B': { due: '2027-01-31', extendedBy: '11/28 中控 lean' },
  J1: { due: '2027-01-31', extendedBy: '11/28 中控 lean' }, J3: { due: '2027-01-31', extendedBy: '11/28 中控 lean' }, J4: { due: '2027-01-31', extendedBy: '11/28 中控 lean' },
}).map(([pack, due]) => [pack, Object.freeze(typeof due === 'string' ? { due } : due)])));
// Which pack removes a reason (waits-native: the pack that rewrites the handler = the row's own pack, so it is not listed).
export const REASON_OWNER = Object.freeze({
  'reads-world': 'W-GATE', 'not-gated': 'W-GATE', 'no-native-result': 'N-RESULT', 'stop-first-in-web': 'N-PREFIX',
  'no-reason-text': 'W-RESULT-a', 'not-in-commandRoutes': 'W-ADMIT',
});
const RETIRE_WHY = 'the route is deleted by RETIRE (Q6): every reason disappears with it';
const HUNT_WHY = 'Native farm_go/town_interrupt stops first in the same transaction (P-ASYNC-5 2.1 F5, 4.3) and W-HUNT-a admits with 0 SQL world reads (3.3): S and R go with W-HUNT; G stays W-GATE, N stays N-RESULT';
// W-HUNT-a: grind-target and world-map-teleport lost W, R and S; farm.start keeps R (the legacy OPENKORE start still reads the controller)
// and W (the stop branch of the shared route), so only it still names a W-HUNT reason.
const HUNT = { film: 'travel', filmFollow: 'phase' };
const HUNT_READS = { ...HUNT, reasonOwner: { 'reads-world': 'W-HUNT' }, why: HUNT_WHY };
// social.chat is the five chat channels the dashboard builds (CHAT_ACTIONS, dashboard/public-chat-contract.mjs); there is no Native action called social_chat.
const CHAT = Object.freeze(['social_public', 'social_whisper', 'social_party', 'social_global', 'social_guild']);
// social.emotion is the emote / action pad (dashboard/emotion-contract.mjs EMOTION_ACTIONS): body emotionId -> social_emotion, motion -> social_action.
const EMOTE = Object.freeze(['social_emotion', 'social_action']);
// social.chatroom is the chat room window (dashboard/chat-room-contract.mjs CHATROOM_ACTIONS): op create / join / leave.
const CHATROOM = Object.freeze(['social_chatroom_create', 'social_chatroom_join', 'social_chatroom_leave']);
const RETIRE = { retire: true };

// until = the latest due date of the row's own pack and of the pack of each of its reasons (deadlines.mjs recomputes and refuses a difference).
const row = (id, method, path, match, kind, native, flow, owner, until, legacy, extra = {}) => {
  const reasonOwner = extra.retire ? Object.fromEntries(legacy.map(reason => [reason, 'RETIRE'])) : extra.reasonOwner ?? {};
  return Object.freeze({
    id, method, path, match, kind, native, entry: extra.entry ?? HANDLER, stopFarm: extra.stopFarm ?? false,
    cells: Object.freeze(extra.cells ?? []), reasons: kind === 'web' ? Object.freeze([]) : 'auto', replaces: Object.freeze([]),
    routeSet: extra.routeSet ?? true, flow, owner, status: 'legacy', until: /^\d{4}-/.test(until) ? until : `2026-${until}`, legacy: Object.freeze(legacy),
    film: extra.film ?? null, filmFollow: extra.filmFollow ?? null, reasonOwner: Object.freeze(reasonOwner),
    ...(Object.keys(reasonOwner).length ? { why: extra.why ?? RETIRE_WHY } : {}),
    ...(extra.registryFlow ? { registryFlow: extra.registryFlow } : {}),
  });
};

// Web-owned commands share the admission writer and result channel, but never enter the Native contract.
const webOwn = (id, path, match, action, flow, cell, reasons) => Object.freeze({
  id, method: 'POST', path, match: Object.freeze(match), kind: 'web', native: null, protocol: 'web-own',
  webActions: Object.freeze([action]), entry: Object.freeze({gate: true}), stopFarm: false,
  cells: Object.freeze([cell]), reasons: Object.freeze([]),
  webReasons: Object.freeze([...reasons, 'ownership_conflict', 'WEB_COMMAND_EXPIRED', 'WEB_COMMAND_FAILED']),
  replaces: Object.freeze([]), routeSet: true, flow, owner: 'J2', status: 'wired', film: null, filmFollow: null,
});

// G8L-289 時裝圖鑑: the same seven as dashboard/wardrobe-contract.mjs (this file imports nothing; test-g289-wardrobe-web.mjs holds them equal).
export const WARDROBE_ACTIONS = Object.freeze(['costume_register', 'wardrobe_wear', 'wardrobe_save', 'wardrobe_apply', 'wardrobe_star', 'costume_display', 'wardrobe_off_seen']);
export const COMMAND_TABLE = Object.freeze([
  webOwn('mail.read', '/api/auction/mail/meta', {action: 'read'}, 'web_mail_read', 'F072', 'mailMeta', ['MAIL_PROTECTED_OR_MISSING']),
  webOwn('mail.star', '/api/auction/mail/meta', {action: 'star'}, 'web_mail_star', 'F072', 'mailMeta', ['MAIL_PROTECTED_OR_MISSING']),
  webOwn('mail.delete', '/api/auction/mail/meta', {action: 'delete'}, 'web_mail_delete', 'F072', 'mailMeta', ['MAIL_PROTECTED_OR_MISSING']),
  webOwn('watch.add', '/api/auction/watch', {enabled: true}, 'web_watch_add', 'F078', 'watchMeta', ['WATCH_LIMIT', 'WATCH_TARGET_NOT_FOUND']),
  webOwn('watch.remove', '/api/auction/watch', {enabled: false}, 'web_watch_remove', 'F078', 'watchMeta', []),
  Object.freeze({id: 'command.abandon', method: 'POST', path: OWNERSHIP, match: Object.freeze({action: 'abandon'}),
    kind: 'web', native: null, protocol: 'abandon', entry: Object.freeze({gate: true}), stopFarm: false,
    cells: Object.freeze([]), reasons: Object.freeze([]), replaces: Object.freeze([]), routeSet: false,
    flow: 'F179', registryFlow: 'F105', owner: 'W2-F', status: 'wired', film: null, filmFollow: null}),
  row('item.use', 'POST', '/api/item-action', { action: 'use' }, 'native', 'use_item', 'F030', 'J1', '2027-01-31', [W, G, N, S], { stopFarm: 'only-602', cells: ['inv', 'invTotal', 'weight'] }),
  row('item.equip', 'POST', '/api/item-action', { action: 'equip' }, 'native', 'equip_item', 'F031', 'J1', '2027-01-31', [G, N], { cells: ['inv', 'equip', 'derivedStats'], registryFlow: 'F030' }),
  row('item.unequip', 'POST', '/api/item-action', { action: 'unequip' }, 'native', 'unequip_item', 'F032', 'J1', '2027-01-31', [G, N], { cells: ['inv', 'equip', 'derivedStats'], registryFlow: 'F030' }),
  row('item.card', 'POST', '/api/item-action', { action: 'card' }, 'native', 'card_insert', 'F033', 'J1', '2027-01-31', [G, N], { cells: ['inv', 'equip'], registryFlow: 'F030' }),
  row('item.lock', 'POST', '/api/item-action', { action: 'lock' }, 'native', 'item_lock', 'F030', 'J1', '2027-01-31', [G], { cells: ['inv'] }),
  row('social.chat', 'POST', '/api/social', { action: 'chat' }, 'native', CHAT, 'F061', 'J3', '2027-01-31', [G]),
  row('social.emotion', 'POST', '/api/social', { action: 'emotion' }, 'native', EMOTE, 'F063', 'J3', '2027-01-31', [G], { registryFlow: 'F061' }),
  row('social.chatroom', 'POST', '/api/social', { action: 'chatroom' }, 'native', CHATROOM, 'F068', 'J3', '2027-01-31', [G], { registryFlow: 'F061' }),
  row('stat.allocate', 'POST', '/api/status-point', null, 'native', 'allocate_stat_point', 'F040', 'J1', '2027-01-31', [G, N], { cells: ['stat', 'statusPoint'] }),
  row('skill.allocate', 'POST', '/api/skill-point', null, 'native', 'allocate_skill_point', 'F050', 'J1', '2027-01-31', [G, N], { cells: ['skillPoints', 'skills'] }),
  row('supply.cycle', 'POST', '/api/supply-cycle', null, 'native', 'configure_supply_policy', 'F108', 'J3', '2027-01-31', [G, N], { cells: ['supplyRules', 'supplyForm'] }),
  row('hunt.target', 'POST', '/api/grind-target', null, 'native', 'world_map_teleport', 'F102', 'W-HUNT', '2027-01-31', [G], { ...HUNT, cells: ['grind'] }),
  row('travel.town', 'POST', '/api/world-map-teleport', null, 'native', 'world_map_teleport', 'F101', 'W-HUNT', '2027-01-31', [G], { ...HUNT, cells: ['location', 'minimap'] }),
  row('job.first', 'POST', '/api/job-change', null, 'native', 'talk_to_npc', 'F090', 'J3', '2027-01-31', [G, N], { cells: ['jobChange'] }),
  row('npc.dialog', 'POST', '/api/npc-dialog', null, 'native', 'talk_to_npc', 'F099', 'J3', '2027-01-31', [G, N]),
  row('char.reset', 'POST', '/api/character-reset', null, 'native', 'reset_character_stat', 'F043', 'J1', '2027-01-31', [W, G, N, S], { stopFarm: true, cells: ['stat', 'statusPoint', 'skills'] }),
  row('farm.start', 'POST', '/api/automation', { action: 'start' }, 'native', 'hunt', 'F110', 'W-HUNT', '2027-01-31', [W, R, G], { ...HUNT_READS, cells: ['automation', 'afk'] }),
  row('farm.stop', 'POST', '/api/automation', { action: 'stop' }, 'native', 'stop_farm', 'F110', 'J3', '2027-01-31', [W, R, G, N], { cells: ['automation', 'afk'] }),
  row('gacha.draw', 'POST', '/api/gacha/draw', null, 'native', 'service_gacha_draw', 'F093', 'J2', '2027-01-31', [G], { entry: GACHA_HANDLER, cells: ['inv'] }),
  row('gacha.redeem', 'POST', '/api/gacha/redeem', null, 'native', 'service_gacha_redeem', 'F093', 'J2', '2027-01-31', [G], { entry: GACHA_HANDLER, cells: ['inv'] }),
  // The generic ownership route (one URL, `action` in the body). Browser-built actions only; the server-built ones
  // (claim_agent, start_farm, chat...) belong to the row whose entry creates them (PLAN §3.1 note, W-GATE Q7).
  row('svc.enter', 'POST', OWNERSHIP, { action: 'service_enter' }, 'native', 'service_enter', 'F105', 'J2', '2027-01-31', [G], { routeSet: false, film: 'travel' }),
  row('shop.buy', 'POST', OWNERSHIP, { action: 'service_shop_buy' }, 'native', 'service_shop_buy', 'F081', 'J2', '2027-01-31', [G], { routeSet: false, cells: ['inv', 'zeny', 'weight'], registryFlow: 'F105' }),
  row('shop.sell', 'POST', OWNERSHIP, { action: 'service_shop_sell' }, 'native', 'service_shop_sell', 'F081', 'J2', '2027-01-31', [G], { routeSet: false, cells: ['inv', 'zeny', 'weight'], registryFlow: 'F105' }),
  row('storage.deposit', 'POST', OWNERSHIP, { action: 'service_storage_deposit' }, 'native', 'service_storage_deposit', 'F083', 'J2', '2027-01-31', [G], { routeSet: false, cells: ['inv', 'weight'], registryFlow: 'F105' }),
  row('storage.withdraw', 'POST', OWNERSHIP, { action: 'service_storage_withdraw' }, 'native', 'service_storage_withdraw', 'F083', 'J2', '2027-01-31', [G], { routeSet: false, cells: ['inv', 'weight'], registryFlow: 'F105' }),
  row('refine.item', 'POST', OWNERSHIP, { action: 'service_refine_item' }, 'native', 'service_refine_item', 'F085', 'J2', '2027-01-31', [G], { routeSet: false, cells: ['inv', 'equip'], registryFlow: 'F105' }),
  // 全身 +10 (Native process_refine_ten): admitted as a view command (0 world read, one INSERT, no revision compared); the receipt lists what it raised.
  Object.freeze({id: 'refine.ten', method: 'POST', path: OWNERSHIP, match: Object.freeze({action: 'refine_ten'}), kind: 'native', native: 'refine_ten',
    entry: Object.freeze({gate: true}), stopFarm: false, cells: Object.freeze([]), replaces: Object.freeze([]), routeSet: false,
    reasons: Object.freeze(['REFINE_SERVICE_INVALID', 'REFINE_TEN_COOLDOWN', 'REFINE_TEN_NOTHING', 'invalid_payload', 'invalid_transition', 'not_found', 'ownership_conflict', 'storage_error']),
    flow: 'F105', owner: 'W-RESULT', status: 'wired', film: null, filmFollow: null}),
  row('card.synth', 'POST', OWNERSHIP, { action: 'service_card_synthesis' }, 'native', 'service_card_synthesis', 'F087', 'J2', '2027-01-31', [G], { routeSet: false, cells: ['inv'], registryFlow: 'F105' }),
  row('job.second', 'POST', OWNERSHIP, { action: 'service_job_change' }, 'native', 'service_job_change', 'F089', 'J2', '2027-01-31', [G], { routeSet: false, cells: ['identity', 'level', 'skillPoints'], registryFlow: 'F105' }),
  row('auction.list', 'POST', OWNERSHIP, { action: 'service_auction_list' }, 'native', 'service_auction_list', 'F076', 'J2', '2027-01-31', [G], { routeSet: false, registryFlow: 'F105' }),
  row('auction.buy', 'POST', OWNERSHIP, { action: 'service_auction_buy' }, 'native', 'service_auction_buy', 'F076', 'J2', '2027-01-31', [G], { routeSet: false, cells: ['zeny', 'inv'], registryFlow: 'F105' }),
  row('auction.orderCreate', 'POST', OWNERSHIP, { action: 'service_auction_order_create' }, 'native', 'service_auction_order_create', 'F076', 'J2', '2027-01-31', [G], { routeSet: false, registryFlow: 'F105' }),
  row('auction.orderFill', 'POST', OWNERSHIP, { action: 'service_auction_order_fill' }, 'native', 'service_auction_order_fill', 'F076', 'J2', '2027-01-31', [G], { routeSet: false, registryFlow: 'F105' }),
  row('auction.cancel', 'POST', OWNERSHIP, { action: 'auction_cancel' }, 'native', 'auction_cancel', 'F076', 'J2', '2027-01-31', [G], { routeSet: false, registryFlow: 'F105' }),
  row('auction.orderCancel', 'POST', OWNERSHIP, { action: 'auction_order_cancel' }, 'native', 'auction_order_cancel', 'F076', 'J2', '2027-01-31', [G], { routeSet: false, registryFlow: 'F105' }),
  row('mail.claim', 'POST', OWNERSHIP, { action: 'service_mail_claim' }, 'native', 'service_mail_claim', 'F073', 'J2', '2027-01-31', [G], { routeSet: false, cells: ['inv', 'zeny'], registryFlow: 'F105' }),
  // The portable storage and shop (Native process_portable_open / process_portable_transact): admitted like the view commands (0 world read, one INSERT, no revision
  // compared), wherever the character is and without stopping the hunt; the content comes as the window's snapshot.
  ...['portable_open', 'portable_transact'].map(action => Object.freeze({id: action.replace('_', '.'), method: 'POST', path: OWNERSHIP, match: Object.freeze({action}), kind: 'native', native: action,
    entry: Object.freeze({gate: true}), stopFarm: false, cells: Object.freeze([]), replaces: Object.freeze([]), routeSet: false,
    reasons: Object.freeze(['invalid_payload', 'invalid_transition', 'not_found', 'ownership_conflict', 'storage_error']),
    flow: 'F105', owner: 'W-RESULT', status: 'wired', film: null, filmFollow: null})),
  // G8L-289 時裝圖鑑 (Native persistent_agent_wardrobe.cpp): admitted like the portable ones; Native checks the one bag slot or costume named, the receipt holds
  // what the command changed and the rest comes as the cw field. No revision, no stop of the hunt.
  ...WARDROBE_ACTIONS.map(action => Object.freeze({id: `wardrobe.${action.replace(/^(wardrobe|costume)_/, '').replace('_s', 'S')}`, method: 'POST', path: OWNERSHIP, match: Object.freeze({action}), kind: 'native', native: action,
    entry: Object.freeze({gate: true}), stopFarm: false, cells: Object.freeze([]), replaces: Object.freeze([]), routeSet: false,
    reasons: Object.freeze(['invalid_payload', 'invalid_transition', 'not_found', 'ownership_conflict', 'storage_error']),
    flow: 'F189', registryFlow: 'F105', owner: 'W-RESULT', status: 'wired', film: null, filmFollow: null})),
  // Sight view switch (Native process_odin_eye): 0 world read, one INSERT, the result and the eye value are pushed.
  // 諸神黃昏斷界 (Native process_odin_strike) is admitted the same way: its receipt holds every hit and when they land, the power left is the strike field.
  // odin_strike_land is its skip (process_odin_strike_land): the damage lands now; too late or not one's own = CONFIRMED with landed false.
  ...['odin_eye', 'odin_strike', 'odin_strike_land'].map(action => Object.freeze({id: `sight.${action.slice(5).replace('_l', 'L')}`, method: 'POST', path: OWNERSHIP, match: Object.freeze({action}), kind: 'native', native: action,
    entry: Object.freeze({gate: true}), stopFarm: false, cells: Object.freeze([]), replaces: Object.freeze([]), routeSet: false,
    reasons: Object.freeze(['invalid_payload', 'invalid_transition', 'not_found', 'ownership_conflict', 'storage_error']),
    flow: 'F105', owner: 'W-RESULT', status: 'wired', film: null, filmFollow: null})),
  // G8L-211 town explore (Native process_explore_move / process_explore_enter, #318): the same view-command admission as odin_eye (0 world read,
  // one INSERT, no revision compared); the walk is pushed on the sight lane and the explore field, the result only says CONFIRMED or why not.
  // direct: 'hub' (G8L-211 move direct W1, PLAN A′ §3.4): with PERSISTENT_AGENT_MOVE_DIRECT=1 on both sides the input is a hub MOVE line (0 SQL,
  // persistent-agent/move-direct.mjs); switch off or Native not declaring it, this row's DB path above runs unchanged.
  // noResultFrame (12/15 ruling V2, push-sweep): explore_move has no result frame of its own and the direct answer is ACCEPTED, never a terminal: the result is the
  // explore field (PHASE|SIGHT) and the sight position push, as rAthena's clif_parse_WalkToXY (clif.cpp:11410) has no ACK (the walk is clif_walkok, clif.cpp:2070,
  // and the position packets). MOVE_HUB_BUSY (V3) is Web's own 503 backpressure refusal when the hub write is blocked (webReasons: reason-text.json wording, not a Native code).
  ...['explore_move', 'explore_enter'].map(action => Object.freeze({id: `explore.${action.slice(8)}`, method: 'POST', path: OWNERSHIP, match: Object.freeze({action}),
    kind: 'native', native: action, entry: Object.freeze({gate: true}), stopFarm: false, cells: Object.freeze([]), replaces: Object.freeze([]), routeSet: false,
    reasons: Object.freeze(['invalid_payload', 'invalid_transition', 'not_found', 'ownership_conflict', 'storage_error']),
    flow: 'F105', owner: 'W-RESULT', status: 'wired', film: null, filmFollow: null, ...(action === 'explore_move' ? {direct: 'hub', webReasons: Object.freeze(['MOVE_HUB_BUSY']), noResultFrame: 'explore field + sight position'} : {})})),
  row('config.save', 'PUT', '/api/config', null, 'native', 'configure_supply_policy', 'F109', 'J3', '2027-01-31', [W, G, N], { cells: ['supplyRules', 'supplyForm'] }),
  row('char.release', 'POST', '/api/characters/release', null, 'native', 'release_agent', 'F023', 'J3', '2027-01-31', [W, G, N, S, C], { stopFarm: true, routeSet: false }),
]);

// The item-action form and handler share this projection, not a second action registry.
// Match BOTH method and route: synthesis and other ownership commands are not item actions.
export function itemActionsFrom(rows = COMMAND_TABLE) {
  return Object.freeze([...new Set(rows
    .filter(row => row.method === 'POST' && row.path === '/api/item-action')
    .map(row => row.match?.action).filter(action => typeof action === 'string' && action.length > 0))]);
}
export const ITEM_ACTIONS = itemActionsFrom();

export const WEB_OWN_ACTIONS = Object.freeze(COMMAND_TABLE.filter(row => row.kind === 'web' && row.protocol === 'web-own').flatMap(writeActionsOf));

// The literal paths of POST command routes (rows with routeSet) and the two regexes isPlayerCommandRoute() also accepts.
export const commandRoutes = new Set(COMMAND_TABLE.filter(entry => entry.routeSet && entry.method === 'POST').map(entry => entry.path));
// Command routes of the other write methods, as "METHOD path" (W-ADMIT-a: saving the settings is a player command too, MP M6).
export const commandRouteKeys = new Set(COMMAND_TABLE.filter(entry => entry.routeSet && entry.method !== 'POST').map(entry => `${entry.method} ${entry.path}`));
// Source of each pattern is pinned (scripts/g211-tt/pins/base-sets.json): the generic ownership route and all quest-runtime routes.
export const commandRoutePatterns = Object.freeze([/^\/api\/ro\/agents\/\d+\/ownership\/commands$/, /^\/api\/quest-runtime\//]);

// The actions the generic ownership route accepts. The three lists that live in other modules come in as arguments so this file
// stays import-free; dashboard.mjs adds the World Tree and gacha/emotion actions afterwards (unchanged).
export function ownershipActionsFrom({ AUCTION_ACTIONS, CHAT_ACTIONS, VOICE_ACTION }) {
  return Object.freeze([
    ...Object.keys(AUCTION_ACTIONS),
    'abandon', // Web transport terminal; queueOwnershipCommand handles it before Native admission.
    'claim_agent', 'release_agent', 'start_farm', 'start_navigation', 'prepare_farm_switch', 'configure_supply_policy',
    'resume_paid_farm_switch', 'world_map_teleport', 'equip_item', 'unequip_item', 'allocate_stat_point',
    'allocate_skill_point', 'reset_character_stat', 'reset_character_skill', 'use_item', 'card_insert', 'item_lock', 'talk_to_npc',
    'dialog_next', 'dialog_select', 'dialog_input', 'dialog_close', 'service_enter', 'service_shop_buy', 'service_shop_sell',
    'service_refine_item', 'refine_ten', 'service_card_synthesis', 'service_job_change', 'service_storage_deposit', 'service_storage_withdraw', 'run_server_command', 'cancel_task',
    'stop', 'stop_farm', 'odin_eye', 'odin_strike', 'odin_strike_land', 'explore_move', 'explore_enter', 'portable_open', 'portable_transact', ...WARDROBE_ACTIONS,
    // G8L-71 / G8L-239 / G8L-240 / G8L-241 / G8L-251: server-constructed only; see submitPublicChat.
    ...CHAT_ACTIONS,
    VOICE_ACTION, // G8L-244
  ]);
}
