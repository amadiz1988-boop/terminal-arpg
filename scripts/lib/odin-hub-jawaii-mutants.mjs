// G8L-211 hub-jawaii: one mutant per decision of every function the change added (odin-rbl-feed shiftOf / toClient / toServer / COORDS / shiftEvent,
// odin-rbl-closure borrowedAliases / packWalkable / gatWalkable / borrowedShifts, odin-rbl-assets verifyRecord / payloadOf, odin-rbl-stage enter),
// each a deleted line or a changed condition (lesson M36). Mutated in memory by the same registerHooks preload as odin-n45 (lesson C8).
import { spawn } from 'node:child_process';
import { ROOT, preload } from './odin-n45-mutants.mjs';

export { ROOT };
const F = 'odin-rbl-feed.mjs', C = 'odin-rbl-closure.mjs', A = 'odin-rbl-assets.mjs', S = 'odin-rbl-stage.mjs';
const HUB = 'scripts/test-g211-odin-hub-jawaii.mjs';
// The stage's mutants are killed by the browser case of the missing-pieces test (a shifted copy map), only that case runs.
export const TESTS = { [F]: [HUB], [C]: [HUB], [A]: [HUB], [S]: ['scripts/test-g211-odin-rbl-missing.mjs'] };
const STAGE_ONLY = ['--test-name-pattern=mapShift'];
export const INPUTS = ['ops/ro-stack/dashboard/odin-rbl-feed.mjs', 'ops/ro-stack/dashboard/odin-rbl-stage.mjs', 'ops/ro-stack/dashboard/app.js',
  'scripts/lib/odin-rbl-closure.mjs', 'scripts/lib/odin-rbl-assets.mjs', 'scripts/lib/odin-n45-mutants.mjs', 'docs/project-control/odin-rbl-v1-private-assets.json',
  'public/ro/data/odin-map-cells/g8l_hub.bin', 'scripts/lib/odin-hub-jawaii-mutants.mjs', 'scripts/test-g211-odin-hub-jawaii-mutations.mjs', HUB,
  'scripts/test-g211-odin-rbl-missing.mjs'];

// [id, file, from, to]: from must occur exactly once.
export const MUTANTS = [
  // shiftOf
  ['shiftOf.dx-not-integer', F, 'Number.isInteger(row?.dx) && Number.isInteger(row?.dy)', 'Number.isInteger(row?.dy)'],
  ['shiftOf.dy-not-integer', F, 'Number.isInteger(row?.dx) && Number.isInteger(row?.dy)', 'Number.isInteger(row?.dx)'],
  ['shiftOf.and-to-or', F, 'Number.isInteger(row?.dx) && Number.isInteger(row?.dy)', 'Number.isInteger(row?.dx) || Number.isInteger(row?.dy)'],
  ['shiftOf.finite-not-integer', F, 'Number.isInteger(row?.dx) && Number.isInteger(row?.dy)', 'Number.isFinite(row?.dx) && Number.isFinite(row?.dy)'],
  ['shiftOf.no-optional-table', F, 'const row = table?.[map];', 'const row = table[map];'],
  ['shiftOf.no-optional-row', F, 'Number.isInteger(row?.dx) && Number.isInteger(row?.dy)', 'Number.isInteger(row.dx) && Number.isInteger(row.dy)'],
  ['shiftOf.dx-dy-swapped', F, '{ dx: row.dx, dy: row.dy }', '{ dx: row.dy, dy: row.dx }'],
  // toClient / toServer
  ['toClient.dx-minus', F, '[x + shift.dx, y + shift.dy] : [x, y]);\nexport const toServer', '[x - shift.dx, y + shift.dy] : [x, y]);\nexport const toServer'],
  ['toClient.dy-minus', F, '[x + shift.dx, y + shift.dy] : [x, y]);\nexport const toServer', '[x + shift.dx, y - shift.dy] : [x, y]);\nexport const toServer'],
  ['toClient.dx-dropped', F, '[x + shift.dx, y + shift.dy] : [x, y]);\nexport const toServer', '[x, y + shift.dy] : [x, y]);\nexport const toServer'],
  ['toClient.swapped-axes', F, '[x + shift.dx, y + shift.dy] : [x, y]);\nexport const toServer', '[y + shift.dx, x + shift.dy] : [x, y]);\nexport const toServer'],
  ['toClient.no-null-guard', F, '(shift ? [x + shift.dx, y + shift.dy] : [x, y]);\nexport const toServer', '[x + shift.dx, y + shift.dy];\nexport const toServer'],
  ['toServer.dx-plus', F, '[x - shift.dx, y - shift.dy] : [x, y]);', '[x + shift.dx, y - shift.dy] : [x, y]);'],
  ['toServer.dy-plus', F, '[x - shift.dx, y - shift.dy] : [x, y]);', '[x - shift.dx, y + shift.dy] : [x, y]);'],
  ['toServer.dy-dropped', F, '[x - shift.dx, y - shift.dy] : [x, y]);', '[x - shift.dx, y] : [x, y]);'],
  ['toServer.no-null-guard', F, '(shift ? [x - shift.dx, y - shift.dy] : [x, y]);', '[x - shift.dx, y - shift.dy];'],
  // COORDS: each event's cells
  ['coords.in.xy-dropped', F, "in: [['', 'x', 'y'], ['w', 'tx', 'ty']],", "in: [['w', 'tx', 'ty']],"],
  ['coords.in.walk-dropped', F, "in: [['', 'x', 'y'], ['w', 'tx', 'ty']],", "in: [['', 'x', 'y']],"],
  ['coords.mv.from-dropped', F, "mv: [['', 'fx', 'fy'], ['', 'tx', 'ty']],", "mv: [['', 'tx', 'ty']],"],
  ['coords.mv.to-dropped', F, "mv: [['', 'fx', 'fy'], ['', 'tx', 'ty']],", "mv: [['', 'fx', 'fy']],"],
  ['coords.stop.dropped', F, "stop: [['', 'x', 'y']],", 'stop: [],'],
  ['coords.slide.dropped', F, "slide: [['', 'x', 'y']],", 'slide: [],'],
  ['coords.unit.dropped', F, "unit: [['', 'x', 'y']],", 'unit: [],'],
  ['coords.gnd.dropped', F, "gnd: [['', 'x', 'y']],", 'gnd: [],'],
  ['coords.cast.dropped', F, "cast: [['', 'x', 'y']],", 'cast: [],'],
  ['coords.in.x-only', F, "in: [['', 'x', 'y'], ['w', 'tx', 'ty']],", "in: [['', 'x', 'x'], ['w', 'tx', 'ty']],"],
  // shiftEvent
  ['shiftEvent.no-shift-guard', F, 'const rows = shift && event && Object.hasOwn(COORDS, event.e) ? COORDS[event.e] : [];', 'const rows = event && Object.hasOwn(COORDS, event.e) ? COORDS[event.e] : [];'],
  ['shiftEvent.no-event-guard', F, 'const rows = shift && event && Object.hasOwn', 'const rows = shift && Object.hasOwn'],
  ['shiftEvent.no-own-check', F, 'shift && event && Object.hasOwn(COORDS, event.e) ? COORDS[event.e] : []', 'shift && event ? COORDS[event.e] : []'],
  ['shiftEvent.empty-returns-copy', F, '  if (!rows.length) return event;\n', ''],
  ['shiftEvent.no-copy', F, '  const out = { ...event };\n', '  const out = event;\n'],
  ['shiftEvent.nested-no-copy', F, 'const dst = key ? (out[key] = { ...src }) : out;', 'const dst = key ? src : out;'],
  ['shiftEvent.nested-into-event', F, 'const dst = key ? (out[key] = { ...src }) : out;', 'const dst = key ? (out[key] = { ...src }) : event;'],
  ['shiftEvent.missing-parent-continues', F, 'if (!src || !Number.isFinite(src[xk])', 'if (!Number.isFinite(src[xk])'],
  ['shiftEvent.x-not-checked', F, 'if (!src || !Number.isFinite(src[xk]) || !Number.isFinite(src[yk])) continue;', 'if (!src || !Number.isFinite(src[yk])) continue;'],
  ['shiftEvent.y-not-checked', F, 'if (!src || !Number.isFinite(src[xk]) || !Number.isFinite(src[yk])) continue;', 'if (!src || !Number.isFinite(src[xk])) continue;'],
  ['shiftEvent.finite-to-defined', F, '!Number.isFinite(src[xk]) || !Number.isFinite(src[yk])', 'src[xk] === undefined || src[yk] === undefined'],
  ['shiftEvent.continue-to-break', F, '!Number.isFinite(src[yk])) continue;', '!Number.isFinite(src[yk])) break;'],
  ['shiftEvent.shift-unused', F, '[dst[xk], dst[yk]] = toClient(shift, src[xk], src[yk]);', '[dst[xk], dst[yk]] = [src[xk], src[yk]];'],
  ['shiftEvent.axes-swapped', F, '[dst[xk], dst[yk]] = toClient(shift, src[xk], src[yk]);', '[dst[yk], dst[xk]] = toClient(shift, src[xk], src[yk]);'],
  // the feed's one call
  ['feed.shift-not-applied', F, 'const event = shiftEvent(raw, shift());', 'const event = raw;'],
  ['feed.shift-null', F, 'const event = shiftEvent(raw, shift());', 'const event = shiftEvent(raw, null);'],
  ['feed.default-shift-hub', F, 'hasEntity = () => false, shift = () => null })', 'hasEntity = () => false, shift = () => ({ dx: 1, dy: 1 }) })'],
  // closure: the alias rows, the window, the blocked list
  ['alias.no-own-check', C, '    if (!Object.hasOwn(BORROWED_MAPS, map)) continue;\n    for (const ext', '    for (const ext'],
  ['alias.gat-dropped', C, "for (const ext of ['rsw', 'gnd', 'gat']) aliases[", "for (const ext of ['rsw', 'gnd']) aliases["],
  ['alias.wrong-target', C, '= `${BORROWED_MAPS[map].as}.${ext}`;', '= `${map}.${ext}`;'],
  ['shifts.no-own-check', C, '    if (!Object.hasOwn(table, map)) continue;\n    const { as, dx, dy }', '    const { as, dx, dy }'],
  ['shifts.dx-negative-ok', C, 'if (dx < 0 || dy < 0 ||', 'if (dy < 0 ||'],
  ['shifts.dy-negative-ok', C, 'if (dx < 0 || dy < 0 ||', 'if (dx < 0 ||'],
  ['shifts.width-edge', C, 'hub.width + dx > gat.width', 'hub.width + dx >= gat.width'],
  ['shifts.height-edge', C, 'hub.height + dy > gat.height', 'hub.height + dy >= gat.height'],
  ['shifts.width-unchecked', C, 'hub.width + dx > gat.width || ', ''],
  ['shifts.height-unchecked', C, ' || hub.height + dy > gat.height', ''],
  ['shifts.hub-wall-listed', C, 'if (hub.walkable(x, y) && !gat.walkable(x + dx, y + dy))', 'if (!gat.walkable(x + dx, y + dy))'],
  ['shifts.nothing-listed', C, 'if (hub.walkable(x, y) && !gat.walkable(x + dx, y + dy))', 'if (hub.walkable(x, y) && gat.walkable(x + dx, y + dy))'],
  ['shifts.dx-not-added', C, '!gat.walkable(x + dx, y + dy)', '!gat.walkable(x, y + dy)'],
  ['shifts.dy-not-added', C, '!gat.walkable(x + dx, y + dy)', '!gat.walkable(x + dx, y)'],
  ['shifts.row-without-blocked', C, 'shifts[map] = { as, dx, dy, blocked };', 'shifts[map] = { as, dx, dy };'],
  ['pack.wall-walkable', C, 'block.types[i] & TYPE.WALKABLE ? 1 : 0', '1'],
  ['pack.block-offset', C, 'bx * LIMITS.block + (i % block.width)', '(i % block.width)'],
  ['pack.row-stride', C, 'cells[(by * LIMITS.block + Math.floor(i / block.width)) * pack.width', 'cells[(Math.floor(i / block.width)) * pack.width'],
  ['gat.no-magic-check', C, "bytes.length < 14 || bytes.toString('latin1', 0, 4) !== 'GRAT'", 'bytes.length < 14'],
  ['gat.no-size-check', C, '|| bytes.length !== 14 + width * height * 20', ''],
  ['gat.no-positive-check', C, '!(width > 0 && height > 0) || ', ''],
  ['gat.cell-stride', C, '14 + (y * width + x) * 20 + 16', '14 + (y * width + x) * 20'],
  ['gat.row-major', C, '(y * width + x) * 20 + 16', '(x * height + y) * 20 + 16'],
  ['gat.walkable-negated', C, '] & TYPE.WALKABLE) !== 0 };', '] & TYPE.WALKABLE) === 0 };'],
  // assets: the record's rules and what the stage is told
  ['record.shift-not-covered-ok', A, "if (!record.world.covered.includes(map)) problems.push(`${map} is shifted but not covered`);", ''],
  ['record.alias-unchecked', A, "if (alias[`${map}.${ext}`] !== `${as}.${ext}`) problems.push(", 'if (false) problems.push('],
  ['record.alias-any', A, "if (alias[`${map}.${ext}`] !== `${as}.${ext}`)", 'if (!alias[`${map}.${ext}`])'],
  ['record.dx-fraction-ok', A, '!Number.isInteger(dx) || !Number.isInteger(dy) || dx < 0 || dy < 0', '!Number.isInteger(dy) || dx < 0 || dy < 0'],
  ['record.dy-fraction-ok', A, '!Number.isInteger(dx) || !Number.isInteger(dy) || dx < 0 || dy < 0', '!Number.isInteger(dx) || dx < 0 || dy < 0'],
  ['record.dx-negative-ok', A, '|| dx < 0 || dy < 0) problems', '|| dy < 0) problems'],
  ['record.dy-negative-ok', A, '|| dx < 0 || dy < 0) problems', '|| dx < 0) problems'],
  ['payload.mapShift-dropped', A, '...(Object.keys(record.world?.shifts ?? {}).length ? { mapShift:', '...(false ? { mapShift:'],
  ['payload.mapShift-blocked-leaks', A, '.map(([map, { dx, dy }]) => [map, { dx, dy }])', '.map(([map, row]) => [map, row])'],
  ['record.shifts-not-kept', A, '...(Object.keys(world.shifts ?? {}).length ? { shifts: world.shifts } : {}) }', '}'],
  // the stage's hero
  ['stage.hero-unshifted', S, 'toClient(shift, at.x, at.y)', 'toClient(null, at.x, at.y)'],
  ['stage.shift-not-looked-up', S, 'shift = shiftOf(mapShift, frame.map);', 'shift = null;'],
  ['stage.feed-unshifted', S, 'shift: () => shift })', 'shift: () => null })'],
  ['stage.shift-wrong-map', S, 'shiftOf(mapShift, frame.map)', 'shiftOf(mapShift, map)'],
];

// The stage is not loaded by node: the test's server reads it from disk and the browser runs it, so the mutant is put into those bytes
// (fs.readFileSync of that one file, the way scripts/lib/mutation-scope.mjs RECORD_HOOK hooks reads).
function servedPreload(mutant) {
  return `${preload(null)}
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const read = fs.readFileSync;
    fs.readFileSync = function (file, ...rest) {
      const out = read.call(this, file, ...rest);
      if (typeof file !== 'string' || !file.replaceAll('\\\\', '/').endsWith('/${mutant[1]}')) return out;
      const source = String(out).replaceAll('\\r\\n', '\\n'), from = ${JSON.stringify(mutant[2])};
      if (source.split(from).length !== 2) throw Error('mutation anchor drift: ${mutant[0]}');
      return Buffer.from(source.replace(from, () => ${JSON.stringify(mutant[3])}));
    };
    syncBuiltinESMExports();`;
}

// One mutant (or the baseline, mutant null): the file's tests, resolves { verdict, ms, output } with verdict
// BASELINE-GREEN / BASELINE-RED / KILLED / SURVIVED / INVALID (anchor drift, load error, signal, MEMHOG, TIMEOUT).
export function runMutant(mutant, { timeoutMs = 120000 } = {}) {
  const tests = mutant ? TESTS[mutant[1]] : [HUB];
  const extra = mutant?.[1] === S ? STAGE_ONLY : [];
  const childEnv = { ...process.env };
  delete childEnv.NODE_TEST_CONTEXT;
  const started = Date.now();
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['--max-old-space-size=1024', '--import', `data:text/javascript;base64,${Buffer.from(mutant?.[1] === S ? servedPreload(mutant) : preload(mutant)).toString('base64')}`,
      '--test', '--test-concurrency=1', '--test-timeout=100000', ...extra, ...tests], { cwd: ROOT, env: childEnv, windowsHide: true });
    let output = '', timedOut = false;
    const keep = chunk => { if (output.length < 4 * 2 ** 20) output += chunk; };
    child.stdout.on('data', keep); child.stderr.on('data', keep);
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const ms = Date.now() - started;
      let verdict;
      if (timedOut) verdict = 'TIMEOUT';
      else if (/MEMHOG/.test(output) || code === 97) verdict = 'MEMHOG';
      else if (signal || /mutation anchor drift|SyntaxError|ERR_MODULE_NOT_FOUND|out of memory/.test(output)) verdict = 'INVALID';
      else if (!mutant) verdict = code === 0 ? 'BASELINE-GREEN' : 'BASELINE-RED';
      else if (code === 0) verdict = 'SURVIVED';
      else verdict = /ERR_ASSERTION|AssertionError/.test(output) ? 'KILLED' : 'INVALID';
      resolve({ id: mutant?.[0] ?? 'baseline', file: mutant?.[1] ?? null, verdict, code, signal, ms, output });
    });
  });
}
