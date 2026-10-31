// The two OS boundaries the KRM browser launcher touches that the cleanup fixtures never controlled (G8L-211 web-ci-load-timeout).
// Both fixtures use a PID and a DevTools port that do not exist, so the honest answer from the OS is fixed:
//   powershell.exe process inventory -> no owned rows ("[]")      (a real PowerShell start takes 4-17 s on a loaded host)
//   TCP connect to the DevTools port  -> ECONNREFUSED              (nothing listens there)
// The real PowerShell inventory and a real Chrome stay covered by krm-browser-cleanup-under-delay.test.ts.
import childProcess from 'node:child_process';
import net from 'node:net';
import {EventEmitter} from 'node:events';
import {syncBuiltinESMExports} from 'node:module';

export function installControlledBoundaries(t) {
  const realExecFile = childProcess.execFile;
  t.mock.method(childProcess, 'execFile', (file, args, options, callback) => {
    if (!/powershell(\.exe)?$/i.test(String(file))) return realExecFile(file, args, options, callback);
    const done = typeof options === 'function' ? options : callback;
    queueMicrotask(() => done(null, '[]', ''));
    const handle = new EventEmitter();
    handle.kill = () => true;
    return handle;
  });
  t.mock.method(net, 'createConnection', () => {
    const socket = new EventEmitter();
    socket.destroy = () => socket;
    setImmediate(() => socket.emit('error', Object.assign(Error('connect ECONNREFUSED 127.0.0.1'), {code: 'ECONNREFUSED'})));
    return socket;
  });
  syncBuiltinESMExports();
}
