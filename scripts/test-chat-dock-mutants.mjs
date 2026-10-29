// G8L-211 P1-E: mutation check for the chat dock. Each mutant is applied in memory to the bytes the test server
// sends (nothing is written to the product directory) and the browser checks must fail with the named reason.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {chatDockChecks} from './lib/chat-dock-browser-checks.mjs';

const MUTANTS = [
  ['page gets no chat reserve', 'chat-dock.css', 'padding-bottom: var(--chat-dock-height, 0px);', 'padding-bottom: 0px;', /scroll reserve equals measured dock height/],
  ['page reserve is hardcoded', 'chat-dock.css', 'padding-bottom: var(--chat-dock-height, 0px);', 'padding-bottom: 340px;', /reserve follows ResizeObserver size changes/],
  ['collapse keeps the reserve', 'chat-dock.mjs', '  const reserveSpace = () => {\n    game.style', '  const reserveSpace = () => {\n    if (!open) return;\n    game.style', /collapse removes scroll reserve/],
  ['resize observer never follows actual height', 'chat-dock.mjs', 'new win.ResizeObserver(reserveSpace).observe(dock);', 'new win.ResizeObserver(() => {}).observe(dock);', /reserve follows ResizeObserver size changes/],
  ['keyboard follow removed', 'chat-dock.mjs', "view.addEventListener(type, followKeyboard);", "view.addEventListener(type, () => {});", /Timeout/],
  ['keyboard max-height ignores top bar', 'chat-dock.css', 'calc(var(--chat-dock-view-height, 100dvh) - var(--chat-dock-top, 0px) - max(0px, env(safe-area-inset-bottom) - var(--chat-dock-kb, 0px)))', 'calc(var(--chat-dock-view-height, 100dvh) - max(0px, env(safe-area-inset-bottom) - var(--chat-dock-kb, 0px)))', /keyboard max-height clears actual top bar/],
  ['chat loses shared glass', 'chat-dock.mjs', "dock.classList.add('glass-pane', 'ro-ui-primitive');", "dock.classList.add('ro-ui-primitive');", /chat shares glass-pane/],
  ['chat restores dark title', 'chat-dock.css', '  background: transparent;\n  color: #1c2a3a;\n  text-shadow: none;', '  background: linear-gradient(blue, navy);\n  color: #1c2a3a;\n  text-shadow: none;', /no dark blue title gradient/],
  ['persistence is never written', 'chat-dock.mjs', "try { storage?.setItem(KEY, JSON.stringify({ open })); } catch { /* storage unavailable */ }", '', /null/],
  ['remembered key renamed', 'chat-dock.mjs', "'ghost-island.chat-dock.v1'", "'ghost-island.chat-dock.v2'", /null/],
  ['first visit opens the chat', 'chat-dock.mjs', 'open === true', 'open !== false', /first visit is collapsed|collapsed chat icon/],
  ['dot counts every channel', 'chat-dock.mjs', '!(unread()?.count(WHISPER) > 0)', '!(unread()?.count() > 0)', /whisper dot/],
  ['open never jumps to whispers', 'chat-dock.mjs', '    jumpToWhisper();\n', '', /whisper tab/],
  ['unread changes never reach the dock', 'chat-unread.js', 'listeners.forEach((listener) => listener());', '', /Timeout/],
  ['collapsed chat stays on screen', 'chat-dock.css', "[data-dock='closed'] { display: none !important; }", "[data-dock='closed'] { display: block !important; }", /not shown/],
  ['sheet is not flush to the edges', 'chat-dock.css', '  left: 0;\n  right: 0;\n', '  left: 8px;\n  right: 8px;\n', /flush left and right/],
  ['sheet ignores the Home-bar inset', 'chat-dock.css', '--chat-dock-base: calc(var(--bottom-bar-h) + env(safe-area-inset-bottom));', '--chat-dock-base: var(--bottom-bar-h);', /tappable|bar/],
  ['minimise below the 44px target', 'chat-dock.css', '  min-width: 44px;\n  min-height: 44px;\n  margin: 0 0 0 7px;', '  min-width: 30px;\n  min-height: 30px;\n  margin: 0 0 0 7px;', /touch target/],
  ['typing keeps the sheet above a hidden bar', 'chat-dock.css', 'body.chat-typing #game > .social-window', 'body.chat-typing-off #game > .social-window', /Timeout/],
  ['chat window gets the generic fold again', 'app.js', '.world-map-confirm-card, .social-window)', '.world-map-confirm-card)', /generic fold button|hugs the right edge/],
];

for (const [name, file, from, to, expected] of MUTANTS)
  test(`mutant killed: ${name}`, {timeout: 240000}, async () => {
    const source = readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8');
    assert.equal(source.split(from).length, 2, `mutation anchor must match exactly once in ${file}`);
    const transform = (served, text) => served === file ? text.replace(from, () => to) : text;
    await assert.rejects(chatDockChecks({transform}), error => {
      assert.match(error.message, expected, `killed for the wrong reason: ${error.message.slice(0, 200)}`);
      return true;
    });
  });
