import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url), {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

// Playwright's documented worker browser / isolated context contract. These tests exercise
// the harness transport, not player behaviour; the existing mutation expectations stay intact.
import * as browserFixture from './lib/dashboard-browser-fixture.mjs';
const fixture = () => browserFixture;

for (const code of ['ERR_NO_BUFFER_SPACE', 'ERR_ADDRESS_IN_USE', 'ERR_CONNECTION_RESET', 'ENOBUFS', 'EADDRINUSE', 'ECONNRESET']) {
  test(`navigation retries a resource error once and records ${code}`, {timeout: 10000}, async () => {
    const {withNetworkRetry} = await fixture();
    let calls = 0;
    const events = [], error = new Error(`page.goto: net::${code}`);
    if (!code.startsWith('ERR_')) error.code = code;
    let result;
    await assert.doesNotReject(async () => { result = await withNetworkRetry(async () => { if (++calls === 1) throw error; return 'loaded'; }, event => events.push(event)); });
    assert.equal(result, 'loaded');
    assert.equal(calls, 2);
    assert.equal(events.length, 1);
    assert.equal(events[0].error, error);
    assert.equal(events[0].attempt, 2);
    assert.ok(Number.isInteger(events[0].totalRetries));
  });
}

for (const error of [new assert.AssertionError({message: 'net::ERR_NO_BUFFER_SPACE'}), Object.assign(new Error('net::ERR_NO_BUFFER_SPACE in previous call log'), {name: 'TimeoutError'}), new Error('Timeout 30000ms exceeded'), new SyntaxError('net::ERR_NO_BUFFER_SPACE in broken module'), new Error('net::ERR_CONNECTION_REFUSED')]) {
  test(`navigation does not retry ${error.name}: ${error.message}`, {timeout: 10000}, async () => {
    const {withNetworkRetry} = await fixture();
    let calls = 0;
    await assert.rejects(withNetworkRetry(async () => { calls++; throw error; }), caught => caught === error);
    assert.equal(calls, 1);
  });
}

test('persistent resource failure stops at two attempts and retains the final error', {timeout: 10000}, async () => {
  const {withNetworkRetry} = await fixture();
  let calls = 0;
  const error = new Error('page.goto: net::ERR_NO_BUFFER_SPACE'), events = [];
  await assert.rejects(withNetworkRetry(async () => { calls++; throw error; }, event => events.push(event)), caught => caught === error);
  assert.equal(calls, 2);
  assert.equal(events.length, 1);
});

test('shared browser retains fresh contexts, same transformed bytes and HTTP documents without subresource requests', {timeout: 60000}, async () => {
  const {createDashboardFixture} = await fixture();
  const first = await createDashboardFixture((name, body) => name === 'top-bar.mjs' ? body + '\n// fixture-byte-marker' : body);
  let connections = 0;
  const requests = [];
  first.server.on('connection', () => connections++);
  first.server.on('request', request => requests.push(new URL(request.url, 'http://fixture').pathname));
  try {
    const a = await first.browser.newContext(), b = await first.browser.newContext();
    assert.equal(a.browser(), b.browser(), 'worker browser is shared');
    const page = await a.newPage(), other = await b.newPage();
    const url = `http://127.0.0.1:${first.server.address().port}/`;
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/top-bar.mjs');
    await page.goto(url);
    assert.match(await (await response).text(), /fixture-byte-marker/);
    await page.evaluate(() => localStorage.setItem('fixture-only', 'one'));
    assert.ok(connections >= 1, 'document uses real TCP');
    assert.deepEqual(requests, ['/'], 'subresources never reach the HTTP sender');
    await other.goto(url);
    assert.equal(await other.evaluate(() => localStorage.getItem('fixture-only')), null);
    assert.ok(connections >= 2, 'isolated contexts own separate document connections');
    assert.deepEqual(requests, ['/', '/'], 'only documents use HTTP, including across contexts');
    const real = await fetch(url + 'top-bar.mjs');
    assert.match(await real.text(), /fixture-byte-marker/, 'HTTP sender uses the same transform');
  } finally { await first.close(); }
  assert.equal(first.server.listening, false);
  const second = await createDashboardFixture();
  try {
    const context = await second.browser.newContext(), page = await context.newPage();
    await page.goto(`http://127.0.0.1:${second.server.address().port}/`);
    assert.equal(await page.evaluate(() => localStorage.getItem('fixture-only')), null);
    await context.close();
  } finally { await second.close(); }
});

for (const method of ['goto', 'reload']) {
  for (const retryable of [true, false]) {
    test(`${method} wrapper ${retryable ? 'recovers transport errors' : 'never retries assertions'}`, {timeout: 60000}, async t => {
      const resource = await browserFixture.createDashboardFixture();
      try {
        const context = await resource.browser.newContext(), probe = await context.newPage();
        const prototype = Object.getPrototypeOf(probe), navigate = prototype[method];
        const error = retryable ? new Error(`page.${method}: net::ERR_NO_BUFFER_SPACE`) : new assert.AssertionError({message: 'net::ERR_NO_BUFFER_SPACE'});
        let calls = 0;
        const events = [];
        t.mock.method(console, 'error', (...args) => events.push(args));
        t.mock.method(prototype, method, async function (...args) {
          if (++calls === 1) throw error;
          return navigate.apply(this, args);
        });
        const page = await context.newPage(), url = `http://127.0.0.1:${resource.server.address().port}/`;
        if (method === 'reload') await page.goto(url);
        const operation = () => method === 'goto' ? page.goto(url) : page.reload();
        if (retryable) {
          await assert.doesNotReject(operation);
          assert.equal(calls, 2);
          assert.equal(events.length, 1);
          assert.equal(events[0][1].error, error);
          assert.equal(page.url(), url, 'the real navigation completes');
        } else {
          await assert.rejects(operation(), caught => caught === error);
          assert.equal(calls, 1);
          assert.equal(events.length, 0);
        }
      } finally { await resource.close(); }
    });
  }
}

test('browser newPage owns its context until page close', {timeout: 60000}, async () => {
  const resource = await browserFixture.createDashboardFixture();
  try {
    const page = await resource.browser.newPage(), context = page.context();
    let closed = false;
    context.once('close', () => { closed = true; });
    await page.close();
    assert.equal(closed, true);
  } finally { await resource.close(); }
});

for (const stage of ['browser', 'server']) {
  test(`acquisition failure at ${stage} retains original evidence and closes acquired resources`, {timeout: 10000}, async t => {
    const original = new Error(stage + ' acquisition failed'), cleanup = new Error('cleanup also failed'), events = [];
    let closes = 0;
    t.mock.method(console, 'error', (...args) => events.push(args));
    t.mock.method(chromium, 'launch', async () => {
      if (stage === 'browser') throw original;
      return {async close() { closes++; throw cleanup; }};
    });
    t.mock.method(http.Server.prototype, 'listen', () => { throw original; });
    await assert.rejects(browserFixture.createDashboardFixture(), caught => caught === original);
    assert.equal(closes, stage === 'server' ? 1 : 0);
    assert.ok(events.some(args => args.includes(original)), 'setup error remains visible before a mutation validator runs');
    if (stage === 'server') assert.ok(events.some(args => args.includes(cleanup)), 'cleanup failure remains visible too');
  });
}

test('cleanup failure retains a reported primary assertion as cause and still rejects', {timeout: 60000}, async t => {
  const resource = await browserFixture.createDashboardFixture(), context = await resource.browser.newContext();
  const browser = context.browser(), close = browser.close.bind(browser);
  const primary = new assert.AssertionError({message: 'primary behavior failure'}), cleanup = new Error('cleanup failure');
  t.mock.method(console, 'error', () => {});
  t.mock.method(browser, 'close', async () => { await close(); throw cleanup; });
  resource.report(primary);
  await assert.rejects(resource.close(), caught => caught instanceof AggregateError && caught.cause === primary && caught.errors.includes(cleanup));
  assert.equal(resource.server.listening, false);
});

test('server disposal still completes when browser cleanup reports an error', {timeout: 60000}, async t => {
  const {createDashboardFixture} = await fixture();
  const resource = await createDashboardFixture(), context = await resource.browser.newContext();
  const browser = context.browser(), close = browser.close.bind(browser), error = new Error('cleanup evidence');
  t.mock.method(browser, 'close', async () => { await close(); throw error; });
  await assert.rejects(resource.close(), caught => caught instanceof AggregateError && caught.errors.includes(error));
  assert.equal(resource.server.listening, false);
});
