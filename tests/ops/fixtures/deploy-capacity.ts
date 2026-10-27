// Inject only filesystem statistics; the child still runs the real capacity CLI.
export function capacityEnv(freeBytes: number, env = process.env): NodeJS.ProcessEnv {
  if (!Number.isSafeInteger(freeBytes) || freeBytes < 0) throw new Error('INVALID_FIXTURE_CAPACITY');
  const source = `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
if (/[\\\\/]storage-budget-guard\\.mjs$/.test(process.argv[1] || '')) {
  fs.statfsSync = () => ({ bavail: ${freeBytes}, bsize: 1 });
  syncBuiltinESMExports();
}`;
  return { ...env, NODE_OPTIONS: `${env.NODE_OPTIONS || ''} --import=data:text/javascript,${encodeURIComponent(source)}`.trim() };
}
