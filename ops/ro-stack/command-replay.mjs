import { activeRequestIntent } from './command-request-intent.mjs';
import { commandOutcome } from './dashboard/command-outcome.mjs';
import { NO_STORED_COMMAND } from './command-admission-mark.mjs';
export { NO_STORED_COMMAND };

// Only command-producing paths. Settings/bookkeeping must not acquire a new SQL
// read merely because the generic in-process admission also covers their POST.
const paths = new Set(['/api/item-action', '/api/status-point', '/api/skill-point',
  '/api/gacha/draw', '/api/gacha/redeem', '/api/grind-target', '/api/world-map-teleport',
  '/api/saved-town', '/api/automation', '/api/job-change', '/api/npc-dialog', '/api/character-reset']);
// Called only after the world refused a client-marked resend (item-action-admission recoverReplay):
// one owner/hash-verified read of the first acceptance. A first attempt never gets here.
// Returns the stored envelope, NO_STORED_COMMAND (nothing stored yet: not proof it never will be), or null (this route cannot be verified).
export function createCommandReplay({ readAdmission, HttpError }) {
  return async (account, body, namespace) => {
    const generic = namespace.match(/^\/api\/ro\/agents\/(\d+)\/ownership\/commands$/);
    if (!generic && !paths.has(namespace)) return null;
    const charId = Number(account.characterId);
    if (generic && Number(generic[1]) !== charId) throw new HttpError(403, 'ownership_conflict');
    const intent = activeRequestIntent(account, charId, body.commandId);
    if (!intent) throw new Error('command request intent required');
    const command = await readAdmission(account, charId, body.commandId, intent.hash);
    // A missing row is not a terminal outcome or a fabricated ACK; it only says the first copy is not stored yet (it may still be in flight), so the caller answers "unknown".
    if (!command) return NO_STORED_COMMAND;
    const outcome = commandOutcome(command), rejected = outcome === 'REJECTED', closed = outcome === 'UNKNOWN_CLOSED';
    let data = { command };
    if (namespace === '/api/item-action') data = command;
    else if (namespace === '/api/status-point' || namespace === '/api/skill-point')
      data = { commandId: command.commandId, command, outcome, accepted: !rejected && !closed, rejected,
        reason: rejected || closed ? command.reasonCode : null,
        ...(namespace === '/api/status-point' ? { stat: body.stat } : { skillId: Number(body.skillId) }) };
    else if (namespace === '/api/grind-target' || namespace === '/api/world-map-teleport')
      data = { command, targetMap: body.mapId, reason: 'WORLD_MAP_TELEPORT_DUPLICATE' };
    else if (namespace === '/api/saved-town') data = { command, targetMap: body.mapId };
    else if (namespace === '/api/automation') data = { command, executor: 'SERVER_AGENT' };
    return { status: 202, data, headers: { 'cache-control': 'private, no-store' } };
  };
}
