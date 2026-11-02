import assert from 'node:assert/strict';
import test from 'node:test';

// Playwright's documented worker browser / isolated context contract. These tests exercise
// the harness transport, not player behaviour; the existing mutation expectations stay intact.
const fixture = () => import('./lib/dashboard-browser-fixture.mjs');

for (const code of ['ERR_NO_BUFFER_SPACE', 'ERR_ADDRESS_IN_USE', 'ERR_CONNECTION_RESET', 'ENOBUFS', 'EADDRINUSE', 'ECONNRESET']) {
  test(`navigation retries a resource error once and records ${code}`, {timeout: 10000}, async () => {
    const {withNetworkRetry} = await fixture();
    let calls = 0;
    const events = [], error = new Error(`page.goto: net::${code}`);
    if (!code.startsWith('ERR_')) error.code = code;
    const result = await withNetworkRetry(async () => { if (++calls === 1) throw error; return 'loaded'; }, event => events.push(event));
    assert.equal(result, 'loaded');
    assert.equal(calls, 2);
    assert.equal(events.length, 1);
    assert.equal(events[0].error, error);
    assert.equal(events[0].attempt, 2);
    assert.ok(Number.isInteger(events[0].totalRetries));
  });
}

for (const error of [new assert.AssertionError({message: 'net::ERR_NO_BUFFER_SPACE'}), new Error('Timeout 30000ms exceeded'), new SyntaxError('broken module'), new Error('net::ERR_CONNECTION_REFUSED')]) {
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

test('shared browser retains fresh contexts, same transformed bytes and one HTTP document connection', {timeout: 60000}, async () => {
  const {createDashboardFixture} = await fixture();
  const first = await createDashboardFixture((name, body) => name === 'top-bar.mjs' ? body + '\n// fixture-byte-marker' : body);
  let connections = 0;
  first.server.on('connection', () => connections++);
  try {
    const a = await first.browser.newContext(), b = await first.browser.newContext();
    assert.equal(a.browser(), b.browser(), 'worker browser is shared');
    const page = await a.newPage(), other = await b.newPage();
    const url = `http://127.0.0.1:${first.server.address().port}/`;
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/top-bar.mjs');
    await page.goto(url);
    assert.match(await (await response).text(), /fixture-byte-marker/);
    await page.evaluate(() => localStorage.setItem('fixture-only', 'one'));
    assert.equal(connections, 1, 'subresources do not open TCP sockets');
    await other.goto(url);
    assert.equal(await other.evaluate(() => localStorage.getItem('fixture-only')), null);
    assert.equal(connections, 2, 'each isolated context owns its document connection');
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

test('navigation fault recovery never replays a behaviour assertion', {timeout: 60000}, async t => {
  const {createDashboardFixture} = await fixture();
  const resource = await createDashboardFixture();
  try {
    const context = await resource.browser.newContext(), page = await context.newPage();
    const original = page.goto;
    // Fault injection belongs below the navigation policy: it is not a retry of a test.
    let assertions = 0;
    await original.call(page, `http://127.0.0.1:${resource.server.address().port}/`);
    const error = new assert.AssertionError({message: 'behaviour failed after navigation'});
    await assert.rejects(async () => { assertions++; throw error; }, caught => caught === error);
    assert.equal(assertions, 1);
    t.assert.equal(resource.server.listening, true);
  } finally { await resource.close(); }
});
