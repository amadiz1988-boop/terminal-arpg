// G8L-211: each old way of leaving a service, put back in memory, must turn the exit checks red. Nothing is written to the product directory.
import assert from 'node:assert/strict';
import test from 'node:test';
import {runServiceExitChecks} from './lib/service-shell-exit-check.mjs';

const HOME = `export const toWorldTree = () => document.querySelector('[data-tab="quests"]')?.click();`;
const MUTANTS = [
  ['the × reloads the page', '/service-back.mjs', HOME, `export const toWorldTree = () => location.assign('/?return=world-tree');`, ['gacha']],
  ['the × of an entered service only empties its window', '/service-entry.mjs', 'export function registerServiceEntry(kind, binding) {', "queueMicrotask(() => { window.ServiceEntryContext.close = () => { active?.panel.replaceChildren(); }; });\nexport function registerServiceEntry(kind, binding) {", ['merchant']],
  ['the × leaves its history entry behind', '/service-back.mjs', 'retiring = true; globalThis.history.back();', '', ['gacha']],
  ['a card opened right after the × is closed by the late popstate', '/service-back.mjs', 'if (retiring) { retiring = false; if (leaveService) holdBack(leaveService); return; }', 'retiring = false;', ['gacha']],
  ['上一頁 is not held', '/service-back.mjs', "if (!retiring && !globalThis.history?.state?.service) globalThis.history?.pushState({service: true}, '');", '', ['gacha']],
  ['the gacha film survives the menu', '/gacha-shell.mjs', 'function closePanel() { mounted?.dispose(); mounted = null; dropBack(); }', 'function closePanel() { mounted = null; dropBack(); }', ['gacha']],
  ['the × on a draw result only ends the draw', '/service-shell.mjs', 'x.onclick = () => close.click();', 'x.onclick = () => over.remove();', ['gacha']],
  ['the × on a synthesis result only ends the draw', '/service-shell.mjs', 'x.onclick = () => close.click();', 'x.onclick = () => over.remove();', ['card_synthesis']],
  ['a synthesis result has no ×', '/card-synthesis-ui.mjs', 'shell.cover(reveal.stage);', '', ['card_synthesis']],
  ['music blocked by the phone stays silent', '/service-shell.mjs', "film.dispatchEvent(new Event('pointerdown'))", 'undefined', ['job_change']],
  ['結果確認中 cannot be left', '/service-entry.mjs', "session.busy && session.state!=='CHECKING'", 'session.busy', ['kafra']],
  ['a closed sheet still covers the ×', '/liquid-glass.css', '#game .svc [hidden] { display: none !important; }', '', ['auction']],
  ['the auction keeps its page after the ×', '/auction-shell.mjs', 'close() { mounted?.dispose(); mounted = null;', 'close() { mounted = null; return;', ['auction']],
  ['the board ends high above the menu', '/liquid-glass.css', '--svc-bottom: calc(var(--bottom-bar-h) + var(--bottom-edge) + var(--chat-dock-lane, 0px) + 3px);', '--svc-bottom: 172px;', ['kafra']],
  ['one service has its own board', '/merchant-frozen-ui.mjs', "scene.classList.add('shop-scene');", "scene.classList.add('shop-scene');scene.style.setProperty('--svc-top','300px');", ['kafra', 'merchant']],
  ['the page scrolls under a drag on the play area', '/liquid-glass.css', 'pointer-events: auto; touch-action: none;', 'pointer-events: auto;', ['gacha']],
  ['the play area lets the finger through', '/liquid-glass.css', 'pointer-events: auto; touch-action: none;', 'touch-action: none;', ['gacha']],
  ['an even number of cards leaves a hole', '/world-tree-portal.css', 'button:nth-of-type(even):last-of-type', 'button:last-of-type:not(#x)', ['gacha']],
  ['the frame keys are too small for a thumb', '/liquid-glass.css', 'flex: none; width: 40px; height: 40px; border-radius: 50%;', 'flex: none; width: 32px; height: 32px; border-radius: 50%;', ['merchant']],
];
for (const [name, file, from, to, services] of MUTANTS) test(`mutant killed: ${name}`, {timeout: 300000}, async () => {
  let applied = 0;
  const transform = (pathname, text) => {
    if (pathname !== file) return text;
    assert.ok(text.includes(from), `mutation anchor not found in ${pathname}: ${from}`); applied++;
    return text.replace(from, () => to);
  };
  await assert.rejects(runServiceExitChecks({transform, services}), error => {
    console.log(`  killed by: ${String(error.message).split('\n')[0]}`);
    return !/mutation anchor not found/.test(error.message);
  });
  assert.ok(applied > 0, 'the mutant was served to the browser');
});
