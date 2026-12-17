// Offline DOM/CSS fixture: real page, real presentation functions and modules, no game runtime.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { parse, serialize } from 'parse5';
import ts from 'typescript';
import { launchChrome } from '../../ops/ro-stack/krm-test-player-browser.mjs';
import { playerPageSource } from './player-page-source.mjs';

const dashboard = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
export const readDashboard = name => readFileSync(new URL(name, dashboard), 'utf8').replaceAll('\r\n', '\n');
export async function withPresentationPage(run, transform = (_name, source) => source) {
  const read = name => transform(name, readDashboard(name));
  const doc = parse(read('index.html'));
  function stripScripts(node) {
    node.childNodes = node.childNodes?.filter(child => child.tagName !== 'script');
    node.childNodes?.forEach(stripScripts);
  }
  stripScripts(doc);
  const app = transform('app.js', playerPageSource().replaceAll('\r\n', '\n'));
  const ast = ts.createSourceFile('app.js', app, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const functions = ['writeAfkStatus', 'setupFoldableWindows', 'mountCharacterConfigEditor'];
  const declarations = ast.statements.filter(node => ts.isFunctionDeclaration(node) && functions.includes(node.name?.text));
  assert.equal(declarations.length, functions.length, 'real presentation function discovery');
  const fixture = serialize(doc).replace('</body>', `<script>
    const $ = selector => document.querySelector(selector);
    let configEditorCharacterId = null;
    const account = new AbortController();
    const captureClassicAccountScope = () => ({ signal: account.signal, isCurrent: () => !account.signal.aborted });
    const huntSettingsContext = () => ({ characterId: configEditorCharacterId, classId: 0, skills: [], inventory: [] });
    ${declarations.map(node => node.getText(ast)).join('\n')}
    setupFoldableWindows();
  </script><script src="/panel-subtabs.js"></script></body>`);
  const server = createServer((req, res) => {
    const name = new URL(req.url, 'http://fixture.invalid').pathname.slice(1);
    if (!name) { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(fixture); return; }
    if (/^[\w.-]+\.(?:css|mjs|js)$/.test(name)) {
      try {
        res.setHeader('content-type', extname(name) === '.css' ? 'text/css' : 'text/javascript');
        res.end(read(name)); return;
      } catch { res.writeHead(404).end(); return; }
    }
    // No licensed images, production endpoints or credentials are needed by this fixture.
    res.writeHead(204).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser, onLoad;
  try {
    browser = await launchChrome('C:/Program Files/Google/Chrome/Application/chrome.exe', event => {
      if (event.method === 'Page.loadEventFired') onLoad?.();
    });
    const cdp = browser.cdp;
    // Page lifecycle event, not a sleep/retry/readiness polling loop.
    await cdp.call('Page.enable');
    await cdp.call('Runtime.enable');
    await cdp.call('Page.addScriptToEvaluateOnNewDocument', { source: 'window.fixtureLoaded = new Promise(resolve => window.addEventListener("load", resolve, {once:true}));' });
    let loadTimer;
    const loaded = new Promise((resolve, reject) => {
      onLoad = resolve;
      loadTimer = setTimeout(() => reject(new Error('FIXTURE_LOAD_TIMEOUT')), 15000);
    });
    try {
      await Promise.all([cdp.call('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` }), loaded]);
    } finally {
      clearTimeout(loadTimer);
      onLoad = undefined;
    }
    assert.equal(await cdp.evaluate('window.fixtureLoaded.then(() => true)'), true);
    await run(cdp);
  } finally {
    try {
      if (browser) {
        const cleanup = await browser.cleanup();
        const settled = await browser.settleCleanup();
        assert.ok(settled.browser && settled.listener && settled.profile_removed, JSON.stringify({cleanup, settled}));
      }
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  }
}
