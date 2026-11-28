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
const observatory = '/ops/ro-stack/web-experience/player-web-observatory.mjs';
const timelineFile = '/ops/ro-stack/dashboard/combat-timeline.mjs';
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
    edits: [['if (remember(events, cue.eventId, 0, 0, 0, 0)) spawn(0, cue.entity, start, related, origin = project(cue.entity, ZERO));', 'spawn(0, cue.entity, start, related, origin = project(cue.entity, ZERO));']] },
  { name: 'expired-instance-retained', file: engine,
    test: 'FX lifecycle expiry drops the instance and keeps its textures for reuse',
    edits: [['if (i.failed || over(i, t, i.end))', 'if (i.failed)']] },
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
  { name: 'idle-cleanup-ignores-reuse', file: engine,
    test: 'FX a texture used again after the sweep is not released by its idle cleanup',
    edits: [["entry.state === 'pending' || entry.lastUsed > usedBefore || entry.retryAfter", "entry.state === 'pending' || entry.retryAfter"]] },
  { name: 'idle-clock-ignores-release', file: engine,
    test: 'FX a texture in use is never idle-released',
    edits: [['function letGo(entry, tick) { entry.refs--; entry.lastUsed = tick; }', 'function letGo(entry) { entry.refs--; }']] },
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
    edits: [['if (!entry.refs && !pinned(name) && (!oldest ||', 'if ((!oldest ||']] },
  { name: 'close-keeps-texture-cache', file: engine,
    test: 'FX idle cached textures are released at close',
    edits: [['gl?.clear();', '']] },
  { name: 'eye-close-defers-release', file: eye,
    test: 'FX idle cached textures are released at close',
    edits: [['function close() {\n      fx?.clear();', 'function close() {']] },
  { name: 'preheat-disconnected', file: engine,
    test: 'FX eye open uploads F11/F12 in their load callbacks so no frame and no first critical uploads',
    edits: [["if (url) cached(url, 'image');", '']] },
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
    test: 'FX a resume during the closing animation keeps the layer hidden',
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
    edits: [['if (!projectAt(anchor, instance, ZERO)) anchor = null;', 'for (let n = 0; n < 3; n++) projectAt(anchor, instance, ZERO); if (!projectAt(anchor, instance, ZERO)) anchor = null;']] },
  { name: 'hit-effects-not-sharing-anchor', file: engine,
    test: 'FX a critical cue looks up its position once for F11 and F12',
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
  { name: 'cap-overflow-not-dropped', file: engine,
    test: 'FX still plays critical hits normally after the cap is full',
    edits: [['if (active.length >= LIMIT.instances) evict();', '']] },
  // R8: shared GL resources, loads and parsing outside frames, no allocation in frames.
  { name: 'texture-per-instance', file: engine,
    test: 'FX 100 criticals create one texture per effect file, one program and one buffer',
    edits: [['const handle = gl.retain(entry.url);', 'gl.drop(entry.url); gl.warm(entry.url, entry.value, 0); const handle = gl.retain(entry.url);']] },
  { name: 'program-per-use', file: glFile,
    test: 'FX 100 criticals create one texture per effect file, one program and one buffer',
    edits: [['if (program) return true;', '']] },
  { name: 'open-does-not-preload', file: eye,
    test: 'FX eye open builds GL state and starts its loads outside any frame',
    edits: [['if (st.opened) fx?.preload();', '']] },
  { name: 'preload-compiles-in-frame', file: engine,
    test: 'FX eye open builds GL state and starts its loads outside any frame',
    edits: [['if (destroyed || preloaded || !gl?.prepare()) return;', 'if (destroyed || preloaded) return;']] },
  { name: 'pool-not-filled-at-open', file: engine,
    test: 'FX eye open builds GL state and starts its loads outside any frame',
    edits: [['while (free.length < LIMIT.instances) free.push(blankInstance());', '']] },
  { name: 'load-waits-for-frame', file: engine,
    test: 'FX a cue starts its load outside any frame and frames only read the cache',
    edits: [['const before = [], after = [];', 'const before = [], after = [], frameLoads = [];'],
      ['Promise.resolve().then(() => {\n        if (!current())', 'new Promise(go => frameLoads.push(go)).then(() => {\n        if (!current())'],
      ['lastTick = t;\n', 'lastTick = t; frameLoads.splice(0).forEach(go => go());\n']] },
  { name: 'str-parsed-in-frame', file: engine,
    test: 'FX a STR resolves its texture requests when its JSON arrives, not in a frame',
    edits: [["if (entry.kind !== 'json') return;", 'if (entry) return;'],
      ['        if (i.failed || over(i, t, i.end)) {\n', "        if (i.d.type === 'STR' && t < i.end) readyStr(i);\n        if (i.failed || over(i, t, i.end)) {\n"]] },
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
    edits: [['textures.clear(); meshes.clear();\n      buffer = vao', 'meshes.clear();\n      buffer = vao']] },
  { name: 'lost-keeps-program', file: glFile,
    test: 'FX context lost drops every handle without deleting and restored rebuilds them',
    edits: [['buffer = vao = program = cylinder = null; forgetSent();', 'forgetSent();']] },
  { name: 'lost-not-prevented', file: glFile,
    test: 'FX context lost drops every handle without deleting and restored rebuilds them',
    edits: [['event.preventDefault?.();', '']] },
  { name: 'lost-does-not-reset-engine', file: engine,
    test: 'FX context lost drops every handle without deleting and restored rebuilds them',
    edits: [["onLost: () => { reset(); if (wanted) report('context-lost', 'webgl2'); },", 'onLost: () => {},']] },
  { name: 'restored-does-not-rebuild', file: engine,
    test: 'FX context lost drops every handle without deleting and restored rebuilds them',
    edits: [['onRestored: () => { if (wanted) preload(); }', 'onRestored: () => {}']] },
  { name: 'restored-reopens-closed-eye', file: engine,
    test: 'FX context restored after the eye closed stays closed',
    edits: [['function clear(keepSounds = false) { wanted = false; reset(keepSounds); gl?.shrink(); }', 'function clear(keepSounds = false) { reset(keepSounds); gl?.shrink(); }']] },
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
    edits: [['sceneWidth = sceneHeight = cylinderWidth = cylinderHeight = 0; stateSent = false; srcBlend = dstBlend = -1;', 'sceneWidth = sceneHeight = cylinderWidth = cylinderHeight = 0;']] },
  // First full review (MAJOR-1): a load outlives its effect; retries are bounded and back off.
  { name: 'expiry-cancels-load', file: engine,
    test: 'FX a load slower than the effect still arrives and is requested once',
    edits: [['function letGo(entry, tick) { entry.refs--; entry.lastUsed = tick; }', "function letGo(entry, tick) { if (--entry.refs) return; if (entry.state === 'pending') removeAsset(entry); else entry.lastUsed = tick; }"]] },
  { name: 'expiry-cancels-preheat', file: engine,
    test: 'FX a preheat still loading when a critical arrives and expires is kept',
    edits: [['function letGo(entry, tick) { entry.refs--; entry.lastUsed = tick; }', "function letGo(entry, tick) { if (--entry.refs) return; if (entry.state === 'pending') removeAsset(entry); else entry.lastUsed = tick; }"]] },
  { name: 'retry-unbounded', file: engine,
    test: 'FX a failed load is retried at most three times with growing waits, then stays failed until the eye reopens',
    edits: [['if (attempts >= LIMIT.loadAttempts) { entry.retryAfter = Infinity;', 'if (false) { entry.retryAfter = Infinity;']] },
  { name: 'retry-without-backoff', file: engine,
    test: 'FX a failed load is retried at most three times with growing waits, then stays failed until the eye reopens',
    edits: [['else entry.retryAfter = now() + LIMIT.idle * 2 ** (attempts - 1);', 'else entry.retryAfter = 0;']] },
  { name: 'retry-count-survives-session', file: engine,
    test: 'FX a failed load is retried at most three times with growing waits, then stays failed until the eye reopens',
    edits: [['diagnostics.clear(); failures.clear();', 'diagnostics.clear();']] },
  { name: 'spent-url-requested-after-cap', file: engine,
    test: 'FX a spent URL pushed out of the cache is not requested again',
    edits: [["if ((failures.get(key) ?? 0) >= LIMIT.loadAttempts) { entry.state = 'failed'; entry.retryAfter = Infinity; return entry; }", '']] },
  // MAJOR-2: uploads run in the load callback, never in a frame.
  { name: 'upload-in-frame', file: engine,
    test: 'FX no frame uploads a texture, however many a STR names',
    edits: [["if (kind === 'image' && !gl.warm(url, value, entry.lastUsed)) { loadFailed(entry); return; }", ''],
      ['const handle = gl.retain(entry.url);', 'gl.warm(entry.url, entry.value, 0); const handle = gl.retain(entry.url);']] },
  { name: 'upload-after-idle-in-frame', file: engine,
    test: 'FX the first critical after textures went idle uploads nothing in a frame',
    edits: [["if (kind === 'image' && !gl.warm(url, value, entry.lastUsed)) { loadFailed(entry); return; }", ''],
      ['const handle = gl.retain(entry.url);', 'gl.warm(entry.url, entry.value, 0); const handle = gl.retain(entry.url);']] },
  { name: 'pinned-ignored', file: glFile,
    test: 'FX a pending or unattached texture in use cannot be evicted by a later upload',
    edits: [['if (!entry.refs && !pinned(name) && (!oldest ||', 'if (!entry.refs && (!oldest ||']] },
  { name: 'evict-keeps-cpu-entry', file: glFile,
    test: 'FX texture bytes evict the least recently used and an evicted texture uploads again',
    edits: [['counts.evicted++; onEvict(oldestKey);', 'counts.evicted++;']] },
  { name: 'removed-entry-keeps-texture', file: engine,
    test: 'FX idle cleanup takes at most five per idle period and honors the deadline',
    edits: [["if (entry.kind === 'image') gl.drop(entry.url);", '']] },
  // MAJOR-3: diagnostics reach the page's observability.
  ...['evict', 'asset-load', 'texture-budget', 'asset-cap', 'missing-asset', 'webgl2'].map(code => ({ name: 'app-fx-diagnose-disconnected-' + code, file: app, via: 'read',
    test: `FX real app forwards ${code} to observability once`,
    edits: [['fx: { diagnose: (code, detail) => globalThis.playerWebObservability?.record(', 'fx: { diagnose: (code, detail) => void (']] })),
  { name: 'evict-not-reported', file: engine,
    test: 'FX real app forwards evict to observability once',
    edits: [["report('evict', active[victim].effectId);", '']] },
  { name: 'webgl2-unavailable-not-reported', file: glFile,
    test: 'FX real app forwards webgl2 to observability once',
    edits: [["if (!enabled) { diagnose('webgl2', 'unavailable'); return; }", 'if (!enabled) return;']] },
  { name: 'diagnostic-dedupe-removed', file: engine,
    test: 'FX a diagnostic is sent once however often it recurs, and the dedupe is bounded',
    edits: [['if (diagnostics.has(key)) return;', '']] },
  { name: 'diagnostic-dedupe-unbounded', file: engine,
    test: 'FX a diagnostic is sent once however often it recurs, and the dedupe is bounded',
    edits: [['if (diagnostics.size === LIMIT.dedupe) diagnostics.delete(diagnostics.values().next().value);', '']] },
  // MAJOR-4: a lost context only pauses.
  { name: 'lost-race-disables-fx', file: glFile,
    test: 'FX a context already lost when the eye resumes only pauses and restored brings FX back',
    edits: [['const paused = gl.isContextLost();', 'const paused = false;']] },
  { name: 'live-shader-failure-only-pauses', file: glFile,
    test: 'FX a real shader failure on a live context still turns FX off',
    edits: [['const paused = gl.isContextLost();', 'const paused = true;']] },
  { name: 'upload-ignores-lost-context', file: glFile,
    test: 'FX a load answered while the context is already lost uploads nothing',
    edits: [['if (!prepare() || gl.isContextLost()) return null;', 'if (!prepare()) return null;']] },
  // MAJOR-5: load-failure cells.
  { name: 'json-failure-not-published', file: engine,
    test: 'FX a STR whose JSON fails leaves after one frame, not at the five second cap, and the rest works',
    edits: [['else entry.retryAfter = now() + LIMIT.idle * 2 ** (attempts - 1);\n      publish(entry);', 'else entry.retryAfter = now() + LIMIT.idle * 2 ** (attempts - 1);']] },
  { name: 'texture-failure-not-marked', file: engine,
    test: 'FX a STR texture that fails retires its effect and the rest works',
    edits: [["      entry.state = 'failed';\n      if (attempts", '      if (attempts']] },
  { name: 'sound-after-texture-check', file: engine,
    test: 'FX an effect whose texture is unknown still schedules its sound',
    edits: [['if (d.wav) sound(d, startTick + num(d.timeBetweenDupli, 200) * n + num(d.delayWav), choice, cellOf);', 'if (d.wav && !data.assets?.[norm(`data/texture/${d.file}`)]) continue;\n            if (d.wav) sound(d, startTick + num(d.timeBetweenDupli, 200) * n + num(d.delayWav), choice, cellOf);']] },
  // MAJOR-6: what reset must restart.
  { name: 'reset-keeps-preloaded', file: engine,
    test: 'FX reopening after many frames preheats again',
    edits: [['lastSweep = null; sweeping = false; preloaded = false;', 'lastSweep = null; sweeping = false;']] },
  { name: 'reset-keeps-sweeping', file: engine,
    test: 'FX closing during an idle sweep lets the next session sweep again',
    edits: [['lastSweep = null; sweeping = false; preloaded = false;', 'lastSweep = null; preloaded = false;']] },
  { name: 'reset-keeps-sweep-clock', file: engine,
    test: 'FX reopening starts the sweep clock over',
    edits: [['lastSweep = null; sweeping = false; preloaded = false;', 'sweeping = false; preloaded = false;']] },
  { name: 'reset-keeps-diagnostics', file: engine,
    test: 'FX a diagnostic can report again after the eye reopens',
    edits: [['events.clear(); hits.clear(); diagnostics.clear();', 'events.clear(); hits.clear();']] },
  // MAJOR-7: caps.
  { name: 'asset-cap-not-reported', file: engine,
    test: 'FX a cache full of referenced assets reports asset-cap and fails only the newcomer',
    edits: [["if (!unused) { report('asset-cap', url); return null; }", 'if (!unused) return null;']] },
  { name: 'instance-texture-cap-removed', file: engine,
    test: 'FX a texture over the instance cap fails that effect and diagnoses once',
    edits: [['if (instance.imageCount >= LIMIT.textures) {', 'if (false) {']] },
  { name: 'layer-cap-removed', file: engine,
    test: 'FX a layer count over the cap fails that effect and diagnoses once',
    edits: [['if (str.layers.length > LIMIT.layers || str.layernum > LIMIT.layers) {', 'if (false) {']] },
  { name: 'duplicate-cap-removed', file: engine,
    test: 'FX duplicate is capped at 999 per descriptor',
    edits: [['const count = Math.min(999, d.duplicate === -1 ? 999 : Math.max(1, num(d.duplicate, 1)));', 'const count = d.duplicate === -1 ? 999 : Math.max(1, num(d.duplicate, 1));']] },
  { name: 'oversize-texture-not-refused', file: glFile,
    test: 'FX a texture larger than the whole budget evicts nothing',
    edits: [["if (bytes > maxBytes) { diagnose('texture-budget', key); return null; }", '']] },
  // MAJOR-8: STR fallbacks.
  { name: 'fallback-not-tried', file: engine,
    test: 'FX a STR that fails moves to its next fallback and only then is removed',
    edits: [['selectStr(instance, instance.choice, instance.candidate + 1);', 'instance.failed = true;']] },
  { name: 'fallback-end-not-removed', file: engine,
    test: 'FX a STR out of fallbacks is removed with one diagnostic',
    edits: [["instance.failed = true; report('missing-str', instance.effectId);", '']] },
  // MINOR-1: isolation.
  { name: 'frame-exception-not-isolated', file: eye,
    test: 'FX a GL exception stops FX, not the eye, and reopening recovers',
    edits: [['try { syncFxMap(fx); fx?.update(t, st.layout.w / ZM, st.layout.h / ZM); fx?.draw(true); fx?.draw(false); } catch (error) { fxFault(fx.fail, error); }', 'syncFxMap(fx); fx?.update(t, st.layout.w / ZM, st.layout.h / ZM); fx?.draw(true); fx?.draw(false);']] },
  { name: 'failed-fx-not-halted', file: engine,
    test: 'FX a GL exception stops FX, not the eye, and reopening recovers',
    edits: [["report('frame-error', error?.message); halted = true; clear();", "report('frame-error', error?.message); clear();"]] },
  { name: 'halted-fx-never-recovers', file: engine,
    test: 'FX a GL exception stops FX, not the eye, and reopening recovers',
    edits: [['wanted = true; halted = false;', 'wanted = true;']] },
  { name: 'timeline-batch-not-isolated', file: '/ops/ro-stack/dashboard/combat-timeline.mjs',
    test: 'FX a cue that throws keeps the rest of its batch',
    edits: [["try { emit(late ? { ...cue, late: true } : cue); } catch (error) { diagnose('combat_cue_failed', 1, { eventId: cue.eventId, kind: cue.kind, message: error?.message }); }", 'emit(late ? { ...cue, late: true } : cue);']] },
  { name: 'retry-only-after-idle', file: engine,
    test: 'FX a load failure retries during continuous combat with backoff and a limit',
    edits: [["if (entry.state === 'failed' && now() >= entry.retryAfter) load(entry);", '']] },
  { name: 'continuous-retry-ignores-backoff', file: engine,
    test: 'FX a load failure retries during continuous combat with backoff and a limit',
    edits: [["if (entry.state === 'failed' && now() >= entry.retryAfter) load(entry);", "if (entry.state === 'failed' && entry.retryAfter !== Infinity) load(entry);"]] },
  { name: 'backoff-does-not-grow', file: engine,
    test: 'FX a load failure retries during continuous combat with backoff and a limit',
    edits: [['LIMIT.idle * 2 ** (attempts - 1)', 'LIMIT.idle']] },
  { name: 'refused-upload-spends-no-attempt', file: engine,
    test: 'FX a refused upload spends its attempts like a failed load',
    edits: [['{ loadFailed(entry); return; }\n        failures.delete(key);', "{ entry.state = 'failed'; return; }\n        failures.delete(key);"]] },
  { name: 'success-keeps-failure-count', file: engine,
    test: 'FX a load that succeeds on retry clears its attempts',
    edits: [['        failures.delete(key);\n', '']] },
  { name: 'cue-exception-not-isolated', file: eye,
    test: 'FX a broken engine in the cue path does not reach the timeline',
    edits: [['try { if (st.opened && visible() && !st.destroyed) fx?.onCue(cue); } catch (error) { fxFault(fx.cueFailed, error); }', 'if (st.opened && visible() && !st.destroyed) fx?.onCue(cue);']] },
  { name: 'str-layer-fields-not-checked', file: engine, typeErrorIsTheBug: true,
    test: 'FX a STR layer without a texture list is refused without a rejection',
    edits: [[' || !str.layers.every(layer => Array.isArray(layer?.texname) && Array.isArray(layer.animations))', '']] },
  // MINOR-2: the sound is not tied to the effect.
  { name: 'sound-tied-to-effect', file: engine,
    test: 'FX audio decode outlives an expired or evicted effect and a failed texture',
    edits: [['validNow = () => alive() && enabled() && era === closes;', 'validNow = () => alive() && enabled() && era === closes && !instance.dead && now() < instance.end;']] },
  // MINOR-3: a closed eye holds no drawing buffer, a never-opened page no context.
  { name: 'context-made-at-mount', file: glFile,
    test: 'FX a page that never opens the eye holds no WebGL2 context',
    edits: [['function contextRestored() { lost = false; onRestored(); }', 'function contextRestored() { lost = false; onRestored(); }\n    ensureContext();']] },
  { name: 'close-keeps-drawing-buffer', file: engine,
    test: "FX close shrinks the layer's drawing buffer and reopening sizes it again",
    edits: [['reset(keepSounds); gl?.shrink(); }', 'reset(keepSounds); }']] },
  { name: 'hidden-keeps-drawing-buffer', file: engine,
    test: "FX hidden shrinks the layer's drawing buffer and reopening sizes it again",
    edits: [['reset(keepSounds); gl?.shrink(); }', 'reset(keepSounds); }']] },
  { name: 'reverse-close-keeps-small-buffer', file: eye,
    test: "FX close shrinks the layer's drawing buffer and reopening sizes it again",
    edits: [["win.dataset.odinEye = 'open'; rowsMoved(); prepare(); syncScene(); schedule();", "win.dataset.odinEye = 'open'; rowsMoved(); syncScene(); schedule();"]] },
  { name: 'context-loss-shrinks-layer', file: engine,
    test: 'FX context loss keeps the layer size for the restored frames',
    edits: [['      gl?.clear();\n    }', '      gl?.clear(); gl?.shrink();\n    }']] },
  // The real app.js is read as text by lib/odin-fx-app-fixture.mjs, so these two mutate fs.readFileSync output.
  { name: 'app-eye-cue-line-deleted', file: app, via: 'read',
    test: 'FX real app cue wiring critical ty10 reaches ef_hit2 once through shared volume and mute',
    edits: [['  odinDamageView?.onCombatCue?.(cue);\n', '']] },
  { name: 'app-play-effect-disconnected', file: app, via: 'read',
    test: 'FX real app cue wiring critical ty10 reaches ef_hit2 once through shared volume and mute',
    edits: [['combatCueSinks?.effectSound.play(wav, tick, valid, cell)', 'void [wav, tick, valid, cell]']] },
  // Second review of #577. The observatory's catalog and the timeline's trace are reached through the real client and ingest.
  ...['odin_fx_asset_load', 'odin_fx_asset_load_exhausted', 'odin_fx_asset_load_timeout', 'odin_fx_context_lost', 'odin_fx_evict', 'odin_fx_frame_error', 'odin_fx_webgl2'].map(metric => ({ name: `catalog-drops-${metric}`, file: observatory,
    test: 'FX every diagnostic the engine can send is accepted by the real server ingest', edits: [[metric === 'odin_fx_webgl2' ? "'odin_fx_undefined_effect', 'odin_fx_webgl2'" : `'${metric}', `, metric === 'odin_fx_webgl2' ? "'odin_fx_undefined_effect'" : '']] })),
  { name: 'catalog-drops-cue-failed', file: observatory, test: 'FX a cue that fails reaches the real server ingest', edits: [["'combat_cue_failed', ", '']] },
  { name: 'catalog-drops-cue-late', file: observatory, test: 'FX a cue dropped as late reaches the real server ingest', edits: [["'combat_cue_late',", '']] },
  { name: 'timeline-catch-leaves-no-trace', file: timelineFile, test: 'FX a cue that fails reaches the real server ingest',
    edits: [["catch (error) { diagnose('combat_cue_failed', 1, { eventId: cue.eventId, kind: cue.kind, message: error?.message }); }", 'catch {}']] },
  { name: 'attack-depends-on-engine', file: timelineFile, test: 'FX page without roOdinFxEngine still opens the eye and plays the attack',
    edits: [['if (cut(cue)) continue;', "if (cut(cue)) continue; if (cue.kind === 'motion' && !globalThis.roOdinFxEngine) continue;"]] },
  { name: 'attack-depends-on-data', file: timelineFile, test: 'FX page without roOdinFxData still opens the eye and plays the attack',
    edits: [['if (cut(cue)) continue;', "if (cut(cue)) continue; if (cue.kind === 'motion' && !globalThis.roOdinFxData) continue;"]] },
  { name: 'attack-sound-depends-on-engine', file: timelineFile, test: 'FX page without roOdinFxEngine still opens the eye and plays the attack',
    edits: [['if (cut(cue)) continue;', "if (cut(cue)) continue; if (cue.kind === 'sound' && !globalThis.roOdinFxEngine) continue;"]] },
  { name: 'attack-depends-on-gl', file: timelineFile, test: 'FX page without roOdinFxGl still opens the eye and plays the attack',
    edits: [['if (cut(cue)) continue;', "if (cut(cue)) continue; if (cue.kind === 'motion' && !globalThis.roOdinFxGl) continue;"]] },
  { name: 'attack-depends-on-preheat', file: timelineFile, test: 'FX a preheat that fails leaves cues, the attack, numbers and sound working',
    edits: [['if (cut(cue)) continue;', "if (cut(cue)) continue; if (cue.kind === 'motion') continue;"]] },
  { name: 'attack-sound-depends-on-str-json', file: timelineFile, test: 'FX a STR whose JSON fails leaves after one frame, not at the five second cap, and the rest works',
    edits: [['if (cut(cue)) continue;', "if (cut(cue)) continue; if (cue.kind === 'sound') continue;"]] },
  { name: 'attack-sound-depends-on-str-texture', file: timelineFile, test: 'FX a STR texture that fails retires its effect and the rest works',
    edits: [['if (cut(cue)) continue;', "if (cut(cue)) continue; if (cue.kind === 'sound') continue;"]] },
  { name: 'sweep-cancels-pending', file: engine, test: 'FX a slow load the idle sweep sees is left to finish', edits: [["entry.refs || entry.state === 'pending' || ", 'entry.refs || ']] },
  { name: 'failure-records-unbounded', file: engine, test: 'FX failure records keep the newest 128 files',
    edits: [['if (!failures.has(entry.key) && failures.size === LIMIT.cache) failures.delete(failures.keys().next().value);', '']] },
  { name: 'failure-records-evict-on-known-file', file: engine, test: 'FX failure records keep the newest 128 files',
    edits: [['if (!failures.has(entry.key) && failures.size === LIMIT.cache)', 'if (failures.size === LIMIT.cache)']] },
  { name: 'layer-cap-off-by-one', file: engine, test: 'FX exactly 64 layers play', edits: [['if (str.layers.length > LIMIT.layers ||', 'if (str.layers.length >= LIMIT.layers ||']] },
  { name: 'layernum-cap-off-by-one', file: engine, test: 'FX exactly 64 layers play', edits: [['|| str.layernum > LIMIT.layers)', '|| str.layernum >= LIMIT.layers)']] },
  { name: 'layer-cap-deleted', file: engine, test: 'FX 65 layers are refused', edits: [['if (str.layers.length > LIMIT.layers || str.layernum > LIMIT.layers) {', 'if (str.layernum > 65) {']] },
  { name: 'layernum-cap-deleted', file: engine, test: 'FX a layernum of 65 is refused', edits: [['|| str.layernum > LIMIT.layers)', ')']] },
  { name: 'load-never-times-out', file: engine, test: 'FX a load past its deadline fails, backs off, retries and then succeeds',
    edits: [["for (const entry of cache.values()) if (entry.state === 'pending' && tick >= entry.deadline) timedOut(entry);", 'void tick;']] },
  { name: 'deadline-off-by-one', file: engine, test: 'FX a load keeps waiting one millisecond before its deadline and stops at it', edits: [['tick >= entry.deadline', 'tick > entry.deadline']] },
  { name: 'deadline-too-early', file: engine, test: 'FX a load keeps waiting one millisecond before its deadline and stops at it', edits: [['tick >= entry.deadline', 'tick >= entry.deadline - 1']] },
  { name: 'timeout-hits-finished-loads', file: engine, test: 'FX a finished load never reaches a deadline', edits: [["if (entry.state === 'pending' && tick >= entry.deadline)", 'if (tick >= entry.deadline)']] },
  { name: 'timeout-leaves-no-trace', file: engine, test: 'FX a load past its deadline fails, backs off, retries and then succeeds', edits: [["report('asset-load-timeout', entry.url); ", '']] },
  { name: 'timeout-does-not-fail', file: engine, test: 'FX a load past its deadline fails, backs off, retries and then succeeds', edits: [["report('asset-load-timeout', entry.url); loadFailed(entry);", "report('asset-load-timeout', entry.url);"]] },
  { name: 'timeout-accepts-late-answer', file: engine, test: 'FX a timed-out request that answers late is discarded', edits: [['entry.attempt++; stopRequest(entry);', 'stopRequest(entry);']] },
  { name: 'answer-ignores-attempt', file: engine, test: 'FX a timed-out request that answers late is discarded', edits: [['!entry.cancelled && attempt === entry.attempt', '!entry.cancelled']] },
  { name: 'answer-ignores-removal', file: engine, test: 'FX a pending load pushed out of a full cache is discarded when it answers', edits: [['!entry.cancelled && attempt === entry.attempt', 'attempt === entry.attempt']] },
  { name: 'timeout-keeps-fetch', file: engine, test: 'FX a timed-out JSON request is aborted', edits: [['entry.attempt++; stopRequest(entry);', 'entry.attempt++;']] },
  { name: 'stop-request-skips-fetch', file: engine, test: 'FX a timed-out JSON request is aborted', edits: [['entry.controller?.abort(); entry.controller = null;', '']] },
  { name: 'stop-request-skips-image', file: engine, test: 'FX a timed-out image request is stopped', edits: [['entry.cancel?.(); entry.cancel = null;', '']] },
  { name: 'retry-keeps-old-deadline', file: engine, test: 'FX a retry gets a deadline of its own', edits: [['entry.deadline = now() + LIMIT.loadDeadline;', 'entry.deadline ||= now() + LIMIT.loadDeadline;']] },
  { name: 'close-does-not-cancel-load', file: engine, test: 'FX closing the eye cancels a load in progress and nothing times out later', edits: [['cache.delete(entry.key); entry.cancelled = true; stopRequest(entry);', 'cache.delete(entry.key); stopRequest(entry);']] },
  { name: 'reporter-not-guarded', file: engine, test: 'FX a reporter that throws cannot stop the eye on a frame fault',
    edits: [["try { diagnose(code, detail); } catch (error) { globalThis.console?.warn?.('Odin FX diagnose failed', code, error); }", 'diagnose(code, detail);']] },
  { name: 'eye-fault-not-guarded', file: eye, test: 'FX a cleanup that throws while FX shuts down keeps the eye running and FX off',
    edits: [["try { report(error); } catch (failure) { root.console?.warn?.('Odin FX fault', failure); }", 'report(error);']] },
  { name: 'halt-after-cleanup', file: engine, test: 'FX a cleanup that throws while FX shuts down keeps the eye running and FX off',
    edits: [["report('frame-error', error?.message); halted = true; clear();", "report('frame-error', error?.message); clear(); halted = true;"]] },
  { name: 'frame-fault-does-not-clear', file: engine, test: 'FX a reporter that throws cannot stop the eye on a frame fault',
    edits: [["report('frame-error', error?.message); halted = true; clear();", "report('frame-error', error?.message); halted = true;"]] },
  { name: 'cue-fault-turns-fx-off', file: eye, test: 'FX one cue that throws loses only that cue: its batch and the next hit play and FX stays on', edits: [['catch (error) { fxFault(fx.cueFailed, error); } },', 'catch (error) { fxFault(fx.fail, error); } },']] },
  { name: 'cue-fault-leaves-no-trace', file: engine, test: 'FX one cue that throws loses only that cue: its batch and the next hit play and FX stays on',
    edits: [["function cueFailed(error) { report('frame-error', error?.message); }", 'function cueFailed() {}']] },
  { name: 'broken-cue-keeps-instance', file: engine, test: 'FX one cue that throws loses only that cue: its batch and the next hit play and FX stays on',
    edits: [['catch (error) { retire(instance); throw error; }', 'catch (error) { throw error; }']] },
  { name: 'broken-cue-keeps-references', file: engine, test: 'FX a cue that fails after taking a texture gives it back',
    edits: [['catch (error) { retire(instance); throw error; }', 'catch (error) { throw error; }']] },
  { name: 'broken-cue-swallowed', file: engine, test: 'FX one cue that throws loses only that cue: its batch and the next hit play and FX stays on',
    edits: [['catch (error) { retire(instance); throw error; }', 'catch { retire(instance); continue; }']] },
  { name: 'every-hit-looks-up', file: engine, test: 'FX hits at two places take one lookup a frame and draw where each lookup would', edits: [['if (held && heldToken && held.map === heldToken.map) {', 'if (false) {']] },
  { name: 'held-x-sign', file: engine, test: 'FX hits at two places take one lookup a frame and draw where each lookup would', edits: [['heldBase.x + (held.x - heldToken.x) * cell', 'heldBase.x - (held.x - heldToken.x) * cell']] },
  { name: 'held-y-sign', file: engine, test: 'FX hits at two places take one lookup a frame and draw where each lookup would', edits: [['heldBase.y - (held.y - heldToken.y) * cell', 'heldBase.y + (held.y - heldToken.y) * cell']] },
  { name: 'held-base-kept-between-frames', file: engine, test: 'FX the one lookup follows the camera', edits: [['      heldToken = heldBase = null;\n', '']] },
  { name: 'held-ignores-map', file: engine, test: 'FX a hit held on another map does not draw on this one', edits: [['if (held && heldToken && held.map === heldToken.map) {', 'if (held && heldToken) {']] },
  ...[['left', 'origin.x >= -margin && ', ''], ['right', 'origin.x <= width + margin && ', ''], ['above', 'origin.y >= -margin && ', ''], ['below', ' && origin.y <= height + margin', '']].map(([side, from, to]) => ({ name: `cull-ignores-${side}`, file: engine, test: `FX an effect far ${side} of the view is skipped and still expires`, edits: [[from, to]] })),
  { name: 'cull-removes-the-effect', file: engine, test: 'FX an effect far left of the view is skipped and still expires', edits: [['if (!origin || !inView(origin)) return;\n      const posX', 'if (!origin || !inView(origin)) { instance.failed = true; return; }\n      const posX']] },
  { name: 'cull-ignores-margin', file: engine, test: 'FX an effect just past the view edge still draws', edits: [['const margin = LIMIT.cullCells * cell;', 'const margin = 0;']] },
  { name: 'lost-leaves-no-trace', file: engine, test: 'FX a context lost while the eye is open leaves one trace', edits: [["reset(); if (wanted) report('context-lost', 'webgl2'); }", 'reset(); }']] },
  { name: 'lost-trace-when-closed', file: engine, test: 'FX a context lost while the eye is closed leaves no trace', edits: [["reset(); if (wanted) report('context-lost', 'webgl2'); }", "reset(); report('context-lost', 'webgl2'); }"]] },
  // R11: the per-frame workload gate (DECISIONS 11/06, simulation replaces local rAF measurement).
  ...[
    ['workload-quad-drawn-twice', glFile, 'gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); counts.draws++;', 'gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); counts.draws++;'],
    ['workload-vertices-sent-twice', glFile, 'if (moved || !stateSent) gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices);', 'gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices); gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices);'],
    ['workload-buffer-reallocated', glFile, 'if (moved || !stateSent) gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices);', 'gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW); gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices);'],
    ['workload-typed-array-in-frame', glFile, 'const { texture, quad, uv, color: rgba, src, dst } = cmd;', 'const { texture, quad, uv, color: rgba, src, dst } = cmd; void new Float32Array(1);'],
    ['workload-texture-created-in-frame', glFile, 'const { texture, quad, uv, color: rgba, src, dst } = cmd;', 'const { texture, quad, uv, color: rgba, src, dst } = cmd; gl.createTexture();'],
    ['workload-clear-twice', glFile, 'gl.viewport(0, 0, canvas.width, canvas.height); gl.clear(gl.COLOR_BUFFER_BIT); dirty = true;', 'gl.viewport(0, 0, canvas.width, canvas.height); gl.clear(gl.COLOR_BUFFER_BIT); gl.clear(gl.COLOR_BUFFER_BIT); dirty = true;'],
    ['workload-layout-read', eye, 'fx?.update(t, st.layout.w / ZM, st.layout.h / ZM);', 'fx?.update(t, log.offsetWidth / ZM, log.offsetHeight / ZM);'],
  ].map(([name, file, from, to]) => ({ name, file, test: 'FX a frame at the cap costs one draw per quad and no creation, upload, allocation or layout read', edits: [[from, to]] })),
  { name: 'workload-closed-eye-keeps-a-frame', file: eye, test: 'FX a closed eye does no frame work and an empty open eye draws nothing',
    edits: [['st.opened = false; st.closeAt = null;', 'st.opened = false; st.closeAt = null; const spin = () => { st.frame = raf(spin); }; spin();']] },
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

// R3 MINOR-9: G211_FX_MUTANT_PART=k/n runs every n-th row from k (every row is in exactly one part), so the table fits the 540 s gate limit.
const [part, parts] = (process.env.G211_FX_MUTANT_PART ?? '0/1').split('/').map(Number);
assert.ok(Number.isInteger(part) && Number.isInteger(parts) && parts >= 1 && part >= 0 && part < parts, 'G211_FX_MUTANT_PART is k/n with 0 <= k < n');

void test('FX all memory mutants die from their targeted public behavior assertion', { timeout: 1200000 }, () => {
  // Targeted controls remain independently attributable even when another matrix case is legitimately red.
  // Do not let an unrelated baseline AssertionError masquerade as a mutation kill.
  const controls = new Map();
  const reports = mutations.filter((_, index) => index % parts === part).map(mutation => {
    if (!controls.has(mutation.test)) controls.set(mutation.test, run(mutation.test, null));
    const control = controls.get(mutation.test);
    const child = run(mutation.test, mutation);
    const applied = child.output.includes('MUTANT_APPLIED ' + mutation.name);
    const forbidden = mutation.typeErrorIsTheBug ? /SyntaxError|ReferenceError|MUTANT_ANCHOR_DRIFT|ETIMEDOUT|timed out|testTimeoutFailure/ : /SyntaxError|ReferenceError|TypeError|MUTANT_ANCHOR_DRIFT|ETIMEDOUT|timed out|testTimeoutFailure/;
    const killed = control.status === 0 && !control.error && control.output.includes(mutation.test) && child.status === 1 && !child.error && !child.signal && applied &&
      (mutation.typeErrorIsTheBug ? /TypeError/ : /AssertionError/).test(child.output) && !forbidden.test(child.output);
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
    assert.ok(killed, `${mutation.name}: not killed by its intended assertion`);
  }
});
