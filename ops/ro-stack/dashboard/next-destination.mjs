// G8L-211 W-NEXTDEST (PLAN g211-supply-next-dest §4.1; Native PR #90 N-NEXTDEST + fix1/fix2): which rainbow-bridge presses Native decides.
// The Web does not judge the result: it names the destination and says "Native decides" (intentVersion 2); Native answers from its own
// state and the terminal comes back as a push (CONFIRMED NEXT_DESTINATION_SET / REJECTED <reason>). Pure functions, memory only.
export const NEXT_DEST_INTENT_VERSION = 2;
export const NEXT_DEST_FARM_REASON = 'WORLD_MAP_NEXT_DESTINATION_QUEUED';
const HUB_MAP = 'g8l_hub';

// A farm press is Native-decided exactly while Native says a supply journey is pending: its PHASE field `dest` {map, by} is non-null only under
// m1_journey_pending (own supply, the player's switch, a death return, a blocked own supply waiting for its retry), the condition under which Native sets the
// journey's next destination instead of stopping anything. The phase NAME is not that signal: Native reports SUPPLY_HOME_REQUIRED / INV_MAINT_BLOCKED /
// INVENTORY_CAPACITY_BLOCKED / RECOVERY_BLOCKED / RETURN_TO_FARM for a plain AUTO_FARM as well (no journey), and there Native takes its farm_interrupt branch
// (R0 SUPPLY_REQUIRED "press again", or stop + teleport at once) that no Web step follows; those presses stay on the existing path, which judges the supply
// itself (prepare_farm_switch) and ends in the same place for the player. Single truth = what Native pushed (connection rule: one source).
export const journeyPending = (dest) => Boolean(dest) && typeof dest === 'object' && !Array.isArray(dest) && typeof dest.map === 'string' && dest.map.length > 0;

// mirror: the relay mirror's `f` (Native fields phase/mode/owner/own/rev/dest). 'native' | 'legacy' (the existing path decides) | 'unavailable'.
export function nativeTravelRoute({ kind, mapId, mirror, owner }) {
  if (kind !== 'farm' && kind !== 'town') return 'legacy';
  if (kind === 'town' && mapId === HUB_MAP) return 'legacy'; // the world tree has its own path
  // No mirror: a farm press cannot be judged and a guess could stop a supply (the old path stops first). A town press takes the existing path.
  if (!mirror || typeof mirror !== 'object') return kind === 'farm' ? 'unavailable' : 'legacy';
  if (mirror.owner !== owner || mirror.own !== owner) return 'legacy';
  if (kind === 'town') return 'native'; // Native stops a supply / farm / walk and teleports in one admission, or refuses before changing anything
  return journeyPending(mirror.dest) ? 'native' : 'legacy';
}

// The payload of the one command. No supplyPolicy / farmRules: the journey keeps its own (Native answers farmRules with FARM_INTENT_INVALID).
// An authored landing is sent as it is; without one Native picks the landing (0,0).
export function nativeTravelPayload(row, kind, mapId) {
  return { targetMap: mapId, kind, anchorX: row?.landing?.x ?? 0, anchorY: row?.landing?.y ?? 0, intentVersion: NEXT_DEST_INTENT_VERSION };
}
