import { EventEmitter } from 'node:events';
import type { Socket } from 'node:net';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createWorldHealth } from '../../ops/ro-stack/dashboard/public-world-health.mjs';

const ports = [3307, 6901, 6122, 5122];
const names = ['database', 'login', 'character', 'map'];
const epoch = Date.parse('2026-10-14T16:30:00Z');

class FakeSocket extends EventEmitter {
  destroy = vi.fn();
  timeout: (() => void) | undefined;
  setTimeout = vi.fn((_ms: number, fn: () => void) => { this.timeout = fn; });
}

function fixture(sql = vi.fn(async () => '7')) {
  let time = epoch;
  const sockets: FakeSocket[] = [];
  const createConnection = vi.fn(() => {
    const socket = new FakeSocket();
    sockets.push(socket);
    return socket as unknown as Socket;
  });
  const warn = vi.fn();
  const health = createWorldHealth({ sql, createConnection, warn, now: () => time });
  return { ...health, sql, sockets, createConnection, warn,
    advance: (ms: number) => { time += ms; },
    finish: (failed: number[] = [], code = 'ECONNREFUSED') => {
      sockets.slice(-4).forEach((socket, index) => {
        if (failed.includes(index)) socket.emit('error', {
          code, message: 'password=fixture-secret token=fixture-token',
          address: 'mysql://fixture-user:fixture-password@private-host',
        });
        else socket.emit('connect');
      });
    },
    records: () => warn.mock.calls.map(([line]) => JSON.parse(line)),
  };
}

describe('public world health probe diagnostics', () => {
  it('preserves all 16 boolean combinations and logs exactly the failed probes', async () => {
    for (let mask = 0; mask < 16; mask++) {
      const f = fixture();
      const pending = f.publicWorldHealth();
      const failed = ports.map((_, index) => index).filter(index => mask & (1 << index));
      f.finish(failed);
      expect(await pending).toEqual({ online: mask === 0, onlinePlayers: 7 });
      expect(f.records()).toEqual(failed.map(index => ({
        event: 'PUBLIC_HEALTH_PROBE_FAILED', timestamp: '2026-10-15T00:30:00.000+08:00',
        probe: names[index], reason: 'ECONNREFUSED',
      })));
      expect(f.createConnection.mock.calls).toEqual(ports.map(port => [{host: '127.0.0.1', port}]));
      for (const socket of f.sockets) {
        expect(socket.setTimeout).toHaveBeenCalledWith(500, expect.any(Function));
        expect(socket.destroy).toHaveBeenCalledTimes(1);
      }
      expect(f.sql).toHaveBeenCalledWith('SELECT COUNT(*) FROM `char` WHERE online=1;');
    }
  });

  it.each(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'EACCES'])(
    'retains safe socket error code %s without raw error details', async code => {
      const f = fixture();
      const pending = f.publicWorldHealth();
      f.finish([2], code);
      expect((await pending)?.online).toBe(false);
      expect(f.records()[0].reason).toBe(code);
      expect(JSON.stringify(f.warn.mock.calls)).not.toMatch(/fixture|password|token|mysql|private-host/);
    },
  );

  it.each(['secret-token-code', '', undefined, { token: 'fixture-token' }])(
    'uses a fixed summary for an unknown error code %j', async code => {
      const f = fixture();
      const pending = f.publicWorldHealth();
      f.sockets[0].emit('error', { code, message: 'fixture-secret' });
      f.sockets.slice(1).forEach(socket => socket.emit('connect'));
      expect((await pending)?.online).toBe(false);
      expect(f.records()[0].reason).toBe('TCP_CONNECTION_ERROR');
      expect(JSON.stringify(f.warn.mock.calls)).not.toMatch(/fixture|secret-token/);
    },
  );

  it('logs a 500ms timeout once even if an error arrives after the timeout', async () => {
    const f = fixture();
    const pending = f.publicWorldHealth();
    f.sockets[3].timeout?.();
    f.sockets[3].emit('error', { code: 'ECONNRESET', message: 'fixture-secret' });
    f.sockets.slice(0, 3).forEach(socket => socket.emit('connect'));
    expect(await pending).toEqual({ online: false, onlinePlayers: 7 });
    expect(f.records()).toEqual([{
      event: 'PUBLIC_HEALTH_PROBE_FAILED', timestamp: '2026-10-15T00:30:00.000+08:00',
      probe: 'map', reason: 'TCP_TIMEOUT_500MS',
    }]);
    expect(f.sockets[3].destroy).toHaveBeenCalledTimes(1);
  });

  it('shares pending and cached samples, then reprobes at the existing 1000ms boundary', async () => {
    const f = fixture();
    const a = f.publicWorldHealth(), b = f.publicWorldHealth();
    f.finish([1]);
    expect(await a).toEqual(await b);
    f.advance(999);
    expect((await f.publicWorldHealth())?.online).toBe(false);
    expect(f.createConnection).toHaveBeenCalledTimes(4);
    expect(f.warn).toHaveBeenCalledTimes(1);
    f.advance(1);
    const recovered = f.publicWorldHealth();
    f.finish();
    expect((await recovered)?.online).toBe(true);
    expect(f.createConnection).toHaveBeenCalledTimes(8);
    expect(f.sql).toHaveBeenCalledTimes(2);
    expect(f.warn).toHaveBeenCalledTimes(1);
  });

  it('keeps the internal service shape and swallowed SQL failure out of the ok decision', async () => {
    const sql = vi.fn(async () => { throw new Error('password=fixture-secret'); });
    const f = fixture(sql);
    const internal = f.serviceHealth();
    f.finish([0]);
    expect(await internal).toEqual({database: false, login: true, character: true, map: true, onlinePlayers: 0});
    expect(f.warn).not.toHaveBeenCalled();
    const publicHealth = f.publicWorldHealth();
    f.finish();
    expect(await publicHealth).toEqual({ online: true, onlinePlayers: 0 });
    expect(f.warn).not.toHaveBeenCalled();
  });

  it('keeps /api/health HTTP 200 and the public ok-only body for healthy and failed samples', async () => {
    const source = readFileSync(new URL('../../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
    expect(source).toContain('const { serviceHealth, publicWorldHealth } = createWorldHealth({ sql });');
    const route = source.match(/if \(url\.pathname === '\/api\/health'\)\s+return json\(response, 200, \{ ok: \(await publicWorldHealth\(\)\)\.online \}\);/)?.[0];
    expect(route).toBeDefined();
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    const handle = new AsyncFunction('url', 'response', 'json', 'publicWorldHealth', route);
    for (const failed of [[], [0, 3]]) {
      const f = fixture();
      const response = {};
      const json = vi.fn((_response, status, body) => ({ status, body }));
      const result = handle({pathname: '/api/health'}, response, json, f.publicWorldHealth);
      f.finish(failed);
      expect(await result).toEqual({status: 200, body: {ok: failed.length === 0}});
      expect(json).toHaveBeenCalledWith(response, 200, {ok: failed.length === 0});
    }
  });
});
