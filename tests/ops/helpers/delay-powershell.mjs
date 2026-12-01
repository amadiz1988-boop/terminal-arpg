// Deterministic stand-in for "the host is loaded": every PowerShell process the KRM browser helpers start sleeps at the end of its script,
// inside the child, so it reads its data early and reports late (a slow query) and the real execFile timeout still applies to it.
// Loaded hosts were measured at 4-17s per query (0.2-0.5s idle); this consumes no CPU.
// Use as `node --import <this file>` with KRM_TEST_POWERSHELL_DELAY_MS, or call installPowershellDelay(ms) in-process.
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

const original = childProcess.execFile;
export function installPowershellDelay(ms) {
  childProcess.execFile = function execFile(file, args, ...rest) {
    const at = Array.isArray(args) ? args.indexOf('-EncodedCommand') : -1;
    if (ms > 0 && /powershell(\.exe)?$/i.test(String(file)) && at >= 0) {
      const script = Buffer.from(args[at + 1], 'base64').toString('utf16le');
      args = args.slice();
      args[at + 1] = Buffer.from(script + `\nStart-Sleep -Milliseconds ${ms}\n`, 'utf16le').toString('base64');
    }
    return original.call(this, file, args, ...rest);
  };
  syncBuiltinESMExports();
  return () => { childProcess.execFile = original; syncBuiltinESMExports(); };
}
const fromEnv = Number(process.env.KRM_TEST_POWERSHELL_DELAY_MS);
if (fromEnv > 0) installPowershellDelay(fromEnv);
