// M36 table for FX-HOOK: every decision of the functions it changed, one line deleted or one condition changed, in memory through Node's module loader. Run by scripts/test-g211-fx-hook-browser.mjs.
// A mutant runs every "FX hook" case of scripts/test-g211-fx-eye.mjs, which all enter through eye.effect/eye.stop/open/close. At most two at a time; a mutant out of time is recorded and the next one runs.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const E = '/ops/ro-stack/dashboard/odin-fx-engine.mjs', G = '/ops/ro-stack/dashboard/odin-fx-gl.mjs', Y = '/ops/ro-stack/dashboard/odin-eye.js', D = '/ops/ro-stack/dashboard/odin-eye-damage.js';
const root = fileURLToPath(new URL('../../', import.meta.url));

export const HOOK_MUTANTS = [
  // Attached or held.
  ['project-ignores-attached', E, 'instance.attached ? undefined : instance.held', 'instance.held'],
  ['anchor-ignores-attached', E, 'const held = instance.attached ? null : instance.held,', 'const held = instance.held,'],
  ['attached-without-entity-null', E, '!!d.attachedEntity && entity !== null && entity !== undefined', '!!d.attachedEntity && entity !== undefined'],
  ['attached-without-entity-undefined', E, '!!d.attachedEntity && entity !== null && entity !== undefined', '!!d.attachedEntity && entity !== null'],
  ['attached-ignores-row', E, '!!d.attachedEntity && entity !== null && entity !== undefined', 'entity !== null && entity !== undefined'],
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
  ['sound-stays-valid', E, '() => enabled() && gen === generation', '() => true'],
  ['sound-ignores-generation', E, '() => enabled() && gen === generation', '() => enabled()'],
  // place: life.
  ['expiry-ignores-until', E, 'expiry = bounded ? until : persistent ? Infinity : startTick + LIMIT.lifetime', 'expiry = persistent ? Infinity : startTick + LIMIT.lifetime'],
  ['expiry-ignores-persistent', E, 'expiry = bounded ? until : persistent ? Infinity : startTick + LIMIT.lifetime', 'expiry = bounded ? until : startTick + LIMIT.lifetime'],
  ['bounded-accepts-infinity', E, 'bounded = Number.isFinite(until)', 'bounded = until !== undefined'],
  ['place-ignores-enabled', E, '!enabled() || !Number.isFinite(startTick) || expiry <= now()', '!Number.isFinite(startTick) || expiry <= now()'],
  ['place-accepts-bad-tick', E, '!enabled() || !Number.isFinite(startTick) || expiry <= now()', '!enabled() || expiry <= now()'],
  ['place-expiry-deleted', E, '!enabled() || !Number.isFinite(startTick) || expiry <= now()', '!enabled() || !Number.isFinite(startTick)'],
  ['place-expiry-off-by-one', E, 'expiry <= now()) return 0;', 'expiry < now()) return 0;'],
  // place: rows.
  ['missing-files-ignored', E, '      if (missing) {\n        for (const path of missing) report', '      if (false) {\n        for (const path of missing) report'],
  ['missing-files-unreported', E, "for (const path of missing) report('missing-asset', path);", ''],
  ['undefined-effect-unreported', E, "report('undefined-effect', effectId); return 0;", 'return 0;'],
  ['position-not-used', E, 'const origin = position === undefined ? project(entity, ZERO) : position;', 'const origin = project(entity, ZERO);'],
  ['position-required', E, 'const origin = position === undefined ? project(entity, ZERO) : position;', 'const origin = position;'],
  ['no-origin-accepted', E, 'if (!point(origin)) return 0;', 'if (!origin) return 0;'],
  ['untyped-row-always-plays', E, 'd.type === undefined ? !d.wav :', 'd.type === undefined ? false :'],
  ['untyped-row-skipped', E, 'd.type === undefined ? !d.wav :', 'd.type === undefined ? true :'],
  ['cylinder-row-skipped', E, " && d.type !== 'CYLINDER' && ", ' && '],
  ['str-row-skipped', E, "d.type !== 'STR' && d.type !== '3D'", "d.type !== '3D'"],
  ['three-d-row-skipped', E, "d.type !== 'STR' && d.type !== '3D'", "d.type !== 'STR'"],
  ['two-d-any-effect', E, "!(String(effectId) === '1' && d.type === '2D')", "d.type !== '2D'"],
  ['two-d-effect-one-any-type', E, "!(String(effectId) === '1' && d.type === '2D')", "String(effectId) !== '1'"],
  ['second-position-accepted', E, "if (d.fromSrc || d.toSrc) { report('secondary-position-required', effectId); continue; }", ''],
  ['from-src-accepted', E, 'if (d.fromSrc || d.toSrc)', 'if (d.toSrc)'],
  ['to-src-accepted', E, 'if (d.fromSrc || d.toSrc)', 'if (d.fromSrc)'],
  ['duplicate-cap', E, 'Math.min(999, d.duplicate === -1', 'Math.min(9999, d.duplicate === -1'],
  ['duplicate-minus-one', E, 'd.duplicate === -1 ? 999 :', 'd.duplicate === -1 ? 1 :'],
  ['duplicate-floor', E, 'Math.max(1, num(d.duplicate, 1))', 'num(d.duplicate, 1)'],
  ['loops-without-token', E, 'const loops = !!token && !!(d.repeat ?? persistent);', 'const loops = !!(d.repeat ?? persistent);'],
  ['loops-ignores-row', E, '!!(d.repeat ?? persistent)', '!!persistent'],
  ['loops-ignores-caller', E, '!!(d.repeat ?? persistent)', '!!d.repeat'],
  ['sound-row-makes-instance', E, "if (d.type === undefined) { sound(d, startTick + num(d.timeBetweenDupli, 200) * n + num(d.delayWav), d.rand ? Math.round(range(d.rand)) : null); continue; }", ''],
  ['sound-row-ignores-gap', E, 'if (d.type === undefined) { sound(d, startTick + num(d.timeBetweenDupli, 200) * n +', 'if (d.type === undefined) { sound(d, startTick +'],
  ['sound-row-gap-default', E, 'if (d.type === undefined) { sound(d, startTick + num(d.timeBetweenDupli, 200)', 'if (d.type === undefined) { sound(d, startTick + num(d.timeBetweenDupli, 100)'],
  ['sound-row-ignores-delay', E, 'n + num(d.delayWav), d.rand ?', 'n, d.rand ?'],
  ['sound-row-ignores-roll', E, 'n + num(d.delayWav), d.rand ? Math.round(range(d.rand)) : null); continue; }', 'n + num(d.delayWav), null); continue; }'],
  ['cap-ignores-until', E, 'const hardEnd = bounded ? until : loops ? Infinity : startTick + LIMIT.lifetime;', 'const hardEnd = loops ? Infinity : startTick + LIMIT.lifetime;'],
  ['cap-ignores-loop', E, 'const hardEnd = bounded ? until : loops ? Infinity : startTick + LIMIT.lifetime;', 'const hardEnd = bounded ? until : startTick + LIMIT.lifetime;'],
  ['cap-always-unbounded', E, 'const hardEnd = bounded ? until : loops ? Infinity : startTick + LIMIT.lifetime;', 'const hardEnd = bounded ? until : Infinity;'],
  ['str-takes-row-duration', E, "const duration = d.type !== 'STR' && d.duration > 0 ?", 'const duration = d.duration > 0 ?'],
  ['duration-ignores-row', E, "const duration = d.type !== 'STR' && d.duration > 0 ? d.duration : bounded", 'const duration = bounded'],
  ['no-duration-ignores-until', E, 'd.duration : bounded ? until - start : LIMIT.lifetime;', 'd.duration : LIMIT.lifetime;'],
  ['late-duplicate-created', E, 'if (start >= end || now() >=', 'if (now() >='],
  ['loop-finished-before-now-skipped', E, 'now() >= (loops ? hardEnd : end)', 'now() >= end'],
  ['one-shot-finished-before-now-started', E, 'now() >= (loops ? hardEnd : end)', 'now() >= hardEnd'],
  ['token-not-stored', E, 'instance.token = token; instance.cycle', 'instance.cycle'],
  ['never-replays', E, 'instance.cycle = loops ? duration : 0;', 'instance.cycle = 0;'],
  ['always-replays', E, 'instance.cycle = loops ? duration : 0;', 'instance.cycle = duration;'],
  ['choice-not-stored', E, '            instance.choice = choice;\n            if (d.wav)', '            if (d.wav)'],
  ['typed-row-silent', E, 'if (d.wav) sound(d, startTick + num(d.timeBetweenDupli, 200) * n + num(d.delayWav), choice);', ''],
  ['typed-row-ignores-delay', E, 'if (d.wav) sound(d, startTick + num(d.timeBetweenDupli, 200) * n + num(d.delayWav), choice);', 'if (d.wav) sound(d, startTick + num(d.timeBetweenDupli, 200) * n, choice);'],
  ['cylinder-not-prepared-as-cylinder', E, "else if (d.type === 'CYLINDER') prepareCylinder(instance, choice); else prepareSprite", 'else prepareSprite'],
  ['failed-instance-kept', E, 'if (instance.failed) { retire(instance); continue; }\n          active.push', 'active.push'],
  // hold, stop, replay, spawn.
  ['token-without-instance', E, 'return { count, token: count ? token : null };', 'return { count, token };'],
  ['stop-accepts-no-token', E, 'if (!(token > 0)) return 0;', ''],
  ['stop-retires-the-others', E, 'if (i.token === token) retire(i); else active[kept++] = i;', 'if (i.token !== token) retire(i); else active[kept++] = i;'],
  ['stop-does-not-retire', E, 'if (i.token === token) retire(i); else active[kept++] = i;', 'if (i.token !== token) active[kept++] = i;'],
  ['stop-keeps-the-list', E, '      active.length = kept;\n      return total - kept;', '      return total - kept;'],
  ['stop-reports-nothing', E, 'return total - kept;', 'return 0;'],
  ['replay-from-the-frame', E, 'instance.start += instance.cycle * Math.floor((t - instance.start) / instance.cycle);', 'instance.start = t;'],
  ['replay-one-step', E, 'instance.start += instance.cycle * Math.floor((t - instance.start) / instance.cycle);', 'instance.start += instance.cycle;'],
  ['replay-ignores-cap', E, 'instance.end = Math.min(instance.hardEnd, instance.start + instance.cycle);', 'instance.end = instance.start + instance.cycle;'],
  ['replay-silent', E, 'if (instance.d.wav) sound(instance.d, instance.start + num(instance.d.delayWav), instance.choice);', ''],
  ['replay-sound-ignores-delay', E, 'sound(instance.d, instance.start + num(instance.d.delayWav), instance.choice)', 'sound(instance.d, instance.start, instance.choice)'],
  ['replay-sound-loses-roll', E, 'sound(instance.d, instance.start + num(instance.d.delayWav), instance.choice)', 'sound(instance.d, instance.start + num(instance.d.delayWav), null)'],
  ['str-loop-keeps-placeholder', E, 'if (instance.cycle) instance.cycle = length;', ''],
  ['str-always-loops', E, 'if (instance.cycle) instance.cycle = length;', 'instance.cycle = length;'],
  ['pooled-command-keeps-mesh', E, 'cmd.visible = false; cmd.mesh = null;', 'cmd.visible = false;'],
  // update.
  ['expired-loop-not-judged', E, 'if (i.failed || !i.cycle || t >= i.hardEnd) { retire(i); continue; }', 'if (i.failed || !i.cycle) { retire(i); continue; }'],
  ['expired-one-shot-replays', E, 'if (i.failed || !i.cycle || t >= i.hardEnd) { retire(i); continue; }', 'if (i.failed || t >= i.hardEnd) { retire(i); continue; }'],
  ['until-expiry-deleted', E, 'if (i.failed || t >= i.end) {', 'if (i.failed) {'],
  ['failed-loop-replays', E, 'if (i.failed || !i.cycle || t >= i.hardEnd) { retire(i); continue; }', 'if (!i.cycle || t >= i.hardEnd) { retire(i); continue; }'],
  ['replay-not-called', E, '          replay(i, t);\n', ''],
  ['frame-ignores-cylinder', E, "else if (i.d.type === 'CYLINDER') cylinderFrame(i, t); else spriteFrame(i, t);", 'else spriteFrame(i, t);'],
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
  ['restore-keeps-flag', G, 'onCylinder = false; boundMesh = null; }\n    // One program', 'boundMesh = null; }\n    // One program'],
  ['restore-keeps-mesh-binding', G, 'onCylinder = false; boundMesh = null; }\n    // One program', 'onCylinder = false; }\n    // One program'],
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
  ['mesh-failure-silent', G, "if (!gl.isContextLost()) diagnose('webgl2', error.message);\n        return null;\n      } finally { restoreSprite(); }", 'return null;\n      } finally { restoreSprite(); }'],
  ['mesh-failure-reports-pause', G, "if (!gl.isContextLost()) diagnose('webgl2', error.message);\n        return null;\n      } finally { restoreSprite(); }", "diagnose('webgl2', error.message);\n        return null;\n      } finally { restoreSprite(); }"],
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
  ['position-pass-deleted', D, 'const origin = position === undefined || position === null ? undefined : projectFx(null, GROUND, holdGround(position));', 'const origin = undefined;'],
  ['position-null-is-a-position', D, 'position === undefined || position === null ? undefined :', 'position === undefined ? undefined :'],
  ['position-undefined-is-a-position', D, 'position === undefined || position === null ? undefined :', 'position === null ? undefined :'],
  ['named-null-last', D, "last !== null && typeof last === 'object' && !('x' in last)", "typeof last === 'object' && !('x' in last)"],
  ['named-any-type', D, "last !== null && typeof last === 'object' && !('x' in last)", "last !== null && last !== undefined && !('x' in Object(last))"],
  ['named-swallows-cell', D, "last !== null && typeof last === 'object' && !('x' in last)", "last !== null && typeof last === 'object'"],
  ['named-loses-position', D, 'position = named ? last.position : last;', 'position = last;'],
  ['bare-cell-lost', D, 'position = named ? last.position : last;', 'position = named ? last.position : undefined;'],
  ['effect-while-closed', D, 'if (!st.opened || !visible() || st.destroyed || !fx) return', 'if (!visible() || st.destroyed || !fx) return'],
  ['effect-while-hidden', D, 'if (!st.opened || !visible() || st.destroyed || !fx) return', 'if (!st.opened || st.destroyed || !fx) return'],
  ['effect-without-engine', D, 'if (!st.opened || !visible() || st.destroyed || !fx) return', 'if (!st.opened || !visible() || st.destroyed) return'],
  ['effect-closed-answers-number', D, 'return named ? { count: 0, token: null } : 0;', 'return 0;'],
  ['effect-until-lost', D, 'origin, last.until, last.persistent)', 'origin, undefined, last.persistent)'],
  ['effect-persistent-lost', D, 'origin, last.until, last.persistent)', 'origin, last.until, false)'],
  ['effect-named-counts-only', D, 'return named ? fx.hold(id, entity, tick, related, origin, last.until, last.persistent) : fx.spawn(id, entity, tick, related, origin);', 'return fx.spawn(id, entity, tick, related, origin);'],
  ['close-keeps-persistent', Y, 'function close() {\n      fx?.clear();', 'function close() {'],
  ['hide-keeps-persistent', Y, "if (st.closeAt !== null) { finishClose(); return; }\n      fx?.clear();", "if (st.closeAt !== null) { finishClose(); return; }"],
  ['close-engine-keeps-list', E, 'active.length = before.length = after.length = free.length = 0;', 'before.length = after.length = free.length = 0;'],
  // holdGround.
  ['ground-accepts-bad-cell', D, 'if (!p || !live) return null;', 'if (!live) return null;'],
  ['ground-accepts-no-world', D, 'if (!p || !live) return null;', 'if (!p) return null;'],
  ['ground-not-held', D, '      damageHolds.add(held);\n      return held;', '      return held;'],
  ['ground-without-map', D, 'const held = { x: p.x, y: p.y, map: live.map };', 'const held = { x: p.x, y: p.y, map: null };'],
  ['sound-ignores-enabled', E, '() => enabled() && gen === generation', '() => gen === generation'],
  ['destroy-keeps-layer', Y, 'for (const node of [st.under, st.over, st.fx, st.damage]) node?.remove?.();', 'for (const node of [st.under, st.over, st.damage]) node?.remove?.();'],
  ['effect-while-destroyed', D, 'if (!st.opened || !visible() || st.destroyed || !fx) return', 'if (!st.opened || !visible() || !fx) return'],
].map(([name, file, from, to]) => ({ name, file, from, to }));
// Judged equivalent, each with a public attempt at the counterexample: every "FX" case of test-g211-fx-eye.mjs runs under it, plus the attempt named in REPORT.md. Not in the kill table.
export const EQUIVALENT_MUTANTS = [
  // reset drops every instance and removes every asset right after: nothing is left to hold a reference.
  ['close-engine-keeps-instances', E, 'for (const i of active) release(i);\n      active.length = before.length', 'active.length = before.length'],
  // A span of exactly 1000 ms gives age / 1000 === age / span.
  ['grow-span-boundary', E, 'const grow = span > 1000 ?', 'const grow = span >= 1000 ?'],
].map(([name, file, from, to]) => ({ name, file, from, to }));

const FIRST_FAILURE = /^(?:\u2716|not ok) (FX hook .*?)(?: \(\d|$)/mu;
function runOne(mutant, pattern = '^FX hook ') {
  const hook = mutant ? `
    import { registerHooks } from 'node:module';
    const mutant = ${JSON.stringify(mutant)};
    registerHooks({ load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (!new URL(url).pathname.endsWith(mutant.file)) return result;
      const source = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString('utf8');
      if (source.split(mutant.from).length !== 2) { console.log('MUTANT_ANCHOR_DRIFT ' + mutant.name); process.exit(3); }
      console.log('MUTANT_APPLIED ' + mutant.name);
      return { ...result, source: source.replace(mutant.from, () => mutant.to) };
    } });` : '';
  const args = [...(hook ? ['--import', 'data:text/javascript,' + encodeURIComponent(hook)] : []), '--test-name-pattern', pattern, 'scripts/test-g211-fx-eye.mjs'];
  const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=1024' };
  delete env.NODE_TEST_CONTEXT;
  return new Promise(resolve => {
    const child = spawn(process.execPath, args, { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', timedOut = false, stopped = false;
    // The first failed case settles the mutant; the rest of the cases would only cost time.
    const collect = chunk => { if (output.length < 4 * 1024 * 1024) output += chunk; if (mutant && !mutant.keepGoing && FIRST_FAILURE.test(output)) { stopped = true; child.kill(); } };
    child.stdout.on('data', collect); child.stderr.on('data', collect);
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, 120000);
    child.on('close', status => { clearTimeout(timer); resolve({ status, output, timedOut, stopped }); });
  });
}
// Control first: a red baseline must not pass for a kill.
export async function runControl() { return runOne(null); }
export function attempt(mutant) { return runOne({ ...mutant, keepGoing: true }, '^FX '); }
export async function runMutants(list, report, width = 2) {
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < list.length) {
      const mutant = list[next++], child = await runOne(mutant);
      const applied = child.output.includes('MUTANT_APPLIED ' + mutant.name), drift = child.output.includes('MUTANT_ANCHOR_DRIFT');
      const failed = FIRST_FAILURE.exec(child.output)?.[1] ?? '';
      const verdict = child.timedOut ? 'TIMEOUT' : drift ? 'ANCHOR_DRIFT' : applied && failed && !/SyntaxError|ReferenceError/.test(child.output) ? 'KILLED' : 'SURVIVED';
      const result = { name: mutant.name, verdict, status: child.status, by: failed };
      results.push(result);
      report(result);
    }
  }));
  return results;
}
