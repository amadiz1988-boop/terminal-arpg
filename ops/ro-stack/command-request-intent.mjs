import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';

const current = new AsyncLocalStorage();
const stable = value => Array.isArray(value) ? value.map(stable)
  : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;

// The DB's payload_hash is opaque to Native (the queued-command loader does not
// select it). Bind the HTTP intent, not a mutable snapshot/revision resolved later.
// Internal prerequisite commands have different UUIDs and retain their own hash.
export function requestIntent(account, body, namespace) {
  return { accountId: Number(account.accountId), charId: Number(account.characterId), commandId: body.commandId,
    hash: createHash('sha256').update('g211-web-intent-v1\0' + JSON.stringify([
      Number(account.accountId), Number(account.characterId), namespace, stable(body),
    ])).digest('hex') };
}
export function withRequestIntent(intent, operation) { return current.run(intent, operation); }
export function activeRequestIntent(account, charId, commandId) {
  const intent = current.getStore();
  return intent?.accountId === Number(account.accountId) && intent.charId === Number(charId) &&
    intent.commandId === String(commandId).toLowerCase() ? intent : null;
}
