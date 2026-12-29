// G8L-211 P1-F: mutation check for the 角色 overlay behaviour test. Each mutant is applied in memory to the served file (nothing is written
// to the product tree) and the real-browser checks must fail with an assertion, not a crash.
import assert from 'node:assert/strict';
import test from 'node:test';
import {characterSheetChecks} from './lib/character-sheet-browser-checks.mjs';

const MUTANTS = [
  ['skill tree loaded at login again', 'app.js', '      await loadCharacterSelectionAssets();\n', '      await loadCharacterSelectionAssets();\n      void loadSkillTrees().catch(() => null);\n'],
  ['skill tree never loaded by the overlay', 'app.js', "if (detail.open && detail.subtab === 'skills')", "if (false && detail.subtab === 'skills')"],
  ['skill tree loaded on every open, not on 技能', 'app.js', "if (detail.open && detail.subtab === 'skills')", 'if (detail.open)'],
  ['Esc does not close', 'top-bar.mjs', "if (event.key === 'Escape')", "if (event.key === 'Escape' && false)"],
  ['Esc leaves focus behind', 'top-bar.mjs', 'else if (restoreFocus) trigger.focus', 'else if (false) trigger.focus'],
  ['tap outside does not close', 'top-bar.mjs', '!path.includes(panel) && !path.includes(trigger)) self.set(false)', 'false) self.set(false)'],
  ['a tap on a re-rendering list counts as outside', 'top-bar.mjs', 'const path = event.composedPath();', 'const path = event.target.isConnected ? event.composedPath() : [];'],
  ['opening never tells the page', 'top-bar.mjs', "sheet(characterPanel, $('topBarAvatar'), {onChange: () => announce(subtabs.dataset.activeSubtab),", "sheet(characterPanel, $('topBarAvatar'), {onChange: () => {},"],
  ['avatar is not a button again', 'index.html', '<button id="topBarAvatar" class="top-bar-avatar glass-pane" type="button"', '<span id="topBarAvatar" class="top-bar-avatar glass-pane" type="button"'],
  ['resident 基本訊息 window comes back', 'index.html', '<div id="topBar', '<section class="window" data-pet-anchor="character-summary"><b id="name">x</b></section><div id="topBar'],
  ['能力 / 技能 tabs come back in the bottom bar', 'index.html', '<nav class="tabs">', '<nav class="tabs"><button data-tab="skills">技能</button>'],
  ['sub page buttons below 44px', 'top-bar.css', '#topBar .top-bar-sheet .ro-subtabs > button { flex: 1 1 0; min-height: 44px; }', '#topBar .top-bar-sheet .ro-subtabs > button { flex: 1 1 0; min-height: 30px; }'],
  ['overlay ignores the left safe area', 'top-bar.css', '--sheet-edge-l: max(4px, env(safe-area-inset-left));', '--sheet-edge-l: 4px;'],
  ['overlay not flush with the right edge', 'top-bar.css', '--sheet-edge-r: max(4px, env(safe-area-inset-right));', '--sheet-edge-r: 40px;'],
  ['long overlay cannot scroll', 'top-bar.css', '  overflow-y: auto;\n  overscroll-behavior: contain;\n  border-radius: 16px;\n  color: #1b2a41;\n  font: 13px', '  overflow-y: visible;\n  overscroll-behavior: contain;\n  border-radius: 16px;\n  color: #1b2a41;\n  font: 13px'],
  ['stat + tap area loses its corners', 'character-sheet.css', '  & .cs-step > button::after { content: \'\'; position: absolute; inset: 0; }', ''],
  ['a press on + is sent at once', 'app.js', 'else statPlan.presses.push(stat);', 'else void addStatusPoint(stat);'],
  ['leaving 能力 keeps the plan', 'app.js', "detail.subtab !== 'stats') dropStatPlan();", "detail.subtab !== 'stats') void 0;"],
  ['the sheet covers the bottom keys', 'character-sheet.css', ' - var(--bottom-bar-h) - var(--bottom-edge) - 8px);', ' - 8px);'],
  ['the same skill does not close its text', 'player-skills.js', 'if (again) return;', ''],
  ['a tap beside the skills does not close the text', 'app.js', "if (!event.target.closest('.skill-tree-node, .cs-detail, button')) closeSkillDetail();", ''],
  ['the text pushes its own skill out of sight', 'player-skills.js', "tile.scrollIntoView({ block: 'nearest' });", ''],
  ['a long text is not cut to four lines', 'character-sheet.css', ' -webkit-line-clamp: 4;', ''],
  ['met requirements are listed', 'player-character.js', '.filter(required => required.owned < required.level);', ';'],
  ['points and reset stay when every skill is full', 'character-sheet.css', '  & #skills.is-complete :is(.cs-top, .cs-reset) { display: none; }', ''],
  ['overlay stays open after logout', 'app.js', "if (el.id === 'game' && !on) globalThis.TopBar?.closeSheets();", ''],
];

for (const [name, file, from, to] of MUTANTS) {
  test(`mutant killed: ${name}`, {timeout: 240000}, async () => {
    let hits = 0;
    const transform = (served, body) => {
      if (served !== file) return body;
      hits += body.split(from).length - 1;
      return body.replace(from, () => to);
    };
    await assert.rejects(() => characterSheetChecks({transform}), error => {
      assert.ok(hits >= 1, `mutation anchor not found in ${file}: ${from}`);
      assert.ok(error instanceof assert.AssertionError, `killed by a crash, not an assertion: ${error?.message}`);
      return true;
    }, `mutant survived: ${name}`);
  });
}
