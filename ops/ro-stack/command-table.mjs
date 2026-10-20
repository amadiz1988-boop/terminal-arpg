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
export const LEGACY_REASONS = Object.freeze(['waits-native', 'reads-world', 'not-gated', 'no-native-result', 'stop-first-in-web',
  'no-reason-text', 'not-in-commandRoutes']);

const W = 'waits-native', R = 'reads-world', G = 'not-gated', N = 'no-native-result', S = 'stop-first-in-web', C = 'not-in-commandRoutes';
const HANDLER = Object.freeze({ file: 'ops/ro-stack/dashboard.mjs', dashboardFn: 'handleDashboardRequest' });
const GACHA_HANDLER = Object.freeze({ file: 'ops/ro-stack/gacha-transaction.mjs', dashboardFn: 'handleGachaRequest' });
const OWNERSHIP = '/api/ro/agents/:id/ownership/commands';

// until: owner pack's date in MASTER-PLAN §5.2 (B), 2026; RETIRE rows (dead code, deleted not wired) share the earliest.
const row = (id, method, path, match, kind, native, flow, owner, until, legacy, extra = {}) => Object.freeze({
  id, method, path, match, kind, native, entry: extra.entry ?? HANDLER, stopFarm: extra.stopFarm ?? false,
  cells: Object.freeze(extra.cells ?? []), reasons: kind === 'web' ? Object.freeze([]) : 'auto', replaces: Object.freeze([]),
  routeSet: extra.routeSet ?? true, flow, owner, status: 'legacy', until: `2026-${until}`, legacy: Object.freeze(legacy),
});

export const COMMAND_TABLE = Object.freeze([
  row('item.use', 'POST', '/api/item-action', { action: 'use' }, 'native', 'use_item', 'F030', 'J1', '11-17', [W, G, N, S], { stopFarm: 'only-602', cells: ['inv', 'invTotal', 'weight'] }),
  row('item.equip', 'POST', '/api/item-action', { action: 'equip' }, 'native', 'equip_item', 'F031', 'J1', '11-17', [G, N], { cells: ['inv', 'equip', 'derivedStats'] }),
  row('item.unequip', 'POST', '/api/item-action', { action: 'unequip' }, 'native', 'unequip_item', 'F032', 'J1', '11-17', [G, N], { cells: ['inv', 'equip', 'derivedStats'] }),
  row('item.card', 'POST', '/api/item-action', { action: 'card' }, 'native', 'card_insert', 'F033', 'J1', '11-17', [G, N], { cells: ['inv', 'equip'] }),
  row('social.chat', 'POST', '/api/social', { action: 'chat' }, 'native', 'social_chat', 'F061', 'J3', '11-17', [G, N]),
  row('social.emotion', 'POST', '/api/social', { action: 'emotion' }, 'native', 'social_emotion', 'F063', 'J3', '11-17', [G, N]),
  row('stat.allocate', 'POST', '/api/status-point', null, 'native', 'allocate_stat_point', 'F040', 'J1', '11-17', [W, R, G, N], { cells: ['stat', 'statusPoint'] }),
  row('skill.allocate', 'POST', '/api/skill-point', null, 'native', 'allocate_skill_point', 'F050', 'J1', '11-17', [R, G, N], { cells: ['skillPoints', 'skills'] }),
  row('skill.automation', 'POST', '/api/skill-automation', null, 'web', null, 'F052', 'W2-F', '10-30', [R, G]),
  row('supply.cycle', 'POST', '/api/supply-cycle', null, 'native', 'configure_supply_policy', 'F108', 'J3', '11-17', [W, R, G, N], { cells: ['supplyRules', 'supplyForm'] }),
  row('hunt.target', 'POST', '/api/grind-target', null, 'native', 'prepare_farm_switch', 'F102', 'W-HUNT', '11-03', [W, R, G, N, S], { stopFarm: true, cells: ['grind'] }),
  row('travel.town', 'POST', '/api/world-map-teleport', null, 'native', 'world_map_teleport', 'F101', 'W-HUNT', '11-03', [W, R, G, N, S], { stopFarm: true, cells: ['location', 'minimap'] }),
  row('savepoint.set', 'POST', '/api/saved-town', null, 'native', 'set_saved_town', 'F106', 'RETIRE', '11-03', [R, G, N]),
  row('job.first', 'POST', '/api/job-change', null, 'native', 'talk_to_npc', 'F090', 'J3', '11-17', [G, N], { cells: ['jobChange'] }),
  row('job.target', 'POST', '/api/job-target', null, 'web', null, 'F091', 'RETIRE', '11-03', [G]),
  row('npc.dialog', 'POST', '/api/npc-dialog', null, 'native', 'talk_to_npc', 'F099', 'J3', '11-17', [R, G, N]),
  row('char.reset', 'POST', '/api/character-reset', null, 'native', 'reset_character_stat', 'F043', 'J1', '11-17', [W, G, N, S], { stopFarm: true, cells: ['stat', 'statusPoint', 'skills'] }),
  row('farm.start', 'POST', '/api/automation', { action: 'start' }, 'native', 'start_farm', 'F110', 'W-HUNT', '11-03', [W, R, G, N, S], { stopFarm: true, cells: ['automation', 'afk'] }),
  row('farm.stop', 'POST', '/api/automation', { action: 'stop' }, 'native', 'stop_farm', 'F110', 'J3', '11-17', [W, R, G, N], { cells: ['automation', 'afk'] }),
  // F159: the route answers 409 onboarding_retired for every character (dashboard.mjs "novice onboarding retired"), i.e. a
  // quest-only entry: Q6 -> RETIRE (not J3).
  row('onboarding.resume', 'POST', '/api/onboarding/resume', null, 'native', 'start_quest', 'F159', 'RETIRE', '11-03', [G, N]),
  row('onboarding.advance', 'POST', '/api/onboarding/advance', null, 'web', null, 'F097', 'RETIRE', '11-03', [G]),
  row('onboarding.graduate', 'POST', '/api/onboarding/graduate', null, 'web', null, 'F097', 'RETIRE', '11-03', [G]),
  row('eden.enroll', 'POST', '/api/eden/enroll', null, 'native', 'start_quest', 'F098', 'W2-F', '10-30', [G, N]),
  row('eden.task', 'POST', '/api/eden/task', null, 'native', 'start_quest', 'F098', 'W2-F', '10-30', [G, N]),
  row('gacha.draw', 'POST', '/api/gacha/draw', null, 'native', 'service_gacha_draw', 'F093', 'J2', '11-10', [G, N], { entry: GACHA_HANDLER, cells: ['inv'] }),
  row('gacha.redeem', 'POST', '/api/gacha/redeem', null, 'native', 'service_gacha_redeem', 'F093', 'J2', '11-10', [G, N], { entry: GACHA_HANDLER, cells: ['inv'] }),
  // F096 closed-test quests: dead code (the user does not run quests) -> RETIRE deletes the routes (Q6).
  row('quest.jobCommit', 'POST', '/api/quest-runtime/job-commit', null, 'native', 'start_quest_sequence', 'F096', 'RETIRE', '11-03', [G, N]),
  row('quest.careerTarget', 'POST', '/api/quest-runtime/career-target', null, 'web', null, 'F096', 'RETIRE', '11-03', [G, C], { routeSet: false }),
  row('quest.jobAction', 'POST', '/api/quest-runtime/job-action', null, 'native', null, 'F096', 'RETIRE', '11-03', [G, N, C], { routeSet: false }),
  row('assassin.commit', 'POST', '/api/assassin-quest/commit', null, 'native', null, 'F096', 'RETIRE', '11-03', [G, N]),
  row('assassin.action', 'POST', '/api/assassin-quest/action', null, 'native', null, 'F096', 'RETIRE', '11-03', [G, N]),
  row('quest.dispatch', 'POST', '/api/quest-runtime/dispatch', null, 'native', 'start_quest', 'F096', 'RETIRE', '11-03', [R, G, N]),
  // The generic ownership route (one URL, `action` in the body). Browser-built actions only; the server-built ones
  // (claim_agent, start_farm, chat...) belong to the row whose entry creates them (PLAN §3.1 note, W-GATE Q7).
  row('svc.enter', 'POST', OWNERSHIP, { action: 'service_enter' }, 'native', 'service_enter', 'F105', 'J2', '11-10', [G, N], { routeSet: false }),
  row('svc.savePoint', 'POST', OWNERSHIP, { action: 'service_save_point' }, 'native', 'service_save_point', 'F105', 'J2', '11-10', [G, N], { routeSet: false }),
  row('svc.transport', 'POST', OWNERSHIP, { action: 'service_transport' }, 'native', 'service_transport', 'F105', 'J2', '11-10', [G, N], { routeSet: false }),
  row('shop.buy', 'POST', OWNERSHIP, { action: 'service_shop_buy' }, 'native', 'service_shop_buy', 'F081', 'J2', '11-10', [G, N], { routeSet: false, cells: ['inv', 'zeny', 'weight'] }),
  row('shop.sell', 'POST', OWNERSHIP, { action: 'service_shop_sell' }, 'native', 'service_shop_sell', 'F081', 'J2', '11-10', [G, N], { routeSet: false, cells: ['inv', 'zeny', 'weight'] }),
  row('storage.deposit', 'POST', OWNERSHIP, { action: 'service_storage_deposit' }, 'native', 'service_storage_deposit', 'F083', 'J2', '11-10', [G, N], { routeSet: false, cells: ['inv', 'weight'] }),
  row('storage.withdraw', 'POST', OWNERSHIP, { action: 'service_storage_withdraw' }, 'native', 'service_storage_withdraw', 'F083', 'J2', '11-10', [G, N], { routeSet: false, cells: ['inv', 'weight'] }),
  row('refine.item', 'POST', OWNERSHIP, { action: 'service_refine_item' }, 'native', 'service_refine_item', 'F085', 'J2', '11-10', [G, N], { routeSet: false, cells: ['inv', 'equip'] }),
  row('card.synth', 'POST', OWNERSHIP, { action: 'service_card_synthesis' }, 'native', 'service_card_synthesis', 'F087', 'J2', '11-10', [G, N], { routeSet: false, cells: ['inv'] }),
  row('job.second', 'POST', OWNERSHIP, { action: 'service_job_change' }, 'native', 'service_job_change', 'F089', 'J2', '11-10', [G, N], { routeSet: false, cells: ['identity', 'level', 'skillPoints'] }),
  row('auction.list', 'POST', OWNERSHIP, { action: 'service_auction_list' }, 'native', 'service_auction_list', 'F076', 'J2', '11-10', [G, N], { routeSet: false }),
  row('auction.buy', 'POST', OWNERSHIP, { action: 'service_auction_buy' }, 'native', 'service_auction_buy', 'F076', 'J2', '11-10', [G, N], { routeSet: false, cells: ['zeny', 'inv'] }),
  row('auction.orderCreate', 'POST', OWNERSHIP, { action: 'service_auction_order_create' }, 'native', 'service_auction_order_create', 'F076', 'J2', '11-10', [G, N], { routeSet: false }),
  row('auction.orderFill', 'POST', OWNERSHIP, { action: 'service_auction_order_fill' }, 'native', 'service_auction_order_fill', 'F076', 'J2', '11-10', [G, N], { routeSet: false }),
  row('auction.cancel', 'POST', OWNERSHIP, { action: 'auction_cancel' }, 'native', 'auction_cancel', 'F076', 'J2', '11-10', [G, N], { routeSet: false }),
  row('auction.orderCancel', 'POST', OWNERSHIP, { action: 'auction_order_cancel' }, 'native', 'auction_order_cancel', 'F076', 'J2', '11-10', [G, N], { routeSet: false }),
  row('mail.claim', 'POST', OWNERSHIP, { action: 'service_mail_claim' }, 'native', 'service_mail_claim', 'F073', 'J2', '11-10', [G, N], { routeSet: false, cells: ['inv', 'zeny'] }),
  row('config.save', 'PUT', '/api/config', null, 'native', 'configure_supply_policy', 'F109', 'J3', '11-17', [W, G, N, C], { routeSet: false, cells: ['supplyRules', 'supplyForm'] }),
  row('char.release', 'POST', '/api/characters/release', null, 'native', 'release_agent', 'F023', 'J3', '11-17', [W, G, N, S, C], { stopFarm: true, routeSet: false }),
]);

// The literal paths of POST command routes (rows with routeSet) and the two regexes isPlayerCommandRoute() also accepts.
export const commandRoutes = new Set(COMMAND_TABLE.filter(entry => entry.routeSet && entry.method === 'POST').map(entry => entry.path));
// Source of each pattern is pinned (scripts/g211-tt/pins/base-sets.json): the generic ownership route and all quest-runtime routes.
export const commandRoutePatterns = Object.freeze([/^\/api\/ro\/agents\/\d+\/ownership\/commands$/, /^\/api\/quest-runtime\//]);

// The actions the generic ownership route accepts. The three lists that live in other modules come in as arguments so this file
// stays import-free; dashboard.mjs adds the World Tree and gacha/emotion actions afterwards (unchanged).
export function ownershipActionsFrom({ AUCTION_ACTIONS, CHAT_ACTIONS, VOICE_ACTION }) {
  return Object.freeze([
    ...Object.keys(AUCTION_ACTIONS),
    'claim_agent', 'release_agent', 'start_farm', 'start_navigation', 'prepare_farm_switch', 'configure_supply_policy',
    'resume_paid_farm_switch', 'world_map_teleport', 'set_saved_town', 'equip_item', 'unequip_item', 'allocate_stat_point',
    'allocate_skill_point', 'reset_character_stat', 'reset_character_skill', 'use_item', 'card_insert', 'talk_to_npc',
    'dialog_next', 'dialog_select', 'dialog_input', 'dialog_close', 'service_enter', 'service_shop_buy', 'service_shop_sell',
    'service_refine_item', 'service_card_synthesis', 'service_job_change', 'service_storage_deposit', 'service_storage_withdraw',
    'service_save_point', 'service_transport', 'start_quest', 'start_quest_sequence', 'run_server_command', 'cancel_task',
    'stop', 'stop_farm',
    // G8L-71 / G8L-239 / G8L-240 / G8L-241 / G8L-251: server-constructed only; see submitPublicChat.
    ...CHAT_ACTIONS,
    VOICE_ACTION, // G8L-244
  ]);
}
