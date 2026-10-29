// G8L-211 P1-A: mutation check for the top bar behaviour test. Each mutant is applied in memory to the served file (nothing is written
// to the product tree) and the real-browser checks must fail with an assertion, not a crash.
import assert from 'node:assert/strict';
import test from 'node:test';
import {topBarChecks} from './lib/top-bar-browser-checks.mjs';
import {systemMenuChecks} from './lib/system-menu-browser-checks.mjs';

const MUTANTS = [ // [name, file, from, to, checks]; checks defaults to the top bar test
  ['plate behind the pieces comes back', 'top-bar.css', '  background: none !important;\n  box-shadow: none !important;', '  box-shadow: none !important;'],
  ['avatar left margin 11px -> 30px', 'top-bar.css', 'max(11px, env(safe-area-inset-left)', 'max(30px, env(safe-area-inset-left)'],
  ['pieces ignore the notch', 'top-bar.css', 'calc(env(safe-area-inset-top) + 1px) max(0px', '1px max(0px'],
  ['long name widens the pill', 'top-bar.css', '  max-width: 76px;\n  height: 16px;', '  max-width: none;\n  height: 16px;'],
  ['gaps between pieces swallow taps', 'top-bar.css', '  pointer-events: none; /* the gaps', '  /* the gaps'],
  ['EXP label word comes back', 'top-bar.mjs', "set('topBarBaseLabel', `Lv ${m.baseLevel ?? '—'}`)", "set('topBarBaseLabel', 'EXP')"],
  ['job level label never updates', 'top-bar.mjs', "set('topBarJobLabel', `JLv ${m.jobLevel ?? '—'}`)", "set('topBarJobLabel', 'JLv —')"],
  ['internal state string shown', 'top-bar.mjs', "known = STATUS_LABELS.includes(label);", 'known = true;'],
  ['status never pushed to the bar', 'app.js', '  globalThis.TopBar?.setStatus(label);\n', ''],
  ['header never rendered from the push', 'app.js', '  globalThis.TopBar?.render({', '  void ({'],
  // G8L-211 P1-B: 更多 -> system menu
  ['Esc no longer closes the menu', 'top-bar.mjs', "{ event.preventDefault(); toggleMenu(false, true); return; }", '{ event.preventDefault(); return; }', systemMenuChecks],
  ['Esc closes but focus is lost', 'top-bar.mjs', 'toggleMenu(false, true); return;', 'toggleMenu(false); return;', systemMenuChecks],
  ['tap outside no longer closes', 'top-bar.mjs', 'if (!menu.hidden && !bar.contains(event.target)) toggleMenu(false);', 'if (false) toggleMenu(false);', systemMenuChecks],
  ['Tab leaves the open menu', 'top-bar.mjs', 'else if (!event.shiftKey && doc.activeElement === last) { event.preventDefault(); first.focus(); }', '', systemMenuChecks],
  ['Shift+Tab leaves the open menu', 'top-bar.mjs', 'else if (event.shiftKey && doc.activeElement === first) { event.preventDefault(); last.focus(); }', '', systemMenuChecks],
  ['opening focuses 登出 first', 'top-bar.mjs', "(menu.querySelector('[role=tab].active') ?? focusable()[0])", 'focusable()[0]', systemMenuChecks],
  ['menu does not hug the left edge', 'top-bar.css', '--menu-edge-l: max(4px,', '--menu-edge-l: max(30px,', systemMenuChecks],
  ['tap targets shrink to 30px', 'top-bar.css', "[role='tab']) { min-height: 44px; }", "[role='tab']) { min-height: 30px; }", systemMenuChecks],
  ['the old 更多 key comes back in the bottom bar', 'mobile-nav.js', "tabs.id = 'gameNavigation';", "tabs.id = 'gameNavigation'; tabs.insertAdjacentHTML('beforeend', '<button class=\"nav-more-button\" type=\"button\">更多</button>');", systemMenuChecks],
  ['系統 tab key comes back', 'index.html', '<span id="mainMailBadge" aria-label="郵件提醒"></span></button>', '<span id="mainMailBadge" aria-label="郵件提醒"></span></button><button data-tab="system">系統</button>', systemMenuChecks],
  ['logout in the menu is not the original handler', 'app.js', "$('#logout').onclick = async () => {", "$('#logout').onclick = async () => { return;", systemMenuChecks],
  ['server lamp is not driven by the push', 'app.js', "  $('#worldLamp').textContent = ok ? '世界伺服器正常' : '服務異常';", '', systemMenuChecks],
];

for (const [name, file, from, to, checks = topBarChecks] of MUTANTS) {
  test(`mutant killed: ${name}`, {timeout: 240000}, async () => {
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
