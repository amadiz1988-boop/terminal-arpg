import {freemem} from 'node:os';

// Exit code reserved for "the machine did not have enough resources" (sysexits EX_TEMPFAIL).
// CI summaries use it to tell an environment shortage apart from a real test failure (exit 1).
export const RESOURCE_EXIT_CODE = 75;
export const RESOURCE_WAIT_TIMEOUT_MS = Number(process.env.G211_RESOURCE_WAIT_TIMEOUT_MS) || 15 * 60 * 1000;
export const RESOURCE_POLL_MS = 5000;
const GIB = 2 ** 30;

export class ResourceShortageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ResourceShortageError';
    this.exitCode = RESOURCE_EXIT_CODE;
  }
}

const blockingSleep = ms => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

// Waits (polling) until free memory >= minBytes; throws ResourceShortageError after timeoutMs.
// readFree/sleep/now/log are injectable so tests can simulate "short, then enough" without real time.
export function waitForFreeMemorySync(minBytes, {
  label = 'mutation start', readFree = freemem, sleep = blockingSleep, now = Date.now,
  timeoutMs = RESOURCE_WAIT_TIMEOUT_MS, pollMs = RESOURCE_POLL_MS, log = console.error,
} = {}) {
  let free = readFree();
  if (free >= minBytes) return free;
  const started = now();
  log(`RESOURCE_WAIT ${label}: free ${(free / GIB).toFixed(2)} GiB < ${(minBytes / GIB).toFixed(2)} GiB; waiting up to ${Math.round(timeoutMs / 1000)}s`);
  while (free < minBytes) {
    if (now() - started >= timeoutMs) {
      throw new ResourceShortageError(`RESOURCE_SHORTAGE: 環境資源不足，不是測試失敗 (${label}: free ${(free / GIB).toFixed(2)} GiB < ${(minBytes / GIB).toFixed(2)} GiB after ${Math.round((now() - started) / 1000)}s wait)`);
    }
    sleep(pollMs);
    free = readFree();
  }
  log(`RESOURCE_WAIT ${label}: resumed with ${(free / GIB).toFixed(2)} GiB free after ${Math.round((now() - started) / 1000)}s`);
  return free;
}

// Script entry points: wait, and on timeout exit with the dedicated resource exit code.
export function ensureFreeMemory(minBytes, options = {}) {
  const {exit = code => process.exit(code), error = console.error, ...waitOptions} = options;
  try {
    return waitForFreeMemorySync(minBytes, waitOptions);
  } catch (caught) {
    if (!(caught instanceof ResourceShortageError)) throw caught;
    error(caught.message);
    exit(RESOURCE_EXIT_CODE);
    throw caught;
  }
}
