import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { syncDashboardAssetVersions } from './gen-dashboard-asset-versions.mjs';

syncDashboardAssetVersions();

const target = fileURLToPath(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url));
const result = spawnSync(process.execPath, ['--check', target], { encoding: 'utf8' });
if (result.status !== 0) {
  process.stderr.write(result.stderr || String(result.error ?? 'node --check failed'));
  process.exit(result.status || 1);
}
console.log('dashboard.mjs syntax ok');
