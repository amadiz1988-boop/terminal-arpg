import {itemDisplayChecks} from './item-display-browser-checks.mjs';
const [scenario, mutant] = process.argv.slice(2);
await itemDisplayChecks({scenario, mutant});
console.log(`PASS item display ${scenario} ${mutant ?? 'normal'}`);
