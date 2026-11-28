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
  ['fixed-opacity', 'damage-fx.mjs', 'fx', 'out.opacity = 1 - p;', 'out.opacity = 1;'],
  ['red-is-white', 'damage-fx.mjs', 'fx', 'const RED = [1, 0, 0];', 'const RED = [1, 1, 1];'],
  ['green-is-white', 'damage-fx.mjs', 'fx', 'const GREEN = [0, 1, 0];', 'const GREEN = [1, 1, 1];'],
  ['background-offset', 'damage-fx.mjs', 'fx', 'offset: [0, -6]', 'offset: [0, 0]'],
  ['view-bypasses-effect', 'damage-fx-view.mjs', 'view', 'damageFxInto(item.frame, item.effect, t - item.t)', 'damageFxInto(item.frame, item.effect, 0)'],
  ['view-ignores-cue-time', 'damage-fx-view.mjs', 'view', 't: cue.t, layer', 't: cue.t + 200, layer'],
  ['view-keeps-intermediate-title', 'damage-fx-view.mjs', 'view', 'old.effect.entity === effect.entity', 'false'],
  ['view-unbounded', 'damage-fx-view.mjs', 'view', 'while (active.length >= MAX_NUMBERS)', 'while (false)'],
  ['view-replays-history', 'damage-fx-view.mjs', 'view', '!effect || cue.historical || cue.late', '!effect'],
  ['panel-fit-drops-position', 'damage-fx-view.mjs', 'view', 'left = Math.max(inset + w * scale / 2, Math.min(width - inset - w * scale / 2, left));', ''],
  ['asset-ready-no-render', 'damage-fx-view.mjs', 'view', 'image.onload = glyphLoaded;', 'image.onload = () => {};'],
  ['background-ready-no-render', 'damage-fx-view.mjs', 'view', `    changed();
  };
  bg.onerror`, `  };
  bg.onerror`],
  // Q3: 'eye-no-window-slide' and 'eye-shrinks-to-window' guarded the retired "slide the eye's number inside its window" rule. The eye's
  // numbers are GL quads now (damage-fx-gl.mjs); a clamp or a shrink coming back is killed in test-g211-damage-gl-mutations.mjs.
  ['background-offset-scales', 'damage-fx-view.mjs', 'view', '${background.offset[1] / s}px', '${background.offset[1]}px'],
  ['screen-8px-per-cell', 'damage-fx.mjs', 'fx', 'const PX_PER_CELL = 35;', 'const PX_PER_CELL = 8;'],
  ['camera-flat', 'damage-fx.mjs', 'fx', 'z * CAMERA_UP_Z + y * CAMERA_UP_Y', 'z + y'],
  // R3: the real-browser boxes. "Remove scaling" in each layer that scaled, then each guard that kept it inside.
  ['browser-pref-not-normalized', 'damage-fx-view.mjs', 'browser', '(prefs.damageFloatScale ?? PANEL_DEFAULT_SCALE) / PANEL_DEFAULT_SCALE', '(prefs.damageFloatScale ?? PANEL_DEFAULT_SCALE) / 100'],
  ['browser-no-panel-fit', 'damage-fx-view.mjs', 'browser', 'fitDamageFxPanelInto(out, originX + offset[0] * arc, originY + (offset[1] - PANEL_ORIGIN[1]) * arc, scale, width, height, w, h, pad);', 'out.left = originX + offset[0] * arc; out.top = originY + (offset[1] - PANEL_ORIGIN[1]) * arc; out.scale = scale;'],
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
  ['m01-shows-before-frame', 'damage-fx-view.mjs', 'browser', "'position:absolute;left:0;top:0;visibility:hidden;pointer-events", "'position:absolute;left:0;top:0;pointer-events"],
  // R5: real computed fonts form the key; both preference and FontFaceSet completion invalidate it.
  ['r5-font-loading-no-invalidation', 'damage-fx-view.mjs', 'browser', "document.fonts?.addEventListener('loadingdone', invalidateFontBoxes); watchRoot(); }", ' watchRoot(); }'],
  ['r5-preferences-no-invalidation', 'damage-fx-view.mjs', 'view', 'if (!fontKnown || prefs.damageFloatFont !== fontFace || prefs.damageFloatWeight !== fontWeight) { noteFont(prefs); invalidateFontBoxes(); }', 'if (!fontKnown || prefs.damageFloatFont !== fontFace || prefs.damageFloatWeight !== fontWeight) { noteFont(prefs); }'],
  // The key must follow the node's computed font size: a fixed creation-time size lets text outgrow its fitted position.
  ['r5-cache-key-omits-font', 'damage-fx-view.mjs', 'browser', 'const size = textSizeOf(item);', 'const size = item.track.text.size;'],
  ['r5-resize-skips-text-size', 'damage-fx-view.mjs', 'browser', "for (const item of active) if (item.container === container && item.track.text) sizeBox(item);", ''],
  ['r5-family-not-resolved', 'damage-fx-view.mjs', 'browser', 'entry.family = css || DEFAULT_FAMILY;', 'entry.family = DEFAULT_FAMILY;'],
  // S13 perf: the frame never asks layout. The first two put the reads back; the rest remove one creation-time decision or release.
  ['perf-frame-reads-layer-size', 'damage-fx-view.mjs', 'view', 'damageFxPanelPoseInto(pose, frame, entry.w || 390, entry.h || 320, box?.w ?? 0, box?.h ?? 0, box?.pad ?? 0, prefs);', 'damageFxPanelPoseInto(pose, frame, item.container.clientWidth || 390, item.container.clientHeight || 320, box?.w ?? 0, box?.h ?? 0, box?.pad ?? 0, prefs);'],
  ['perf-frame-reads-glyph-size', 'damage-fx-view.mjs', 'view', 'damageFxPanelPoseInto(pose, frame, entry.w || 390, entry.h || 320, box?.w ?? 0, box?.h ?? 0, box?.pad ?? 0, prefs);', 'damageFxPanelPoseInto(pose, frame, entry.w || 390, entry.h || 320, Math.max(box?.w ?? 0, item.node.offsetWidth || 0), box?.h ?? 0, box?.pad ?? 0, prefs);'],
  ['perf-digit-size-not-computed', 'damage-fx-view.mjs', 'view', 'w += (size?.[0] ?? 0) + track.gap;', 'w += 0;'],
  ['perf-creation-text-size-skipped', 'damage-fx-view.mjs', 'view', 'track.text = { text, size: fontSize };', 'track.text = null;'],
  ['perf-layer-size-read-per-number', 'damage-fx-view.mjs', 'view', 'if (containers.has(container)) return;', ''],
  ['perf-resize-ignored', 'damage-fx-view.mjs', 'view', 'entry.w = container.clientWidth; entry.h = container.clientHeight;', ''],
  ['perf-eye-close-keeps-numbers', 'damage-fx-view.mjs', 'view', 'if (!flags.eye) scene.clear(); else scene.render(t);', 'scene.render(t);'],
  ['perf-layer-cache-not-released', 'damage-fx-view.mjs', 'view', 'if (!shared) releaseContainer(item.container);', ''],
  // R3: size changes nothing announces (inline, class, ancestor variable) reach the view through MutationObserver only.
  ['r3-no-layer-observer', 'damage-fx-view.mjs', 'browser', 'entry.mut = observeMutations(container, LAYER_MUTATIONS, records => onMutations(records, container));', ''],
  ['r3-no-root-observer', 'damage-fx-view.mjs', 'browser', "invalidateFontBoxes); watchRoot(); }", "invalidateFontBoxes); }"],
  ['r3-callback-marks-nothing', 'damage-fx-view.mjs', 'browser', 'item.dirty = true; dirtyQueue.push(item);', ''],
  ['r3-outside-change-marks-none', 'damage-fx-view.mjs', 'view', 'for (const item of active) markDirty(item);', ''],
  ['r3-eye-close-keeps-layer-observer', 'damage-fx-view.mjs', 'view', 'containers.get(container)?.mut?.stop();', ''],
  ['r3-empty-keeps-root-observers', 'damage-fx-view.mjs', 'view', 'for (const watch of rootWatch) watch.stop();', ''],
  ['r3-no-dirty-cap-view', 'damage-fx-view.mjs', 'view', 'while (dirtyHead < dirtyQueue.length && budget > 0) {', 'while (dirtyHead < dirtyQueue.length) {'],
  ['r3-no-dirty-cap-browser', 'damage-fx-view.mjs', 'browser', 'while (dirtyHead < dirtyQueue.length && budget > 0) {', 'while (dirtyHead < dirtyQueue.length) {'],
  ['r3-own-writes-delivered-view', 'damage-fx-view.mjs', 'view', 'if (wrote) containers.forEach(dropOwnWrites);', ''],
  ['r3-own-writes-delivered-browser', 'damage-fx-view.mjs', 'browser', 'if (wrote) containers.forEach(dropOwnWrites);', ''],
  ['r3-no-feature-detect', 'damage-fx-view.mjs', 'view', "if (typeof Observer !== 'function') return null;", ''],
  // R4 M02: the view side of retention, back to hiding once the entity left the live list.
  // Q3: the eye's anchor moved with its numbers to damage-fx-gl.mjs; R5: it is the number's one hold (made at add, handed to track every frame).
  ['m02-view-drops-hold', 'damage-fx-gl.mjs', 'eye', 'follow(item.effect.entity, item.hold) : null;', 'follow(item.effect.entity, { x: 0, y: 0, map: null, known: false }) : null;'],
  ['m02-view-never-records', 'damage-fx-gl.mjs', 'eye', 'hold: { x: 0, y: 0, map: null, known: false }, own: null', 'hold: Object.freeze({ x: 0, y: 0, map: null, known: false }), own: null'],
  ['m02-no-record-at-cue', 'damage-fx-gl.mjs', 'eye', "    follow(effect.entity, item.hold); // records the entity's place now, before any frame: a killing blow's entity can be gone by then", ''],
  ['m02-real-page-wrapper', 'damage-fx-gl.mjs', 'browser', 'follow(item.effect.entity, item.hold) : null;', 'follow(item.effect.entity, { x: 0, y: 0, map: null, known: false }) : null;'],
  // R4 M03: back to the ENEMY class replacing the motion, then each branch of the else-if chain the bit selects.
  ['m03-enemy-replaces-motion', 'damage-fx.mjs', 'fx', "const title = type === 'combo' || type === 'blueCombo';", "const title = !enemy && (type === 'combo' || type === 'blueCombo');"],
  ['m03-enemy-replaces-motion-from-cue', 'damage-fx.mjs', 'view', "cue.blue ? 'blueCombo' : 'damage'", "cue.blue && !enemy ? 'blueCombo' : 'damage'"],
  ['m03-enemy-gets-backdrop', 'damage-fx.mjs', 'fx', 'out.background = enemy ? null : type', 'out.background = type'],
  ['m03-enemy-title-3000', 'damage-fx.mjs', 'fx', "type === 'combo' && !enemy ? TITLE_MS", "type === 'combo' ? TITLE_MS"],
  ['m03-enemy-not-red', 'damage-fx.mjs', 'fx', 'enemy ? RED :', ''],
  ['m03-red-beats-heal', 'damage-fx.mjs', 'fx', "const color = type === 'heal' ? GREEN : enemy ? RED :", "const color = enemy ? RED : type === 'heal' ? GREEN :"],
  ['m03-only-target-is-enemy', 'damage-fx.mjs', 'view', ": cue.entity === f?.s ? f?.sk : null", ": null"],
  ['m03-lucky-is-enemy', 'damage-fx.mjs', 'view', "cue.kind !== 'lucky' && attachedTo === 'pc'", "attachedTo === 'pc'"],
  ['m03-incoming-loses-kind', 'damage-fx-view.mjs', 'wiring', "effect.enemy && (effect.type === 'damage' || effect.type === 'critical') ? 'enemy' : effect.type", 'effect.type'],
  // G1 (msg.spr frames): every decision in the three functions this change touched, one row each (REPORT: function -> decision -> id).
  // m03-blue-on-player-falls-back left with its branch: no number falls back to text for a backdrop any more (g1-fx-blue-no-backdrop,
  // g1-mount-* and the view case "M03 a player hit by a blue skill keeps original digits" hold what it held).
  // damage-fx.mjs constants
  ['g1-critbg-prebaked-file', 'damage-fx.mjs', 'fx', "const CRIT_BG = { asset: 'msg-3.png'", "const CRIT_BG = { asset: 'critical-bg.png'"],
  ['g1-critbg-not-grey', 'damage-fx.mjs', 'fx', 'color: [.66, .66, .66] };', 'color: [1, 1, 1] };'],
  ['g1-bluebg-is-msg', 'damage-fx.mjs', 'fx', "asset: 'bluemsg-3.png'", "asset: 'msg-3.png'"],
  ['g1-miss-wrong-frame', 'damage-fx.mjs', 'fx', "const MISS_SPRITE = 'msg-0.png';", "const MISS_SPRITE = 'msg-1.png';"],
  // damage-fx.mjs damageFx
  ['g1-fx-title-drops-combo', 'damage-fx.mjs', 'fx', "const title = type === 'combo' || type === 'blueCombo';", "const title = type === 'blueCombo';"],
  ['g1-fx-title-drops-blue', 'damage-fx.mjs', 'fx', "const title = type === 'combo' || type === 'blueCombo';", "const title = type === 'combo';"],
  ['g1-fx-miss-drops-miss', 'damage-fx.mjs', 'fx', "const miss = type === 'miss' || type === 'lucky';", "const miss = type === 'lucky';"],
  ['g1-fx-miss-drops-lucky', 'damage-fx.mjs', 'fx', "const miss = type === 'miss' || type === 'lucky';", "const miss = type === 'miss';"],
  ['g1-fx-miss-lasts-1500', 'damage-fx.mjs', 'fx', 'const duration = miss ? MISS_MS : type', 'const duration = type'],
  ['g1-fx-blue-title-3000', 'damage-fx.mjs', 'fx', "type === 'combo' && !enemy ? TITLE_MS", 'title && !enemy ? TITLE_MS'],
  ['g1-fx-no-upper-clamp', 'damage-fx.mjs', 'fx', 'Math.max(0, Math.min(1, elapsedMs / duration))', 'Math.max(0, elapsedMs / duration)'],
  ['g1-fx-no-lower-clamp', 'damage-fx.mjs', 'fx', 'Math.max(0, Math.min(1, elapsedMs / duration))', 'Math.min(1, elapsedMs / duration)'],
  ['g1-fx-title-motion-off', 'damage-fx.mjs', 'fx', '  if (title) {', '  if (false) {'],
  ['g1-fx-miss-motion-off', 'damage-fx.mjs', 'fx', '  } else if (miss) {', '  } else if (false) {'],
  ['g1-fx-heal-motion-off', 'damage-fx.mjs', 'fx', "  } else if (type === 'heal') {", '  } else if (false) {'],
  ['g1-fx-title-size-unbounded', 'damage-fx.mjs', 'fx', 'scale = Math.min(p, .05) * 70;', 'scale = p * 70;'],
  ['g1-fx-heal-no-floor', 'damage-fx.mjs', 'fx', 'scale = Math.max((1 - p * 2) * 3, .8);', 'scale = (1 - p * 2) * 3;'],
  ['g1-fx-heal-rises-at-once', 'damage-fx.mjs', 'fx', '(p < .4 ? 0 : (p - .4) * 5)', '((p - .4) * 5)'],
  ['g1-fx-critical-no-backdrop', 'damage-fx.mjs', 'fx', "type === 'critical' ? CRIT_BG : type === 'blueCombo' ? BLUE_BG : null", "type === 'blueCombo' ? BLUE_BG : null"],
  ['g1-fx-blue-no-backdrop', 'damage-fx.mjs', 'fx', "type === 'critical' ? CRIT_BG : type === 'blueCombo' ? BLUE_BG : null", "type === 'critical' ? CRIT_BG : null"],
  ['g1-fx-visible-before-start', 'damage-fx.mjs', 'fx', 'out.visible = elapsedMs >= 0 && elapsedMs <= duration', 'out.visible = elapsedMs <= duration'],
  ['g1-fx-visible-not-at-start', 'damage-fx.mjs', 'fx', 'out.visible = elapsedMs >= 0 && elapsedMs <= duration', 'out.visible = elapsedMs > 0 && elapsedMs <= duration'],
  ['g1-fx-visible-after-end', 'damage-fx.mjs', 'fx', 'out.visible = elapsedMs >= 0 && elapsedMs <= duration', 'out.visible = elapsedMs >= 0'],
  ['g1-fx-visible-not-at-end', 'damage-fx.mjs', 'fx', 'out.visible = elapsedMs >= 0 && elapsedMs <= duration', 'out.visible = elapsedMs >= 0 && elapsedMs < duration'],
  ['g1-fx-no-title-cut', 'damage-fx.mjs', 'fx', ' && !(title && !final && p > .15)', ''],
  ['g1-fx-cut-any-number', 'damage-fx.mjs', 'fx', '!(title && !final && p > .15)', '!(!final && p > .15)'],
  ['g1-fx-cut-final-title', 'damage-fx.mjs', 'fx', '!(title && !final && p > .15)', '!(title && p > .15)'],
  ['g1-fx-cut-at-015', 'damage-fx.mjs', 'fx', '!(title && !final && p > .15)', '!(title && !final && p >= .15)'],
  ['g1-fx-heal-not-green', 'damage-fx.mjs', 'fx', "const color = type === 'heal' ? GREEN : enemy", 'const color = enemy'],
  ['g1-fx-critical-not-yellow', 'damage-fx.mjs', 'fx', "type === 'critical' || type === 'combo' ? YELLOW", "type === 'combo' ? YELLOW"],
  ['g1-fx-combo-not-yellow', 'damage-fx.mjs', 'fx', "type === 'critical' || type === 'combo' ? YELLOW", "type === 'critical' ? YELLOW"],
  ['g1-fx-background-shared', 'damage-fx.mjs', 'fx', 'out.background = bg ? { ...bg, offset: [...bg.offset], color: [...bg.color] } : null;', 'out.background = bg;'],
  ['g1-fx-miss-no-sprite', 'damage-fx.mjs', 'fx', "out.sprite = type === 'miss' || effect.miss === true ? MISS_SPRITE : null;", 'out.sprite = null;'],
  ['g1-fx-lucky-gets-sprite', 'damage-fx.mjs', 'fx', "out.sprite = type === 'miss' || effect.miss === true ? MISS_SPRITE : null;", "out.sprite = type === 'miss' || type === 'lucky' || effect.miss === true ? MISS_SPRITE : null;"],
  ['g1-fx-every-number-sprite', 'damage-fx.mjs', 'fx', "out.sprite = type === 'miss' || effect.miss === true ? MISS_SPRITE : null;", 'out.sprite = MISS_SPRITE;'],
  // damage-fx-view.mjs mountDamageFxGlyphs (and the frame-name helper it reports a missing frame with)
  ['g1-missing-frame-raw-name', 'damage-fx-view.mjs', 'view', "file.replace(/-(\\d+)\\.png$/, ':$1')", 'file'],
  ['g1-mount-fallback-needs-track', 'damage-fx-view.mjs', 'view', 'if (track) { track.digits = null;', '{ track.digits = null;'],
  ['g1-mount-miss-is-text', 'damage-fx-view.mjs', 'view', 'if (!sprite && !', 'if (!'],
  ['g1-mount-text-is-digits', 'damage-fx-view.mjs', 'view', 'if (!sprite && !', 'if (!sprite && false && !'],
  ['g1-mount-loose-digit-test', 'damage-fx-view.mjs', 'view', '!/^\\d+$/.test(effect.text)', '!/\\d/.test(effect.text)'],
  ['g1-mount-lucky-no-fallback', 'damage-fx-view.mjs', 'view', "    fallback(effect.text, 'msg:4,5', SCALED_TEXT_HEIGHT);", ''],
  ['g1-mount-miss-as-digit-files', 'damage-fx-view.mjs', 'view', 'count = sprite ? 1 : text.length', 'count = text.length'],
  ['g1-mount-miss-file-is-a-digit', 'damage-fx-view.mjs', 'view', 'const file = sprite ?? `number-${text[index]}.png`,', 'const file = `number-${text[index]}.png`,'],
  ['g1-mount-miss-padded', 'damage-fx-view.mjs', 'view', 'const gap = sprite ? 0 : DIGIT_PADDING;', 'const gap = DIGIT_PADDING;'],
  ['g1-mount-digits-unpadded', 'damage-fx-view.mjs', 'view', 'const gap = sprite ? 0 : DIGIT_PADDING;', 'const gap = 0;'],
  ['g1-mount-digits-need-track', 'damage-fx-view.mjs', 'view', 'if (track) { track.digits = Array(count)', '{ track.digits = Array(count)'],
  ['g1-mount-gap-not-tracked', 'damage-fx-view.mjs', 'view', ' track.gap = gap;', ''],
  ['g1-mount-onload-needs-track', 'damage-fx-view.mjs', 'view', 'if (track?.digits) track.digits[this.dataset.index]', 'if (track.digits) track.digits[this.dataset.index]'],
  ['g1-mount-onload-after-fallback', 'damage-fx-view.mjs', 'view', 'if (track?.digits) track.digits[this.dataset.index]', 'if (track) track.digits[this.dataset.index]'],
  ['g1-mount-miss-not-multiplied', 'damage-fx-view.mjs', 'view', "'display:block;mix-blend-mode:multiply'", "'display:block'"],
  ['g1-mount-image-error-ignored', 'damage-fx-view.mjs', 'view', '    image.onerror = glyphFailed;', ''],
  ['b6-mount-handler-per-digit', 'damage-fx-view.mjs', 'view', 'image.onload = glyphLoaded;', 'image.onload = glyphLoaded.bind(image);'],
  ['b6-mount-first-index-only', 'damage-fx-view.mjs', 'view', 'image.dataset.index = index;', 'image.dataset.index = 0;'],
  ['g1-mount-miss-fallback-13px', 'damage-fx-view.mjs', 'view', 'missingFrame(file), sprite ? SCALED_TEXT_HEIGHT : DIGIT_HEIGHT', 'missingFrame(file), DIGIT_HEIGHT'],
  ['g1-mount-digit-fallback-26px', 'damage-fx-view.mjs', 'view', 'missingFrame(file), sprite ? SCALED_TEXT_HEIGHT : DIGIT_HEIGHT', 'missingFrame(file), SCALED_TEXT_HEIGHT'],
  ['g1-mount-backdrop-for-all', 'damage-fx-view.mjs', 'view', '  if (!frame.background) return null;', ''],
  ['g1-mount-backdrop-not-darkened', 'damage-fx-view.mjs', 'view', 'filter:brightness(${frame.background.color[0]});', ''],
  ['g1-mount-backdrop-darkened-twice', 'damage-fx-view.mjs', 'view', 'filter:brightness(${frame.background.color[0]});', 'filter:brightness(${frame.background.color[0]}) brightness(.66);'],
  ['g1-mount-backdrop-fixed-grey', 'damage-fx-view.mjs', 'browser', 'filter:brightness(${frame.background.color[0]});', 'filter:brightness(.44);'],
  ['g1-mount-bg-needs-track', 'damage-fx-view.mjs', 'view', 'if (track) track.bg = [', 'track.bg = ['],
  ['g1-mount-bg-error-ignored', 'damage-fx-view.mjs', 'view', '  bg.onerror = () => fallback(effect.text, missingFrame(frame.background.asset));', ''],
  ['g1-mount-bg-error-says-msg3', 'damage-fx-view.mjs', 'view', 'fallback(effect.text, missingFrame(frame.background.asset))', "fallback(effect.text, 'msg:3')"],
  ['g1-browser-miss-is-text', 'damage-fx-view.mjs', 'browser', 'if (!sprite && !', 'if (!'],
  ['g1-browser-critbg-prebaked-file', 'damage-fx.mjs', 'browser', "const CRIT_BG = { asset: 'msg-3.png'", "const CRIT_BG = { asset: 'critical-bg.png'"],
  // damage-fx-view.mjs sizeBox
  ['g1-size-text-as-digits', 'damage-fx-view.mjs', 'view', '    if (track.text) {', '    if (false) {'],
  ['g1-size-undecoded-digit-required', 'damage-fx-view.mjs', 'view', 'w += (size?.[0] ?? 0) + track.gap;', 'w += size[0] + track.gap;'],
  ['g1-size-undecoded-digit-width-nan', 'damage-fx-view.mjs', 'view', 'w += (size?.[0] ?? 0) + track.gap;', 'w += size?.[0] + track.gap;'],
  ['g1-size-gap-not-added', 'damage-fx-view.mjs', 'view', 'w += (size?.[0] ?? 0) + track.gap;', 'w += (size?.[0] ?? 0);'],
  ['g1-size-last-digit-height', 'damage-fx-view.mjs', 'view', 'h = Math.max(h, size?.[1] ?? 0); }', 'h = size?.[1] ?? 0; }'],
  ['g1-size-undecoded-digit-height-nan', 'damage-fx-view.mjs', 'view', 'h = Math.max(h, size?.[1] ?? 0); }', 'h = Math.max(h, size?.[1]); }'],
  ['g1-size-ignores-backdrop-width', 'damage-fx-view.mjs', 'view', 'box.w = Math.max(w, track.bg?.[0] ?? 0);', 'box.w = w;'],
  ['g1-size-backdrop-width-required', 'damage-fx-view.mjs', 'view', 'box.w = Math.max(w, track.bg?.[0] ?? 0);', 'box.w = Math.max(w, track.bg[0]);'],
  ['g1-size-backdrop-width-nan', 'damage-fx-view.mjs', 'view', 'box.w = Math.max(w, track.bg?.[0] ?? 0);', 'box.w = Math.max(w, track.bg?.[0]);'],
  ['g1-size-ignores-backdrop-height', 'damage-fx-view.mjs', 'view', 'box.h = Math.max(h, track.bg?.[1] ?? 0);', 'box.h = h;'],
  ['g1-size-backdrop-height-required', 'damage-fx-view.mjs', 'view', 'box.h = Math.max(h, track.bg?.[1] ?? 0);', 'box.h = Math.max(h, track.bg[1]);'],
  ['g1-size-backdrop-height-nan', 'damage-fx-view.mjs', 'view', 'box.h = Math.max(h, track.bg?.[1] ?? 0);', 'box.h = Math.max(h, track.bg?.[1]);'],
  ['g1-size-no-backdrop-pad', 'damage-fx-view.mjs', 'view', 'box.pad = background ? Math.abs(background.offset[1]) : 0;', 'box.pad = 0;'],
  ['g1-size-pad-requires-backdrop', 'damage-fx-view.mjs', 'view', 'box.pad = background ? Math.abs(background.offset[1]) : 0;', 'box.pad = Math.abs(background.offset[1]);'],
  ['g1-size-pad-signed', 'damage-fx-view.mjs', 'view', 'box.pad = background ? Math.abs(background.offset[1]) : 0;', 'box.pad = background ? background.offset[1] : 0;'],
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
// R3 MINOR-9: G211_DAMAGE_MUTANTS_PART=k/n runs every n-th row from k, so the table can be run in parts (every row is in exactly one part).
const [part, parts] = (process.env.G211_DAMAGE_MUTANTS_PART ?? '0/1').split('/').map(Number);
assert.ok(Number.isInteger(part) && Number.isInteger(parts) && parts >= 1 && part >= 0 && part < parts, 'G211_DAMAGE_MUTANTS_PART is k/n with 0 <= k < n');
for (const [name, file, suite, from, to] of cases.filter((_, index) => index % parts === part)) {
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
