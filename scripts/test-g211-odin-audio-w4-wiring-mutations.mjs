// G8L-211 odin-audio W4: every mutant of the LOG + sound wiring is killed by a named case of
// test-g211-odin-audio-w4-wiring.mjs. Mutations live in memory only: ES modules through registerHooks, the classic page
// scripts the test reads as text (app.js, native-log-presentation.js) through a patched readFileSync. No product file is written.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const D = 'ops/ro-stack/dashboard/';
const WIRING = './test-g211-odin-audio-w4-wiring.mjs', G285 = './test-g285-combat-push.mjs';
const cases = [
  // the three DESIGN §5 / task mutants
  { name: 'log-own-timer', file: D + 'combat-log-push.mjs', pattern: '^C1 thief|^C10', edits: [
    ["if (timeline) batch.push({ kind: 'timed', item: timed.at(-1) });",
      "if (timeline && row && row.eventType !== 'COMBAT_HIT') batch.push({ kind: 'event', row: { ...row, replay } });"],
    ["if (cue.kind === 'logRow' && cue.row) due.push(", 'if (false) due.push(']] },
  { name: 'replay-makes-sound', file: D + 'combat-timeline.mjs', pattern: '^C7 reconnect', edits: [
    ['if (historical || replay || event.replay === true || receivedAt - local > historyMs) {', 'if (receivedAt - local > historyMs) {']] },
  { name: 'combat-hit-logged', file: D + 'combat-log-push.mjs', pattern: '^q1 COMBAT_HIT', edits: [
    ["if (timeline) batch.push({ kind: 'timed', item: timed.at(-1) });",
      "if (timeline) batch.push(row?.eventType === 'COMBAT_HIT' ? { kind: 'event', row: { ...row, replay } } : { kind: 'timed', item: timed.at(-1) });"]] },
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
    // R2 D31: corrupt timing at the shared number chain, not the retired createDamageFloat call.
    ['  combatCueSinks?.damage.onCue(cue);',
      '  requestAnimationFrame(() => combatCueSinks?.damage.onCue(cue));']] },
  { name: 'number-eye-duplicates-log', file: D + 'app.js', pattern: '^S13 public combat entry: opening and closing eye', edits: [
    ['layers: () => { const eye = odinDamageView?.isOpen() === true; return { log: !eye, eye }; },',
      'layers: () => { const eye = odinDamageView?.isOpen() === true; return { log: true, eye }; },']] },
  // r2 (D31): the G8L-285 LOG rules on the timeline path, killed by the migrated test-g285-combat-push.mjs
  // A repeated eventId reaches the LOG twice only if all three of its dedups fail: frame, timeline and LOG node set.
  { name: 'duplicate-event-two-rows', test: G285, pattern: '^missing combat cursor|^each 8-event frame|^older marker', mutations: [
    { file: D + 'combat-frame.mjs', edits: [['      if (duplicate) { counters.dedup += 1; continue; }\n', '']] },
    { file: D + 'combat-timeline.mjs', edits: [['if (!event || seen.has(event.eventId)) continue;', 'if (!event) continue;']] },
    { file: D + 'native-log-presentation.js', edits: [['if (deps.nativeCombatEventIds.has(event.eventId)) continue;', '']] }] },
  { name: 'log-row-per-cue', test: G285, pattern: '^each 8-event frame|^a missing marker', file: D + 'combat-log-push.mjs', edits: [
    ["if (cue.kind === 'logRow' && cue.row) due.push(", "if (cue.kind === 'logRow' && cue.row) show("]] },
  { name: 'marker-ahead-of-row', test: G285, pattern: '^a missing marker', file: D + 'combat-log-push.mjs', edits: [
    ['if (item.row && waiting.has(item.event.eventId)) {', 'if (false) {']] },
];

for (const item of cases) {
  test(item.name + ' is killed by ' + (item.test === G285 ? 'the G8L-285 LOG test' : 'the W4 wiring harness'), { timeout: 60_000 }, () => {
    const mutations = (item.mutations ?? [{ file: item.file, edits: item.edits }]).map(({ file, edits }) => {
      const path = new URL('../' + file, import.meta.url);
      return { file, href: path.href, target: fileURLToPath(path).toLowerCase().replaceAll('/', '\\'), edits };
    });
    const hook = `import {registerHooks, syncBuiltinESMExports} from 'node:module';
      import fs from 'node:fs';
      const mutations = ${JSON.stringify(mutations)};
      const mutate = (source, { file, edits }) => {
        for (const [from, to] of edits) {
          if (source.split(from).length !== 2) throw Error('mutation anchor drift: ' + from.slice(0, 60));
          source = source.replace(from, to);
        }
        console.log('MUTANT_APPLIED ${item.name} ' + file);
        return source;
      };
      registerHooks({load(url, context, next) {
        const loaded = next(url, context);
        const m = mutations.find(m => m.href === url);
        return m ? {...loaded, source: mutate(String(loaded.source), m)} : loaded;
      }});
      const read = fs.readFileSync;
      fs.readFileSync = function (file, ...rest) {
        const out = read.call(this, file, ...rest);
        const name = file instanceof URL ? file.pathname.replace(/^\\/([A-Za-z]:)/, '$1') : String(file);
        const m = mutations.find(m => m.target === name.replaceAll('/', '\\\\').toLowerCase());
        return m && typeof out === 'string' ? mutate(out, m) : out;
      };
      syncBuiltinESMExports();`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=1024', '--import',
      'data:text/javascript,' + encodeURIComponent(hook), '--test', '--test-timeout=40000',
      '--test-name-pattern', item.pattern, fileURLToPath(new URL(item.test ?? WIRING, import.meta.url))],
    { encoding: 'utf8', timeout: 55_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, output);
    for (const { file } of mutations) assert.ok(output.includes('MUTANT_APPLIED ' + item.name + ' ' + file), file + ' not mutated\n' + output);
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|mutation anchor drift|testTimeoutFailure|cancelledByParent/);
    assert.equal(child.status, 1, 'mutant survived\n' + output);
    assert.match(output, /AssertionError/);
    assert.match(output, /(?:skipped 0|# skipped 0)/);
    console.log('KILLED ' + item.name + ' exit=' + child.status + ' AssertionError');
  });
}
