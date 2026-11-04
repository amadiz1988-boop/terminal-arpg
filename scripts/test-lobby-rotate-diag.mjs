// Temporary rotation evidence: real lobby entry + existing authenticated telemetry transport and NDJSON sink.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {registerHooks, createRequire} from 'node:module';
import {createFixture} from './world-tree-browser-fixture.mjs';
import {createProductionTelemetry} from '../ops/ro-stack/web-experience/production-telemetry.mjs';
const require = createRequire(import.meta.url), {chromium} = require('playwright');
const read = name => readFileSync(new URL('../ops/ro-stack/' + name, import.meta.url), 'utf8');
const registry = JSON.parse(read('web-experience/action-registry.json'));
const DIAG = 'lobby_rotate_diag';
const identity = {accountId: 3};

async function checkRotation({source, limitsOnly = false} = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), 'lobby-rotate-diag-'));
  const sink = createProductionTelemetry({registry, enabled: true, canaryAccountIds: [3], rollingFilePath: path.join(directory, 'web-experience-telemetry.ndjson')});
  const fixture = createFixture({realPage: {index: read('dashboard/index.html'), registry: read('dashboard/world-tree/registry.generated.mjs')}, services: []});
  await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch();
  const context = await browser.newContext({viewport: {width: 393, height: 852}, isMobile: true, hasTouch: true});
  const received = [], accepted = [], errors = [];
  try {
    await context.route('**/api/session', async route => {
      const response = await route.fetch(), body = await response.json();
      await route.fulfill({response, json: {...body, webExperienceTelemetry: sink.publicConfig(identity)}});
    });
    await context.route('**/api/web-experience/telemetry', async route => {
      const events = route.request().postDataJSON().events ?? [];
      for (const event of events.filter(e => e.actionId === DIAG)) {
        received.push(event);
        const result = sink.record({...event, account: 'MUST_NOT_SAVE', token: 'MUST_NOT_SAVE', chat: 'MUST_NOT_SAVE'}, identity);
        accepted.push(result.accepted);
      }
      await route.fulfill({status: 202, json: {accepted: events.length}});
    });
    if (source !== undefined) await context.route('**/lobby-rotate-diag.mjs*', route => route.fulfill({contentType: 'text/javascript', body: source}));
    await context.addInitScript(() => Object.defineProperty(navigator, 'standalone', {value: true}));
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`);
    await page.locator('#selectEnter').waitFor({state: 'visible'});
    await page.locator('#selectEnter').click();
    await page.locator('#game:not(.hidden) #lobby.active .lobby-eye').waitFor();
    await context.clock.install();
    await context.clock.pauseAt(new Date());
    const fence = () => page.evaluate(() => new Promise(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => { channel.port1.close(); channel.port2.close(); resolve(); };
      channel.port2.postMessage(null);
    }));
    const dispatch = (type, count = 1) => page.evaluate(({type, count}) => {
      for (let i = 0; i < count; i++) {
        if (type === 'visualViewport.resize') visualViewport.dispatchEvent(new Event('resize'));
        else if (type === 'pointerdown' || type === 'click') document.querySelector('.lobby-eye').dispatchEvent(new PointerEvent(type, {bubbles: true, clientX: 20, clientY: 100, pointerId: 1}));
        else window.dispatchEvent(new Event(type));
      }
    }, {type, count});
    const drain = async () => { await page.evaluate(() => globalThis.flushWebExperienceTelemetry()); await fence(); };
    // A real emulated viewport rotation, followed by the browser's public pointer/click path.
    if (!limitsOnly) {
      const first = page.waitForRequest(request => request.url().endsWith('/api/web-experience/telemetry') && request.postDataJSON()?.events?.some(e => e.actionId === DIAG), {timeout: 10000});
      await page.setViewportSize({width: 852, height: 393});
      await dispatch('orientationchange');
      await dispatch('resize'); await dispatch('visualViewport.resize');
      await page.locator('.lobby-eye').tap();
      await first; await drain();
      assert.ok(received.some(e => e.eventType === 'orientationchange'));
      assert.ok(received.some(e => e.eventType === 'resize'));
      assert.ok(received.some(e => e.eventType === 'visualViewport.resize'));
      const pointer = received.find(e => e.eventType === 'pointerdown');
      const click = received.find(e => e.eventType === 'click');
      assert.ok(pointer && click, 'rotation records both real touch pointerdown and click');
      for (const field of ['innerWidth', 'innerHeight', 'clientHeight', 'vvWidth', 'vvHeight', 'vvOffsetTop', 'vvOffsetLeft', 'vvScale', 'clientX', 'clientY']) assert.equal(typeof click[field], 'number', field);
      assert.equal(click.innerWidth, 852); assert.equal(click.innerHeight, 393);
      assert.equal(click.navigatorStandalone, true); assert.equal(typeof click.displayModeStandalone, 'boolean');
      assert.ok(click.orientationType === null || typeof click.orientationType === 'string');
      assert.equal(typeof click.eyeOff, 'boolean');
      assert.match(click.hit, /^[a-z][\w-]*(?:#|\.)/); assert.match(click.target, /^[a-z][\w-]*(?:#|\.)/);
      assert.equal(click.pointerSeq, pointer.seq); assert.equal(click.clickAfterPointerdown, true);
      assert.ok(received.every(e => e.actionId === DIAG && e.diagSession && e.seq > 0));
      console.log('ROTATE_SAMPLE', JSON.stringify(click));
      // No touch record at or beyond the 10 second boundary, without waiting on wall time.
      await context.clock.runFor(10001); await drain();
      const before = received.length;
      await dispatch('pointerdown'); await dispatch('click'); await drain();
      assert.equal(received.length, before, 'the evidence window expires');
    }
    // A fresh explicit rotation owns exactly 20 records, including resize bursts and taps.
    await dispatch('orientationchange');
    await dispatch('resize', 25); await dispatch('visualViewport.resize', 25);
    await dispatch('pointerdown', 25); await dispatch('click', 25); await drain();
    const lastWindow = Math.max(...received.map(e => e.windowSeq));
    assert.equal(received.filter(e => e.windowSeq === lastWindow).length, 20, 'per-rotation cap includes all event sources');
    // Repeated windows cannot reset the per-connection total, even after leaving/returning.
    for (let i = 0; i < 8; i++) { await dispatch('orientationchange'); await dispatch('pointerdown', 24); await dispatch('click'); await drain(); }
    assert.equal(received.length, 100, 'connection total is capped at 100');
    assert.ok(accepted.every(Boolean), 'all diagnostic fields are accepted by the real sink');
    assert.deepEqual(errors, []);
    await sink.close();
    const files = await import('node:fs/promises').then(fs => fs.readdir(directory));
    const lines = (await readFile(path.join(directory, files.find(name => name.endsWith('.ndjson'))), 'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(lines.length, 100, 'one NDJSON row for every diagnostic event, without sampler coalescing');
    assert.deepEqual(lines.map(e => e.seq), received.map(e => e.seq));
    assert.ok(!JSON.stringify(lines).includes('MUST_NOT_SAVE'), 'receiver allowlist drops unrelated personal fields');
    assert.ok(lines.every(e => !('anonymousUserKey' in e) && !('accountId' in e)));
  } finally {
    await context.close(); await browser.close();
    fixture.server.closeAllConnections();
    await new Promise(resolve => fixture.server.close(resolve)); await sink.close();
    await rm(directory, {recursive: true, force: true});
  }
}

test('public mobile lobby rotation emits bounded, sanitized telemetry to the existing NDJSON sink', {timeout: 90000}, () => checkRotation());

// registerHooks transforms the module into a source export, then Playwright serves that in-memory source.
// No mutant or changed product file is written to disk.
for (const [name, from, to] of [
  ['send removed', '      globalThis.enqueueWebExperienceTelemetry(payload);', ''],
  ['window cap removed', 'windowCount >= 20 || ', ''],
  ['connection cap removed', 'totalCount >= 100', 'false'],
]) {
  test(`registerHooks mutant killed: ${name}`, {timeout: 90000}, async () => {
    const url = new URL('../ops/ro-stack/dashboard/lobby-rotate-diag.mjs', import.meta.url);
    const hook = registerHooks({load(specifier, context, next) {
      const result = next(specifier, context);
      if (new URL(specifier).pathname !== url.pathname) return result;
      const text = String(result.source);
      assert.equal(text.split(from).length - 1, 1, 'one mutation anchor');
      return {...result, format: 'module', source: `export default ${JSON.stringify(text.replace(from, to))};`};
    }});
    let source;
    try { source = (await import(url.href + '?mutant=' + encodeURIComponent(name))).default; }
    finally { hook.deregister(); }
    await assert.rejects(checkRotation({source, limitsOnly: name !== 'send removed'}), error => error.name === 'AssertionError' || error.name === 'TimeoutError');
  });
}
