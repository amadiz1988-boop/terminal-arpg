// Direct browser regression checks. Run against the isolated 8799 stub only.
// NODE_PATH may point to an existing Playwright installation; no installation needed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export async function testHuntSettingsUI(page) {
  let checks = 0;
  const check = (fn) => { fn(); checks++; };
  await page.addInitScript(() => {
    window.__rangePaints = [];
    window.__rangeCsp = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      if (e.target?.tagName === 'INPUT' && e.target.type === 'range') window.__rangeCsp.push(e.violatedDirective);
    }, true);
    const original = CSSStyleDeclaration.prototype.setProperty;
    CSSStyleDeclaration.prototype.setProperty = function (name, value, priority) {
      if (name === '--p') window.__rangePaints.push(String(value));
      return original.call(this, name, value, priority);
    };
  });
  const response = await page.goto('http://127.0.0.1:8799/?classId=0');
  check(() => assert.match(response.headers()['content-security-policy'], /style-src 'self'/));
  await page.locator('[data-tab="supply"]').waitFor();

  async function rangesArePainted() {
    const ranges = await page.locator('input[type="range"]').evaluateAll((nodes) => nodes.map((node) => ({
      value: Number(node.value), min: Number(node.min), max: Number(node.max),
      inline: node.style.getPropertyValue('--p'), computed: getComputedStyle(node).getPropertyValue('--p').trim(),
    })));
    check(() => assert.ok(ranges.length > 0));
    const paints = await page.evaluate(() => window.__rangePaints);
    for (const range of ranges) {
      const expected = ((range.value - range.min) / (range.max - range.min)) * 100;
      check(() => assert.ok(Math.abs(parseFloat(range.computed) - expected) < 1e-8, JSON.stringify(range)));
      check(() => assert.equal(range.inline, range.computed));
      check(() => assert.ok(paints.includes(range.inline), 'render must call CSSOM setProperty'));
    }
  }
  for (const tab of ['combat', 'supply']) {
    await page.evaluate(() => { window.__rangePaints.length = 0; });
    await page.locator(`[data-tab="${tab}"]`).click();
    await page.locator(`details[data-adv="${tab}"] > summary`).click();
    await rangesArePainted();
    // General cards omit empty subtitles; advanced captions remain visible.
    const cards = await page.locator('section.hs-card > .hs-card-head small').count();
    check(() => assert.equal(cards, 0, 'card with no subtitle must omit small'));
    const caption = await page.locator(`details[data-adv="${tab}"] > summary small`).textContent();
    check(() => assert.ok(caption.trim().length > 0));
  }
  const hint = await page.locator('.hs-row').filter({ has: page.locator('b', { hasText: /^負重達到$/ }) }).locator('.hs-txt small').textContent();
  check(() => assert.equal(hint, '70% 以上 HP／SP 不會自然回復・90% 以上無法攻擊'));
  const body = await page.locator('body').textContent();
  check(() => assert.equal(body.includes('新手可直接使用'), false));
  // G8L-211: the supply switch is gone; supply is a fixed part of the farm loop.
  const switches = await page.locator('[data-k="supply.enabled"]').count();
  check(() => assert.equal(switches, 0));

  // Include non-midpoint, minimum and maximum. change rebuilds the DOM after input.
  for (const value of ['40', '74', '88']) {
    await page.evaluate(() => { window.__rangePaints.length = 0; });
    await page.locator('input[data-k="supply.weight"]').fill(value);
    await page.locator('input[data-k="supply.weight"]').dispatchEvent('change');
    await rangesArePainted();
    const rendered = await page.locator('input[data-k="supply.weight"]').inputValue();
    check(() => assert.equal(rendered, value));
  }
  const rangeCsp = await page.evaluate(() => window.__rangeCsp);
  check(() => assert.deepEqual(rangeCsp, [], 'range inputs must not carry CSP-blocked inline styles'));
  return { result: 'PASS', checks, scope: 'ISOLATED_BROWSER_STUB_ONLY' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    console.log('HUNT_SETTINGS_UI_PASS ' + JSON.stringify(await testHuntSettingsUI(page)));
  } finally { await browser.close(); }
}
