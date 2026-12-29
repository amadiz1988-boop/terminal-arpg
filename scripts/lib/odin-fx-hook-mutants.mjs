// M36 table for FX-HOOK: every decision of the functions it changed, one line deleted or one condition changed, in memory through Node's module loader. Run by scripts/test-g211-fx-hook-browser.mjs.
// A mutant runs its recorded killer (odin-fx-hook-killers.json) and, if that does not kill it, every "FX hook" case of scripts/test-g211-fx-eye.mjs, which all enter through eye.effect/eye.stop/open/close. At most two at a time; a mutant out of time is recorded and the next one runs.
// node scripts/lib/odin-fx-hook-mutants.mjs --write-killers <log...> records the killers a full run printed.
// node scripts/lib/odin-fx-hook-mutants.mjs --self-test proves the watchdog on real children; it allocates 3 GB, so it only runs by hand with 6 GB available.
import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { freemem, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RECORD_HOOK } from './mutation-scope.mjs';

const E = '/ops/ro-stack/dashboard/archive/self-written/odin-fx-engine.mjs', G = '/ops/ro-stack/dashboard/odin-fx-gl.mjs', Y = '/ops/ro-stack/dashboard/odin-eye.js', D = '/ops/ro-stack/dashboard/odin-eye-damage.js';
const root = fileURLToPath(new URL('../../', import.meta.url));

// What the table's verdict depends on: the mutated files, the cases and fixture they load (the control checks this list against what it really loaded), the table itself and the dependency lock.
export const HOOK_INPUTS = [
  'package-lock.json',
  ...['combat-act-data.generated.mjs', 'combat-act-profile.mjs', 'combat-audio.mjs', 'combat-sound-tables.mjs', 'combat-timeline.mjs', 'command-outcome.mjs', 'damage-fx-gl.mjs', 'damage-fx-view.mjs', 'damage-fx.mjs', 'effect-table.generated.mjs', 'app.js', 'odin-entities.js', 'reason-text.generated.mjs', 'odin-eye-damage.js', 'odin-eye-post.js', 'odin-eye-text.js', 'odin-eye.js',
    'odin-fx-data.generated.js', 'archive/self-written/odin-fx-engine.mjs', 'odin-fx-gl.mjs', 'archive/self-written/odin-ground.js', 'odin-rbl-adapter.mjs', 'player-combat-event.mjs', 'rift-viewer/rift-core.js',
    ...['excerpts.js', 'Renderer/Entity/EntityAction.js', 'Renderer/Entity/EntityAnimations.js', 'Renderer/Entity/EntityWalk.js', 'Utils/PathFinding.js'].map(file => `vendor/robrowser-legacy/${file}`)].map(file => `ops/ro-stack/dashboard/${file}`),
  'ops/ro-stack/production-item-drop-files.mjs', 'ops/ro-stack/web-experience/player-web-observatory.mjs',
  ...['gen-dashboard-asset-versions.mjs', 'generate-odin-fx-data.mjs', 'generate-odin-fx-pack.mjs', 'archive/self-written/test-g211-fx-eye.mjs', 'archive/self-written/test-g211-fx-hook-browser.mjs'].map(file => `scripts/${file}`),
  'docs/project-control/odin-damage-v1-private-assets.json', // Q3: the numbers' GL double (damage-gl-double.mjs) reads the recorded frame of each runtime file
  ...['damage-gl-double.mjs', 'mutation-scope.mjs', 'odin-fx-app-fixture.mjs', 'odin-fx-codecs.mjs', 'odin-fx-fault-cases.mjs', 'odin-fx-fixture.mjs', 'odin-fx-hook-cases.mjs', 'odin-fx-hook-heap-probe.mjs', 'odin-fx-hook-killers.json', 'odin-fx-hook-legacy-cases.mjs', 'odin-fx-hook-life-cases.mjs',
    'odin-fx-hook-mutants.mjs', 'odin-fx-hook-sight-cases.mjs', 'odin-fx-pack.mjs', 'odin-fx-review-cases.mjs', 'odin-fx-shared-gl-cases.mjs', 'rbl-effect-tables.mjs', 'rbl-sound-tables.mjs', 'ro-client-image.mjs'].map(file => `scripts/lib/${file}`),
  'tests/ops/odin-eye-fixture.ts',
];
export const HOOK_MUTANTS = [
  // Attached or held.
  ['project-ignores-attached', E, 'instance.attached ? undefined : instance.held', 'instance.held'],
  ['anchor-ignores-attached', E, 'const held = instance.attached ? null : instance.held,', 'const held = instance.held,'],
  ['attached-without-entity-null', E, '!!d.attachedEntity && entity !== null', '!!d.attachedEntity && entity !== undefined'],
  ['attached-ignores-row', E, '!!d.attachedEntity && entity !== null', 'entity !== null && entity !== undefined'],
  // The cap.
  ['evict-held-first', E, '(b.token && !a.token) || ', ''],
  ['evict-old-order-crosses-held', E, '(!b.token === !a.token && (', '(('],
  // Row kinds.
  ['cylinder-file-name-lost', E, "d.type === 'CYLINDER' ? [`effect/${d.textureName}.tga`] :", 'false ? [] :'],
  ['angle-z-never-rolled', E, 'instance.sprite.angle = Math.floor(clamp(random()) * num(d.angleZRandom));', 'instance.sprite.angle = 0;'],
  ['mesh-failure-ignored', E, 'if (!instance.mesh) instance.failed = true;', ''],
  ['circle-sides-default', E, 'num(d.circleSides, total)', 'num(d.circleSides, 20)'],
  ['total-sides-default', E, 'total = num(d.totalCircleSides, 20)', 'total = num(d.totalCircleSides, 8)'],
  ['repeat-default', E, 'num(d.repeatTextureX, 1)', 'num(d.repeatTextureX, 2)'],
  // place: life.
  ['expiry-ignores-until', E, 'expiry = bounded ? until : persistent ? Infinity : startTick + LIMIT.lifetime', 'expiry = persistent ? Infinity : startTick + LIMIT.lifetime'],
  ['expiry-ignores-persistent', E, 'expiry = bounded ? until : persistent ? Infinity : startTick + LIMIT.lifetime', 'expiry = bounded ? until : startTick + LIMIT.lifetime'],
  ['bounded-accepts-infinity', E, 'bounded = Number.isFinite(until)', 'bounded = until !== undefined'],
  ['place-ignores-enabled', E, '!enabled() || !Number.isFinite(startTick) || expiry <= now()', '!Number.isFinite(startTick) || expiry <= now()'],
  ['place-accepts-bad-tick', E, '!enabled() || !Number.isFinite(startTick) || expiry <= now()', '!enabled() || expiry <= now()'],
  ['place-expiry-deleted', E, '!enabled() || !Number.isFinite(startTick) || expiry <= now()', '!enabled() || !Number.isFinite(startTick)'],
  ['place-expiry-off-by-one', E, 'expiry <= now()) return 0;', 'expiry < now()) return 0;'],
  // place: rows.
  ['undefined-effect-unreported', E, "report('undefined-effect', effectId); return 0;", 'return 0;'],
  ['position-not-used', E, 'const origin = position === undefined ? project(entity, ZERO) : position;', 'const origin = project(entity, ZERO);'],
  ['position-required', E, 'const origin = position === undefined ? project(entity, ZERO) : position;', 'const origin = position;'],
  ['no-origin-accepted', E, 'if (!point(origin)) return 0;', 'if (!origin) return 0;'],
  ['duplicate-cap', E, 'Math.min(999, d.duplicate === -1', 'Math.min(9999, d.duplicate === -1'],
  ['duplicate-minus-one', E, 'd.duplicate === -1 ? 999 :', 'd.duplicate === -1 ? 1 :'],
  ['duplicate-floor', E, 'Math.max(1, num(d.duplicate, 1))', 'num(d.duplicate, 1)'],
  ['loops-without-token', E, 'const loops = !!token && !!(d.repeat ?? persistent);', 'const loops = !!(d.repeat ?? persistent);'],
  ['loops-ignores-row', E, '!!(d.repeat ?? persistent)', '!!persistent'],
  ['loops-ignores-caller', E, '!!(d.repeat ?? persistent)', '!!d.repeat'],
  ['cap-ignores-until', E, 'const hardEnd = bounded ? until : loops ? Infinity : startTick + LIMIT.lifetime;', 'const hardEnd = loops ? Infinity : startTick + LIMIT.lifetime;'],
  ['cap-ignores-loop', E, 'const hardEnd = bounded ? until : loops ? Infinity : startTick + LIMIT.lifetime;', 'const hardEnd = bounded ? until : startTick + LIMIT.lifetime;'],
  ['cap-always-unbounded', E, 'const hardEnd = bounded ? until : loops ? Infinity : startTick + LIMIT.lifetime;', 'const hardEnd = bounded ? until : Infinity;'],
  ['str-takes-row-duration', E, "const duration = d.type !== 'STR' && d.duration > 0 ?", 'const duration = d.duration > 0 ?'],
  ['duration-ignores-row', E, "const duration = d.type !== 'STR' && d.duration > 0 ? d.duration : bounded", 'const duration = bounded'],
  ['no-duration-ignores-until', E, 'd.duration : bounded ? until - start : LIMIT.lifetime;', 'd.duration : LIMIT.lifetime;'],
  ['token-not-stored', E, 'instance.token = token; instance.cycle', 'instance.cycle'],
  ['never-replays', E, 'instance.cycle = loops ? duration : 0;', 'instance.cycle = 0;'],
  ['always-replays', E, 'instance.cycle = loops ? duration : 0;', 'instance.cycle = duration;'],
  ['cylinder-not-prepared-as-cylinder', E, "else if (d.type === 'CYLINDER') prepareCylinder(instance, choice); else if (d.type === 'SPR')", "else if (d.type === 'SPR')"],
  ['failed-instance-kept', E, 'if (instance.failed) { retire(instance); continue; }\n          active.push', 'active.push'],
  // hold, stop, replay, spawn.
  ['token-without-instance', E, 'return { count, token: count ? token : null };', 'return { count, token };'],
  ['stop-accepts-no-token', E, 'if (!(token > 0)) return 0;', ''],
  ['stop-retires-the-others', E, 'if (i.token === token) retire(i); else active[kept++] = i;', 'if (i.token !== token) retire(i); else active[kept++] = i;'],
  ['stop-does-not-retire', E, 'if (i.token === token) retire(i); else active[kept++] = i;', 'if (i.token !== token) active[kept++] = i;'],
  ['stop-keeps-the-list', E, '      active.length = kept;\n      return total - kept;', '      return total - kept;'],
  ['stop-reports-nothing', E, 'return total - kept;', 'return 0;'],
  ['str-loop-keeps-placeholder', E, 'if (instance.cycle) instance.cycle = length;', ''],
  ['str-always-loops', E, 'if (instance.cycle) instance.cycle = length;', 'instance.cycle = length;'],
  ['pooled-command-keeps-mesh', E, 'cmd.visible = false; cmd.mesh = null;', 'cmd.visible = false;'],
  // update.
  ['replay-not-called', E, '          replay(i, t);\n', ''],
  ['frame-ignores-cylinder', E, "else if (i.d.type === 'CYLINDER') cylinderFrame(i, t); else if (i.d.type === 'SPR')", "else if (i.d.type === 'SPR')"],
  // cylinderFrame.
  ['cylinder-unknown-origin', E, 'const origin = anchorOf(instance);\n      if (!origin || !inView(origin)) return;\n      const d = instance.d, cmd = instance.commands[0], age', 'const origin = anchorOf(instance) ?? { x: 0, y: 0 };\n      if (!inView(origin)) return;\n      const d = instance.d, cmd = instance.commands[0], age'],
  ['cylinder-ignores-view', E, 'const origin = anchorOf(instance);\n      if (!origin || !inView(origin)) return;\n      const d = instance.d, cmd = instance.commands[0], age', 'const origin = anchorOf(instance);\n      if (!origin) return;\n      const d = instance.d, cmd = instance.commands[0], age'],
  ['grow-ignores-long-span', E, 'const grow = span > 1000 ? Math.min(1, age / 1000) : p,', 'const grow = p,'],
  ['grow-ignores-short-span', E, 'const grow = span > 1000 ? Math.min(1, age / 1000) : p,', 'const grow = Math.min(1, age / 1000),'],
  ['grow-not-capped', E, 'span > 1000 ? Math.min(1, age / 1000) : p', 'span > 1000 ? age / 1000 : p'],
  ['swell-wrong-way', E, 'swell = 1 - Math.abs(2 * p - 1)', 'swell = Math.abs(2 * p - 1)'],
  ['anim1-deleted', E, 'case 1: height *= grow; break;', 'case 1: break;'],
  ['anim2-deleted', E, 'case 2: top *= grow; break;', 'case 2: break;'],
  ['anim3-height', E, 'case 3: height *= swell; top *= 1 - p; bottom *= 1 - p; break;', 'case 3: top *= 1 - p; bottom *= 1 - p; break;'],
  ['anim3-top', E, 'case 3: height *= swell; top *= 1 - p; bottom *= 1 - p; break;', 'case 3: height *= swell; bottom *= 1 - p; break;'],
  ['anim3-bottom', E, 'case 3: height *= swell; top *= 1 - p; bottom *= 1 - p; break;', 'case 3: height *= swell; top *= 1 - p; break;'],
  ['anim4-top', E, 'case 4: top *= p; bottom *= p; break;', 'case 4: bottom *= p; break;'],
  ['anim4-bottom', E, 'case 4: top *= p; bottom *= p; break;', 'case 4: top *= p; break;'],
  ['anim5-deleted', E, 'case 5: height *= swell; break;', 'case 5: break;'],
  ['turn-keeps-last-frame', E, 'm.fill(0); m[0] = m[5] = m[10] = 1;', 'if (!m[0] && !m[1] && !m[2]) { m[0] = m[5] = m[10] = 1; }'],
  ['rotate-always', E, 'if (d.rotate) turn(m, 2, 0, t / 4);', 'turn(m, 2, 0, t / 4);'],
  ['rotate-never', E, 'if (d.rotate) turn(m, 2, 0, t / 4);', ''],
  ['angle-x-deleted', E, 'turn(m, 1, 2, num(d.angleX));', ''],
  ['angle-y-deleted', E, 'turn(m, 2, 0, num(d.angleY) + (d.rotateWithSource ? 180 : 0));', 'turn(m, 2, 0, d.rotateWithSource ? 180 : 0);'],
  ['with-source-deleted', E, 'turn(m, 2, 0, num(d.angleY) + (d.rotateWithSource ? 180 : 0));', 'turn(m, 2, 0, num(d.angleY));'],
  ['with-source-always', E, '(d.rotateWithSource ? 180 : 0)', '180'],
  ['angle-z-deleted', E, 'turn(m, 0, 1, instance.sprite.angle);', ''],
  ['fixed-perspective-always', E, 'if (d.fixedPerspective) {', 'if (true) {'],
  ['fixed-perspective-never', E, 'if (d.fixedPerspective) {', 'if (false) {'],
  ['fixed-perspective-no-turn', E, '        turn(m, 1, 2, TILT);\n', ''],
  ['fixed-lift-always-magic', E, '(posX || posY ? (posY + posZ) * TILT_SIN : 0)', '(posY + posZ) * TILT_SIN'],
  ['fixed-lift-never-magic', E, '(posX || posY ? (posY + posZ) * TILT_SIN : 0)', '0'],
  ['fixed-lift-only-pos-x', E, '(posX || posY ? ', '(posX ? '],
  ['fixed-lift-only-pos-y', E, '(posX || posY ? ', '(posY ? '],
  ['place-x-ignores-pos', E, 'cmd.x = origin.x + cell * posX;', 'cmd.x = origin.x;'],
  ['place-y-sign', E, 'cmd.y = origin.y - cell * lift;', 'cmd.y = origin.y + cell * lift;'],
  ['shape-cell-lost', E, 'cmd.shape[3] = cell;', 'cmd.shape[3] = 1;'],
  ['red-default-zero', E, 'cmd.color[0] = num(d.red, 1);', 'cmd.color[0] = num(d.red);'],
  ['green-truthy', E, 'cmd.color[1] = num(d.green, 1);', 'cmd.color[1] = d.green || 1;'],
  ['blue-default-zero', E, 'cmd.color[2] = num(d.blue, 1);', 'cmd.color[2] = num(d.blue);'],
  ['alpha-zero-kept', E, '(d.alphaMax > 0 ? d.alphaMax : 1)', 'num(d.alphaMax, 1)'],
  ['alpha-always-fades', E, '(d.fade ? Math.min(1, 4 * p, 4 * (1 - p)) : 1)', 'Math.min(1, 4 * p, 4 * (1 - p))'],
  ['alpha-never-fades', E, '(d.fade ? Math.min(1, 4 * p, 4 * (1 - p)) : 1)', '1'],
  ['fade-in-deleted', E, 'Math.min(1, 4 * p, 4 * (1 - p))', 'Math.min(1, 4 * (1 - p))'],
  ['fade-out-deleted', E, 'Math.min(1, 4 * p, 4 * (1 - p))', 'Math.min(1, 4 * p)'],
  ['blend-table-lost', E, 'cmd.dst = SPRITE_BLEND[d.blendMode] ?? 6; // The same', 'cmd.dst = 6; // The same'],
  ['blend-default-lost', E, 'cmd.dst = SPRITE_BLEND[d.blendMode] ?? 6; // The same', 'cmd.dst = SPRITE_BLEND[d.blendMode] ?? 2; // The same'],
  ['repeat-always', E, 'cmd.repeat = d.repeatTextureX > 1;', 'cmd.repeat = true;'],
  ['repeat-at-one', E, 'cmd.repeat = d.repeatTextureX > 1;', 'cmd.repeat = d.repeatTextureX >= 1;'],
  ['mesh-not-handed-to-draw', E, 'cmd.mesh = instance.mesh;', ''],
  // GL.
  ['forget-keeps-cylinder-size', G, 'sceneWidth = sceneHeight = cylinderWidth = cylinderHeight = 0;', 'sceneWidth = sceneHeight = 0;'],
  ['lost-keeps-meshes', G, 'textures.clear(); meshes.clear();', 'textures.clear();'],
  ['lost-keeps-cylinder', G, 'buffer = vao = program = cylinder = null;', 'buffer = vao = program = null;'],
  ['release-keeps-mesh-buffers', G, 'for (const mesh of meshes.values()) { gl.deleteBuffer(mesh.buffer); gl.deleteVertexArray(mesh.vao); counts.buffersDeleted++; }', 'for (const mesh of meshes.values()) { gl.deleteVertexArray(mesh.vao); counts.buffersDeleted++; }'],
  ['release-keeps-mesh-arrays', G, 'for (const mesh of meshes.values()) { gl.deleteBuffer(mesh.buffer); gl.deleteVertexArray(mesh.vao); counts.buffersDeleted++; }', 'for (const mesh of meshes.values()) { gl.deleteBuffer(mesh.buffer); counts.buffersDeleted++; }'],
  ['release-miscounts-meshes', G, 'gl.deleteVertexArray(mesh.vao); counts.buffersDeleted++; }\n      meshes.clear();', 'gl.deleteVertexArray(mesh.vao); }\n      meshes.clear();'],
  ['release-keeps-mesh-table', G, '      meshes.clear();\n      if (cylinder) {', '      if (cylinder) {'],
  ['release-keeps-cylinder', G, 'if (cylinder) { gl.deleteProgram(cylinder.program); cylinder = null; counts.programsDeleted++; }', ''],
  ['release-miscounts-cylinder', G, 'gl.deleteProgram(cylinder.program); cylinder = null; counts.programsDeleted++; }', 'gl.deleteProgram(cylinder.program); cylinder = null; }'],
  ['link-accepts-no-program', G, "if (!made) throw new Error('FX program allocation');\n        counts.programsCreated++;\n        gl.attachShader(made, vs);", 'counts.programsCreated++;\n        gl.attachShader(made, vs);'],
  ['link-miscounts', G, "if (!made) throw new Error('FX program allocation');\n        counts.programsCreated++;\n        gl.attachShader(made, vs);", "if (!made) throw new Error('FX program allocation');\n        gl.attachShader(made, vs);"],
  ['link-failure-ignored', G, "if (!gl.getProgramParameter(made, gl.LINK_STATUS)) throw new Error('FX program link');\n        return made;", 'return made;'],
  ['link-failure-keeps-program', G, 'if (made) { gl.deleteProgram(made); counts.programsDeleted++; }', ''],
  ['link-failure-delete-unguarded', G, 'if (made) { gl.deleteProgram(made); counts.programsDeleted++; }', 'gl.deleteProgram(made); counts.programsDeleted++;'],
  ['link-keeps-shaders', G, 'return made;\n      } catch (error) {\n        if (made) { gl.deleteProgram(made); counts.programsDeleted++; }\n        throw error;\n      } finally { if (vs) gl.deleteShader(vs); if (fs) gl.deleteShader(fs); }', 'return made;\n      } catch (error) {\n        if (made) { gl.deleteProgram(made); counts.programsDeleted++; }\n        throw error;\n      }'],
  ['link-vertex-delete-unguarded', G, 'throw error;\n      } finally { if (vs) gl.deleteShader(vs); if (fs) gl.deleteShader(fs); }\n    }\n    // Leaves', 'throw error;\n      } finally { gl.deleteShader(vs); if (fs) gl.deleteShader(fs); }\n    }\n    // Leaves'],
  ['link-fragment-delete-unguarded', G, 'throw error;\n      } finally { if (vs) gl.deleteShader(vs); if (fs) gl.deleteShader(fs); }\n    }\n    // Leaves', 'throw error;\n      } finally { if (vs) gl.deleteShader(vs); gl.deleteShader(fs); }\n    }\n    // Leaves'],
  ['restore-no-program', G, 'function restoreSprite() { gl.useProgram(program); ', 'function restoreSprite() { '],
  ['restore-no-geometry', G, 'gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); onCylinder', 'gl.bindBuffer(gl.ARRAY_BUFFER, buffer); onCylinder'],
  ['restore-no-buffer', G, 'gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); onCylinder', 'gl.bindVertexArray(vao); onCylinder'],
  ['restore-keeps-flag', G, 'onCylinder = onBatch = false; boundMesh = null; }\n    // One program', 'onBatch = false; boundMesh = null; }\n    // One program'],
  ['restore-keeps-mesh-binding', G, 'onCylinder = onBatch = false; boundMesh = null; }\n    // One program', 'onCylinder = onBatch = false; }\n    // One program'],
  ['mesh-accepts-no-total', G, 'if (!(total > 0) || !(sides > 0)) return null;', 'if (!(sides > 0)) return null;'],
  ['mesh-accepts-no-sides', G, 'if (!(total > 0) || !(sides > 0)) return null;', 'if (!(total > 0)) return null;'],
  ['mesh-key-ignores-total', G, '`${total}|${sides}|${repeat}`', '`${sides}|${repeat}`'],
  ['mesh-key-ignores-sides', G, '`${total}|${sides}|${repeat}`', '`${total}|${repeat}`'],
  ['mesh-key-ignores-repeat', G, '`${total}|${sides}|${repeat}`', '`${total}|${sides}`'],
  ['mesh-not-reused', G, '      if (found) return found;\n', ''],
  ['program-rebuilt-per-shape', G, 'if (!cylinder) {\n          const linked', 'if (true) {\n          const linked'],
  ['mesh-buffer-miscounted', G, 'if (made.buffer) counts.buffersCreated++;\n', ''],
  ['mesh-buffer-count-unguarded', G, 'if (made.buffer) counts.buffersCreated++;\n', 'counts.buffersCreated++;\n'],
  ['mesh-accepts-no-array', G, "if (!made.vao || !made.buffer) throw new Error('FX geometry allocation');\n        if (position", "if (!made.buffer) throw new Error('FX geometry allocation');\n        if (position"],
  ['mesh-accepts-no-buffer', G, "if (!made.vao || !made.buffer) throw new Error('FX geometry allocation');\n        if (position", "if (!made.vao) throw new Error('FX geometry allocation');\n        if (position"],
  ['mesh-accepts-no-position', G, "if (position < 0 || uv < 0) throw new Error('FX shader attributes');\n        gl.bindVertexArray(made.vao)", "if (uv < 0) throw new Error('FX shader attributes');\n        gl.bindVertexArray(made.vao)"],
  ['mesh-accepts-no-uv', G, "if (position < 0 || uv < 0) throw new Error('FX shader attributes');\n        gl.bindVertexArray(made.vao)", "if (position < 0) throw new Error('FX shader attributes');\n        gl.bindVertexArray(made.vao)"],
  ['mesh-dynamic-upload', G, 'gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);', 'gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);'],
  ['mesh-failure-keeps-buffer', G, 'if (made?.buffer) { gl.deleteBuffer(made.buffer); counts.buffersDeleted++; }', ''],
  ['mesh-failure-miscounts-buffer', G, 'if (made?.buffer) { gl.deleteBuffer(made.buffer); counts.buffersDeleted++; }', 'if (made?.buffer) { gl.deleteBuffer(made.buffer); }'],
  ['mesh-failure-keeps-array', G, 'if (made?.vao) gl.deleteVertexArray(made.vao);', ''],
  ['mesh-leaves-its-state', G, '} finally { restoreSprite(); }', '}'],
  ['frame-start-stays-on-cylinder', G, '      if (onCylinder) restoreSprite();\n      gl.viewport(', '      gl.viewport('],
  ['sprite-stays-on-cylinder', G, 'if (cmd.mesh) return drawCylinder(cmd);\n      if (onCylinder) restoreSprite();', 'if (cmd.mesh) return drawCylinder(cmd);'],
  ['cylinder-drawn-as-sprite', G, 'if (cmd.mesh) return drawCylinder(cmd);\n', ''],
  ['cylinder-program-every-draw', G, 'if (!onCylinder) { gl.useProgram(cylinder.program); onCylinder = true; }', 'gl.useProgram(cylinder.program); onCylinder = true;'],
  ['cylinder-program-never', G, 'if (!onCylinder) { gl.useProgram(cylinder.program); onCylinder = true; }', 'onCylinder = true;'],
  ['cylinder-flag-never', G, 'if (!onCylinder) { gl.useProgram(cylinder.program); onCylinder = true; }', 'if (!onCylinder) { gl.useProgram(cylinder.program); }'],
  ['cylinder-size-ignores-width', G, 'if (cylinderWidth !== sceneWidth || cylinderHeight !== sceneHeight) {', 'if (cylinderHeight !== sceneHeight) {'],
  ['cylinder-size-ignores-height', G, 'if (cylinderWidth !== sceneWidth || cylinderHeight !== sceneHeight) {', 'if (cylinderWidth !== sceneWidth) {'],
  ['cylinder-size-every-draw', G, 'if (cylinderWidth !== sceneWidth || cylinderHeight !== sceneHeight) {', 'if (true) {'],
  ['cylinder-mesh-every-draw', G, 'if (boundMesh !== cmd.mesh) {', 'if (true) {'],
  ['cylinder-mesh-never-rebound', G, 'if (boundMesh !== cmd.mesh) {', 'if (!boundMesh) {'],
  ['cylinder-place-lost', G, 'gl.uniform2f(cylinder.place, cmd.x, cmd.y);', ''],
  ['cylinder-turn-lost', G, ' gl.uniform4fv(cylinder.turn, cmd.turn);', ''],
  ['cylinder-color-lost', G, ' gl.uniform4fv(cylinder.color, cmd.color);', ''],
  ['cylinder-shape-lost', G, 'gl.uniform4fv(cylinder.shape, cmd.shape);', ''],
  ['cylinder-paint-lost', G, 'paint(cmd.src, cmd.dst, cmd.texture);', ''],
  ['cylinder-wrap-always', G, 'if (cmd.repeat) gl.texParameteri', 'gl.texParameteri'],
  ['cylinder-wrap-never', G, 'if (cmd.repeat) gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);', ''],
  ['stats-miss-cylinder-program', G, '(program ? 1 : 0) + (cylinder ? 1 : 0)', '(program ? 1 : 0)'],
  ['stats-miss-meshes', G, '(buffer ? 1 : 0) + meshes.size', '(buffer ? 1 : 0)'],
  // Eye.
  ['stop-call-site-deleted', Y, 'stop: token => fx?.stop(token) ?? 0,', 'stop: () => 0,'],
  ['stop-without-engine-throws', Y, 'stop: token => fx?.stop(token) ?? 0,', 'stop: token => fx.stop(token),'],
  ['named-null-last', D, "last !== null && typeof last === 'object' && !('x' in last)", "typeof last === 'object' && !('x' in last)"],
  ['named-any-type', D, "last !== null && typeof last === 'object' && !('x' in last)", "last !== null && last !== undefined && !('x' in Object(last))"],
  ['named-swallows-cell', D, "last !== null && typeof last === 'object' && !('x' in last)", "last !== null && typeof last === 'object'"],
  ['named-loses-position', D, 'position = named ? last.position : last;', 'position = last;'],
  ['bare-cell-lost', D, 'position = named ? last.position : last;', 'position = named ? last.position : undefined;'],
  ['effect-while-closed', D, 'const ready = st.opened && visible() && !st.destroyed && fx;', 'const ready = visible() && !st.destroyed && fx;'],
  ['effect-while-hidden', D, 'const ready = st.opened && visible() && !st.destroyed && fx;', 'const ready = st.opened && !st.destroyed && fx;'],
  ['effect-without-engine', D, 'const ready = st.opened && visible() && !st.destroyed && fx;', 'const ready = st.opened && visible() && !st.destroyed;'],
  ['effect-closed-answers-number', D, 'return named ? { count: 0, token: null } : 0;', 'return 0;'],
  ['close-keeps-persistent', Y, 'function close() {\n      fx?.clear();', 'function close() {'],
  ['hide-keeps-persistent', Y, "if (st.closeAt !== null) { finishClose(); return; }\n      fx?.clear();", "if (st.closeAt !== null) { finishClose(); return; }"],
  ['close-engine-keeps-list', E, 'active.length = before.length = after.length = free.length = 0;', 'before.length = after.length = free.length = 0;'],
  // Round 3, anchors: a frame's lookup fills a spot of its own.
  ['frame-flag-lost', D, 'function fxProjectInto(out, entity, offset, held) { return trackFx(held ?? entity, out); }', 'function fxProjectInto(out, entity, offset, held) { const p = fxProject(entity, offset, held); if (!p) return null; out.x = p.x; out.y = p.y; return out; }'],
  ['frame-into-not-written', D, 'function fxProjectInto(out, entity, offset, held) { return trackFx(held ?? entity, out); }', 'function fxProjectInto(out, entity, offset, held) { return trackFx(held ?? entity); }'],
  ['anchor-spot-shared', E, 'let anchor = anchorSpots[anchorCount] ??= { x: 0, y: 0, held: undefined };', 'let anchor = anchorSpots[0] ??= { x: 0, y: 0, held: undefined };'],
  ['anchor-spot-per-frame', E, 'let anchor = anchorSpots[anchorCount] ??= { x: 0, y: 0, held: undefined };', 'let anchor = { x: 0, y: 0, held: undefined }; anchorSpots.length = 0;'],
  ['anchor-x-lost', D, 'out.x = p.x / ZM; out.y = p.y / ZM;', 'out.y = p.y / ZM;'],
  ['anchor-y-lost', D, 'out.x = p.x / ZM; out.y = p.y / ZM;', 'out.x = p.x / ZM;'],
  ['anchor-never-remembers-hold', E, 'if (held) { heldBase = anchor; heldToken = held; }', ''],
  ['anchor-remembers-actor', E, 'if (held) { heldBase = anchor; heldToken = held; }', '{ heldBase = anchor; heldToken = held; }'],
  // place: which rows draw, which sound.
  ['row-with-nothing-goes-on', E, 'if (!typed && !d.wav) continue;', ''],
  ['row-sound-makes-it-pass', E, 'if (!typed && !d.wav) continue;', 'if (!typed) continue;'],
  ['cylinder-row-skipped', E, " || d.type === 'CYLINDER' || ", ' || '],
  ['str-row-skipped', E, "const typed = d.type === 'STR' || d.type === '3D'", "const typed = d.type === '3D'"],
  ['three-d-row-skipped', E, "const typed = d.type === 'STR' || d.type === '3D'", "const typed = d.type === 'STR'"],
  ['two-d-row-skipped', E, " || d.type === '2D' || d.type === 'SPR';", " || d.type === 'SPR';"],
  ['from-src-accepted', E, 'const secondary = !!(d.fromSrc || d.toSrc) &&', 'const secondary = !!d.toSrc &&'],
  ['to-src-accepted', E, 'const secondary = !!(d.fromSrc || d.toSrc) &&', 'const secondary = !!d.fromSrc &&'],
  ['second-position-unreported', E, "if (secondary && (typed || d.type === undefined)) report('secondary-position-required', effectId);", ''],
  ['second-position-reported-for-any-row', E, 'if (secondary && (typed || d.type === undefined)) report', 'if (secondary) report'],
  ['second-position-unreported-untyped', E, 'if (secondary && (typed || d.type === undefined)) report', 'if (secondary && typed) report'],
  ['second-position-unreported-typed', E, 'if (secondary && (typed || d.type === undefined)) report', 'if (secondary && d.type === undefined) report'],
  ['second-position-reported-always', E, 'if (secondary && (typed || d.type === undefined)) report', 'if (typed || d.type === undefined) report'],
  ['second-position-draws', E, 'const drawn = typed && !secondary;', 'const drawn = typed;'],
  ['any-row-draws', E, 'const drawn = typed && !secondary;', 'const drawn = !secondary;'],
  ['typed-row-silent', E, 'if (d.wav) sound(d, startTick + num(d.timeBetweenDupli, 200) * n + num(d.delayWav), choice, cellOf);', ''],
  ['typed-row-ignores-gap', E, 'if (d.wav) sound(d, startTick + num(d.timeBetweenDupli, 200) * n + num(d.delayWav), choice, cellOf);', 'if (d.wav) sound(d, startTick + num(d.delayWav), choice, cellOf);'],
  ['typed-row-gap-default', E, 'if (d.wav) sound(d, startTick + num(d.timeBetweenDupli, 200) * n + num(d.delayWav), choice, cellOf);', 'if (d.wav) sound(d, startTick + num(d.timeBetweenDupli, 100) * n + num(d.delayWav), choice, cellOf);'],
  ['typed-row-ignores-delay', E, 'if (d.wav) sound(d, startTick + num(d.timeBetweenDupli, 200) * n + num(d.delayWav), choice, cellOf);', 'if (d.wav) sound(d, startTick + num(d.timeBetweenDupli, 200) * n, choice, cellOf);'],
  ['typed-row-without-wav', E, 'if (d.wav) sound(d, startTick + num(d.timeBetweenDupli, 200) * n + num(d.delayWav), choice, cellOf);', 'sound(d, startTick + num(d.timeBetweenDupli, 200) * n + num(d.delayWav), choice, cellOf);'],
  ['undrawn-row-silent', E, 'if (d.wav) sound(d, start - num(d.delayStart) + num(d.delayWav), choice, cellOf);', ''],
  ['undrawn-row-without-wav', E, 'if (d.wav) sound(d, start - num(d.delayStart) + num(d.delayWav), choice, cellOf);', 'sound(d, start - num(d.delayStart) + num(d.delayWav), choice, cellOf);'],
  ['undrawn-row-ignores-delay', E, 'sound(d, start - num(d.delayStart) + num(d.delayWav), choice, cellOf);', 'sound(d, start - num(d.delayStart), choice, cellOf);'],
  ['undrawn-row-sound-takes-delay-start', E, 'sound(d, start - num(d.delayStart) + num(d.delayWav), choice, cellOf);', 'sound(d, start + num(d.delayWav), choice, cellOf);'],
  ['over-row-silent', E, 'if (!drawn || start >= end || now() > (loops ? hardEnd : end)) {\n            if (d.wav) sound', 'if (start >= end || now() > (loops ? hardEnd : end)) continue;\n          if (!drawn) {\n            if (d.wav) sound'],
  ['sound-ignores-roll', E, 'const choice = d.rand ? Math.round(range(d.rand)) : null;\n          const start', 'const choice = null;\n          const start'],
  ['start-ignores-delay', E, 'const start = startTick + num(d.timeBetweenDupli, 200) * n + num(d.delayStart);', 'const start = startTick + num(d.timeBetweenDupli, 200) * n;'],
  ['start-ignores-gap', E, 'const start = startTick + num(d.timeBetweenDupli, 200) * n + num(d.delayStart);', 'const start = startTick + num(d.delayStart);'],
  ['undrawn-row-instanced', E, 'if (!drawn || start >= end ||', 'if (start >= end ||'],
  ['late-duplicate-created', E, 'if (!drawn || start >= end || now() >', 'if (!drawn || now() >'],
  ['place-row-end-off-by-one', E, 'now() > (loops ? hardEnd : end)', 'now() >= (loops ? hardEnd : end)'],
  ['loop-finished-before-now-skipped', E, 'now() > (loops ? hardEnd : end)', 'now() > end'],
  ['one-shot-finished-before-now-started', E, 'now() > (loops ? hardEnd : end)', 'now() > hardEnd'],
  // P6: a missing file costs only itself (RBL EffectManager.js:738).
  ['p6-missing-wav-still-sounds', E, 'if (missingWavs.has(name)) return;', ''],
  ['p6-missing-wav-first-choice-only', E, 'if (choice === null || choice >= last) break;', 'break;'],
  ['p6-missing-wav-last-choice-skipped', E, 'if (choice === null || choice >= last) break;', 'if (choice === null || choice + 1 >= last) break;'],
  ['p6-missing-wav-never-worked-out', E, "if ([...missingFiles].some(path => path.startsWith('data/wav/')))", 'if (false)'],
  ['p6-missing-file-not-collected', E, 'missingFiles.add(item.path);', ''],
  ['p6-missing-blocks-the-effect', E, "if (missing) for (const path of missing) report('missing-asset', path);", "if (missing) { for (const path of missing) report('missing-asset', path); return 0; }"],
  ['p6-missing-not-reported', E, "if (missing) for (const path of missing) report('missing-asset', path);", ''],
  ['p6-missing-checks-the-raw-name', E, 'missingFiles.has(norm(`data/wav/${name}.wav`))', 'missingFiles.has(norm(`data/wav/${d.wav}.wav`))'],
  ['p6-missing-keeps-the-case', E, 'missingFiles.has(norm(`data/wav/${name}.wav`))', 'missingFiles.has(`data/wav/${name}.wav`)'],
  ['p6-missing-always-looked-up', E, "if (missing) for (const path of missing) report('missing-asset', path);", "for (const path of missing) report('missing-asset', path);"],
  // MINOR-4: inside update the loop owns the list; it is trimmed when the loop ends.
  ['evict-in-update-at-once', E, 'if (updating) return; // RBL has no cap', '// RBL has no cap'],
  ['evict-waits-outside-update', E, 'if (updating) return; // RBL has no cap', 'if (!updating) return; // RBL has no cap'],
  ['update-never-trims', E, 'if (placed) while (active.length > LIMIT.instances) evict();\n', ''],
  ['update-trims-without-a-placement', E, 'if (placed) while', 'while'],
  ['update-placed-at-any-length', E, 'const placed = active.length > listed;', 'const placed = active.length >= listed;'],
  ['update-placed-never', E, 'const placed = active.length > listed;', 'const placed = false;'],
  ['update-listed-after-the-loop-starts', E, 'const gen = generation, listed = active.length;', 'const gen = generation, listed = 0;'],
  ['update-trims-once', E, 'if (placed) while (active.length > LIMIT.instances) evict();', 'if (placed && active.length > LIMIT.instances) evict();'],
  ['update-trims-at-the-cap', E, 'if (placed) while (active.length > LIMIT.instances) evict();', 'if (placed) while (active.length >= LIMIT.instances) evict();'],
  ['update-trims-before-the-list-is-cut', E, 'active.length = kept;\n      if (placed) while (active.length > LIMIT.instances) evict();\n', 'if (placed) while (active.length > LIMIT.instances) evict();\n      active.length = kept;\n'],
  ['duplicate-not-stored', E, 'instance.duplicate = n; ', ''],
  ['angle-no-floor', E, 'Math.floor(clamp(random()) * num(d.angleZRandom))', 'clamp(random()) * num(d.angleZRandom)'],
  ['tokens-reused-after-reset', E, 'generation++; updating = false;\n', 'generation++; updating = false; tokens = 0;\n'],
  // hold, stop.
  ['hold-leaves-rows-behind', E, 'catch (error) { stop(token); throw error; }', 'catch (error) { throw error; }'],
  ['hold-swallows-the-fault', E, 'catch (error) { stop(token); throw error; }', 'catch { stop(token); count = 0; }'],
  ['stop-in-update-unguarded', E, 'if (updating) return stopInUpdate(token);', ''],
  ['stop-in-update-marks-nothing', E, 'active[n].failed = true; found++;', 'found++;'],
  ['stop-in-update-reports-nothing', E, 'return found;', 'return 0;'],
  ['stop-in-update-counts-twice', E, 'active[n].token === token && !active[n].failed', 'active[n].token === token'],
  ['stop-in-update-names-everyone', E, 'active[n].token === token && !active[n].failed', '!active[n].failed'],
  // replay: RBL's re-spam.
  ['replay-from-the-frame', E, 'instance.start += instance.cycle * Math.floor((t - instance.start) / instance.cycle);', 'instance.start = t;'],
  ['replay-one-step', E, 'instance.start += instance.cycle * Math.floor((t - instance.start) / instance.cycle);', 'instance.start += instance.cycle;'],
  ['replay-ignores-cap', E, 'instance.end = Math.min(instance.hardEnd, instance.start + instance.cycle);', 'instance.end = instance.start + instance.cycle;'],
  ['replay-keeps-its-place', E, 'if (point(origin)) instance.held = origin.held;', ''],
  ['replay-owner-gone-loses-place', E, 'if (point(origin)) instance.held = origin.held;', 'instance.held = origin?.held;'],
  ['replay-keeps-the-roll', E, 'const choice = d.rand ? Math.round(range(d.rand)) : null;\n      // The effect outlives', 'const choice = instance.choice;\n      // The effect outlives'],
  ['replay-silent', E, 'if (d.wav) { try { sound(d, instance.start + num(d.delayWav), choice, instance.soundAt); } catch (error) { cueFailed(error); } }', ''],
  ['replay-sound-without-wav', E, 'if (d.wav) { try { sound(d, instance.start + num(d.delayWav), choice, instance.soundAt); } catch (error) { cueFailed(error); } }', 'try { sound(d, instance.start + num(d.delayWav), choice, instance.soundAt); } catch (error) { cueFailed(error); }'],
  ['replay-sound-ignores-delay', E, 'sound(d, instance.start + num(d.delayWav), choice, instance.soundAt); } catch', 'sound(d, instance.start, choice, instance.soundAt); } catch'],
  ['replay-sound-fault-ends-fx', E, 'if (d.wav) { try { sound(d, instance.start + num(d.delayWav), choice, instance.soundAt); } catch (error) { cueFailed(error); } }', 'if (d.wav) sound(d, instance.start + num(d.delayWav), choice, instance.soundAt, instance.held);'],
  ['replay-sound-fault-silent', E, 'catch (error) { cueFailed(error); } }', 'catch { } }'],
  ['replay-prepares-after-a-close', E, "if (gen !== generation || d.type === 'STR') return;", "if (d.type === 'STR') return;"],
  ['replay-prepares-a-str', E, "if (gen !== generation || d.type === 'STR') return;", 'if (gen !== generation) return;'],
  ['replay-files-pile-up', E, 'instance.fileCount = 0; instance.uploaded = false;', 'instance.uploaded = false;'],
  ['replay-new-file-not-attached', E, 'instance.fileCount = 0; instance.uploaded = false;', 'instance.fileCount = 0;'],
  ['replay-no-new-sample', E, "if (d.type === 'CYLINDER') prepareCylinder(instance, choice); else prepareSprite(instance, instance.duplicate, choice);", ''],
  ['replay-cylinder-as-sprite', E, "if (d.type === 'CYLINDER') prepareCylinder(instance, choice); else prepareSprite(instance, instance.duplicate, choice);", 'prepareSprite(instance, instance.duplicate, choice);'],
  ['replay-sample-loses-duplicate', E, 'prepareSprite(instance, instance.duplicate, choice);', 'prepareSprite(instance, 0, choice, instance.held);'],
  // update.
  ['expiry-str-past-its-end', E, "instance.d.type === 'STR' ? t >= end : t > end", 't > end'],
  ['expiry-at-the-end-tick', E, "instance.d.type === 'STR' ? t >= end : t > end", 't >= end'],
  ['expired-loop-not-judged', E, 'if (i.failed || !i.cycle || t >= i.hardEnd) { retire(i); continue; }', 'if (i.failed || !i.cycle) { retire(i); continue; }'],
  ['expired-one-shot-replays', E, 'if (i.failed || !i.cycle || t >= i.hardEnd) { retire(i); continue; }', 'if (i.failed || t >= i.hardEnd) { retire(i); continue; }'],
  ['until-expiry-deleted', E, 'if (i.failed || over(i, t, i.end)) {', 'if (i.failed) {'],
  ['failed-loop-replays', E, 'if (i.failed || !i.cycle || t >= i.hardEnd) { retire(i); continue; }', 'if (!i.cycle || t >= i.hardEnd) { retire(i); continue; }'],
  ['update-goes-on-after-a-close', E, 'if (gen !== generation) return; // Its sound', '// Its sound'],
  ['updating-never-raised', E, 'updating = true;\n', ''],
  ['updating-never-lowered', E, '      updating = false;\n      active.length = kept;', '      active.length = kept;'],
  ['reset-leaves-updating-up', E, 'generation++; updating = false;\n', 'generation++;\n'],
  // leaveMap.
  ['leave-map-cuts-the-sweep', E, '    function leaveMap(map) {\n      let kept = 0;', '    function leaveMap(map) {\n      generation++; sweeping = false;\n      let kept = 0;'],
  ['leave-map-frees-the-new-map', E, 'if (mapOf(i.held) === map) active[kept++] = i; else retire(i);', 'retire(i);'],
  ['leave-map-frees-nothing', E, 'if (mapOf(i.held) === map) active[kept++] = i; else retire(i);', 'active[kept++] = i;'],
  ['leave-map-no-retire', E, 'if (mapOf(i.held) === map) active[kept++] = i; else retire(i);', 'if (mapOf(i.held) === map) active[kept++] = i;'],
  ['leave-map-keeps-the-list', E, 'active.length = kept; beforeCount = afterCount = 0;', 'beforeCount = afterCount = 0;'],
  ['leave-map-keeps-the-queue', E, 'active.length = kept; beforeCount = afterCount = 0;', 'active.length = kept;'],
  ['fixed-lift-no-pos-z-branch', E, 'lift = posZ ? posZ * TILT_COS', 'lift = true ? posZ * TILT_COS'],
  ['fixed-lift-no-pos-z-drops-pos-y', E, '(posY + posZ) * TILT_SIN : 0) : posY;', '(posY + posZ) * TILT_SIN : 0) : 0;'],
  // GL: how often a refused program is asked for again.
  ['mesh-tries-unbounded', G, 'if (meshFailures >= MESH_TRIES) return null;', ''],
  ['mesh-tries-one-more', G, 'if (meshFailures >= MESH_TRIES) return null;', 'if (meshFailures > MESH_TRIES) return null;'],
  ['mesh-failures-not-counted', G, '{ meshFailures++; diagnose(', '{ diagnose('],
  ['mesh-failures-never-forgotten', G, 'srcBlend = dstBlend = -1; meshFailures = 0; }', 'srcBlend = dstBlend = -1; }'],
  ['mesh-failure-silent', G, "if (!gl.isContextLost()) { meshFailures++; diagnose('webgl2', error.message); }\n        return null;\n      } finally { restoreSprite(); }", 'if (!gl.isContextLost()) { meshFailures++; }\n        return null;\n      } finally { restoreSprite(); }'],
  ['mesh-failure-reports-pause', G, "if (!gl.isContextLost()) { meshFailures++; diagnose('webgl2', error.message); }\n        return null;\n      } finally { restoreSprite(); }", "{ meshFailures++; diagnose('webgl2', error.message); }\n        return null;\n      } finally { restoreSprite(); }"],
  // trackFx: every rule of a frame's lookup.
  ['fx-frame-path-lost', D, 'if (frame) return trackFx(held ?? entity);', ''],
  ['fx-frame-ignores-hold', D, 'if (frame) return trackFx(held ?? entity);', 'if (frame) return trackFx(entity);'],
  ['fx-frame-ignores-entity', D, 'if (frame) return trackFx(held ?? entity);', 'if (frame) return trackFx(held);'],
  ['track-returns-a-new-object', D, '      return frameSpot;\n', '      return { x: frameSpot.x, y: frameSpot.y };\n'],
  ['track-position-throw-uncaught', D, 'function positionOf(key) { try { return source.position(key); } catch { return null; } }', 'function positionOf(key) { return source.position(key); }'],
  ['track-cell-accepts-bad-x', D, 'if (!finite(x) || !finite(y)) return false;', 'if (!finite(y)) return false;'],
  ['track-cell-accepts-bad-y', D, 'if (!finite(x) || !finite(y)) return false;', 'if (!finite(x)) return false;'],
  ['track-cell-no-x', D, 'out.x = Number(x); out.y = Number(y);', 'out.y = Number(y);'],
  ['track-cell-no-y', D, 'out.x = Number(x); out.y = Number(y);', 'out.x = Number(x);'],
  ['track-list-not-checked', D, 'if (!Array.isArray(list)) return null;\n', ''],
  ['track-list-first-record', D, 'if (Number(list[n].id) === id) return list[n];', 'return list[n];'],
  ['track-key-one-kind', D, "const slot = kind === 'monster' ? id : -id;", 'const slot = id;'],
  ['track-key-rebuilt', D, 'if (key === undefined) {', 'if (true) {'],
  ['track-keys-unbounded', D, 'if (actorKeys.size >= 256) actorKeys.clear();\n', ''],
  ['track-keys-one-over', D, 'if (actorKeys.size >= 256) actorKeys.clear();', 'if (actorKeys.size > 256) actorKeys.clear();'],
  ['track-actor-ignores-position', D, 'const p = positionOf(actorKey(kind, id)) ?? record;', 'const p = record;'],
  ['track-actor-needs-position', D, 'const p = positionOf(actorKey(kind, id)) ?? record;', "const p = positionOf(actorKey(kind, id)) ?? { x: 'none', y: 'none' };"],
  ['track-actor-bad-cell-is-a-cell', D, 'return readCell(actorCell, p.x, p.y) ? actorCell : null;', 'readCell(actorCell, p.x, p.y); return actorCell;'],
  ['track-no-world-goes-on', D, 'if (!live || !readCell(selfCell,', 'if (!readCell(selfCell,'],
  ['track-self-ignores-position', D, 'fromLive = own === null || own === undefined;', 'fromLive = true;'],
  ['track-self-null-position-used', D, 'fromLive = own === null || own === undefined;', 'fromLive = own === undefined;'],
  ['track-self-undefined-position-used', D, 'fromLive = own === null || own === undefined;', 'fromLive = own === null;'],
  ['track-self-bad-cell-is-a-cell', D, 'if (!live || !readCell(selfCell, fromLive ? live.playerX : own.x, fromLive ? live.playerY : own.y)) return null;', 'if (!live) return null; readCell(selfCell, fromLive ? live.playerX : own.x, fromLive ? live.playerY : own.y);'],
  ['track-hold-stopped-by-observed', D, 'if (held) cell = target.map === live.map ? target : null;', 'if (held) cell = observed && target.map === live.map ? target : null;'],
  ['track-hold-ignores-map', D, 'if (held) cell = target.map === live.map ? target : null;', 'if (held) cell = target;'],
  ['track-hold-not-recognised', D, 'const held = damageHolds.has(target);', 'const held = false;'],
  ['track-self-id-unchecked', D, 'if (finite(mine) && Number(mine) === id) cell = selfCell;', 'if (Number(mine) === id) cell = selfCell;'],
  ['track-self-never', D, 'if (finite(mine) && Number(mine) === id) cell = selfCell;', 'if (false) cell = selfCell;'],
  ['track-actor-ignores-observation', D, 'else if (observed) {\n          let record', 'else {\n          let record'],
  ['track-monster-never', D, "if (record) cell = actorInto('monster', record, id);\n          else if", 'if'],
  ['track-monster-wrong-kind', D, "cell = actorInto('monster', record, id);", "cell = actorInto('player', record, id);"],
  ['track-player-never', D, "else if ((record = recordOf(live.players, id))) cell = actorInto('player', record, id);", ''],
  ['track-player-wrong-kind', D, "(record = recordOf(live.players, id))) cell = actorInto('player', record, id);", "(record = recordOf(live.players, id))) cell = actorInto('monster', record, id);"],
  ['track-no-cell-goes-on', D, 'return cell ? fxSpot(cell.x - selfCell.x, cell.y - selfCell.y, out) : null;', 'return fxSpot(cell.x - selfCell.x, cell.y - selfCell.y, out);'],
  ['track-x-no-camera', D, 'fxSpot(cell.x - selfCell.x,', 'fxSpot(cell.x,'],
  ['track-y-no-camera', D, ', cell.y - selfCell.y) : null', ', cell.y) : null'],
  // #610's "eye: a copy per project", seen where this PR's engine can see it: a spawn that makes no instance.
  ['fxproject-copy-per-project', D, 'get held() { return copy ??= keepDamage(kept); }', 'held: kept && keepDamage(kept)'],
  ['fxspot-x-unzoomed', D, 'frameSpot.x = p.x / ZM;', 'frameSpot.x = p.x;'],
  ['fxspot-y-unzoomed', D, 'frameSpot.y = p.y / ZM;', 'frameSpot.y = p.y;'],
  ['fxspot-axes-swapped', D, 'const p = answerSight(dx, dy, GROUND, undefined);', 'const p = answerSight(dy, dx, GROUND, undefined);'],
  // The map, the position and the owner at the eye.
  ['frame-no-map-sync', Y, 'try { syncFxMap(fx); fx?.update(', 'try { fx?.update('],
  ['map-unknown-undefined', D, 'if (map === undefined || map === null || map === fxMap) return;', 'if (map === null || map === fxMap) return;'],
  ['map-unknown-null', D, 'if (map === undefined || map === null || map === fxMap) return;', 'if (map === undefined || map === fxMap) return;'],
  ['map-same-frees', D, 'if (map === undefined || map === null || map === fxMap) return;', 'if (map === undefined || map === null) return;'],
  ['map-never-remembered', D, 'fxMap = map; fx?.leaveMap(map);', 'fx?.leaveMap(map);'],
  ['map-change-frees-nothing', D, 'fxMap = map; fx?.leaveMap(map);', 'fxMap = map;'],
  ['map-without-engine-throws', D, 'fxMap = map; fx?.leaveMap(map);', 'fxMap = map; fx.leaveMap(map);'],
  ['position-pass-deleted', D, 'origin = given ? spawnSpot(holdGround(position)) : undefined;', 'origin = undefined;'],
  ['position-null-is-a-position', D, 'const given = position !== undefined && position !== null,', 'const given = position !== undefined,'],
  ['position-undefined-is-a-position', D, 'const given = position !== undefined && position !== null,', 'const given = position !== null,'],
  ['position-keeps-the-owner', D, 'const owner = given ? null : entity;', 'const owner = entity;'],
  ['position-loses-the-owner-always', D, 'const owner = given ? null : entity;', 'const owner = null;'],
  ['effect-until-lost', D, 'origin, last.until, last.persistent, cell)', 'origin, undefined, last.persistent, cell)'],
  ['effect-persistent-lost', D, 'origin, last.until, last.persistent, cell)', 'origin, last.until, false, cell)'],
  ['effect-named-counts-only', D, 'return named ? fx.hold(id, owner, tick, related, origin, last.until, last.persistent, cell) : fx.spawn(id, owner, tick, related, origin, cell);', 'return fx.spawn(id, owner, tick, related, origin, cell);'],
  // holdGround.
  ['ground-accepts-bad-cell', D, 'if (!p) return null;\n      syncSight();', 'syncSight();'],
  ['ground-accepts-no-world', D, 'if (!ours && !map) return null;', ''],
  ['ground-not-held', D, '      damageHolds.add(held);\n      return held;', '      return held;'],
  ['ground-without-map', D, 'const held = ours ?? { x: p.x, y: p.y, map: map.map };', 'const held = ours ?? { x: p.x, y: p.y, map: null };'],
  ['destroy-keeps-layer', Y, 'for (const node of [st.under, st.over, st.fx, st.damage]) node?.remove?.();', 'for (const node of [st.under, st.over, st.damage]) node?.remove?.();'],
  ['effect-while-destroyed', D, 'const ready = st.opened && visible() && !st.destroyed && fx;', 'const ready = st.opened && visible() && fx;'],
  // Round 5: frames under sight, in projectDamage's order (M74), and the map a frame goes by.
  ['track-sight-hold-ignored', D, 'if (held && target.sight) return target.map === sightMap ? ', 'if (false) return target.map === sightMap ? '],
  ['track-sight-hold-any-map', D, 'return target.map === sightMap ? fxSpot(target.x - sightX * SIGHT_X, target.y - sightY * SIGHT_Y, out) : null;', 'return fxSpot(target.x - sightX * SIGHT_X, target.y - sightY * SIGHT_Y, out);'],
  ['track-sight-hold-x-no-camera', D, 'fxSpot(target.x - sightX * SIGHT_X,', 'fxSpot(target.x,'],
  ['track-sight-hold-y-no-camera', D, ', target.y - sightY * SIGHT_Y)', ', target.y)'],
  ['track-sight-hold-x-scale', D, 'target.x - sightX * SIGHT_X', 'target.x - sightX'],
  ['track-sight-hold-x-takes-y', D, 'target.x - sightX * SIGHT_X', 'target.x - sightX * SIGHT_Y'],
  ['track-sight-hold-y-scale', D, 'target.y - sightY * SIGHT_Y', 'target.y - sightY'],
  ['track-sight-hold-y-takes-x', D, 'target.y - sightY * SIGHT_Y', 'target.y - sightY * SIGHT_X'],
  ['track-sight-entity-ignored', D, 'const id = held ? NaN : Number(target), seen = sightSelf ? sightEntity(id) : null;', 'const id = held ? NaN : Number(target), seen = null;'],
  ['track-sight-without-self', D, 'const id = held ? NaN : Number(target), seen = sightSelf ? sightEntity(id) : null;', 'const id = held ? NaN : Number(target), seen = sightEntity(id);'],
  ['track-sight-entity-no-branch', D, 'if (seen) { holdOf(seen); return fxSpot(', 'if (false) { holdOf(seen); return fxSpot('],
  ['track-sight-hold-not-followed', D, 'if (seen) { holdOf(seen); return fxSpot(', 'if (seen) { return fxSpot('],
  ['track-sight-entity-x-camera', D, '(seen.x - sightX) * SIGHT_X, (seen.y - sightY) * SIGHT_Y, out); }', 'seen.x * SIGHT_X, (seen.y - sightY) * SIGHT_Y, out); }'],
  ['track-sight-entity-y-camera', D, '(seen.x - sightX) * SIGHT_X, (seen.y - sightY) * SIGHT_Y, out); }', '(seen.x - sightX) * SIGHT_X, seen.y * SIGHT_Y, out); }'],
  ['track-sight-entity-x-scale', D, '(seen.x - sightX) * SIGHT_X, (seen.y - sightY) * SIGHT_Y, out); }', '(seen.x - sightX), (seen.y - sightY) * SIGHT_Y, out); }'],
  ['track-sight-entity-x-takes-y', D, '(seen.x - sightX) * SIGHT_X, (seen.y - sightY) * SIGHT_Y, out); }', '(seen.x - sightX) * SIGHT_Y, (seen.y - sightY) * SIGHT_Y, out); }'],
  ['track-sight-entity-y-scale', D, '(seen.x - sightX) * SIGHT_X, (seen.y - sightY) * SIGHT_Y, out); }', '(seen.x - sightX) * SIGHT_X, (seen.y - sightY), out); }'],
  ['track-sight-entity-y-takes-x', D, '(seen.x - sightX) * SIGHT_X, (seen.y - sightY) * SIGHT_Y, out); }', '(seen.x - sightX) * SIGHT_X, (seen.y - sightY) * SIGHT_X, out); }'],
  ['track-target-raw', D, 'const id = held ? NaN : Number(target),', 'const id = held ? NaN : target,'],
  ['track-self-id-raw', D, 'finite(mine) && Number(mine) === id', 'finite(mine) && mine === id'],
  ['track-observed-unsafe', D, 'const observed = safe(source.observed) !== false;', 'const observed = source.observed?.() !== false;'],
  ['fxspot-offset-not-ground', D, 'const p = answerSight(dx, dy, GROUND, undefined);', 'const p = answerSight(dx, dy, [0, 1, 0], undefined);'],
  ['fxspot-y-from-x', D, 'frameSpot.y = p.y / ZM;', 'frameSpot.y = p.x / ZM;'],
  ['ground-sight-not-synced', D, 'if (!p) return null;\n      syncSight();', 'if (!p) return null;'],
  ['ground-ignores-sight', D, 'const ours = sightSelf ? {', 'const ours = false ? {'],
  ['ground-sight-x-scale', D, 'x: p.x * SIGHT_X,', 'x: p.x,'],
  ['ground-sight-x-takes-y', D, 'x: p.x * SIGHT_X,', 'x: p.x * SIGHT_Y,'],
  ['ground-sight-y-scale', D, 'y: p.y * SIGHT_Y,', 'y: p.y,'],
  ['ground-sight-y-takes-x', D, 'y: p.y * SIGHT_Y,', 'y: p.y * SIGHT_X,'],
  ['ground-sight-not-marked', D, '{ sight: true, x: p.x', '{ x: p.x'],
  ['ground-sight-wrong-map', D, 'y: p.y * SIGHT_Y, map: sightMap }', 'y: p.y * SIGHT_Y, map: null }'],
  ['spawn-spot-loses-hold', D, 'return p && { x: p.x, y: p.y, held };', 'return p && { x: p.x, y: p.y };'],
  ['map-name-sight-not-synced', D, 'function fxMapName() {\n      syncSight();', 'function fxMapName() {'],
  ['map-name-ignores-sight', D, 'return sightMapName ?? safe(source.live)?.map;', 'return safe(source.live)?.map;'],
  ['map-name-unsafe-live', D, 'return sightMapName ?? safe(source.live)?.map;', 'return sightMapName ?? source.live()?.map;'],
  ['map-sync-reads-lane-when-idle', D, 'const map = fx?.busy() ? fxMapName() : sightMapName ?? safe(source.live)?.map;', 'const map = fxMapName();'],
  ['map-sync-busy-stale', D, 'const map = fx?.busy() ? fxMapName() : sightMapName ?? safe(source.live)?.map;', 'const map = sightMapName ?? safe(source.live)?.map;'],
  ['engine-busy-always', E, 'busy: () => active.length > 0,', 'busy: () => true,'],
  ['engine-busy-never', E, 'busy: () => active.length > 0,', 'busy: () => false,'],
  // MINOR-1.
  // The three guards overlap on purpose (review R2 MINOR-1), so they die together; each alone is in EQUIVALENT_MUTANTS.
  ['stop-in-update-all-guards-off', E, '&& !active[n].failed && !active[n].dead)', '&& !active[n].failed)', [['instance.failed = false; instance.effectId', 'instance.effectId'], ["i.texturePath = ''; i.token = 0;", "i.texturePath = '';"]]],
  // MINOR-2.
  ['map-of-only-names', E, 'held?.map?.name ?? held?.map;', 'held?.map;'],
  ['map-of-only-objects', E, 'held?.map?.name ?? held?.map;', 'held?.map?.name;'],
  // Review R3 MINOR-4: the two its cases did not reach.
  ['x-fxmap-live-first-idle', D, 'fxMapName() : sightMapName ?? safe(source.live)?.map;', 'fxMapName() : safe(source.live)?.map ?? sightMapName;'],
  ['x-ground-any-sight-map', D, 'const ours = sightSelf ? {', 'const ours = sightMapName ? {'],
  // R6: the sound follows EffectManager.js:735 (a new map does not take it back); only this eye's close silences it.
  ['sound-stays-valid', E, 'validNow = () => alive() && enabled() && era === closes;', 'validNow = () => true;'],
  ['sound-ignores-enabled', E, '() => alive() && enabled() && era === closes;', '() => alive() && era === closes;'],
  ['sound-outlives-close', E, '() => alive() && enabled() && era === closes;', '() => alive() && enabled();'],
  ['reset-forgets-closes', E, '      if (!keepSounds) closes++;\n', ''],
  ['reset-always-keeps-sounds', E, 'if (!keepSounds) closes++;', 'if (false) closes++;'],
  ['free-ends-sounds', E, 'free: () => clear(true),', 'free: () => clear(),'],
  ['clear-keeps-sounds', E, 'clear: () => clear(), free:', 'clear: () => clear(true), free:'],
  ['eye-free-is-clear', Y, '{ fx.free(); fx.preload(); }', '{ fx.clear(); fx.preload(); }'],
  ['sound-voided-by-map', E, 'const era = validEra = closes; validNow = () => alive() && enabled() && era === closes;', 'const era = validEra = closes, gen = generation; validNow = () => alive() && enabled() && era === closes && gen === generation;'],
  // MINOR-4.
  ['replay-at-until', E, 'if (i.failed || !i.cycle || t >= i.hardEnd) { retire(i); continue; }', 'if (i.failed || !i.cycle || over(i, t, i.hardEnd)) { retire(i); continue; }'],
  // MINOR-5.
  ['missing-no-slash-norm', E, 'missingFiles.has(norm(`data/wav/${name}.wav`))', 'missingFiles.has(`data/wav/${name}.wav`.toLowerCase())'],
  ['missing-first-ref-only', E, 'for (const ref of item.refs) {', 'for (const ref of item.refs.slice(0, 1)) {'],
  ['mesh-tries-before-the-cache', G, 'let found = meshes.get(key);\n      if (found) return found;\n', 'if (meshFailures >= MESH_TRIES) return null;\n      let found = meshes.get(key);\n      if (found) return found;\n'],
].map(([name, file, from, to, more]) => ({ name, file, from, to, more }));
// Judged equivalent, each with a public attempt at the counterexample: every "FX" case of test-g211-fx-eye.mjs runs under it, plus the attempt named in REPORT.md. Not in the kill table.
export const EQUIVALENT_MUTANTS = [
  // reset drops every instance and removes every asset right after: nothing is left to hold a reference.
  ['close-engine-keeps-instances', E, 'for (const i of active) release(i);\n      active.length = before.length', 'active.length = before.length'],
  // A span of exactly 1000 ms gives age / 1000 === age / span.
  ['grow-span-boundary', E, 'const grow = span > 1000 ?', 'const grow = span >= 1000 ?'],
  // MINOR-1's three guards each cover the same stale slot: any two left keep the case green. All three off is stop-in-update-all-guards-off, which dies.
  ['stop-in-update-finds-the-retired', E, '&& !active[n].failed && !active[n].dead)', '&& !active[n].failed)'],
  ['pool-keeps-failed', E, 'instance.failed = false; instance.effectId', 'instance.effectId'],
  ['reset-keeps-token', E, "i.texturePath = ''; i.token = 0;", "i.texturePath = '';"],
].map(([name, file, from, to]) => ({ name, file, from, to }));

// The children report in TAP, which prints each failure's failureType as soon as the case ends (spec keeps it for the summary, after the child is gone).
const FIRST_FAILURE = /^(?:\u2716 |not ok \d+ - )(FX hook .*?)(?: \(\d|$)/mu, FAILURE_DONE = /^(?:not ok \d+ - FX hook [^\n]*\n(?: {2}[^\n]*\n)*? {2}\.\.\.$|\u2716 FX hook )/mu;
// A case that failed for a reason of its own machine says nothing about the mutant: out of time, an error nobody awaited, no memory or files, a browser gone.
const ENVIRONMENT = /failureType: '(?:testTimeoutFailure|uncaughtException|unhandledRejection)'|\b(?:ENOMEM|EMFILE|ECONNRESET)\b|heap out of memory|Target page, context or browser has been closed|[Bb]rowser has (?:been closed|disconnected)/u;
const GB = 1024 ** 3;
const KILLERS = JSON.parse(readFileSync(new URL('./odin-fx-hook-killers.json', import.meta.url), 'utf8'));
// --max-old-space-size bounds the V8 heap only, and one mutant grew to 39.5 GB under it, so the size of the process itself is what is watched.
const MEMHOG_BYTES = 2 * GB, MIN_FREE_BYTES = 3 * GB, WATCH_MS = 1000, BLIND_READS = 5, MUTANT_MS = 120000;
function readRss(pid) {
  const [file, args] = process.platform === 'win32' ? ['tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']] : ['ps', ['-o', 'rss=', '-p', String(pid)]];
  return new Promise(resolve => execFile(file, args, { windowsHide: true, timeout: 5000 }, (error, stdout) => {
    const kb = process.platform === 'win32' ? /"([\d,.\s]+?)\s*K"\s*$/.exec(stdout)?.[1] : stdout;
    const digits = error ? '' : String(kb ?? '').replace(/\D/g, '');
    resolve(digits ? Number(digits) * 1024 : null);
  }));
}
// Every breach kills at once and names itself; reads that overlap are skipped so a slow machine cannot pile them up.
export function watchMemory(child, breach, { rss = readRss, free = freemem } = {}) {
  let reading = false, blind = 0, peak = 0;
  const timer = setInterval(async () => {
    const available = free();
    if (available < MIN_FREE_BYTES) return breach(`LOW_MEMORY free=${(available / GB).toFixed(2)}GB`);
    if (reading) return;
    reading = true;
    const bytes = await rss(child.pid);
    reading = false;
    if (bytes === null) { if (++blind >= BLIND_READS) breach(`WATCHDOG_BLIND ${blind} reads`); return; }
    blind = 0;
    peak = Math.max(peak, bytes);
    if (bytes > MEMHOG_BYTES) breach(`MEMHOG rss=${(bytes / GB).toFixed(2)}GB`);
  }, WATCH_MS);
  return { stop() { clearInterval(timer); }, peak: () => peak };
}
function runOne(mutant, pattern = '^FX hook ', limits = {}) {
  const hook = limits.record ? RECORD_HOOK : mutant ? `
    import { registerHooks } from 'node:module';
    const mutant = ${JSON.stringify(mutant)};
    registerHooks({ load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (!new URL(url).pathname.endsWith(mutant.file)) return result;
      const source = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString('utf8');
      if (source.split(mutant.from).length !== 2) { console.log('MUTANT_ANCHOR_DRIFT ' + mutant.name); process.exit(3); }
      console.log('MUTANT_APPLIED ' + mutant.name);
      let text = source.replace(mutant.from, () => mutant.to);
      for (const [from, to] of mutant.more ?? []) { if (text.split(from).length !== 2) { console.log('MUTANT_ANCHOR_DRIFT ' + mutant.name); process.exit(3); } text = text.replace(from, () => to); }
      return { ...result, source: text };
    } });` : '';
  const args = [...(hook ? ['--import', 'data:text/javascript,' + encodeURIComponent(hook)] : []), '--test-reporter=tap', '--test-name-pattern', pattern, 'scripts/test-g211-fx-eye.mjs'];
  const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=1024', ...(limits.record ? { G211_LOADED_FILES: limits.record } : {}) };
  delete env.NODE_TEST_CONTEXT;
  return new Promise(resolve => {
    const child = spawn(process.execPath, args, { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', timedOut = false, stopped = false, invalid = '';
    const settled = () => stopped || timedOut || invalid;
    const watch = watchMemory(child, reason => { if (settled()) return; invalid = reason; child.kill('SIGKILL'); }, limits);
    // The first failed case settles the mutant once its reason is printed; the rest of the cases would only cost time.
    const collect = chunk => { if (output.length < 4 * 1024 * 1024) output += chunk; if (mutant && !mutant.keepGoing && !settled() && FAILURE_DONE.test(output)) { stopped = true; child.kill(); } };
    child.stdout.on('data', collect); child.stderr.on('data', collect);
    const timer = setTimeout(() => { if (settled()) return; timedOut = true; child.kill(); }, limits.ms ?? MUTANT_MS);
    child.on('close', (status, signal) => { clearTimeout(timer); watch.stop(); resolve({ status, signal, output, timedOut, stopped, invalid, peak: watch.peak() }); });
  });
}
// Control first: a red baseline must not pass for a kill.
// It also says what the cases load, which is what the skip decision's input list has to cover.
export async function runControl() {
  const folder = mkdtempSync(join(tmpdir(), 'g211-fx-hook-')), record = join(folder, 'loaded.txt');
  writeFileSync(record, '');
  try {
    const child = await runOne(null, undefined, { record });
    return { ...child, loaded: readFileSync(record, 'utf8').split('\n').filter(Boolean) };
  } finally { rmSync(folder, { recursive: true, force: true }); }
}
export function attempt(mutant) { return runOne({ ...mutant, keepGoing: true }, '^FX '); }
// One case of the table, for the runner's own checks.
export function runCase(mutant, name, limits = {}) { return runOne(mutant, `^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, limits); }
// KILLED is a case that failed against an applied mutant, SURVIVED a clean exit. Anything else says nothing about the mutant, so it is INVALID with its reason.
// By exclusion: a failure of the environment is INVALID, any other failed case a kill. Requiring an AssertionError would lose the TypeErrors mutants really cause (review R3: 3 of 104).
export function classify(mutant, child) {
  const invalid = reason => ({ verdict: 'INVALID', reason, by: reason });
  if (child.invalid) return invalid(child.invalid);
  if (child.timedOut) return invalid('TIMEOUT');
  if (child.output.includes('MUTANT_ANCHOR_DRIFT')) return { verdict: 'ANCHOR_DRIFT', reason: '', by: '' };
  if (!child.output.includes('MUTANT_APPLIED ' + mutant.name)) return invalid('NOT_APPLIED');
  const environment = ENVIRONMENT.exec(child.output)?.[0];
  if (environment) return invalid(`ENVIRONMENT ${environment}`);
  const failed = FIRST_FAILURE.exec(child.output)?.[1] ?? '';
  if (failed && (child.stopped || child.status === 1)) return /SyntaxError|ReferenceError/.test(child.output) ? invalid('BROKEN_MUTANT') : { verdict: 'KILLED', reason: '', by: failed };
  if (child.status === 0 && !child.signal && !failed) return { verdict: 'SURVIVED', reason: '', by: '' };
  return invalid(child.signal ? `SIGNAL ${child.signal}` : `EXIT ${child.status}`);
}
export async function runMutants(list, report, width = 2, limits = {}) {
  const available = (limits.free ?? freemem)();
  if (available < MIN_FREE_BYTES) throw new Error(`LOW_MEMORY a batch needs 3 GB available, found ${(available / GB).toFixed(2)} GB`);
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, 2) }, async () => {
    while (next < list.length) {
      const mutant = list[next++], killer = KILLERS[mutant.name];
      let child = killer ? await runOne(mutant, `^${killer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, limits) : null;
      const quick = !!child && classify(mutant, child).verdict === 'KILLED';
      // Renamed, or no longer the case that catches it: only the whole set can say it survived.
      if (!quick) child = await runOne(mutant, undefined, limits);
      const result = { name: mutant.name, ...classify(mutant, child), status: child.status, signal: child.signal, peak: child.peak, quick };
      results.push(result);
      report(result);
    }
  }));
  return results;
}
// Fake mutants on the real path: the same child, hook and watchdog as the table.
const ANCHOR = 'const LIMIT';
const fake = (name, code) => ({ name, file: E, from: ANCHOR, to: `${code};\n${ANCHOR}` });
const PAUSE = 'const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);';
const HOG = `{ ${PAUSE} const held = []; for (let n = 0; n < 48; n++) { held.push(Buffer.alloc(64 * 1024 * 1024, 1)); pause(100); } pause(20000); process.exit(0); }`;
const HANG = `{ ${PAUSE} pause(600000); }`;
const APPLIED = 'MUTANT_APPLIED m', FAILED = `${APPLIED}\n\u2716 FX hook a (1ms)`;
const CLASSIFY_ROWS = [
  [{ invalid: 'MEMHOG rss=2.10GB', output: FAILED, status: 1 }, 'INVALID', 'MEMHOG rss=2.10GB'],
  [{ timedOut: true, output: APPLIED, status: null, signal: 'SIGTERM' }, 'INVALID', 'TIMEOUT'],
  [{ output: APPLIED, status: 134 }, 'INVALID', 'EXIT 134'],
  [{ output: FAILED, status: 134 }, 'INVALID', 'EXIT 134'],
  [{ output: APPLIED, status: null, signal: 'SIGSEGV' }, 'INVALID', 'SIGNAL SIGSEGV'],
  [{ output: FAILED, status: null, signal: 'SIGSEGV' }, 'INVALID', 'SIGNAL SIGSEGV'],
  [{ output: APPLIED, status: 1 }, 'INVALID', 'EXIT 1'],
  [{ output: `${FAILED}\nReferenceError: x`, status: 1 }, 'INVALID', 'BROKEN_MUTANT'],
  [{ output: 'no marker', status: 0 }, 'INVALID', 'NOT_APPLIED'],
  [{ output: 'MUTANT_ANCHOR_DRIFT m', status: 3 }, 'ANCHOR_DRIFT', ''],
  [{ output: FAILED, status: 1 }, 'KILLED', ''],
  [{ output: FAILED, status: null, signal: 'SIGTERM', stopped: true }, 'KILLED', ''],
  [{ output: APPLIED, status: 0 }, 'SURVIVED', ''],
  [{ output: tapFailure('testCodeFailure', 'TypeError'), status: 1 }, 'KILLED', ''],
  [{ output: tapFailure('testCodeFailure', 'AssertionError'), status: null, signal: 'SIGTERM', stopped: true }, 'KILLED', ''],
  [{ output: tapFailure('uncaughtException'), status: 1 }, 'INVALID', "ENVIRONMENT failureType: 'uncaughtException'"],
  [{ output: tapFailure('unhandledRejection'), status: 1 }, 'INVALID', "ENVIRONMENT failureType: 'unhandledRejection'"],
  [{ output: tapFailure('testTimeoutFailure'), status: 1 }, 'INVALID', "ENVIRONMENT failureType: 'testTimeoutFailure'"],
  [{ output: tapFailure('testCodeFailure', 'Error', 'ENOMEM: not enough memory, read'), status: 1 }, 'INVALID', 'ENVIRONMENT ENOMEM'],
  [{ output: tapFailure('testCodeFailure', 'Error', 'EMFILE: too many open files'), status: 1 }, 'INVALID', 'ENVIRONMENT EMFILE'],
  [{ output: `${FAILED}\nFATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory`, status: 1 }, 'INVALID', 'ENVIRONMENT heap out of memory'],
  [{ output: tapFailure('testCodeFailure', 'Error', 'page.evaluate: Target page, context or browser has been closed'), status: 1 }, 'INVALID', 'ENVIRONMENT Target page, context or browser has been closed'],
];
function tapFailure(type, name = 'Error', error = 'x') { return `${APPLIED}\nnot ok 3 - FX hook a\n  ---\n  failureType: '${type}'\n  error: '${error}'\n  name: '${name}'\n  ...\n`; }
// Review R3's table, each row on a real child running one real case: the fake edits that case and nothing else.
const PROBE_CASE = 'FX hook a random sound on a typed row plays at every run', PROBE_HEAD = `behavior('${PROBE_CASE}', async mount => {`;
const probe = (name, code) => ({ name, file: '/scripts/lib/odin-fx-hook-cases.mjs', from: PROBE_HEAD, to: `${PROBE_HEAD}\n    ${code}` });
const LATER = 'await new Promise(resolve => setTimeout(resolve, 50));';
export const ENVIRONMENT_CHILDREN = [
  { label: 'a no-op mutant and an exception thrown from a timer', mutant: probe('env-uncaught', `setTimeout(() => { throw new Error('injected'); }, 0); ${LATER}`), verdict: 'INVALID', reason: /^ENVIRONMENT failureType: 'uncaughtException'$/ },
  { label: 'a no-op mutant and a promise nobody awaits rejecting', mutant: probe('env-rejection', `void Promise.reject(new Error('injected')); ${LATER}`), verdict: 'INVALID', reason: /^ENVIRONMENT failureType: 'unhandledRejection'$/ },
  { label: 'a case out of time', mutant: probe('env-case-timeout', 'await new Promise(resolve => setTimeout(resolve, 60000));'), verdict: 'INVALID', reason: /^ENVIRONMENT failureType: 'testTimeoutFailure'$/ },
  { label: 'no memory', mutant: probe('env-enomem', "throw Object.assign(new Error('ENOMEM: not enough memory, read'), { code: 'ENOMEM' });"), verdict: 'INVALID', reason: /^ENVIRONMENT ENOMEM$/ },
  { label: 'no file handles', mutant: probe('env-emfile', "throw Object.assign(new Error('EMFILE: too many open files, open'), { code: 'EMFILE' });"), verdict: 'INVALID', reason: /^ENVIRONMENT EMFILE$/ },
  { label: 'exit 1 after a heap out of memory', mutant: probe('env-heap', "console.error('FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory'); throw new Error('the child died');"), verdict: 'INVALID', reason: /^ENVIRONMENT heap out of memory$/ },
  { label: 'a browser that is gone', mutant: probe('env-browser', "throw new Error('page.evaluate: Target page, context or browser has been closed');"), verdict: 'INVALID', reason: /^ENVIRONMENT Target page, context or browser has been closed$/ },
  { label: 'exit 1 with no failed case', mutant: probe('env-exit', 'process.exit(1);'), verdict: 'INVALID', reason: /^EXIT 1$/ },
  { label: 'a no-op mutant and nothing wrong', mutant: probe('env-none', 'void 0;'), verdict: 'SURVIVED', reason: /^$/ },
  { label: 'a mutant that really breaks the case with a TypeError', mutant: probe('env-type-error', 'null.x;'), verdict: 'KILLED', reason: /^$/ },
].map(row => ({ ...row, run: () => runCase(row.mutant, PROBE_CASE) }));
const REAL_CHILDREN = [
  { label: '3 GB outside the heap is a MEMHOG', mutant: fake('self-hog', HOG), limits: {}, reason: /^MEMHOG rss=/ },
  // What really blew up: a failed assertion holding the fake DOM, 0.11 to 2.42 GB in 9 s before a line of output. A bare no-remove mutant stays at 0.11 GB.
  { label: 'a failure that inspects the fake DOM is invalid', mutant: { name: 'self-inspect', file: '/scripts/lib/odin-fx-hook-life-cases.mjs', from: "assert.equal(layer.parentNode === null, true, 'T3: destroy takes it out');", to: "assert.equal(layer, null, 'held');" }, limits: {}, reason: /^(MEMHOG rss=|EXIT 134$)/ },
  { label: 'an abort is invalid', mutant: fake('self-abort', 'process.abort()'), limits: {}, reason: /^(EXIT 134|SIGNAL SIGABRT)$/ },
  { label: 'a crash exit is invalid', mutant: fake('self-exit', 'process.exit(7)'), limits: {}, reason: /^EXIT 7$/ },
  { label: 'a hang is invalid', mutant: fake('self-hang', HANG), limits: { ms: 8000 }, reason: /^TIMEOUT$/ },
  { label: 'a machine short of memory is invalid', mutant: fake('self-low', HANG), limits: { free: (() => { let calls = 0; return () => (++calls === 1 ? 4 * GB : GB); })() }, reason: /^LOW_MEMORY/ },
  { label: 'a watchdog that cannot read is invalid', mutant: fake('self-blind', HANG), limits: { rss: async () => null }, reason: /^WATCHDOG_BLIND/ },
];
async function selfTest() {
  const available = freemem();
  if (available < 6 * GB) { console.log(`NOT_RUN available ${(available / GB).toFixed(2)} GB, needs 6`); return 2; }
  const results = [];
  const check = (ok, line) => { console.log(`${ok ? 'ok' : 'FAIL'} ${line}`); results.push(ok); };
  for (const [child, verdict, reason] of CLASSIFY_ROWS) {
    const got = classify({ name: 'm' }, child);
    check(got.verdict === verdict && got.reason === reason, `classify ${JSON.stringify(child)} -> ${got.verdict} ${got.reason}`);
  }
  for (const { label, mutant, limits, reason } of REAL_CHILDREN) {
    let lowest = freemem();
    const sampler = setInterval(() => { lowest = Math.min(lowest, freemem()); }, 100);
    const [result] = await runMutants([mutant], () => {}, 1, limits);
    clearInterval(sampler);
    check(result.verdict === 'INVALID' && reason.test(result.reason) && lowest >= MIN_FREE_BYTES, `${label}: ${result.verdict} ${result.reason} status=${result.status} signal=${result.signal} peak=${(result.peak / GB).toFixed(2)}GB lowestFree=${(lowest / GB).toFixed(2)}GB`);
  }
  const refused = await runMutants([], () => {}, 1, { free: () => GB }).then(() => false, error => error.message.startsWith('LOW_MEMORY'));
  check(refused, 'a batch under 3 GB does not start');
  const started = Date.now();
  await runMutants(Array.from({ length: 3 }, (_, n) => fake(`self-width-${n}`, `{ ${PAUSE} pause(6000); process.exit(7); }`)), () => {}, 8);
  check(Date.now() - started >= 12000, `eight asked, two run: three 6 s children took ${Date.now() - started} ms`);
  const [real] = await runMutants(HOOK_MUTANTS.filter(mutant => mutant.name === 'destroy-keeps-layer'), () => {}, 1);
  check(real.verdict === 'KILLED' && real.peak < MEMHOG_BYTES, `destroy-keeps-layer dies by a case: ${real.verdict} by=${real.by} peak=${(real.peak / GB).toFixed(2)}GB`);
  const failed = results.filter(ok => !ok).length;
  console.log(`SELF_TEST ${results.length - failed}/${results.length}`);
  return failed ? 1 : 0;
}
function writeKillers(logs) {
  const known = new Map();
  for (const log of logs) for (const line of readFileSync(log, 'utf8').split('\n')) {
    const found = /^KILLED (\S+) status=\S+ by=(.*?)(?: quick=\S+)?(?: peakGB=\S+)?$/.exec(line.trim());
    if (found) known.set(found[1], found[2]);
  }
  const table = Object.fromEntries(HOOK_MUTANTS.filter(mutant => known.has(mutant.name)).map(mutant => [mutant.name, known.get(mutant.name)]));
  writeFileSync(new URL('./odin-fx-hook-killers.json', import.meta.url), JSON.stringify(table, null, 1) + '\n');
  console.log(`KILLERS ${Object.keys(table).length} of ${HOOK_MUTANTS.length}`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === '--self-test') process.exitCode = await selfTest();
  if (process.argv[2] === '--write-killers') writeKillers(process.argv.slice(3));
}
