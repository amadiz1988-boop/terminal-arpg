import { mkdir, rmdir, stat, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const HEAVY_TEST_DIRECTORY = process.platform === 'win32'
  ? 'E:/codex-task-data/g211-tools/locks/heavy-test'
  : path.join(tmpdir(), 'g211-tools', 'locks', 'heavy-test');

// merge.ps1 sets LOCALCI_HOLDS_HEAVY only after acquiring its lane and compatibility marker.
// An inherited lease is borrowed: never reacquire it or remove the parent's lock.
export async function withPerformanceLease(run, { directory = HEAVY_TEST_DIRECTORY,
  inherited = process.env.LOCALCI_HOLDS_HEAVY === '1' } = {}) {
  let owned = false;
  if (inherited) {
    if (!(await stat(directory)).isDirectory()) throw new Error('HEAVY_TEST_DIRECTORY_REQUIRED');
  } else {
    await mkdir(path.dirname(directory), { recursive: true });
    try { await mkdir(directory); owned = true; }
    catch (error) {
      if (error.code === 'EEXIST') throw new Error('HEAVY_TEST_BUSY');
      throw error;
    }
  }
  const heartbeat = setInterval(() => {
    const now = new Date();
    void utimes(directory, now, now).catch(error => { heartbeatError = error; });
  }, 600000);
  let heartbeatError;
  try {
    const result = await run({ directory, inherited, owned });
    if (heartbeatError) throw heartbeatError;
    return result;
  } finally {
    clearInterval(heartbeat);
    if (owned) await rmdir(directory);
  }
}
