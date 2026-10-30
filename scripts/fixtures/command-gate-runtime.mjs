// Sliced Dashboard tests use the production table and authority, never permissive ticket doubles.
import assert from 'node:assert/strict';
import { COMMAND_TABLE, nativeActionsOf } from '../../ops/ro-stack/command-table.mjs';
import { createCommandGate, commandWriteGrant } from '../../ops/ro-stack/command-gate.mjs';
import { enqueueCommand } from '../../ops/ro-stack/command-queue-writer.mjs';
export { commandWriteGrant, enqueueCommand };
export { createSessionCapabilityCache } from '../../ops/ro-stack/session-capability-cache.mjs';
export const commandGate = createCommandGate({ mode: 'enforce' });
// W-HUNT-a: start_farm / prepare_farm_switch lost their player rows (the hunt rows send hunt / world_map_teleport v2); the old
// rainbow coordinator that still writes them is reached only from the admin rescue grind-target route (W-HUNT-b removes it).
const ADMIN_RESCUE_FARM = Object.freeze({ method: 'POST', path: '/api/admin/characters/7/grind-target', actions: ['start_farm', 'prepare_farm_switch'] });
export function withRegisteredCommand(action, callback) {
  const row = COMMAND_TABLE.find(row => nativeActionsOf(row).includes(action));
  if (!row && ADMIN_RESCUE_FARM.actions.includes(action))
    return commandGate.dispatch({ method: ADMIN_RESCUE_FARM.method, path: ADMIN_RESCUE_FARM.path, body: {} }, callback);
  assert.ok(row, `fixture action has no player command row: ${action}`);
  return commandGate.dispatch({ method: row.method, path: row.path.replaceAll(':id', '7'), body: row.match ?? {} }, callback);
}
export const registeredQueue = queue => (...args) => withRegisteredCommand(args[2].action, () => queue(...args));
