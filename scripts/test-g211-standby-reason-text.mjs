// G8L-211 standby-text: every standbyReason Native can push must have a Chinese sentence on the base chain.
// The standby notice reads ReasonText.known(code, 'base') (state-delta.js knownReasonText). A miss stays blank,
// so the player only sees the title 待機中. The generator does not require a sentence for a non-REJECT code,
// which is why these gaps exist. This list is the codes live_standby_reason can put on the wire
// (origin/main persistent_agent.cpp:19479): the phase equals death_block_reason, INVENTORY_CAPACITY_BLOCKED's
// inventory_block_reason, or last_goal_blocked_reason / the persisted STANDBY marker while the phase is
// RECOVERY_BLOCKED, INV_MAINT_BLOCKED, SUPPLY_HOME_REQUIRED or IDLE.
// Display only. No game rule changes. STANDBY_TEXT_DROP=<code> removes one sentence to prove the guard.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = (rel) => readFileSync(new URL('../' + rel, import.meta.url), 'utf8');

// One entry per code live_standby_reason can emit. Citations are ghost-island-rathena origin/main.
const PUSHED = Object.freeze([
  // The five sentences Native itself writes (note_goal_blocked). Already in scopes.standby.
  ['STORAGE_FULL', 'src/map/persistent_agent.cpp:6941'],
  ['SUPPLY_RETRY_EXHAUSTED', 'src/map/persistent_agent.cpp:6941'],
  ['STORAGE_ITEM_REJECTED', 'src/map/persistent_agent.cpp:6942'],
  ['INVENTORY_FULL_NO_STORAGE', 'src/map/persistent_agent.cpp:6942'],
  ['INVENTORY_FULL_NOTHING_STORABLE', 'src/map/persistent_agent.cpp:6943'],
  // Bow/gun farming stops and parks (farm_park_standby) when the equipped ammo cannot be used.
  ['AMMO_REQUIRED', 'src/map/persistent_agent.cpp:3814'],
  ['AMMO_UNAVAILABLE', 'src/map/persistent_agent.cpp:3816'],
  ['AMMO_TYPE_MISMATCH', 'src/map/persistent_agent.cpp:3823'],
  // Supply and relocation failures that park the farm (farm_park_standby / relocate_fail_safe).
  ['SUPPLY_POLICY_UNAVAILABLE', 'src/map/persistent_agent.cpp:7265'],
  ['SUPPLY_SERVICE_UNAVAILABLE', 'src/map/persistent_agent.cpp:7327'],
  ['SUPPLY_TARGET_NOT_REACHED', 'src/map/persistent_agent.cpp:7777'],
  ['RELOCATION_FAILED', 'src/map/persistent_agent.cpp:7464'],
  ['RELOCATION_LEG_INVALID', 'src/map/persistent_agent.cpp:7823'],
  ['RELOCATION_RESUME_FARM_FAILED', 'src/map/persistent_agent.cpp:7794'],
  ['POST_DEATH_RESUME_FARM_FAILED', 'src/map/persistent_agent.cpp:7815'],
  ['SUPPLY_INTENT_PERSIST_FAILED', 'src/map/persistent_agent.cpp:9937'],
  // A service failure string is parked as-is (relocate_fail_safe of execute_service's return).
  ['REFINE_RESULT_UNKNOWN', 'src/map/persistent_agent.cpp:6539'],
  ['OVERWEIGHT', 'src/map/persistent_agent.cpp:6586'],
  ['STALE_STORAGE_GENERATION', 'src/map/persistent_agent.cpp:6677'],
  ['STORAGE_RESULT_UNKNOWN', 'src/map/persistent_agent.cpp:6685'],
  // Navigation of a relocation leg fails into relocate_fail_safe (legs 4 and 5 become SUPPLY_SERVICE_ROUTE_FAILED).
  ['NAVIGATION_DEAD', 'src/map/persistent_agent.cpp:18601'],
  ['ROUTE_TIMEOUT', 'src/map/persistent_agent.cpp:18605'],
  ['MAP_ATTACH_FAILED', 'src/map/persistent_agent.cpp:18609'],
  ['UNEXPECTED_MAP', 'src/map/persistent_agent.cpp:18656'],
  ['INVALID_DESTINATION', 'src/map/persistent_agent.cpp:18660'],
  ['ROUTE_PORTAL_UNREACHABLE', 'src/map/persistent_agent.cpp:18671'],
  ['SAME_MAP_PORTAL_DESTINATION_MISSING', 'src/map/persistent_agent.cpp:18685'],
  ['STUCK_RETRY_EXHAUSTED', 'src/map/persistent_agent.cpp:18749'],
  ['PATH_RETRY_EXHAUSTED', 'src/map/persistent_agent.cpp:18749'],
  // Death and maintenance blocks. The phase becomes the reason, so the push is the reason itself.
  ['DEATH_MAINTENANCE_UNAVAILABLE', 'src/map/persistent_agent.cpp:18988'],
  ['FREQUENT_DEATH_STANDBY', 'src/map/persistent_agent.cpp:5054'],
  ['DEATH_RETURN_FUNDS_BLOCKED', 'src/map/persistent_agent_hunt_safety.hpp:209'],
  ['DEATH_MAINTENANCE_INTENT_PERSIST_FAILED', 'src/map/persistent_agent.cpp:13176'],
  ['DEATH_RESPAWN_IDLE', 'src/map/persistent_agent.cpp:5077'],
  ['DEATH_RETURN_BLOCKED', 'src/map/persistent_agent_afk_restore.inc:159'],
  // Weight at the major-overweight status makes the phase INVENTORY_CAPACITY_BLOCKED.
  ['INVENTORY_MAJOR_OVERWEIGHT', 'src/map/persistent_agent.cpp:19030'],
  // Restart and restore. A bad marker, an unreadable farm, or a confirmed quarantine readmission.
  ['AUTO_FARM_RESTORE_INVALID', 'src/map/persistent_agent.cpp:8978'],
  ['FARM_RESTORE_INVALID', 'src/map/persistent_agent_state.cpp:1341'],
  ['SUPPLY_RESTART_INTENT_INVALID', 'src/map/persistent_agent_afk_restore.inc:189'],
  ['QUARANTINE_READMISSION_CONFIRMED', 'src/map/persistent_agent.cpp:8884'],
  // Combat recovery with no legal action, and a chase that never moved.
  ['RECOVERY_BLOCKED_NO_LEGAL_ACTION', 'src/map/persistent_agent_survival.inc:161'],
  ['FARM_CHASE_NO_PROGRESS', 'src/map/persistent_agent.cpp:3667'],
  // The first hunt and a farm return that cannot start.
  ['ACCOUNT_AUTOMATION_LIMIT', 'src/map/persistent_agent.cpp:9357'],
  ['INITIAL_HUNT_RULES_INVALID', 'src/map/persistent_agent.cpp:9365'],
  ['FARM_INTENT_INVALID', 'src/map/persistent_agent.cpp:9365'],
  ['INITIAL_HUNT_OFF_TARGET', 'src/map/persistent_agent.cpp:9369'],
  ['INITIAL_HUNT_SUPPLY_REQUIRED', 'src/map/persistent_agent.cpp:9376'],
]);

function baseChain(table) {
  const covered = new Set(Object.keys(table.text));
  for (const scope of table.chains.base) if (scope !== 'base') for (const code of Object.keys(table.scopes[scope] ?? {})) covered.add(code);
  return covered;
}

test('Native 會推的每個 standbyReason，base 鏈都有一句中文，而且句子裡沒有英文碼', () => {
  const table = JSON.parse(read('ops/ro-stack/dashboard/reason-text.json'));
  const drop = process.env.STANDBY_TEXT_DROP;
  if (drop) delete table.text[drop];
  const covered = baseChain(table);
  const missing = PUSHED.filter(([code]) => !covered.has(code)).map(([code, at]) => `${code} (${at})`);
  assert.deepEqual(missing, [], `待機畫面看不到中文:\n${missing.join('\n')}`);
  const context = { setTimeout, clearTimeout, AbortController, console };
  context.globalThis = context;
  vm.runInNewContext(read('ops/ro-stack/dashboard/state-delta.js'), context);
  for (const [code] of PUSHED) {
    const sentence = drop === code ? undefined : context.StateDelta.knownReasonText(code);
    assert.equal(typeof sentence, 'string', `${code} 的 knownReasonText`);
    assert.match(sentence, /[一-鿿]/, code);
    assert.doesNotMatch(sentence, /[A-Z_]{4,}/, `${code}: ${sentence}`);
  }
});
