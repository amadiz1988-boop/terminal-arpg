@template web-handler@1
{{stamp}}
// World Tree handler {{handlerId}} (template priced-command-service@1).
// SKELETON: the generator refuses open=ENABLED while status is 'SKELETON'.
// Contract (shared core calls these; Native stays the authority for every check):
//   validateParams(params)               generator-time config validation; throw on invalid
//   project(model, params)               options the player may choose, from authoritative readback
//   buildSelection(snapshot, sel, params) normalized fields for exactly HANDLER.selectionKeys; throw
//                                        ITEM_INSUFFICIENT / SERVICE_SELECTION_STALE, never compute a result
//   parseReceipt(receipt, params)        handler-specific receipt fields (base fields are checked by core)
//   receiptMatches(receipt, pending)     receipt echoes the submitted selection
//   readbackReady(snapshot, receipt)     authoritative readback shows the receipt's effect
// Reference implementation: ./item_exchange.mjs. Native action: {{action}}.
export const HANDLER = Object.freeze({id: '{{handlerId}}', action: '{{action}}', operation: '{{operation}}',
  status: 'SKELETON', selectionKeys: Object.freeze([])});
export function validateParams(params) {
  if (!params || typeof params !== 'object') throw Error('{{operation}}_PARAMS_INVALID');
}
export function project() { return {}; }
export function buildSelection() { throw Error('SERVICE_SELECTION_STALE'); }
export function parseReceipt() { return false; }
export function receiptMatches() { return false; }
export function readbackReady() { return false; }
