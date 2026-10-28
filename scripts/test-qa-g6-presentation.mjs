import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'parse5';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { withPresentationPage as withFixture } from './lib/qa-g6-browser-fixture.mjs';

// Mutations are served in memory; the checkout and existing tests stay untouched.
const mutations = {
  title: ['index.html', '<title>鬼島傳說</title>', '<title></title>', 'initial document'],
  writer: ['app.js', 'if (text && document.title !== text)', 'if (document.title !== text)', 'empty Native'],
  loginPseudo: ['ro-ui-kit.css', 'color: #fff;\n  box-shadow: 0 2px 6px rgb(10 20 40 / 25%);', 'color: #fff;\n  box-shadow: 0 2px 6px rgb(10 20 40 / 25%);\n}\n#loginForm #loginSubmit.ro-login-connect::after { content: "登入";', 'login/register/reset'],
  registerPseudo: ['login-register.css', '/* Inputs at 16px', '#loginForm[data-login-mode="register"] #loginSubmit.ro-login-connect::after { content: "註冊"; }\n/* Inputs at 16px', 'login/register/reset'],
  modeText: ['login-register.mjs', "submit.textContent = next === 'register' ? '註冊' : '登入';", "submit.textContent = '登入';", 'login/register/reset'],
  modeAria: ['login-register.mjs', "submit.setAttribute('aria-label', submit.textContent);", "submit.setAttribute('aria-label', '登入');", 'login/register/reset'],
  mounted: ['hunt-settings.css', "#hunt .supply-window:has(> #configEditor:not([data-hunt-settings-mounted='true'])),\n", '', 'Q22 settings'],
  empty: ['hunt-settings.css', '#hunt .supply-window:has(> #configEditor:empty)', '#hunt .supply-window:has(> #configEditor[data-never-empty])', 'Q22 settings'],
};
const mutation = process.env.QA_G6_MUTATION;
if (mutation && !mutations[mutation]) throw new Error('UNKNOWN_MUTATION');
const transform = (name, source) => {
  const change = mutations[mutation];
  if (!change || name !== change[0]) return source;
  if (!source.includes(change[1])) throw new Error('MUTATION_ANCHOR_MISSING: ' + mutation);
  return source.replace(change[1], change[2]);
};
const withPresentationPage = run => withFixture(run, transform);
const html = transform('index.html', readFileSync(new URL('../ops/ro-stack/dashboard/index.html', import.meta.url), 'utf8'));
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

test('Q16 empty Native labels restore the site name without retaining stale status', { timeout: 120000 }, async () => {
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
      assert.equal(row.title, row.active ? row.initial : '鬼島傳說', 'Q16 title fallback: ' + JSON.stringify(row));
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

if (!mutation) test('Q16/Q22 all eight presentation mutations are killed by DOM assertions', { timeout: 600000 }, () => {
  const childEnv = { ...process.env };
  delete childEnv.NODE_TEST_CONTEXT;
  for (const [name, change] of Object.entries(mutations)) {
    const result = spawnSync(process.execPath, [
      '--max-old-space-size=512', '--test', '--test-timeout=120000',
      '--test-name-pattern=' + change[3], fileURLToPath(import.meta.url),
    ], { env: { ...childEnv, QA_G6_MUTATION: name }, encoding: 'utf8', timeout: 150000, maxBuffer: 1024 * 1024 });
    const output = result.stdout + result.stderr;
    assert.equal(result.error, undefined, name + ': ' + output);
    assert.equal(result.status, 1, name + ': mutation survived or runner failed\n' + output);
    assert.match(output, /AssertionError.*ERR_ASSERTION/, name + ': not a behavior failure\n' + output);
    assert.doesNotMatch(output, /MUTATION_ANCHOR_MISSING|UNKNOWN_MUTATION/, output);
    console.log('KILLED ' + name);
  }
});
