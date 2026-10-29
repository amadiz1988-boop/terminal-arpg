// G8L-211 odin-audio T1 (DESIGN §5.3): every mutant of the combat timeline is killed by a named case of
// test-g211-odin-audio-timeline.mjs. Hooks alter memory, never product files.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TIMELINE = 'ops/ro-stack/dashboard/combat-timeline.mjs';
const cases = [
  { name: 'no-div-split', pattern: '^C2 double attack', edits: [["if (f.dmg > 1) { div = 2; hit(f.dmg / div, attackMT, 'right', on); }", '']] },
  { name: 'second-hit-347', pattern: '^C2 double attack', edits: [['const C_MULTIHIT_DELAY = 200;', 'const C_MULTIHIT_DELAY = 347;']] },
  { name: 'no-offset-correction', pattern: '^C8 page clock', edits: [['toLocal: serverMs => offset === null ? null : serverMs + offset,', 'toLocal: serverMs => serverMs,']] },
  { name: 'receipt-time-for-atMs', pattern: '^C10 two attacks', edits: [['const local = serverClock.toLocal(event.atMs);', 'const local = receivedAt - 40;']] },
  { name: 'left-hand-200', pattern: '^C3 dual wield', edits: [["if (left) hit(left, attackMT + C_MULTIHIT_DELAY * 1.75, 'left', on);", "if (left) hit(left, attackMT + C_MULTIHIT_DELAY, 'left', on);"]] },
  { name: 'no-playback-delay', pattern: '^C1 thief', edits: [['playbackDelayMs: 300,', 'playbackDelayMs: 0,']] },
  { name: 'sound-at-zero', pattern: '^C1 thief', edits: [["cues.push({ kind: 'sound', at: m.at + ms,", "cues.push({ kind: 'sound', at: m.at,"]] },
  { name: 'first-layer-only', pattern: '^C1 thief', edits: [['for (const layer of ACT_SOUND_LAYERS) {', 'for (const layer of ACT_SOUND_LAYERS.slice(0, 1)) {']] },
  { name: 'weapon-layer-ignored', pattern: '^C1 thief', edits: [["export const ACT_SOUND_LAYERS = Object.freeze(['body', 'head', 'accessory1', 'accessory2', 'accessory3', 'weapon', ", "export const ACT_SOUND_LAYERS = Object.freeze(['body', 'head', 'accessory1', 'accessory2', 'accessory3', "]] },
  { name: 'same-frame-file-not-deduped', pattern: '^C1 thief', edits: [['if (played.has(key)) continue;', '']] },
  { name: 'act-delay-instead-of-anim-speed', pattern: '^C1 thief', edits: [['const delay = m.speed || animationDelay(', 'const delay = animationDelay(']] },
  { name: 'later-setaction-does-not-cut', pattern: '^C2 double attack', edits: [['if (cut(cue)) continue;', '']] },
  { name: 'left-hand-on-anim-speed', pattern: '^C3 dual wield', edits: [['speed: left ? 0 : animSpeed,', 'speed: animSpeed,']] },
  { name: 'no-die-sounds', pattern: '^C5 player kills', edits: [["motionKind: 'die' }, dieLook, 'mob')", "motionKind: 'die' }, null, 'mob')"]] },
  { name: 'no-hurt-sounds', pattern: '^C1 thief', edits: [['const targetLook = plan.hurts.length ? look(facts.t) : null;', 'const targetLook = null;']] },
  { name: 'no-bow-flight', pattern: '^C1b bow', edits: [['if (profile?.bow) {', 'if (false) {']] },
  { name: 'split-damage-1', pattern: '^C2b damage 1', edits: [['if (f.dmg > 1) { div = 2;', 'if (f.dmg > 0) { div = 2;']] },
  { name: 'endure-hurts', pattern: '^C4 monster', edits: [['const NO_HURT_TYPES = new Set([4, 9, 11]);', 'const NO_HURT_TYPES = new Set([11]);']] },
  { name: 'death-without-sync', pattern: '^C5 player kills', edits: [['const t = sync > T0 ? sync + C_DEATH_SYNC_OFFSET : T0;', 'const t = T0;']] },
  { name: 'replay-sounds', pattern: '^C7 replay', edits: [['if (historical || replay || event.replay === true || receivedAt - local > historyMs) {', 'if (historical) {']] },
  { name: 'miss-on-target', pattern: '^C9 miss', edits: [['const on = f.dmg ? f.t : f.s;', 'const on = f.t;']] },
  { name: 'skill-single-number', pattern: '^C9 miss', edits: [['for (let i = 0; i < count; i++) hit(f.dmg / count, attackMT + C_MULTIHIT_DELAY * i', 'for (let i = 0; i < 1; i++) hit(f.dmg / count, attackMT + C_MULTIHIT_DELAY * i']] },
  { name: 'resubscribe-replays', pattern: '^C6 a picture', edits: [['const emit = cue => { for (const fn of subscribers) fn(cue); };', 'const sent = []; const emit = cue => { sent.push(cue); for (const fn of subscribers) fn(cue); };'],
    ['subscribe(fn) { subscribers.add(fn); return', 'subscribe(fn) { for (const cue of sent) if (cue.kind === \'hit\') fn(cue); subscribers.add(fn); return']] },
  { name: 'late-cues-replayed', pattern: '^q2 hidden tab', edits: [["if (late && cue.kind !== 'logRow') {", 'if (false) {']] },
  { name: 'combat-hit-cued', pattern: '^q1 COMBAT_HIT', edits: [["if (event.eventType === 'COMBAT_HIT') continue;", '']] },
  { name: 'cue-twice', pattern: '^C2 double attack', edits: [['pending = pending.filter(cue => cue.t > now);', 'pending = pending.filter(cue => cue.t >= now - 16);']] },
];
for (const item of cases) {
  test(item.name + ' is killed by the timeline harness', { timeout: 30_000 }, () => {
    const url = new URL('../' + TIMELINE, import.meta.url).href;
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
      'data:text/javascript,' + encodeURIComponent(hook), '--test', '--test-timeout=20000',
      '--test-name-pattern', item.pattern, fileURLToPath(new URL('./test-g211-odin-audio-timeline.mjs', import.meta.url))],
    { encoding: 'utf8', timeout: 25_000, windowsHide: true, maxBuffer: 1024 * 1024,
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
