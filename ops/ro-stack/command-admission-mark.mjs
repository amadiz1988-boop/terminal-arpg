// W2 fix11 (review10 M3/m7, DECISIONS 2026-10-18 "W2 review10 的 M1／M3 裁定"): one field, `admission: 'refused'`,
// says that a failed command POST was refused before anything was stored. The browser reads only this field, so it
// keeps no error-code list: a refusal closes the wait with its plain reason; a failure without the field (a proxy 502,
// a lost reply, a refusal that may follow an earlier copy of the same UUID) is "結果未定" and the wait goes on.
const verdicts = new WeakMap();

export const ADMISSION_REFUSED = 'refused';
// A verified, empty durable lookup: the first copy of a marked resend was never stored.
export const NO_STORED_COMMAND = Symbol('NO_STORED_COMMAND');

// Verdicts are 'refused' or 'unknown'. A throw site that knows nothing was stored sets `error.admission` itself;
// the admission wrapper stamps the cases it can judge (resend, durable lookup). Stamp a copy of shared results.
export function stampAdmission(target, verdict) {
  if (target && typeof target === 'object') verdicts.set(target, verdict);
  return target;
}
export function admissionVerdict(target) {
  return (target && typeof target === 'object' ? verdicts.get(target) ?? target.admission : undefined) || undefined;
}

// Only at the HTTP edge of a command route. Default (no verdict): a definite 4xx answer is a refusal, exactly what the
// browser used to infer from the status; any other failure is not claimed.
export function withAdmission(status, body, verdict) {
  if (!(status >= 400) || !body || typeof body !== 'object' || Array.isArray(body)) return body;
  if (verdict === 'unknown') return body;
  const refused = verdict === ADMISSION_REFUSED ||
    (status < 500 && !body.command && body.code !== 'command_result_unknown');
  return refused ? { ...body, admission: ADMISSION_REFUSED } : body;
}
