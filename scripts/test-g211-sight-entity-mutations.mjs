import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { freemem } from 'node:os';
import { fileURLToPath } from 'node:url';

const actors = 'odin-entities.js', core = 'rift-core.js';
const mutants = [
  ['delete applySightEvent call line', core, '        cues.push(...applySightEvent(store, item.event));', ''],
  ['base keeps old scene', actors, '    reset();\n    map = frame.map;', '    map = frame.map;'],
  ['in replaces instead of updating', actors, 'let entity = active.get(event.id);', 'let entity;'],
  ['out drops corpse', actors, 'if (event.why > 1) return;', 'if (event.why > 0) return;'],
  ['out fade shortens', actors, 'event.at + 1000;', 'event.at + 999;'],
  ['death loses 200 ms sync', actors, 'entity.deathSyncAt + 200', 'entity.deathSyncAt'],
  ['PC corpse expires', actors, "entity.kd === 'pc' ? Infinity", "entity.kd === 'pc' ? event.at + 5000"],
  ['GID cleanup deletes replacement', actors, 'if (active.get(entity.id) === entity) active.delete(entity.id);', 'active.delete(entity.id);'],
  // R1: the walk itself is Legacy's (vendor EntityWalk.js); these three rows mutate the adapter judgment that feeds it.
  // Mob cap (EntityWalk.js:243-252 isPlayerLike) keys on objecttype: a mob seen as a PC fast-forwards a whole path.
  ['mob fast-forward cap lost', actors, '[kd] ?? OdinEntity.TYPE_MOB;', '[kd] ?? OdinEntity.TYPE_PC;'],
  ['movement loses server start', actors, 'if (walking) { pkt.moveStartTime = t0;', 'if (walking) { pkt.moveStartTime = 0;'],
  ['stop uses wrong cell', actors, 'legacy(onEntityStopMove, { AID: entity.id, xPos: event.x, yPos: event.y });',
    'legacy(onEntityStopMove, { AID: entity.id, xPos: event.y, yPos: event.x });'],
  ['no pending act cues', actors, "return [cue('motion', plan.motion), ...plan.hits.map(hit => cue('hit', hit)),", "return [...plan.hits.map(hit => cue('hit', hit)),"],
  ['lose last-hit death synchronization', actors, 'target.deathSyncAt = Math.max(target.deathSyncAt ?? 0, event.at + plan.lastHitDelay);', 'target.deathSyncAt = 0;'],
  ['duplicate lane frames admitted', core, 'frame.ss <= ss', 'frame.ss < ss'],
  ['epoch isolation lost', core, 'frame.epoch !== epoch || frame.cid !== cid', 'frame.cid !== cid'],
  ['playback delay lost', core, 'delayMs = COMBAT_TIMELINE.playbackDelayMs', 'delayMs = 0'],
  ['delete base application call', core, 'store.base(item.frame);', ''],
  ['epoch keeps old watermark', core, 'serverClock.reset(); renderedAt = -Infinity;', 'serverClock.reset();'],
  ['PC corpse retained on reentry', actors, "if (old.id === event.id && old.kd === 'pc') retired.delete(old);", 'if (false) retired.delete(old);'],
  ['changed class keeps transient state', actors, 'entity.kd !== event.kd || entity.cls !== event.cls', 'entity.kd !== event.kd'],
  ['use misdirected to caster', actors, 'const recipient = active.get(event.t);', 'const recipient = active.get(event.t) ?? entity;'],
  ['expanded cue cap bypassed', core, '      if (overBudget()) break;', '', [
    ['required > maxQueued - pending.length - cues.length - ready.length', 'false']]],
  ['ready cues excluded from cap', core, 'const size = pending.length + cues.length + ready.length;', 'const size = pending.length + cues.length;', [
    ['frame.ev.length + pending.length + cues.length + ready.length > maxQueued', 'frame.ev.length + pending.length + cues.length > maxQueued'],
    ['required > maxQueued - pending.length - cues.length - ready.length', 'required > maxQueued - pending.length - cues.length']]],
  ['overflow loss unreported', core, 'lost += size;', '', [
    ['lost += count + pending.length + cues.length + ready.length;', '']]],
  ['unit ignored', actors, 'units.set(event.id, { ...event });', ''],
  ['unitdel ignored', actors, 'units.delete(event.id);', ''],
  ['cast ignored', actors, 'entity.cast = { ...event };', ''],
  ['cancel ignored', actors, 'entity.cast = null;', ''],
  ['use ignored', actors, 'recipient.use = { ...event };', ''],
  ['gnd ignored', actors, 'entity.gnd = { ...event };', ''],
  ['opt ignored', actors, 'entity.options = { body: event.body, health: event.health, effect: event.effect };', ''],
  ['sc on ignored', actors, 'entity.statuses.set(event.type, { ...event });', 'entity.statuses.clear();'],
  ['sc off ignored', actors, 'entity.statuses.delete(event.type);', ''],
  ['fx ignored', actors, 'entity.fx = { ...event };', ''],
  ['emo ignored', actors, 'entity.emo = { ...event };', ''],
  ['recovery ignored', actors, 'recovery = { ...event };', ''],
  ['hp ignored', actors, 'entity.hp = event.hp; entity.mhp = event.mhp;', ''],
  ['look ignored', actors, 'entity.look = [...event.look];', ''],
  ['R1 wall clock reorders lane', core,
    '// Native lane order is authoritative; at gates presentation, never reorders state.',
    'pending.sort((a, b) => a.at - b.at);'],
  ['R2 required fields unchecked', actors,
    '!Number.isFinite(event.at) || !fields[event.e].every(key => Number.isSafeInteger(event[key]))',
    '!Number.isFinite(event.at)'],
  ['R3 Native int16 div limit removed', actors, 'event.div < -32768 || event.div > 32767', 'false'],
  ['R3 direct expansion budget removed', actors, 'required > 4096', 'false'],
  ['R4 unknown event silently acknowledged', actors,
    "if (typeof event.e !== 'string' || !Object.hasOwn(fields, event.e)) return 'unknown_event';",
    "if (typeof event.e !== 'string' || !Object.hasOwn(fields, event.e)) return null;"],
  ['R4 rejected receipt opens eye', core, 'result.rejected++;', 'setOpen(true); result.rejected++;'],
  ['R5 nativeLost keeps old epoch high-water', core, '{ lostEpoch = frame.epoch; nativeLost = 0; }', '{ lostEpoch = frame.epoch; }'],
  ['R4 close keeps lane', core, 'nativeLost = 0; lostEpoch = null; timeline.reset(); }', 'nativeLost = 0; lostEpoch = null; }'],
  ['R4 closed eye still consumes', core, 'if (!open || destroyed) { ignored++; return false; }', 'if (destroyed) { ignored++; return false; }'],
  ['R4 closed view still runs timeline', core, 'view: localTime => open ?', 'view: localTime => true ?'],
  ['R4 closed due still runs timeline', core, 'due: localTime => open ?', 'due: localTime => true ?'],
  ['R4 delete eye state call line', core,
    "      if (!destroyed && state && typeof state === 'object' && Object.hasOwn(state, 'eye')) setOpen(state.eye?.on === true);", ''],
  ['R4 eye truthiness instead of true', core, 'setOpen(state.eye?.on === true)', 'setOpen(Boolean(state.eye?.on))'],
  ['R4 destroy leaves eye open', core, 'destroy() { destroyed = true; setOpen(false); }', 'destroy() { destroyed = true; }'],
];
function run(mutation) {
  assert.ok(freemem() >= 4 * 2 ** 30, 'at least 4 GiB free before child');
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const preload = mutation ? `import {registerHooks} from 'node:module';
    registerHooks({load(url, context, next) {
      const result = next(url, context);
      if (!url.endsWith('/${mutation[1]}')) return result;
      let source = String(result.source).replaceAll('\\r\\n', '\\n');
      const changes = ${JSON.stringify([[mutation[2], mutation[3]], ...(mutation[4] ?? [])])};
      for (const [from, to] of changes) {
        if (source.split(from).length !== 2) throw Error('mutation anchor drift');
        source = source.replace(from, () => to);
      }
      return {...result, source};
    }});` : '';
  return spawnSync(process.execPath, ['--max-old-space-size=1024',
    ...(preload ? ['--import', 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64')] : []),
    '--test', '--test-timeout=30000', 'scripts/test-g211-sight-entities.mjs'],
  { cwd: fileURLToPath(new URL('..', import.meta.url)), env, windowsHide: true, encoding: 'utf8', timeout: 60000, maxBuffer: 2 ** 21 });
}
test('entity mutation baseline is green', { timeout: 60000 }, () => {
  const r = run(); assert.ifError(r.error); assert.equal(r.status, 0, r.stdout + r.stderr);
});
for (const mutation of mutants) test('entity mutant killed: ' + mutation[0], { timeout: 60000 }, () => {
  const r = run(mutation), output = r.stdout + r.stderr;
  assert.ifError(r.error); assert.equal(r.signal, null);
  assert.doesNotMatch(output, /SyntaxError|ReferenceError|TypeError|RangeError|mutation anchor|timed out|cancelled [1-9]|out of memory/);
  assert.notEqual(r.status, 0, 'survived: ' + mutation[0]);
  assert.match(output, /ERR_ASSERTION/);
});
