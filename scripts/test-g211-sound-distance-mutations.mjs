// G8L-211 S17 M36: every judgement of a function this slice changed gets a mutant (a line removed and a condition changed), each killed from a
// public entry. Mutations live in memory only: ES modules through registerHooks, app.js (read as text by the fixture) through a patched
// readFileSync. Each mutant has its own timeout; S17_MUTANT_RESULTS names a file that gets one result line per mutant as it finishes.
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const D = 'ops/ro-stack/dashboard/';
const AUDIO = D + 'combat-audio.mjs', ENGINE = D + 'odin-fx-engine.mjs', EYE = D + 'odin-eye.js', APP = D + 'app.js';
const NODE = './test-g211-sound-distance.mjs', FX = './test-g211-fx-eye.mjs';

const cases = [
  // createSoundOutput.cellOf
  { name: 'cell-function-not-called', file: AUDIO, edits: [["typeof value === 'function' ? value() : value", 'value']] },
  { name: 'cell-function-only', file: AUDIO, edits: [["typeof value === 'function' ? value() : value", 'value()']] },
  { name: 'cell-not-array-allowed', file: AUDIO, edits: [['Array.isArray(cell) && ', '']] },
  { name: 'cell-x-not-checked', file: AUDIO, edits: [['Number.isFinite(cell[0]) && ', '']] },
  { name: 'cell-y-not-checked', file: AUDIO, edits: [[' && Number.isFinite(cell[1])', '']] },
  { name: 'cell-either-finite', file: AUDIO, edits: [['Number.isFinite(cell[0]) && Number.isFinite(cell[1])', 'Number.isFinite(cell[0]) || Number.isFinite(cell[1])']] },
  { name: 'cell-throw-silent', file: AUDIO, edits: [["      diagnose('combat_audio_position_failed', 1, { file });\n", '']] },
  { name: 'cell-throw-escapes', file: AUDIO, edits: [["    } catch {\n      diagnose('combat_audio_position_failed', 1, { file });\n      return null;\n    }", '    } finally { void 0; }']] },
  // createSoundOutput.playAt
  { name: 'gate-not-checked-before-load', file: AUDIO, edits: [['    if (!valid()) return;\n    const ctx = context();', '    const ctx = context();']] },
  { name: 'nameless-file-loaded', file: AUDIO, edits: [['if (!file || !ctx) return;', 'if (!ctx) return;']] },
  { name: 'context-not-checked', file: AUDIO, edits: [['if (!file || !ctx) return;', 'if (!file) return;']] },
  { name: 'late-cue-played', file: AUDIO, edits: [['if (now() - whenMs > COMBAT_AUDIO.lateCueMs) {', 'if (false) {']] },
  { name: 'late-boundary', file: AUDIO, edits: [['now() - whenMs > COMBAT_AUDIO.lateCueMs', 'now() - whenMs >= COMBAT_AUDIO.lateCueMs']] },
  { name: 'mute-loads', file: AUDIO, edits: [['    if (volume() <= 0) return;\n', '']] },
  { name: 'mute-boundary', file: AUDIO, edits: [['if (volume() <= 0) return;', 'if (volume() < 0) return;']] },
  { name: 'no-buffer-starts', file: AUDIO, edits: [['      if (!buffer) return;\n', '']] },
  { name: 'gate-not-checked-after-decode', file: AUDIO, edits: [['      if (!valid()) return; // Effect owner may have closed/expired while decoding its buffer.\n', '']] },
  { name: 'context-state-ignored', file: AUDIO, edits: [["if (ctx.state !== 'running') {", 'if (false) {']] },
  { name: 'context-state-only-closed', file: AUDIO, edits: [["ctx.state !== 'running'", "ctx.state === 'closed'"]] },
  { name: 'listener-read-without-source', file: AUDIO, edits: [['where = from && cellOf(listener, file)', 'where = cellOf(listener, file)']] },
  { name: 'source-not-required', file: AUDIO, edits: [['(where ? distanceVolume(from, where) : 1)', '(where ? distanceVolume(from ?? [0, 0], where) : 1)'], ['where = from && cellOf(listener, file)', 'where = cellOf(listener, file)']] },
  { name: 'factor-always-1', file: AUDIO, edits: [['(where ? distanceVolume(from, where) : 1)', '1']] },
  { name: 'missing-cell-not-1', file: AUDIO, edits: [['(where ? distanceVolume(from, where) : 1)', '(where ? distanceVolume(from, where) : 0.1)']] },
  { name: 'gain-not-clamped', file: AUDIO, edits: [['const gain = Math.min((where ? distanceVolume(from, where) : 1) * volume(), 1);', 'const gain = (where ? distanceVolume(from, where) : 1) * volume();']] },
  { name: 'read-before-decode', file: AUDIO, edits: [['    bufferOf(file).then(buffer => {', '    const early = cellOf(position, file);\n    bufferOf(file).then(buffer => {'], ['const from = cellOf(position, file), where', 'const from = early, where']] },
  { name: 'zero-gain-starts', file: AUDIO, edits: [['      if (gain <= 0) return;\n', '']] },
  { name: 'zero-gain-boundary', file: AUDIO, edits: [['if (gain <= 0) return;', 'if (gain < 0) return;']] },
  { name: 'same-file-gate-gone', file: AUDIO, edits: [['entry.lastTick > whenMs - COMBAT_AUDIO.sameSoundDelayMs || ', '']] },
  { name: 'same-file-boundary', file: AUDIO, edits: [['entry.lastTick > whenMs - COMBAT_AUDIO.sameSoundDelayMs', 'entry.lastTick >= whenMs - COMBAT_AUDIO.sameSoundDelayMs']] },
  { name: 'instance-cap-gone', file: AUDIO, edits: [[' || entry.instances.length >= COMBAT_AUDIO.maxSoundInstances', '']] },
  { name: 'instance-cap-boundary', file: AUDIO, edits: [['entry.instances.length >= COMBAT_AUDIO.maxSoundInstances', 'entry.instances.length > COMBAT_AUDIO.maxSoundInstances']] },
  { name: 'ended-frees-any', file: AUDIO, edits: [['if (index !== -1) entry.instances.splice(index, 1);', 'entry.instances.splice(index, 1);']] },
  { name: 'future-start-now', file: AUDIO, edits: [['source.start(wait > 0 ? ctx.currentTime + wait / 1000 : 0);', 'source.start(0);']] },
  { name: 'due-now-scheduled', file: AUDIO, edits: [['source.start(wait > 0 ?', 'source.start(wait >= 0 ?']] },
  // createEffectSound.play
  { name: 'effect-unknown-reaches-output', file: AUDIO, edits: [['if (url) output.playAt(url, whenMs, position, null, valid);', 'output.playAt(url, whenMs, position, null, valid);']] },
  { name: 'effect-known-silent', file: AUDIO, edits: [['if (url) output.playAt(url, whenMs, position, null, valid);', 'if (!url) output.playAt(url, whenMs, position, null, valid);']] },
  { name: 'effect-cell-dropped', file: AUDIO, edits: [['output.playAt(url, whenMs, position, null, valid)', 'output.playAt(url, whenMs, null, null, valid)']] },
  { name: 'effect-gate-dropped', file: AUDIO, edits: [['output.playAt(url, whenMs, position, null, valid)', 'output.playAt(url, whenMs, position, null)']] },
  { name: 'effect-wav-appended-twice', file: AUDIO, edits: [["name.endsWith('.wav') ? name : name + '.wav'", "name + '.wav'"]] },
  { name: 'effect-wav-not-appended', file: AUDIO, edits: [["name.endsWith('.wav') ? name : name + '.wav'", 'name']] },
  // createCombatAudio
  { name: 'combat-cell-read-at-cue', file: AUDIO, edits: [['const positionOf = entity => () => cellOf(entity);', 'const positionOf = entity => cellOf(entity);']] },
  { name: 'combat-cell-other-entity', file: AUDIO, edits: [['const positionOf = entity => () => cellOf(entity);', 'const positionOf = () => () => cellOf(20);']] },
  // spawn: the sound source, then the judgements around it
  { name: 'spawn-cell-dropped', file: ENGINE, edits: [['gen === generation, groundCell ?? (() => soundCell(entity)));', 'gen === generation);']] },
  { name: 'spawn-ignores-ground-cell', file: ENGINE, edits: [['groundCell ?? (() => soundCell(entity))', '() => soundCell(entity)']] },
  { name: 'spawn-never-follows', file: ENGINE, edits: [['groundCell ?? (() => soundCell(entity))', 'groundCell']] },
  { name: 'spawn-cell-read-at-spawn', file: ENGINE, pattern: '^spawn: a followed', edits: [['groundCell ?? (() => soundCell(entity))', 'groundCell ?? soundCell(entity)']] },
  { name: 'spawn-enabled-not-checked', file: ENGINE, pattern: '^spawn: without WebGL', edits: [['if (!enabled() || !Number.isFinite(startTick)', 'if (!Number.isFinite(startTick)']] },
  { name: 'spawn-start-not-finite', file: ENGINE, pattern: '^spawn: effects that', edits: [['!Number.isFinite(startTick) || ', '']] },
  { name: 'spawn-too-old-kept', file: ENGINE, pattern: '^spawn: effects that', edits: [[' || startTick + LIMIT.lifetime <= now()) return 0;', ') return 0;']] },
  { name: 'spawn-missing-kept', file: ENGINE, test: FX, pattern: 'FX missing closure', edits: [["      if (missing) {\n        for (const path of missing) report('missing-asset', path);\n        return 0;\n      }\n", '']] },
  { name: 'spawn-undefined-silent', file: ENGINE, test: FX, pattern: 'FX all 44', edits: [["if (!Array.isArray(definitions)) { report('undefined-effect', effectId); return 0; }", 'if (!Array.isArray(definitions)) return 0;']] },
  { name: 'spawn-no-origin-invented', file: ENGINE, pattern: '^spawn: effects that', edits: [['if (!point(origin)) return 0; // Never invent', 'if (false) return 0; // Never invent']] },
  { name: 'spawn-position-ignored', file: ENGINE, pattern: '^app wiring: a followed', edits: [['const origin = position === undefined ? project(entity, ZERO) : position;', 'const origin = project(entity, ZERO);']] },
  { name: 'spawn-other-types', file: ENGINE, pattern: '^spawn: a descriptor', edits: [["if (d.type !== 'STR' && d.type !== '3D' && !(String(effectId) === '1' && d.type === '2D')) continue;", '']] },
  { name: 'spawn-secondary-drawn', file: ENGINE, test: FX, edits: [["if (d.fromSrc || d.toSrc) { report('secondary-position-required', effectId); continue; }", '']] },
  { name: 'spawn-never-opens-kept', file: ENGINE, pattern: '^spawn: an instance', edits: [['if (start >= end || now() >= end) continue;', 'if (now() >= end) continue;']] },
  { name: 'spawn-already-over-kept', file: ENGINE, pattern: '^spawn: an instance', edits: [['if (start >= end || now() >= end) continue;', 'if (start >= end) continue;']] },
  { name: 'spawn-cap-gone', file: ENGINE, test: FX, pattern: 'FX cap96', edits: [['if (active.length >= LIMIT.instances) evict();', '']] },
  { name: 'spawn-wav-unchecked', file: ENGINE, test: FX, edits: [['            if (d.wav) {\n', '            {\n']] },
  { name: 'spawn-wav-owner-gate', file: ENGINE, test: FX, edits: [['() => enabled() && gen === generation, groundCell', '() => true, groundCell']] },
  { name: 'spawn-failed-kept', file: ENGINE, test: FX, edits: [['if (instance.failed) { retire(instance); continue; }', '']] },
  // the eye's three lines
  { name: 'eye-cell-dropped', file: EYE, edits: [['() => st.opened && visible() && valid(), cell),', '() => st.opened && visible() && valid()),']] },
  { name: 'eye-gate-not-visible', file: EYE, pattern: '^eye: a page turned', edits: [['() => st.opened && visible() && valid(), cell)', '() => st.opened && valid(), cell)']] },
  { name: 'eye-gate-no-owner', file: EYE, test: FX, pattern: 'FX audio async decode', edits: [['() => st.opened && visible() && valid(), cell)', '() => st.opened && visible(), cell)']] },
  { name: 'eye-sound-cell-gone', file: EYE, edits: [['      soundCell: entity => options.soundCell?.(entity) ?? null,\n', '']] },
  { name: 'eye-effect-not-visible', file: EYE, pattern: '^eye: a page turned', edits: [['groundCell) => st.opened && visible() && !st.destroyed ?', 'groundCell) => st.opened && !st.destroyed ?']] },
  { name: 'eye-effect-ground-dropped', file: EYE, edits: [['fx?.spawn(id, entity, tick, related, position, groundCell)', 'fx?.spawn(id, entity, tick, related, position)']] },
  { name: 'eye-effect-position-dropped', file: EYE, edits: [['fx?.spawn(id, entity, tick, related, position, groundCell)', 'fx?.spawn(id, entity, tick, related, undefined, groundCell)']] },
  // connectCombatCues and the eye mount lines of app.js
  { name: 'app-closed-eye-reads-view', file: APP, edits: [['const sightView = () => odinDamageView?.isOpen() === true ? soundView(performance.now()) : null;', 'const sightView = () => soundView(performance.now());']] },
  { name: 'app-view-other-clock', file: APP, edits: [['? soundView(performance.now()) : null;', '? soundView(0) : null;']] },
  { name: 'app-no-view-crashes-listener', file: APP, edits: [['return view ? soundCell(view.selfId, view) : null; }', 'return soundCell(view.selfId, view); }']] },
  { name: 'app-listener-is-another', file: APP, edits: [['return view ? soundCell(view.selfId, view) : null; }', 'return view ? soundCell(20, view) : null; }']] },
  { name: 'app-listener-absent', file: APP, edits: [['    listener: () => { const view = sightView(); return view ? soundCell(view.selfId, view) : null; },\n', '']] },
  { name: 'app-view-missing-crashes-cell', file: APP, edits: [['const found = view?.entities.find(', 'const found = view.entities.find(']] },
  { name: 'app-entity-mismatch', file: APP, edits: [['({ id }) => id === entity', '({ id }) => id !== entity']] },
  { name: 'app-out-of-sight-crashes', file: APP, edits: [['return found ? [found.x, found.y] : null;', 'return [found.x, found.y];']] },
  { name: 'app-source-absent', file: APP, edits: [['diagnose, positionOf: entity => soundCell(entity), output:', 'diagnose, output:']] },
  { name: 'app-seam-not-null', file: APP, edits: [['soundView = () => null) {', 'soundView = () => ({ selfId: 10, entities: [{ id: 10, x: 0, y: 0 }, { id: 20, x: 3, y: 4 }] })) {']] },
  { name: 'app-sink-without-cell', file: APP, edits: [['combatCueSinks = { soundCell, effectSound:', 'combatCueSinks = { soundCell: () => null, effectSound:']] },
  { name: 'app-play-effect-drops-cell', file: APP, edits: [['combatCueSinks?.effectSound.play(wav, tick, valid, cell)', 'combatCueSinks?.effectSound.play(wav, tick, valid)']] },
  { name: 'app-mount-cell-null', file: APP, edits: [['soundCell: entity => combatCueSinks?.soundCell(entity) ?? null,', 'soundCell: () => null,']] },
  { name: 'app-sound-switch-ignored', file: APP, edits: [['volume: () => audioPrefs.soundEnabled && !audioPrefs.muted ?', 'volume: () => !audioPrefs.muted ?']] },
  { name: 'app-mute-ignored', file: APP, edits: [['volume: () => audioPrefs.soundEnabled && !audioPrefs.muted ?', 'volume: () => audioPrefs.soundEnabled ?']] },
  { name: 'app-look-of-anyone', file: APP, edits: [['const lookOf = id => id > 0 && id === Number(gameEntryBootstrap?.character?.accountId) ? lastState?.character?.look ?? null : null;', 'const lookOf = () => lastState?.character?.look ?? null;']] },
  { name: 'app-look-throw-escapes', file: APP, edits: [['const lookAsset = (kind, value, options) => { try { return window.roAssetResolver.lookAsset(kind, value, options); } catch { return { valid: false }; } };', 'const lookAsset = (kind, value, options) => window.roAssetResolver.lookAsset(kind, value, options);']] },
];

const resultsFile = process.env.S17_MUTANT_RESULTS;
const row = line => { console.log(line); if (resultsFile) appendFileSync(resultsFile, line + '\n'); };

// A mutant here cannot change anything a page can observe, so there is no case to write. Each is listed, not skipped silently.
const equivalent = [
  ['eye-gate-not-open', EYE, "the eye's st.opened in the playEffect gate: close() calls fx.clear() first, which already bumps the generation that valid() checks"],
  ['eye-effect-not-open', EYE, "the eye's st.opened in effect(): an eye that never opened or finished closing has its engine disabled, so spawn already returns 0 (spawn-enabled-not-checked)"],
  ['app-look-id-positive', APP, 'id > 0 in lookOf: accountId comes from the bootstrap as a positive number, and a missing one is NaN, which no id equals'],
];
for (const [name, file, reason] of equivalent) row(`EQUIVALENT\t${name}\t${file}\t${reason}`);

for (const item of cases) {
  // A slow machine stretches one mutant, not the file: 90 s is well above a healthy run (about 15 s for the longest FX target).
  test(item.name + ' is killed from a public entry', { timeout: 120_000 }, () => {
    const target = fileURLToPath(new URL('../' + item.file, import.meta.url));
    const mutation = { file: item.file, href: new URL('../' + item.file, import.meta.url).href, target: target.toLowerCase(), edits: item.edits };
    const hook = `import {registerHooks, syncBuiltinESMExports} from 'node:module';
      import fs from 'node:fs';
      const m = ${JSON.stringify(mutation)};
      const mutate = source => {
        const text = source.replace(/\\r\\n/g, '\\n');
        let out = text;
        for (const [from, to] of m.edits) {
          if (out.split(from).length !== 2) throw Error('mutation anchor drift: ' + from.slice(0, 60));
          out = out.replace(from, () => to);
        }
        console.log('MUTANT_APPLIED ${item.name}');
        return out;
      };
      registerHooks({load(url, context, next) {
        const loaded = next(url, context);
        return url.split('?')[0] === m.href ? {...loaded, source: mutate(String(loaded.source))} : loaded;
      }});
      const read = fs.readFileSync;
      fs.readFileSync = function (file, ...rest) {
        const out = read.call(this, file, ...rest);
        const name = file instanceof URL ? file.pathname.replace(/^\\/([A-Za-z]:)/, '$1') : String(file);
        return name.replaceAll('/', '\\\\').toLowerCase() === m.target && typeof out === 'string' ? mutate(out) : out;
      };
      syncBuiltinESMExports();`;
    const args = ['--max-old-space-size=1024', '--import', 'data:text/javascript,' + encodeURIComponent(hook), '--test', '--test-timeout=80000'];
    if (item.pattern) args.push('--test-name-pattern', item.pattern);
    args.push(fileURLToPath(new URL(item.test ?? NODE, import.meta.url)));
    const began = Date.now();
    const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=1024' };
    delete env.NODE_TEST_CONTEXT;
    const child = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 90_000, windowsHide: true, maxBuffer: 8 * 1024 * 1024, env });
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    const timedOut = child.error?.code === 'ETIMEDOUT' || child.signal !== null;
    const applied = output.includes('MUTANT_APPLIED ' + item.name);
    const killed = !timedOut && child.status === 1 && applied && /AssertionError|TypeError|fixture cell/.test(output) && !/SyntaxError|mutation anchor drift/.test(output);
    row(`${timedOut ? 'TIMEOUT' : killed ? 'KILLED' : 'NOT_KILLED'}\t${item.name}\t${item.file}\trc=${child.status}\tapplied=${applied}\t${Date.now() - began}ms`);
    assert.equal(timedOut, false, item.name + ': timed out');
    assert.ok(killed, `${item.name}: not killed\n${output.slice(-1500)}`);
  });
}
