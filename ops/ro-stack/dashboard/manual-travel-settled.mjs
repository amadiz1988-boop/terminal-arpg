// G8L-211 G6: a manual travel press (回世界樹) that the server ended with its own body, because no command row will ever be pushed for the
// request id. dashboard.mjs claimManualRefusal answers 409 with settled:'stopped_only' | 'closed' | 'ended' (the same table app.js
// rejectAppCommand applies for the rainbow bridge). The one terminal row each means, so the original join (waitJoin) ends with a result:
//   stopped_only = the stop was CONFIRMED, the teleport was not sent -> REJECTED, press again
//   closed       = the stop was sent, its result is not known        -> CANCELLED + uncertain reason (UNKNOWN_CLOSED), not REJECTED
//   ended        = the press ended before a teleport could be queued -> REJECTED with the body's reason (or the settlement-timeout text)
// A refusal on a resend (acceptanceUnknown) cannot decide whether the first POST was accepted, so it settles nothing (same rule as app.js).
export const MANUAL_TRAVEL_SETTLED = Object.freeze(['stopped_only', 'closed', 'ended']);
export function settledTravelRow(error, commandId, charId) {
  if (!error || error.acceptanceUnknown) return null;
  const body = error.payload ?? error.data;
  const settled = body?.settled;
  if (!MANUAL_TRAVEL_SETTLED.includes(settled)) return null;
  if (settled === 'stopped_only') return {commandId, charId, status: 'REJECTED', reasonCode: 'MANUAL_TRAVEL_STOPPED_ONLY'};
  if (settled === 'closed') return {commandId, charId, status: 'CANCELLED', reasonCode: 'MANUAL_TRAVEL_RESULT_UNKNOWN'};
  return {commandId, charId, status: 'REJECTED',
    reasonCode: typeof body.code === 'string' && body.code ? body.code : 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT'};
}
