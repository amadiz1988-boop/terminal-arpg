// Keep the original UUID and payload through network timeouts and page reloads.
// HTTP 202 is queue acknowledgement; only Native final status is displayed.
const stable = (v) => JSON.stringify(v, Object.keys(v || {}).sort());
export function createGachaClient({ request = fetch, storage = sessionStorage, newId = () => crypto.randomUUID() } = {}) {
  const key = 'ghost-island.gacha.pending.v1';
  const read = () => { try { return JSON.parse(storage.getItem(key) || 'null'); } catch { return null; } };
  let pending = read();
  async function json(url, options) {
    const response = await request(url, { credentials: 'same-origin', cache: 'no-store', ...options });
    const value = await response.json();
    if (!response.ok) throw Object.assign(new Error(value.error || 'GACHA_UNAVAILABLE'), { status: response.status });
    return value;
  }
  const keep = (value) => { pending = value; storage.setItem(key, JSON.stringify(value)); };
  return {
    get pending() { return pending; },
    async submit(operation, entry, payload) {
      if (!entry?.available || entry.native?.admission?.['service_gacha_' + operation] !== true)
        throw Error('GACHA_DISABLED');
      if (pending && (pending.charId !== entry.charId || pending.operation !== operation)) throw Error('GACHA_COMMAND_PENDING');
      if (pending && stable(payload) !== stable(Object.fromEntries(Object.entries(pending.body)
        .filter(([k]) => !['commandId', 'expectedRevision'].includes(k))))) throw Error('GACHA_COMMAND_PENDING');
      if (!pending) keep({ charId: entry.charId, operation, body: {
        commandId: newId(), expectedRevision: entry.native.revision, ...payload,
      } });
      // Retrying always sends the stored body, including its original revision.
      return json('/api/gacha/' + pending.operation, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pending.body) });
    },
    async readback(charId) {
      if (!pending) return null;
      if (pending.charId !== charId) throw Error('GACHA_COMMAND_PENDING');
      return json('/api/gacha/commands/' + pending.body.commandId);
    },
    isUncertain(command) {
      const r = command?.receipt;
      return !!pending && command.status === 'ACCEPTED' && r?.status === 'ACCEPTED' && r.outcome === 'UNCERTAIN' &&
        command.commandId === pending.body.commandId && r.commandId === command.commandId;
    },
    settle(command, accountId) {
      const r = command?.receipt;
      if (!pending || command.commandId !== pending.body.commandId || command.charId !== pending.charId ||
          command.expectedRevision !== pending.body.expectedRevision || r?.commandId !== command.commandId ||
          r.charId !== command.charId || r.accountId !== accountId || r.resultingRevision !== command.resultingRevision ||
          r.operation !== 'GACHA_' + pending.operation.toUpperCase() || stable(r.request) !== stable(Object.fromEntries(
            Object.entries(pending.body).filter(([k]) => !['commandId', 'expectedRevision'].includes(k))))) return false;
      // REJECTED and CONFIRMED are terminal. ACCEPTED/UNCERTAIN stays pending (see isUncertain);
      // never retry or refund it from the browser.
      const ok = command.status === 'REJECTED'
        ? r.status === 'REJECTED' && r.outcome === 'REJECTED' && r.mutated === false && r.currencyDelta === 0
        : command.status === 'CONFIRMED' && pending.operation === 'redeem' && r.status === 'CONFIRMED' &&
          r.outcome === 'CONFIRMED' && r.mutated === true && r.currencyDelta > 0;
      if (!ok || r.schema !== 'g8l125-gacha-receipt/1' || command.reasonCode !== r.reason || !command.confirmedAt) return false;
      storage.removeItem(key); pending = null; return true;
    },
  };
}
