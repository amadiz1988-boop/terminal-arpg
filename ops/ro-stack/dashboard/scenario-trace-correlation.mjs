// Bounded in-memory correlation between a synthetic scenario trace header and the
// ownership command it created. Diagnostic only: no persistence, no authority.
// The command row, Native result and receipt remain the source of truth.
const TRACE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const COMMAND_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function scenarioTraceIdFrom(request) {
  const value = String(request?.headers?.['x-scenario-trace-id'] ?? '').trim();
  return TRACE_ID_PATTERN.test(value) ? value : null;
}

export function createScenarioTraceCorrelation({
  maxEntries = 512,
  ttlMs = 60 * 60_000,
  now = () => Date.now(),
  log = null,
} = {}) {
  const entries = new Map();
  function prune() {
    const cutoff = now() - ttlMs;
    for (const [commandId, entry] of entries) {
      if (entry.recordedAt < cutoff) entries.delete(commandId);
    }
    while (entries.size > maxEntries) entries.delete(entries.keys().next().value);
  }
  return {
    record({ traceId, commandId, charId, action }) {
      if (!traceId || !TRACE_ID_PATTERN.test(String(traceId))) return null;
      const id = String(commandId ?? '').toLowerCase();
      if (!COMMAND_ID_PATTERN.test(id)) return null;
      entries.delete(id);
      entries.set(id, {
        traceId: String(traceId),
        commandId: id,
        charId: Number.isSafeInteger(Number(charId)) ? Number(charId) : null,
        action: typeof action === 'string' ? action.slice(0, 64) : null,
        recordedAt: now(),
      });
      prune();
      log?.('SCENARIO_TRACE_COMMAND trace=' + traceId + ' command=' + id +
        ' char=' + (charId ?? 'unknown') + ' action=' + (action ?? 'unknown'));
      return String(traceId);
    },
    lookup(commandId) {
      prune();
      return entries.get(String(commandId ?? '').toLowerCase()) ?? null;
    },
    size() {
      return entries.size;
    },
  };
}
