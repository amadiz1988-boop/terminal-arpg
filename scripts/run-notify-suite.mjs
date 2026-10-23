import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

// Keep the existing commands/arguments in order, but never hand the long file list to cmd.exe.
export const stages = JSON.parse(readFileSync(new URL('./notify-suite.json', import.meta.url), 'utf8'));
export function runNotifySuite(commands = stages) {
  // Node isolates test files; give this invocation alone a shared compiled-content cache.
  const cache = mkdtempSync(join(tmpdir(), 'notify-analysis-'));
  const env = {...process.env, HANDLER_NATIVE_WAIT_CACHE_DIR: cache};
  try {
    for (const [program, ...args] of commands) {
      const npm = program === 'npm';
      const windows = npm && process.platform === 'win32';
      const file = windows ? process.env.ComSpec ?? 'cmd.exe' : npm ? 'npm' : process.execPath;
      const argv = windows ? ['/d', '/s', '/c', `npm ${args.join(' ')}`] : args;
      const result = spawnSync(file, argv, {stdio: 'inherit', windowsHide: true, env});
      if (result.error) {console.error(result.error); return 1;}
      if (result.status !== 0) return result.status ?? 1;
    }
    return 0;
  } finally {rmSync(cache, {recursive: true, force: true});}
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]))
  process.exitCode = runNotifySuite();
