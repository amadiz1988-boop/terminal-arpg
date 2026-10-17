// SERVICE_ENTER_V1: Native chooses the destination and owns travel/readiness.
import {WORLD_TREE_ENTRY_KINDS} from './world-tree/registry.generated.mjs';
// Generated World Tree kinds are only the OPEN services with a READY handler.
export const SERVICE_KINDS = Object.freeze(['MERCHANT', 'REFINE', 'KAFRA', 'CARD_SYNTHESIS', 'JOB_CHANGE', 'AUCTION', ...WORLD_TREE_ENTRY_KINDS]);
export const SERVICE_HUB_MAP = 'g8l_hub';
// Presentation hint only. The submitted intent never contains a destination.
export function serviceEntryPresentation(controller, charId) {
  const live = controller?.liveStatus;
  if (controller?.charId !== charId || controller.available !== true ||
      controller.controller !== 'SERVER_AGENT' || controller.ownershipState !== 'SERVER_AGENT' ||
      controller.agentEnabled !== true || live?.fresh !== true || live.resident !== true ||
      !Number.isSafeInteger(controller.revision) || live.revision !== controller.revision ||
      typeof live.map !== 'string' || !live.map) return 'DEFERRED';
  return live.map === SERVICE_HUB_MAP ? 'LOCAL' : 'FULL';
}
const int = (n, min = 0) => Number.isSafeInteger(n) && n >= min;
const uuid = s => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s);
export function serviceEntryPayload(body) {
  if (!body || Object.keys(body).some(k => !['action','commandId','expectedRevision','serviceKind'].includes(k)) ||
      body.action !== 'service_enter' || !uuid(body.commandId) || !int(body.expectedRevision) ||
      !SERVICE_KINDS.includes(body.serviceKind)) throw Error('SERVICE_ENTRY_INTENT_INVALID');
  return {serviceKind: body.serviceKind};
}
export function parseServiceEntryReceipt(r) {
  if (!r || r.operation !== 'SERVICE_ENTER' || r.status !== 'CONFIRMED' || !uuid(r.commandId) ||
      !SERVICE_KINDS.includes(r.serviceKind) || typeof r.npcName !== 'string' || !r.npcName ||
      !/^[a-z0-9_]{1,31}$/.test(r.targetMap) || !int(r.x) || !int(r.y) || r.x > 32767 || r.y > 32767 ||
      !['TELEPORT','WALK_FALLBACK','ALREADY_NEAR','HUB_DIRECT'].includes(r.travelMode) || r.ready !== true ||
      !int(r.resultingRevision, 1)) return null;
  if (r.travelMode === 'HUB_DIRECT' && (r.entryMode !== 'SAME_MAP' ||
      r.originMap !== SERVICE_HUB_MAP || r.targetMap !== SERVICE_HUB_MAP)) return null;
  if (r.serviceKind === 'AUCTION' && (r.npcName !== 'G8L_HubAuction' || r.targetMap !== SERVICE_HUB_MAP)) return null;
  if (r.serviceKind === 'JOB_CHANGE' && r.npcName !== 'G8L_HubJobChange') return null;
  if (r.entryMode !== undefined &&
      (!['SAME_MAP','CROSS_MAP'].includes(r.entryMode) || r.targetMap !== SERVICE_HUB_MAP ||
       !/^[a-z0-9_]{1,31}$/.test(r.originMap) ||
       (r.entryMode === 'SAME_MAP' ? r.originMap !== SERVICE_HUB_MAP || r.travelMode === 'TELEPORT'
         : r.originMap === SERVICE_HUB_MAP))) return null;
  return r;
}
export function serviceEntryReady(command, snapshot, intent, controller) {
  const r = parseServiceEntryReceipt(command?.receipt);
  const live = controller?.liveStatus;
  // Native has already checked legal NPC proximity before committing ready=true.
  // Fresh matching service context survives a normalized adjacent live tile.
  if (!r || command.commandId !== intent.commandId || command.charId !== intent.charId ||
      command.action !== 'service_enter' || command.status !== 'CONFIRMED' ||
      command.resultingRevision !== r.resultingRevision || r.commandId !== intent.commandId ||
      r.serviceKind !== intent.serviceKind || !snapshot?.consistent || !snapshot.available ||
      snapshot.charId !== intent.charId || !int(snapshot.revision, r.resultingRevision) ||
      snapshot.map !== r.targetMap || controller?.charId !== intent.charId ||
      controller.available !== true || controller.controller !== 'SERVER_AGENT' ||
      controller.ownershipState !== 'SERVER_AGENT' || controller.agentEnabled !== true ||
      controller.revision !== snapshot.revision || live?.revision !== snapshot.revision ||
      live.fresh !== true || live.resident !== true || live.map !== r.targetMap) return false;
  const services = r.serviceKind === 'MERCHANT' ? snapshot.shops :
    r.serviceKind === 'REFINE' || r.serviceKind === 'CARD_SYNTHESIS' || r.serviceKind === 'JOB_CHANGE' ||
    r.serviceKind === 'AUCTION' || WORLD_TREE_ENTRY_KINDS.includes(r.serviceKind) ? snapshot.services : [snapshot.service];
  return Array.isArray(services) && services.some(s => r.serviceKind === 'KAFRA'
    ? s?.npc === r.npcName && s.map === r.targetMap
    : s?.npcName === r.npcName && s.targetMap === r.targetMap);
}

// G8L-211 W2-B (指令結果推送合約 v0.4 §6, v0.1 §3.2-3.3): readiness without a pushed snapshot/controller. The CONFIRMED receipt is
// the authority (Native checked the cell, NPC and ownership before committing ready=true); the pushed Native live fields only
// rule out "the character left again". Returns 'READY', 'WAIT' (no live baseline yet) or a refusal code.
const LEFT_MODES = new Set(['AUTO_FARM', 'NAVIGATING', 'NAVIGATION', 'RETURN_TO_FARM']);
export function serviceEntryLiveVerdict(command, intent, live) {
  const r = parseServiceEntryReceipt(command?.receipt);
  if (!r || command.commandId !== intent.commandId || command.charId !== intent.charId || command.action !== 'service_enter' ||
      command.status !== 'CONFIRMED' || command.resultingRevision !== r.resultingRevision || r.commandId !== intent.commandId ||
      r.serviceKind !== intent.serviceKind) return 'SERVICE_RECEIPT_MISMATCH';
  // No baseline yet, or not resident right now (gone): the next pushed full decides.
  if (!live || live.gone === true) return 'WAIT';
  if (live.resident === false) return 'SERVICE_CHARACTER_UNAVAILABLE';
  for (const owner of [live.owner, live.own]) if (typeof owner === 'string' && owner !== 'SERVER_AGENT') return 'SERVICE_OWNER_UNAVAILABLE';
  const rev = Number.isSafeInteger(live.rev) ? live.rev : null;
  if (rev !== null && rev > r.resultingRevision && (live.map !== r.targetMap || LEFT_MODES.has(live.mode)))
    return 'SERVICE_CHARACTER_UNAVAILABLE';
  if (rev !== null && rev >= r.resultingRevision && live.map !== r.targetMap) return 'WAIT';
  return 'READY'; // rev older than the receipt or not pushed (Native without #63): trust the receipt.
}
// The one read after the receipt and film: LAST_GOOD's readback URL (MERCHANT ?view=state). World Tree kinds use /api/<kind>.
export function serviceSnapshotPath(serviceKind) {
  return `/api/${String(serviceKind).toLowerCase()}${serviceKind === 'MERCHANT' ? '?view=state' : ''}`;
}
export function serviceSnapshotMatches(snapshot, receipt, intent) {
  const r = parseServiceEntryReceipt(receipt);
  if (!r || !snapshot?.consistent || !snapshot.available || snapshot.charId !== intent.charId ||
      !int(snapshot.revision, r.resultingRevision) || snapshot.map !== r.targetMap) return false;
  const services = r.serviceKind === 'MERCHANT' ? snapshot.shops : r.serviceKind === 'KAFRA' ? [snapshot.service] : snapshot.services;
  return Array.isArray(services) && services.some(s => r.serviceKind === 'KAFRA'
    ? s?.npc === r.npcName && s.map === r.targetMap
    : s?.npcName === r.npcName && s.targetMap === r.targetMap);
}
