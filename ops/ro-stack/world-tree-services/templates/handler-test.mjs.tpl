@template handler-test@1
{{stamp}}
// Bounded contract test for World Tree handler {{handlerId}}. Extend with the
// handler's selection, receipt and readback cases (see test-world-tree-service-core.mjs).
import assert from 'node:assert/strict';
import * as handler from '../ops/ro-stack/dashboard/world-tree/handlers/{{handlerId}}.mjs';
assert.equal(handler.HANDLER.id, '{{handlerId}}');
assert.equal(handler.HANDLER.action, '{{action}}');
assert.equal(handler.HANDLER.operation, '{{operation}}');
for (const name of ['validateParams', 'project', 'buildSelection', 'parseReceipt', 'receiptMatches', 'readbackReady'])
  assert.equal(typeof handler[name], 'function', name);
console.log(`WORLD_TREE_HANDLER_{{operation}} PASS status=${handler.HANDLER.status}`);
