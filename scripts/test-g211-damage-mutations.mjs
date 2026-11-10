// Numeric regressions must fail through the public page entry or the shared effect/view, never a source-text assertion.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const D = 'ops/ro-stack/dashboard/';
const cases = [
  ['delete-page-call', 'app.js', 'wiring', '    presentCombatCue(next);', ''],
  ['delete-view-call', 'app.js', 'wiring', '  combatCueSinks?.damage.onCue(cue);', ''],
  ['restore-ty10-only', 'damage-fx.mjs', 'wiring', 'f?.ty === 10 || f?.ty === 13', 'f?.ty === 10'],
  ['filter-miss', 'damage-fx.mjs', 'wiring', "    if (!cue.damage) type = 'miss';", '    if (!cue.damage) return null;'],
  ['filter-incoming', 'damage-fx.mjs', 'wiring', "const enemy = cue.kind !== 'lucky' && attachedTo === 'pc';", "const enemy = false; if (attachedTo === 'pc' && cue.damage) return null;"],
  ['drop-lucky', 'combat-timeline.mjs', 'cues', "if (!f.skl && f.ty === 11)", 'if (false)'],
  ['drop-combo', 'combat-timeline.mjs', 'cues', '  cues.push(...numberTitleCues(facts, plan, T0));', ''],
  ['round-each-segment-total', 'combat-timeline.mjs', 'cues', 'f.dmg / f.div * (i + 1)', 'Math.floor(f.dmg / f.div) * (i + 1)'],
  ['restore-nonnegative-lv', 'player-combat-event.mjs', 'cues', '!Number.isSafeInteger(f.lv)', '!nonnegative(f.lv)'],
  ['multihit-100', 'combat-timeline.mjs', 'cues', 'const C_MULTIHIT_DELAY = 200;', 'const C_MULTIHIT_DELAY = 100;'],
  ['left-hand-200', 'combat-timeline.mjs', 'cues', "if (left) hit(left, attackMT + C_MULTIHIT_DELAY * 1.75, 'left', on);", "if (left) hit(left, attackMT + C_MULTIHIT_DELAY, 'left', on);"],
  ['damage-duration', 'damage-fx.mjs', 'fx', 'const DAMAGE_MS = 1500;', 'const DAMAGE_MS = 1000;'],
  ['title-duration', 'damage-fx.mjs', 'fx', 'const TITLE_MS = 3000;', 'const TITLE_MS = 1500;'],
  ['miss-duration', 'damage-fx.mjs', 'fx', 'const MISS_MS = 800;', 'const MISS_MS = 1500;'],
  ['arc-height', 'damage-fx.mjs', 'fx', '(.5 + p * 1.5)) * 5', '(.5 + p * 1.5)) * 2'],
  ['fixed-size', 'damage-fx.mjs', 'fx', 'scale = (1 - p) * 4;', 'scale = 4;'],
  ['fixed-opacity', 'damage-fx.mjs', 'fx', 'opacity: 1 - p', 'opacity: 1'],
  ['red-is-white', 'damage-fx.mjs', 'fx', 'const RED = [1, 0, 0];', 'const RED = [1, 1, 1];'],
  ['green-is-white', 'damage-fx.mjs', 'fx', 'const GREEN = [0, 1, 0];', 'const GREEN = [1, 1, 1];'],
  ['background-offset', 'damage-fx.mjs', 'fx', 'offset: [0, -6]', 'offset: [0, 0]'],
  ['view-bypasses-effect', 'damage-fx-view.mjs', 'view', 'damageFx(item.effect, t - item.t)', 'damageFx(item.effect, 0)'],
  ['view-ignores-cue-time', 'damage-fx-view.mjs', 'view', 't: cue.t, layer', 't: cue.t + 200, layer'],
  ['view-keeps-intermediate-title', 'damage-fx-view.mjs', 'view', 'old.effect.entity === effect.entity', 'false'],
  ['view-unbounded', 'damage-fx-view.mjs', 'view', 'while (active.length >= MAX_NUMBERS)', 'while (false)'],
  ['view-replays-history', 'damage-fx-view.mjs', 'view', '!effect || cue.historical || cue.late', '!effect'],
  ['panel-fit-drops-position', 'damage-fx-view.mjs', 'view', 'left = Math.max(inset + w * scale / 2, Math.min(width - inset - w * scale / 2, left));', ''],
  ['asset-ready-no-render', 'damage-fx-view.mjs', 'view', 'image.onload = () => { if (track?.digits) track.digits[index] = [image.naturalWidth, image.naturalHeight]; changed(); };', 'image.onload = () => {};'],
  ['background-ready-no-render', 'damage-fx-view.mjs', 'view', `    changed();
  };
  bg.onerror`, `  };
  bg.onerror`],
  ['eye-no-window-slide', 'damage-fx-view.mjs', 'view', 'if (width) ({ left, top }', 'if (false) ({ left, top }'],
  ['eye-shrinks-to-window', 'damage-fx-view.mjs', 'view', 'entry.pose = { left, top, scale: frame.scale, opacity: frame.opacity };', 'entry.pose = { left, top, scale: fitDamageFxPanel(left, top, frame.scale, width, height, box.w, box.h, box.pad).scale, opacity: frame.opacity };'],
  ['background-offset-scales', 'damage-fx-view.mjs', 'view', '${background.offset[1] / s}px', '${background.offset[1]}px'],
  ['screen-8px-per-cell', 'damage-fx.mjs', 'fx', 'const PX_PER_CELL = 35;', 'const PX_PER_CELL = 8;'],
  ['camera-flat', 'damage-fx.mjs', 'fx', 'z * CAMERA_UP_Z + y * CAMERA_UP_Y', 'z + y'],
  // R3: the real-browser boxes. "Remove scaling" in each layer that scaled, then each guard that kept it inside.
  ['browser-pref-not-normalized', 'damage-fx-view.mjs', 'browser', '(prefs.damageFloatScale ?? PANEL_DEFAULT_SCALE) / PANEL_DEFAULT_SCALE', '(prefs.damageFloatScale ?? PANEL_DEFAULT_SCALE) / 100'],
  ['browser-no-panel-fit', 'damage-fx-view.mjs', 'browser', 'return { ...fitDamageFxPanel(originX + x * arc, originY + (y - PANEL_ORIGIN[1]) * arc, scale, width, height, w, h, pad),', 'return { left: originX + x * arc, top: originY + (y - PANEL_ORIGIN[1]) * arc, scale,'],
  ['browser-no-size-clamp', 'damage-fx-view.mjs', 'browser', 'scale = Math.min(scale, w ? roomX / w : scale, h ? roomY / h : scale);', ''],
  ['browser-no-effect-scale', 'damage-fx-view.mjs', 'browser', 'const scale = frame.scale * (prefs', 'const scale = 4 * (prefs'],
  ['browser-no-reopen-layout', 'app.js', 'browser', "new ResizeObserver(() => layoutDamageFloatPreview()).observe($('#damageFloatPreview'));", ''],
  ['browser-background-unscaled-size', 'damage-fx-view.mjs', 'browser', 'bg.style.width = `${bg.naturalWidth * frame.background.scale}px`;', 'bg.style.width = `${bg.naturalWidth}px`;'],
  ['browser-digit-padding', 'damage-fx-view.mjs', 'browser', 'const DIGIT_PADDING = 2;', 'const DIGIT_PADDING = 0;'],
  // R4 M01: back to drawing every number synchronously from onCue.
  ['m01-sync-render-fake', 'damage-fx-view.mjs', 'view', '    schedule(); // Damage.js:480-491', '    render(now()); schedule(); // Damage.js:480-491'],
  ['m01-sync-render-real-page', 'damage-fx-view.mjs', 'browser', '    schedule(); // Damage.js:480-491', '    render(now()); schedule(); // Damage.js:480-491'],
  ['m01-load-draws-now', 'damage-fx-view.mjs', 'view', '() => { sizeBox(item); schedule(); }', '() => { sizeBox(item); render(now()); schedule(); }'],
  ['m01-load-keeps-stale-box', 'damage-fx-view.mjs', 'view', '() => { sizeBox(item); schedule(); }', '() => { schedule(); }'],
  ['m01-font-keeps-stale-box', 'damage-fx-view.mjs', 'view', 'if (item.track.text) sizeBox(item);', ''],
  ['m01-shows-before-frame', 'damage-fx-view.mjs', 'browser', "'position:absolute;visibility:hidden;pointer-events", "'position:absolute;pointer-events"],
  // R5: real computed fonts form the key; both preference and FontFaceSet completion invalidate it.
  ['r5-font-loading-no-invalidation', 'damage-fx-view.mjs', 'browser', "document.fonts?.addEventListener('loadingdone', invalidateFontBoxes); watchRoot(); }", ' watchRoot(); }'],
  ['r5-preferences-no-invalidation', 'damage-fx-view.mjs', 'view', 'if (fontNow !== font) { font = fontNow; invalidateFontBoxes(); }', 'if (fontNow !== font) { font = fontNow; }'],
  // The key must follow the node's computed font size: a fixed creation-time size lets text outgrow its fitted position.
  ['r5-cache-key-omits-font', 'damage-fx-view.mjs', 'browser', 'const size = textSizeOf(item);', 'const size = item.track.text.size;'],
  ['r5-resize-skips-text-size', 'damage-fx-view.mjs', 'browser', "for (const item of active) if (item.container === container && item.track.text) sizeBox(item);", ''],
  ['r5-family-not-resolved', 'damage-fx-view.mjs', 'browser', 'entry.family = css || EYE_FAMILY;', 'entry.family = EYE_FAMILY;'],
  // S13 perf: the frame never asks layout. The first two put the reads back; the rest remove one creation-time decision or release.
  ['perf-frame-reads-layer-size', 'damage-fx-view.mjs', 'view', 'const { w: width, h: height } = containers.get(item.container), box = item.box;', 'const { w: width, h: height } = { w: item.container.clientWidth, h: item.container.clientHeight }, box = item.box;'],
  ['perf-frame-reads-glyph-size', 'damage-fx-view.mjs', 'view', 'const { w: width, h: height } = containers.get(item.container), box = item.box;', 'const { w: width, h: height } = containers.get(item.container), box = { ...item.box, w: Math.max(item.box.w, item.node.offsetWidth || 0) };'],
  ['perf-digit-size-not-computed', 'damage-fx-view.mjs', 'view', 'w += (size?.[0] ?? 0) + DIGIT_PADDING;', 'w += 0;'],
  ['perf-creation-text-size-skipped', 'damage-fx-view.mjs', 'view', 'track.text = { text, size: fontSize };', 'track.text = null;'],
  ['perf-layer-size-read-per-number', 'damage-fx-view.mjs', 'view', 'if (containers.has(container)) return;', ''],
  ['perf-resize-ignored', 'damage-fx-view.mjs', 'view', 'entry.w = container.clientWidth; entry.h = container.clientHeight;', ''],
  ['perf-eye-close-keeps-numbers', 'damage-fx-view.mjs', 'view', "if (!flags.eye) for (const item of active.slice()) if (item.layer === 'eye') remove(item);", ''],
  ['perf-layer-cache-not-released', 'damage-fx-view.mjs', 'view', 'if (!active.some(other => other.container === item.container)) releaseContainer(item.container);', ''],
  // R3: size changes nothing announces (inline, class, ancestor variable) reach the view through MutationObserver only.
  ['r3-no-layer-observer', 'damage-fx-view.mjs', 'browser', 'entry.mut = observeMutations(container, LAYER_MUTATIONS, records => onMutations(records, container));', ''],
  ['r3-no-root-observer', 'damage-fx-view.mjs', 'browser', "invalidateFontBoxes); watchRoot(); }", "invalidateFontBoxes); }"],
  ['r3-callback-marks-nothing', 'damage-fx-view.mjs', 'browser', 'item.dirty = true; dirtyQueue.push(item);', ''],
  ['r3-outside-change-marks-none', 'damage-fx-view.mjs', 'view', 'for (const item of active) markDirty(item);', ''],
  ['r3-eye-close-keeps-layer-observer', 'damage-fx-view.mjs', 'view', 'containers.get(container)?.mut?.stop();', ''],
  ['r3-empty-keeps-root-observers', 'damage-fx-view.mjs', 'view', 'for (const watch of rootWatch) watch.stop();', ''],
  ['r3-no-dirty-cap-view', 'damage-fx-view.mjs', 'view', 'while (dirtyHead < dirtyQueue.length && budget > 0) {', 'while (dirtyHead < dirtyQueue.length) {'],
  ['r3-no-dirty-cap-browser', 'damage-fx-view.mjs', 'browser', 'while (dirtyHead < dirtyQueue.length && budget > 0) {', 'while (dirtyHead < dirtyQueue.length) {'],
  ['r3-own-writes-delivered-view', 'damage-fx-view.mjs', 'view', 'if (live.length) containers.forEach(dropOwnWrites);', ''],
  ['r3-own-writes-delivered-browser', 'damage-fx-view.mjs', 'browser', 'if (live.length) containers.forEach(dropOwnWrites);', ''],
  ['r3-no-feature-detect', 'damage-fx-view.mjs', 'view', "if (typeof Observer !== 'function') return null;", ''],
  // R4 M02: the view side of retention, back to hiding once the entity left the live list.
  ['m02-view-drops-hold', 'damage-fx-view.mjs', 'eye', '?? (item.held ? project(item.held, [0, 0, 0]) : null)', ''],
  ['m02-view-never-records', 'damage-fx-view.mjs', 'eye', 'if (anchor?.held) item.held = anchor.held;', ''],
  ['m02-no-record-at-cue', 'damage-fx-view.mjs', 'eye', "if (layer === 'eye') anchorOf(item);", ''],
  ['m02-real-page-wrapper', 'damage-fx-view.mjs', 'browser', '?? (item.held ? project(item.held, [0, 0, 0]) : null)', ''],
  // R4 M03: back to the ENEMY class replacing the motion, then each branch of the else-if chain the bit selects.
  ['m03-enemy-replaces-motion', 'damage-fx.mjs', 'fx', "const title = type === 'combo' || type === 'blueCombo';", "const title = !enemy && (type === 'combo' || type === 'blueCombo');"],
  ['m03-enemy-replaces-motion-from-cue', 'damage-fx.mjs', 'view', "cue.blue ? 'blueCombo' : 'damage'", "cue.blue && !enemy ? 'blueCombo' : 'damage'"],
  ['m03-enemy-gets-backdrop', 'damage-fx.mjs', 'fx', 'const bg = enemy ? null : type', 'const bg = type'],
  ['m03-enemy-title-3000', 'damage-fx.mjs', 'fx', "type === 'combo' && !enemy ? TITLE_MS", "type === 'combo' ? TITLE_MS"],
  ['m03-enemy-not-red', 'damage-fx.mjs', 'fx', 'enemy ? [...RED] :', ''],
  ['m03-red-beats-heal', 'damage-fx.mjs', 'fx', "color: type === 'heal' ? [...GREEN] : enemy ? [...RED] :", "color: enemy ? [...RED] : type === 'heal' ? [...GREEN] :"],
  ['m03-only-target-is-enemy', 'damage-fx.mjs', 'view', ": cue.entity === f?.s ? f?.sk : null", ": null"],
  ['m03-lucky-is-enemy', 'damage-fx.mjs', 'view', "cue.kind !== 'lucky' && attachedTo === 'pc'", "attachedTo === 'pc'"],
  ['m03-blue-on-player-falls-back', 'damage-fx-view.mjs', 'view', "effect.type === 'blueCombo' && frame.background", "effect.type === 'blueCombo'"],
  ['m03-incoming-loses-kind', 'damage-fx-view.mjs', 'wiring', "effect.enemy && (effect.type === 'damage' || effect.type === 'critical') ? 'enemy' : effect.type", 'effect.type'],
];
const files = { fx: 'test-g211-damage-fx.mjs', cues: 'test-g211-damage-cues.mjs', view: 'test-g211-damage-view.mjs', eye: 'test-g211-damage-eye.mjs', wiring: 'test-g211-odin-audio-w4-wiring.mjs', browser: 'test-g211-damage-bounds-browser.mjs' };
test('unmutated numeric suites pass before mutation verdicts', { timeout: 150000 }, () => {
  for (const [suite, file] of Object.entries(files)) {
    const child = spawnSync(process.execPath, ['--max-old-space-size=1024', '--test', '--test-timeout=60000',
      ...(suite === 'wiring' ? ['--test-name-pattern=^S13'] : []), fileURLToPath(new URL(file, import.meta.url))],
    { encoding: 'utf8', windowsHide: true, timeout: 90000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, G211_DAMAGE_EYE_PROBE: '1', NODE_TEST_CONTEXT: undefined } });
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, output); assert.equal(child.status, 0, output);
    assert.match(output, /(?:skipped 0|# skipped 0)/);
    console.log('CONTROL_GREEN ' + suite);
  }
});
for (const [name, file, suite, from, to] of cases) {
  test(name + ' is killed by ' + suite, { timeout: 60000 }, () => {
    const target = new URL('../' + D + file, import.meta.url);
    const hook = `import {registerHooks,syncBuiltinESMExports} from 'node:module';
      import fs from 'node:fs';
      import {resolve} from 'node:path';
      import {fileURLToPath} from 'node:url';
      const target = ${JSON.stringify(target.href)}, from = ${JSON.stringify(from)}, to = ${JSON.stringify(to)};
      const mutate = source => {
        if (source.split(from).length !== 2) throw Error('mutation anchor drift');
        console.log('MUTANT_APPLIED ${name}'); return source.replace(from, to);
      };
      registerHooks({load(url, context, next) {
        const loaded = next(url, context);
        return url === target ? {...loaded, source: mutate(String(loaded.source))} : loaded;
      }});
      const read = fs.readFileSync;
      fs.readFileSync = function(file, ...args) {
        const value = read.call(this, file, ...args);
        const path = file instanceof URL ? fileURLToPath(file) : String(file);
        return resolve(path).toLowerCase() === fileURLToPath(target).toLowerCase() && typeof value === 'string' ? mutate(value) : value;
      }; syncBuiltinESMExports();`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=1024', '--import', 'data:text/javascript,' + encodeURIComponent(hook),
      '--test', '--test-timeout=40000', ...(suite === 'wiring' ? ['--test-name-pattern=^S13'] : []),
      fileURLToPath(new URL(files[suite], import.meta.url))],
    { encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, G211_DAMAGE_EYE_PROBE: '1', NODE_TEST_CONTEXT: undefined } });
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, output);
    assert.match(output, new RegExp('MUTANT_APPLIED ' + name));
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|mutation anchor drift|testTimeoutFailure|cancelledByParent/);
    assert.equal(child.status, 1, 'mutant survived\n' + output);
    assert.match(output, /AssertionError/);
    assert.match(output, /(?:skipped 0|# skipped 0)/);
    console.log('KILLED ' + name + ' exit=1 AssertionError');
    if (name.startsWith('r5-') || name === 'm01-shows-before-frame') console.log(output);
  });
}
