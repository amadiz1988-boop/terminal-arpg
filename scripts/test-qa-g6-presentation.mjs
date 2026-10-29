import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'parse5';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { withPresentationPage as withFixture } from './lib/qa-g6-browser-fixture.mjs';

// Mutations are served in memory; the checkout and existing tests stay untouched.
const mutations = {
  title: ['index.html', '<title>鬼島傳說</title>', '<title></title>', 'initial document', 'Q16 initial title:'],
  writer: ['app.js', "title = text || '鬼島傳說'", 'title = text', 'empty Native', 'Q16 title fallback:'],
  writerStale: ['app.js', 'if (document.title !== title)', 'if (text && document.title !== title)', 'empty Native', 'Q16 title fallback:'],
  initialAria: ['index.html', 'aria-label="登入"', 'aria-label="登入 登入"', 'login/register/reset', 'Q16 accessible name:'],
  modeText: ['login-register.mjs', "submit.textContent = next === 'register' ? '註冊' : '登入';", "submit.textContent = '登入';", 'login/register/reset', 'Q16 mode text:'],
  modeAria: ['login-register.mjs', 'submit.ariaLabel = submit.textContent;', "submit.ariaLabel = '登入';", 'login/register/reset', 'Q16 accessible name:'],
  mounted: ['hunt-settings.css', "#hunt .supply-window:has(> #configEditor:not([data-hunt-settings-mounted='true'])),\n", '', 'Q22 settings', 'Q22 visibility:'],
  empty: ['hunt-settings.css', '#hunt .supply-window:has(> #configEditor:empty)', '#hunt .supply-window:has(> #configEditor[data-never-empty])', 'Q22 settings', 'Q22 visibility:'],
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
  assert.equal(text(title), appName.attrs.find(attr => attr.name === 'content').value, 'Q16 initial title: site name before scripts');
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

test('Q16 login/register/reset expose one accessible name matching the DOM label', { timeout: 120000 }, async () => {
  await withPresentationPage(async cdp => {
    const rows = await cdp.evaluate(`(async () => {
      const button = $('#loginSubmit');
      const read = mode => ({ mode, text: button.textContent.trim(), aria: button.getAttribute('aria-label'),
        reflected: button.ariaLabel });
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
      assert.equal(row.text, row.mode === 'register' ? '註冊' : '登入', 'Q16 mode text: ' + JSON.stringify(row));
      assert.equal(row.aria, row.text, 'Q16 accessible name: ' + JSON.stringify(row));
      assert.equal(row.reflected, row.text, 'Q16 reflected name: ' + JSON.stringify(row));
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
      assert.equal(row.display !== 'none', row.visible, 'Q22 visibility: ' + JSON.stringify(row));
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

if (!mutation) test('fixture closes its real HTTP listener on every cleanup failure', { timeout: 120000 }, () => {
  const probe = `
    import assert from 'node:assert/strict';
    import http from 'node:http';
    import { registerHooks, syncBuiltinESMExports } from 'node:module';
    const createServer = http.createServer;
    let server;
    http.createServer = (...args) => (server = createServer(...args));
    syncBuiltinESMExports();
    const hook = registerHooks({ resolve(specifier, context, next) {
      if (specifier.endsWith('/krm-test-player-browser.mjs')) return {
        url: 'data:text/javascript,export const launchChrome = async (...args) => globalThis.qaG6Launch(...args);', shortCircuit: true
      };
      return next(specifier, context);
    }});
    try {
      const { withPresentationPage } = await import(${JSON.stringify(new URL('./lib/qa-g6-browser-fixture.mjs', import.meta.url).href)});
      for (const failure of ['cleanup', 'settle', 'unsettled', 'run', 'launch', 'success', 'success-early-load']) {
        const fail = () => { throw new Error('probe ' + failure); };
        globalThis.qaG6Launch = (_executable, onEvent) => {
          if (failure === 'launch') fail();
          let documentLoaded = false;
          return {
            cdp: {
              call: async method => {
                if (method === 'Page.navigate') {
                  const load = () => {
                    documentLoaded = true;
                    onEvent?.({ method: 'Page.loadEventFired' });
                  };
                  if (failure === 'success-early-load') load();
                  else setImmediate(load);
                }
              },
              evaluate: async () => {
                assert.equal(documentLoaded, true, 'fixture evaluated before new document load');
                return true;
              }
            },
            cleanup: async () => failure === 'cleanup' ? fail() : {},
            settleCleanup: async () => failure === 'settle' ? fail() : {
              browser: failure !== 'unsettled', listener: true, profile_removed: true
            }
          };
        };
        try {
          const run = withPresentationPage(async () => { if (failure === 'run') fail(); });
          if (failure.startsWith('success')) await run;
          else await assert.rejects(run, failure === 'unsettled' ? /browser/ : new RegExp('probe ' + failure));
          assert.equal(server.listening, false, 'fixture HTTP listener leaked: ' + failure);
        } finally {
          if (server?.listening) await new Promise(resolve => server.close(resolve));
        }
      }
    } finally {
      hook.deregister();
      http.createServer = createServer;
      syncBuiltinESMExports();
    }
  `;
  const childEnv = { ...process.env };
  delete childEnv.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', '--input-type=module', '-e', probe],
    { env: childEnv, encoding: 'utf8', timeout: 90000, maxBuffer: 1024 * 1024 });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

function assertMutationKilled(name, result) {
  const output = result.stdout + result.stderr;
  assert.equal(result.error, undefined, name + ': ' + output);
  assert.equal(result.status, 1, name + ': mutation survived or runner failed\n' + output);
  assert.ok(output.includes('AssertionError [ERR_ASSERTION]: ' + mutations[name][4]),
    name + ': not the expected behavior assertion\n' + output);
  assert.doesNotMatch(output, /MUTATION_ANCHOR_MISSING|UNKNOWN_MUTATION/, output);
}

if (!mutation) test('mutation oracle rejects unrelated assertions, cleanup errors and tool failures', () => {
  const result = output => ({ status: 1, stdout: output, stderr: '' });
  for (const unrelated of [
    'AssertionError [ERR_ASSERTION]: fixture cleanup failed',
    'AssertionError [ERR_ASSERTION]: Q22 visibility: unrelated to title',
    'MUTATION_ANCHOR_MISSING: title',
    'Error: browser crashed',
  ]) assert.throws(() => assertMutationKilled('title', result(unrelated)), undefined, unrelated);
  assertMutationKilled('title', result('AssertionError [ERR_ASSERTION]: Q16 initial title: site name before scripts'));
});

if (!mutation) test('Q16/Q22 all eight presentation mutations are killed by DOM assertions', { timeout: 600000 }, () => {
  const childEnv = { ...process.env };
  delete childEnv.NODE_TEST_CONTEXT;
  for (const [name, change] of Object.entries(mutations)) {
    const result = spawnSync(process.execPath, [
      '--max-old-space-size=512', '--test', '--test-reporter=spec', '--test-timeout=120000',
      '--test-name-pattern=' + change[3], fileURLToPath(import.meta.url),
    ], { env: { ...childEnv, QA_G6_MUTATION: name }, encoding: 'utf8', timeout: 150000, maxBuffer: 1024 * 1024 });
    assertMutationKilled(name, result);
    console.log('KILLED ' + name);
  }
});
