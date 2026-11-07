// G8L-211 odin walk resume (M36): every decision of walk, position, walkStart and walkTiming, deleted and changed, must turn the Legacy differential red. Mutants live in memory (C8).
// A ✖ under a mutant is that mutant being caught, not a new red; this file's own verdict is the only result. One at a time, each with its own ceiling: a mutant that hangs or eats memory
// is recorded (TIMEOUT, MEMHOG) and the next one runs. ODIN_WALK_MUTANT_LOG appends each verdict to a file as it happens. Skipped, with the reason printed, without the Legacy snapshot.
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {appendFileSync, existsSync, readFileSync} from 'node:fs';
import {freemem} from 'node:os';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = new URL('../ops/ro-stack/dashboard/odin-entities.js', import.meta.url);
const DIFF = 'scripts/test-g211-odin-walk-legacy-diff.mjs', BROWSER = 'scripts/test-g211-odin-walk-resume-browser.mjs';
const legacyRoot = (process.env.ODIN_LEGACY_ROOT || 'E:/codex-task-data/upstream/roBrowserLegacy').replaceAll('\\', '/');
const skip = !existsSync(`${legacyRoot}/src/Renderer/Entity/EntityWalk.js`) && `no Legacy snapshot at ${legacyRoot}/src`;
if (skip) console.log(`SKIP test-g211-odin-walk-mutations: ${skip}`);
const CEILING_MS = 60000, MEMHOG_MB = 2048;

const ALWAYS_SERVER = "=== 'display' ? cur : { x: fx, y: fy }";
const MUTANTS = [
  // PLAN §1.5
  ['walkStart: threshold 17', ') <= 16 ?', ') <= 17 ?'],
  ['walkStart: threshold 15', ') <= 16 ?', ') <= 15 ?'],
  ['walkStart: x floor, not round', 'Math.hypot(Math.round(cur.x) - fx', 'Math.hypot(Math.floor(cur.x) - fx'],
  ['walkStart: y floor, not round', '- fx, Math.round(cur.y) - fy)', '- fx, Math.floor(cur.y) - fy)'],
  ['walkStart: 0,0 counts as a position', "if (cur.x === 0 && cur.y === 0) return 'server';", ''],
  ['timing: clamp +2000', 'Math.min(2500, serverDuration - clientDuration)', 'Math.min(2000, serverDuration - clientDuration)'],
  ['timing: clamp -2000', 'Math.max(-2500, ', 'Math.max(-2000, '],
  ['timing: FixPathTime gone', 'const fixed = ms => serverDuration > 0 ? Math.max(10, ms + share) : 1;', 'const fixed = ms => ms;'],
  ['timing: mob fast-forward is the whole path', "kd === 'mob' ? Math.min(clientDuration, spd) : clientDuration", 'clientDuration'],
  ['walk: direction from the server start', 'walkDirection(tx - from.x, ty - from.y)', 'walkDirection(tx - fx, ty - fy)'],
  // walkStart
  ['walkStart: always server', "<= 16 ? 'display' : 'server'", "<= 16 ? 'server' : 'server'"],
  ['walkStart: always display', "<= 16 ? 'display' : 'server'", "<= 16 ? 'display' : 'display'"],
  ['walkStart: at 16 not included', ') <= 16 ?', ') < 16 ?'],
  ['walkStart: x not rounded', 'Math.hypot(Math.round(cur.x) - fx', 'Math.hypot(cur.x - fx'],
  ['walkStart: y not rounded', '- fx, Math.round(cur.y) - fy)', '- fx, cur.y - fy)'],
  ['walkStart: box, not distance', 'Math.hypot(Math.round(cur.x) - fx, Math.round(cur.y) - fy)', 'Math.max(Math.abs(Math.round(cur.x) - fx), Math.abs(Math.round(cur.y) - fy))'],
  ['walkStart: axes crossed', 'Math.hypot(Math.round(cur.x) - fx, Math.round(cur.y) - fy)', 'Math.hypot(Math.round(cur.x) - fy, Math.round(cur.y) - fx)'],
  ['walkStart: x zero alone is unset', 'if (cur.x === 0 && cur.y === 0)', 'if (cur.x === 0)'],
  ['walkStart: y zero alone is unset', 'if (cur.x === 0 && cur.y === 0)', 'if (cur.y === 0)'],
  ['walkStart: either zero is unset', 'if (cur.x === 0 && cur.y === 0)', 'if (cur.x === 0 || cur.y === 0)'],
  // walkTiming: the cells
  ['timing: path from the floor x cell', 'const cellX = Math.round(from.x)', 'const cellX = Math.floor(from.x)'],
  ['timing: path from the floor y cell', 'cellY = Math.round(from.y)', 'cellY = Math.floor(from.y)'],
  ['timing: cells are the shorter side', 'const cells = Math.max(cellsX, cellsY)', 'const cells = Math.min(cellsX, cellsY)'],
  ['timing: diagonal is the longer side', 'diagonal = Math.min(cellsX, cellsY)', 'diagonal = Math.max(cellsX, cellsY)'],
  ['timing: cellsX signed', 'const cellsX = Math.abs(to.x - cellX)', 'const cellsX = to.x - cellX'],
  ['timing: cellsY signed', 'cellsY = Math.abs(to.y - cellY)', 'cellsY = to.y - cellY'],
  ['timing: on the end cell not over', 'if (cells === 0) return { start: at, duration: 0, firstMs: 0, firstK: 1 };', ''],
  ['timing: on the end cell waits for t0', 'if (cells === 0) return { start: at,', 'if (cells === 0) return { start: t0,'],
  ['timing: first waypoint x not stepped', 'cellX + Math.sign(to.x - cellX) - from.x', 'cellX - from.x'],
  ['timing: first waypoint y not stepped', 'cellY + Math.sign(to.y - cellY) - from.y', 'cellY - from.y'],
  ['timing: first waypoint x ignores the shown position', 'Math.sign(to.x - cellX) - from.x', 'Math.sign(to.x - cellX) - cellX'],
  ['timing: first waypoint y ignores the shown position', 'Math.sign(to.y - cellY) - from.y', 'Math.sign(to.y - cellY) - cellY'],
  ['timing: first segment not Euclidean', 'const firstCells = Math.hypot(firstX, firstY);', 'const firstCells = Math.max(Math.abs(firstX), Math.abs(firstY)) + Math.min(Math.abs(firstX), Math.abs(firstY)) * 0.414;'],
  ['timing: diagonals not less the first', 'const diagonals = Math.max(0, diagonal - 1)', 'const diagonals = diagonal'],
  ['timing: diagonals below zero', 'const diagonals = Math.max(0, diagonal - 1)', 'const diagonals = diagonal - 1'],
  ['timing: straights always less one', '(diagonal > 0 ? 0 : 1)', '1'],
  ['timing: straights never less one', '(diagonal > 0 ? 0 : 1)', '0'],
  ['timing: straights comparison', '(diagonal > 0 ? 0 : 1)', '(diagonal >= 0 ? 0 : 1)'],
  // walkTiming: the durations
  ['timing: client diagonal sqrt 2', '(firstCells + diagonals * 1.414 + straights) * spd', '(firstCells + diagonals * Math.SQRT2 + straights) * spd'],
  ['timing: client without diagonals', '(firstCells + diagonals * 1.414 + straights) * spd', '(firstCells + straights) * spd'],
  ['timing: client without straights', '(firstCells + diagonals * 1.414 + straights) * spd', '(firstCells + diagonals * 1.414) * spd'],
  ['timing: client without the first segment', '(firstCells + diagonals * 1.414 + straights) * spd', '(diagonals * 1.414 + straights) * spd'],
  ['timing: server diagonal sqrt 2', 'Math.min(serverCellsX, serverCellsY) * 0.414', 'Math.min(serverCellsX, serverCellsY) * (Math.SQRT2 - 1)'],
  ['timing: server cells shorter side', '(Math.max(serverCellsX, serverCellsY) + ', '(Math.min(serverCellsX, serverCellsY) + '],
  ['timing: server x signed', 'const serverCellsX = Math.abs(server.tx - server.fx)', 'const serverCellsX = server.tx - server.fx'],
  ['timing: server y signed', 'serverCellsY = Math.abs(server.ty - server.fy)', 'serverCellsY = server.ty - server.fy'],
  ['timing: gap reversed', 'Math.min(2500, serverDuration - clientDuration)', 'Math.min(2500, clientDuration - serverDuration)'],
  ['timing: gap unbounded', 'Math.max(-2500, Math.min(2500, serverDuration - clientDuration))', '(serverDuration - clientDuration)'],
  ['timing: gap not shared', ')) / cells;', '));'],
  ['timing: no 10 ms floor', 'Math.max(10, ms + share)', 'ms + share'],
  ['timing: 9 ms floor', 'Math.max(10, ms + share)', 'Math.max(9, ms + share)'],
  ['timing: speed 0 keeps no time', "ms + share) : 1;", "ms + share) : ms;"],
  ['timing: speed 0 fixed too', 'serverDuration > 0 ? Math.max(10', 'serverDuration >= 0 ? Math.max(10'],
  ['timing: first segment not fixed', 'const firstMs = fixed(firstCells * spd);', 'const firstMs = firstCells * spd;'],
  ['timing: diagonal cells take the straight time', 'diagonals * fixed(spd * 1.414)', 'diagonals * fixed(spd)'],
  ['timing: diagonal time left out', 'firstMs + diagonals * fixed(spd * 1.414) + straights * fixed(spd)', 'firstMs + straights * fixed(spd)'],
  ['timing: straight time left out', 'firstMs + diagonals * fixed(spd * 1.414) + straights * fixed(spd)', 'firstMs + diagonals * fixed(spd * 1.414)'],
  // walkTiming: the start
  ['timing: fast-forward not by kind', "kd === 'mob' ? Math.min(", "kd !== 'mob' ? Math.min("],
  ['timing: mob always a full cell', "kd === 'mob' ? Math.min(clientDuration, spd) : clientDuration", "kd === 'mob' ? spd : clientDuration"],
  ['timing: a future walk waits', 'const start = Math.min(at, Math.max(t0, at - reach));', 'const start = Math.max(t0, at - reach);'],
  ['timing: start ignores t0', 'const start = Math.min(at, Math.max(t0, at - reach));', 'const start = Math.min(at, at - reach);'],
  ['timing: start ignores the limit', 'const start = Math.min(at, Math.max(t0, at - reach));', 'const start = Math.min(at, t0);'],
  ['timing: no fast-forward', 'const start = Math.min(at, Math.max(t0, at - reach));', 'const start = at;'],
  // walkTiming: the shape
  ['timing: a bent walk has the first segment too', 'if (Math.abs(firstX * (to.y - from.y) - firstY * (to.x - from.x)) > 1e-9) return { start, duration, firstMs: 0, firstK: 0 };', ''],
  ['timing: every walk even', 'if (Math.abs(firstX * (to.y - from.y) - firstY * (to.x - from.x)) > 1e-9) return', 'if (true) return'],
  ['timing: straight test exact', ') > 1e-9) return', ') > 0) return'],
  ['timing: straight test lax', ') > 1e-9) return', ') > 0.5) return'],
  ['timing: first share sqrt less', 'firstCells / (firstCells + diagonals * Math.SQRT2 + straights)', 'firstCells / (firstCells + diagonals + straights)'],
  ['timing: first share 1.414', 'firstCells / (firstCells + diagonals * Math.SQRT2 + straights)', 'firstCells / (firstCells + diagonals * 1.414 + straights)'],
  ['timing: first share without straights', 'firstCells / (firstCells + diagonals * Math.SQRT2 + straights)', 'firstCells / (firstCells + diagonals * Math.SQRT2)'],
  ['timing: first share everything', 'firstCells / (firstCells + diagonals * Math.SQRT2 + straights)', '1'],
  // position
  ['position: no walk guard', '  if (!w) return { x: entity.x, y: entity.y, walking: false };\n', ''],
  ['position: y distance from zero', 'dy = w.ty - w.fy', 'dy = w.ty'],
  ['position: x distance from zero', 'const dx = w.tx - w.fx', 'const dx = w.tx'],
  ['position: starts late', 'const elapsed = at - w.t0;', 'const elapsed = at - w.t0 - 100;'],
  ['position: never over', 'const k = elapsed >= w.duration ? 1 : elapsed < w.firstMs', 'const k = elapsed < w.firstMs'],
  ['position: over one tick late', 'const k = elapsed >= w.duration ? 1', 'const k = elapsed > w.duration ? 1'],
  ['position: first segment ends one tick late', ': elapsed < w.firstMs ? clamp', ': elapsed <= w.firstMs ? clamp'],
  ['position: first segment not special', ': elapsed < w.firstMs ? clamp(elapsed / w.firstMs) * w.firstK :\n', ':\n'],
  ['position: before the start not held', 'clamp(elapsed / w.firstMs) * w.firstK', 'elapsed / w.firstMs * w.firstK'],
  ['position: first segment reaches the whole way', 'clamp(elapsed / w.firstMs) * w.firstK', 'clamp(elapsed / w.firstMs)'],
  ['position: rest starts from zero', 'w.firstK + (elapsed - w.firstMs)', '(elapsed - w.firstMs)'],
  ['position: rest counted from the start', '(elapsed - w.firstMs) / (w.duration - w.firstMs)', 'elapsed / (w.duration - w.firstMs)'],
  ['position: rest over the whole time', '(elapsed - w.firstMs) / (w.duration - w.firstMs)', '(elapsed - w.firstMs) / w.duration'],
  ['position: rest overshoots', '/ (w.duration - w.firstMs) * (1 - w.firstK)', '/ (w.duration - w.firstMs)'],
  ['position: walking always', 'walking: k < 1 };', 'walking: true };'],
  ['position: walking never', 'walking: k < 1 };', 'walking: false };'],
  ['position: walking at the end too', 'walking: k < 1 };', 'walking: k <= 1 };'],
  // walk
  ['walk: own cell walks', 'if (tx !== fx || ty !== fy) {', '{'],
  ['walk: x alone decides own cell', 'if (tx !== fx || ty !== fy) {', 'if (tx !== fx) {'],
  ['walk: y alone decides own cell', 'if (tx !== fx || ty !== fy) {', 'if (ty !== fy) {'],
  ['walk: both must differ', 'if (tx !== fx || ty !== fy) {', 'if (tx !== fx && ty !== fy) {'],
  ['walk: shown position is the resting cell', 'const cur = position(entity, at);', 'const cur = { x: entity.x, y: entity.y };'],
  ['walk: always server (negative control)', ALWAYS_SERVER, "=== 'never' ? cur : { x: fx, y: fy }"],
  ['walk: always display', ALWAYS_SERVER, "!== 'never' ? cur : { x: fx, y: fy }"],
  ['walk: server start crossed', '{ x: fx, y: fy };', '{ x: fy, y: fx };'],
  ['walk: path to the wrong end', 'to: { x: tx, y: ty }', 'to: { x: ty, y: tx }'],
  ['walk: server time from the shown position', 'server: { fx, fy, tx, ty }', 'server: { fx: from.x, fy: from.y, tx, ty }'],
  ['walk: no kind', ', kd: entity.kd }', ' }'],
  ['walk: starts from t0, whatever the limit', 't0: start, ...timing', 't0, ...timing'],
  ['walk: drawn from the server start', 'entity.walk = { fx: from.x, fy: from.y,', 'entity.walk = { fx, fy,'],
  ['walk: keeps the packet dir', 'entity.dir = walkDirection(tx - from.x, ty - from.y); entity.headDir = 0;', 'entity.headDir = 0;'],
  ['walk: head stays turned', 'entity.dir = walkDirection(tx - from.x, ty - from.y); entity.headDir = 0;', 'entity.dir = walkDirection(tx - from.x, ty - from.y);'],
];

const note = line => {
  console.log(line);
  if (process.env.ODIN_WALK_MUTANT_LOG) appendFileSync(process.env.ODIN_WALK_MUTANT_LOG, `${line}\n`);
};
const childEnv = extra => { const env = {...process.env, ...extra}; delete env.NODE_TEST_CONTEXT; return env; };
const rssMb = pid => {
  try {
    const row = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {encoding:'utf8', windowsHide:true, timeout:5000});
    return Number(row.split('","')[4]?.replace(/\D/g, '')) / 1024 || 0;
  } catch { return 0; }
};
// One child, its own ceiling and its own memory watch; only this PID is ever killed.
function run(args, env, ceiling = CEILING_MS) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['--max-old-space-size=512', ...args], {cwd:root, env, windowsHide:true});
    let output = '', why = null;
    const stop = reason => { why = reason; child.kill('SIGKILL'); };
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    const ceilingTimer = setTimeout(() => stop('TIMEOUT'), ceiling);
    const watch = process.platform === 'win32' ? setInterval(() => { if (rssMb(child.pid) > MEMHOG_MB) stop('MEMHOG'); }, 2000) : null;
    child.on('close', status => { clearTimeout(ceilingTimer); clearInterval(watch); resolve({status, output, why}); });
  });
}
const hook = mutation => `data:text/javascript;base64,${Buffer.from(`import {registerHooks} from 'node:module';
  registerHooks({load(url, context, next) {
    const result = next(url, context);
    if (!url.endsWith('/odin-entities.js')) return result;
    const source = String(result.source).replaceAll('\\r\\n', '\\n'), [from, to] = ${JSON.stringify(mutation.slice(1))};
    if (source.split(from).length !== 2) throw Error('MUTATION_TOOL_ERROR anchor');
    return {...result, source: source.replace(from, () => to)};
  }});`).toString('base64')}`;
const verdict = ({status, output, why}) => why ?? (/MUTATION_TOOL_ERROR|SyntaxError/.test(output) ? 'INVALID' : status === 0 ? 'SURVIVED' : status === 1 ? 'CAUGHT' : 'INVALID');
const shard = process.env.ODIN_WALK_MUTANT_ONLY ? new RegExp(process.env.ODIN_WALK_MUTANT_ONLY) : null;

test('every anchor is live and unique', {skip}, () => {
  const text = readFileSync(source, 'utf8').replaceAll('\r\n', '\n');
  for (const [name, anchor] of MUTANTS) assert.equal(text.split(anchor).length, 2, `MUTATION_TOOL_ERROR ${name}`);
});
test('every decision of the walk, mutated, turns the Legacy differential red', {skip, timeout:1200000}, async () => {
  assert.ok(freemem() >= 3 * 2 ** 30, 'at least 3 GiB free before children');
  const base = await run(['--test', '--test-timeout=30000', DIFF], childEnv());
  assert.equal(base.status, 0, `baseline red: ${base.output.slice(-400)}`);
  const bad = [];
  for (const mutation of MUTANTS.filter(row => !shard || shard.test(row[0]))) {
    const result = await run(['--import', hook(mutation), '--test', '--test-timeout=30000', DIFF], childEnv());
    const outcome = verdict(result);
    note(`${outcome} | ${mutation[0]} | rc=${result.status}`);
    if (outcome !== 'CAUGHT') bad.push(`${outcome} ${mutation[0]}`);
  }
  assert.deepEqual(bad, []);
});
test('the jump to the server start, on the page, turns the browser scenario red', {skip, timeout:180000}, async () => {
  const [, from, to] = MUTANTS.find(row => row[0].includes('negative control'));
  const result = await run(['--test', '--test-timeout=120000', BROWSER], childEnv({ODIN_WALK_BROWSER_MUTANT: JSON.stringify([from, to])}), 170000);
  const moved = /moved [\d.e-]+ cells in [\d.e-]+ ms/.exec(result.output)?.[0];
  note(`BROWSER ${verdict(result)} | ${moved ?? 'no frame verdict'} | rc=${result.status}`);
  assert.equal(verdict(result), 'CAUGHT');
  assert.ok(moved, result.output.slice(-400));
  assert.match(result.output, /MUTATION_APPLIED/);
});
