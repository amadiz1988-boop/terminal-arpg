// G8L-211 P2-C mutation check: each in-memory change to a served product file must turn the lobby stage behaviour checks red.
// Nothing is written to the product directory (LESSONS C8); the browser is served the mutated text via request interception.
// One phone viewport per mutant (the viewport loop adds no kill power). Needs what test-lobby-stage-browser.mjs needs.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import {runLobbyStageChecks, VIEWPORTS} from './lib/lobby-stage-check.mjs';

const mediaDir = process.env.LOBBY_OUT || path.resolve(import.meta.dirname, '../.local/lobby-stage');
const MUTANTS = [
  ['default is not today\'s rotation', '/lobby-stage.mjs', "{ mode: 'npc', sin: 'rotate' }", "{ mode: 'npc', sin: 'pride' }"],
  ['the choice is never saved', '/lobby-stage.mjs', 'setItem(KEY, JSON.stringify(choice))', 'getItem(KEY)'],
  ['a storage error escapes', '/lobby-stage.mjs', '} catch { /* storage unavailable or not JSON: use the default */ }', '} catch (error) { throw error; }'],
  ['a mode that is not selectable is accepted from storage', '/lobby-stage.mjs', "const MODES = ['npc', 'background'];", "const MODES = ['npc', 'background', 'character'];"],
  ['我的角色 is not grey', '/lobby-stage.mjs', "if (mode === 'character') button.setAttribute('aria-disabled', 'true');", ''],
  ['leaving the lobby keeps the film', '/lobby-stage.mjs', '  const unmount = () => {\n    releaseFilm();\n', '  const unmount = () => {\n'],
  ['the eye button does nothing', '/lobby-stage.mjs', "body.classList.toggle('lobby-eye-off')", "body.classList.contains('lobby-eye-off')"],
  ['the closed eye survives leaving the lobby', '/lobby-stage.mjs', "body.classList.remove('lobby-live', 'lobby-eye-off')", "body.classList.remove('lobby-live')"],
  ['the closed eye hides nothing', '/lobby-stage.css', '--lobby-chrome-visibility: hidden;\n  --lobby-chrome-events: none;', '--lobby-chrome-visibility: visible;\n  --lobby-chrome-events: auto;'],
  ['the UI never steps back at the shock segment', '/film-stage.mjs', 'shockWindow = inShock; onShockWindow?.(inShock);', 'shockWindow = inShock;'],
  ['the UI never comes back after returnAt', '/film-stage.mjs', 'const inShock = time >= T.shockAt && time < T.shockEnd;', 'const inShock = time >= T.shockAt;'],
  ['reduced motion still scales', '/lobby-stage.css', 'body.lobby-shock-back { --lobby-chrome-transform: none; }', 'body.lobby-shock-back { --lobby-chrome-transform: scale(0.82); }'],
  ['the stepped-back bar keeps a faint gradient box', '/lobby-stage.css', 'body.lobby-shock-back #game .tabs::after { opacity: 0; }', 'body.lobby-shock-back #game .tabs::after { opacity: 1; }'],
  ['the lobby gives the bar container back its taps', '/lobby-stage.css', '  visibility: var(--lobby-chrome-visibility, visible);\n  transition:', '  visibility: var(--lobby-chrome-visibility, visible);\n  pointer-events: var(--lobby-chrome-events, auto);\n  transition:'],
  ['the step-back does not dim the UI', '/lobby-stage.css', '--lobby-chrome-opacity: 0.55;', '--lobby-chrome-opacity: 1;'],
  // P3 breakout (the cutout over the UI during the shock segment)
  ['the cutout stays after returnAt', '/film-stage.mjs', 'front.hidden = !(time >= T.hitAt && time < T.shockEnd);', 'front.hidden = !(time >= T.hitAt);'],
  ['the cutout appears before the hit frame', '/film-stage.mjs', 'front.hidden = !(time >= T.hitAt', 'front.hidden = !(time >= T.shockAt'],
  ['the cutout pivots about the idle focus', '/film-stage.mjs', 'transformOrigin: focus.shock[0] * w', 'transformOrigin: focus.idle[0] * w'],
  ['the cutout punch is much weaker than the film camera', '/film-stage.mjs', '0.16 * Math.exp(-7 * u)', '0.10 * Math.exp(-7 * u)'],
  ['the cutout is under the UI', '/lobby-stage.css', '.lobby-cutout { position: fixed; z-index: 40;', '.lobby-cutout { position: fixed; z-index: 10;'],
  ['the cutout lives inside the stage', '/film-stage.mjs', '(cutout.host ?? document.body).append(front)', 'scene.append(front)'],
  ['a cutout is built without requestVideoFrameCallback', '/film-stage.mjs', 'focus && cutout && video.requestVideoFrameCallback ?', 'focus && cutout ?'],
  ['leaving the lobby keeps the cutout', '/film-stage.mjs', 'resizeWatch?.disconnect(); front?.remove();', 'resizeWatch?.disconnect();'],
  ['a cutout that fails to load stays', '/film-stage.mjs', "front.addEventListener('error', () => front.remove());", ''],
  ['the registry never hands the cutout over', '/lobby-npc-registry.mjs', 'onShockWindow, cutout})),', 'onShockWindow})),'],
  ['the cutout shrinks the cover frame', '/film-stage.mjs', 'if (front && video.videoWidth > 0) placeFront([+x, +y], video.getBoundingClientRect());', "if (front && video.videoWidth > 0) { placeFront([+x, +y], video.getBoundingClientRect()); video.style.scale = '0.9'; }"],
  ['the cutout sits in the middle instead of at the video position', '/film-stage.mjs', "left: box.left + (box.width - w) * px / 100 + 'px'", "left: box.left + (box.width - w) * 50 / 100 + 'px'"],
  ['a malformed shockCutout path is requested', '/lobby-npc-registry.mjs', "typeof cutoutPath === 'string' && SAFE_PATH.test(cutoutPath) ?", "typeof cutoutPath === 'string' ?"],
];

for (const [name, pathname, from, to] of MUTANTS) {
  test(`mutant killed: ${name}`, {timeout: 420000}, async () => {
    let applied = 0;
    const transform = (p, text) => {
      if (p !== pathname) return text;
      assert.ok(text.includes(from), `mutation anchor not found in ${p}: ${from}`);
      applied++;
      return text.replace(from, () => to);
    };
    // A kill is a failed behaviour check: an assertion, or the bounded wait for the behaviour that the mutant removed.
    await assert.rejects(runLobbyStageChecks({transform, viewports: [VIEWPORTS[0]], mediaDir}), error => error?.name === 'AssertionError' || error?.name === 'TimeoutError', 'the behaviour checks must fail on this mutant');
    assert.ok(applied > 0, 'the mutant was served to the browser');
  });
}
