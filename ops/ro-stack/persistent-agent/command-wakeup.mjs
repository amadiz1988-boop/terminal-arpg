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
