// CI-824-TW World Tree Dashboard hooks. dashboard.mjs consults this module once at
// each registration point; generated services never add per-service server code.
import {WORLD_TREE_SERVICES, WORLD_TREE_HANDLERS} from './registry.generated.mjs';
import {availability, serviceSnapshot, validateServiceIntent, parseServiceReceipt} from './core.mjs';

export function createWorldTreeServer({services = WORLD_TREE_SERVICES, handlers = WORLD_TREE_HANDLERS,
  readState, readLive, readModel, readers = () => ({readState, readLive, readModel}), maxAgeMs, HttpError}) {
  const templated = services.filter(s => handlers[s.handlerId]);
  const open = templated.filter(s => availability(s) === 'OPEN' && handlers[s.handlerId].HANDLER.status === 'READY');
  const routes = new Map(templated.map(s => [`/api/${s.kind.toLowerCase()}`, s]));
  const known = new Set(templated.map(s => s.action));
  async function snapshotFor(account, service) {
    const charId = Number(account?.characterId), accountId = Number(account?.accountId);
    if (!Number.isSafeInteger(charId) || charId <= 0 || !Number.isSafeInteger(accountId) || accountId <= 0)
      return {serviceId: service.serviceId, charId, accountId, consistent: false, available: false, reason: 'SERVICE_CHARACTER_UNAVAILABLE'};
    if (availability(service) !== 'OPEN')
      return serviceSnapshot({service, handler: handlers[service.handlerId], charId, accountId});
    // G8L-211 PK-N5 1b: one source per window (the snapshot pushed when it opened, or the export as before), never mixed.
    const source = readers(charId, service.kind);
    const [state, live, model] = await Promise.all([source.readState(charId), source.readLive(charId), source.readModel(charId)]);
    return serviceSnapshot({service, handler: handlers[service.handlerId], charId, accountId, state, live, model, maxAgeMs: maxAgeMs()});
  }
  return {
    // Only OPEN services with a READY handler become ownership actions.
    actions: new Set(open.map(s => s.action)),
    ownsAction: action => known.has(action),
    serviceForRoute: pathname => routes.get(pathname) ?? null,
    snapshotFor,
    async payloadFor(account, body) {
      const service = open.find(s => s.action === body?.action && s.npcName === body.npcName && s.targetMap === body.targetMap);
      if (!service) throw new HttpError(403, 'SERVICE_NOT_OPEN');
      const snapshot = await snapshotFor(account, service);
      try {
        const {action, commandId, expectedRevision, ...payload} = validateServiceIntent(snapshot, handlers[service.handlerId], service, body);
        return payload;
      } catch (error) {
        throw new HttpError(409, error.message === 'ZENY_INSUFFICIENT' ? 'ZENY_INSUFFICIENT' : 'SERVICE_SELECTION_STALE');
      }
    },
    parseReceipt(action, value) {
      const service = templated.find(s => s.action === action && s.npcName === value?.npcName);
      return service ? parseServiceReceipt(handlers[service.handlerId], service, value) : null;
    },
  };
}
