// Prints the per-hop numbers of the harness: node scripts/measure-g211-latency.mjs [wakeLoadIntervalMs] [loadMs]
import { measure } from './g211-latency-harness.mjs';
const [wake, load] = process.argv.slice(2).map(Number);
console.log(JSON.stringify(await measure({ ...(wake ? { wakeLoadIntervalMs: wake } : {}), ...(load ? { loadMs: load } : {}) }), null, 1));
process.exit(0);
