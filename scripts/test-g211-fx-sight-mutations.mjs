// G8L-211 #577: every judgement and comparison of the changed functions, one line deleted and one condition changed, plus the call sites and the sight query.
// Mutants live in memory (registerHooks and readFileSync), never in the product tree. Two run at a time; each has its own timeout and a timed out one is reported, not retried.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const SUITES = ['scripts/test-g211-fx-sight-eye.mjs', 'scripts/test-g211-damage-eye.mjs'].map(file => fileURLToPath(new URL(`../${file}`, import.meta.url)));
const dash = name => new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url);
const DAMAGE = 'odin-eye-damage.js', EYE = 'odin-eye.js', APP = 'app.js';
const LIST = 'if (!sightEntities) return null;';
const MATCH = 'if (Number(e?.id) === id && finite(e.x) && finite(e.y)) return e;';
const REPEAT = 'if (sightFrame === st.sightAt) return;';
const READ = 'const view = sightFrame === null ? null : safe(readSight), name = view?.map ?? null;';
const NEWMAP = 'if (name !== sightMapName) { sightMapName = name; sightMap = { name }; sightSelf = false; }';
const TABLE = 'sightEntities = name !== null ? view.entities : null;';
const SELFID = 'const self = sightEntity(Number(view?.selfId));';
const SELFSET = 'if (self) { sightX = Number(self.x); sightY = Number(self.y); sightSelf = true; }';
const HOLDNEW = 'if (!hold) { hold = { x: 0, y: 0, map: sightMap, sight: true }; sightHolds.set(key, hold); damageHolds.add(hold); }';
const HOLDSET = 'hold.x = Number(entity.x) * SIGHT_SCALE; hold.y = Number(entity.y) * SIGHT_SCALE; hold.map = sightMap;';
const OPEN = 'if (!st.opened || !visible() || !st.field) return null;';
const POS = 'if (!Array.isArray(position) || position.length !== 3 || !position.every(finite)) return null;';
const ID = 'if (!held && (!Number.isSafeInteger(id) || id <= 0)) return null;';
const SIGHTHOLD = 'if (held.map !== sightMap) return null;';
const SEEN = 'const seen = sightSelf ? sightEntity(id) : null;';
const ANSWER = 'if (seen) return answerSight((Number(seen.x) - sightX) * SIGHT_SCALE, (Number(seen.y) - sightY) * SIGHT_SCALE, position, holdOf(seen));';
const KEEPSELF = 'else if (finite(selfId) && id === Number(selfId)) p = self;';
const MONSTER = 'if ((record = live.monsters?.find?.((e) => Number(e.id) === id))) key = `monster:${id}`;';
const PLAYER = 'else if ((record = live.players?.find?.((e) => Number(e.id) === id))) key = `player:${id}`;';
const WRAP = 'if (!p) return p;';

export const MUTANTS = [
  // sightEntity
  ['entity: delete no-list guard', DAMAGE, LIST, ''],
  ['entity: invert no-list guard', DAMAGE, LIST, 'if (sightEntities) return null;'],
  ['entity: scan only the first row', DAMAGE, 'n < sightEntities.length', 'n < 1'],
  ['entity: delete match', DAMAGE, MATCH, ''],
  ['entity: any id matches', DAMAGE, 'Number(e?.id) === id && ', ''],
  ['entity: id compare inverted', DAMAGE, 'Number(e?.id) === id', 'Number(e?.id) !== id'],
  ['entity: junk row throws', DAMAGE, 'Number(e?.id)', 'Number(e.id)'],
  ['entity: x not checked', DAMAGE, 'finite(e.x) && ', ''],
  ['entity: y not checked', DAMAGE, ' && finite(e.y)', ''],
  // syncSight
  ['sync: delete once-a-frame', DAMAGE, REPEAT, ''],
  ['sync: invert once-a-frame', DAMAGE, REPEAT, 'if (sightFrame !== st.sightAt) return;'],
  ['sync: frame not recorded', DAMAGE, 'sightFrame = st.sightAt;', ''],
  ['sync: read without a frame', DAMAGE, 'sightFrame === null ? null : safe(readSight)', 'safe(readSight)'],
  ['sync: frame test inverted', DAMAGE, 'sightFrame === null ? null : safe(readSight)', 'sightFrame !== null ? null : safe(readSight)'],
  ['sync: read unguarded', DAMAGE, 'sightFrame === null ? null : safe(readSight)', 'sightFrame === null ? null : readSight()'],
  ['sync: undefined view throws', DAMAGE, 'name = view?.map ?? null', 'name = view.map ?? null'],
  ['sync: undefined map kept apart from null', DAMAGE, 'name = view?.map ?? null', 'name = view?.map'],
  ['sync: delete map change', DAMAGE, NEWMAP, ''],
  ['sync: map change inverted', DAMAGE, 'if (name !== sightMapName) {', 'if (name === sightMapName) {'],
  ['sync: map token is the name, a return revives', DAMAGE, 'sightMap = { name };', 'sightMap = name;'],
  ['sync: self kept over a map change', DAMAGE, ' sightSelf = false; }', ' }'],
  ['sync: delete table', DAMAGE, TABLE, ''],
  ['sync: table without a map', DAMAGE, TABLE, 'sightEntities = view?.entities;'],
  ['sync: map test inverted', DAMAGE, 'name !== null ? view.entities : null', 'name === null ? view.entities : null'],
  ['sync: selfId read unguarded', DAMAGE, SELFID, 'const self = sightEntity(Number(view.selfId));'],
  ['sync: self is any first row', DAMAGE, SELFID, 'const self = sightEntities?.[0];'],
  ['sync: delete self copy', DAMAGE, SELFSET, ''],
  ['sync: self x not copied', DAMAGE, 'sightX = Number(self.x); ', ''],
  ['sync: self y not copied', DAMAGE, 'sightY = Number(self.y); ', ''],
  ['sync: self never seen', DAMAGE, ' sightSelf = true; }', ' }'],
  // answerSight
  ['answer: offset x dropped', DAMAGE, '(dx + Number(position[0]))', '(dx)'],
  ['answer: offset y dropped', DAMAGE, '(dy + Number(position[1]) + Number(position[2]))', '(dy + Number(position[2]))'],
  ['answer: offset z dropped', DAMAGE, '(dy + Number(position[1]) + Number(position[2]))', '(dy + Number(position[1]))'],
  ['answer: y axis flipped', DAMAGE, 'sightAnswer.y = f.win.y + (FEET - (dy', 'sightAnswer.y = f.win.y + (FEET + (dy'],
  ['answer: held not cleared', DAMAGE, 'sightAnswer.held = held;', 'sightAnswer.held = held ?? sightAnswer.held;'],
  // holdOf and keepDamage
  ['hold: keyed by the frame record', DAMAGE, 'const key = entity.identity ?? entity;', 'const key = entity;'],
  ['hold: identity required', DAMAGE, 'const key = entity.identity ?? entity;', 'const key = entity.identity;'],
  ['hold: new every call', DAMAGE, 'if (!hold) {', 'if (true) {'],
  ['hold: not registered', DAMAGE, ' damageHolds.add(hold); }', ' }'],
  ['hold: not stored', DAMAGE, ' sightHolds.set(key, hold);', ''],
  ['hold: not marked sight', DAMAGE, 'map: sightMap, sight: true }', 'map: sightMap }'],
  ['hold: delete update', DAMAGE, HOLDSET, ''],
  ['hold: x not updated', DAMAGE, 'hold.x = Number(entity.x) * SIGHT_SCALE; ', ''],
  ['hold: y not updated', DAMAGE, 'hold.y = Number(entity.y) * SIGHT_SCALE; ', ''],
  ['hold: map not updated', DAMAGE, ' hold.map = sightMap;', ''],
  ['hold: x at world scale', DAMAGE, 'hold.x = Number(entity.x) * SIGHT_SCALE;', 'hold.x = Number(entity.x);'],
  ['keep: no copy, the effect follows', DAMAGE, 'const kept = { ...hold };', 'const kept = hold;'],
  ['keep: copy not registered', DAMAGE, ' damageHolds.add(kept);', ''],
  // projectDamage
  ['project: scale 1', DAMAGE, 'const SIGHT_SCALE = GROUND_CELL / CELL;', 'const SIGHT_SCALE = 1;'],
  ['project: delete open guard', DAMAGE, OPEN, ''],
  ['project: ignores closed', DAMAGE, '!st.opened || ', ''],
  ['project: ignores hidden', DAMAGE, ' || !visible()', ''],
  ['project: delete position guard', DAMAGE, POS, ''],
  ['project: not a list passes', DAMAGE, '!Array.isArray(position) || ', ''],
  ['project: any length passes', DAMAGE, 'position.length !== 3 || ', ''],
  ['project: length compare inverted', DAMAGE, 'position.length !== 3', 'position.length === 3'],
  ['project: bad offsets pass', DAMAGE, ' || !position.every(finite)', ''],
  ['project: any object is a hold', DAMAGE, 'const held = damageHolds.has(entity) ? entity : null;', "const held = entity && typeof entity === 'object' ? entity : null;"],
  ['project: delete non-number guard', DAMAGE, 'if (!held && !finite(entity)) return null;', ''],
  ['project: non-number guard skips ids', DAMAGE, 'if (!held && !finite(entity)) return null;', 'if (!held && finite(entity)) return null;'],
  ['project: delete id guard', DAMAGE, ID, ''],
  ['project: unsafe id passes', DAMAGE, '!Number.isSafeInteger(id) || ', ''],
  ['project: zero id passes', DAMAGE, ' || id <= 0', ''],
  ['project: negative id passes', DAMAGE, 'id <= 0', 'id < 0'],
  ['delete sight query', DAMAGE, 'syncSight();\n      if (held?.sight)', 'if (held?.sight)'],
  ['delete sight lookup answer', DAMAGE, ANSWER, ''],
  ['project: sight hold not special', DAMAGE, 'if (held?.sight) {', 'if (false) {'],
  ['project: sight hold throws on a plain id', DAMAGE, 'if (held?.sight) {', 'if (held.sight) {'],
  ['project: delete sight hold map test', DAMAGE, SIGHTHOLD, ''],
  ['project: sight hold map test inverted', DAMAGE, SIGHTHOLD, 'if (held.map === sightMap) return null;'],
  ['project: sight hold on live.map', DAMAGE, SIGHTHOLD, 'if (held.map !== safe(source.live)?.map) return null;'],
  ['project: sight hold x without the scale', DAMAGE, 'held.x - sightX * SIGHT_SCALE', 'held.x - sightX'],
  ['project: sight hold y without the scale', DAMAGE, 'held.y - sightY * SIGHT_SCALE', 'held.y - sightY'],
  ['project: entity without self', DAMAGE, SEEN, 'const seen = sightEntity(id);'],
  ['project: self test inverted', DAMAGE, SEEN, 'const seen = sightSelf ? null : sightEntity(id);'],
  ['project: x not relative', DAMAGE, '(Number(seen.x) - sightX)', '(Number(seen.x))'],
  ['project: y not relative', DAMAGE, '(Number(seen.y) - sightY)', '(Number(seen.y))'],
  // The old path: judgements of the same function, behaviour unchanged.
  ['old: delete no-live guard', DAMAGE, 'if (!live) return null;', ''],
  ['old: delete no-self guard', DAMAGE, 'if (!self) return null;', ''],
  ['old: hold survives a new map', DAMAGE, 'held.map === live.map ? held : null', 'held'],
  ['old: hold stopped by observed', DAMAGE, 'held.map === live.map ? held : null', 'safe(source.observed) !== false && held.map === live.map ? held : null'],
  ['old: delete self id', DAMAGE, KEEPSELF, ''],
  ['old: self id compare inverted', DAMAGE, 'id === Number(selfId)', 'id !== Number(selfId)'],
  ['old: observed ignored', DAMAGE, 'else if (safe(source.observed) !== false) {', 'else {'],
  ['old: delete monster row', DAMAGE, MONSTER, 'if (0) {}'],
  ['old: delete player row', DAMAGE, PLAYER, 'if (0) {}'],
  ['old: track ignored', DAMAGE, 'if (key) p = point(safe(() => source.position(key)) ?? record);', 'if (key) p = point(record);'],
  ['old: no key, no place', DAMAGE, 'if (!p) return null; // No S4', 'if (false) return null; // No S4'],
  ['old: no hold issued', DAMAGE, 'if (!held) damageHolds.add(anchor.held = { x: p.x, y: p.y, map: live.map });', ''],
  // odin-eye.js and app.js: call sites
  ['delete eye source', EYE, 'sight: options.sight ?? (() => null), ', ''],
  ['eye: ground scale wrong', EYE, 'GROUND_CELL: 35 / ZM', 'GROUND_CELL: CELL'],
  ['eye: frame gives no clock', EYE, 'st.sightAt = st.opened ? t : null;', ''],
  ['eye: closing frames keep the clock', EYE, 'st.sightAt = st.opened ? t : null;', 'st.sightAt = t;'],
  ['eye: pause keeps the clock', EYE, 'function pause() {\n      st.sightAt = null;', 'function pause() {'],
  ['eye: close keeps the clock', EYE, 'function close() {\n      fx?.clear();\n      st.sightAt = null;', 'function close() {\n      fx?.clear();'],
  ['eye: wrapper unguarded', EYE, WRAP, ''],
  ['eye: spawn takes the moving hold', EYE, 'get held() { return keepDamage(kept); }', 'get held() { return kept; }'],
  ['delete call site', APP, '  sight: t => globalThis.roOdinSight?.view(t),\n', ''],
  ['app: wrong clock', APP, 'sight: t => globalThis.roOdinSight?.view(t)', 'sight: () => globalThis.roOdinSight?.view()'],
];

function hookFor(file, from, to) {
  const target = dash(file).href, path = fileURLToPath(dash(file)).toLowerCase();
  return `import { registerHooks, syncBuiltinESMExports } from 'node:module';
    import fs from 'node:fs';
    const swap = text => { const source = String(text), from = ${JSON.stringify(from)};
      if (source.split(from).length !== 2) throw Error('mutation anchor drift');
      return source.replace(from, () => ${JSON.stringify(to)}); };
    registerHooks({ load(url, context, next) { const result = next(url, context);
      return url === ${JSON.stringify(target)} ? { ...result, source: swap(result.source) } : result; } });
    const read = fs.readFileSync;
    fs.readFileSync = function (name, ...rest) { const value = read.call(this, name, ...rest);
      const text = name instanceof URL ? name.href === ${JSON.stringify(target)} : String(name).toLowerCase() === ${JSON.stringify(path)};
      return text && typeof value === 'string' ? swap(value) : value; };
    syncBuiltinESMExports();`;
}
// One suite in its own process, stopped at its first failure; the next suite only if this one passed.
function runSuite(suite, hook) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['--max-old-space-size=1024', '--import', hook, '--test-reporter=spec', suite], { windowsHide: true,
      env: { ...process.env, G211_DAMAGE_EYE_PROBE: '1', NODE_TEST_CONTEXT: undefined, NODE_OPTIONS: undefined } });
    let output = '', timedOut = false, stopped = false;
    const take = chunk => { output += chunk; if (/^\s*✖ /m.test(output) && !stopped) { stopped = true; child.kill(); } };
    child.stdout.on('data', take);
    child.stderr.on('data', chunk => { output += chunk; });
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, 120000);
    child.on('close', code => { clearTimeout(timer); resolve({ code: stopped ? 1 : code, output, timedOut }); });
  });
}
async function run(file, from, to) {
  const hook = `data:text/javascript,${encodeURIComponent(hookFor(file, from, to))}`;
  let result;
  for (const suite of SUITES) {
    result = await runSuite(suite, hook);
    if (result.code !== 0 || result.timedOut) break;
  }
  return result;
}
if (process.env.G211_DAMAGE_EYE_PROBE !== '1') {
  describe('#577 sight mutants', { concurrency: 2 }, () => {
    for (const [name, file, from, to] of MUTANTS) it(name, { timeout: 150000 }, async () => {
      assert.equal(readFileSync(dash(file), 'utf8').split(from).length, 2, `anchor of ${name}`);
      const { code, output, timedOut } = await run(file, from, to);
      assert.doesNotMatch(output, /mutation anchor drift|SyntaxError/, name);
      const failed = /^\s*✖ (.+?)(?: \(\d|$)/m.exec(output)?.[1] ?? '';
      console.log(`${timedOut ? 'TIMEOUT' : code === 0 ? 'SURVIVED' : 'KILLED'} | ${name} | ${file} | ${failed.slice(0, 90)}`);
      assert.ok(timedOut || code !== 0, `${name} survived`);
    });
  });
}
