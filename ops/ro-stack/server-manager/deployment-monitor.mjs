// Read-only bridge for the Server Control Center deployment monitor tab.
// Imports the G104 deployment read model (exact source 2ed51e7b, unmodified)
// and prints its krm-deployment-monitor-v1 projection as JSON. It never
// writes files, starts runners or decides deployment outcomes.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [root, runnerRoot] = process.argv.slice(2);
const here = path.dirname(fileURLToPath(import.meta.url));
const model = path.join(here, '..', 'dashboard', 'deployment-status-read-model.mjs');
try {
  if (!root) throw new Error('PRODUCTION_ROOT_REQUIRED');
  const { deploymentMonitor } = await import(pathToFileURL(model).href);
  process.stdout.write(JSON.stringify(deploymentMonitor(root, runnerRoot ? { runnerRoot } : {})));
} catch (e) {
  process.stdout.write(JSON.stringify({ schema_version: 'rsm-deployment-monitor-bridge-error', error: String(e?.message ?? e) }));
  process.exitCode = 2;
}
