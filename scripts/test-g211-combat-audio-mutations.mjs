// G8L-211 odin-audio W2 (DESIGN §4.2 / §5.3): every mutant of the combat sound exit is killed by a named case of
// test-g211-combat-audio.mjs. Hooks alter memory, never product files.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MODULE = 'ops/ro-stack/dashboard/combat-audio.mjs';
const TYPE_MISSING = "      if (type === null) { diagnose('combat_audio_look_missing', 1, { entity: f.s, for: 'weapon-hit' }); return null; }";
const SWING_MISSING = "    if (type === null) { diagnose('combat_audio_look_missing', 1, { entity: entity.id, for: 'swing' }); return null; }";
const cases = [
  { name: 'atk-not-replaced', pattern: "^EntitySound: 'atk'|^short sword", edits: [["if (fileName === 'atk') {", 'if (false) {']] },
  { name: 'no-same-file-100ms', pattern: '^SoundManager: the same file', edits: [['entry.lastTick > whenMs - COMBAT_AUDIO.sameSoundDelayMs || ', '']] },
  { name: 'no-entity-frame-dedup', pattern: '^EntitySound: same action', edits: [['if (state.action === action && state.animation === animation && state.fileName === fileName) return;', '']] },
  { name: 'fist-for-unknown-weapon', pattern: '^look not arrived', edits: [[TYPE_MISSING, '      if (type === null) type = 0;']] },
  { name: 'fist-for-unknown-swing', pattern: '^look not arrived', edits: [[SWING_MISSING, '    if (type === null) return WEAPON_SWING_SOUNDS[0][0];']] },
  { name: 'fist-as-swing-default', pattern: '^guns have no swing file', edits: [['return WEAPON_SWING_SOUNDS[type]?.[0] ?? null;', "return WEAPON_SWING_SOUNDS[type]?.[0] ?? 'attack_fist.wav';"]] },
  { name: 'context-state-ignored', pattern: '^SoundManager: context not running', edits: [["if (ctx.state !== 'running') {", 'if (false) {']] },
  { name: 'late-cue-played', pattern: '^SoundManager: back in the foreground', edits: [['if (now() - whenMs > COMBAT_AUDIO.lateCueMs) {', 'if (false) {']] },
  { name: 'no-instance-cap', pattern: '^SoundManager: at most 10', edits: [[' || entry.instances.length >= COMBAT_AUDIO.maxSoundInstances', '']] },
  { name: 'first-sound-counts-as-repeat', pattern: '^SoundManager: a first sound', edits: [['lastTick: -Infinity', 'lastTick: 0']] },
  { name: 'timer-style-start', pattern: '^SoundManager: a cue in the future', edits: [['source.start(wait > 0 ? ctx.currentTime + wait / 1000 : 0);', 'source.start();']] },
  { name: 'no-distance-floor', pattern: '^SoundManager: volume follows distance', edits: [['return Math.max(1 - Math.abs(((dist - 1) * (1 - 0.01)) / (25 - 1) + 0.01), 0.1);', 'return 1 - Math.abs(((dist - 1) * (1 - 0.01)) / (25 - 1) + 0.01);']] },
  { name: 'pet-makes-sound', pattern: '^EntitySound: a pet', edits: [["if (entity.kind === 'pet') return;", '']] },
  { name: 'miss-makes-sound', pattern: '^hit: MISS', edits: [['if (!(cue.damage > 0)) return null;', '']] },
  { name: 'player-target-uses-weapon-table', pattern: '^hit: a player target', edits: [["if (f.tk === 'pc') {", 'if (false) {']] },
  { name: 'endure-adds-player-metal', pattern: '^hit: MISS', edits: [['if (file) output.playAt(file, cue.t, positionOf(cue.entity));',
    "if (file) { if (cue.facts.ty === 4 || cue.facts.ty === 9) output.playAt('player_metal.wav', cue.t, positionOf(cue.entity)); output.playAt(file, cue.t, positionOf(cue.entity)); }"]] },
  { name: 'no-weapon-expansion', pattern: '^weapon sprite numbers', edits: [['WEAPON_TYPE_EXPANSION[asset.spriteId] ?? null', 'null']] },
  { name: 'missing-file-retried', pattern: '^SoundManager: a file the server', edits: [['if (!buffer && !absent && buffers.get(file) === loading)', 'if (!buffer && buffers.get(file) === loading)']] },
  { name: 'every-failure-kept', pattern: '^SoundManager: a file the server', edits: [['absent = error?.status === 404;', 'absent = true;']] },
  { name: 'second-swing-file-used', pattern: '^short sword|^hit: every', edits: [['WEAPON_SWING_SOUNDS[type]?.[0]', 'WEAPON_SWING_SOUNDS[type]?.[1]']] },
];
for (const item of cases) {
  test(item.name + ' is killed by the combat audio harness', { timeout: 40_000 }, () => {
    const url = new URL('../' + MODULE, import.meta.url).href;
    const hook = `import {registerHooks} from 'node:module';
      registerHooks({load(url, context, next) {
        const loaded = next(url, context);
        if (url !== ${JSON.stringify(url)}) return loaded;
        let source = String(loaded.source);
        for (const [from, to] of ${JSON.stringify(item.edits)}) {
          if (source.split(from).length !== 2) throw Error('mutation anchor drift');
          source = source.replace(from, to);
        }
        console.log('MUTANT_APPLIED ${item.name}');
        return {...loaded, source};
      }});`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=1024', '--import',
      'data:text/javascript,' + encodeURIComponent(hook), '--test', '--test-timeout=30000',
      '--test-name-pattern', item.pattern, fileURLToPath(new URL('./test-g211-combat-audio.mjs', import.meta.url))],
    { encoding: 'utf8', timeout: 35_000, windowsHide: true, maxBuffer: 1024 * 1024,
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
