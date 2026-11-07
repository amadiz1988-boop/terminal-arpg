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

const SHOWN = "const shown = walkStart(cur, fx, fy, own) === 'display';";
const START = 'const start = !t0 ? at : Math.min(at, Math.max(t0, at - reach));';
const MUTANTS = [
  // PLAN §1.5
  ['walkStart: threshold 17', ') <= 16 ?', ') <= 17 ?'],
  ['walkStart: threshold 15', ') <= 16 ?', ') <= 15 ?'],
  ['walkStart: x floor, not round', 'Math.hypot(Math.round(cur.x) - fx', 'Math.hypot(Math.floor(cur.x) - fx'],
  ['walkStart: y floor, not round', '- fx, Math.round(cur.y) - fy)', '- fx, Math.floor(cur.y) - fy)'],
  ['timing: clamp +2000', 'Math.min(2500, serverDuration - clientDuration)', 'Math.min(2000, serverDuration - clientDuration)'],
  ['timing: clamp -2000', 'Math.max(-2500, ', 'Math.max(-2000, '],
  ['timing: FixPathTime gone', 'const fixed = ms => serverDuration > 0 ? Math.max(10, ms + share) : 1;', 'const fixed = ms => ms;'],
  ['timing: mob fast-forward is the whole path', "kd === 'mob' ? Math.min(clientDuration, spd) : clientDuration", 'clientDuration'],
  ['walk: direction from the server start', 'firstDir: walkDirection(firstX, firstY)', 'firstDir: walkDirection(to.x - server.fx, to.y - server.fy)'],
  // The review's three (REVIEW MAJOR-3)
  ['review: facing from the rounded cell', 'firstDir: walkDirection(firstX, firstY)', 'firstDir: walkDirection(cellX + stepX - Math.round(from.x), cellY + stepY - Math.round(from.y))'],
  ['review: first step x from the shown position', 'Math.sign(to.x - cellX) - from.x', 'Math.sign(to.x - from.x) - from.x'],
  ['review: first step y from the shown position', 'Math.sign(to.y - cellY) - from.y', 'Math.sign(to.y - from.y) - from.y'],
  // The review's other rules (REVIEW MAJOR-1): each of them undone
  ['review: t0 = 0 fast-forwards', START, 'const start = Math.min(at, Math.max(t0, at - reach));'],
  ['review: no real-position rule', "if (own ? cur.x === 0 && cur.y === 0 : snaps(cur, fx, fy)) return 'server';", "if (cur.x === 0 && cur.y === 0) return 'server';"],
  ['review: speed on the packet ignored', "if (event.e === 'mv' && event.spd !== undefined) entity.spd = event.spd;", ''],
  ['review: no path limit', 'const from = shown && pathCells(cur, tx, ty) <= MAX_WALKPATH ? cur : server;', 'const from = shown ? cur : server;'],
  ['review: own-cell packet ignored', 'if (!own) halt(entity, snaps(cur, fx, fy) ? server : cur, own);', ''],
  // walkStart
  ['walkStart: always server', "<= 16 ? 'display' : 'server'", "<= 16 ? 'server' : 'server'"],
  ['walkStart: always display', "<= 16 ? 'display' : 'server'", "<= 16 ? 'display' : 'display'"],
  ['walkStart: at 16 not included', ') <= 16 ?', ') < 16 ?'],
  ['walkStart: x not rounded', 'Math.hypot(Math.round(cur.x) - fx', 'Math.hypot(cur.x - fx'],
  ['walkStart: y not rounded', '- fx, Math.round(cur.y) - fy)', '- fx, cur.y - fy)'],
  ['walkStart: box, not distance', 'Math.hypot(Math.round(cur.x) - fx, Math.round(cur.y) - fy)', 'Math.max(Math.abs(Math.round(cur.x) - fx), Math.abs(Math.round(cur.y) - fy))'],
  ['walkStart: axes crossed', 'Math.hypot(Math.round(cur.x) - fx, Math.round(cur.y) - fy)', 'Math.hypot(Math.round(cur.x) - fy, Math.round(cur.y) - fx)'],
  ['walkStart: own 0,0 is a position', 'if (own ? cur.x === 0 && cur.y === 0 : snaps', 'if (own ? false : snaps'],
  ['walkStart: own x zero alone is unset', 'if (own ? cur.x === 0 && cur.y === 0 : snaps', 'if (own ? cur.x === 0 : snaps'],
  ['walkStart: own y zero alone is unset', 'if (own ? cur.x === 0 && cur.y === 0 : snaps', 'if (own ? cur.y === 0 : snaps'],
  ['walkStart: own either zero is unset', 'if (own ? cur.x === 0 && cur.y === 0 : snaps', 'if (own ? cur.x === 0 || cur.y === 0 : snaps'],
  ['walkStart: own is someone else', 'if (own ? cur.x === 0 && cur.y === 0 : snaps(cur, fx, fy))', 'if (snaps(cur, fx, fy))'],
  ['walkStart: the two entries swapped', 'if (own ? cur.x === 0', 'if (!own ? cur.x === 0'],
  // snaps
  ['snaps: threshold 17', 'cur.y - fy) > 16;', 'cur.y - fy) > 17;'],
  ['snaps: threshold 15', 'cur.y - fy) > 16;', 'cur.y - fy) > 15;'],
  ['snaps: at 16 included', 'cur.y - fy) > 16;', 'cur.y - fy) >= 16;'],
  ['snaps: threshold 16.5', 'cur.y - fy) > 16;', 'cur.y - fy) > 16.5;'],
  ['snaps: 0,0 counts as a position', '(cur.x === 0 && cur.y === 0) || Math.hypot(cur.x - fx', 'Math.hypot(cur.x - fx'],
  ['snaps: x zero alone is unset', '(cur.x === 0 && cur.y === 0) || Math.hypot(cur.x - fx', '(cur.x === 0) || Math.hypot(cur.x - fx'],
  ['snaps: y zero alone is unset', '(cur.x === 0 && cur.y === 0) || Math.hypot(cur.x - fx', '(cur.y === 0) || Math.hypot(cur.x - fx'],
  ['snaps: x rounded', 'Math.hypot(cur.x - fx, cur.y - fy) > 16', 'Math.hypot(Math.round(cur.x) - fx, cur.y - fy) > 16'],
  ['snaps: y rounded', 'Math.hypot(cur.x - fx, cur.y - fy) > 16', 'Math.hypot(cur.x - fx, Math.round(cur.y) - fy) > 16'],
  ['snaps: axes crossed', 'Math.hypot(cur.x - fx, cur.y - fy) > 16', 'Math.hypot(cur.x - fy, cur.y - fx) > 16'],
  ['snaps: box, not distance', 'Math.hypot(cur.x - fx, cur.y - fy) > 16', 'Math.max(Math.abs(cur.x - fx), Math.abs(cur.y - fy)) > 16'],
  // walkTiming: the cells
  ['timing: path from the floor x cell', 'const cellX = Math.round(from.x)', 'const cellX = Math.floor(from.x)'],
  ['timing: path from the floor y cell', 'cellY = Math.round(from.y)', 'cellY = Math.floor(from.y)'],
  ['timing: cells are the shorter side', 'const cells = Math.max(cellsX, cellsY)', 'const cells = Math.min(cellsX, cellsY)'],
  ['timing: diagonal is the longer side', 'diagonal = Math.min(cellsX, cellsY)', 'diagonal = Math.max(cellsX, cellsY)'],
  ['timing: cellsX signed', 'const cellsX = Math.abs(to.x - cellX)', 'const cellsX = to.x - cellX'],
  ['timing: cellsY signed', 'cellsY = Math.abs(to.y - cellY)', 'cellsY = to.y - cellY'],
  ['timing: on the end cell not over', 'if (cells === 0) {', 'if (false) {'],
  ['timing: on the end cell waits for t0', 'return { start: at, duration: 0,', 'return { start: t0, duration: 0,'],
  ['timing: on the end cell faces the server start', 'const dir = walkDirection(to.x - from.x, to.y - from.y);', 'const dir = walkDirection(to.x - server.fx, to.y - server.fy);'],
  ['timing: on the end cell faces first as the packet', 'const dir = walkDirection(to.x - from.x, to.y - from.y);', 'const dir = 0;'],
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
  ['timing: diagonal time left out', 'const turnAt = firstMs + diagonals * fixed(spd * 1.414);', 'const turnAt = firstMs;'],
  ['timing: straight time left out', 'const duration = turnAt + straights * fixed(spd);', 'const duration = turnAt;'],
  // walkTiming: the start
  ['timing: fast-forward not by kind', "kd === 'mob' ? Math.min(", "kd !== 'mob' ? Math.min("],
  ['timing: mob always a full cell', "kd === 'mob' ? Math.min(clientDuration, spd) : clientDuration", "kd === 'mob' ? spd : clientDuration"],
  ['timing: a future walk waits', START, 'const start = !t0 ? at : Math.max(t0, at - reach);'],
  ['timing: start ignores t0', START, 'const start = !t0 ? at : Math.min(at, at - reach);'],
  ['timing: start ignores the limit', START, 'const start = !t0 ? at : Math.min(at, t0);'],
  ['timing: no fast-forward', START, 'const start = at;'],
  ['timing: t0 = 0 is time zero', START, 'const start = !t0 ? t0 : Math.min(at, Math.max(t0, at - reach));'],
  ['timing: any early t0 starts now', '!t0 ? at :', 't0 <= 1 ? at :'],
  // walkTiming: the shape
  ['timing: a bent walk has the first segment too', 'if (Math.abs(firstX * (to.y - from.y) - firstY * (to.x - from.x)) > 1e-9) return { start, duration, firstMs: 0, firstK: 0, ...facing };', ''],
  ['timing: every walk even', 'if (Math.abs(firstX * (to.y - from.y) - firstY * (to.x - from.x)) > 1e-9) return', 'if (true) return'],
  ['timing: straight test exact', ') > 1e-9) return', ') > 0) return'],
  ['timing: straight test lax', ') > 1e-9) return', ') > 0.5) return'],
  ['review: straight test 1e-3', ') > 1e-9) return', ') > 1e-3) return'],
  ['timing: first share sqrt less', 'firstCells / (firstCells + diagonals * Math.SQRT2 + straights)', 'firstCells / (firstCells + diagonals + straights)'],
  ['timing: first share 1.414', 'firstCells / (firstCells + diagonals * Math.SQRT2 + straights)', 'firstCells / (firstCells + diagonals * 1.414 + straights)'],
  ['timing: first share without straights', 'firstCells / (firstCells + diagonals * Math.SQRT2 + straights)', 'firstCells / (firstCells + diagonals * Math.SQRT2)'],
  ['timing: first share everything', 'firstCells / (firstCells + diagonals * Math.SQRT2 + straights)', '1'],
  // walkTiming: the direction of each cell
  ['facing: first waypoint x not stepped', 'const stepX = Math.sign(to.x - cellX)', 'const stepX = 0'],
  ['facing: first waypoint y not stepped', 'stepY = Math.sign(to.y - cellY);', 'stepY = 0;'],
  ['facing: last cell always the cell direction', 'const lastDir = cellsX === cellsY ? cellDir : cellsX > cellsY ? walkDirection(stepX, 0) : walkDirection(0, stepY);', 'const lastDir = cellDir;'],
  ['facing: last cell x way never equal', 'const lastDir = cellsX === cellsY ? cellDir :', 'const lastDir = cellsX === -1 ? cellDir :'],
  ['facing: longer side reversed', 'cellsX > cellsY ? walkDirection(stepX, 0)', 'cellsX < cellsY ? walkDirection(stepX, 0)'],
  ['facing: last x cell is the cell direction', 'cellsX > cellsY ? walkDirection(stepX, 0)', 'cellsX > cellsY ? cellDir'],
  ['facing: last y cell is the cell direction', ': walkDirection(0, stepY);', ': cellDir;'],
  ['facing: cell direction is the first waypoint', 'const cellDir = walkDirection(stepX, stepY);', 'const cellDir = walkDirection(firstX, firstY);'],
  ['facing: turn from the start', 'const facing = { firstEnd: firstMs, turnAt,', 'const facing = { firstEnd: firstMs, turnAt: firstMs,'],
  ['facing: first end from the start', 'const facing = { firstEnd: firstMs,', 'const facing = { firstEnd: 0,'],
  ['facing: straight first end, unfixed', 'const facing = { firstEnd: firstMs,', 'const facing = { firstEnd: firstCells * spd,'],
  // walkDirection, from test-odin-sight-view-mutations.mjs: only a shown position off the cell reaches them
  ['walkDirection: no wrap', '% 8 + 8) % 8) % 8;', ') % 8);'],
  ['walkDirection: floor, not round', 'Math.round(((-Math.atan2', 'Math.floor(((-Math.atan2'],
  ['walkDirection: eight stays eight', '+ 8) % 8) % 8;', '+ 8) % 8);'],
  // walkFacing
  ['walkFacing: never the last', '  if (elapsed >= w.turnAt) return w.lastDir;\n', ''],
  ['walkFacing: last one tick late', 'if (elapsed >= w.turnAt) return', 'if (elapsed > w.turnAt) return'],
  ['walkFacing: last is the cell', 'return w.lastDir;', 'return w.cellDir;'],
  ['walkFacing: before the start not held', 'const left = 1 - clamp(elapsed / w.firstEnd);', 'const left = 1 - elapsed / w.firstEnd;'],
  ['walkFacing: left the wrong way', 'const left = 1 - clamp(elapsed / w.firstEnd);', 'const left = clamp(elapsed / w.firstEnd);'],
  ['walkFacing: window 0.1', 'Math.abs(w.firstX * left) < 0.001 && Math.abs(w.firstY * left) < 0.001', 'Math.abs(w.firstX * left) < 0.1 && Math.abs(w.firstY * left) < 0.1'],
  ['walkFacing: no window', 'Math.abs(w.firstX * left) < 0.001 && Math.abs(w.firstY * left) < 0.001 ? w.cellDir : w.firstDir', 'w.firstDir'],
  ['walkFacing: window on x alone', 'Math.abs(w.firstX * left) < 0.001 && Math.abs(w.firstY * left) < 0.001', 'Math.abs(w.firstX * left) < 0.001'],
  ['walkFacing: window on y alone', 'Math.abs(w.firstX * left) < 0.001 && Math.abs(w.firstY * left) < 0.001', 'Math.abs(w.firstY * left) < 0.001'],
  ['walkFacing: either axis', 'Math.abs(w.firstX * left) < 0.001 && Math.abs(w.firstY * left) < 0.001', 'Math.abs(w.firstX * left) < 0.001 || Math.abs(w.firstY * left) < 0.001'],
  ['walkFacing: first is the cell', '? w.cellDir : w.firstDir', '? w.cellDir : w.cellDir'],
  // position: the direction
  ['position: direction never moves on', 'if (entity.dir === w.dir) entity.dir = w.dir = walkFacing(w, elapsed);', ''],
  ['position: a turn is overwritten', 'if (entity.dir === w.dir) entity.dir = w.dir = walkFacing(w, elapsed);', 'entity.dir = w.dir = walkFacing(w, elapsed);'],
  ['position: direction moves once', 'entity.dir = w.dir = walkFacing(w, elapsed);', 'entity.dir = walkFacing(w, elapsed);'],
  ['position: direction not shown', ', dir: entity.dir, walking', ', walking'],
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
  ['walk: always server (negative control)', SHOWN, "const shown = walkStart(cur, fx, fy, own) === 'never';"],
  ['walk: always display', SHOWN, "const shown = walkStart(cur, fx, fy, own) !== 'never';"],
  ['walk: own decided the other way', 'const own = entity.id === selfId,', 'const own = entity.id !== selfId,'],
  ['walk: nobody is our own', 'const own = entity.id === selfId,', 'const own = false,'],
  ['walk: everybody is our own', 'const own = entity.id === selfId,', 'const own = true,'],
  ['walk: own not told to walkStart', 'const shown = walkStart(cur, fx, fy, own)', 'const shown = walkStart(cur, fx, fy)'],
  ['walk: falls through to the stop', 'entity.dir = timing.firstDir; entity.headDir = 0;\n      return;', 'entity.dir = timing.firstDir; entity.headDir = 0;'],
  // The path limit
  ['walk: limit 33', 'const MAX_WALKPATH = 32;', 'const MAX_WALKPATH = 33;'],
  ['walk: limit 31', 'const MAX_WALKPATH = 32;', 'const MAX_WALKPATH = 31;'],
  ['walk: limit from the shown cell exclusive', 'pathCells(cur, tx, ty) <= MAX_WALKPATH', 'pathCells(cur, tx, ty) < MAX_WALKPATH'],
  ['walk: fallback ignores the shown check', 'const from = shown && pathCells', 'const from = pathCells'],
  ['walk: limit from the server start, not the shown cell', 'shown && pathCells(cur, tx, ty)', 'shown && pathCells(server, tx, ty)'],
  ['walk: no-path check gone', 'if (pathCells(from, tx, ty) > MAX_WALKPATH) { halt(entity, shown ? cur : server, own); return; }', ''],
  ['walk: no-path check inclusive', 'if (pathCells(from, tx, ty) > MAX_WALKPATH)', 'if (pathCells(from, tx, ty) >= MAX_WALKPATH)'],
  ['walk: no-path stays on the server cell', 'halt(entity, shown ? cur : server, own); return;', 'halt(entity, server, own); return;'],
  ['walk: no-path stays where shown', 'halt(entity, shown ? cur : server, own); return;', 'halt(entity, cur, own); return;'],
  ['walk: no-path turns our own too', 'halt(entity, shown ? cur : server, own); return;', 'halt(entity, shown ? cur : server, false); return;'],
  ['walk: no-path keeps the old walk', 'halt(entity, shown ? cur : server, own); return;', 'return;'],
  ['pathCells: shorter side', 'const pathCells = (from, tx, ty) => Math.max(', 'const pathCells = (from, tx, ty) => Math.min('],
  ['pathCells: distance, not cells', 'Math.max(Math.abs(tx - Math.round(from.x)), Math.abs(ty - Math.round(from.y)))', 'Math.hypot(tx - Math.round(from.x), ty - Math.round(from.y))'],
  ['pathCells: x floor', 'Math.abs(tx - Math.round(from.x))', 'Math.abs(tx - Math.floor(from.x))'],
  ['pathCells: y floor', 'Math.abs(ty - Math.round(from.y))', 'Math.abs(ty - Math.floor(from.y))'],
  ['pathCells: x signed', 'Math.abs(tx - Math.round(from.x))', '(tx - Math.round(from.x))'],
  ['pathCells: y signed', 'Math.abs(ty - Math.round(from.y))', '(ty - Math.round(from.y))'],
  // A packet that starts no walk
  ['own cell: our own stopped too', 'if (!own) halt(entity, snaps(cur, fx, fy) ? server : cur, own);', 'halt(entity, snaps(cur, fx, fy) ? server : cur, own);'],
  ['own cell: always where shown', 'halt(entity, snaps(cur, fx, fy) ? server : cur, own);', 'halt(entity, cur, own);'],
  ['own cell: always on the server cell', 'halt(entity, snaps(cur, fx, fy) ? server : cur, own);', 'halt(entity, server, own);'],
  ['own cell: by the rounded cell', 'halt(entity, snaps(cur, fx, fy) ? server : cur, own);', "halt(entity, walkStart(cur, fx, fy, false) === 'server' ? server : cur, own);"],
  ['halt: old walk stays', 'entity.x = place.x; entity.y = place.y; entity.walk = null;', 'entity.x = place.x; entity.y = place.y;'],
  ['halt: x and y crossed', 'entity.x = place.x; entity.y = place.y;', 'entity.x = place.y; entity.y = place.x;'],
  ['halt: place forgotten', 'entity.x = place.x; entity.y = place.y; entity.walk = null;', 'entity.walk = null;'],
  ['halt: never turns', '    if (!own) entity.dir = 4;\n', ''],
  ['halt: turns our own too', 'if (!own) entity.dir = 4;', 'entity.dir = 4;'],
  ['halt: turns to the wrong way', 'if (!own) entity.dir = 4;', 'if (!own) entity.dir = 0;'],
  // The packet's speed
  ['speed: 0 is no speed', "if (event.e === 'mv' && event.spd !== undefined) entity.spd = event.spd;", "if (event.e === 'mv' && event.spd) entity.spd = event.spd;"],
  ['speed: from any event', "if (event.e === 'mv' && event.spd !== undefined) entity.spd", "if (event.spd !== undefined) entity.spd"],
  ['speed: absent speed taken', "if (event.e === 'mv' && event.spd !== undefined) entity.spd", "if (event.e === 'mv') entity.spd"],
  ['speed: not checked', "  if (event.e === 'mv' && event.spd !== undefined && (!Number.isSafeInteger(event.spd) || event.spd < 0)) return 'invalid_fields';\n", ''],
  ['speed: checked only by type', "(!Number.isSafeInteger(event.spd) || event.spd < 0)) return 'invalid_fields';", "typeof event.spd !== 'string') return 'invalid_fields';"],
  ['speed: checked on every event', "if (event.e === 'mv' && event.spd !== undefined && (!Number.isSafeInteger", "if (event.spd !== undefined && (!Number.isSafeInteger"],
  ['speed: finite only', "(!Number.isSafeInteger(event.spd) || event.spd < 0)", "(!Number.isFinite(event.spd) || event.spd < 0)"],
  ['speed: any integer, not a safe one', "(!Number.isSafeInteger(event.spd) || event.spd < 0)", "(!Number.isInteger(event.spd) || event.spd < 0)"],
  ['speed: below 0 let through', "(!Number.isSafeInteger(event.spd) || event.spd < 0)", "!Number.isSafeInteger(event.spd)"],
  ['speed: 0 rejected', "|| event.spd < 0)) return 'invalid_fields';", "|| event.spd <= 0)) return 'invalid_fields';"],
  ['speed: only below -1 rejected', "|| event.spd < 0)) return 'invalid_fields';", "|| event.spd < -1)) return 'invalid_fields';"],
  ['speed: both must fail', "(!Number.isSafeInteger(event.spd) || event.spd < 0)", "(!Number.isSafeInteger(event.spd) && event.spd < 0)"],
  ['walk: server start crossed', 'server = { x: fx, y: fy };', 'server = { x: fy, y: fx };'],
  ['walk: path to the wrong end', 'to: { x: tx, y: ty }', 'to: { x: ty, y: tx }'],
  ['walk: server time from the shown position', 'server: { fx, fy, tx, ty }', 'server: { fx: from.x, fy: from.y, tx, ty }'],
  ['walk: no kind', ', kd: entity.kd }', ' }'],
  ['walk: starts from t0, whatever the limit', 't0: start, ...timing', 't0, ...timing'],
  ['walk: first direction not remembered', ', dir: timing.firstDir };', ' };'],
  ['walk: drawn from the server start', 'entity.walk = { fx: from.x, fy: from.y,', 'entity.walk = { fx, fy,'],
  ['walk: keeps the packet dir', 'entity.dir = timing.firstDir; entity.headDir = 0;', 'entity.headDir = 0;'],
  ['walk: head stays turned', 'entity.dir = timing.firstDir; entity.headDir = 0;', 'entity.dir = timing.firstDir;'],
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
