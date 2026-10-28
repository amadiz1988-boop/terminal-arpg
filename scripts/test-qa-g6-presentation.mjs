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
