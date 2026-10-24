import { afterEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { syncBuiltinESMExports } from 'node:module';
import { launchChrome } from '../../krm-test-player-browser.mjs';

const profiles: string[] = [];
afterEach(() => {
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); syncBuiltinESMExports();
  for (const profile of profiles.splice(0)) fs.rmSync(profile, { recursive: true, force: true });
});

function fixture({ graceful = false, busyPortFile = false } = {}) {
  vi.useFakeTimers();
  const child = Object.assign(new EventEmitter(), { pid: 2147483002, exitCode: null, signalCode: null,
    stderr: new PassThrough(), kill: vi.fn() });
  const removedWhileAlive: string[] = [];
  let alive = true, profile = '', kills = 0;
  const exit = () => { alive = false; child.emit('exit', 0, null); };
  const remove = fs.rmSync.bind(fs), read = fs.readFileSync.bind(fs), removeAsync = fs.promises.rm.bind(fs.promises);
  vi.spyOn(fs, 'rmSync').mockImplementation((file, options) => {
    if (alive) removedWhileAlive.push(String(file));
    return remove(file, options);
  });
  vi.spyOn(fs.promises, 'rm').mockImplementation(async (file, options) => {
    if (alive) removedWhileAlive.push(String(file));
    return removeAsync(file, options);
  });
  if (busyPortFile) vi.spyOn(fs, 'readFileSync').mockImplementation(((file: string, ...args: unknown[]) => {
    if (String(file).endsWith('DevToolsActivePort')) throw Object.assign(Error('Chrome is still writing the endpoint'), { code: 'EBUSY' });
    return read(file, ...args);
  }) as typeof fs.readFileSync);
  vi.spyOn(childProcess, 'spawn').mockImplementation(((executable: string, args: string[]) => {
    if (executable === process.execPath) {
      profile = args.find(arg => arg.startsWith('--user-data-dir='))!.slice('--user-data-dir='.length);
      profiles.push(profile);
      fs.writeFileSync(profile + '/DevToolsActivePort', '29997\n/devtools/browser/fixture\n');
      queueMicrotask(() => child.stderr.write('DevTools listening on ws://127.0.0.1:29997/devtools/browser/fixture\n'));
      return child;
    }
    expect(executable).toBe('taskkill.exe');
    expect(args).toEqual(['/PID', String(child.pid), '/T', '/F']);
    kills++;
    const killer = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null, kill: vi.fn() });
    queueMicrotask(() => { if (graceful) exit(); killer.emit('exit', 0); });
    return killer;
  }) as typeof childProcess.spawn);
  syncBuiltinESMExports();
  class Socket {
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;
    onclose?: () => void;
    constructor() { queueMicrotask(() => this.onopen?.()); }
    send(bytes: string) {
      const message = JSON.parse(bytes);
      queueMicrotask(() => {
        this.onmessage?.({ data: JSON.stringify({ id: message.id, result: {} }) });
        if (message.method === 'Browser.close' && graceful) exit();
      });
    }
    close() { this.onclose?.(); }
  }
  vi.stubGlobal('WebSocket', Socket);
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/json/new?about:blank')) return { json: async () => ({ webSocketDebuggerUrl: 'ws://127.0.0.1:29997/page' }) };
    if (!alive) throw Error('LISTENER_CLOSED');
    return { ok: true };
  });
  return { child, exit, removedWhileAlive, get profile() { return profile; }, get kills() { return kills; } };
}

it('does not remove the owned profile or finish cleanup before a delayed process exit', async () => {
  const f = fixture(), browser = await launchChrome(process.execPath);
  let completed = false;
  const closing = browser.cleanup().then(result => { completed = true; return result; });
  await vi.advanceTimersByTimeAsync(10000);
  expect(f.kills).toBe(1);
  expect(f.removedWhileAlive).toEqual([]);
  expect(completed).toBe(false);
  expect(fs.existsSync(f.profile)).toBe(true);
  f.exit();
  expect(await closing).toMatchObject({ browser: true, listener: true, profile_removed: true });
  expect(fs.existsSync(f.profile)).toBe(false);
});

it('accepts the Chrome endpoint event while its unique DevToolsActivePort is still locked', async () => {
  fixture({ graceful: true, busyPortFile: true });
  const browser = await launchChrome(process.execPath);
  expect(await browser.cleanup()).toMatchObject({ browser: true, listener: true, profile_removed: true });
});
