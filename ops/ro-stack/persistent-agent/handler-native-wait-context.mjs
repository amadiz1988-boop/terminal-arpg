// G8L-211 PR276: HTTP provenance is independent of optional latency tracing.
// Only synchronous, pinned legacy edges can mint one-use entry permits. No stack
// inspection authorizes an async continuation: the immutable ALS scope does that.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const context = new AsyncLocalStorage();
const consumed = new WeakSet();
const root = new URL('../../../', import.meta.url);
const manifestUrl = new URL('./handler-native-wait-manifest.json', import.meta.url);
const normalizePath = value => value.replaceAll('\\', '/').toLowerCase();
const rootPath = normalizePath(fileURLToPath(root));
const canonicalHash = text => createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex');
let verifiedManifest;

// A bounded, process-local source check, once on first legacy use; never SQL,
// timers, or a per-operation filesystem read. Source drift fails closed.
function manifest() {
  if (verifiedManifest) return verifiedManifest;
  const entries = new Map();
  let valid = true;
  try {
    const data = JSON.parse(readFileSync(manifestUrl, 'utf8'));
    valid = data.version === 1 && Array.isArray(data.files) && data.files.length <= 32;
    if (valid) for (const file of data.files) {
      if (!/^[a-zA-Z0-9_./-]+\.mjs$/.test(file.path) || file.path.includes('..') ||
          !Array.isArray(file.entries) || file.entries.length > 256 ||
          canonicalHash(readFileSync(new URL(file.path, root), 'utf8')) !== file.sha256) { valid = false; break; }
      for (const row of file.entries) {
        const key = `${normalizePath(file.path)}:${row.line}:${row.column}`;
        if (entries.has(key) || typeof row.site !== 'string' || typeof row.at !== 'string' ||
            typeof row.targetKind !== 'string' || !Number.isSafeInteger(row.line) || row.line < 1 ||
            !Number.isSafeInteger(row.column) || row.column < 1) { valid = false; break; }
        entries.set(key, Object.freeze({ site: row.site, at: row.at, targetKind: row.targetKind }));
      }
      if (!valid) break;
    }
  } catch (error) {
    // Only local manifest/IO decoding is caught. A caller's onViolation is never caught.
    valid = false;
  }
  verifiedManifest = Object.freeze({ valid, entries: valid ? entries : new Map() });
  return verifiedManifest;
}

function permitCallsite() {
  try {
    const previousLimit = Error.stackTraceLimit;
    let frame;
    try {
      // Immediate synchronous issuer only; bound capture and materialization.
      Error.stackTraceLimit = 2;
      const error = new Error();
      Error.captureStackTrace(error, withLegacyHandlerNativeWaitPermit);
      frame = String(error.stack).split('\n', 2)[1] ?? '';
    } finally {
      // Restore process-global settings before any original operation runs.
      Error.stackTraceLimit = previousLimit;
    }
    const match = /(?:\(|at )((?:file:\/\/\/|[A-Za-z]:[\\/]|\/).+):(\d+):(\d+)\)?$/.exec(frame);
    if (!match) return null;
    const path = normalizePath(match[1].startsWith('file:') ? fileURLToPath(match[1]) : match[1]);
    if (!path.startsWith(rootPath)) return null;
    return `${path.slice(rootPath.length)}:${Number(match[2])}:${Number(match[3])}`;
  } catch {
    // Broken stack formatting/URLs deny a permit, never the production operation.
    return null;
  }
}

function violation(scope, kind, reason) {
  const event = Object.freeze({ code: 'HANDLER_NATIVE_WAIT_FORBIDDEN', kind: String(kind).slice(0, 160),
    ...(reason ? { reason } : {}) });
  if (scope.onViolation) scope.onViolation(event);
  else console.error(JSON.stringify(event));
  if (scope.mode === 'test') throw Object.assign(new Error(`${event.code}: ${event.kind}`), event);
}

export function runWithHandlerNativeWaitContext({ mode = 'production', onViolation = null } = {}, fn) {
  if (mode !== 'production' && mode !== 'test') throw new TypeError('invalid Native wait guard mode');
  if (onViolation !== null && typeof onViolation !== 'function') throw new TypeError('invalid Native wait reporter');
  return context.run(Object.freeze({ mode, onViolation, permit: null }), fn);
}

export function assertHandlerNativeWaitAllowed(kind) {
  const scope = context.getStore();
  if (!scope) return;
  const permit = scope.permit;
  // Clear provenance before entering any callee body, including its callbacks.
  // WeakSet consumption also prevents siblings created before entry from reusing it.
  if (permit) context.enterWith(Object.freeze({ ...scope, permit: null }));
  if (permit && !consumed.has(permit) && permit.targetKind === kind) {
    consumed.add(permit);
    return;
  }
  if (permit) consumed.add(permit);
  violation(scope, kind);
}

export function withLegacyHandlerNativeWaitPermit(site, at, targetKind, fn) {
  const scope = context.getStore();
  if (!scope) return fn();
  const pin = manifest();
  const row = pin.valid ? pin.entries.get(permitCallsite()) : null;
  if (!row || row.site !== site || row.at !== at || row.targetKind !== targetKind) {
    violation(scope, targetKind, 'UNREGISTERED_LEGACY_EDGE');
    // Production still executes the original operation, but grants no exemption.
    return context.run(Object.freeze({ ...scope, permit: null }), fn);
  }
  // Injection rows pin the original factory call but mint no wait ticket:
  // merely creating a closure is not a Native wait, and returned handlers need
  // their own exact upstream call permit when they are actually invoked.
  if (site.includes('::pass:')) return context.run(Object.freeze({ ...scope, permit: null }), fn);
  const permit = Object.freeze({ targetKind });
  return context.run(Object.freeze({ ...scope, permit }), fn);
}
