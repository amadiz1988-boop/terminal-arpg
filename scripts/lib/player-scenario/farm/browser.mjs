// Shared transport; preserve the legacy combined error collection and viewport.
import { openBrowser as openSharedBrowser } from '../../unified-test/browser.mjs';
export { CHROME_CANDIDATES } from '../../unified-test/browser.mjs';
export function legacyBrowserView(browser) {
  return { ...browser, get consoleErrors() {
    return [...browser.consoleErrors, ...browser.pageErrors.map(error=>({kind:'exception',...error}))];
  } };
}
export async function openBrowser(options) {
  return legacyBrowserView(await openSharedBrowser({viewport:{width:1366,height:900,mobile:false},...options}));
}

// DOM facts for the AUTO_FARM panel. Read-only.
export const DOM_FACTS = String.raw`(() => {
  const text = (selector) => document.querySelector(selector)?.textContent?.trim() ?? null;
  const disabled = (selector) => { const node = document.querySelector(selector); return node ? Boolean(node.disabled || node.getAttribute('aria-disabled') === 'true') : null; };
  const rows = [...document.querySelectorAll('#log .event')].map((row) => ({
    time: row.querySelector('small')?.textContent?.trim() ?? '',
    text: row.querySelector('span')?.textContent?.trim() ?? '',
    cls: row.className,
  }));
  return {
    mapPosition: text('#mapPosition'),
    mapInfoTitle: text('#mapInfoTitle'),
    grindTargetSummary: text('#grindTargetSummary'),
    automationNotice: text('#automationNotice'),
    supplyStage: text('#supplyStage'),
    hpText: text('#hpText'),
    spText: text('#spText'),
    logLatency: text('#logLatency'),
    logPlaceholder: text('#log') && !rows.length ? text('#log') : null,
    startDisabled: disabled('#start'),
    stopDisabled: disabled('#stop'),
    logRows: rows,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    nowText: new Date().toLocaleTimeString('zh-TW', { hour12: false }),
    href: location.pathname,
  };
})()`;
