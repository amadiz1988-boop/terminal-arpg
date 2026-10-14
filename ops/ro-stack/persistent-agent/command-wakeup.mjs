import { createConnection } from 'node:net';

// Queue insertion has committed. This byte wakes Native's authoritative reader.
export function wakeNativeCommands(port, timeoutMs = 100) {
  const number = Number(port);
  if (!Number.isInteger(number) || number < 1 || number > 65535)
    return Promise.resolve({ sent: false, reason: 'WAKE_PORT_DISABLED' });
  return new Promise(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port: number });
    let settled = false;
    const done = result => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs, () => done({ sent: false, reason: 'WAKE_TIMEOUT' }));
    socket.once('error', () => done({ sent: false, reason: 'WAKE_UNAVAILABLE' }));
    socket.once('connect', () => socket.end(Buffer.from([1]), () => done({ sent: true })));
  });
}
