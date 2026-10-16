const POOL_CODES = new Set([
  'DB_POOL_ACQUIRE_TIMEOUT', 'POOL_ENQUEUELIMIT', 'POOL_CONNLIMIT',
  'ER_CON_COUNT_ERROR', 'ER_TOO_MANY_USER_CONNECTIONS',
]);

export function isPoolCapacityError(error) {
  return POOL_CODES.has(error?.code) ||
    /^(Queue limit reached\.|No connections available\.)$/.test(String(error?.message ?? error));
}

// Messages/stacks can contain SQL, credentials or tokens. Log only a bounded code.
export function logBackgroundError(event, error) {
  const code = isPoolCapacityError(error) ? 'DB_POOL_CAPACITY' :
    (/^[A-Z][A-Z0-9_]{0,63}$/.test(error?.code ?? '') ? error.code : 'UNEXPECTED_ERROR');
  console.error(`${event} code=${code}`);
}

export function installUnhandledRejectionLogging(target = process) {
  const handler = (error) => {
    logBackgroundError('DASHBOARD_UNHANDLED_REJECTION', error);
    // Preserve fail-fast for programming errors; the service supervisor restarts.
    if (!isPoolCapacityError(error)) target.exit(1);
  };
  target.on('unhandledRejection', handler);
  return () => target.off('unhandledRejection', handler);
}

export function nonOverlappingTask(operation, event) {
  let active = false;
  return async () => {
    if (active) return;
    active = true;
    try {
      await operation();
    } catch (error) {
      logBackgroundError(event, error);
    } finally {
      active = false;
    }
  };
}

export function startBackgroundInterval(operation, intervalMs, event) {
  const timer = setInterval(nonOverlappingTask(operation, event), intervalMs);
  timer.unref();
  return timer;
}
