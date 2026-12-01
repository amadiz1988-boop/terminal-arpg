// G8L-211 odin-audio W2: generate ops/ro-stack/dashboard/combat-sound-tables.mjs from the pinned RBL bytes.
// Usage: node scripts/generate-combat-sound-tables.mjs --write | --check
import { readFileSync, writeFileSync } from 'node:fs';
import { buildTables, loadRblSource, renderTablesModule } from './lib/rbl-sound-tables.mjs';

export const OUTPUT = new URL('../ops/ro-stack/dashboard/combat-sound-tables.mjs', import.meta.url);
export const generate = () => renderTablesModule(buildTables(loadRblSource()));

if (import.meta.url === new URL(process.argv[1], 'file:///').href || process.argv[1]?.endsWith('generate-combat-sound-tables.mjs')) {
  const mode = process.argv[2];
  if (mode !== '--write' && mode !== '--check') { console.error('usage: --write | --check'); process.exit(2); }
  const expected = generate();
  if (mode === '--write') { writeFileSync(OUTPUT, expected); console.log('written', OUTPUT.pathname); }
  else {
    const actual = readFileSync(OUTPUT, 'utf8');
    if (actual !== expected) { console.error('DRIFT: combat-sound-tables.mjs differs from the generator output'); process.exit(1); }
    console.log('ok');
  }
}
