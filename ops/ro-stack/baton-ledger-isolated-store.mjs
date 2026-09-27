// Test-only host. Production activation needs PC channel authentication, ACL registration
// and independently accepted platform durability. No live-root override exists here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { digest, newLedger, reduceBaton, validateLedger } from './baton-ledger.mjs';

export function assertIsolatedRoot(root) {
  const full = path.resolve(root);
  if (!path.basename(full).startsWith('baton-fixture-')) throw new Error('ISOLATED_ROOT_REQUIRED');
  let cursor = full;
  while (cursor !== path.dirname(cursor)) {
    if (fs.existsSync(cursor) && fs.lstatSync(cursor).isSymbolicLink()) throw new Error('REPARSE_PATH_FORBIDDEN');
    cursor = path.dirname(cursor);
  }
  const normalized = fs.realpathSync.native(full);
  const relative = path.relative(fs.realpathSync.native(os.tmpdir()), normalized);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('ISOLATED_ROOT_REQUIRED');
  return normalized;
}

export function isolatedStore(root, packet, { timeout = 30000 } = {}) {
  root = assertIsolatedRoot(root);
  const helper = fileURLToPath(new URL('./baton-ledger-store.ps1', import.meta.url));
  const child = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-File', helper, '-Root', root, '-NodePath', process.execPath],
    { input: JSON.stringify(packet), encoding: 'utf8', windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024 });
  if (child.error) throw new Error('COMMIT_OUTCOME_UNKNOWN', { cause: child.error });
  let result;
  try { result = JSON.parse(child.stdout); } catch { throw new Error(`STORE_PROCESS_FAILED:${child.status}:${child.stderr || ''}`); }
  if (!result.ok) throw new Error(result.error);
  return result;
}

// Runs as a pure proposal child while the PowerShell parent retains the OS lock.
// It cannot mutate any file, so parent death cannot leave an orphan writer.
if (process.argv[2] === '--proposal' && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { root, snapshot, packet } = JSON.parse(fs.readFileSync(0, 'utf8'));
    assertIsolatedRoot(root);
    const evidence = new Map((packet.evidence || []).map(e => {
      const bytes = Buffer.from(e.base64, 'base64');
      if (digest(bytes) !== e.hash) throw new Error('EVIDENCE_HASH_MISMATCH');
      return [e.hash, bytes];
    }));
    const read = (hash, includeCandidate = true) => {
      if (!/^[0-9a-f]{64}$/.test(hash || '')) throw new Error('INVALID_EVIDENCE_REF');
      const file = path.join(root, 'evidence', hash + '.blob');
      if (fs.existsSync(file)) {
        if (fs.lstatSync(file).isSymbolicLink()) throw new Error('EVIDENCE_UNAVAILABLE');
        return fs.readFileSync(file);
      }
      if (includeCandidate && evidence.has(hash)) return evidence.get(hash);
      throw new Error('EVIDENCE_UNAVAILABLE');
    };
    let proposal;
    if (packet.mode === 'INITIALIZE') {
      if (snapshot) throw new Error('LEDGER_ALREADY_EXISTS');
      proposal = { state: newLedger(packet.authority_id), changed: true, result: { initialized: true } };
    } else {
      validateLedger(snapshot, hash => read(hash, false));
      if (snapshot.authority_id !== packet.authority_id) throw new Error('AUTHORITY_MISMATCH');
      proposal = packet.mode === 'READ' ? { state: snapshot, changed: false, result: { state: snapshot, EXECUTION_AUTHORIZED: false } }
        : reduceBaton(snapshot, packet.request, packet.principal, read, packet.now);
    }
    process.stdout.write(JSON.stringify({ ok: true, ...proposal }));
  } catch (error) { process.stdout.write(JSON.stringify({ ok: false, error: error.message })); process.exitCode = 1; }
}
