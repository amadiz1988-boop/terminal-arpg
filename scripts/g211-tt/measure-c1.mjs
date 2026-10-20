// G8L-211 TT-W: rewrite scripts/g211-tt/pins/c1-missing.json from the measurement (only to SHRINK it: the ratchet test refuses a
// longer list than origin/main's). Usage: node scripts/g211-tt/measure-c1.mjs --write
import { writeFileSync } from 'node:fs';
import { measureC1 } from '../lib/g211-tt/c1-measure.mjs';

const { missing, players } = measureC1();
console.log(`${missing.length} of ${players} player codes have no Chinese text in the existing tables`);
if (process.argv.includes('--write'))
  writeFileSync(new URL('./pins/c1-missing.json', import.meta.url), JSON.stringify({ _comment: 'Measured by scripts/g211-tt/measure-c1.mjs. Shrink only.', codes: missing }, null, 1) + '\n');
