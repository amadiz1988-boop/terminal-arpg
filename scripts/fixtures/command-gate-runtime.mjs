// Sliced Dashboard tests use the production table and authority, never permissive ticket doubles.
import assert from 'node:assert/strict';
import { COMMAND_TABLE, nativeActionsOf } from '../../ops/ro-stack/command-table.mjs';
import { createCommandGate, commandWriteGrant } from '../../ops/ro-stack/command-gate.mjs';
import { enqueueCommand } from '../../ops/ro-stack/command-queue-writer.mjs';
export { commandWriteGrant, enqueueCommand };
export const commandGate = createCommandGate({ mode: 'enforce' });
export function withRegisteredCommand(action, callback) {
  const row = COMMAND_TABLE.find(row => nativeActionsOf(row).includes(action));
  assert.ok(row, `fixture action has no player command row: ${action}`);
  return commandGate.dispatch({ method: row.method, path: row.path.replaceAll(':id', '7'), body: row.match ?? {} }, callback);
}
export const registeredQueue = queue => (...args) => withRegisteredCommand(args[2].action, () => queue(...args));
