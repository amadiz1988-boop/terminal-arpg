import { createConnection as connect } from 'node:net';

const probes = Object.freeze([
  ['database', 3307], ['login', 6901], ['character', 6122], ['map', 5122],
]);
const safeErrorCodes = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'EACCES',
]);

export function createWorldHealth({ sql, createConnection = connect, now = Date.now,
  warn = (line) => console.warn(line) }) {
  /** @type {{at: number, value: {online: boolean, onlinePlayers: number} | null,
   * pending: Promise<{online: boolean, onlinePlayers: number}> | null}} */
  let cache = { at: 0, value: null, pending: null };

  async function testPort(port, onFailure) {
    return await new Promise((resolve) => {
      const socket = createConnection({ host: '127.0.0.1', port });
      let settled = false;
      const done = (ok, reason) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (!ok) onFailure(reason);
        resolve(ok);
      };
      socket.setTimeout(500, () => done(false, 'TCP_TIMEOUT_500MS'));
      socket.once('connect', () => done(true));
      socket.once('error', (error) => done(false,
        safeErrorCodes.has(error?.code) ? error.code : 'TCP_CONNECTION_ERROR'));
    });
  }

  async function serviceHealth(failures = []) {
    const [database, login, character, map] = await Promise.all(
      probes.map(([probe, port]) => testPort(port,
        (reason) => failures.push({ probe, reason }))),
    );
    const online = Number(
      await sql('SELECT COUNT(*) FROM `char` WHERE online=1;').catch(() => 0),
    );
    return { database, login, character, map, onlinePlayers: online };
  }

  async function publicWorldHealth() {
    const at = now();
    if (cache.value && at - cache.at < 1000) return cache.value;
    if (cache.pending) return await cache.pending;
    const failures = [];
    cache.pending = serviceHealth(failures).then((services) => {
      const online = services.database && services.login && services.character && services.map;
      if (!online) {
        const timestamp = new Date(now() + 8 * 60 * 60 * 1000).toISOString().replace('Z', '+08:00');
        for (const failure of failures) warn(JSON.stringify({
          event: 'PUBLIC_HEALTH_PROBE_FAILED', timestamp, ...failure,
        }));
      }
      return { online, onlinePlayers: services.onlinePlayers };
    });
    try {
      const value = await cache.pending;
      cache = { at: now(), value, pending: null };
      return value;
    } catch (error) {
      cache.pending = null;
      throw error;
    }
  }

  return { serviceHealth, publicWorldHealth };
}
