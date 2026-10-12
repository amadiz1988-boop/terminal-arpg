import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { CONFIG_FORM_SCHEMA, clone, defaultCanonicalConfig } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { configWriteAdmission, m1ConfigExecutionCapabilities } from '../ops/ro-stack/dashboard/config-capabilities.mjs';
import { resolveFarmExecutionProfile } from '../ops/ro-stack/dashboard/farm-execution-profile.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const reproduceBlur = process.argv.includes('--reproduce-blur');
const execution = { editable: true, capabilities: m1ConfigExecutionCapabilities(true, true) };
const base = defaultCanonicalConfig();
for (const mode of [-1, 0, 1, 3]) {
  const candidate = clone(base);
  candidate.combat.attack.mode = mode;
  assert.deepEqual(configWriteAdmission(base, candidate, execution),
    { ok: false, unsupportedPaths: ['combat.attack.mode'] });
  assert.equal(resolveFarmExecutionProfile(candidate, {}).reason, 'PROFILE_ATTACK_MODE_UNSUPPORTED');
}
assert.equal(resolveFarmExecutionProfile(base, {}).payload.attackMode, 2);
let stored = clone(base);
let writes = 0;
const server = createServer(async (req, res) => {
  try {
    if (req.url === '/api/config') {
      if (req.method === 'PUT') {
        let raw = '';
        for await (const chunk of req) raw += chunk;
        const candidate = JSON.parse(raw).config;
        if (!configWriteAdmission(stored, candidate, execution).ok) {
          res.writeHead(422).end('{}'); return;
        }
        stored = candidate;
        writes++;
      }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ config: stored, execution, source: 'canonical' }));
    } else if (req.url === '/') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end('<div id="editor"></div><script type="module">import "/config-editor.js"; await window.GhostIslandConfigEditor.mount(document.querySelector("#editor"));</script>');
    } else if (/^\/[a-z-]+\.(?:mjs|js)$/.test(req.url)) {
      const source = await readFile(new URL('../ops/ro-stack/dashboard' + req.url, import.meta.url));
      res.setHeader('content-type', 'text/javascript; charset=utf-8');
      res.end(source);
    } else res.writeHead(404).end();
  } catch { res.writeHead(500).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ channel: process.env.KRM_BROWSER_CHANNEL||'msedge', headless: true });
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    stored = clone(base);
    const mobile = viewport.width === 390;
    const page = await browser.newPage({ viewport, isMobile: mobile, hasTouch: mobile });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.locator('.config-editor-status').filter({ hasText: /^$/ }).waitFor({ state: 'attached' });
    for (const value of [-1, 0, 1]) {
      const candidate = clone(stored);
      candidate.combat.attack.mode = value;
      const rejected = await page.request.put('http://127.0.0.1:' + server.address().port + '/api/config',
        { data: { config: candidate } });
      assert.equal(rejected.status(), 422);
      assert.deepEqual(stored, base);
    }
    const mode = page.locator('[data-config-path="combat.attack.mode"]');
    assert.equal(await mode.evaluate(el => el.tagName), 'OUTPUT');
    assert.equal(await mode.textContent(), '主動攻擊');
    assert.ok((await mode.locator('..').innerText()).includes('唯讀'));
    for (const select of await page.locator('select[data-config-path]:enabled').all())
      assert.ok(await select.locator('option:not(:disabled)').count() >= 2);
    const fields = Object.values(CONFIG_FORM_SCHEMA).flatMap(s => s.fields);
    for (const field of fields.filter(f => f.path !== 'combat.attack.routeToLock' && !f.readOnly)) {
      const control = page.locator('[data-config-path="' + field.path + '"]');
      assert.equal(await control.count(), 1, field.path);
      assert.equal(await control.isEnabled(), !field.fixed && execution.capabilities[field.path] === 'SUPPORTED', field.path);
    }
    // Even a dispatched DOM event on the output must not change saved state.
    await mode.evaluate(el => { el.value = '0'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.getByRole('tab', { name: '補給', exact: true }).click();
    const weight = page.locator('[data-config-path="supply.weightTriggerPercent"]');
    await page.evaluate(() => {
      window.settingsEvents = [];
      const root = document.querySelector('#editor');
      for (const type of ['pointerdown', 'input', 'change', 'blur', 'click'])
        root.addEventListener(type, event => window.settingsEvents.push({
          type, target: event.target.dataset.configPath || event.target.textContent,
        }), true);
      const replace = root.replaceChildren.bind(root);
      root.replaceChildren = (...nodes) => {
        window.settingsEvents.push({ type: 'rerender' });
        return replace(...nodes);
      };
      const fetchOriginal = window.fetch.bind(window);
      window.fetch = (url, options) => {
        if (url === '/api/config' && options?.method === 'PUT')
          window.settingsEvents.push({ type: 'save-request',
            value: JSON.parse(options.body).config.supply.weightTriggerPercent });
        return fetchOriginal(url, options);
      };
    });
    await weight.click();
    await weight.press('ControlOrMeta+A');
    await weight.pressSequentially('74');
    const beforeWrites = writes;
    if (reproduceBlur) {
      const save = page.getByRole('button', { name: '保存角色設定', exact: true });
      if (mobile) await save.tap(); else await save.click();
      assert.equal(writes, beforeWrites);
      const trace = await page.evaluate(() => window.settingsEvents);
      assert.ok(trace.some(event => event.type === 'pointerdown'));
      assert.ok(trace.some(event => event.type === 'change'));
      assert.ok(trace.some(event => event.type === 'rerender'));
      assert.ok(!trace.some(event => event.type === 'click' && event.target === '保存角色設定'));
      console.log(JSON.stringify({ viewport, reproduction: 'PASS', requests: 0, trace }));
      await page.close();
      continue;
    }
    const response = page.waitForResponse(r => r.url().endsWith('/api/config') && r.request().method() === 'PUT', { timeout: 3000 }).catch(async error => {
      console.error(await page.locator('.config-editor-status').allTextContents());
      throw error;
    });
    const save = page.getByRole('button', { name: '保存角色設定', exact: true });
    if (mobile) await save.tap(); else await save.click();
    assert.equal((await response).status(), 200);
    await page.getByText('設定已保存；執行器狀態：待確認', { exact: true }).waitFor();
    assert.equal(stored.combat.attack.mode, 2);
    assert.equal(writes, beforeWrites + 1);
    const trace = await page.evaluate(() => window.settingsEvents);
    const clickIndex = trace.findIndex(event => event.type === 'click' && event.target === '保存角色設定');
    assert.ok(clickIndex >= 0);
    assert.ok(!trace.slice(0, clickIndex).some(event => event.type === 'rerender'));
    assert.deepEqual(trace.filter(event => event.type === 'save-request'),
      [{ type: 'save-request', value: 74 }]);
    console.log(JSON.stringify({ viewport, directSave: 'PASS', requests: 1, trace }));
    const expected = clone(base);
    expected.supply.weightTriggerPercent = 74;
    assert.deepEqual(stored, expected);
    await page.reload();
    await page.locator('.config-editor-status').filter({ hasText: /^$/ }).waitFor({ state: 'attached' });
    await page.getByRole('tab', { name: '補給', exact: true }).click();
    assert.equal(await page.locator('[data-config-path="supply.weightTriggerPercent"]').inputValue(), '74');
    assert.equal(await mode.textContent(), '主動攻擊');
    const saveDirect = async (control, value, verify) => {
      await control.click();
      await control.press('ControlOrMeta+A');
      await control.pressSequentially(value);
      const prior = writes;
      const saved = page.waitForResponse(r => r.url().endsWith('/api/config') && r.request().method() === 'PUT');
      if (mobile) await save.tap(); else await save.click();
      assert.equal((await saved).status(), 200);
      await page.getByText('設定已保存；執行器狀態：待確認', { exact: true }).waitFor();
      assert.equal(writes, prior + 1);
      verify();
      await page.reload();
      await page.locator('.config-editor-status').filter({ hasText: /^$/ }).waitFor({ state: 'attached' });
      await page.getByRole('tab', { name: '補給', exact: true }).click();
      assert.equal(await control.inputValue(), value);
    };
    await saveDirect(weight, '75', () => assert.deepEqual(stored, base));
    for (const invalid of ['39', '89', '']) {
      const prior = writes;
      await weight.fill(invalid);
      if (mobile) await save.tap(); else await save.click();
      await page.getByText(/^設定錯誤：/).waitFor();
      assert.equal(writes, prior);
      assert.deepEqual(stored, base);
    }
    await weight.fill('74');
    const priorKeyboard = writes;
    await weight.press('Enter');
    assert.equal(writes, priorKeyboard);
    assert.equal(await weight.inputValue(), '74');
    await weight.press('Escape');
    assert.equal(writes, priorKeyboard);
    assert.equal(await weight.inputValue(), '74');
    await weight.press('Tab');
    const keyboardSaved = page.waitForResponse(r => r.url().endsWith('/api/config') && r.request().method() === 'PUT');
    if (mobile) await save.tap(); else await save.click();
    assert.equal((await keyboardSaved).status(), 200);
    await page.getByText('設定已保存；執行器狀態：待確認', { exact: true }).waitFor();
    assert.equal(writes, priorKeyboard + 1);
    await saveDirect(weight, '75', () => assert.deepEqual(stored, base));
    const buyMaximum = page.locator('.config-array').filter({
      has: page.locator('summary', { hasText: '採購道具' }),
    }).locator('label').filter({ hasText: '補到數量' }).locator('input');
    await saveDirect(buyMaximum, '99', () => assert.equal(stored.supply.services.buy.rules[0].maxAmount, 99));
    await saveDirect(buyMaximum, String(base.supply.services.buy.rules[0].maxAmount),
      () => assert.deepEqual(stored, base));
    console.log(JSON.stringify({ viewport, directPersistence: 'PASS', restore: 'PASS',
      invalid: 'PASS', keyboard: 'PASS', arrayNumeric: 'PASS' }));
    assert.deepEqual(errors, []);
    await page.close();
  }
  assert.equal(writes, reproduceBlur ? 0 : 12);
  console.log(reproduceBlur ? 'DIRECT_CLICK_SAVE_REPRODUCED=PASS' :
    'SETTINGS_UI_CONTRACT_REGRESSION=PASS desktop=1440x900 mobile=390x844 readonly=PASS rejection=PASS reload=PASS otherControls=UNCHANGED');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
