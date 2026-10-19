// W2 fix11 (review10 M3/m7, DECISIONS 2026-10-18 "W2 review10 的 M1／M3 裁定"): one field, `admission: 'refused'`,
// says that a failed command POST was refused before anything was stored. The browser reads only this field, so it
// keeps no error-code list: a refusal closes the wait with its plain reason; a failure without the field (a proxy 502,
// a lost reply, a refusal that may follow an earlier copy of the same UUID) is "結果未定" and the wait goes on.
const verdicts = new WeakMap();

export const ADMISSION_REFUSED = 'refused';
// A refusal decided by a check of the request body alone (format, id validity): the same body is refused the same way by
// any copy, so a resend may be answered "refused" with no lookup. It reaches the wire as 'refused'. A refusal that depends
// on memory state (rate, capacity, cache, session, per-character cap, world) must use ADMISSION_REFUSED: that is a claim
// about this attempt only, settled for a resend by the durable lookup, which can never prove "refused" (see item-action-admission).
export const ADMISSION_INVALID = 'invalid';
// A verified, empty durable lookup: nothing is stored under this ID *right now*. It is not proof the first copy never arrives
// (it may still be in flight), so it is answered "unknown", never "refused" (fix13).
export const NO_STORED_COMMAND = Symbol('NO_STORED_COMMAND');

// Verdicts are 'refused' or 'unknown'. Only a throw/reply site that can prove "the main command and every preceding side
// effect are not written yet" sets `admission: 'refused'` itself; the admission wrapper downgrades it to 'unknown' once
// the request has written, and judges a marked resend (durable lookup). Stamp a copy of shared results.
export function stampAdmission(target, verdict) {
  if (target && typeof target === 'object') verdicts.set(target, verdict);
  return target;
}
export function admissionVerdict(target) {
  const verdict = (target && typeof target === 'object' ? verdicts.get(target) ?? target.admission : undefined) || undefined;
  return verdict === ADMISSION_INVALID ? ADMISSION_REFUSED : verdict;
}

// Only at the HTTP edge of a command route. Opt-in (W2 fix12): the field exists only where a site proved that the main
// command and every preceding side effect were not written. No verdict adds nothing, whatever the status: a bare Error, a
// catch-all, a request that already wrote, a resend that no durable lookup settled all stay "結果未定". A verdict of
// 'unknown' also strips a claim that an earlier layer made. A body that carries a command is never a refusal.
export function withAdmission(status, body, verdict) {
  if (!(status >= 400) || !body || typeof body !== 'object' || Array.isArray(body)) return body;
  const claimable = verdict === ADMISSION_REFUSED && !body.command && body.code !== 'command_result_unknown';
  if (claimable) return { ...body, admission: ADMISSION_REFUSED };
  if (verdict === undefined || !Object.hasOwn(body, 'admission')) return body;
  const { admission: _claim, ...rest } = body;
  return rest;
}
