// G8L-211: the server admits a player write only from the tab whose state stream holds the character
// (x-state-token). The page that owns the stream registers globalThis.stateWriter = {token(), takenOver()}
// (app.js, service-push.mjs); module writes outside app.js api() go through stateFetch. Without a writer
// (no stream on this page) the request is sent unchanged.
const mutation = method => /^(?:POST|PUT|PATCH|DELETE)$/i.test(String(method ?? ''));
export function stateWriteOptions(options = {}) {
  const writer = globalThis.stateWriter;
  if (!writer || !mutation(options.method)) return options;
  return {...options, headers: {...options.headers, 'x-state-token': writer.token() ?? ''}};
}
// A 409 state_session_taken opens the same takeover dialog as app.js api() when the writer's stream had held the
// character (the writer decides); the caller still sees the error.
export async function stateFetch(path, options = {}) {
  const response = await fetch(path, stateWriteOptions(options));
  if (response.status === 409 && mutation(options.method)) {
    const data = await response.clone?.().json().catch(() => null);
    if (data?.code === 'state_session_taken') globalThis.stateWriter?.takenOver();
  }
  return response;
}
