import {itemDisplayChecks} from './item-display-browser-checks.mjs';
const [scenario, mode, screenshot, head, base] = process.argv.slice(2);
const mutant = mode === 'normal' ? undefined : mode;
await itemDisplayChecks({scenario, mutant, screenshot, head, base});
console.log(`PASS item display ${scenario} ${mutant ?? 'normal'}`);
