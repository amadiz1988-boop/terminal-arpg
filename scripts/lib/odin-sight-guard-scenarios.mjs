// G8L-211 S11-A (M36, M57): the hold's exact limits, the sender's guards, the page entries, and the traces at the real receiver.
import assert from 'node:assert/strict';
import {mob, self} from './odin-sight-browser.mjs';
import {clockAhead, crowd, runFor, traces} from './odin-sight-lifecycle-scenarios.mjs';

const KIB_512 = 512 * 1024;

export const GUARD_SCENARIOS = [
  // --- The hold's limits, exact.
  {name: 'hold timer ends with the hold: 3 s after an open the session is still there', deps: 'base:first hold-timer', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.base(0);
    await s.settled();
    s.eye(true);
    await s.waitOpen();
    await runFor(s, 3100);
    const d = await s.diag();
    assert.equal(d.hold_expired, 0);
    assert.equal(d.session, true);
    assert.equal(await s.isOpen(), true);
  }},
  {name: 'a whole hold opens without asking Native again', deps: 'base:first eye:later hold-flush', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.base(0);
    await s.settled();
    s.eye(true);
    await s.waitOpen();
    await runFor(s, 700);
    assert.equal(s.posts.length, 1);
  }},
  {name: 'hold traces stop at the page ceiling while the count goes on', deps: 'base:pressure ceiling', async run(s) {
    await s.click();
    await s.waitPosts(1);
    for (let round = 0; round < 18; round += 1) {
      s.base(0);
      s.ev(1, ...crowd(1000, 2100));
      s.ev(2, ...crowd(4000, 2100));
    }
    await s.settled();
    const d = await s.diag();
    assert.equal(d.hold_dropped, 18);
    assert.equal(await traces(s, 'hold_dropped'), 16);
  }},
  {name: 'destroying a session forgets it was lossy', deps: 'base:pressure close', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.base(0);
    s.ev(1, ...crowd(1000, 2100));
    s.ev(2, ...crowd(4000, 2100));
    await s.settled();
    assert.equal((await s.diag()).lossy, true);
    await s.toggleBehindLock();
    assert.equal((await s.diag()).lossy, false);
  }},
  {name: 'hold byte limit is inclusive: a frame of exactly 512 KiB stays, one more byte does not', deps: 'base:pressure exact', async run(s) {
    await s.click();
    await s.waitPosts(1);
    const pad = bytes => { const empty = s.sightBytes({k: 'base', ss: 0, why: 'OPEN', map: 'prt_fild08', self: {...self(), nm: ''}}); return 'x'.repeat(bytes - empty); };
    s.base(0, {self: {...self(), nm: pad(KIB_512)}});
    await s.settled();
    let d = await s.diag();
    assert.equal(d.heldBytes, KIB_512);
    assert.equal(d.held, 1);
    assert.equal(d.hold_oversize, 0);
    s.base(0, {self: {...self(), nm: pad(KIB_512 + 1)}});
    await s.settled();
    d = await s.diag();
    assert.equal(d.held, 0);
    assert.equal(d.hold_oversize, 1);
  }},
  {name: 'hold item limit is inclusive: exactly 4096 items stay, one more does not', deps: 'base:pressure exact', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.base(0, {ev: crowd(1000, 4095)});
    await s.settled();
    let d = await s.diag();
    assert.equal(d.heldItems, 4096);
    assert.equal(d.held, 1);
    assert.equal(d.hold_oversize, 0);
    s.base(0, {ev: crowd(1000, 4096)});
    await s.settled();
    d = await s.diag();
    assert.equal(d.held, 0);
    assert.equal(d.hold_oversize, 1);
  }},
  {name: 'hold total: exactly the limit keeps the event, one byte over drops it down to the base', deps: 'base:pressure exact', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.base(0);
    await s.settled();
    const baseBytes = (await s.diag()).heldBytes;
    const event = bytes => ({...mob(100), nm: 'x'.repeat(bytes - s.sightBytes({k: 'ev', ss: 1, ev: [{...mob(100), nm: ''}]}))});
    s.ev(1, event(KIB_512 - baseBytes));
    await s.settled();
    let d = await s.diag();
    assert.equal(d.heldBytes, KIB_512);
    assert.equal(d.held, 2);
    assert.equal(d.hold_dropped, 0);
    s.base(0);
    s.ev(1, event(KIB_512 - baseBytes + 1));
    await s.settled();
    d = await s.diag();
    assert.equal(d.held, 1, 'only the base is left');
    assert.equal(d.hold_dropped, 1);
    assert.equal(d.lossy, true);
  }},
  // --- The sender's other guards.
  {name: 'no viewer token: nothing is sent, and the next full asks', deps: 'send:no-token', async run(s) {
    const token = await s.evaluate(() => { const original = globalThis.stateWriter.token; globalThis.__realToken = original; globalThis.stateWriter.token = () => ''; return Boolean(original()); });
    assert.equal(token, true);
    await s.click();
    await s.waitLoaded();
    await s.settled();
    assert.equal(s.posts.length, 0);
    assert.equal((await s.diag()).request, null);
    await s.evaluate(() => { globalThis.stateWriter.token = globalThis.__realToken; });
    s.full({on: false});
    await s.waitPosts(1);
    assert.equal(s.posts[0].on, true);
  }},
  {name: 'no character yet: nothing is sent', deps: 'send:no-character', async run(s) {
    await s.evaluate(() => { lastState = null; nativeLogCharacterId = 0; }); // eslint-disable-line no-undef -- app.js's own script scope.
    await s.click();
    await s.waitLoaded();
    await s.settled();
    assert.deepEqual(s.requests.filter(row => row.method === 'POST' && /ownership\/commands/.test(row.path)), []);
    const d = await s.diag();
    assert.equal(d.request, null);
    assert.equal(d.sentOn, null, 'nothing went out, so the next full still asks');
    assert.equal(d.wanted, true, 'a request that never left is no refusal');
    assert.equal((await s.eyeState()).open, true);
  }},
  {name: 'a repeated open while the log has no size asks only once', deps: 'send:duplicate intent', clock: true, async run(s) {
    await clockAhead(s);
    await s.page.locator('#game .tabs > button[data-tab="quests"]').click();
    const open = () => s.evaluate(() => { odinDamageView.open(false); }); // eslint-disable-line no-undef -- app.js's own script scope.
    await open();
    await s.waitPosts(1);
    await open();
    await runFor(s, 2000);
    assert.equal(s.posts.length, 1);
    assert.equal((await s.diag()).session, true);
  }},
  {name: 'closed when only Native\'s push says on: the off still goes', deps: 'send off native-only', clock: true, async run(s) {
    await clockAhead(s);
    await s.openEye();
    s.setAutoFull(true, {on: true});
    s.dropStream();
    await s.until('new stream full', async () => { await s.page.clock.runFor(50); return s.streams() >= 2 && (await s.diag()).nativeEye === true; });
    if (s.posts.length > 1) return assert.fail('the new stream must still be inside the send gap');
    await s.toggleBehindLock();
    await runFor(s, 500);
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, false);
    assert.equal(s.posts.length, 2);
  }},
  {name: 'closed with an on still in the gap and Native off: the on is cancelled', deps: 'send cancel', clock: true, async run(s) {
    await clockAhead(s);
    await s.openEye();
    await runFor(s, 500);
    await s.toggleBehindLock();
    await s.waitPosts(2);
    s.receipt(s.posts[1]);
    s.eye(false);
    await s.settled();
    await s.toggleBehindLock();
    await s.toggleBehindLock();
    await runFor(s, 2000);
    assert.equal(s.posts.length, 2);
  }},
  {name: 'a reconnected page does not trust the old stream\'s eye value', deps: 'disconnect eye-value', async run(s) {
    await s.openEye();
    s.setAutoFull(false);
    s.dropStream();
    await s.until('reconnected', () => s.streams() >= 2 && s.viewerCount() >= 1);
    await s.until('session destroyed', async () => (await s.diag()).session === false);
    await s.toggleBehindLock();
    await s.toggleBehindLock();
    assert.equal(await s.isOpen(), false, 'no push on this stream says on');
    for (let trip = 0; trip < 2; trip += 1) await s.evaluate(() => fetch('/api/health').then(response => response.text())); // A POST the toggles issued has arrived by now.
    assert.equal(s.sentCount(false), 0, 'nor is there anything to take back');
  }},
  // R3: the self-written scene (roOdinScene) is archived; what stops with the session is the session itself (Legacy's stage follows the eye).
  {name: 'a disconnect destroys the session', deps: 'disconnect', async run(s) {
    await s.openEye();
    s.setAutoFull(false);
    s.dropStream();
    await s.until('session destroyed', async () => (await s.diag()).session === false);
  }},
  // --- Page entries.
  {name: 'clicks while the module loads make one link and one request', deps: 'module:later', async run(s) {
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await s.page.route('**/odin-sight-link.mjs*', async route => { await held; await route.continue(); });
    await s.click();
    await s.click();
    await s.click();
    release();
    await s.waitPosts(1);
    await s.settled();
    await new Promise(resolve => setTimeout(resolve, 700)); // Past the send gap: a second link would have posted by now.
    assert.equal(s.posts.length, 1);
    await s.grant(s.posts[0], [mob(100)]);
    assert.ok((await s.view()).ids.includes(100));
  }},
  {name: 'closing after a failed module load does not load it again', deps: 'module:failure close', async run(s) {
    let tries = 0;
    await s.page.route('**/odin-sight-link.mjs*', route => { tries += 1; return route.abort(); });
    await s.click();
    await s.until('load refused', () => s.evaluate(() => globalThis.__sightProbe.loadFailures >= 1));
    await s.click();
    await s.settled();
    assert.equal(tries, 1);
    assert.equal(await s.diag(), null);
  }},
  {name: 'a sight frame counts as hearing from the stream', deps: 'stream heard', async run(s) {
    await s.openEye();
    s.setAutoFull(false);
    s.dropStream();
    await s.until('reconnected', () => s.streams() >= 2 && s.viewerCount() >= 1);
    await s.until('session destroyed', async () => (await s.diag()).session === false);
    await s.until('new stream silent', () => s.evaluate(() => stateStream?.readyState === 1 && stateStream?.heard !== true)); // eslint-disable-line no-undef -- app.js's own script scope.
    await s.toggleBehindLock();
    await s.toggleBehindLock();
    await s.until('session rebuilt', async () => (await s.diag()).session === true);
    s.base(0);
    await s.until('heard', () => s.evaluate(() => stateStream?.heard === true)); // eslint-disable-line no-undef -- app.js's own script scope.
  }},
  {name: 'the JSON value null as a sight frame is dropped', deps: 'base:failure', async run(s) {
    await s.openEye([mob(100)]);
    s.raw('sight', 'null');
    await s.settled();
    assert.deepEqual(s.errors, []);
    assert.equal((await s.view()).blocked, false);
  }},
  {name: 'a failing lane never stops the eye\'s own frame', deps: 'frame failure', async run(s) {
    await s.openEye();
    await s.evaluate(() => { globalThis.__sightProbe.throwTick = true; });
    const before = (await s.eyeState()).frames;
    await s.until('frames go on', async () => (await s.eyeState()).frames > before + 3);
    assert.deepEqual(s.errors, []);
  }},
  // --- MAJOR-3: the traces reach the real receiver (createPlayerWebObservatory behind /api/web-experience/telemetry).
  {name: 'hold and give-up traces are accepted by the real observatory', deps: 'trace receiver', clock: true, telemetry: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.base(0);
    s.ev(1, ...crowd(1000, 2100));
    s.ev(2, ...crowd(4000, 2100));
    await s.settled();
    assert.equal((await s.diag()).hold_dropped, 1);
    s.base(0, {ev: crowd(1000, 4096)});
    await s.settled();
    assert.equal((await s.diag()).hold_oversize, 1);
    s.base(0);
    await s.settled();
    await s.page.clock.fastForward(3000);
    await s.until('hold expired', async () => (await s.diag()).hold_expired === 1);
    await runFor(s, 2000);
    await runFor(s, 1000);
    await s.waitPosts(2);
    await runFor(s, 5000);
    await runFor(s, 1000);
    await s.waitPosts(3);
    await runFor(s, 5000);
    await s.until('gave up', async () => (await s.diag()).request_gave_up === 1);
    await s.page.locator('#game .tabs > button[data-tab="hunt"]').click(); // The page uploads on input only.
    const seen = await s.until('all four received', () => {
      const rows = s.telemetry.filter(row => row.domain === 'ODIN_SIGHT');
      return ['hold_dropped', 'hold_oversize', 'hold_expired', 'request_gave_up'].every(metric => rows.some(row => row.metric === metric)) && rows;
    });
    assert.deepEqual([...new Set(seen.filter(row => row.result.ok !== true).map(row => `${row.metric} ${row.result.error}`))], []);
    assert.ok(s.observatory.snapshot().metrics.some(row => row.domain === 'ODIN_SIGHT' && row.metric === 'request_gave_up'));
  }},
  {name: 'a failed module load reaches the real observatory too', deps: 'trace receiver module', telemetry: true, async run(s) {
    await s.page.route('**/odin-sight-link.mjs*', route => route.abort());
    await s.click();
    await s.until('load refused', () => s.evaluate(() => globalThis.__sightProbe.loadFailures >= 1));
    await s.page.locator('#game .tabs > button[data-tab="hunt"]').click();
    const row = await s.until('received', () => s.telemetry.find(item => item.domain === 'ODIN_SIGHT' && item.metric === 'link_load_failed'));
    assert.equal(row.result.ok, true, row.result.error);
  }},
];
