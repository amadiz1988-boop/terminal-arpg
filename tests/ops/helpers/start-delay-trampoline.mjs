// Launched by inject-load.mjs in place of the real child: sleeps (zero CPU), then runs the real command with inherited stdio.
// The caller's timeout therefore covers the injected start latency, exactly as it would cover a slow process start.
import {spawnSync} from 'node:child_process';

const [delayMs, file, ...args] = process.argv.slice(2);
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(delayMs));
const result = spawnSync(file, args, {stdio: 'inherit', windowsHide: true});
process.exit(typeof result.status === 'number' ? result.status : 1);
