// G8L-211 P2-C mutation check: each in-memory change to a served product file must turn the lobby stage behaviour checks red.
// Nothing is written to the product directory (LESSONS C8); the browser is served the mutated text via request interception.
// One phone viewport per mutant (the viewport loop adds no kill power). Needs what test-lobby-stage-browser.mjs needs.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import {runLobbyStageChecks, VIEWPORTS} from './lib/lobby-stage-check.mjs';

const mediaDir = process.env.LOBBY_OUT || path.resolve(import.meta.dirname, '../.local/lobby-stage');
const MUTANTS = [
  ['default is not today\'s rotation', '/lobby-stage.mjs', "const DEFAULT = 'rotate';", "const DEFAULT = 'pride';"],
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
  // r3c: the 展示 flyout, 隨機 and the random pool
  ['隨機 plays the same version every visit', '/lobby-stage.mjs', 'return options[Math.min(options.length - 1, Math.floor(random() * options.length))] ?? null;', 'return pool[0] ?? null;'],
  ['隨機 is not remembered', '/lobby-stage.mjs', "choose({ mode: 'npc', sin: item.dataset.show }); closeFlyout();", "choose({ mode: 'npc', sin: item.dataset.show === RANDOM ? DEFAULT : item.dataset.show }); closeFlyout();"],
  ['a pinned version is not remembered', '/lobby-stage.mjs', "choose({ mode: 'npc', sin: item.dataset.show }); closeFlyout();", "choice = { mode: 'npc', sin: item.dataset.show }; closeFlyout();"],
  ['返回 does nothing', '/lobby-stage.mjs', 'view.pop(); renderList();\n    } else if (item?.dataset.group)', 'renderList();\n    } else if (item?.dataset.group)'],
  // User 11/02: every category remains a folder. The old singleton auto-pin contract is now the regression to kill.
  ['a single-version folder pins its character without opening the third layer', '/lobby-stage.mjs', 'view.push(visibleGroups().find(group => group.id === item.dataset.group)); renderList(); ui.list.scrollTop = 0;', "const group = visibleGroups().find(group => group.id === item.dataset.group); if (group.versions.length === 1) { choose({ mode: 'npc', sin: group.versions[0].id }); closeFlyout(); syncControls(); void showFilm(); } else { view.push(group); renderList(); ui.list.scrollTop = 0; }"],
  ['隨機 ignores the unchecked versions', '/lobby-stage.mjs', 'versionIds(groups).filter(id => !off.includes(id));', 'versionIds(groups).filter(() => true);'],
  ['the last checked version can be unchecked', '/lobby-stage.mjs', "if (!poolOf(groups, off).length) { announce('至少要留一個'); return; }", ''],
  ['the exclusion list is not stored', '/lobby-stage.mjs', 'if (!choice.off?.length) delete choice.off;', 'delete choice.off;'],
  ['a partly checked group shows a full ring', '/lobby-stage.mjs', "checked ? 'some' : 'none'", "checked ? 'all' : 'none'"],
  ['a tap outside does not fold the flyout', '/lobby-stage.mjs', 'if (!path.includes(ui.flyout) && !path.includes(ui.show)) closeFlyout();', ''],
  ['thumbnails load eagerly', '/lobby-stage.mjs', "img.loading = 'lazy';", ''],
  ['thumbnails have no fixed box', '/lobby-stage.mjs', 'img.width = 44; img.height = 28;', ''],
  ['Kafra rows are labelled by a name of our own', '/lobby-npc-registry.mjs', 'label: film.id, poster: kafraImageUrl', "label: '卡普拉', poster: kafraImageUrl"],
  // P3 breakout (the cutout over the UI during the shock segment)
  ['the cutout stays after returnAt', '/film-stage.mjs', 'front.hidden = !(front.isConnected && time >= T.hitAt && time < T.shockEnd);', 'front.hidden = !(front.isConnected && time >= T.hitAt);'],
  ['the cutout appears before the hit frame', '/film-stage.mjs', 'front.hidden = !(front.isConnected && time >= T.hitAt', 'front.hidden = !(front.isConnected && time >= T.shockAt'],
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
  // Seven sins and depth separation (the film steps back behind the cutout)
  ['envy gets the shockCutout of another sin (wrong layout entry)', '/lobby-npc-registry.mjs', 'layout?.sins?.[id]?.shockCutout', "layout?.sins?.[id === 'envy' ? 'wrath' : id]?.shockCutout"],
  ['the cutout is not removed after returnAt', '/film-stage.mjs', 'if (front) showFront(meta.mediaTime); vfcId', 'if (front) showFront(meta.mediaTime); if (front && meta.mediaTime >= T.shockEnd) front.hidden = false; vfcId'],
  ['the film stays set back after returnAt', '/film-stage.mjs', 'recede(front.hidden ? 0 :', 'recede(front.hidden && time < T.hitAt ? 0 : time >= T.shockEnd ? 1 :'],
  ['depth separation on a sin without a cutout', '/film-stage.mjs', 'if (front) showFront(meta.mediaTime); vfcId', 'if (front) showFront(meta.mediaTime); else if (meta.mediaTime >= T.hitAt && meta.mediaTime < T.shockEnd) recede(1); vfcId'],
  ['the cutout shrinks and darkens with the film', '/film-stage.mjs', "video.classList.toggle(className + '-film-recede', k > 0);", "video.classList.toggle(className + '-film-recede', k > 0); front?.classList.toggle(className + '-film-recede', k > 0); front?.style.setProperty('--breakout-k', k);"],
  ['the film is blurred while it steps back', '/lobby-stage.css', 'filter: brightness(calc(1 - (1 - var(--breakout-recede-brightness)) * var(--breakout-k, 0)));', 'filter: blur(2px) brightness(calc(1 - (1 - var(--breakout-recede-brightness)) * var(--breakout-k, 0)));'],
  ['the film does not ease back before the return', '/film-stage.mjs', 'RECEDE_OUT = 0.2', 'RECEDE_OUT = 0.0001'],
  ['the film jumps back at the hit', '/film-stage.mjs', 'RECEDE_IN = 0.12', 'RECEDE_IN = 0.0001'],
  ['the cutout has no shadow', '/lobby-stage.css', '.lobby-cutout { filter: drop-shadow(var(--breakout-shadow)); }', '.lobby-cutout { filter: none; }'],
  // The eye closes through the shared outside-click handler now, not the retired eye-only closeFlyout call.
  ['the eye leaves the flyout open', '/lobby-stage.mjs', 'if (!path.includes(ui.flyout) && !path.includes(ui.show)) closeFlyout();', 'if (!path.includes(ui.flyout) && !path.includes(ui.show) && !path.includes(ui.eye)) closeFlyout();'],
  ['list scroll budget keeps the old top inset (F2-b)', '/lobby-stage.css', 'max-height: min(60dvh, calc(100dvh - var(--top-bar-h) - var(--bottom-bar-h) - var(--top-edge) - env(safe-area-inset-bottom) - 120px));', 'max-height: min(60dvh, calc(100dvh - var(--top-bar-h) - var(--bottom-bar-h) - env(safe-area-inset-top) - env(safe-area-inset-bottom) - 120px));'],
];

for (const [name, pathname, from, to] of MUTANTS) {
  await test(`mutant killed: ${name}`, {timeout: 420000}, async () => {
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
