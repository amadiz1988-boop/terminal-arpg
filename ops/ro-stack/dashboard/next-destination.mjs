// G8L-211 W-NEXTDEST (PLAN g211-supply-next-dest §4.1; Native PR #90 N-NEXTDEST + fix1/fix2): which rainbow-bridge presses Native decides.
// The Web does not judge the result: it names the destination and says "Native decides" (intentVersion 2); Native answers from its own
// state and the terminal comes back as a push (CONFIRMED NEXT_DESTINATION_SET / REJECTED <reason>). Pure functions, memory only.
export const NEXT_DEST_INTENT_VERSION = 2;
export const NEXT_DEST_FARM_REASON = 'WORLD_MAP_NEXT_DESTINATION_QUEUED';
const HUB_MAP = 'g8l_hub';

// Native runtime phases of a supply journey (own supply, the player's switch journey, death return). In these the Web must not stop the
// character (a stop cancels the supply) and cannot judge the answer: Native sets the next destination (farm map) or interrupts (town).
const JOURNEY_PHASES = new Set(['SUPPLY', 'INVENTORY_MAINTENANCE', 'RETURN_TO_FARM',
  'DEATH_TOWN_MAINTENANCE', 'DEATH_RETURN_IN_PROGRESS', 'DEATH_RETURN_WAITING_COOLDOWN']);
// An own-supply journey that is blocked and waits for its retry keeps the character in AUTO_FARM (Native m1_journey_pending). The same
// phase names under PERSISTENT_IDLE are a standby with a blocked parent: no journey, the Web's own supply decision (prepare_farm_switch).
const RETRY_PHASES = new Set(['SUPPLY_HOME_REQUIRED', 'RECOVERY_BLOCKED', 'INVENTORY_CAPACITY_BLOCKED', 'INV_MAINT_BLOCKED']);

// mirror: the relay mirror's `f` (Native fields phase/mode/owner/own/rev). 'native' | 'legacy' (the existing path decides) | 'unavailable'.
export function nativeTravelRoute({ kind, mapId, mirror, owner }) {
  if (kind !== 'farm' && kind !== 'town') return 'legacy';
  if (kind === 'town' && mapId === HUB_MAP) return 'legacy'; // the world tree has its own path
  // No mirror: a farm press cannot be judged and a guess could stop a supply (the old path stops first). A town press takes the existing path.
  if (!mirror || typeof mirror !== 'object') return kind === 'farm' ? 'unavailable' : 'legacy';
  if (mirror.owner !== owner || mirror.own !== owner) return 'legacy';
  if (kind === 'town') return 'native'; // Native stops a supply / farm / walk and teleports in one admission, or refuses before changing anything
  if (JOURNEY_PHASES.has(mirror.phase) && (mirror.mode === 'PERSISTENT_IDLE' || mirror.mode === 'AUTO_FARM')) return 'native';
  if (RETRY_PHASES.has(mirror.phase) && mirror.mode === 'AUTO_FARM') return 'native';
  return 'legacy';
}

// The payload of the one command. No supplyPolicy / farmRules: the journey keeps its own (Native answers farmRules with FARM_INTENT_INVALID).
// An authored landing is sent as it is; without one Native picks the landing (0,0).
export function nativeTravelPayload(row, kind, mapId) {
  return { targetMap: mapId, kind, anchorX: row?.landing?.x ?? 0, anchorY: row?.landing?.y ?? 0, intentVersion: NEXT_DEST_INTENT_VERSION };
}
