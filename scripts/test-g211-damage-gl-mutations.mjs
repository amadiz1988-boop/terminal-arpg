// G8L-211 Odin Eye Q3 mutation table: every decision of the functions this change added or edited, one "delete it" and one
// "change it" where both exist, each killed from a public entry (the view, the real eye, the real timeline, the app's own mount).
// Mutants are applied in memory (a load hook plus the fs read the page fixtures use); nothing is written into the product tree.
// Two children at a time; a child that does not answer within its own limit is a TIMEOUT for that mutant only.
// Rows of the same files that predate Q3 (the LOG panel's DOM numbers, damageFx's motion) stay in test-g211-damage-mutations.mjs.
import assert from 'node:assert/strict';
import { describe, it, test } from 'node:test';
import { execFile, spawn } from 'node:child_process';
import { freemem } from 'node:os';
import { fileURLToPath } from 'node:url';
import { watchMemory } from './lib/odin-fx-hook-mutants.mjs';

const D = 'ops/ro-stack/dashboard/', GL = 'damage-fx-gl.mjs', FX = 'damage-fx.mjs', VIEW = 'damage-fx-view.mjs', EYE = 'odin-eye.js', EYED = 'odin-eye-damage.js', APP = 'app.js';
const LIMIT_MS = Number(process.env.G211_DAMAGE_GL_MUTANT_TIMEOUT_MS ?? 120000), JOBS = Math.max(1, Math.min(2, Number(process.env.G211_DAMAGE_GL_MUTANT_JOBS ?? 2)));
// suite -> [test file, name pattern]. alloc is the allocation gate's eye-number frame (S-E) and its lint (S-L).
const SUITES = {
  gl: ['test-g211-damage-gl.mjs', null, 'test-g211-damage-gl-r3.mjs'],
  view: ['test-g211-damage-view.mjs'],
  fx: ['test-g211-damage-fx.mjs'],
  eye: ['test-g211-damage-eye.mjs'], // the real eye behind the real view (the R4 last-seen rows)
  alloc: ['test-g211-eye-alloc.mjs', '^(damage view frame with 36 numbers|lint contract)'],
};
const line = text => text + '\n';
const cases = [
  // ---- damage-fx-gl.mjs: texture sizes and the composing canvas ----
  ['gl-pow2-identity', GL, 'gl', 'const powerOfTwo = size => 2 ** Math.ceil(Math.log2(size));', 'const powerOfTwo = size => size;'],
  ['gl-no-factory-crashes', GL, 'gl', ' ?? NO_GL;', ';'],
  ['gl-lost-keeps-numbers', GL, 'gl', 'onLost: () => forget()', 'onLost: () => {}'],
  ['gl-proc-canvas-per-texture', GL, 'gl', 'proc ??= makeCanvas(1, 1);', 'proc = makeCanvas(1, 1); pen = null;'],
  ['gl-blank-always-resizes', GL, 'gl', 'if (proc.width !== w || proc.height !== h) {', 'if (true) {'],
  ['gl-blank-never-wipes', GL, 'gl', '} else pen.clearRect(0, 0, w, h);', '}'],
  ['gl-blank-width-only', GL, 'gl', 'proc.width !== w || proc.height !== h', 'proc.width !== w'],
  ['gl-blank-height-only', GL, 'gl', 'proc.width !== w || proc.height !== h', 'proc.height !== h'],
  ['gl-blank-both-sides', GL, 'gl', 'proc.width !== w || proc.height !== h', 'proc.width !== w && proc.height !== h'],
  ['gl-upload-skipped', GL, 'gl', line('    gl.warm(key, proc, t);'), ''],
  ['gl-upload-not-retained', GL, 'gl', 'texture: gl.retain(key)', 'texture: null'],
  ['gl-msg-not-centred', GL, 'gl', '(w - image.naturalWidth) / 2, (h - image.naturalHeight) / 2', '0, 0'],
  ['gl-msg-not-kept', GL, 'gl', 'shared.set(file, upload(file, 0));', 'upload(file, 0);'],
  // ---- frameOf / prepare (Damage.init) ----
  ['gl-frame-requested-again', GL, 'gl', line('    if (entry) return entry;'), ''],
  ['gl-frame-load-not-ready', GL, 'gl', "entry.state = 'ready'; if (MSG_FILES", 'if (MSG_FILES'],
  ['gl-frame-every-file-a-texture', GL, 'gl', 'if (MSG_FILES.includes(file)) msgTexture(file, image);', 'msgTexture(file, image);'],
  ['gl-frame-no-msg-texture', GL, 'gl', 'if (MSG_FILES.includes(file)) msgTexture(file, image);', ''],
  ['gl-frame-load-not-settled', GL, 'gl', 'msgTexture(file, image); settle(); };', 'msgTexture(file, image); };'],
  ['gl-frame-error-not-failed', GL, 'gl', "entry.state = 'failed'; settle(); };", 'settle(); };'],
  ['gl-frame-error-not-settled', GL, 'gl', "entry.state = 'failed'; settle(); };", "entry.state = 'failed'; };"],
  ['gl-frame-wrong-root', GL, 'gl', 'image.src = `${ROOT}/${file}`;', 'image.src = file;'],
  ['gl-prepare-no-program', GL, 'gl', 'usable = gl.prepare();', 'usable = true;'],
  ['gl-prepare-ignores-unusable', GL, 'gl', 'if (!usable) return; // no WebGL2', '// no WebGL2'],
  ['gl-prepare-unusable-inverted', GL, 'gl', 'if (!usable) return; // no WebGL2', 'if (usable) return; // no WebGL2'],
  ['gl-prepare-no-digits', GL, 'gl', line('    for (let n = 0; n < DIGIT_FILES.length; n++) frameOf(DIGIT_FILES[n]);'), ''],
  ['gl-prepare-no-msg', GL, 'gl', line('    for (let n = 0; n < MSG_FILES.length; n++) frameOf(MSG_FILES[n]);'), ''],
  ['gl-prepare-not-marked', GL, 'gl', line('    prepared = true;'), ''],
  ['gl-msg-file-missing-from-list', GL, 'gl', "const MSG_FILES = Object.freeze(['msg-0.png', 'msg-3.png', 'bluemsg-3.png']);", "const MSG_FILES = Object.freeze(['msg-0.png', 'msg-3.png']);"],
  // ---- digitsTexture / textTexture / command ----
  ['gl-digits-no-padding', GL, 'gl', 'const PADDING = 2;', 'const PADDING = 0;'],
  ['gl-digits-last-height-wins', GL, 'gl', 'h = Math.max(h, image.naturalHeight);', 'h = image.naturalHeight;'],
  ['gl-digits-not-centred-x', GL, 'gl', 'x0 = (cw - w) >> 1', 'x0 = 0'],
  ['gl-digits-not-centred-y', GL, 'gl', 'y0 = (ch - h) >> 1', 'y0 = 0'],
  ['gl-digits-top-aligned', GL, 'gl', 'y0 + ((h - image.naturalHeight) >> 1)', 'y0'],
  ['gl-digits-overlap', GL, 'gl', line('      x += image.naturalWidth + PADDING;'), ''],
  ['gl-text-font-size-fixed', GL, 'gl', 'const font = `800 ${size}px ${FONT}`;', 'const font = `800 13px ${FONT}`;'],
  ['gl-text-not-measured-in-its-font', GL, 'gl', line('    blank(1, 1).font = font;'), line('    blank(1, 1);')],
  ['gl-text-no-margin', GL, 'gl', 'Math.ceil(pen.measureText(text).width) + 2', 'Math.ceil(pen.measureText(text).width)'],
  ['gl-text-height-not-size', GL, 'gl', 'h = powerOfTwo(size), ctx', 'h = powerOfTwo(13), ctx'],
  ['gl-text-black', GL, 'gl', "fillStyle: '#fff'", "fillStyle: '#000'"],
  ['gl-text-no-shadow', GL, 'gl', "shadowColor: '#000', shadowOffsetY: 1, shadowBlur: 1 }", '}'],
  ['gl-text-left-aligned', GL, 'gl', "textAlign: 'center', ", ''],
  ['gl-text-baseline', GL, 'gl', "textBaseline: 'middle', ", ''],
  ['gl-text-not-drawn', GL, 'gl', line('    ctx.fillText(text, w / 2, h / 2);'), ''],
  ['gl-text-off-centre', GL, 'gl', 'ctx.fillText(text, w / 2, h / 2);', 'ctx.fillText(text, 0, 0);'],
  ['gl-command-ignores-scale', GL, 'gl', 'w: sprite.w * k, h: sprite.h * k', 'w: sprite.w, h: sprite.h'],
  ['gl-command-no-offset', GL, 'gl', 'h: sprite.h * k, dx, dy };', 'h: sprite.h * k, dx: 0, dy: 0 };'],
  ['gl-command-untinted', GL, 'gl', 'color: [rgb[0], rgb[1], rgb[2], 1]', 'color: [1, 1, 1, 1]'],
  ['gl-command-additive', GL, 'gl', 'src: SRC_ALPHA, dst: ONE_MINUS_SRC_ALPHA,', 'src: SRC_ALPHA, dst: 2,'],
  ['gl-command-uv-flipped', GL, 'gl', 'const UV = Object.freeze([0, 0, 1, 0, 0, 1, 1, 1]);', 'const UV = Object.freeze([0, 1, 1, 1, 0, 0, 1, 0]);'],
  // ---- loading / decoded / build / settle ----
  ['gl-loading-ignores-backdrop', GL, 'gl', line("    if (look.background && stateOf(look.background.asset) === 'pending') return true;"), ''],
  ['gl-loading-backdrop-inverted', GL, 'gl', "stateOf(look.background.asset) === 'pending'", "stateOf(look.background.asset) !== 'pending'"],
  ['gl-loading-ignores-sprite', GL, 'gl', line("    if (look.sprite) return stateOf(look.sprite) === 'pending';"), ''],
  ['gl-loading-sprite-inverted', GL, 'gl', "return stateOf(look.sprite) === 'pending';", "return stateOf(look.sprite) !== 'pending';"],
  ['gl-loading-digits-of-text', GL, 'gl', 'item.digits && n < effect.text.length', 'n < effect.text.length'],
  ['gl-loading-ignores-digits', GL, 'gl', line("    for (let n = 0; item.digits && n < effect.text.length; n++) if (stateOf(DIGIT_FILES[effect.text[n]]) === 'pending') return true;"), ''],
  ['gl-decoded-always', GL, 'gl', line("    for (let n = 0; n < text.length; n++) if (stateOf(DIGIT_FILES[text[n]]) !== 'ready') return false;"), ''],
  ['gl-build-ignores-unusable', GL, 'gl', 'if (!usable || loading(item)) return;', 'if (loading(item)) return;'],
  ['gl-build-ignores-loading', GL, 'gl', 'if (!usable || loading(item)) return;', 'if (!usable) return;'],
  ['gl-build-no-backdrop', GL, 'gl', line('    if (backdrop) item.backdrop = command(backdrop, behind.color, behind.scale, behind.offset[0], behind.offset[1]);'), ''],
  ['gl-build-backdrop-unscaled', GL, 'gl', 'behind.color, behind.scale, behind.offset[0]', 'behind.color, 1, behind.offset[0]'],
  ['gl-build-backdrop-number-colour', GL, 'gl', 'command(backdrop, behind.color,', 'command(backdrop, look.color,'],
  ['gl-build-backdrop-x-offset', GL, 'gl', 'behind.offset[0], behind.offset[1]);', 'behind.offset[1], behind.offset[1]);'],
  ['gl-build-backdrop-y-offset', GL, 'gl', 'behind.offset[0], behind.offset[1]);', 'behind.offset[0], behind.offset[0]);'],
  ['gl-build-sprite-ignored', GL, 'gl', 'let sprite = look.sprite && shared.get(look.sprite);', 'let sprite = null;'],
  ['gl-build-one-key-for-all', GL, 'gl', 'item.own = {}; //', 'item.own = list; //'],
  ['gl-build-digits-as-text', GL, 'gl', 'sprite = item.digits && decoded(effect.text) ? digitsTexture', 'sprite = false ? digitsTexture'],
  ['gl-build-text-as-digits', GL, 'gl', 'sprite = item.digits && decoded(effect.text) ? digitsTexture', 'sprite = decoded(effect.text) ? digitsTexture'],
  ['gl-build-undecoded-digits', GL, 'gl', 'sprite = item.digits && decoded(effect.text) ? digitsTexture', 'sprite = item.digits ? digitsTexture'],
  ['gl-build-miss-text-small', GL, 'gl', "effect.type === 'miss' || effect.type === 'lucky' ? HALF_TEXT : DIGIT_TEXT", "effect.type === 'lucky' ? HALF_TEXT : DIGIT_TEXT"],
  ['gl-build-lucky-text-small', GL, 'gl', "effect.type === 'miss' || effect.type === 'lucky' ? HALF_TEXT : DIGIT_TEXT", "effect.type === 'miss' ? HALF_TEXT : DIGIT_TEXT"],
  ['gl-build-every-text-large', GL, 'gl', "effect.type === 'miss' || effect.type === 'lucky' ? HALF_TEXT : DIGIT_TEXT", 'HALF_TEXT'],
  ['gl-build-no-number', GL, 'gl', line('    item.number = command(sprite, look.color, 1, 0, 0);'), ''],
  ['gl-build-number-untinted', GL, 'gl', 'item.number = command(sprite, look.color, 1, 0, 0);', 'item.number = command(sprite, [1, 1, 1], 1, 0, 0);'],
  ['gl-settle-rebuilds', GL, 'gl', 'if (!list[n].number) build(list[n]);', 'build(list[n]);'],
  ['gl-settle-nothing', GL, 'gl', 'function settle() { for (let n = 0; n < list.length; n++) if (!list[n].number) build(list[n]); }', 'function settle() {}'],
  ['gl-digits-regex-loose', GL, 'gl', 'const DIGITS = /^\\d+$/;', 'const DIGITS = /\\d/;'],
  // ---- resize / watch / unwatch ----
  ['gl-resize-no-size', GL, 'gl', line('      width = container.clientWidth; height = container.clientHeight;'), ''],
  ['gl-resize-without-canvas', GL, 'gl', line('      if (!canvas) return;'), ''],
  ['gl-resize-dpr-unbounded', GL, 'gl', 'Math.min(2, Math.max(1, view?.devicePixelRatio || 1))', 'Math.max(1, view?.devicePixelRatio || 1)'],
  ['gl-resize-dpr-below-one', GL, 'gl', 'Math.min(2, Math.max(1, view?.devicePixelRatio || 1))', 'Math.min(2, view?.devicePixelRatio || 1)'],
  ['gl-resize-dpr-not-given', GL, 'gl', 'view?.devicePixelRatio || 1))', 'view?.devicePixelRatio))'],
  ['gl-resize-zero-width', GL, 'gl', 'canvas.width = Math.max(1, Math.round(width * dpr));', 'canvas.width = Math.round(width * dpr);'],
  ['gl-resize-zero-height', GL, 'gl', 'canvas.height = Math.max(1, Math.round(height * dpr));', 'canvas.height = Math.round(height * dpr);'],
  ['gl-resize-ignores-dpr', GL, 'gl', 'canvas.width = Math.max(1, Math.round(width * dpr));', 'canvas.width = Math.max(1, Math.round(width));'],
  ['gl-watch-reattaches', GL, 'gl', 'if (canvas && canvas.parentNode !== container) {', 'if (canvas) {'],
  ['gl-watch-without-canvas', GL, 'gl', 'if (canvas && canvas.parentNode !== container) {', 'if (canvas.parentNode !== container) {'],
  ['gl-watch-never-attaches', GL, 'gl', line('      container.append(canvas);'), ''],
  ['gl-watch-no-style', GL, 'gl', line("      canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none';"), ''],
  ['gl-watch-not-hidden-from-readers', GL, 'gl', line("      canvas.setAttribute('aria-hidden', 'true');"), ''],
  ['gl-watch-no-first-size', GL, 'gl', '    resize();\n    stopResize = observeResize', '    stopResize = observeResize'],
  ['gl-watch-not-observed', GL, 'gl', 'stopResize = observeResize(container, resize);', 'stopResize = () => {};'],
  ['gl-unwatch-keeps-observer', GL, 'gl', 'function unwatch() { stopResize?.(); stopResize = null; }', 'function unwatch() { stopResize = null; }'],
  ['gl-unwatch-needs-a-watch', GL, 'gl', 'function unwatch() { stopResize?.(); stopResize', 'function unwatch() { stopResize(); stopResize'],
  ['gl-unwatch-stops-twice', GL, 'gl', 'function unwatch() { stopResize?.(); stopResize = null; }', 'function unwatch() { stopResize?.(); }'],
  // ---- the number's hold (R5 rows below; test-g211-damage-mutations.mjs m02-* point at the same statements) / titles / discard / removeAt / add ----
  ['gl-title-yellow-only', GL, 'gl', "effect.type === 'combo' || effect.type === 'blueCombo';", "effect.type === 'combo';"],
  ['gl-title-blue-only', GL, 'gl', "effect.type === 'combo' || effect.type === 'blueCombo';", "effect.type === 'blueCombo';"],
  ['gl-discard-keeps-texture', GL, 'gl', 'function discard(item) { gl.drop(item.own); }', 'function discard() {}'],
  ['gl-remove-keeps-texture', GL, 'gl', '    discard(list[index]);\n    list.splice(index, 1);', '    list.splice(index, 1);'],
  ['gl-remove-keeps-item', GL, 'gl', '    discard(list[index]);\n    list.splice(index, 1);', '    discard(list[index]);'],
  ['gl-remove-keeps-watch', GL, 'gl', '    list.splice(index, 1);\n    if (!list.length) unwatch();', '    list.splice(index, 1);'],
  // R3 MAJOR-1: removeAt's decision, changed (a title replaced while other numbers live must not stop the layer's watch).
  ['gl-remove-always-unwatches', GL, 'gl', '    list.splice(index, 1);\n    if (!list.length) unwatch();', '    list.splice(index, 1);\n    if (true) unwatch();'],
  ['gl-remove-never-unwatches', GL, 'gl', '    list.splice(index, 1);\n    if (!list.length) unwatch();', '    list.splice(index, 1);\n    if (false) unwatch();'],
  ['gl-remove-unwatches-when-any-left', GL, 'gl', '    list.splice(index, 1);\n    if (!list.length) unwatch();', '    list.splice(index, 1);\n    if (list.length) unwatch();'],
  // R5 (RETRO-r5): one hold per number, made at spawn, handed to track every frame; the R3/R4 anchorOf/frameAnchorOf/held rows went with that code.
  ['gl-spawn-not-placed', GL, 'gl', line("    follow(effect.entity, item.hold); // records the entity's place now, before any frame: a killing blow's entity can be gone by then"), ''],
  ['gl-hold-born-known', GL, 'gl', 'hold: { x: 0, y: 0, map: null, known: false }, own: null', 'hold: { x: 0, y: 0, map: null, known: true }, own: null'],
  ['gl-hold-shared', GL, 'gl', 'hold: { x: 0, y: 0, map: null, known: false }, own: null', 'hold: list[0]?.hold ?? { x: 0, y: 0, map: null, known: false }, own: null'],
  ['gl-frame-fresh-hold', GL, 'gl', 'follow(item.effect.entity, item.hold) : null;', 'follow(item.effect.entity, { x: 0, y: 0, map: null, known: false }) : null;'],
  ['gl-frame-fresh-hold-eye', GL, 'eye', 'follow(item.effect.entity, item.hold) : null;', 'follow(item.effect.entity, { x: 0, y: 0, map: null, known: false }) : null;'],
  ['gl-frame-no-hold', GL, 'eye', 'follow(item.effect.entity, item.hold) : null;', 'follow(item.effect.entity) : null;'],
  ['gl-frame-no-entity', GL, 'gl', 'follow(item.effect.entity, item.hold) : null;', 'follow(undefined, item.hold) : null;'],
  ['gl-follow-ignores-track', GL, 'gl', 'const follow = track ?? projected;', 'const follow = projected;'],
  ['gl-follow-ignores-track-eye', GL, 'eye', 'const follow = track ?? projected;', 'const follow = projected;'],
  ['gl-follow-needs-track', GL, 'gl', 'const follow = track ?? projected;', 'const follow = track;'],
  ['gl-projected-without-offset', GL, 'gl', '    const p = project(entity, ZERO);\n    if (p) {', '    const p = project(entity);\n    if (p) {'],
  ['gl-projected-not-written', GL, 'gl', line('    if (p) { hold.x = p.x; hold.y = p.y; hold.known = true; }'), ''],
  ['gl-projected-always-written', GL, 'gl', 'if (p) { hold.x = p.x;', 'if (true) { hold.x = p.x;'],
  ['gl-projected-skips-x', GL, 'gl', 'hold.x = p.x; hold.y = p.y; hold.known = true; }', 'hold.y = p.y; hold.known = true; }'],
  ['gl-projected-skips-y', GL, 'gl', 'hold.x = p.x; hold.y = p.y; hold.known = true; }', 'hold.x = p.x; hold.known = true; }'],
  ['gl-projected-never-known', GL, 'gl', 'hold.x = p.x; hold.y = p.y; hold.known = true; }', 'hold.x = p.x; hold.y = p.y; }'],
  ['gl-projected-no-answer-hides', GL, 'gl', 'return hold.known ? hold : null;', 'return p ? hold : null;'],
  ['gl-projected-unknown-drawn', GL, 'gl', 'return hold.known ? hold : null;', 'return hold;'],
  ['gl-projected-known-inverted', GL, 'gl', 'return hold.known ? hold : null;', 'return !hold.known ? hold : null;'],
  ['view-scene-without-track', VIEW, 'gl', 'createDamageFxGl({ document, project, track, observeResize, glFactory });', 'createDamageFxGl({ document, project, observeResize, glFactory });'],
  ['view-track-not-offered', VIEW, 'gl', 'project = () => null, track = null, settings', 'project = () => null, settings'],
  ['app-track-unwired', APP, 'gl', ',\n      track: (entity, hold) => odinDamageView?.trackDamage?.(entity, hold) ?? null }) };', ' }) };'],
  ['app-track-is-projection', APP, 'gl', 'track: (entity, hold) => odinDamageView?.trackDamage?.(entity, hold) ?? null }) };', 'track: entity => odinDamageView?.projectDamage(entity, [0, 0, 0]) ?? null }) };'],
  // R5 (review R4-3 N6): the page passes no hold, or a new one per frame (nothing kept): the number snaps back or vanishes once its entity left.
  ['app-track-drops-hold', APP, 'gl', 'track: (entity, hold) => odinDamageView?.trackDamage?.(entity, hold) ?? null }) };', 'track: entity => odinDamageView?.trackDamage?.(entity) ?? null }) };'],
  ['app-track-drops-hold-eye', APP, 'eye', 'track: (entity, hold) => odinDamageView?.trackDamage?.(entity, hold) ?? null }) };', 'track: entity => odinDamageView?.trackDamage?.(entity) ?? null }) };'],
  ['app-track-fresh-hold', APP, 'gl', 'track: (entity, hold) => odinDamageView?.trackDamage?.(entity, hold) ?? null }) };', 'track: entity => odinDamageView?.trackDamage?.(entity, { x: 0, y: 0, map: null, known: false }) ?? null }) };'],
  ['app-track-fresh-hold-eye', APP, 'eye', 'track: (entity, hold) => odinDamageView?.trackDamage?.(entity, hold) ?? null }) };', 'track: entity => odinDamageView?.trackDamage?.(entity, { x: 0, y: 0, map: null, known: false }) ?? null }) };'],
  // ---- odin-eye-damage.js trackDamage (R5): every decision, deleted and changed; killed by the real eye behind the real view (suite eye) ----
  // R5 equivalence removed at the source: `hold === null ||` was redundant (Object.isFrozen(null) is true), so the guard no longer has it (REPORT R5, M70).
  ['eyed-track-hold-guard-deleted', EYED, 'eye', line("      if (typeof hold !== 'object' || Object.isFrozen(hold)) return null; // Object.isFrozen(null) is true: null is no hold either"), ''],
  ['eyed-track-hold-type-unchecked', EYED, 'eye', "if (typeof hold !== 'object' || Object.isFrozen(hold)) return null;", 'if (Object.isFrozen(hold)) return null;'],
  ['eyed-track-hold-type-inverted', EYED, 'eye', "if (typeof hold !== 'object' || Object.isFrozen(hold)) return null;", "if (typeof hold === 'object' || Object.isFrozen(hold)) return null;"],
  ['eyed-track-frozen-written', EYED, 'eye', "if (typeof hold !== 'object' || Object.isFrozen(hold)) return null;", "if (typeof hold !== 'object') return null;"],
  ['eyed-track-frozen-only', EYED, 'eye', "if (typeof hold !== 'object' || Object.isFrozen(hold)) return null;", "if (typeof hold !== 'object' || !Object.isFrozen(hold)) return null;"],
  ['eyed-track-hold-rule-and', EYED, 'eye', "if (typeof hold !== 'object' || Object.isFrozen(hold)) return null;", "if (typeof hold !== 'object' && Object.isFrozen(hold)) return null;"],
  ['eyed-track-no-sync', EYED, 'eye', "      syncSight();\n      const live = safe(source.live), own = positionOf('self'), tracked", "      const live = safe(source.live), own = positionOf('self'), tracked"],
  ['eyed-track-self-null-only', EYED, 'eye', 'tracked = own !== null && own !== undefined;', 'tracked = own !== null;'],
  ['eyed-track-self-undefined-only', EYED, 'eye', 'tracked = own !== null && own !== undefined;', 'tracked = own !== undefined;'],
  ['eyed-track-self-rule-or', EYED, 'eye', 'tracked = own !== null && own !== undefined;', 'tracked = own !== null || own !== undefined;'],
  ['eyed-track-live-unchecked', EYED, 'eye', 'const liveSelf = !!live && (tracked ?', 'const liveSelf = (tracked ?'],
  ['eyed-track-live-never', EYED, 'eye', 'const liveSelf = !!live && (tracked ?', 'const liveSelf = false && (tracked ?'],
  ['eyed-track-self-ignores-own', EYED, 'eye', '(tracked ? readCell(selfCell, own.x, own.y) :', '(false ? readCell(selfCell, own.x, own.y) :'],
  ['eyed-track-self-ignores-live', EYED, 'eye', '(tracked ? readCell(selfCell, own.x, own.y) :', '(true ? readCell(selfCell, own.x, own.y) :'],
  ['eyed-track-self-own-swapped', EYED, 'eye', 'readCell(selfCell, own.x, own.y)', 'readCell(selfCell, own.y, own.x)'],
  ['eyed-track-self-live-swapped', EYED, 'eye', 'readCell(selfCell, live.playerX, live.playerY));', 'readCell(selfCell, live.playerY, live.playerX));'],
  ['eyed-track-id-unfiltered', EYED, 'eye', 'const id = finite(target) ? Number(target) : NaN;', 'const id = Number(target);'],
  ['eyed-track-id-guard-deleted', EYED, 'eye', 'if (id >= 1 && Number.isSafeInteger(id)) {', 'if (true) {'],
  ['eyed-track-id-zero-passes', EYED, 'eye', 'if (id >= 1 && Number.isSafeInteger(id)) {', 'if (id >= 0 && Number.isSafeInteger(id)) {'],
  ['eyed-track-id-one-rejected', EYED, 'eye', 'if (id >= 1 && Number.isSafeInteger(id)) {', 'if (id > 1 && Number.isSafeInteger(id)) {'],
  ['eyed-track-id-unsafe-passes', EYED, 'eye', 'if (id >= 1 && Number.isSafeInteger(id)) {', 'if (id >= 1) {'],
  ['eyed-track-id-rule-or', EYED, 'eye', 'if (id >= 1 && Number.isSafeInteger(id)) {', 'if (id >= 1 || Number.isSafeInteger(id)) {'],
  ['eyed-track-id-rejects-all', EYED, 'eye', 'if (id >= 1 && Number.isSafeInteger(id)) {', 'if (id >= 1 && !Number.isSafeInteger(id)) {'],
  ['eyed-track-sight-without-self', EYED, 'eye', 'const seen = sightSelf && sightEntity(id);', 'const seen = sightEntity(id);'],
  ['eyed-track-sight-ignored', EYED, 'eye', 'const seen = sightSelf && sightEntity(id);', 'const seen = null;'],
  ['eyed-track-seen-not-kept', EYED, 'eye', 'if (seen) keepAt(hold, seen.x, seen.y, sightMapName);', 'if (seen) {}'],
  ['eyed-track-seen-always', EYED, 'eye', 'if (seen) keepAt(hold, seen.x, seen.y, sightMapName);', 'if (true) keepAt(hold, seen.x, seen.y, sightMapName);'],
  ['eyed-track-seen-wrong-map', EYED, 'eye', 'keepAt(hold, seen.x, seen.y, sightMapName);', 'keepAt(hold, seen.x, seen.y, null);'],
  ['eyed-track-live-when-no-self', EYED, 'eye', '        else if (liveSelf) {', '        else if (true) {'],
  ['eyed-track-live-never-asked', EYED, 'eye', '        else if (liveSelf) {', '        else if (false) {'],
  ['eyed-track-cell-not-kept', EYED, 'eye', line('          if (cell) keepAt(hold, cell.x, cell.y, live.map);'), ''],
  ['eyed-track-cell-always', EYED, 'eye', 'if (cell) keepAt(hold, cell.x, cell.y, live.map);', 'if (true) keepAt(hold, cell.x, cell.y, live.map);'],
  ['eyed-track-cell-wrong-map', EYED, 'eye', 'keepAt(hold, cell.x, cell.y, live.map);', 'keepAt(hold, cell.x, cell.y, sightMapName);'],
  ['eyed-track-unknown-drawn', EYED, 'eye', line('      if (hold.known !== true) return null;'), ''],
  ['eyed-track-known-inverted', EYED, 'eye', 'if (hold.known !== true) return null;', 'if (hold.known === true) return null;'],
  ['eyed-track-sight-camera-off', EYED, 'eye', 'if (sightSelf) return hold.map === sightMapName ?', 'if (false) return hold.map === sightMapName ?'],
  ['eyed-track-sight-camera-always', EYED, 'eye', 'if (sightSelf) return hold.map === sightMapName ?', 'if (true) return hold.map === sightMapName ?'],
  ['eyed-track-sight-map-ignored', EYED, 'eye', 'return hold.map === sightMapName ? answerSight(', 'return true ? answerSight('],
  ['eyed-track-sight-x-unscaled', EYED, 'eye', 'answerSight((hold.x - sightX) * SIGHT_X,', 'answerSight((hold.x - sightX),'],
  ['eyed-track-sight-y-unscaled', EYED, 'eye', '(hold.y - sightY) * SIGHT_Y, GROUND, undefined) : null;', '(hold.y - sightY), GROUND, undefined) : null;'],
  ['eyed-track-sight-self-x-ignored', EYED, 'eye', 'answerSight((hold.x - sightX) * SIGHT_X,', 'answerSight((hold.x) * SIGHT_X,'],
  ['eyed-track-sight-self-y-ignored', EYED, 'eye', '(hold.y - sightY) * SIGHT_Y, GROUND, undefined) : null;', '(hold.y) * SIGHT_Y, GROUND, undefined) : null;'],
  ['eyed-track-live-self-unchecked', EYED, 'eye', 'return liveSelf && hold.map === live.map ?', 'return hold.map === live.map ?'],
  ['eyed-track-live-map-ignored', EYED, 'eye', 'return liveSelf && hold.map === live.map ?', 'return liveSelf ?'],
  ['eyed-track-live-rule-or', EYED, 'eye', 'return liveSelf && hold.map === live.map ?', 'return liveSelf || hold.map === live.map ?'],
  ['eyed-track-live-x-camera-ignored', EYED, 'eye', 'answerSight(hold.x - (selfCell.x - camera.lagX), hold.y - (selfCell.y - camera.lagY), GROUND, undefined)', 'answerSight(hold.x - 100, hold.y - (selfCell.y - camera.lagY), GROUND, undefined)'],
  ['eyed-track-live-y-camera-ignored', EYED, 'eye', 'answerSight(hold.x - (selfCell.x - camera.lagX), hold.y - (selfCell.y - camera.lagY), GROUND, undefined)', 'answerSight(hold.x - (selfCell.x - camera.lagX), hold.y - 100, GROUND, undefined)'],
  ['eyed-keep-no-x', EYED, 'eye', '{ hold.x = x; hold.y = y; hold.map = map; hold.known = true; }', '{ hold.y = y; hold.map = map; hold.known = true; }'],
  ['eyed-keep-no-y', EYED, 'eye', '{ hold.x = x; hold.y = y; hold.map = map; hold.known = true; }', '{ hold.x = x; hold.map = map; hold.known = true; }'],
  ['eyed-keep-no-map', EYED, 'eye', '{ hold.x = x; hold.y = y; hold.map = map; hold.known = true; }', '{ hold.x = x; hold.y = y; hold.known = true; }'],
  ['eyed-keep-never-known', EYED, 'eye', '{ hold.x = x; hold.y = y; hold.map = map; hold.known = true; }', '{ hold.x = x; hold.y = y; hold.map = map; }'],
  ['eyed-live-self-ignored', EYED, 'eye', line('      if (finite(me) && id === Number(me)) return selfCell;'), ''],
  ['eyed-live-self-unfinite', EYED, 'eye', 'if (finite(me) && id === Number(me)) return selfCell;', 'if (id === Number(me)) return selfCell;'],
  ['eyed-live-self-any-id', EYED, 'eye', 'if (finite(me) && id === Number(me)) return selfCell;', 'if (finite(me) && id !== Number(me)) return selfCell;'],
  ['eyed-live-self-rule-or', EYED, 'eye', 'if (finite(me) && id === Number(me)) return selfCell;', 'if (finite(me) || id === Number(me)) return selfCell;'],
  ['eyed-live-observed-ignored', EYED, 'eye', 'if (safe(source.observed) === false) return null;\n      const monster', 'const monster'],
  ['eyed-live-observed-inverted', EYED, 'eye', 'if (safe(source.observed) === false) return null;\n      const monster', 'if (safe(source.observed) !== false) return null;\n      const monster'],
  ['eyed-live-monster-ignored', EYED, 'eye', line("      if (monster) return actorInto('monster', monster, id);"), ''],
  ['eyed-live-monster-always', EYED, 'eye', "if (monster) return actorInto('monster', monster, id);", "if (true) return actorInto('monster', monster, id);"],
  ['eyed-live-monster-as-player', EYED, 'eye', "if (monster) return actorInto('monster', monster, id);", "if (monster) return actorInto('player', monster, id);"],
  ['eyed-live-player-ignored', EYED, 'eye', "return player ? actorInto('player', player, id) : null;", 'return null;'],
  ['eyed-live-player-always', EYED, 'eye', "return player ? actorInto('player', player, id) : null;", "return actorInto('player', player, id);"],
  ['eyed-live-player-as-monster', EYED, 'eye', "return player ? actorInto('player', player, id) : null;", "return player ? actorInto('monster', player, id) : null;"],
  ['eye-track-not-exported', EYE, 'gl', '      projectDamage, trackDamage,\n', '      projectDamage,\n'],
  ['gl-add-never-prepares', GL, 'gl', '    prepare(); // a host that', '    // a host that'],
  ['gl-add-titles-pile-up', GL, 'gl', line('    if (isTitle(effect)) for (let n = list.length - 1; n >= 0; n--) if (list[n].effect.entity === effect.entity && isTitle(list[n].effect)) removeAt(n);'), ''],
  ['gl-add-title-clears-every-entity', GL, 'gl', 'if (list[n].effect.entity === effect.entity && isTitle(list[n].effect)) removeAt(n);', 'if (isTitle(list[n].effect)) removeAt(n);'],
  ['gl-add-title-clears-plain-numbers', GL, 'gl', 'if (list[n].effect.entity === effect.entity && isTitle(list[n].effect)) removeAt(n);', 'if (list[n].effect.entity === effect.entity) removeAt(n);'],
  ['gl-add-plain-clears-titles', GL, 'gl', '    if (isTitle(effect)) for (let n = list.length - 1;', '    for (let n = list.length - 1;'],
  ['gl-add-always-watches', GL, 'gl', 'if (!list.length) watch(container);', 'watch(container);'],
  ['gl-add-never-watches', GL, 'gl', line('    if (!list.length) watch(container);'), ''],
  ['gl-add-not-built', GL, 'gl', '    build(item);\n    follow(effect.entity, item.hold);', '    follow(effect.entity, item.hold);'],
  ['gl-add-not-listed', GL, 'gl', line('    list.push(item);'), ''],
  ['gl-add-everything-digits', GL, 'gl', 'digits: DIGITS.test(effect.text),', 'digits: true,'],
  ['gl-add-nothing-digits', GL, 'gl', 'digits: DIGITS.test(effect.text),', 'digits: false,'],
  // Q3 inverse: the two retired rules must not come back.
  ['q3-add-capped-at-36', GL, 'gl', '    prepare(); // a host that', '    while (list.length >= 36) removeAt(0);\n    prepare(); // a host that'],
  ['q3-render-clamps-x', GL, 'gl', 'item.x = anchor.x + position[0] * PX_X;', 'item.x = Math.max(69, Math.min(width - 69, anchor.x + position[0] * PX_X));'],
  ['q3-render-clamps-y', GL, 'gl', 'item.y = anchor.y + position[1] * PX_Y + position[2] * PX_Z;', 'item.y = Math.max(37, Math.min(height - 37, anchor.y + position[1] * PX_Y + position[2] * PX_Z));'],
  ['q3-render-shrinks-to-window', GL, 'view', 'item.shown = place(item.number, item.x, item.y, scale, opacity);', 'item.shown = place(item.number, item.x, item.y, Math.min(scale, width / item.number.w), opacity);'],
  // ---- place / render ----
  ['gl-place-double-size', GL, 'gl', 'const hw = cmd.w * scale / 2, hh = cmd.h * scale / 2,', 'const hw = cmd.w * scale, hh = cmd.h * scale,'],
  ['gl-place-unscaled', GL, 'gl', 'const hw = cmd.w * scale / 2, hh = cmd.h * scale / 2,', 'const hw = cmd.w / 2, hh = cmd.h / 2,'],
  ['gl-place-ignores-offset', GL, 'gl', 'cx = x + cmd.dx, cy = y + cmd.dy,', 'cx = x, cy = y,'],
  ['gl-place-offset-scales', GL, 'gl', 'cx = x + cmd.dx, cy = y + cmd.dy,', 'cx = x + cmd.dx * scale, cy = y + cmd.dy * scale,'],
  ['gl-place-opaque', GL, 'gl', line('    cmd.color[3] = alpha;'), ''],
  ['gl-place-not-drawn', GL, 'gl', 'return gl.draw(cmd);', 'return false;'],
  ['gl-render-empty-not-wiped', GL, 'gl', 'if (!list.length) { gl.wipe(); return; }', 'if (!list.length) return;'],
  ['gl-render-empty-begins', GL, 'gl', 'if (!list.length) { gl.wipe(); return; }', 'if (!list.length) gl.wipe();'],
  ['gl-render-no-begin', GL, 'gl', line('    gl.begin(width, height);'), ''],
  ['gl-render-ignores-time', GL, 'gl', 'damageFxMotion(item.effect, t - item.t, motion);', 'damageFxMotion(item.effect, 0, motion);'],
  ['gl-render-no-motion-call', GL, 'gl', '{ position, scale, opacity, visible } = damageFxMotion(item.effect, t - item.t, motion);', '{ position, scale, opacity, visible } = motion;'],
  ['gl-render-shown-sticks', GL, 'gl', line('      item.shown = false;'), ''],
  ['gl-render-drops-unstarted', GL, 'gl', 'if (!visible && t >= item.t) { discard(item); continue; }', 'if (!visible) { discard(item); continue; }'],
  ['gl-render-expiry-strict', GL, 'gl', 'if (!visible && t >= item.t) {', 'if (!visible && t > item.t) {'],
  ['gl-render-never-expires', GL, 'gl', 'if (!visible && t >= item.t) { discard(item); continue; }', 'if (false) { discard(item); continue; }'],
  ['gl-render-expiry-keeps-texture', GL, 'gl', 'if (!visible && t >= item.t) { discard(item); continue; }', 'if (!visible && t >= item.t) { continue; }'],
  ['gl-render-draws-unstarted', GL, 'gl', 'const anchor = visible && item.number ? follow(item.effect.entity, item.hold) : null;', 'const anchor = item.number ? follow(item.effect.entity, item.hold) : null;'],
  ['gl-render-draws-unbuilt', GL, 'gl', 'const anchor = visible && item.number ? follow(item.effect.entity, item.hold) : null;', 'const anchor = visible ? follow(item.effect.entity, item.hold) : null;'],
  ['gl-render-draws-unanchored', GL, 'gl', line('      if (!anchor) continue;'), ''],
  ['gl-render-no-drift-x', GL, 'gl', 'anchor.x + position[0] * PX_X;', 'anchor.x;'],
  ['gl-render-no-depth', GL, 'gl', 'anchor.y + position[1] * PX_Y + position[2] * PX_Z;', 'anchor.y + position[2] * PX_Z;'],
  ['gl-render-no-height', GL, 'gl', 'anchor.y + position[1] * PX_Y + position[2] * PX_Z;', 'anchor.y + position[1] * PX_Y;'],
  ['gl-render-backdrop-on-top', GL, 'gl', '      if (item.backdrop) place(item.backdrop, item.x, item.y, scale, opacity);\n      item.shown = place(item.number, item.x, item.y, scale, opacity);',
    '      item.shown = place(item.number, item.x, item.y, scale, opacity);\n      if (item.backdrop) place(item.backdrop, item.x, item.y, scale, opacity);'],
  ['gl-render-backdrop-not-drawn', GL, 'gl', line('      if (item.backdrop) place(item.backdrop, item.x, item.y, scale, opacity);'), ''],
  ['gl-render-backdrop-required', GL, 'gl', 'if (item.backdrop) place(item.backdrop,', 'place(item.backdrop,'],
  ['gl-render-backdrop-opaque', GL, 'gl', 'place(item.backdrop, item.x, item.y, scale, opacity);', 'place(item.backdrop, item.x, item.y, scale, 1);'],
  ['gl-render-number-not-drawn', GL, 'gl', 'item.shown = place(item.number, item.x, item.y, scale, opacity);', 'item.shown = true;'],
  ['gl-render-keeps-expired', GL, 'gl', line('    list.length = kept;'), ''],
  ['gl-render-keeps-watch', GL, 'gl', '    list.length = kept;\n    if (!kept) unwatch();', '    list.length = kept;'],
  ['gl-render-unwatches-every-frame', GL, 'gl', 'if (!kept) unwatch();', 'unwatch();'],
  // ---- free (Damage.free) / forget (lost context) / clear (eye closed) ----
  ['gl-free-keeps-textures', GL, 'gl', line('    for (let n = 0; n < list.length; n++) discard(list[n]);'), ''],
  ['gl-free-keeps-numbers', GL, 'gl', '    list.length = 0;\n    unwatch();\n  }\n  // What a lost context', '    unwatch();\n  }\n  // What a lost context'],
  ['gl-free-keeps-watch', GL, 'gl', '    list.length = 0;\n    unwatch();\n  }\n  // What a lost context', '    list.length = 0;\n  }\n  // What a lost context'],
  ['gl-forget-keeps-numbers', GL, 'gl', '    list.length = 0; shared.clear();', '    shared.clear();'],
  ['gl-forget-keeps-msg-frames', GL, 'gl', '    list.length = 0; shared.clear();', '    list.length = 0;'],
  ['gl-forget-keeps-handlers', GL, 'gl', line('    for (const entry of images.values()) entry.image.onload = entry.image.onerror = null;'), ''],
  ['gl-forget-keeps-load-handler', GL, 'gl', 'entry.image.onload = entry.image.onerror = null;', 'entry.image.onerror = null;'],
  ['gl-forget-keeps-error-handler', GL, 'gl', 'entry.image.onload = entry.image.onerror = null;', 'entry.image.onload = null;'],
  ['gl-forget-keeps-files', GL, 'gl', line('    images.clear();'), ''],
  ['gl-forget-stays-prepared', GL, 'gl', line('    prepared = usable = false;'), ''],
  ['gl-forget-keeps-watch', GL, 'gl', '    prepared = usable = false;\n    unwatch();', '    prepared = usable = false;'],
  ['gl-clear-works-every-frame', GL, 'gl', 'if (!prepared) return; // nothing was made', '// nothing was made'],
  ['gl-clear-guard-inverted', GL, 'gl', 'if (!prepared) return; // nothing was made', 'if (prepared) return; // nothing was made'],
  ['gl-clear-keeps-number-textures', GL, 'gl', '    free();\n    for (const file of shared.keys())', '    for (const file of shared.keys())'],
  ['gl-clear-keeps-msg-textures', GL, 'gl', line('    for (const file of shared.keys()) gl.drop(file);'), ''],
  ['gl-clear-keeps-state', GL, 'gl', '    forget();\n    gl.clear(); gl.shrink();', '    gl.clear(); gl.shrink();'],
  ['gl-clear-keeps-program', GL, 'gl', 'gl.clear(); gl.shrink();', 'gl.shrink();'],
  ['gl-clear-keeps-drawing-buffer', GL, 'gl', 'gl.clear(); gl.shrink();', 'gl.clear();'],
  // ---- damage-fx.mjs: the 0-damage critical (G1 review) and the motion shared with the scene ----
  ['fx-miss-flag-ignored', FX, 'gl', "sprite: type === 'miss' || effect.miss === true ? MISS_SPRITE : null,", "sprite: type === 'miss' ? MISS_SPRITE : null,"],
  ['fx-miss-flag-truthy', FX, 'gl', "sprite: type === 'miss' || effect.miss === true ? MISS_SPRITE : null,", "sprite: type === 'miss' || effect.miss ? MISS_SPRITE : null,"],
  ['fx-motion-call-deleted', FX, 'fx', 'return damageFxMotion(effect, elapsedMs, {', 'return (out => out)({'],
  ['fx-motion-own-scratch', FX, 'gl', 'const position = out.position;', 'const position = [0, 0, 0]; out.position = position;'],
  ['fx-motion-keeps-old-drift', FX, 'gl', line('  position[0] = position[1] = 0;'), ''],
  ['fx-motion-no-drift-x', FX, 'gl', 'position[0] = p * 4; position[1] = -p * 4;', 'position[1] = -p * 4;'],
  ['fx-motion-no-drift-y', FX, 'gl', 'position[0] = p * 4; position[1] = -p * 4;', 'position[0] = p * 4;'],
  ['fx-motion-scale-not-written', FX, 'gl', 'out.scale = scale; out.duration = duration;', 'out.duration = duration;'],
  ['fx-motion-duration-not-written', FX, 'gl', 'out.scale = scale; out.duration = duration;', 'out.scale = scale;'],
  ['cue-critical-zero-is-plain-miss', FX, 'gl', "if (!(f?.skl > 0) && (f?.ty === 10 || f?.ty === 13)) type = 'critical';", "if (cue.damage && !(f?.skl > 0) && (f?.ty === 10 || f?.ty === 13)) type = 'critical';"],
  ['cue-critical-line-deleted', FX, 'gl', line("    if (!(f?.skl > 0) && (f?.ty === 10 || f?.ty === 13)) type = 'critical';"), ''],
  ['cue-skill-can-be-critical', FX, 'gl', "if (!(f?.skl > 0) && (f?.ty === 10 || f?.ty === 13)) type = 'critical';", "if (f?.ty === 10 || f?.ty === 13) type = 'critical';"],
  ['cue-critical-only-ty10', FX, 'gl', "(f?.ty === 10 || f?.ty === 13)) type = 'critical';", "(f?.ty === 10)) type = 'critical';"],
  ['cue-critical-only-ty13', FX, 'gl', "(f?.ty === 10 || f?.ty === 13)) type = 'critical';", "(f?.ty === 13)) type = 'critical';"],
  ['cue-plain-skill-is-blue', FX, 'gl', "f?.skl > 0 && cue.blue ? 'blueCombo' : 'damage';", "f?.skl > 0 ? 'blueCombo' : 'damage';"],
  ['cue-blue-without-skill', FX, 'gl', "f?.skl > 0 && cue.blue ? 'blueCombo' : 'damage';", "cue.blue ? 'blueCombo' : 'damage';"],
  ['cue-miss-flag-only-plain', FX, 'gl', "const miss = type === 'miss' || (type === 'critical' && !cue.damage);", "const miss = type === 'miss';"],
  ['cue-miss-flag-any-zero', FX, 'gl', "const miss = type === 'miss' || (type === 'critical' && !cue.damage);", "const miss = type === 'miss' || !cue.damage;"],
  ['cue-miss-flag-every-critical', FX, 'gl', "const miss = type === 'miss' || (type === 'critical' && !cue.damage);", "const miss = type === 'miss' || type === 'critical';"],
  ['cue-miss-flag-not-returned', FX, 'gl', 'return { type, enemy, miss, text:', 'return { type, enemy, text:'],
  // ---- damage-fx-view.mjs: the two destinations ----
  ['view-eye-number-as-element', VIEW, 'gl', "      if (layer === 'eye') { scene.add(effect, cue.t, container); continue; } //", '      //'],
  ['view-log-number-to-scene', VIEW, 'view', "if (layer === 'eye') { scene.add(effect, cue.t, container); continue; }", "if (layer === 'log') { scene.add(effect, cue.t, container); continue; }"],
  ['view-eye-number-at-arrival-time', VIEW, 'gl', 'scene.add(effect, cue.t, container);', 'scene.add(effect, now(), container);'],
  ['view-schedule-ignores-scene', VIEW, 'gl', 'if (scheduled || !(active.length || scene.size())) return;', 'if (scheduled || !active.length) return;'],
  ['view-schedule-ignores-log', VIEW, 'view', 'if (scheduled || !(active.length || scene.size())) return;', 'if (scheduled || !scene.size()) return;'],
  ['view-eye-never-rendered', VIEW, 'gl', 'if (!flags.eye) scene.clear(); else scene.render(t);', 'if (!flags.eye) scene.clear();'],
  ['view-eye-flag-inverted', VIEW, 'gl', 'if (!flags.eye) scene.clear(); else scene.render(t);', 'if (flags.eye) scene.clear(); else scene.render(t);'],
  ['view-closed-eye-only-frees', VIEW, 'gl', 'if (!flags.eye) scene.clear(); else scene.render(t);', 'if (!flags.eye) scene.free(); else scene.render(t);'],
  ['view-log-half-runs-without-log-numbers', VIEW, 'alloc', 'if (!active.length) return; // only the eye', '// only the eye'],
  ['view-log-flag-ignored', VIEW, 'view', 'if (!(flags.log && prefs.damageFloatsEnabled !== false) || !frame.visible) continue;', 'if (!(prefs.damageFloatsEnabled !== false) || !frame.visible) continue;'],
  ['view-log-weight-fixed', VIEW, 'view', 'item.weight = String(prefs.damageFloatWeight ?? 800);', 'item.weight = String(800);'],
  ['view-log-family-not-set', VIEW, 'view', line('    if (item.node.style.fontFamily !== LOG_FAMILY) item.node.style.fontFamily = LOG_FAMILY;'), ''],
  ['view-clear-keeps-eye-numbers', VIEW, 'gl', 'remove(item); scene.free(); }', 'remove(item); }'],
  ['view-clear-releases-everything', VIEW, 'gl', 'remove(item); scene.free(); }', 'remove(item); scene.clear(); }'],
  ['view-size-ignores-eye', VIEW, 'gl', 'size: () => active.length + scene.size(),', 'size: () => active.length,'],
  ['view-prepare-is-nothing', VIEW, 'gl', 'prepareEye: () => scene.prepare()', 'prepareEye: () => {}'],
  ['view-release-is-nothing', VIEW, 'gl', 'releaseEye: () => scene.clear()', 'releaseEye: () => {}'],
  ['view-release-only-frees', VIEW, 'gl', 'releaseEye: () => scene.clear()', 'releaseEye: () => scene.free()'],
  ['view-scene-without-projection', VIEW, 'gl', 'createDamageFxGl({ document, project, track, observeResize, glFactory });', 'createDamageFxGl({ document, project: () => null, track, observeResize, glFactory });'],
  ['view-scene-without-watcher', VIEW, 'gl', 'createDamageFxGl({ document, project, track, observeResize, glFactory });', 'createDamageFxGl({ document, project, track, observeResize: () => () => {}, glFactory });'],
  ['view-scene-without-gl', VIEW, 'gl', 'createDamageFxGl({ document, project, track, observeResize, glFactory });', 'createDamageFxGl({ document, project, track, observeResize, glFactory: null });'],
  ['view-gl-default-ignored', VIEW, 'gl', 'glFactory = globalThis.roOdinFxGl } = {}) {', 'glFactory } = {}) {'],
  // G1 review MINOR 6: the text a LOG number is made with must not stay under its images (mountDamageFxGlyphs, a line older than Q3).
  ['view-log-text-left-under-images', VIEW, 'gl', line("  node.textContent = '';"), ''],
  // ---- odin-eye.js: the open eye announces itself, the closing / hidden / destroyed eye releases ----
  ['eye-open-not-announced', EYE, 'gl', line('      if (st.opened) safe(options.prepareDamage);'), ''],
  ['eye-announces-when-closed', EYE, 'gl', 'if (st.opened) safe(options.prepareDamage);', 'if (!st.opened) safe(options.prepareDamage);'],
  ['eye-announces-always', EYE, 'gl', 'if (st.opened) safe(options.prepareDamage);', 'safe(options.prepareDamage);'],
  ['eye-close-not-released', EYE, 'gl', "      safe(options.releaseDamage); // The numbers' GL state goes with the engine's, before the 0.9 s closing animation.\n", ''],
  ['eye-pause-not-released', EYE, 'gl', '      fx?.clear();\n      safe(options.releaseDamage);\n      postEnd(); restoreTaken();', '      fx?.clear();\n      postEnd(); restoreTaken();'],
  ['eye-finish-not-released', EYE, 'gl', '      fx?.clear();\n      safe(options.releaseDamage);\n      stopFrame();', '      fx?.clear();\n      stopFrame();'],
  // ---- app.js: the page's own wiring ----
  ['app-prepare-unwired', APP, 'gl', line('  prepareDamage: () => combatCueSinks?.damage.prepareEye(),'), ''],
  ['app-release-unwired', APP, 'gl', line('  releaseDamage: () => combatCueSinks?.damage.releaseEye(),'), ''],
  ['app-release-only-clears', APP, 'gl', 'releaseDamage: () => combatCueSinks?.damage.releaseEye(),', 'releaseDamage: () => combatCueSinks?.damage.clear(),'],
  ['app-prepare-releases', APP, 'gl', 'prepareDamage: () => combatCueSinks?.damage.prepareEye(),', 'prepareDamage: () => combatCueSinks?.damage.releaseEye(),'],
];
export const MUTANTS = cases.map(([name, file, suite]) => ({ name, file, suite }));

// The preload also reaches node:test's isolated child, whose external memory is not bounded by V8's heap limit.
const memoryHook = `setInterval(() => { if (process.memoryUsage().rss > 2 * 2 ** 30) { process.stderr.write('MEMHOG\\n'); process.exit(97); } }, 500).unref();`;
function invalidReason({ status, signal, output, timedOut, invalid }) {
  if (invalid) return invalid;
  if (timedOut) return 'TIMEOUT';
  if (status === 97 || /MEMHOG/.test(output)) return 'MEMHOG';
  if (signal) return 'SIGNAL ' + signal;
  if (/SyntaxError|mutation anchor drift|testTimeoutFailure|cancelledByParent|uncaughtException|unhandledRejection|out of memory|ENOMEM|EMFILE|ERR_MODULE_NOT_FOUND/.test(output)) return 'ENVIRONMENT_OR_BROKEN_MUTANT';
  return status === 0 || status === 1 ? '' : 'EXIT ' + status;
}
function run(suite, hook) {
  assert.ok(freemem() >= 4 * 2 ** 30, 'LOW_MEMORY: a batch needs 4 GiB available');
  const [file, pattern, ...more] = SUITES[suite]; // more: further test files of the same suite
  const args = ['--max-old-space-size=1024', '--import', 'data:text/javascript,' + encodeURIComponent(memoryHook + (hook ?? '')), '--test', '--test-timeout=60000',
    ...(pattern ? ['--test-name-pattern=' + pattern] : []), ...[file, ...more].map(name => fileURLToPath(new URL(name, import.meta.url)))];
  return new Promise(resolve => {
    // Owned PID recorded at spawn; its executable/arguments are constructed above, never a gh-runner.
    const child = spawn(process.execPath, args, { windowsHide: true, env: { ...process.env, G211_DAMAGE_EYE_PROBE: '1', NODE_TEST_CONTEXT: undefined, NODE_OPTIONS: '--max-old-space-size=1024' } });
    console.log(`OWNED_CHILD pid=${child.pid} suite=${suite}`);
    let output = '', timedOut = false, invalid = '', stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, error => { if (error && child.exitCode === null) child.kill(); });
      else child.kill('SIGKILL');
    };
    const watch = watchMemory(child, reason => { invalid = reason; stop(); });
    const limit = setTimeout(() => { timedOut = true; stop(); }, LIMIT_MS);
    const collect = chunk => { if (output.length < 4 * 2 ** 20) output += chunk; };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('close', (status, signal) => { clearTimeout(limit); watch.stop(); resolve({ status, signal, output, timedOut, invalid }); });
    child.on('error', error => { clearTimeout(limit); watch.stop(); resolve({ status: null, output: output + String(error), timedOut, invalid: 'SPAWN_ERROR' }); });
  });
}
const hookOf = (name, target, from, to) => `import {registerHooks,syncBuiltinESMExports} from 'node:module';
  import fs from 'node:fs';
  import {resolve} from 'node:path';
  import {fileURLToPath} from 'node:url';
  const target = ${JSON.stringify(target.href)}, from = ${JSON.stringify(from)}, to = ${JSON.stringify(to)};
  const mutate = source => {
    if (source.split(from).length !== 2) throw Error('mutation anchor drift');
    console.log('MUTANT_APPLIED ${name}'); return source.replace(from, () => to);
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

if (process.env.G211_DAMAGE_GL_MUTANTS_LIST === '1') {
  for (const [name, file, suite] of cases) console.log(`${name}\t${file}\t${suite}`);
} else {
  test('runner never counts resource failures, timeouts or abnormal exits as kills', () => {
    const green = { status: 1, output: 'AssertionError', timedOut: false };
    assert.equal(invalidReason(green), '');
    assert.equal(invalidReason({ ...green, invalid: 'LOW_MEMORY' }), 'LOW_MEMORY');
    assert.equal(invalidReason({ ...green, timedOut: true }), 'TIMEOUT');
    assert.equal(invalidReason({ ...green, status: 97 }), 'MEMHOG');
    assert.equal(invalidReason({ ...green, output: 'MEMHOG AssertionError' }), 'MEMHOG');
    assert.equal(invalidReason({ ...green, signal: 'SIGKILL' }), 'SIGNAL SIGKILL');
    assert.equal(invalidReason({ ...green, status: null }), 'EXIT null');
    assert.equal(invalidReason({ ...green, output: 'testTimeoutFailure AssertionError' }), 'ENVIRONMENT_OR_BROKEN_MUTANT');
    assert.equal(invalidReason({ ...green, output: 'SyntaxError' }), 'ENVIRONMENT_OR_BROKEN_MUTANT');
  });
  test('unmutated suites pass before any verdict', { timeout: 4 * LIMIT_MS }, async () => {
    assert.equal(new Set(cases.map(([name]) => name)).size, cases.length, 'mutant names are unique');
    for (const suite of Object.keys(SUITES)) {
      const result = await run(suite, null);
      const { status, output } = result;
      assert.equal(invalidReason(result), '', suite + ': ' + invalidReason(result));
      assert.equal(status, 0, output);
      assert.match(output, /(?:skipped 0|# skipped 0)/);
      console.log('CONTROL_GREEN ' + suite);
    }
  });
  describe('Q3 damage GL mutants', { concurrency: JOBS }, () => {
    // R3 MINOR-9: G211_DAMAGE_GL_MUTANT_PART=k/n runs every n-th row from k (every row is in exactly one part).
    const [part, parts] = (process.env.G211_DAMAGE_GL_MUTANT_PART ?? '0/1').split('/').map(Number);
    assert.ok(Number.isInteger(part) && Number.isInteger(parts) && parts >= 1 && part >= 0 && part < parts, 'G211_DAMAGE_GL_MUTANT_PART is k/n with 0 <= k < n');
    for (const [name, file, suite, from, to] of cases.filter((_, index) => index % parts === part)) {
      it(`${name} is killed by ${suite}`, { timeout: LIMIT_MS + 30000 }, async () => {
        const result = await run(suite, hookOf(name, new URL('../' + D + file, import.meta.url), from, to));
        const { status, output } = result;
        assert.equal(invalidReason(result), '', `INVALID ${name}: ${invalidReason(result)} after limit ${LIMIT_MS} ms`);
        assert.match(output, new RegExp('MUTANT_APPLIED ' + name + '\\b'), 'the mutant was not applied\n' + output.slice(-2000));
        assert.doesNotMatch(output, /SyntaxError|mutation anchor drift|testTimeoutFailure|cancelledByParent/, output.slice(-3000));
        assert.equal(status, 1, 'SURVIVED ' + name + '\n' + output.slice(-3000));
        assert.match(output, /AssertionError|TypeError|ReferenceError/);
        assert.match(output, /(?:skipped 0|# skipped 0)/);
        console.log(`KILLED ${name} exit=1 ${/AssertionError/.test(output) ? 'AssertionError' : /TypeError/.test(output) ? 'TypeError' : 'ReferenceError'}`);
      });
    }
  });
}
