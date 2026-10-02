// Bounded test for the 48-point backfill classification (no database).
import assert from 'node:assert/strict';
import { classifyCharacter, parseStatpointTable, statCost, START_POINTS, GRANT_KEY } from './backfill-start-status-points.mjs';

const table = parseStatpointTable('Level: 1\n    Points: 48\n  - Level: 2\n    Points: 51\n  - Level: 10\n    Points: 82\n', '');
const base = { class: 0, str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, granted: 0 };
let checks = 0;
assert.equal(statCost(1), 0); assert.equal(statCost(2), 2); assert.equal(statCost(12), 23); checks += 3;
assert.equal(classifyCharacter({ ...base, base_level: 1, status_point: 0 }, table).status, 'MISSING_48'); checks += 1;
assert.equal(classifyCharacter({ ...base, base_level: 2, status_point: 3 }, table).status, 'MISSING_48'); checks += 1;
assert.equal(classifyCharacter({ ...base, base_level: 1, status_point: 48 }, table).status, 'ALREADY_NATIVE'); checks += 1;
assert.equal(classifyCharacter({ ...base, base_level: 2, str: 5, status_point: 43 }, table).status, 'ALREADY_NATIVE'); checks += 1; // 8 spent + 43 = 51
assert.equal(classifyCharacter({ ...base, base_level: 1, status_point: 20 }, table).status, 'PARTIAL'); checks += 1;
assert.equal(classifyCharacter({ ...base, base_level: 1, status_point: 90 }, table).status, 'ABOVE_NATIVE'); checks += 1;
assert.equal(classifyCharacter({ ...base, base_level: 1, status_point: 0, granted: 1 }, table).status, 'ALREADY_GRANTED'); checks += 1;
assert.equal(classifyCharacter({ ...base, class: 4008, base_level: 1, status_point: 0 }, table).status, 'SKIP_TRANSCENDENT'); checks += 1;
assert.equal(classifyCharacter({ ...base, base_level: 99, status_point: 0 }, table).status, 'UNKNOWN_LEVEL'); checks += 1;
assert.equal(START_POINTS, 48); assert.equal(GRANT_KEY, 'renewal_start_status_points_48'); checks += 2;
console.log('START_POINTS_BACKFILL_PASS checks=' + checks);
