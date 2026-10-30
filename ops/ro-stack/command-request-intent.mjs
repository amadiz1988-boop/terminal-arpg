import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { currentDatabaseWriteScopeKey } from './database-write-admission.mjs';

const current = new AsyncLocalStorage();
const stable = value => Array.isArray(value) ? value.map(stable)
  : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;

// The DB's payload_hash is opaque to Native (the queued-command loader does not
// select it). Bind the HTTP intent, not a mutable snapshot/revision resolved later.
// Internal prerequisite commands have different UUIDs and retain their own hash.
// resend: the client marked this POST as a retry of one whose answer it never saw (x-command-resend). Not part of the hash:
// the body of a resend is byte-identical. G8L-211 P-ASYNC-Q: only a resend may meet an earlier stored copy of this UUID.
export function requestIntent(account, body, namespace, { resend = false } = {}) {
  return { accountId: Number(account.accountId), charId: Number(account.characterId), commandId: body.commandId,
    worldRead: false, wrote: false, resend: resend === true,
    hash: createHash('sha256').update('g211-web-intent-v1\0' + JSON.stringify([
      Number(account.accountId), Number(account.characterId), namespace, stable(body),
    ])).digest('hex') };
}
export function withRequestIntent(intent, operation) { return current.run(intent, operation); }
export function currentDatabaseWriteKey() {
  const intent = current.getStore();
  if (intent?.charId > 0) return `char:${intent.charId}`;
  if (intent?.accountId > 0) return `account:${intent.accountId}`;
  return currentDatabaseWriteScopeKey();
}
// W2 fix11 m2/M3: what this request's operation has consulted (any SQL statement or the live read model) and whether a
// write statement may have reached the database. A refusal before any world read is a function of the body alone and
// needs no durable lookup even on a marked resend; a refusal before any write stored nothing. Outside a request: no-ops.
export function noteWorldRead() { const intent = current.getStore(); if (intent) intent.worldRead = true; }
export function noteWrite() { const intent = current.getStore(); if (intent) intent.wrote = true; }
export function activeRequestIntent(account, charId, commandId) {
  const intent = current.getStore();
  return intent?.accountId === Number(account.accountId) && intent.charId === Number(charId) &&
    intent.commandId === String(commandId).toLowerCase() ? intent : null;
}
