// G8L-211 lobby character framing mutation check: each in-memory change to a served product file must turn the framing checks red.
// Nothing is written to the product directory (LESSONS C8); the browser is served the mutated text via request interception.
// One phone viewport per mutant (the narrow Android one where the side columns decide). Needs what test-lobby-subject-browser.mjs needs.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import {runSubjectChecks, VIEWPORTS} from './lib/lobby-subject-check.mjs';

const mediaDir = process.env.LOBBY_OUT || path.resolve(import.meta.dirname, '../.local/lobby-subject');
const [IPHONE, ANDROID] = VIEWPORTS;
const MUTANTS = [
  ['the shock segment follows shockFocus (the camera pivot) instead of the character', '/film-stage.mjs', 'const shock = {point: move(subject.shock.point),', 'const shock = {point: pivot,', [IPHONE]],
  ['the film camera is not applied to the shock subject', '/film-stage.mjs', 'const cam = shockCamera(t - T.hitAt);', 'const cam = {scale: 1, dx: 0, dy: 0};', [IPHONE]],
  ['a sin the layout does not list breaks', '/lobby-npc-registry.mjs', 'if (entry === undefined) return undefined;', 'if (entry === undefined) return null;', [IPHONE]],
  ['the layout is not read (focus only)', '/lobby-npc-registry.mjs', 'const entry = layout?.sins?.[id];', 'const entry = undefined;', [IPHONE]],
  ['the lobby shock segment still scales up', '/film-stage.mjs', 'size = [fit.film.w * fit.s, fit.film.h * fit.s];', 'size = [fit.film.w * fit.s * (time >= T.hitAt && time < T.shockEnd ? 1.25 : 1), fit.film.h * fit.s * (time >= T.hitAt && time < T.shockEnd ? 1.25 : 1)];', [IPHONE]],
  ['the scale stays cover', '/film-stage.mjs', 'export function subjectScale(scene, region, film, subject, centerX) {\n', 'export function subjectScale(scene, region, film, subject, centerX) {\n  return Math.max(scene.w / film.w, scene.h / film.h);\n', [IPHONE]],
  ['the blurred backdrop is not blurred', '/film-stage.mjs', "filter: 'blur(24px) brightness(0.6)'", "filter: 'none'", [IPHONE]],
  ['the backdrop is a second video', '/film-stage.mjs', "create('div', className + '-backdrop')", "create('video', className + '-backdrop')", [IPHONE]],
  ['the side columns (controls, right rail) are not avoided', '/lobby-npc-registry.mjs', ", '#lobby .side-rail', '#lobby .lobby-controls > :not(.lobby-hint, .lobby-menu)'", '', [ANDROID]],
  ['the bars on top and bottom are not avoided', '/lobby-npc-registry.mjs', "['#game > #topBar :is(.glass-pane, .top-bar-actions > button)', '#game .tabs',", "[", [IPHONE]],
  ['the subject point is not put on the screen middle', '/film-stage.mjs', 'return [centerX - sample.point[0] * film.w * s,', 'return [centerX - 0.5 * film.w * s,', [IPHONE]],
  ['desktop is sized by hand too', '/film-stage.mjs', 'rect.height > rect.width && rect.width <= PORTRAIT_MAX_W', 'rect.height > 0', [{...IPHONE, name: 'desktop-1440x900', width: 1440, height: 900, mobile: false, insets: null}]],
];

for (const [name, pathname, from, to, viewports] of MUTANTS) {
  test(`mutant killed: ${name}`, {timeout: 420000}, async () => {
    let applied = 0;
    const transform = (p, text) => {
      if (p !== pathname) return text;
      assert.ok(text.includes(from), `mutation anchor not found in ${p}: ${from}`);
      applied++;
      return text.replace(from, () => to);
    };
    // A kill is a failed behaviour check: an assertion, or the bounded wait for the behaviour that the mutant removed.
    await assert.rejects(runSubjectChecks({transform, viewports, mediaDir}), error => {
      if (process.env.LOBBY_MUT_VERBOSE) console.log('  killed by: ' + String(error?.message).split('\n')[0].slice(0, 200));
      return error?.name === 'AssertionError' || error?.name === 'TimeoutError';
    }, 'the behaviour checks must fail on this mutant');
    assert.ok(applied > 0, 'the mutant was served to the browser');
  });
}
