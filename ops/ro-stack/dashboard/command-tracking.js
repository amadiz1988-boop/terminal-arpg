// One continuation policy for classic scripts and modules. UI cancellation only; never cancels a Native command.
(function (root) {
  if (root.CommandTracking) return;
  const scopes = new Set(), MAX_SCOPES = 4096;
  function scope(signal = null) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const release = () => { scopes.delete(abort); signal?.removeEventListener('abort', abort); };
    controller.signal.addEventListener('abort', release, {once: true});
    if (scopes.size >= MAX_SCOPES) {
      scopes.values().next().value();
      root.console?.warn('COMMAND_OBSERVER_DROPPED', {lost: 1});
    }
    scopes.add(abort);
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, {once: true});
    return {signal: controller.signal, abort};
  }
  function cancelAll() { for (const abort of [...scopes]) abort(); }
  // A deadline changes feedback, not the result. The second wait has no timer and the same cancellation signal.
  async function pastDeadline(waitOnce, {timeoutMs, onDeadline = () => {}, isCurrent = () => true, signal = null} = {}) {
    const active = scope(signal), current = () => !active.signal.aborted && isCurrent();
    try {
      if (!current()) return null;
      const first = await waitOnce(timeoutMs, active.signal);
      if (!current()) return null;
      if (first || timeoutMs === null) return first;
      onDeadline();
      if (!current()) return null;
      const later = await waitOnce(null, active.signal);
      return current() ? later : null;
    } finally { active.abort(); }
  }
  root.addEventListener?.('pagehide', cancelAll);
  root.addEventListener?.('g211-command-scope-end', cancelAll);
  root.CommandTracking = {pastDeadline, scope, cancelAll};
})(globalThis);
