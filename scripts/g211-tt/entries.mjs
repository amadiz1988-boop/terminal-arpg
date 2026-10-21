// G8L-211 TT-W: how the A checks reach a row's entry. entryFactory({db, native}) -> { submit({account, method, path, body, resend}) }
// must call the REAL entry code (never a re-implementation): a row whose entry cannot be reached is ENTRY_MISSING, a red line, not a skip.
//   entry.gate      -> ops/ro-stack/command-gate.mjs (W-GATE; not in main yet). Its adapter is added by the W-GATE pack in this file.
//   entry.dashboardFn -> legacy route blocks inside handleDashboardRequest: only measured statically (table-model.mjs), never run.
import { existsSync } from 'node:fs';

const GATE_MODULE = new URL('../../ops/ro-stack/command-gate.mjs', import.meta.url);
export function entryFactoryFor(row) {
  if (row.entry?.gate === true && existsSync(GATE_MODULE)) {
    // W-GATE wires its adapter here (import the real gate, route `submit` through it). Until that code exists this stays null.
    return null;
  }
  return null;
}
