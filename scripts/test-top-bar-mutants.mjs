// G8L-211 P1-A: mutation check for the top bar behaviour test. Each mutant is applied in memory to the served file (nothing is written
// to the product tree) and the real-browser checks must fail with an assertion, not a crash.
import assert from 'node:assert/strict';
import test from 'node:test';
import {topBarChecks, topBarTokenChecks} from './lib/top-bar-browser-checks.mjs';
import {systemMenuChecks} from './lib/system-menu-browser-checks.mjs';

/** @type {Array<[name: string, file: string, from: string, to: string, checks?: typeof topBarChecks]>} */
const MUTANTS = [ // [name, file, from, to, checks]; checks defaults to the top bar test
  ['plate behind the pieces comes back', 'top-bar.css', '  background: none !important;\n  box-shadow: none !important;', '  box-shadow: none !important;'],
  ['avatar left margin 11px -> 30px', 'top-bar.css', 'max(11px, env(safe-area-inset-left)', 'max(30px, env(safe-area-inset-left)'],
  ['pieces ignore the notch', 'top-bar.css', 'var(--top-edge) max(0px', '5px max(0px'],
  ['PWA loses the approved 5px top margin', 'game-glass.css', '--top-edge: max(5px, env(safe-area-inset-top));', '--top-edge: env(safe-area-inset-top);'],
  ['PWA gets a fake 59px top safe area', 'game-glass.css', '--top-edge: max(5px, env(safe-area-inset-top));', '--top-edge: max(59px, env(safe-area-inset-top));'],
  ['PWA page content keeps the old top inset (F2-a)', 'top-bar.css', '#game.desktop { padding-top: calc(var(--top-bar-group-h, 58px) + var(--top-edge) + var(--card-gap)); }', '#game.desktop { padding-top: calc(var(--top-bar-group-h, 58px) + env(safe-area-inset-top) + var(--card-gap)); }'],
  ['side rail keeps the old top inset', 'side-rail.css', '+ var(--top-edge) + 8px', '+ env(safe-area-inset-top) + 8px'],
  ['left controls keep the old top inset', 'lobby-stage.css', '+ var(--top-edge) + 8px', '+ env(safe-area-inset-top) + 8px'],
  ['system menu height ignores the actual top edge', 'top-bar.css', '  --menu-edge-l: max(4px,', '  --top-edge: env(safe-area-inset-top);\n  --menu-edge-l: max(4px,'],
  ['character sheet height ignores the actual top edge', 'top-bar.css', '  --sheet-edge-l: max(4px,', '  --top-edge: env(safe-area-inset-top);\n  --sheet-edge-l: max(4px,'],
  ['long name widens the pill', 'top-bar.css', '  max-width: 43px;\n  height: 16px;', '  max-width: none;\n  height: 16px;'],
  ['gaps between pieces swallow taps', 'top-bar.css', '  pointer-events: none; /* the gaps', '  /* the gaps'],
  ['EXP label word comes back', 'top-bar.mjs', "set('topBarBaseLabel', `Lv ${m.baseLevel ?? '—'}`)", "set('topBarBaseLabel', 'EXP')"],
  ['the job level comes back beside the level', 'top-bar.mjs', "set('topBarBaseLabel', `Lv ${m.baseLevel ?? '—'}`)", "set('topBarBaseLabel', `Lv ${m.baseLevel ?? '—'} Job 50`)"],
  ['the EXP percentage is hidden again', 'top-bar.css', '#game #topBar .top-bar-exp .top-bar-pct { color: #fff; }', '#game #topBar .top-bar-exp .top-bar-pct { display: none; }'],
  ['internal state string shown', 'top-bar.mjs', "known = STATUS_LABELS.includes(label);", 'known = true;'],
  ['status never pushed to the bar', 'app.js', '  globalThis.TopBar?.setStatus(label);\n', ''],
  ['header never rendered from the push', 'app.js', '  globalThis.TopBar?.render({', '  void ({'],
  ['HP text is no longer red', 'top-bar.css', '--top-bar-hp: #ff9d94;', '--top-bar-hp: #ffffff;'],
  ['Lv label turns dark green (unreadable on the dark capsule)', 'top-bar.css', '--top-bar-exp-lv: #9af0ae;', '--top-bar-exp-lv: #0b5220;'],
  ['the text capsules are light glass again', 'game-glass.css', '--glass-chip-fill: rgb(10 18 34 / 78%);', '--glass-chip-fill: rgb(255 255 255 / 30%);'],
  ['the level capsule blurs on its own', 'top-bar.css', '#game #topBar .top-bar-exp {\n  align-items', '#game #topBar .top-bar-exp {\n  -webkit-backdrop-filter: blur(4px) !important;\n  backdrop-filter: blur(4px) !important;\n  align-items'],
  ['the EXP bars are a fixed width', 'top-bar.mjs', "$('topBarBaseBar').style.width = expRatio(m.baseExp, m.baseExpMax, m.baseMaxed) + '%';", "$('topBarBaseBar').style.width = '50%';"],
  ['a capsule gets a light fill of its own', 'top-bar.css', '  color: var(--glass-icon-ink) !important;\n  font: 700 11px/1', `  background: rgb(255 255 255 / 30%) !important;
  color: var(--glass-icon-ink) !important;
  font: 700 11px/1`],
  ['capsules get their own blur instead of the shared glass', 'top-bar.css', '  color: var(--glass-icon-ink) !important;\n  font: 700 11px/1', `  -webkit-backdrop-filter: blur(4px) !important;
  backdrop-filter: blur(4px) !important;
  color: var(--glass-icon-ink) !important;
  font: 700 11px/1`],
  ['zeny capsule loses the shared glass', 'index.html', 'top-bar-chip top-bar-zeny glass-pane', 'top-bar-chip top-bar-zeny'],
  ['HP/SP capsule loses the shared glass', 'index.html', 'top-bar-chip top-bar-vitals glass-pane', 'top-bar-chip top-bar-vitals'],
  ['capsule text ignores the shared icon ink', 'top-bar.css', '  color: var(--glass-icon-ink) !important;\n  font: 700 11px/1', '  color: #1c2a3a !important;\n  font: 700 11px/1'],
  ['exp capsule loses the shared glass', 'index.html', 'top-bar-chip top-bar-exp glass-pane', 'top-bar-chip top-bar-exp'],
  ['exp capsule taller than the zeny capsule', 'top-bar.css', '  height: 24px;\n  margin: 0;\n  padding: 0 8px !important;', '  height: 28px;\n  margin: 0;\n  padding: 0 8px !important;'],
  ['status label slides under the buttons', 'top-bar.css', '  top: 45px;\n  right: 2px;', '  top: 38px;\n  right: 2px;'],
  ['name pill runs under the second capsule row', 'top-bar.css', 'max-width: 43px;', 'max-width: 76px;'],
  ['a made-up 0 before the push', 'top-bar.mjs', "const words = value === null ? '—' :", "const words = value === null ? '0' :"],
  ['a read without tokens blanks them', 'top-bar.mjs', 'if (finite(m.gachaTokens)) { tokens[0]', 'if (!finite(m.gachaTokens)) tokens[0].value = null; else { tokens[0]'],
  ['the last character\'s tokens stay', 'top-bar.mjs', 'if (owner !== m.name)', 'if (false)'],
  ['the two tokens open together', 'top-bar.mjs', 'each.full = each === token && full', 'if (each === token) each.full = full'],
  ['the gacha balance never handed to the bar', 'app.js', 'gachaTokens: derived?.wallet, ', ''],
  ['the TW代幣 balance never handed to the bar', 'app.js', 'twTokens: derived?.walletTw, ', ''],
  ['the bar reads a field the push never carries', 'app.js', 'gachaTokens: derived?.wallet, ', 'gachaTokens: derived?.gachaTokens, '],
  ['numbers fall back to the page <b> size', 'top-bar.css', '#game #topBar .top-bar-chip b { font: inherit; }', '#game #topBar .top-bar-chip b { }'],
  ['the TW代幣 capsule slides under the sound button on a narrow phone', 'top-bar.css', '@media (max-width: 389px)', '@media (max-width: 1px)', topBarTokenChecks],
  ['an open token pushes its neighbours under the buttons', 'top-bar.css', '@media (max-width: 480px)', '@media (max-width: 1px)', topBarTokenChecks],
  ['the capsules wrap into a third row', 'top-bar.css', '#topBar .top-bar-row { display: flex;', '#topBar .top-bar-row { display: flex; flex-wrap: wrap; max-width: 150px;', topBarTokenChecks],
  ['both tokens wear the same picture', 'top-bar.css', 'item-icons/tw-currency.png', 'item-icons/gacha-currency.png', topBarTokenChecks],
  ['token coin is the yellow CSS dot again, not the gacha currency picture', 'top-bar.css', "background: url('/api/gacha/assets/gods/item-icons/gacha-currency.png') center / contain no-repeat;", 'border-radius: 50%; background: var(--top-bar-jlv);', topBarTokenChecks],
  ['token coin points at the wrong picture', 'top-bar.css', 'item-icons/gacha-currency.png', 'item-icons/gacha-coin.png', topBarTokenChecks],
  // G8L-211 P1-B:更多 -> system menu
  ['Esc no longer closes the menu', 'top-bar.mjs', "{ for (const item of open) item.set(false, true); return; }", '{ return; }', systemMenuChecks],
  ['Esc closes but focus is lost', 'top-bar.mjs', 'item.set(false, true); return;', 'item.set(false); return;', systemMenuChecks],
  ['tap outside no longer closes', 'top-bar.mjs', '!path.includes(trigger)) self.set(false);', '!path.includes(trigger) && false) self.set(false);', systemMenuChecks],
  ['Tab leaves the open menu', 'top-bar.mjs', 'else if (!event.shiftKey && doc.activeElement === last) { event.preventDefault(); first.focus(); }', '', systemMenuChecks],
  ['Shift+Tab leaves the open menu', 'top-bar.mjs', 'else if (event.shiftKey && doc.activeElement === first) { event.preventDefault(); last.focus(); }', '', systemMenuChecks],
  ['opening focuses 登出 (the last key since 12/24)', 'top-bar.mjs', "menu.querySelector('[role=tab].active') ?? focusable(menu)[0]", 'focusable(menu).at(-1)', systemMenuChecks],
  ['menu does not hug the left edge', 'top-bar.css', '--menu-edge-l: max(4px,', '--menu-edge-l: max(30px,', systemMenuChecks],
  ['the settings run under the bottom keys', 'top-bar.css', ' - 4px - var(--bottom-bar-h) - var(--bottom-edge) - 8px); }', ' - 4px); }', systemMenuChecks],
  ['the page shows under the settings', 'top-bar.css', '{ visibility: hidden; transition: visibility 0s 200ms; }', '{ }', systemMenuChecks],
  ['the stick and the chat key float over the settings', 'chat-dock.css', "body:has(#topBar > :is(.top-bar-menu, .top-bar-sheet):not([hidden])) :is(.odin-explore, #game > #chatDockToggle),\n", '', systemMenuChecks],
  ['tap targets shrink to 30px (the tabs, sized by the glass sheet since 12/24)', 'pages-glass.css', 'min-height: 44px;\n    margin: 0;\n    padding: 0 9px;', 'min-height: 30px;\n    margin: 0;\n    padding: 0 9px;', systemMenuChecks],
  ['the old 更多 key comes back in the bottom bar', 'mobile-nav.js', "tabs.id = 'gameNavigation';", "tabs.id = 'gameNavigation'; tabs.insertAdjacentHTML('beforeend', '<button class=\"nav-more-button\" type=\"button\">更多</button>');", systemMenuChecks],
  ['系統 tab key comes back', 'index.html', '<span id="mainMailBadge" aria-label="郵件提醒"></span></button>', '<span id="mainMailBadge" aria-label="郵件提醒"></span></button><button data-tab="system">系統</button>', systemMenuChecks],
  ['logout in the menu is not the original handler', 'app.js', "$('#logout').onclick = async () => {", "$('#logout').onclick = async () => { return;", systemMenuChecks],
  ['server lamp is not driven by the push', 'app.js', "  $('#worldLamp').textContent = ok ? '世界伺服器正常' : '服務異常';", '', systemMenuChecks],
];

for (const [name, file, from, to, checks = topBarChecks] of MUTANTS) {
  await test(`mutant killed: ${name}`, {timeout: 240000}, async () => {
    let hits = 0;
    const transform = (served, body) => {
      if (served !== file) return body;
      hits += body.split(from).length - 1;
      return body.replace(from, () => to);
    };
    await assert.rejects(() => checks({transform}), error => {
      assert.ok(hits >= 1, `mutation anchor not found in ${file}: ${from}`);
      assert.ok(error instanceof assert.AssertionError, `killed by a crash, not an assertion: ${error?.message}`);
      return true;
    }, `mutant survived: ${name}`);
  });
}
