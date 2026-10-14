const DATABASE_UNAVAILABLE = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
  'PROTOCOL_CONNECTION_LOST',
  'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
]);

export function httpErrorStatus(error) {
  const explicit = Number(error?.statusCode);
  if (Number.isInteger(explicit) && explicit >= 400 && explicit <= 599) return explicit;
  if (error instanceof TypeError || error instanceof ReferenceError) return 500;
  if (DATABASE_UNAVAILABLE.has(String(error?.code ?? ''))) return 503;
  return Number(error?.statusCode) || 400;
}
