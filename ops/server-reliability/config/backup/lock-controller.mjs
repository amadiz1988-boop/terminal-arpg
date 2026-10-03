// SOURCE_ONLY adapter: no native process/session transport is admitted here.
const need = (v, code) => { if (!v) throw Error(code); };
export function requireLockAdmission(p, tools) {
  const a = p.lockAdmission, receipt = a?.userLockReceipt;
  need(a?.principal && a.principal !== 'rathena_local' && a.principal !== 'root', 'DEDICATED_BACKUP_PRINCIPAL_REQUIRED');
  need(a.reloadProven === true, 'RELOAD_NOT_PROVEN');
  need(receipt?.id && receipt.runId === p.id && receipt.sourceSha === p.sourceSha &&
    receipt.scope === 'GLOBAL_DATABASE_WRITE_PAUSE' && receipt.abortAtMs === 25000 &&
    receipt.releaseDeadlineMs === 35000, 'USER_LOCK_RECEIPT_REQUIRED');
  need(typeof tools.startDump === 'function' && typeof tools.startSeal === 'function' &&
    typeof tools.readOwnedSession === 'function', 'OWNED_SESSION_TRANSPORT_NOT_ADMITTED');
}
export async function controlBackupChild({ phase, start, sampleBytes, readOwnedSession, principal,
  maxDumpBytes, maxArtifactBytes, now = Date.now, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  need(['DUMP_GLOBAL_LOCK', 'SEAL_REPOSITORY'].includes(phase), 'BACKUP_PHASE');
  need(typeof start === 'function' && typeof sampleBytes === 'function', 'BACKUP_TRANSPORT_REQUIRED');
  need([maxDumpBytes, maxArtifactBytes].every(n => Number.isSafeInteger(n) && n > 0), 'BYTE_BUDGET');
  const global = phase === 'DUMP_GLOBAL_LOCK';
  need(!global || typeof readOwnedSession === 'function', 'OWNED_SESSION_TRANSPORT_NOT_ADMITTED');
  const begun = now(); let child;
  try { child = await start(); } catch (e) { e.safeCleanup = false; throw e; }
  const own = Object.freeze({ pid: child?.pid, createdAt: child?.createdAt, principal });
  if (!(Number.isSafeInteger(own.pid) && own.pid > 0 && Number.isFinite(Date.parse(own.createdAt)) &&
      ['identity', 'status', 'terminate'].every(k => typeof child?.[k] === 'function'))) {
    const e = Error('OWNED_CHILD_CONTRACT'); e.safeCleanup = false; throw e;
  }
  let failure = null, aborted = false, exited = false, released = !global, acquired = false, sessionId = null;
  const receipt = { phase, owned: own, sessionId: null, sampleCount: 0, abortAtMs: null,
    peakDumpBytes: 0, peakArtifactBytes: 0, processExited: false, releaseProven: false,
    monitor: 'SOURCE_SAMPLED_100MS_NO_OS_HARD_QUOTA', nativeTransport: 'NOT_ADMITTED' };
  const fail = code => { failure ??= code; };
  const finishError = code => {
    const e = Error(code); e.safeCleanup = exited && released; e.controlReceipt = receipt; throw e;
  };
  for (let tick = 0; tick <= 350; tick++) {
    const elapsed = now() - begun;
    try {
      const state = await child.status(); exited = state.exited === true;
      receipt.processExited = exited;
      if (!exited) {
        const identity = await child.identity();
        if (identity.pid !== own.pid || identity.createdAt !== own.createdAt) finishError('OWNED_PROCESS_IDENTITY_DRIFT');
      } else if (state.exitCode !== 0) fail('BACKUP_CHILD_FAILED');
      const bytes = await sampleBytes(); receipt.sampleCount++;
      need(['dumpBytes', 'artifactBytes'].every(k => Number.isSafeInteger(bytes[k]) && bytes[k] >= 0), 'BYTE_READBACK_UNKNOWN');
      receipt.peakDumpBytes = Math.max(receipt.peakDumpBytes, bytes.dumpBytes);
      receipt.peakArtifactBytes = Math.max(receipt.peakArtifactBytes, bytes.artifactBytes);
      if (bytes.dumpBytes > maxDumpBytes) fail('SQL_CAP_EXCEEDED');
      if (bytes.artifactBytes > maxArtifactBytes) fail('REPOSITORY_CAP_EXCEEDED');
      if (global) {
        const s = await readOwnedSession(own, sessionId);
        need(s?.binding === 'OWNED_PID_CREATION_SESSION_V1' && s.pid === own.pid &&
          s.createdAt === own.createdAt && s.principal === principal && Number.isSafeInteger(s.sessionId) &&
          s.sessionId > 0 && typeof s.present === 'boolean' && typeof s.globalLockHeld === 'boolean' &&
          Number.isFinite(s.observedAtMs) && now() >= s.observedAtMs && now() - s.observedAtMs <= 500,
          'OWNED_SESSION_READBACK_INVALID');
        need(sessionId === null || sessionId === s.sessionId, 'OWNED_SESSION_ID_DRIFT');
        sessionId = s.sessionId; receipt.sessionId = sessionId;
        acquired ||= s.present && s.globalLockHeld;
        released = acquired && !s.present && !s.globalLockHeld && s.lockReleased === true;
        receipt.releaseProven = released;
        if (!acquired && elapsed >= 5000) fail('LOCK_ACQUISITION_NOT_PROVEN');
      }
    } catch (e) {
      if (e.message === 'OWNED_PROCESS_IDENTITY_DRIFT') throw e;
      fail(/^[A-Z0-9_]+$/.test(e.message) ? e.message : 'BACKUP_READBACK_FAILED');
    }
    if (!exited && elapsed >= 25000) fail('BACKUP_ABORT_DEADLINE');
    if (failure && !exited && !aborted) {
      let identity;
      try { identity = await child.identity(); } catch { finishError('OWNED_PROCESS_IDENTITY_UNKNOWN'); }
      if (identity.pid !== own.pid || identity.createdAt !== own.createdAt) finishError('OWNED_PROCESS_IDENTITY_DRIFT');
      aborted = true; receipt.abortAtMs = elapsed;
      try { await child.terminate(own); } catch { fail('OWNED_TERMINATE_FAILED'); }
    }
    if (exited && released) {
      receipt.releaseProven = released; receipt.elapsedMs = elapsed;
      if (failure) finishError(failure);
      need(!global || acquired, 'LOCK_ACQUISITION_NOT_PROVEN');
      return { value: child.value, receipt };
    }
    if (elapsed >= 35000 || tick === 350) finishError(!exited ? 'OWNED_PROCESS_EXIT_UNPROVEN' : 'LOCK_RELEASE_UNPROVEN');
    await wait(100);
  }
}
