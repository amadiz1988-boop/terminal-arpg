// Life Director: the character's voice for the intent panel (G8L-85).
//
// Turns decisions and PA command results into short first-person lines with
// fixed templates (no LLM). Rules:
// - DIEGETIC_IDENTITY_RULE: the character never mentions a player, an
//   operator, being controlled, waiting or being taken over.
// - A line about something that happened is written only after Native
//   confirmed it (arrival after CONFIRMED); requests are intent.
// - No numbers from hidden parameters, no internal reason codes in text.
// World travel is narrated as help from the travel keeper (user decision
// 2026-09-29); the name lives in one place.

export const TRAVEL_HELPER_NAME = '海姆·馬斯克·達爾';
// World Tree hub (Native g8l_hub, displayed 伊格德拉希爾(世界樹)). Every trip
// there, for a service or to socialize, is narrated as the keeper's help.
export const HUB_MAP = 'g8l_hub';
export const HUB_NAME = '世界樹';
export const HUB_SERVICE_WHO = Object.freeze({ MERCHANT: '商人', KAFRA: '倉庫', REFINE: '精煉師' });
export const FORBIDDEN_WORDS = Object.freeze(['玩家', '控制', '接手', '操作', '操控', '被控', '等你', '主人']);

const name = (mapNames, map) => (map === HUB_MAP ? HUB_NAME : mapNames?.[map] ?? map);
const sociable = (t) => (t?.sociability ?? 0.5) >= 0.6;
const quiet = (t) => (t?.sociability ?? 0.5) <= 0.4;
const cautious = (t) => (t?.risk ?? 0.5) <= 0.4;

const REJECT_LINES = Object.freeze({
  WORLD_MAP_TELEPORT_COOLDOWN: () => `${TRAVEL_HELPER_NAME}要我稍等一下再出發`,
  INSUFFICIENT_ZENY: () => `盤纏不夠，${TRAVEL_HELPER_NAME}沒辦法送我`,
  SUPPLY_REQUIRED: () => '補給不夠，先整理一下再出發',
});

export function travelRequestLine(payload, mapNames) {
  const place = name(mapNames, payload.targetMap);
  if (payload.targetMap === HUB_MAP) return `請求${TRAVEL_HELPER_NAME}協助，前往${HUB_NAME}`;
  return payload.kind === 'town'
    ? `請求${TRAVEL_HELPER_NAME}協助，傳送回${place}`
    : `請求${TRAVEL_HELPER_NAME}協助，傳送至${place}`;
}

// service_enter to the World Tree: summon the keeper from another map; inside
// the hub the character simply walks over.
export function serviceRequestLine(serviceKind, currentMap) {
  const who = HUB_SERVICE_WHO[serviceKind];
  if (!who) return null;
  return currentMap === HUB_MAP
    ? `走去${HUB_NAME}的${who}那裡`
    : `請求${TRAVEL_HELPER_NAME}協助，前往${HUB_NAME}找${who}`;
}

export function travelArrivalLine(map, mapNames) {
  return `在${TRAVEL_HELPER_NAME}的協助下，抵達${name(mapNames, map)}`;
}

// before: state before this pass; next: state after; decision: policy result;
// command: the command actually enqueued (after permissions) or null;
// observation: this pass's observation. Returns [{ kind, text, sourceReason }].
export function voiceLines({ before, next, decision, command, observation, dayReasons = [] }) {
  const lines = [];
  const mapNames = observation?.mapNames ?? {};
  const t = next?.genesis?.temperament ?? {};
  const reasons = decision?.reasons ?? [];
  const add = (kind, text, sourceReason) => { if (text) lines.push({ kind, text, sourceReason }); };

  if (dayReasons.some((r) => r.startsWith('DAY_PLAN:')) && next?.dayPlan?.reason)
    add('PLAN', next.dayPlan.reason, 'DAY_PLAN');

  const travel = before?.voice?.travel;
  const status = observation?.pendingCommand?.status;
  if (travel && before?.pendingCommand?.commandId && before.pendingCommand.commandId === travel.commandId) {
    // A hub service entry counts as travel only when Native moved the
    // character across maps (receipt entryMode CROSS_MAP).
    const crossed = travel.action !== 'service_enter' || observation.pendingCommand?.result?.entryMode === 'CROSS_MAP';
    if (status === 'CONFIRMED' && crossed) add('THOUGHT', travelArrivalLine(travel.map, mapNames), 'TRAVEL_ARRIVED');
    else if (status === 'REJECTED') {
      const line = REJECT_LINES[observation.pendingCommand.reason];
      if (line) add('THOUGHT', line(), `TRAVEL_REJECTED:${observation.pendingCommand.reason}`);
    }
  }

  if (reasons.includes('DEATH_RECOVERED'))
    add('THOUGHT', reasons.includes('HUNT_MAP_CHANGED') ? (cautious(t) ? '那裡太危險了，換個地方吧' : '剛剛倒下了，換個地方再來') : '剛剛倒下了，整理一下再出發', 'DEATH_RECOVERED');
  if (reasons.some((r) => r.startsWith('GOAL_BLOCKED')))
    add('THOUGHT', '這樣行不通，先換個做法', 'GOAL_BLOCKED');
  const reflex = Boolean(observation?.live?.reflexActive);
  if (reflex && !before?.voice?.reflex)
    add('THOUGHT', '東西快用完了，先回城補一下', 'SUPPLY_TRIP');
  if (reasons.includes('SOCIAL_BREAK_DUE'))
    add('THOUGHT', sociable(t) ? '打了好一陣子，回城找人聊聊天' : quiet(t) ? '打了好一陣子，回城安靜休息一下' : '打了好一陣子，回城休息一下', 'SOCIAL_BREAK');
  if (reasons.includes('SOCIAL_BREAK_COMPLETE') && reasons.includes('RESUME_PARENT_GOAL'))
    add('THOUGHT', '休息夠了，回去繼續狩獵', 'RESUME_HUNT');

  if (command?.action === 'world_map_teleport')
    add('THOUGHT', travelRequestLine(command.payload, mapNames), `TRAVEL_REQUEST:${command.payload.kind}`);
  if (command?.action === 'service_enter')
    add('THOUGHT', serviceRequestLine(command.payload?.serviceKind, observation?.live?.map), `HUB_SERVICE:${command.payload?.serviceKind}`);

  const last = before?.voice?.lastText ?? null;
  return lines.filter((l, i) => !(i === 0 && l.text === last) && !FORBIDDEN_WORDS.some((w) => l.text.includes(w)));
}

// Voice memory kept in state.voice: pending travel, reflex edge, last line.
export function nextVoiceState({ before, command, commandId, observation, lines }) {
  const voice = { ...(before?.voice ?? {}) };
  voice.reflex = Boolean(observation?.live?.reflexActive);
  if (command?.action === 'world_map_teleport') voice.travel = { action: command.action, map: command.payload.targetMap, kind: command.payload.kind, commandId };
  if (command?.action === 'service_enter') voice.travel = { action: command.action, map: HUB_MAP, kind: command.payload?.serviceKind, commandId };
  if (lines.length) voice.lastText = lines[lines.length - 1].text;
  return voice;
}
