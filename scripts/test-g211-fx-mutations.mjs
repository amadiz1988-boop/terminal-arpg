// Memory-only mutations through Node's real module loader. Never write mutated product files.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const eye = '/ops/ro-stack/dashboard/odin-eye.js';
const engine = '/ops/ro-stack/dashboard/odin-fx-engine.mjs';
const glFile = '/ops/ro-stack/dashboard/odin-fx-gl.mjs';
const app = '/ops/ro-stack/dashboard/app.js';
const mutations = [
  { name: 'eye-cue-disconnected', file: eye,
    test: 'FX normal ATTACK_ACT creates four F11 quads without F12 or effect sound',
    edits: [['fx?.onCue(cue);', 'void cue;']] },
  { name: 'critical-predicate-reversed', file: engine,
    test: 'FX critical ty10 has 12 instances and ef_hit2 once at the numeric hit tick',
    edits: [['(f.ty === 10 || f.ty === 13) && remember(hits,', '(f.ty !== 10 && f.ty !== 13) && remember(hits,']] },
  { name: 'cap-discards-newest', file: engine,
    test: 'FX cap96 all-self evicts the oldest eligible start tick immediately',
    edits: [['a.start < b.start || (a.start === b.start && a.order < b.order)', 'a.start > b.start || (a.start === b.start && a.order > b.order)']] },
  { name: 'destroy-without-release', file: eye,
    test: 'FX lifecycle destroy balances texture buffer and program resources',
    // destroy also invokes finishClose. Remove BOTH release paths for that caller only.
    edits: [['function finishClose() {\n      fx?.clear();', 'function finishClose(releaseFx = true) {\n      if (releaseFx) fx?.clear();'],
      ['finishClose(); fx?.destroy();', 'finishClose(false);']] },
  { name: 'after-pass-disconnected', file: eye,
    test: 'FX before/after passes consume one update snapshot and never duplicate a quad',
    edits: [['fx?.draw(false);', '/* mutation: omit after-entity FX pass */']] },
  { name: 'F11-dedupe-disconnected', file: engine,
    test: 'FX multihit event dedupes F11 once but F12 once for each real timeline hit',
    edits: [['if (remember(events, cue.eventId)) spawn(0, cue.entity, start, related, origin = project(cue.entity, ZERO));', 'spawn(0, cue.entity, start, related, origin = project(cue.entity, ZERO));']] },
  { name: 'expired-instance-retained', file: engine,
    test: 'FX lifecycle expiry drops the instance and keeps its textures for reuse',
    edits: [['if (i.failed || t >= i.end)', 'if (i.failed)']] },
  { name: 'idle-release-deleted', file: engine,
    test: 'FX idle textures are released after 30 seconds unused and load again on next use',
    edits: [['sweep(t - LIMIT.idle);', '']] },
  { name: 'idle-cleanup-runs-in-frame', file: engine,
    test: 'FX idle textures are released after 30 seconds unused and load again on next use',
    edits: [['requestIdle(function chunk(deadline) {', '(run => run({ timeRemaining: () => 1 }))(function chunk(deadline) {']] },
  { name: 'idle-cleanup-per-period-limit-deleted', file: engine,
    test: 'FX idle cleanup takes at most five per idle period and honors the deadline',
    edits: [['let left = LIMIT.reclaim, done = true;', 'let left = Infinity, done = true;']] },
  { name: 'idle-cleanup-ignores-deadline', file: engine,
    test: 'FX idle cleanup takes at most five per idle period and honors the deadline',
    edits: [['left > 0 && deadline.timeRemaining() > 0 && !!left--', 'left > 0 && !!left--']] },
  { name: 'idle-cleanup-ignores-reuse', file: glFile,
    test: 'FX a texture used again after the sweep is not released by its idle cleanup',
    edits: [['if (entry.refs || entry.lastUsed > usedBefore) continue;', '']] },
  { name: 'idle-clock-ignores-release', file: glFile,
    test: 'FX a texture in use is never idle-released',
    edits: [['entry.lastUsed = tick; // RBL Core/MemoryItem', '// RBL Core/MemoryItem']] },
  { name: 'byte-cap-eviction-deleted', file: glFile,
    test: 'FX texture bytes evict the least recently used and an evicted texture uploads again',
    edits: [['while (usedBytes + bytes > maxBytes) {', 'while (false) {']] },
  { name: 'eviction-picks-most-recent', file: glFile,
    test: 'FX texture bytes evict the least recently used and an evicted texture uploads again',
    edits: [['entry.lastUsed < oldest.lastUsed', 'entry.lastUsed > oldest.lastUsed']] },
  { name: 'evicted-entry-kept-in-cache', file: glFile,
    test: 'FX texture bytes evict the least recently used and an evicted texture uploads again',
    edits: [['textures.delete(key); usedBytes -= entry.bytes;', 'usedBytes -= entry.bytes;']] },
  { name: 'eviction-ignores-references', file: glFile,
    test: 'FX textures in use are never evicted and an effect that cannot fit is skipped with one diagnostic',
    edits: [['if (!entry.refs && (!oldest ||', 'if ((!oldest ||']] },
  { name: 'close-keeps-texture-cache', file: engine,
    test: 'FX idle cached textures are released at close',
    edits: [['gl?.clear();', '']] },
  { name: 'eye-close-defers-release', file: eye,
    test: 'FX idle cached textures are released at close',
    edits: [['function close() {\n      fx?.clear();', 'function close() {']] },
  { name: 'preheat-disconnected', file: engine,
    test: 'FX eye open uploads F11/F12 ahead at one texture per frame so the first critical uploads nothing',
    edits: [['warmLeft--; warmNext(t);', 'warmLeft--;']] },
  { name: 'preheat-unbounded-per-frame', file: engine,
    test: 'FX eye open uploads F11/F12 ahead at one texture per frame so the first critical uploads nothing',
    edits: [['entry.lastUsed = t;\n        return;', 'entry.lastUsed = t;']] },
  { name: 'preheat-window-unbounded', file: engine,
    test: 'FX an upload not finished when the open window ends waits for first use',
    edits: [['if (warmLeft > 0) { warmLeft--; warmNext(t); }', 'warmNext(t);']] },
  { name: 'stale-frame-not-wiped', file: engine,
    test: 'FX expired effects leave the visible layer blank exactly once',
    edits: [['if (!active.length) { gl.wipe(); return; }', 'if (!active.length) return;'], ['if (!beforeCount && !afterCount) gl.wipe();', '']] },
  { name: 'layer-not-mounted', file: eye,
    test: 'FX draws on a visible layer between the world and the numbers without any 2D composite',
    edits: [['st.under.after?.(st.fx);', '']] },
  { name: 'layer-mask-not-applied', file: eye,
    test: 'FX draws on a visible layer between the world and the numbers without any 2D composite',
    edits: [['st.fx.style[key] = st.damage.style[key];', 'void key;']] },
  { name: 'layer-not-hidden-on-close', file: eye,
    test: 'FX draws on a visible layer between the world and the numbers without any 2D composite',
    edits: [['st.fx.hidden = !st.opened; // FX is revealed exactly like the numbers.', '']] },
  { name: 'sound-decode-valid-guard-disconnected', file: '/ops/ro-stack/dashboard/combat-audio.mjs',
    test: 'FX audio async decode after close cannot start a source',
    edits: [['if (!valid()) return; // Effect owner may have closed/expired while decoding its buffer.', '/* mutation: async decode ignores owner validity */']] },
  // R6: no layout read in frames or cues.
  { name: 'frame-reads-layout', file: eye,
    test: 'FX frames and cues read no LOG layout and a resize still reaches them',
    edits: [['fx?.update(t, st.layout.w / ZM, st.layout.h / ZM);', 'fx?.update(t, log.offsetWidth / ZM, log.offsetHeight / ZM);']] },
  { name: 'visible-reads-layout', file: eye,
    test: 'FX frames and cues read no LOG layout and a resize still reaches them',
    edits: [["doc.visibilityState !== 'hidden' && st.layout.w > 0 && st.layout.h > 0;", "doc.visibilityState !== 'hidden' && log.offsetWidth > 0 && log.offsetHeight > 0;"]] },
  { name: 'resize-does-not-refresh-layout', file: eye,
    test: 'FX frames and cues read no LOG layout and a resize still reaches them',
    edits: [['st.resize = new root.ResizeObserver(() => {\n            if (!laidOut())', 'st.resize = new root.ResizeObserver(() => {\n            if (!visible())']] },
  { name: 'scene-size-ignores-layout', file: eye,
    test: 'FX a resize reaches the scene size without a frame reading layout',
    edits: [['fx?.update(t, st.layout.w / ZM, st.layout.h / ZM);', 'fx?.update(t, 390 / ZM, 410 / ZM);']] },
  // R6: one lookup per anchor, fixed axes.
  { name: 'anchor-projected-four-times', file: engine,
    test: 'FX looks up one anchor once per frame for F11 and F12 of a hit',
    edits: [['let anchor = projectAt(instance, ZERO);', 'for (let n = 0; n < 3; n++) projectAt(instance, ZERO); let anchor = projectAt(instance, ZERO);']] },
  { name: 'hit-effects-not-sharing-anchor', file: engine,
    test: 'FX looks up one anchor once per frame for F11 and F12 of a hit',
    edits: [['spawn(1, cue.entity, start, related, origin === undefined ? project(cue.entity, ZERO) : origin);', 'spawn(1, cue.entity, start, related);']] },
  { name: 'fixed-axis-sign-flipped', file: engine,
    test: 'FX fixed axes place a sprite exactly where the eye projects that world offset',
    edits: [['posY = origin.y - cell * (y + z);', 'posY = origin.y + cell * (y + z);']] },
  { name: 'fixed-axis-wrong-cell', file: eye,
    test: 'FX fixed axes place a sprite exactly where the eye projects that world offset',
    edits: [['selfId: source.selfId, cell: CELL,', 'selfId: source.selfId, cell: CELL * 2,']] },
  // R6: reused instances.
  { name: 'reused-instance-state-not-reset', file: engine,
    test: 'FX a reused instance starts clean after a full cap of STR layers',
    edits: [['      resetInstance(instance);\n', '']] },
  { name: 'retired-instance-not-pooled', file: engine,
    test: 'FX retired instances return to the free list and the next hit takes them',
    edits: [['      free.push(instance);\n', '']] },
  { name: 'spawn-ignores-free-list', file: engine,
    test: 'FX retired instances return to the free list and the next hit takes them',
    edits: [['const instance = free.pop() ?? blankInstance();', 'const instance = blankInstance();']] },
  { name: 'close-keeps-free-list', file: engine,
    test: 'FX retired instances return to the free list and the next hit takes them',
    edits: [['active.length = before.length = after.length = free.length = 0;', 'active.length = before.length = after.length = 0;']] },
  { name: 'reused-sound-stays-valid', file: engine,
    test: 'FX still plays critical hits normally after the cap is full',
    edits: [['gen === generation && instance.order === order && !instance.dead', 'gen === generation && !instance.dead']] },
  { name: 'cap-overflow-not-dropped', file: engine,
    test: 'FX still plays critical hits normally after the cap is full',
    edits: [['if (active.length >= LIMIT.instances) evict();', '']] },
  // R8: shared GL resources, loads and parsing outside frames, no allocation in frames.
  { name: 'texture-per-instance', file: glFile,
    test: 'FX 100 criticals create one texture per effect file, one program and one buffer',
    edits: [['const entry = textures.get(key) ?? upload(key, image, tick);', 'const entry = upload(`${key}#${counts.texturesCreated}`, image, tick);']] },
  { name: 'program-per-use', file: glFile,
    test: 'FX 100 criticals create one texture per effect file, one program and one buffer',
    edits: [['if (program) return true;', '']] },
  { name: 'open-does-not-preload', file: eye,
    test: 'FX eye open builds GL state and starts its loads outside any frame',
    edits: [['if (st.opened) fx?.preload();', '']] },
  { name: 'preload-compiles-in-frame', file: engine,
    test: 'FX eye open builds GL state and starts its loads outside any frame',
    edits: [['if (!enabled() || warmUrls || !gl.prepare()) return;', 'if (!enabled() || warmUrls) return;']] },
  { name: 'pool-not-filled-at-open', file: engine,
    test: 'FX eye open builds GL state and starts its loads outside any frame',
    edits: [['while (free.length < LIMIT.instances) free.push(blankInstance());', '']] },
  { name: 'load-waits-for-frame', file: engine,
    test: 'FX a cue starts its load outside any frame and frames only read the cache',
    edits: [['const before = [], after = [];', 'const before = [], after = [], frameLoads = [];'],
      ['Promise.resolve().then(() => {\n        if (entry.cancelled)', 'new Promise(go => frameLoads.push(go)).then(() => {\n        if (entry.cancelled)'],
      ['lastTick = t;\n', 'lastTick = t; frameLoads.splice(0).forEach(go => go());\n']] },
  { name: 'str-parsed-in-frame', file: engine,
    test: 'FX a STR resolves its texture requests when its JSON arrives, not in a frame',
    edits: [["if (entry.kind !== 'json') return;", 'if (entry) return;'],
      ['        if (i.failed || t >= i.end) { retire(i); continue; }\n        i.ready = false;', "        if (i.d.type === 'STR' && t < i.end) readyStr(i);\n        if (i.failed || t >= i.end) { retire(i); continue; }\n        i.ready = false;"]] },
  { name: 'frame-clears-a-map', file: engine,
    test: 'FX frames after a critical build no Map table, promise or array copy',
    edits: [['frame++; anchorCount = 0;', 'frame++; anchorCount = 0; kinds.clear();']] },
  { name: 'retire-clears-a-map', file: engine,
    test: 'FX frames after a critical build no Map table, promise or array copy',
    edits: [['instance.imageCount = instance.retained = 0;', 'instance.imageCount = instance.retained = 0; kinds.clear();']] },
  { name: 'pass-list-rebuilt', file: engine,
    test: 'FX frames after a critical build no Map table, promise or array copy',
    edits: [['before[beforeCount++] = i.commands[c]; else after[afterCount++] = i.commands[c];', 'beforeCount = before.push(i.commands[c]); else afterCount = after.push(i.commands[c]);']] },
  // R8 M54: each invalidation point.
  { name: 'lost-keeps-textures', file: glFile,
    test: 'FX context lost drops every handle without deleting and restored rebuilds them',
    edits: [['textures.clear();\n      buffer = vao', 'buffer = vao']] },
  { name: 'lost-keeps-program', file: glFile,
    test: 'FX context lost drops every handle without deleting and restored rebuilds them',
    edits: [['buffer = vao = program = null; forgetSent();', 'forgetSent();']] },
  { name: 'lost-not-prevented', file: glFile,
    test: 'FX context lost drops every handle without deleting and restored rebuilds them',
    edits: [['event.preventDefault?.();', '']] },
  { name: 'lost-does-not-reset-engine', file: engine,
    test: 'FX context lost drops every handle without deleting and restored rebuilds them',
    edits: [['onLost: reset,', 'onLost: () => {},']] },
  { name: 'restored-does-not-rebuild', file: engine,
    test: 'FX context lost drops every handle without deleting and restored rebuilds them',
    edits: [['onRestored: () => { if (wanted) preload(); }', 'onRestored: () => {}']] },
  { name: 'restored-reopens-closed-eye', file: engine,
    test: 'FX context restored after the eye closed stays closed',
    edits: [['function clear() { wanted = false; reset(); }', 'function clear() { reset(); }']] },
  { name: 'destroy-keeps-context-listeners', file: glFile,
    test: 'FX destroy stops listening to the context',
    edits: [["canvas?.removeEventListener?.('webglcontextlost', contextLost);", '']] },
  { name: 'asset-url-memoized', file: engine,
    test: 'FX a changed asset URL takes effect at the next spawn',
    edits: [['url = data.assets?.[path];\n      if (!url) { instance.failed = true; report(\'missing-asset\', path); return null; }', 'url = kind.url ??= data.assets?.[path];\n      if (!url) { instance.failed = true; report(\'missing-asset\', path); return null; }']] },
  // R6: unchanged GL state is not resent.
  { name: 'blend-sent-every-quad', file: glFile,
    test: 'FX resends GL state only when it changes and again for a rebuilt program',
    edits: [['if (src !== srcBlend || dst !== dstBlend) {', 'if (src !== null) {']] },
  { name: 'colour-sent-every-quad', file: glFile,
    test: 'FX resends GL state only when it changes and again for a rebuilt program',
    edits: [['if (!stateSent || lastColor[0] !== rgba[0] || lastColor[1] !== rgba[1] || lastColor[2] !== rgba[2] || lastColor[3] !== rgba[3]) {', 'if (rgba) {']] },
  { name: 'buffer-sent-every-quad', file: glFile,
    test: 'FX resends GL state only when it changes and again for a rebuilt program',
    edits: [['if (moved || !stateSent) gl.bufferSubData', 'gl.bufferSubData']] },
  { name: 'colour-change-not-resent', file: glFile,
    test: 'FX resends GL state only when it changes and again for a rebuilt program',
    edits: [['if (!stateSent || lastColor[0] !== rgba[0] || lastColor[1] !== rgba[1] || lastColor[2] !== rgba[2] || lastColor[3] !== rgba[3]) {', 'if (!stateSent) {']] },
  { name: 'program-rebuild-keeps-sent-state', file: glFile,
    test: 'FX resends GL state only when it changes and again for a rebuilt program',
    edits: [['sceneWidth = sceneHeight = 0; stateSent = false; srcBlend = dstBlend = -1;', 'sceneWidth = sceneHeight = 0;']] },
  // The real app.js is read as text by lib/odin-fx-app-fixture.mjs, so these two mutate fs.readFileSync output.
  { name: 'app-eye-cue-line-deleted', file: app, via: 'read',
    test: 'FX real app cue wiring critical ty10 reaches ef_hit2 once through shared volume and mute',
    edits: [['  odinDamageView?.onCombatCue?.(cue);\n', '']] },
  { name: 'app-play-effect-disconnected', file: app, via: 'read',
    test: 'FX real app cue wiring critical ty10 reaches ef_hit2 once through shared volume and mute',
    edits: [['combatCueSinks?.effectSound.play(wav, tick, valid)', 'void [wav, tick, valid]']] },
];

function run(name, mutation) {
  const hook = mutation ? `
    import { registerHooks, syncBuiltinESMExports } from 'node:module';
    import fs from 'node:fs';
    const mutation = ${JSON.stringify(mutation)};
    const mutate = source => {
      for (const [from, to] of mutation.edits) {
        if (source.split(from).length !== 2) throw new Error('MUTANT_ANCHOR_DRIFT ' + mutation.name);
        source = source.replace(from, () => to);
      }
      console.log('MUTANT_APPLIED ' + mutation.name);
      return source;
    };
    if (mutation.via === 'read') {
      const read = fs.readFileSync;
      fs.readFileSync = function (file, ...rest) {
        const out = read.call(this, file, ...rest);
        const name = (file instanceof URL ? file.pathname : String(file)).split(String.fromCharCode(92)).join('/');
        return typeof out === 'string' && name.toLowerCase().endsWith(mutation.file) ? mutate(out) : out;
      };
      syncBuiltinESMExports();
    } else registerHooks({ load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (!new URL(url).pathname.endsWith(mutation.file)) return result;
      const source = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString('utf8');
      return { ...result, source: mutate(source) };
    }});
  ` : '';
  const args = ['--test', '--test-name-pattern', `^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`];
  if (hook) args.push('--import', 'data:text/javascript,' + encodeURIComponent(hook));
  args.push('scripts/test-g211-fx-eye.mjs');
  const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=1024' };
  // A nested --test invocation must not inherit its parent's worker-context marker.
  delete env.NODE_TEST_CONTEXT;
  const child = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', windowsHide: true,
    timeout: 60000, maxBuffer: 2 * 1024 * 1024, env });
  return { status: child.status, signal: child.signal, error: child.error, output: child.stdout + child.stderr };
}

void test('FX all memory mutants die from their targeted public behavior assertion', { timeout: 600000 }, () => {
  // Targeted controls remain independently attributable even when another matrix case is legitimately red.
  // Do not let an unrelated baseline AssertionError masquerade as a mutation kill.
  const reports = mutations.map(mutation => {
    const control = run(mutation.test, null);
    const child = run(mutation.test, mutation);
    const applied = child.output.includes('MUTANT_APPLIED ' + mutation.name);
    const killed = control.status === 0 && !control.error && control.output.includes(mutation.test) && child.status === 1 && !child.error && !child.signal && applied &&
      /AssertionError/.test(child.output) && !/SyntaxError|ReferenceError|TypeError|MUTANT_ANCHOR_DRIFT|ETIMEDOUT|timed out|testTimeoutFailure/.test(child.output);
    console.log(`${killed ? 'KILLED' : 'NOT_KILLED'} ${mutation.name} control=${control.status} child=${child.status} MUTANT_APPLIED=${applied}`);
    console.log(`CONTROL\n${control.output}\nMUTANT\n${child.output}`);
    return { mutation, control, child, killed };
  });
  for (const { mutation, control, child, killed } of reports) {
    assert.equal(control.error, undefined, `${mutation.name}: control process error`);
    assert.equal(control.status, 0, `${mutation.name}: targeted control must pass\n${control.output}`);
    assert.equal(child.error, undefined, `${mutation.name}: no timeout/process error`);
    assert.equal(child.signal, null, `${mutation.name}: no process signal`);
    assert.equal(child.status, 1, `${mutation.name}: mutated child status must be exactly 1`);
    assert.ok(child.output.includes('MUTANT_APPLIED ' + mutation.name), `${mutation.name}: loader must confirm application`);
    assert.match(child.output, /AssertionError/, `${mutation.name}: a real behavior assertion must kill it`);
    assert.doesNotMatch(child.output, /SyntaxError|ReferenceError|TypeError|MUTANT_ANCHOR_DRIFT|ETIMEDOUT|timed out|testTimeoutFailure/);
    assert.ok(killed, `${mutation.name}: not killed by its intended assertion`);
  }
});
