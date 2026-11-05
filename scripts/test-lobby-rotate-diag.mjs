// Temporary rotation evidence: real lobby entry + existing authenticated telemetry transport and NDJSON sink.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {registerHooks, createRequire} from 'node:module';
import {EventEmitter} from 'node:events';
import {createFixture} from './world-tree-browser-fixture.mjs';
import {createProductionTelemetry} from '../ops/ro-stack/web-experience/production-telemetry.mjs';
const require = createRequire(import.meta.url), {chromium} = require('playwright');
const read = name => readFileSync(new URL('../ops/ro-stack/' + name, import.meta.url), 'utf8');
const registry = JSON.parse(read('web-experience/action-registry.json'));
const DIAG = 'lobby_rotate_diag';
const identity = {accountId: 3};

async function checkRotation({source, limitsOnly = false, burstOnly = false} = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), 'lobby-rotate-diag-'));
  let sink, fixture, browser, context;
  const received = [], accepted = [], errors = [], batches = [], arrivals = new EventEmitter();
  const until = predicate => new Promise((resolve, reject) => {
    if (predicate()) { resolve(); return; }
    const check = () => { if (predicate()) { clearTimeout(timer); arrivals.off('record', check); resolve(); } };
    const timer = setTimeout(() => {
      arrivals.off('record', check);
      reject(new Error('diagnostic arrival deadline: ' + JSON.stringify(received.map(e => [e.windowSeq, e.eventType]))));
    }, 10000);
    arrivals.on('record', check);
  });
  try {
    sink = createProductionTelemetry({registry, enabled: true, canaryAccountIds: [3], rollingFilePath: path.join(directory, 'web-experience-telemetry.ndjson')});
    fixture = createFixture({realPage: {index: read('dashboard/index.html'), registry: read('dashboard/world-tree/registry.generated.mjs')}, services: []});
    await new Promise((resolve, reject) => { fixture.server.once('error', reject); fixture.server.listen(0, '127.0.0.1', resolve); });
    browser = await chromium.launch();
    context = await browser.newContext({viewport: {width: 393, height: 852}, isMobile: true, hasTouch: true});
    await context.route(/\/api\/session(?:\?|$)/, async route => {
      const response = await route.fetch(), body = await response.json();
      await route.fulfill({response, json: {...body, webExperienceTelemetry: sink.publicConfig(identity)}});
    });
    await context.route('**/api/web-experience/telemetry', async route => {
      const events = route.request().postDataJSON().events ?? [];
      const diagnostics = events.filter(e => e.actionId === DIAG);
      if (diagnostics.length) batches.push(diagnostics);
      for (const event of diagnostics) {
        received.push(event);
        const result = sink.record({...event, account: 'MUST_NOT_SAVE', token: 'MUST_NOT_SAVE', chat: 'MUST_NOT_SAVE'}, identity);
        accepted.push(result.accepted); arrivals.emit('record');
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
    await context.clock.install({time: new Date('2026-11-04T08:00:00Z')});
    await context.clock.pauseAt(new Date('2026-11-04T08:00:01Z'));
    const fence = () => page.evaluate(() => new Promise(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => { channel.port1.close(); channel.port2.close(); resolve(); };
      channel.port2.postMessage(null);
    }));
    const dispatch = (type, count = 1) => page.evaluate(({type, count}) => {
      for (let i = 0; i < count; i++) {
        if (type === 'visualViewport.resize') visualViewport.dispatchEvent(new Event('resize'));
        else if (type === 'pointerdown' || type === 'click') (document.querySelector('.lobby-eye') ?? document.body).dispatchEvent(new PointerEvent(type, {bubbles: true, clientX: 20, clientY: 100, pointerId: 1}));
        else window.dispatchEvent(new Event(type));
      }
    }, {type, count});
    const drain = async () => { await page.evaluate(() => globalThis.flushWebExperienceTelemetry()); await fence(); };
    if (burstOnly) {
      // Same-task review replay: all sources share one burst, with the final dimensions retained.
      await page.evaluate(() => {
        window.dispatchEvent(new Event('orientationchange'));
        for (let i = 0; i < 25; i++) window.dispatchEvent(new Event('resize'));
        visualViewport.dispatchEvent(new Event('resize'));
        Object.defineProperty(window, 'innerWidth', {configurable: true, value: 811});
        const eye = document.querySelector('.lobby-eye');
        for (const type of ['pointerdown', 'click']) eye.dispatchEvent(new PointerEvent(type, {bubbles: true, clientX: 20, clientY: 100, pointerId: 7}));
      });
      await drain();
      assert.equal(received.filter(e => e.eventType === 'pointerdown' || e.eventType === 'click').length, 2, 'burst preserves input evidence');
      const sizes = received.filter(e => !['pointerdown', 'click'].includes(e.eventType));
      assert.equal(sizes.length, 1, 'one merged dimension sample per burst');
      assert.equal(sizes[0].innerWidth, 811, 'sample reads the last dimensions, not the first event');
      assert.equal(sizes[0].orientationchangeCount, 1);
      assert.equal(sizes[0].resizeCount, 25);
      assert.equal(sizes[0].visualViewportResizeCount, 1);
      assert.ok(batches.length <= 2, 'burst is not one POST per dimension event');
      assert.equal(received[2].pointerSeq, received[1].seq);
      assert.equal(received[2].clickAfterPointerdown, true);
      const dimensionCount = () => received.filter(e => !['pointerdown', 'click'].includes(e.eventType)).length;
      // Independent rendering boundaries and inputs still have a 250ms size sampling interval.
      for (let i = 0; i < 10; i++) { await dispatch('resize'); await context.clock.runFor(17); }
      await dispatch('pointerdown'); await dispatch('click'); await drain();
      assert.equal(dimensionCount(), 1, 'dimension samples are time throttled across frames and input boundaries');
      await context.clock.runFor(250); await dispatch('resize');
      await dispatch('pointerdown'); await dispatch('click'); await drain();
      assert.equal(dimensionCount(), 2, 'later size sample is released at the next input boundary');
      // Exhaust size slots over separate bursts, then prove they cannot consume the input reserve.
      for (let i = 0; i < 2; i++) {
        await context.clock.runFor(250); await dispatch('resize'); await dispatch('pointerdown'); await dispatch('click');
      }
      for (let i = 0; i < 24; i++) { await context.clock.runFor(250); await dispatch('resize'); }
      await dispatch('pointerdown'); await dispatch('click'); await drain();
      assert.equal(dimensionCount(), 4, 'dimensions have a separate four-sample quota');
      const inputStart = received.length;
      await dispatch('pointerdown'); await dispatch('click'); await drain();
      assert.equal(received.length, inputStart + 2, 'size quota cannot consume input quota');
      assert.equal(received.at(-1).clickAfterPointerdown, true);
      // Across rotations, at most 20 dimensions leave at least 80 lifetime input slots.
      for (let i = 0; i < 24; i++) { await dispatch('orientationchange'); await dispatch('pointerdown'); await dispatch('click'); }
      await drain();
      assert.equal(received.filter(e => !['pointerdown', 'click'].includes(e.eventType)).length, 20, 'lifetime dimensions have a separate quota');
      const lifetimeInputStart = received.length;
      await dispatch('pointerdown'); await dispatch('click'); await drain();
      assert.equal(received.length, lifetimeInputStart + 2, 'lifetime size quota cannot consume input quota');
      console.log('ROTATE_BURST', JSON.stringify({first: batches.slice(0, 2), sizes: 20, inputRetained: true}));
      return;
    }
    // A real emulated viewport rotation, followed by the browser's public pointer/click path.
    if (!limitsOnly) {
      const first = page.waitForRequest(request => request.url().endsWith('/api/web-experience/telemetry') && request.postDataJSON()?.events?.some(e => e.actionId === DIAG), {timeout: 10000});
      await page.setViewportSize({width: 852, height: 393});
      await dispatch('orientationchange');
      await dispatch('resize'); await dispatch('visualViewport.resize');
      await page.locator('.lobby-eye').tap();
      try { await first; } catch (error) {
        console.log('ROTATE_DEBUG', await page.evaluate(() => ({config: globalThis.__webExperienceTelemetryConfig, enqueue: typeof globalThis.enqueueWebExperienceTelemetry, flush: typeof globalThis.flushWebExperienceTelemetry, current: globalThis.stateWriter?.isCurrent?.(), body: document.body.className})), errors);
        throw error;
      }
      await until(() => received.some(e => e.eventType === 'click')); await drain();
      assert.ok(received.some(e => e.orientationchangeCount > 0));
      assert.ok(received.some(e => e.resizeCount > 0));
      assert.ok(received.some(e => e.visualViewportResizeCount > 0));
      const pointer = received.find(e => e.eventType === 'pointerdown');
      const click = received.find(e => e.eventType === 'click');
      assert.ok(pointer && click, 'rotation records both real touch pointerdown and click');
      for (const field of ['innerWidth', 'innerHeight', 'clientHeight', 'vvWidth', 'vvHeight', 'vvOffsetTop', 'vvOffsetLeft', 'vvScale', 'clientX', 'clientY']) assert.equal(typeof click[field], 'number', field);
      assert.equal(click.innerWidth, 852); assert.equal(click.innerHeight, 393);
      assert.equal(click.navigatorStandalone, true); assert.equal(typeof click.displayModeStandalone, 'boolean');
      assert.ok(click.orientationType === null || typeof click.orientationType === 'string');
      assert.equal(typeof click.eyeOff, 'boolean');
      assert.match(click.hit, /^[a-z][\w-]*(?:[#.][\w-]+)*$/); assert.match(click.target, /^[a-z][\w-]*(?:[#.][\w-]+)*$/);
      assert.equal(click.pointerSeq, pointer.seq); assert.equal(click.clickAfterPointerdown, true);
      assert.ok(received.every(e => e.actionId === DIAG && e.diagSession && e.seq > 0));
      console.log('ROTATE_SAMPLE', JSON.stringify(click));
      const pairedAt = received.length;
      await page.evaluate(() => {
        const fire = (type, pointerId, clientX) => document.body.dispatchEvent(new PointerEvent(type, {bubbles: true, pointerId, clientX, clientY: 100}));
        fire('pointerdown', 42, 20); fire('click', 42, 24);
        fire('pointerdown', 43, 20); fire('click', 44, 20);
        document.body.dispatchEvent(new MouseEvent('click', {bubbles: true, detail: 0}));
      });
      await until(() => received.length >= pairedAt + 5); await drain();
      const pair = received.slice(pairedAt, pairedAt + 5);
      assert.equal(pair[1].clickAfterPointerdown, true, 'normal finger drift preserves pointer identity');
      assert.equal(pair[1].pointerSeq, pair[0].seq);
      assert.equal(pair[1].clientX - pair[0].clientX, 4);
      assert.equal(pair[3].clickAfterPointerdown, false, 'different pointer cannot be paired');
      assert.equal(pair[4].clickAfterPointerdown, false, 'keyboard click cannot be paired');
      // No touch record at or beyond the 10 second boundary, without waiting on wall time.
      await context.clock.runFor(10001); await drain();
      const before = received.length;
      await dispatch('pointerdown'); await dispatch('click'); await drain();
      assert.equal(received.length, before, 'the evidence window expires');
    }
    // Public page navigation: no dimensions or taps outside the lobby, and returning does not revive the old window.
    await page.locator('#game .tabs button[data-tab="hunt"]').dispatchEvent('click');
    await page.locator('#hunt.active').waitFor(); await drain();
    const outsideCount = received.length;
    await dispatch('orientationchange'); await dispatch('resize'); await dispatch('visualViewport.resize');
    await dispatch('pointerdown'); await dispatch('click'); await drain();
    assert.equal(received.length, outsideCount, 'non-lobby pages send no rotation telemetry');
    await page.locator('#game .tabs button[data-tab="lobby"]').dispatchEvent('click');
    await page.locator('#lobby.active .lobby-eye').waitFor();
    await dispatch('pointerdown'); await dispatch('click'); await drain();
    assert.equal(received.length, outsideCount, 'returning cannot revive the previous evidence window');
    // Four size slots and sixteen input slots sum to the unchanged twenty-record window cap.
    const fillWindow = async () => {
      await dispatch('orientationchange');
      for (let i = 0; i < 4; i++) {
        await dispatch('resize', 25); await dispatch('visualViewport.resize', 25);
        await context.clock.runFor(300); await dispatch('pointerdown'); await dispatch('click');
      }
      await dispatch('pointerdown', 25); await dispatch('click', 25); await drain();
    };
    await fillWindow();
    await until(() => received.length >= outsideCount + 20);
    const lastWindow = Math.max(...received.map(e => e.windowSeq));
    assert.equal(received.filter(e => e.windowSeq === lastWindow).length, 20, 'per-rotation cap includes all event sources');
    // Repeated windows cannot reset either lifetime quota, even after leaving/returning.
    for (let i = 0; i < 8; i++) await fillWindow();
    await until(() => received.length >= 100);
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
    try { await context?.unrouteAll({ behavior: 'ignoreErrors' }); }
    finally {
      try { await context?.close(); }
      finally {
        try { await browser?.close(); }
        finally {
          if (fixture?.server.listening) {
            fixture.server.closeAllConnections();
            await new Promise(resolve => fixture.server.close(resolve));
          }
          try { await sink?.close(); }
          finally { await rm(directory, {recursive: true, force: true}); }
        }
      }
    }
  }
}

test('public mobile lobby burst merges dimensions and reserves input evidence', {timeout: 90000}, () => checkRotation({burstOnly: true}));

test('public mobile lobby rotation emits bounded, sanitized telemetry to the existing NDJSON sink', {timeout: 90000}, () => checkRotation());

test('rotation sink retains existing canary admission and rejects unknown diagnostic event types', {timeout: 10000}, async () => {
  for (const enabled of [false, true]) {
    const sink = createProductionTelemetry({registry, enabled, canaryAccountIds: [3]});
    try {
      assert.equal(sink.record({actionId: DIAG, eventType: 'click'}, {accountId: 4}).accepted, false);
      const invalid = sink.record({actionId: DIAG, eventType: 'chat', token: 'not-saved'}, identity);
      assert.equal(invalid.accepted, false);
      if (enabled) assert.deepEqual(invalid.errors, ['INVALID_ROTATE_DIAG']);
    } finally { await sink.close(); }
  }
});

test('rotation sink bounds pending writes and counts rejected overflow', {timeout: 10000}, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'lobby-rotate-pressure-'));
  const sink = createProductionTelemetry({registry, enabled: true, canaryAccountIds: [3], rollingFilePath: path.join(directory, 'telemetry.ndjson')});
  const event = {actionId: DIAG, eventType: 'resize', timestamp: Date.now(), diagSession: 'rotate_pressure', seq: 1, windowSeq: 1};
  try {
    // No await: disk promises cannot drain before the 101st record is admitted.
    for (let i = 0; i < 100; i++) assert.equal(sink.record(event, identity).accepted, true);
    assert.deepEqual(sink.record(event, identity), {accepted: false, dropped: true, errors: ['ROTATE_DIAG_QUEUE_FULL']});
    assert.equal(sink.status().accepted, 100);
    assert.equal(sink.status().rejected, 1);
    assert.equal(sink.status().telemetryDropped, 1);
    await sink.close();
    const {readdir} = await import('node:fs/promises');
    const file = (await readdir(directory)).find(name => name.endsWith('.ndjson'));
    assert.equal((await readFile(path.join(directory, file), 'utf8')).trim().split('\n').length, 100);
    assert.equal(sink.record(event, identity).accepted, false, 'closed sink cannot accumulate more writes');
  } finally { await sink.close(); await rm(directory, {recursive: true, force: true}); }
});

// registerHooks transforms the module into a source export, then Playwright serves that in-memory source.
// No mutant or changed product file is written to disk.
/** @type {Array<[string, Array<[string, string]>, boolean?]>} */
const mutations = [
  ['send removed', [['    globalThis.enqueueWebExperienceTelemetry(payload);', '']]],
  ['window cap removed', [['windowCount >= 20 || (input ? inputCount >= 16 : sizeCount >= 4)', 'false']]],
  ['connection cap removed', [['totalCount >= 100 || (input ? totalInputs >= 80 : totalSizes >= 20)', 'false']]],
  ['throttle removed', [["      // Input is the trailing boundary.", "      if (recordSize(now)) globalThis.flushWebExperienceTelemetry();\n      // Input is the trailing boundary."]], true],
  ['quotas merged', [
    ['(input ? inputCount >= 16 : sizeCount >= 4)', 'false'],
    ['(input ? totalInputs >= 80 : totalSizes >= 20)', 'false'],
    ['sizeCount >= 4 || totalSizes >= 20', 'windowCount >= 20 || totalCount >= 100'],
  ], true],
];
for (const [name, changes, burstOnly = false] of mutations) {
  test(`registerHooks mutant killed: ${name}`, {timeout: 90000}, async () => {
    const url = new URL('../ops/ro-stack/dashboard/lobby-rotate-diag.mjs', import.meta.url);
    const hook = registerHooks({load(specifier, context, next) {
      const result = next(specifier, context);
      if (new URL(specifier).pathname !== url.pathname) return result;
      let text = String(result.source);
      for (const [from, to] of changes) {
        assert.equal(text.split(from).length - 1, 1, 'one mutation anchor');
        text = text.replace(from, to);
      }
      return {...result, format: 'module', source: `export default ${JSON.stringify(text)};`};
    }});
    let source;
    try { source = (await import(url.href + '?mutant=' + encodeURIComponent(name))).default; }
    finally { hook.deregister(); }
    await assert.rejects(checkRotation({source, limitsOnly: name !== 'send removed', burstOnly}), error => {
      const expected = name === 'send removed' ? /waiting for event "request"/ : name === 'window cap removed' ? /per-rotation cap/ : name === 'connection cap removed' ? /connection total is capped/ : name === 'throttle removed' ? /one merged dimension sample/ : /separate four-sample quota/;
      assert.match(error.message, expected, 'the intended public behavior, not a tool error, kills the mutant');
      console.log('MUTANT_KILLED', name, error.message.split('\n')[0]);
      return true;
    });
  });
}
