import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { playerPageSource } from './lib/player-page-source.mjs';

const dashboard = await readFile('ops/ro-stack/dashboard.mjs', 'utf8');
const app = await playerPageSource();

assert.match(dashboard, /const entryView = sessionView === 'entry';/);
assert.match(app, /api\('\/api\/session\?view=entry'/);
assert.match(app, /async function hydrateCharacterSelectionEquipment\(charId\)/);
assert.match(app, /api\('\/api\/session\?view=equipment'/);

console.log('SESSION_ENTRY_LEAN_PASS checks=4');
