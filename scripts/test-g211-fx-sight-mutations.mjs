// G8L-211 #577: every judgement and comparison of the changed functions, one line deleted and one condition changed, plus the call sites and the sight query.
// Mutants live in memory (registerHooks and readFileSync), never in the product tree. Two run at a time. A mutant runs its recorded first killer (lib/odin-fx-sight-killers.json) and, if that does not kill it, every suite.
// KILLED is a case that failed against an applied mutant. A crash, a timeout, a memory breach or a mutant that was not applied says nothing about the mutant: INVALID or TIMEOUT, and the table is red.
// A pull request that touched no input prints SKIP_NOT_TOUCHED (lib/mutation-scope.mjs); a push to main always runs. The anchors are checked either way: app.js is not an input, since nearly every pull request touches it, so its mount lines are watched by anchor and by the suite's app.js case.
// node scripts/test-g211-fx-sight-mutations.mjs --write-killers <log> records the killers of a run's log; --self-hog proves the watchdog on a real 3 GB child, by hand, with 6 GB available.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { freemem, tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, describe, it, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { missingInputs, RECORD_HOOK, scopeDecision } from './lib/mutation-scope.mjs';

const REPO = fileURLToPath(new URL('../', import.meta.url));
const SUITES = ['scripts/test-g211-fx-sight-eye.mjs', 'scripts/test-g211-damage-eye.mjs'];
const KILLERS_FILE = new URL('./lib/odin-fx-sight-killers.json', import.meta.url);
const dash = name => new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url);
const DASHBOARD_INPUTS = ['odin-eye-damage.js', 'odin-eye.js', 'archive/self-written/odin-ground.js', 'odin-entities.js', 'rift-viewer/rift-core.js', 'damage-fx-gl.mjs', 'damage-fx-view.mjs', 'damage-fx.mjs', 'archive/self-written/odin-fx-engine.mjs', 'odin-fx-gl.mjs', 'odin-fx-data.generated.js', 'odin-eye-post.js', 'odin-eye-text.js', 'combat-timeline.mjs', 'player-combat-event.mjs', 'command-outcome.mjs', 'reason-text.generated.mjs',
  // G8L-211 P1 (#618): odin-entities.js loads the roBrowserLegacy port.
  'odin-rbl-adapter.mjs', ...['excerpts.js', 'Renderer/Entity/EntityAction.js', 'Renderer/Entity/EntityAnimations.js', 'Renderer/Entity/EntityWalk.js', 'Utils/PathFinding.js'].map(file => `vendor/robrowser-legacy/${file}`)];
// What the table's verdict depends on; the control below checks this list against what the suites really load.
export const INPUTS = [
  'package-lock.json',
  ...DASHBOARD_INPUTS.map(name => `ops/ro-stack/dashboard/${name}`),
  ...SUITES,
  'scripts/test-g211-fx-sight-mutations.mjs',
  'scripts/lib/mutation-scope.mjs', 'scripts/lib/odin-fx-sight-killers.json', 'scripts/lib/odin-fx-fixture.mjs',
  'scripts/lib/damage-gl-double.mjs', 'docs/project-control/odin-damage-v1-private-assets.json', // Q3: the eye's numbers draw through a GL double of their own
  'tests/ops/odin-eye-fixture.ts',
];
const DAMAGE = 'odin-eye-damage.js', EYE = 'odin-eye.js', APP = 'app.js';
const LIST = 'if (!sightEntities) return null;';
const MATCH = 'if (e?.id === id && Number.isFinite(e.x) && Number.isFinite(e.y)) return e;';
const REPEAT = 'if (sightFrame === st.sightAt || (frame && sightMapName === null)) return false;';
const NEWMAP = `if (changed) {
        sightMapName = name; sightMap = { name }; sightSelf = false; sightIdentity = null;
      }`;
const CLOCK = 'st.sightAt = st.opened && (!options.sightActive || safe(options.sightActive) === true) ? t : null;';
const TABLE = 'sightEntities = name !== null ? view.entities : null;';
const SELFID = 'const self = sightEntity(view?.selfId ?? NaN), identity = self?.identity ?? null;';
const SELFSET = 'if (self) { sightX = self.x; sightY = self.y; sightSelf = true; sightIdentity = identity; }';
const HOLDSET = 'hold.x = entity.x * SIGHT_X; hold.y = entity.y * SIGHT_Y; hold.map = sightMap;';
const OPEN = 'if (!st.opened || !visible() || !st.field) return null;';
const POS = 'if (!Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite)) return null; // every(fn) with a builtin: no closure, no array';
const ID = 'if (!held && (!Number.isSafeInteger(id) || id <= 0)) return null;';
const SIGHTHOLD = 'if (held.map !== sightMap) return null;';
const SEEN = 'const seen = sightSelf ? sightEntity(id) : null;';
const ANSWER = 'if (seen) return answerSight((seen.x - sightX) * SIGHT_X, (seen.y - sightY) * SIGHT_Y, position, holdOf(seen), out);'; // B2: the answer lands in the caller's out
const FRAMEFREE = 'if (syncSight(true) && st.opened) freeSight();';
const FREEFX = 'try { if (fx?.stats().enabled) { fx.free(); fx.preload(); } } catch (error) { fxFault(fx.fail, error); }';
const MOUNTLINE = '  sightFrame: t => globalThis.roOdinSight?.tick(t),\n  sight: t => globalThis.roOdinSight?.view(t),\n';
const KEEPSELF = 'else if (finite(selfId) && id === Number(selfId)) p = selfCell;'; // B2: the scratch cell stands in for the self point
const MONSTER = "if (record) p = actorInto('monster', record, id);"; // B2: a counted scan (recordOf) and the scratch cell replace find() and point()
const PLAYER = "else if ((record = recordOf(live.players, id))) p = actorInto('player', record, id);";
const WRAP = 'if (!p) return p;';

export const MUTANTS = [
  // sightEntity
  ['entity: delete no-list guard', DAMAGE, LIST, ''],
  ['entity: invert no-list guard', DAMAGE, LIST, 'if (sightEntities) return null;'],
  ['entity: scan only the first row', DAMAGE, 'n < sightEntities.length', 'n < 1'],
  ['entity: delete match', DAMAGE, MATCH, ''],
  ['entity: any id matches', DAMAGE, 'e?.id === id && ', ''],
  ['entity: id compare inverted', DAMAGE, 'e?.id === id', 'e?.id !== id'],
  ['entity: text id passes', DAMAGE, 'e?.id === id', 'e?.id == id'],
  ['entity: junk row throws', DAMAGE, 'e?.id === id', 'e.id === id'],
  ['entity: x not checked', DAMAGE, 'Number.isFinite(e.x) && ', ''],
  ['entity: y not checked', DAMAGE, ' && Number.isFinite(e.y)', ''],
  ['entity: text x passes', DAMAGE, 'Number.isFinite(e.x)', 'finite(e.x)'],
  ['entity: text y passes', DAMAGE, 'Number.isFinite(e.y)', 'finite(e.y)'],
  // syncSight
  ['sync: delete once-a-frame', DAMAGE, REPEAT, ''],
  ['sync: invert once-a-frame', DAMAGE, REPEAT, 'if (sightFrame !== st.sightAt) return false;'],
  ['sync: frame not recorded', DAMAGE, 'sightFrame = st.sightAt;', ''],
  ['sync: read without a frame', DAMAGE, 'sightFrame === null ? null : safe(readSight)', 'safe(readSight)'],
  ['sync: frame test inverted', DAMAGE, 'sightFrame === null ? null : safe(readSight)', 'sightFrame !== null ? null : safe(readSight)'],
  ['sync: read unguarded', DAMAGE, 'sightFrame === null ? null : safe(readSight)', 'sightFrame === null ? null : readSight()'],
  ['sync: undefined view throws', DAMAGE, 'name = view?.map ?? null', 'name = view.map ?? null'],
  ['sync: undefined map kept apart from null', DAMAGE, 'name = view?.map ?? null', 'name = view?.map'],
  ['sync: delete map change', DAMAGE, NEWMAP, ''],
  ['sync: map change inverted', DAMAGE, 'name !== sightMapName ||', 'name === sightMapName ||'],
  ['sync: a closed lane is no change', DAMAGE, 'name !== sightMapName ||', '(name !== null && name !== sightMapName) ||'],
  ['sync: a new map is no change', DAMAGE, 'name !== sightMapName || ', ''],
  ['sync: a new base is no change', DAMAGE, ' || (identity && sightIdentity && identity !== sightIdentity)', ''],
  ['sync: no self yet counts as a new base', DAMAGE, '(identity && sightIdentity && ', '(sightIdentity && '],
  ['sync: first self counts as a new base', DAMAGE, '(identity && sightIdentity && ', '(identity && '],
  ['sync: identity compare inverted', DAMAGE, 'identity !== sightIdentity', 'identity === sightIdentity'],
  ['sync: frees without a change', DAMAGE, 'return changed;', 'return true;'],
  ['sync: map name not stored', DAMAGE, 'sightMapName = name; sightMap', 'sightMap'],
  ['sync: map token is the name, a return revives', DAMAGE, 'sightMap = { name };', 'sightMap = name;'],
  ['sync: token not renewed', DAMAGE, 'sightMap = { name }; ', 'sightMap ??= { name }; '],
  ['sync: self kept over a change', DAMAGE, ' sightSelf = false; sightIdentity = null;', ' sightIdentity = null;'],
  ['sync: identity kept over a change', DAMAGE, ' sightSelf = false; sightIdentity = null;', ' sightSelf = false;'],
  ['sync: delete table', DAMAGE, TABLE, ''],
  ['sync: table without a map', DAMAGE, TABLE, 'sightEntities = view?.entities;'],
  ['sync: map test inverted', DAMAGE, 'name !== null ? view.entities : null', 'name === null ? view.entities : null'],
  ['sync: selfId read unguarded', DAMAGE, 'sightEntity(view?.selfId ?? NaN)', 'sightEntity(view.selfId ?? NaN)'],
  ['sync: text selfId passes', DAMAGE, 'sightEntity(view?.selfId ?? NaN)', 'sightEntity(Number(view?.selfId))'],
  ['sync: no selfId matches a row with no id', DAMAGE, 'sightEntity(view?.selfId ?? NaN)', 'sightEntity(view?.selfId)'],
  ['sync: self is any first row', DAMAGE, 'sightEntity(view?.selfId ?? NaN)', 'sightEntities?.[0]'],
  ['sync: identity not read', DAMAGE, 'identity = self?.identity ?? null', 'identity = null'],
  ['sync: no self throws', DAMAGE, 'identity = self?.identity ?? null', 'identity = self.identity ?? null'],
  ['sync: delete self copy', DAMAGE, SELFSET, ''],
  ['sync: self x not copied', DAMAGE, 'sightX = self.x; ', ''],
  ['sync: self y not copied', DAMAGE, 'sightY = self.y; ', ''],
  ['sync: self never seen', DAMAGE, ' sightSelf = true;', ''],
  ['sync: identity not recorded', DAMAGE, ' sightIdentity = identity; }', ' }'],
  ['sync: never reports', DAMAGE, 'return changed;', 'return false;'],
  // answerSight
  ['answer: offset x dropped', DAMAGE, '(dx + position[0])', '(dx)'],
  ['answer: offset y dropped', DAMAGE, '(dy + position[1] + position[2])', '(dy + position[2])'],
  ['answer: offset z dropped', DAMAGE, '(dy + position[1] + position[2])', '(dy + position[1])'],
  ['answer: y axis flipped', DAMAGE, 'out.y = v.y + (FEET - (dy', 'out.y = v.y + (FEET + (dy'],
  ['answer: held not cleared', DAMAGE, 'out.held = held;', 'out.held = held ?? out.held;'],
  // holdOf and keepDamage
  ['hold: keyed by the frame record', DAMAGE, 'const key = entity.identity ?? entity;', 'const key = entity;'],
  ['hold: identity required', DAMAGE, 'const key = entity.identity ?? entity;', 'const key = entity.identity;'],
  ['hold: new every call', DAMAGE, 'if (!hold) {', 'if (true) {'],
  ['hold: not registered', DAMAGE, ' damageHolds.add(hold); }', ' }'],
  ['hold: not stored', DAMAGE, ' sightHolds.set(key, hold);', ''],
  ['hold: not marked sight', DAMAGE, 'map: sightMap, sight: true }', 'map: sightMap }'],
  ['hold: delete update', DAMAGE, HOLDSET, ''],
  ['hold: x not updated', DAMAGE, 'hold.x = entity.x * SIGHT_X; ', ''],
  ['hold: y not updated', DAMAGE, 'hold.y = entity.y * SIGHT_Y; ', ''],
  ['hold: map not updated', DAMAGE, ' hold.map = sightMap;', ''],
  ['hold: x at world scale', DAMAGE, 'hold.x = entity.x * SIGHT_X;', 'hold.x = entity.x;'],
  ['hold: y at world scale', DAMAGE, 'hold.y = entity.y * SIGHT_Y;', 'hold.y = entity.y;'],
  ['keep: no copy, the effect follows', DAMAGE, 'const kept = { ...hold };', 'const kept = hold;'],
  ['keep: copy not registered', DAMAGE, ' damageHolds.add(kept);', ''],
  // projectDamage
  ['project: x scale 1', DAMAGE, 'SIGHT_X = groundCell?.x / CELL', 'SIGHT_X = 1'],
  ['project: y scale 1', DAMAGE, 'SIGHT_Y = -groundCell?.y / CELL', 'SIGHT_Y = 1'],
  ['project: y without the ground tilt', DAMAGE, 'SIGHT_Y = -groundCell?.y / CELL', 'SIGHT_Y = GROUND_CELL / CELL'],
  ['project: x not from the module', DAMAGE, 'SIGHT_X = groundCell?.x / CELL', 'SIGHT_X = GROUND_CELL / CELL'],
  ['project: y sign', DAMAGE, 'SIGHT_Y = -groundCell?.y / CELL', 'SIGHT_Y = groundCell?.y / CELL'],
  ['project: no ground module throws', DAMAGE, 'root.roOdinGround?.project(', 'root.roOdinGround.project('],
  ['project: sight without a ground', DAMAGE, 'groundCell ? source.sight(st.sightAt) : null', 'source.sight(st.sightAt)'],
  ['project: ground test inverted', DAMAGE, 'groundCell ? source.sight(st.sightAt) : null', 'groundCell ? null : source.sight(st.sightAt)'],
  ['project: delete open guard', DAMAGE, OPEN, ''],
  ['project: ignores closed', DAMAGE, '!st.opened || ', ''],
  ['project: ignores hidden', DAMAGE, ' || !visible()', ''],
  ['project: delete position guard', DAMAGE, POS, ''],
  ['project: not a list passes', DAMAGE, '!Array.isArray(position) || ', ''],
  ['project: any length passes', DAMAGE, 'position.length !== 3 || ', ''],
  ['project: length compare inverted', DAMAGE, 'position.length !== 3', 'position.length === 3'],
  ['project: bad offsets pass', DAMAGE, ' || !position.every(Number.isFinite)', ''],
  ['project: text offsets pass', DAMAGE, 'position.every(Number.isFinite)', 'position.every(finite)'],
  ['project: any object is a hold', DAMAGE, 'const held = damageHolds.has(entity) ? entity : null;', "const held = entity && typeof entity === 'object' ? entity : null;"],
  ['project: delete non-number guard', DAMAGE, 'if (!held && !finite(entity)) return null;', ''],
  ['project: non-number guard skips ids', DAMAGE, 'if (!held && !finite(entity)) return null;', 'if (!held && finite(entity)) return null;'],
  ['project: delete id guard', DAMAGE, ID, ''],
  ['project: unsafe id passes', DAMAGE, '!Number.isSafeInteger(id) || ', ''],
  ['project: zero id passes', DAMAGE, ' || id <= 0', ''],
  ['project: negative id passes', DAMAGE, 'id <= 0', 'id < 0'],
  ['delete sight query', DAMAGE, 'syncSight();\n      if (held?.sight)', 'if (held?.sight)'],
  ['track: delete sight query', DAMAGE, "syncSight();\n      const live = safe(source.live), own = positionOf('self'), tracked", "const live = safe(source.live), own = positionOf('self'), tracked"],
  ['delete sight lookup answer', DAMAGE, ANSWER, ''],
  ['project: sight hold not special', DAMAGE, 'if (held?.sight) {', 'if (false) {'],
  ['project: sight hold throws on a plain id', DAMAGE, 'if (held?.sight) {', 'if (held.sight) {'],
  ['project: delete sight hold map test', DAMAGE, SIGHTHOLD, ''],
  ['project: sight hold map test inverted', DAMAGE, SIGHTHOLD, 'if (held.map === sightMap) return null;'],
  ['project: sight hold on live.map', DAMAGE, SIGHTHOLD, 'if (held.map !== safe(source.live)?.map) return null;'],
  ['project: sight hold x without the scale', DAMAGE, 'held.x - sightX * SIGHT_X', 'held.x - sightX'],
  ['project: sight hold y without the scale', DAMAGE, 'held.y - sightY * SIGHT_Y', 'held.y - sightY'],
  ['project: entity without self', DAMAGE, SEEN, 'const seen = sightEntity(id);'],
  ['project: self test inverted', DAMAGE, SEEN, 'const seen = sightSelf ? null : sightEntity(id);'],
  ['project: x not relative', DAMAGE, 'answerSight((seen.x - sightX)', 'answerSight((seen.x)'],
  ['project: y not relative', DAMAGE, '(seen.y - sightY) * SIGHT_Y, position', '(seen.y) * SIGHT_Y, position'],
  // The old path: judgements of the same function, behaviour unchanged.
  ['old: delete no-live guard', DAMAGE, 'if (!live) return null;', ''],
  ['old: delete no-self guard', DAMAGE, 'if (!readCell(selfCell, fromLive ? live.playerX : own.x, fromLive ? live.playerY : own.y)) return null;', ''],
  ['old: hold survives a new map', DAMAGE, 'held.map === live.map ? held : null', 'held'],
  ['old: hold stopped by observed', DAMAGE, 'held.map === live.map ? held : null', 'safe(source.observed) !== false && held.map === live.map ? held : null'],
  ['old: delete self id', DAMAGE, KEEPSELF, ''],
  ['old: self id compare inverted', DAMAGE, 'id === Number(selfId)', 'id !== Number(selfId)'],
  ['old: observed ignored', DAMAGE, 'else if (safe(source.observed) !== false) {', 'else {'],
  ['old: delete monster row', DAMAGE, MONSTER, 'if (0) {}'],
  ['old: delete player row', DAMAGE, PLAYER, 'if (0) {}'],
  ['old: track ignored', DAMAGE, 'const p = positionOf(actorKey(kind, id)) ?? record;', 'const p = record;'],
  ['old: no key, no place', DAMAGE, 'if (!p) return null; // No S4', 'if (false) return null; // No S4'],
  ['old: no hold issued', DAMAGE, 'else damageHolds.add(hold = { x: p.x, y: p.y, map: live.map });', 'else hold = { x: p.x, y: p.y, map: live.map };'],
  // odin-eye.js and app.js: call sites
  ['delete eye source', EYE, 'sight: options.sight ?? (() => null), ', ''],
  ['eye: ground scale wrong', EYE, 'GROUND_CELL: 35 / ZM', 'GROUND_CELL: CELL'],
  ['eye: frame gives no clock', EYE, CLOCK, ''],
  ['eye: closing frames keep the clock', EYE, 'st.sightAt = st.opened && (', 'st.sightAt = ('],
  ['eye: a lane that is not open is read', EYE, ' && (!options.sightActive || safe(options.sightActive) === true) ? t', ' ? t'],
  ['eye: no lane option reads nothing', EYE, '(!options.sightActive || safe(options.sightActive) === true) ? t', '(safe(options.sightActive) === true) ? t'],
  ['eye: lane option unguarded', EYE, 'safe(options.sightActive) === true) ? t', 'options.sightActive() === true) ? t'],
  ['eye: any lane answer opens it', EYE, 'safe(options.sightActive) === true) ? t', 'safe(options.sightActive) !== false) ? t'],
  ['eye: pause keeps the clock', EYE, 'function pause() {\n      st.sightAt = null;', 'function pause() {'],
  ['eye: close keeps the clock', EYE, 'function close() {\n      fx?.clear();\n      st.sightAt = null;', 'function close() {\n      fx?.clear();'],
  ['eye: wrapper unguarded', DAMAGE, WRAP, ''],
  ['eye: spawn takes the moving hold', DAMAGE, 'get held() { return copy ??= keepDamage(kept); }', 'get held() { return kept; }'],
  ['eye: a copy per instance', DAMAGE, 'copy ??= keepDamage(kept)', 'keepDamage(kept)'],
  ['eye: a copy per project', DAMAGE, 'get held() { return copy ??= keepDamage(kept); }', 'held: kept && keepDamage(kept)'],
  ['eye: frame frees nothing', EYE, FRAMEFREE, ''],
  ['eye: frame reads before the tick', EYE, "if (options.sightFrame) { try { options.sightFrame(t); } catch { /* The lane never stops the eye's own frame. */ } }\n      if (syncSight(true) && st.opened) freeSight();", "if (syncSight(true) && st.opened) freeSight();\n      if (options.sightFrame) { try { options.sightFrame(t); } catch { /* The lane never stops the eye's own frame. */ } }"],
  ['eye: frame always frees', EYE, FRAMEFREE, 'if (st.opened) freeSight();'],
  ['eye: closing frames free', EYE, FRAMEFREE, 'if (syncSight(true)) freeSight();'],
  ['eye: frame reads before any query', EYE, FRAMEFREE, 'if (syncSight() && st.opened) freeSight();'],
  ['sync: frames never read', DAMAGE, '(frame && sightMapName === null)', 'frame'],
  ['sync: queries never read a first map', DAMAGE, '(frame && sightMapName === null)', '(sightMapName === null)'],
  ['sync: frames read once anything was read', DAMAGE, '(frame && sightMapName === null)', '(frame && sightMap === null)'],
  ['eye: numbers not cleared', EYE, 'safe(options.clearDamage); try { if (fx?.stats()', 'try { if (fx?.stats()'],
  ['eye: clearDamage unguarded', EYE, 'safe(options.clearDamage); try { if (fx?.stats()', 'options.clearDamage?.(); try { if (fx?.stats()'],
  ['eye: a halted engine restarts', EYE, 'if (fx?.stats().enabled) {', 'if (fx) {'],
  ['eye: effects not cleared', EYE, ' fx.free(); fx.preload(); ', ' fx.preload(); '],
  ['eye: engine left unready', EYE, ' fx.free(); fx.preload(); ', ' fx.free(); '],
  ['eye: a fault while freeing stops the frame', EYE, FREEFX, 'if (fx?.stats().enabled) { fx.free(); fx.preload(); }'],
  ['app: lane object required', APP, MOUNTLINE, '  sightFrame: t => globalThis.roOdinSight?.tick(t),\n  sight: t => globalThis.roOdinSight.view(t),\n'],
  ['delete call site', APP, MOUNTLINE, '  sightFrame: t => globalThis.roOdinSight?.tick(t),\n'],
  ['app: wrong clock', APP, MOUNTLINE, '  sightFrame: t => globalThis.roOdinSight?.tick(t),\n  sight: () => globalThis.roOdinSight?.view(),\n'],
];

function hookFor(file, from, to) {
  const target = dash(file).href, path = fileURLToPath(dash(file)).toLowerCase();
  return `import { registerHooks, syncBuiltinESMExports } from 'node:module';
    import fs from 'node:fs';
    const swap = text => { const source = String(text), from = ${JSON.stringify(from)};
      if (source.split(from).length !== 2) throw Error('mutation anchor drift');
      console.log('MUTANT_APPLIED');
      return source.replace(from, () => ${JSON.stringify(to)}); };
    registerHooks({ load(url, context, next) { const result = next(url, context);
      return url === ${JSON.stringify(target)} ? { ...result, source: swap(result.source) } : result; } });
    const read = fs.readFileSync;
    fs.readFileSync = function (name, ...rest) { const value = read.call(this, name, ...rest);
      const text = name instanceof URL ? name.href === ${JSON.stringify(target)} : String(name).toLowerCase() === ${JSON.stringify(path)};
      return text && typeof value === 'string' ? swap(value) : value; };
    syncBuiltinESMExports();`;
}
const GB = 1024 ** 3, MEMHOG_BYTES = 2 * GB, MIN_FREE_BYTES = 3 * GB, WATCH_MS = 1000, BLIND_READS = 5, MUTANT_MS = 120000;
const FIRST_FAILURE = /^\s*(?:\u2716|not ok \d+ -) (.+?)(?: \(\d|$)/mu;
function readRss(pid) {
  const [file, args] = process.platform === 'win32' ? ['tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']] : ['ps', ['-o', 'rss=', '-p', String(pid)]];
  return new Promise(resolve => execFile(file, args, { windowsHide: true, timeout: 5000 }, (error, stdout) => {
    const kb = process.platform === 'win32' ? /"([\d,.\s]+?)\s*K"\s*$/.exec(stdout)?.[1] : stdout;
    const digits = error ? '' : String(kb ?? '').replace(/\D/g, '');
    resolve(digits ? Number(digits) * 1024 : null);
  }));
}
// --max-old-space-size bounds the V8 heap only, and one mutant of another table grew to 39.5 GB under it, so the size of the process itself is what is watched.
function watchMemory(child, breach, { rss = readRss, free = freemem } = {}) {
  let reading = false, blind = 0;
  const timer = setInterval(async () => {
    const available = free();
    if (available < MIN_FREE_BYTES) return breach(`LOW_MEMORY free=${(available / GB).toFixed(2)}GB`);
    if (reading) return;
    reading = true;
    const bytes = await rss(child.pid);
    reading = false;
    if (bytes === null) { if (++blind >= BLIND_READS) breach(`WATCHDOG_BLIND ${blind} reads`); return; }
    blind = 0;
    if (bytes > MEMHOG_BYTES) breach(`MEMHOG rss=${(bytes / GB).toFixed(2)}GB`);
  }, WATCH_MS);
  return () => clearInterval(timer);
}
// One suite in its own process, stopped at its first failure.
function runSuite(suite, { hook, pattern, stopAtFailure = true, env = {}, limits = {} } = {}) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['--max-old-space-size=1024', ...(hook ? ['--import', hook] : []), '--test-reporter=spec', ...(pattern ? [`--test-name-pattern=${pattern}`] : []), suite],
      { cwd: REPO, windowsHide: true, env: { ...process.env, G211_DAMAGE_EYE_PROBE: '1', NODE_TEST_CONTEXT: undefined, NODE_OPTIONS: undefined, ...env } });
    let output = '', timedOut = false, stopped = false, invalid = '';
    const settled = () => stopped || timedOut || invalid;
    const stopWatch = watchMemory(child, reason => { if (settled()) return; invalid = reason; child.kill('SIGKILL'); }, limits);
    const take = chunk => { if (output.length < 4 * 1024 * 1024) output += chunk; if (stopAtFailure && !settled() && FIRST_FAILURE.test(output)) { stopped = true; child.kill(); } };
    child.stdout.on('data', take);
    child.stderr.on('data', chunk => { if (output.length < 4 * 1024 * 1024) output += chunk; });
    const timer = setTimeout(() => { if (settled()) return; timedOut = true; child.kill(); }, limits.ms ?? MUTANT_MS);
    child.on('close', (status, signal) => { clearTimeout(timer); stopWatch(); resolve({ status, signal, output, timedOut, stopped, invalid }); });
  });
}
// Only a case that failed against an applied mutant is a kill; anything short of a clean exit or a kill says nothing about the mutant.
export function classify(child) {
  const invalid = reason => ({ verdict: 'INVALID', reason, by: '' });
  if (child.invalid) return invalid(child.invalid);
  if (child.timedOut) return { verdict: 'TIMEOUT', reason: 'TIMEOUT', by: '' };
  if (/mutation anchor drift/.test(child.output)) return invalid('ANCHOR_DRIFT');
  if (/SyntaxError|ReferenceError/.test(child.output)) return invalid('BROKEN_MUTANT');
  if (!child.output.includes('MUTANT_APPLIED')) return invalid('NOT_APPLIED');
  const failed = FIRST_FAILURE.exec(child.output)?.[1] ?? '';
  if (failed && (child.stopped || child.status === 1)) return { verdict: 'KILLED', reason: '', by: failed };
  if (child.status === 0 && !child.signal && !failed) return { verdict: 'SURVIVED', reason: '', by: '' };
  return invalid(child.signal ? `SIGNAL ${child.signal}` : `EXIT ${child.status}`);
}
let killers = {};
try { killers = JSON.parse(readFileSync(KILLERS_FILE, 'utf8')); } catch { /* No record: every mutant runs every suite. */ }
const escapeName = name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
async function run(file, from, to, name) {
  const hook = `data:text/javascript,${encodeURIComponent(hookFor(file, from, to))}`, killer = killers[name];
  if (killer) {
    const quick = classify(await runSuite(killer[0], { hook, pattern: `^${escapeName(killer[1])}$` }));
    if (quick.verdict === 'KILLED') return { ...quick, suite: killer[0], quick: true };
  }
  // Renamed, or no longer the case that catches it: only every suite can say it survived.
  let result, suite;
  for (suite of SUITES) {
    result = classify(await runSuite(suite, { hook }));
    if (result.verdict !== 'SURVIVED') break;
  }
  return { ...result, suite, quick: false };
}
// Control first: a red baseline must not pass for a kill. It also says what the suites load, which is what the skip decision's list has to cover.
async function runControl() {
  const folder = mkdtempSync(join(tmpdir(), 'g211-fx-sight-')), record = join(folder, 'loaded.txt');
  writeFileSync(record, '');
  try {
    const hook = `data:text/javascript,${encodeURIComponent(RECORD_HOOK)}`;
    const runs = [];
    for (const suite of SUITES) runs.push(await runSuite(suite, { hook, stopAtFailure: false, env: { G211_LOADED_FILES: record } }));
    return { runs, loaded: readFileSync(record, 'utf8').split('\n').filter(Boolean) };
  } finally { rmSync(folder, { recursive: true, force: true }); }
}
const CRASHES = { 'an abort': 'process.abort();', 'a crash exit': 'process.exit(7);', 'a load failure': 'throw new Error("boom");' };
function declareExecutorCases() {
  const APPLIED = 'MUTANT_APPLIED', FAILED = `${APPLIED}\n\u2716 a case (1ms)`;
  for (const [child, verdict, reason] of [
    [{ invalid: 'MEMHOG rss=2.10GB', output: FAILED, status: 1 }, 'INVALID', 'MEMHOG rss=2.10GB'],
    [{ timedOut: true, output: APPLIED, status: null, signal: 'SIGTERM' }, 'TIMEOUT', 'TIMEOUT'],
    [{ output: APPLIED, status: 134 }, 'INVALID', 'EXIT 134'],
    [{ output: FAILED, status: 134 }, 'INVALID', 'EXIT 134'],
    [{ output: APPLIED, status: null, signal: 'SIGSEGV' }, 'INVALID', 'SIGNAL SIGSEGV'],
    [{ output: FAILED, status: null, signal: 'SIGSEGV' }, 'INVALID', 'SIGNAL SIGSEGV'],
    [{ output: APPLIED, status: 1 }, 'INVALID', 'EXIT 1'],
    [{ output: `${FAILED}\nReferenceError: x`, status: 1 }, 'INVALID', 'BROKEN_MUTANT'],
    [{ output: 'mutation anchor drift', status: 1 }, 'INVALID', 'ANCHOR_DRIFT'],
    [{ output: 'no marker', status: 0 }, 'INVALID', 'NOT_APPLIED'],
    [{ output: FAILED, status: 1 }, 'KILLED', ''],
    [{ output: FAILED, status: null, signal: 'SIGTERM', stopped: true }, 'KILLED', ''],
    [{ output: APPLIED, status: 0 }, 'SURVIVED', ''],
  ]) test(`executor: ${JSON.stringify(child)} is ${verdict}`, () => {
    const result = classify(child);
    assert.deepEqual([result.verdict, result.reason], [verdict, reason]);
  });
  const hookOf = code => `data:text/javascript,${encodeURIComponent(`console.log('MUTANT_APPLIED'); ${code}`)}`;
  for (const [name, code] of Object.entries(CRASHES)) test(`executor: ${name} on a real child is not a kill`, { timeout: 60000 }, async () => {
    assert.equal(classify(await runSuite(SUITES[0], { hook: hookOf(code) })).verdict, 'INVALID');
  });
  const HANG = 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600000);';
  test('executor: a real child over the size limit is killed and named', { timeout: 60000 }, async () => {
    const result = classify(await runSuite(SUITES[0], { hook: hookOf(HANG), limits: { rss: async () => 3 * GB } }));
    assert.equal(result.verdict, 'INVALID');
    assert.match(result.reason, /^MEMHOG rss=3\.00GB$/);
  });
  test('executor: a watchdog that cannot read is invalid', { timeout: 60000 }, async () => {
    assert.match(classify(await runSuite(SUITES[0], { hook: hookOf(HANG), limits: { rss: async () => null } })).reason, /^WATCHDOG_BLIND/);
  });
  test('executor: a machine short of memory is invalid', { timeout: 60000 }, async () => {
    assert.match(classify(await runSuite(SUITES[0], { hook: hookOf(HANG), limits: { free: () => GB } })).reason, /^LOW_MEMORY/);
  });
  test('executor: a hang is a timeout, not a kill', { timeout: 60000 }, async () => {
    assert.equal(classify(await runSuite(SUITES[0], { hook: hookOf(HANG), limits: { ms: 3000 } })).verdict, 'TIMEOUT');
  });
}
function writeKillers(logs) {
  const found = {};
  for (const log of logs) for (const line of readFileSync(log, 'utf8').split('\n')) {
    const hit = /KILLED \| (.+?) \| \S+ \| (scripts\/\S+) \| (.+?) \| quick=/.exec(line);
    if (hit) found[hit[1]] ??= [hit[2], hit[3]];
  }
  const kept = Object.fromEntries(MUTANTS.map(([name]) => name).filter(name => found[name]).map(name => [name, found[name]]));
  writeFileSync(KILLERS_FILE, `${JSON.stringify(kept, null, 1)}\n`);
  console.log(`${Object.keys(kept).length} killers of ${MUTANTS.length} mutants`);
}
async function selfHog() {
  const hog = 'const held = []; for (let n = 0; n < 48; n++) { held.push(Buffer.alloc(64 * 1024 * 1024, 1)); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); } Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20000);';
  const result = classify(await runSuite(SUITES[0], { hook: `data:text/javascript,${encodeURIComponent(`console.log('MUTANT_APPLIED'); ${hog}`)}` }));
  console.log(JSON.stringify(result));
  process.exit(result.verdict === 'INVALID' && result.reason.startsWith('MEMHOG') ? 0 : 1);
}
if (process.argv[2] === '--write-killers') writeKillers(process.argv.slice(3));
else if (process.argv[2] === '--self-hog') await selfHog();
else if (process.env.G211_DAMAGE_EYE_PROBE !== '1') {
  test('every anchor is live and unique', () => {
    for (const [name, file, from] of MUTANTS) assert.equal(readFileSync(dash(file), 'utf8').split(from).length, 2, `anchor of ${name}`);
  });
  const scope = scopeDecision({ inputs: INPUTS, cwd: REPO });
  if (scope.skip) console.log(`SKIP_NOT_TOUCHED ${scope.files}`);
  else {
    console.log(`MUTATION_TABLE_RUNS ${scope.reason} ${scope.touched.join(' ')}`);
    declareExecutorCases();
    describe('#577 sight mutants', { concurrency: 2 }, () => {
      before(async () => {
        const { runs, loaded } = await runControl();
        for (const child of runs) assert.equal(child.status, 0, `the suites must be green before a failure can count as a kill\n${child.output.slice(-3000)}`);
        // app.js is read by one case, for its mount lines: not an input, see the head of this file.
        assert.deepEqual(missingInputs({ loaded, inputs: [...INPUTS, 'ops/ro-stack/dashboard/app.js'], root: REPO }), [], 'INPUTS must cover every file the suites load, or the skip above can be wrong');
      }, { timeout: 300000 });
      for (const [name, file, from, to] of MUTANTS) it(name, { timeout: 300000 }, async () => {
        assert.equal(readFileSync(dash(file), 'utf8').split(from).length, 2, `anchor of ${name}`);
        const { verdict, reason, by, suite, quick } = await run(file, from, to, name);
        console.log(`${verdict} | ${name} | ${file} | ${suite} | ${by || reason} | quick=${quick}`);
        assert.equal(verdict, 'KILLED', `${name}: ${verdict} ${reason}`);
      });
    });
  }
}
