// Prints the per-hop numbers of the harness: node scripts/measure-g211-latency.mjs
import { measure } from './g211-latency-harness.mjs';
console.log(JSON.stringify(await measure(), null, 1));
process.exit(0);
