import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { CONFIG_FORM_SCHEMA, clone, defaultCanonicalConfig } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { configWriteAdmission, m1ConfigExecutionCapabilities } from '../ops/ro-stack/dashboard/config-capabilities.mjs';
import { resolveFarmExecutionProfile } from '../ops/ro-stack/dashboard/farm-execution-profile.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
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
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    stored = clone(base);
    const page = await browser.newPage({ viewport });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.getByText('設定已讀取', { exact: true }).waitFor();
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
    await page.locator('[data-config-path="supply.weightTriggerPercent"]').fill('74');
    await page.locator('[data-config-path="supply.weightTriggerPercent"]').press('Tab');
    const response = page.waitForResponse(r => r.url().endsWith('/api/config') && r.request().method() === 'PUT', { timeout: 3000 }).catch(async error => {
      console.error(await page.locator('.config-editor-status').allTextContents());
      throw error;
    });
    await page.getByRole('button', { name: '保存角色設定', exact: true }).click();
    assert.equal((await response).status(), 200);
    assert.equal(stored.combat.attack.mode, 2);
    const expected = clone(base);
    expected.supply.weightTriggerPercent = 74;
    assert.deepEqual(stored, expected);
    await page.reload();
    await page.getByText('設定已讀取', { exact: true }).waitFor();
    assert.equal(await page.locator('[data-config-path="supply.weightTriggerPercent"]').inputValue(), '74');
    assert.equal(await mode.textContent(), '主動攻擊');
    assert.deepEqual(errors, []);
    await page.close();
  }
  assert.equal(writes, 2);
  console.log('SETTINGS_UI_CONTRACT_REGRESSION=PASS desktop=1440x900 mobile=390x844 readonly=PASS rejection=PASS reload=PASS otherControls=UNCHANGED');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
