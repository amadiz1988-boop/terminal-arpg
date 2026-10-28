import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'parse5';
import { withPresentationPage } from './lib/qa-g6-browser-fixture.mjs';

const html = readFileSync(new URL('../ops/ro-stack/dashboard/index.html', import.meta.url), 'utf8');
function find(node, predicate) {
  if (predicate(node)) return node;
  for (const child of node.childNodes ?? []) { const match = find(child, predicate); if (match) return match; }
}
const text = node => node?.nodeName === '#text' ? node.value : (node?.childNodes ?? []).map(text).join('');

test('Q16 initial document has the existing Chinese site name before any script runs', () => {
  const doc = parse(html);
  const title = find(doc, node => node.tagName === 'title');
  const appName = find(doc, node => node.tagName === 'meta' && node.attrs.some(attr => attr.name === 'name' && attr.value === 'apple-mobile-web-app-title'));
  assert.equal(text(title), appName.attrs.find(attr => attr.name === 'content').value);
  assert.equal(text(title), '鬼島傳說');
});

test('Q16 empty Native labels do not clear an existing title; status still follows the real writer', { timeout: 120000 }, async () => {
  await withPresentationPage(async cdp => {
    const rows = await cdp.evaluate(`(() => {
      const rows = [];
      for (const initial of ['鬼島傳說', '掛機中', '補給中', '待機中']) {
        for (const label of [null, undefined, '']) {
          document.title = initial;
          writeAfkStatus(label);
          rows.push({ initial, title: document.title, status: $('#status').textContent, hidden: $('#status').hidden, nullLabel: label === null });
        }
      }
      for (const label of ['掛機中', '補給中', '待機中']) {
        writeAfkStatus(label);
        rows.push({ initial: label, title: document.title, status: $('#status').textContent, hidden: $('#status').hidden, active: true });
      }
      return rows;
    })()`);
    for (const row of rows) {
      assert.equal(row.title, row.initial, JSON.stringify(row));
      assert.equal(row.status, row.active ? row.initial : '');
      assert.equal(row.hidden, row.nullLabel ?? false);
    }
  });
});

test('Q16 login/register/reset use one visible DOM label matching the accessible name', { timeout: 120000 }, async () => {
  await withPresentationPage(async cdp => {
    const rows = await cdp.evaluate(`(async () => {
      const button = $('#loginSubmit');
      const read = mode => ({ mode, text: button.textContent.trim(), aria: button.getAttribute('aria-label'),
        pseudo: getComputedStyle(button, '::after').content, color: getComputedStyle(button).color });
      const rows = [read('initial')];
      const { mountLoginRegister } = await import('/login-register.mjs');
      const controller = mountLoginRegister(document, {adapter: { options: async () => ({ passwordLoginEnabled: true }) }});
      rows.push(read('login'));
      controller.handleError({ code: 'REGISTER_CONFIRM_REQUIRED' });
      rows.push(read('register'));
      $('#username').dispatchEvent(new Event('input'));
      rows.push(read('reset'));
      controller.dispose();
      return rows;
    })()`);
    for (const row of rows) {
      assert.equal(row.text, row.mode === 'register' ? '註冊' : '登入', JSON.stringify(row));
      assert.equal(row.aria, row.text, JSON.stringify(row));
      assert.ok(['none', 'normal', '""'].includes(row.pseudo), JSON.stringify(row));
      assert.notEqual(row.color, 'rgba(0, 0, 0, 0)', JSON.stringify(row));
    }
  });
});

test('Q22 settings shell follows mounted content, subtabs, account scope and the existing fold control', { timeout: 120000 }, async () => {
  await withPresentationPage(async cdp => {
    const rows = await cdp.evaluate(`(async () => {
      $('#game').classList.remove('hidden');
      const root = $('#configEditor'), group = root.parentElement;
      const bar = $('#hunt [data-subtabs]');
      const select = name => window.GhostIslandPanelSubtabs.select(bar, name);
      const read = (name, visible) => ({ name, visible, display: getComputedStyle(group).display,
        hidden: group.hidden, text: root.textContent.trim(), mounted: root.dataset.huntSettingsMounted });
      const rows = [];
      select('settings');
      rows.push(read('unmounted placeholder', false));
      mountCharacterConfigEditor(1);
      rows.push(read('module not ready, editor empty', false));
      account.abort();
      await import('/hunt-settings.js');
      rows.push(read('stale account ready callback cannot mount', false));
      const { defaultCanonicalConfig } = await import('/config-schema.mjs');
      let resolveConfig;
      const pendingConfig = new Promise(resolve => { resolveConfig = resolve; });
      const scope = { isCurrent: () => true };
      const pending = window.GhostIslandHuntSettings.mount(root, {
        getContext: () => ({characterId: 2, classId: 0, skills: [], inventory: []}), scope,
        adapter: { getConfig: () => pendingConfig }
      });
      rows.push(read('mounted loading is real content', true));
      select('monitor');
      rows.push(read('monitor owns hidden even while mounted', false));
      resolveConfig({ config: defaultCanonicalConfig(0), execution: {} });
      await pending;
      rows.push(read('completion cannot steal monitor selection', false));
      select('settings');
      rows.push(read('successful config without skills', true));
      const fold = group.querySelector('.window-fold-button');
      fold.click();
      rows.push({ ...read('existing fold collapses content, not titlebar', true), collapsed: group.classList.contains('window-collapsed'), expanded: fold.getAttribute('aria-expanded') });
      fold.click();
      rows.push({ ...read('existing fold expands', true), collapsed: group.classList.contains('window-collapsed'), expanded: fold.getAttribute('aria-expanded') });
      root.replaceChildren();
      rows.push(read('mounted but cleared', false));
      await window.GhostIslandHuntSettings.mount(root, {
        getContext: () => ({characterId: 3}), scope,
        adapter: { getConfig: async () => { throw new Error('fixture failure'); } }
      });
      rows.push(read('load error is real recoverable content', true));
      root.replaceChildren();
      await window.GhostIslandHuntSettings.mount(root, { scope: {isCurrent: () => false} });
      rows.push(read('stale mount leaves no shell', false));
      return rows;
    })()`);
    for (const row of rows) {
      assert.equal(row.display !== 'none', row.visible, JSON.stringify(row));
      if (row.visible) {
        assert.equal(row.mounted, 'true', JSON.stringify(row));
        assert.ok(row.text.length > 0, JSON.stringify(row));
      }
      if (row.name.includes('monitor')) assert.equal(row.hidden, true, JSON.stringify(row));
      if ('collapsed' in row) {
        const collapsed = row.name.includes('collapses');
        assert.equal(row.collapsed, collapsed);
        assert.equal(row.expanded, String(!collapsed));
      }
      if (row.name.startsWith('successful')) assert.match(row.text, /戰鬥/);
      if (row.name.startsWith('load error')) assert.match(row.text, /設定讀取失敗/);
    }
  });
});
