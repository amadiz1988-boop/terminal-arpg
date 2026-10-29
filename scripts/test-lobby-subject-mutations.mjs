// G8L-211 lobby character framing mutation check: each in-memory change to a served product file must turn the framing checks red.
// Nothing is written to the product directory (LESSONS C8); the browser is served the mutated text via request interception.
// One phone viewport per mutant. Needs what test-lobby-subject-browser.mjs needs.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import {runSubjectChecks, VIEWPORTS} from './lib/lobby-subject-check.mjs';

const mediaDir = process.env.LOBBY_OUT || path.resolve(import.meta.dirname, '../.local/lobby-subject');
const [IPHONE] = VIEWPORTS;
// A layout mutant edits the served JSON in memory: `to` may be a function of the file text.
const moveFace = (sin, seg, bodyCentreX) => text => { const layout = JSON.parse(text), f = layout.sins[sin][seg].face, half = (f[2] - f[0]) / 2; layout.sins[sin][seg].face = [bodyCentreX - half, f[1], bodyCentreX + half, f[3]]; return JSON.stringify(layout); };
const MUTANTS = [
  ['the sloth idle face goes back to the old body-centre x 0.62 (the face is pushed under the right rail)', '/lobby-showcase-layout.json', null, moveFace('sloth', 'idle', 0.62), [IPHONE]],
  ['the sloth shock face goes back to the old body-centre x 0.682', '/lobby-showcase-layout.json', null, moveFace('sloth', 'shock', 0.682), [IPHONE]],
  ['the registry centres the face left edge, not its middle', '/lobby-npc-registry.mjs', '{point: [(value.face[0] + value.face[2]) / 2, (value.face[1] + value.face[3]) / 2]}', '{point: [value.face[0], (value.face[1] + value.face[3]) / 2]}', [IPHONE]],
  ['the shock segment follows shockFocus (the camera pivot) instead of the character', '/film-stage.mjs', 'const shock = subject.shock.point.map(', 'const shock = pivot.map(', [IPHONE]],
  ['the film camera is not applied to the shock subject', '/film-stage.mjs', 'const cam = shockCamera(t - T.hitAt);', 'const cam = {scale: 1, dx: 0, dy: 0};', [IPHONE]],
  ['a sin the layout does not list breaks', '/lobby-npc-registry.mjs', 'if (entry === undefined) return undefined;', 'if (entry === undefined) return null;', [IPHONE]],
  ['the layout is not read (focus only)', '/lobby-npc-registry.mjs', 'const entry = layout?.sins?.[id];', 'const entry = undefined;', [IPHONE]],
  ['the lobby shock segment still scales up', '/film-stage.mjs', "    const [x, y] = coverFocusPosition(at, {w: video.clientWidth, h: video.clientHeight}, {w: video.videoWidth, h: video.videoHeight});", "    const [x, y] = coverFocusPosition(at, {w: video.clientWidth, h: video.clientHeight}, {w: video.videoWidth, h: video.videoHeight});\n    video.style.transform = time >= T.hitAt && time < T.shockEnd ? 'scale(1.2)' : '';", [IPHONE]],
  ['the scale drops below cover (r6 shrink)', '/film-stage.mjs', "    const [x, y] = coverFocusPosition(at, {w: video.clientWidth, h: video.clientHeight}, {w: video.videoWidth, h: video.videoHeight});", "    const [x, y] = coverFocusPosition(at, {w: video.clientWidth, h: video.clientHeight}, {w: video.videoWidth, h: video.videoHeight});\n    video.style.transform = 'scale(0.8)';", [IPHONE]],
  ['the frame is contained instead of covered (bare bands)', '/film-stage.mjs', "    const [x, y] = coverFocusPosition(at, {w: video.clientWidth, h: video.clientHeight}, {w: video.videoWidth, h: video.videoHeight});", "    const [x, y] = coverFocusPosition(at, {w: video.clientWidth, h: video.clientHeight}, {w: video.videoWidth, h: video.videoHeight});\n    video.style.objectFit = 'contain';", [IPHONE]],
  ['a blurred poster backdrop comes back', '/film-stage.mjs', "  const nodes = [video];", "  const nodes = [video]; if (subjectOn) { const back = create('div', className + '-backdrop'); back.style.filter = 'blur(24px)'; nodes.unshift(back); }", [IPHONE]],
  ['the backdrop is a second video', '/film-stage.mjs', "  const nodes = [video];", "  const nodes = [video]; if (subjectOn) nodes.unshift(create('video', className + '-backdrop'));", [IPHONE]],
  ['the subject point is not put on the screen middle', '/film-stage.mjs', "const [x, y] = coverFocusPosition(at, {w: video.clientWidth", "const [x, y] = coverFocusPosition([0.1, at[1]], {w: video.clientWidth", [IPHONE]],
];

for (const [name, pathname, from, to, viewports] of MUTANTS) {
  test(`mutant killed: ${name}`, {timeout: 420000}, async () => {
    let applied = 0;
    const transform = (p, text) => {
      if (p !== pathname) return text;
      applied++;
      if (typeof to === 'function') return to(text);
      assert.ok(text.includes(from), `mutation anchor not found in ${p}: ${from}`);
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
