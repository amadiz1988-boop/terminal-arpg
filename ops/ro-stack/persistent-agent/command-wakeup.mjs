import { createSocket } from 'node:dgram';

export function createCommandWakeNotifier(value = process.env.PERSISTENT_AGENT_WAKE_PORT) {
  const port = /^\d+$/.test(String(value ?? '')) ? Number(value) : 0;
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) return () => {};
  let socket;
  return () => {
    try {
      if (!socket) {
        socket = createSocket('udp4');
        socket.on('error', () => {});
        socket.unref();
      }
      socket.send('PA_WAKE_V1', port, '127.0.0.1', () => {});
    } catch {
      // The committed DB command remains authoritative; polling is the fallback.
    }
  };
}

// Hints carry no result or identity. Every waiter re-reads its authorized DB row.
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
        if (remote.address !== '127.0.0.1' || message.toString() !== 'PA_RESULT_V1') return;
        for (const wake of listeners) wake();
      });
      socket.bind(port, '127.0.0.1');
      socket.unref();
    } catch { close(); }
  }
  return {
    close,
    // G8L-211: long-lived listener for the state stream; same identity-free hint.
    listen(callback) {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    subscribe() {
      let pending = false, resolveWait, timer;
      const wake = () => {
        pending = true;
        if (resolveWait) { const resolve = resolveWait; resolveWait = undefined; clearTimeout(timer); resolve(); }
      };
      listeners.add(wake);
      return {
        async wait(ms) {
          if (!pending) await new Promise(resolve => {
            resolveWait = resolve;
            timer = setTimeout(() => { resolveWait = undefined; resolve(); }, ms);
          });
          pending = false;
        },
        close() { listeners.delete(wake); wake(); clearTimeout(timer); },
      };
    },
  };
}
