// G8L-211 odin-audio W4: every mutant of the LOG + sound wiring is killed by a named case of
// test-g211-odin-audio-w4-wiring.mjs. Mutations live in memory only: ES modules through registerHooks, the classic page
// scripts the test reads as text (app.js, native-log-presentation.js) through a patched readFileSync. No product file is written.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const D = 'ops/ro-stack/dashboard/';
const cases = [
  // the three DESIGN §5 / task mutants
  { name: 'log-own-timer', file: D + 'combat-log-push.mjs', pattern: '^C1 thief|^C10', edits: [
    ["if (row && !timeline && row.eventType !== 'ATTACK_ACT') batch.push(", "if (row && row.eventType !== 'COMBAT_HIT') batch.push("],
    ["if (cue.kind === 'logRow' && cue.row) show(", 'if (false) show(']] },
  { name: 'replay-makes-sound', file: D + 'combat-timeline.mjs', pattern: '^C7 reconnect', edits: [
    ['if (historical || replay || event.replay === true || receivedAt - local > historyMs) {', 'if (receivedAt - local > historyMs) {']] },
  { name: 'combat-hit-logged', file: D + 'combat-log-push.mjs', pattern: '^q1 COMBAT_HIT', edits: [
    ["if (row && !timeline && row.eventType !== 'ATTACK_ACT') batch.push(", "if (row && (!timeline || row.eventType === 'COMBAT_HIT')) batch.push("]] },
  // the same three one layer further: the page script
  { name: 'page-replay-plays', file: D + 'app.js', pattern: '^C7 reconnect', edits: [
    ['    try { audio.onCue(next); } finally { cue = null; }', '    try { audio.onCue(next.historical ? { ...next, kind: \'hit\', damage: 1, facts: { s: 2000001, t: 1, sk: \'pc\', tk: \'mob\' } } : next); } finally { cue = null; }']] },
  { name: 'log-row-judged-on-page-clock', file: D + 'native-log-presentation.js', pattern: '^C7 reconnect|^C1 thief', edits: [
    ["const late = entry.timed ? entry.historical === true : !Number.isFinite(occurredAt) || Date.now() - occurredAt > 5000;",
      'const late = !Number.isFinite(occurredAt) || Date.now() - occurredAt > 5000 || entry.historical === true;']] },
  { name: 'number-reparsed-from-log-text', file: D + 'native-log-presentation.js', pattern: '^C1 thief', edits: [
    ['if (!entry.timed) deps.requestAnimationFrame(() => deps.presentCombatEvent(row, event.line));', 'deps.requestAnimationFrame(() => deps.presentCombatEvent(row, event.line));']] },
  { name: 'kill-row-before-death', file: D + 'combat-timeline.mjs', pattern: '^C5 the Poring', edits: [
    ['          rowAt = t; // W4: the kill row shows when the monster dies, not before the killing number\n', '']] },
  // profile (W1 profile from W3 data) and the sound exit
  { name: 'profile-always-attack1', file: D + 'combat-act-profile.mjs', pattern: '^C1 thief', edits: [
    ['[data.attackActions.ATTACK1, data.attackActions.ATTACK2, data.attackActions.ATTACK3][table?.[type] ?? 0]', 'data.attackActions.ATTACK1']] },
  { name: 'profile-other-facing', file: D + 'combat-act-profile.mjs', pattern: '^facing', edits: [
    ['export const DEFAULT_DIRECTION = 4;', 'export const DEFAULT_DIRECTION = 0;']] },
  { name: 'profile-no-monster', file: D + 'combat-act-profile.mjs', pattern: '^C5 the Poring', edits: [
    ["if (side?.kind === 'mob') return monster(side.mobId);", '']] },
  { name: 'profile-guesses-missing-look', file: D + 'combat-act-profile.mjs', pattern: '^C1 P1-P5', edits: [
    ["if (!look) { diagnose('combat_profile_look_missing', 1, { entity: entityId }); return null; } // decision q5",
      'if (!look) return player({ job: 6, sex: 1, weapon: 1201, shield: 0 });']] },
  { name: 'own-look-for-any-player', file: D + 'app.js', pattern: '^C1 P1-P5', edits: [
    ['const lookOf = id => id > 0 && id === Number(gameEntryBootstrap?.character?.accountId) ? lastState?.character?.look ?? null : null;',
      "const lookOf = () => lastState?.character?.look ?? { job: 0, sex: 1, weapon: 0 };"]] },
  { name: 'set-action-not-freed', file: D + 'combat-audio.mjs', pattern: '^C2 double attack', edits: [
    ['          entitySound.free(cue.entity);\n', '']] },
  { name: 'file-name-not-lowered', file: D + 'app.js', pattern: '^sound files load', edits: [
    ['encodeURIComponent(file.toLowerCase())', 'encodeURIComponent(file)']] },
  { name: 'file-name-not-encoded', file: D + 'app.js', pattern: '^sound files load', edits: [
    ['encodeURIComponent(file.toLowerCase())', 'file.toLowerCase()']] },
  { name: 'number-not-on-hit-cue', file: D + 'app.js', pattern: '^C2 double attack', edits: [
    ["createDamageFloat(String(cue.damage), entry.critical ? 'critical' : 'segment', 0, cue.segment, cue.eventId, cue.segment);",
      "createDamageFloat(String(cue.damage), entry.critical ? 'critical' : 'segment', cue.segment * 75, cue.segment, cue.eventId, cue.segment);"],
    ["if (entry.segments === null || entry.hits < entry.segments) return;", 'if (entry.segments === null) return;']] },
];

for (const item of cases) {
  test(item.name + ' is killed by the W4 wiring harness', { timeout: 60_000 }, () => {
    const path = new URL('../' + item.file, import.meta.url);
    const hook = `import {registerHooks, syncBuiltinESMExports} from 'node:module';
      import fs from 'node:fs';
      const edits = ${JSON.stringify(item.edits)}, target = ${JSON.stringify(fileURLToPath(path))}.toLowerCase();
      const mutate = source => {
        for (const [from, to] of edits) {
          if (source.split(from).length !== 2) throw Error('mutation anchor drift: ' + from.slice(0, 60));
          source = source.replace(from, to);
        }
        console.log('MUTANT_APPLIED ${item.name}');
        return source;
      };
      registerHooks({load(url, context, next) {
        const loaded = next(url, context);
        return url === ${JSON.stringify(path.href)} ? {...loaded, source: mutate(String(loaded.source))} : loaded;
      }});
      const read = fs.readFileSync;
      fs.readFileSync = function (file, ...rest) {
        const out = read.call(this, file, ...rest);
        const name = file instanceof URL ? file.pathname.replace(/^\\/([A-Za-z]:)/, '$1') : String(file);
        return name.replaceAll('/', '\\\\').toLowerCase() === target.replaceAll('/', '\\\\') && typeof out === 'string' ? mutate(out) : out;
      };
      syncBuiltinESMExports();`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=1024', '--import',
      'data:text/javascript,' + encodeURIComponent(hook), '--test', '--test-timeout=40000',
      '--test-name-pattern', item.pattern, fileURLToPath(new URL('./test-g211-odin-audio-w4-wiring.mjs', import.meta.url))],
    { encoding: 'utf8', timeout: 55_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, output);
    assert.match(output, new RegExp('MUTANT_APPLIED ' + item.name));
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|mutation anchor drift|testTimeoutFailure|cancelledByParent/);
    assert.equal(child.status, 1, 'mutant survived\n' + output);
    assert.match(output, /AssertionError/);
    assert.match(output, /(?:skipped 0|# skipped 0)/);
    console.log('KILLED ' + item.name + ' exit=' + child.status + ' AssertionError');
  });
}
