// G8L-211 P1-E: mutation check for the chat dock. Each mutant is applied in memory to the bytes the test server
// sends (nothing is written to the product directory) and the browser checks must fail with the named reason.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {chatDockChecks} from './lib/chat-dock-browser-checks.mjs';

const MUTANTS = [
  ['m1 non-typing height ignores top bar', 'chat-dock.css', 'calc(100dvh - var(--chat-dock-base) - 6px - var(--chat-dock-top, 0px))', 'calc(100dvh - var(--chat-dock-base) - 6px)', /initial mount clears already-visible top bar/],
  ['m2 window resize never follows geometry', 'chat-dock.mjs', "  win.addEventListener('resize', followKeyboard);", '', /window resize refreshes top budget without visualViewport/],
  ['m3 late top-bar resize never follows geometry', 'chat-dock.mjs', '  if (topBar && win.ResizeObserver) new win.ResizeObserver(followKeyboard).observe(topBar);', '', /late top-bar resize refreshes chat budget/],
  ['m4 initial mount never follows geometry', 'chat-dock.mjs', '  followKeyboard();\n', '', /initial mount clears already-visible top bar/],
  ['page gets no chat reserve', 'chat-dock.css', 'padding-bottom: var(--chat-dock-height, 0px);', 'padding-bottom: 0px;', /scroll reserve equals measured dock height/],
  ['page reserve is hardcoded', 'chat-dock.css', 'padding-bottom: var(--chat-dock-height, 0px);', 'padding-bottom: 489px;', /reserve follows ResizeObserver size changes/],
  ['collapse keeps the reserve', 'chat-dock.mjs', '  const reserveSpace = () => {\n    game.style', '  const reserveSpace = () => {\n    if (!open) return;\n    game.style', /collapse removes scroll reserve/],
  ['resize observer never follows actual height', 'chat-dock.mjs', 'new win.ResizeObserver(reserveSpace).observe(dock);', 'new win.ResizeObserver(() => {}).observe(dock);', /reserve follows ResizeObserver size changes/],
  ['keyboard follow removed', 'chat-dock.mjs', "view.addEventListener(type, followKeyboard);", "view.addEventListener(type, () => {});", /Timeout/],
  ['keyboard max-height ignores top bar', 'chat-dock.css', 'calc(var(--chat-dock-view-height, 100dvh) - 6px - var(--chat-dock-top, 0px) - max(0px, env(safe-area-inset-bottom) - var(--chat-dock-kb, 0px)))', 'calc(var(--chat-dock-view-height, 100dvh) - 6px - max(0px, env(safe-area-inset-bottom) - var(--chat-dock-kb, 0px)))', /keyboard max-height clears actual top bar/],
  ['chat loses shared glass', 'chat-dock.mjs', "dock.classList.add('glass-pane', 'ro-ui-primitive');", "dock.classList.add('ro-ui-primitive');", /chat shares glass-pane/],
  ['chat restores dark title', 'chat-dock.css', '  background: transparent;\n  color: var(--chat-ink);\n  text-shadow: none;', '  background: linear-gradient(blue, navy);\n  color: var(--chat-ink);\n  text-shadow: none;', /no dark blue title gradient/],
  ['persistence is never written', 'chat-dock.mjs', "try { storage?.setItem(KEY, JSON.stringify({ open })); } catch { /* storage unavailable */ }", '', /null/],
  ['remembered key renamed', 'chat-dock.mjs', "'ghost-island.chat-dock.v1'", "'ghost-island.chat-dock.v2'", /null/],
  ['first visit opens the chat', 'chat-dock.mjs', 'open === true', 'open !== false', /first visit is collapsed|collapsed chat icon/],
  ['dot counts every channel', 'chat-dock.mjs', '!(unread()?.count(WHISPER) > 0)', '!(unread()?.count() > 0)', /whisper dot/],
  ['open never jumps to whispers', 'chat-dock.mjs', '    jumpToWhisper();\n', '', /whisper tab/],
  ['unread changes never reach the dock', 'chat-unread.js', 'listeners.forEach((listener) => listener());', '', /Timeout/],
  ['collapsed chat stays on screen', 'chat-dock.css', "[data-dock='closed'] { display: none !important; }", "[data-dock='closed'] { display: block !important; }", /not shown/],
  ['sheet does not float in from the edges', 'chat-dock.css', '  left: 8px;\n  right: 8px;\n', '  left: 0;\n  right: 0;\n', /floats 8px in from left and right/],
  ['sheet ignores the bottom edge gap', 'chat-dock.css', '--chat-dock-base: calc(var(--bottom-bar-h) + var(--bottom-edge));', '--chat-dock-base: var(--bottom-bar-h);', /tappable|bar/],
  ['minimise below the 44px target', 'chat-dock.css', '  width: 44px;\n  min-width: 44px;\n  height: 44px;\n  min-height: 44px;', '  width: 30px;\n  min-width: 30px;\n  height: 30px;\n  min-height: 30px;', /touch target/],
  ['typing keeps the sheet above a hidden bar', 'chat-dock.css', "body.chat-typing #game > .social-window[data-dock='open'] {", "body.chat-typing-off #game > .social-window[data-dock='open'] {", /Timeout/],
  // G8L-211 chat p1 R2: bubbles put the name and time above the text, without a colon (mock chat-glass.html).
  ['colon is back after the name', 'chat-dock.css', '.chat-line b::after { content: none; }', ".chat-line b::after { content: '：'; }", /no colon after the name/],
  ['text runs inline after the name again', 'chat-dock.css', 'order: 4; grid-column: 1 / -1;', 'order: 4;', /message text sits below the name/],
  ['chat window gets the generic fold again', 'app.js', '.world-map-confirm-card, .social-window)', '.world-map-confirm-card)', /generic fold button|hugs the right edge/],
];

for (const [name, file, from, to, expected] of MUTANTS)
  await test(`mutant killed: ${name}`, {timeout: 240000}, async () => {
    const source = readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8');
    assert.equal(source.split(from).length, 2, `mutation anchor must match exactly once in ${file}`);
    const transform = (served, text) => served === file ? text.replace(from, () => to) : text;
    await assert.rejects(chatDockChecks({transform}), error => {
      assert.match(error.message, expected, `killed for the wrong reason: ${error.message.slice(0, 200)}`);
      return true;
    });
  });

// F2 m6 candidate functional equivalence, not a killed mutant: the title may shrink from 53px to 44px
// while its 44px control remains visible. Pixel equality is not the user contract. Require the SAME full
// behavior suite (including short-screen input/tabs/hit tests) to pass; revalidate after the F1 repair.
await test('m6 equivalence candidate: title flex removal preserves public chat behavior', {timeout: 240000}, async () => {
  const from = "#game > .social-window[data-dock='open'] > .titlebar { flex: 0 0 auto; }";
  const source = readFileSync(new URL('../ops/ro-stack/dashboard/chat-dock.css', import.meta.url), 'utf8');
  assert.equal(source.split(from).length, 2, 'm6 mutation anchor must match exactly once');
  await chatDockChecks({transform: (file, text) => file === 'chat-dock.css' ? text.replace(from, '') : text});
});
