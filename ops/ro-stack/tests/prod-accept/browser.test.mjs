import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { executeStep } from './prod-accept.mjs';

test('offline browser: assertions work with production CSP and fail on false evidence', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.route('https://prod-accept.invalid/**', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8',
      headers: { 'Content-Security-Policy': "script-src 'self'" },
      body: '<html data-ui-theme="heroine-eris"><body><b id="number">7</b><button role="radio" aria-checked="true">艾莉絲</button></body></html>' }));
    await page.goto('https://prod-accept.invalid/');
    const context = { identity: { characterId: 123 }, row: {} };
    await executeStep(page, { action: 'eval_assert', expression: "document.documentElement.dataset.uiTheme === 'heroine-eris' && identity.characterId === 123" }, context);
    await executeStep(page, { action: 'assert_text', target: { selector: 'button:visible' }, expected: '艾莉絲' }, context);
    await executeStep(page, { action: 'assert_attr', target: { text: '艾莉絲' }, attr: 'aria-checked', expected: 'true' }, context);
    await executeStep(page, { action: 'assert_number', target: { selector: '#number' }, expected: 6, compare: 'gte' }, context);
    assert.equal(context.row.actual, 7);
    await assert.rejects(executeStep(page, { action: 'eval_assert', expression: 'false', timeout: 80 }, context));
    await assert.rejects(executeStep(page, { action: 'assert_attr', target: { text: '艾莉絲' }, attr: 'aria-checked', expected: 'false', timeout: 80 }, context));
  } finally { await browser.close(); }
});
