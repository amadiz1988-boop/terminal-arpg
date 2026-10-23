import {COMMAND_TABLE} from './command-table.mjs';
import {directLoopbackRequest} from './dashboard-query-monitor.mjs';
import {adminTokenGate} from './web-auth-throttle.mjs';

export const LOCAL_ADMIN_CLI = 'LOCAL_ADMIN_CLI';

// actor must already pass normalizeSupportActor; edge-host authority is never consulted.
export function localAdminPlayerActor(request, actor, expectedToken, client) {
  if (!directLoopbackRequest(request) || !actor) return null;
  return adminTokenGate.allow(client, String(request.headers['x-ro-local-admin-token'] ?? ''), expectedToken)
    ? actor : null;
}

const characterIdValid = id => Number.isSafeInteger(Number(id)) && Number(id) > 0;
const rowPath = (row, characterId) => row.path.replace(':id', String(Number(characterId)));

export function playerCommandSpec(id, characterId, body = {}) {
  const row = COMMAND_TABLE.find(row => row.id === id);
  if (!row || !characterIdValid(characterId)) throw new Error('player_command_invalid');
  return {method: row.method, path: rowPath(row, characterId), body: {...body, ...row.match}};
}

export function resolvePlayerCommand(context, {method, path, body = {}} = {}) {
  if (!characterIdValid(context?.characterId)) return null;
  return COMMAND_TABLE.find(row => row.method === method && rowPath(row, context.characterId) === path &&
    Object.entries(row.match ?? {}).every(([key, value]) => body?.[key] === value)) ?? null;
}
