import { assertHandlerNativeWaitAllowed } from './handler-native-wait-context.mjs';
import { createSocket } from 'node:dgram';

export function createCommandWakeNotifier(value = process.env.PERSISTENT_AGENT_WAKE_PORT, {
  relay = () => null, commandHint = process.env.PERSISTENT_AGENT_CMD_HINT,
  createSocket: socketFactory = createSocket,
} = {}) {
  const port = /^\d+$/.test(String(value ?? '')) ? Number(value) : 0;
  const enabled = Number.isSafeInteger(port) && port >= 1 && port <= 65535;
  let socket;
  const notify = (cid) => {
    // A hint is disposable: never let its failure prevent the incumbent UDP wake.
    if (commandHint !== '0') { try { relay()?.hintCommand(cid); } catch {} }
    if (!enabled) return;
    try {
      if (!socket) {
        socket = socketFactory('udp4');
        socket.on('error', () => {});
        socket.unref();
      }
      socket.send('PA_WAKE_V1', port, '127.0.0.1', () => {});
    } catch {
      // The committed DB command remains authoritative; polling is the fallback.
    }
  };
  // Health reads this so a launcher that forgot PERSISTENT_AGENT_WAKE_PORT is visible instead of silently slow.
  return Object.assign(notify, { enabled });
}

// V1 'PA_RESULT_V1' carries no identity; V2 'PA_RESULT_V2 <char_id>' names the character. Neither carries a result:
// every waiter re-reads its authorized DB row. Anything else (extra bytes, leading zero, two ids, oversized) is ignored.
const RESULT_V2 = /^PA_RESULT_V2 ([1-9][0-9]{0,9})$/;
export function parseResultWake(text) {
  if (text === 'PA_RESULT_V1') return { characterId: null };
  const match = RESULT_V2.exec(text);
  if (!match) return null;
  const characterId = Number(match[1]);
  return Number.isSafeInteger(characterId) && characterId > 0 ? { characterId } : null;
}

export function createCommandResultWakeReceiver(value = process.env.PERSISTENT_AGENT_RESULT_WAKE_PORT) {
  const port = /^\d+$/.test(String(value ?? '')) ? Number(value) : 0;
  const listeners = new Set();
  let socket;
  function close() {
    if (socket) { try { socket.close(); } catch {} socket = undefined; }
  }
  if (Number.isSafeInteger(port) && port > 0 && port <= 65535) {
    try {
      socket = createSocket('udp4');
      socket.on('error', close);
      socket.on('message', (message, remote) => {
        if (remote.address !== '127.0.0.1') return;
        const parsed = parseResultWake(message.toString('latin1'));
        if (!parsed) return;
        const hint = parsed.characterId === null ? null : { characterId: parsed.characterId };
        for (const wake of listeners) wake(hint);
      });
      socket.bind(port, '127.0.0.1');
      socket.unref();
    } catch { close(); }
  }
  return {
    close,
    // G8L-211: long-lived listener for the state stream; callback gets {characterId} (V2) or null (V1).
    listen(callback) {
      assertHandlerNativeWaitAllowed('commandResultWake.listen');
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    subscribe(characterId = null) {
      let pending = false, resolveWait, timer;
      const wake = (hint) => {
        if (characterId !== null && hint?.characterId != null && Number(hint.characterId) !== Number(characterId)) return;
        pending = true;
        if (resolveWait) { const resolve = resolveWait; resolveWait = undefined; clearTimeout(timer); resolve(); }
      };
      listeners.add(wake);
      return {
        async wait(ms) {
          assertHandlerNativeWaitAllowed('commandResultWake.wait');
          if (!pending) await new Promise(resolve => {
            resolveWait = resolve;
            timer = setTimeout(() => { resolveWait = undefined; resolve(); }, ms);
          });
          const signaled = pending;
          pending = false;
          return signaled;
        },
        close() { listeners.delete(wake); wake(); clearTimeout(timer); },
      };
    },
  };
}
