// G8L-211 S11-A (M57, M51, M58): every way an odin_eye request can end, and the guards around it, from the toggle button and Native's pushes.
import assert from 'node:assert/strict';
import {ReasonText} from '../../ops/ro-stack/dashboard/reason-text.generated.mjs';
import {mob} from './odin-sight-browser.mjs';

export const clockAhead = s => s.page.clock.pauseAt(Date.now() + 2000);
const REFUSED = {status: 409, body: {code: 'ownership_conflict', error: 'ownership_conflict', admission: 'refused'}};
const REFUSED_RATE = {status: 409, body: {code: 'ODIN_EYE_RATE_LIMITED', error: 'ODIN_EYE_RATE_LIMITED', admission: 'refused'}};
const LOST = {status: 500, body: {error: 'internal'}};
const GAVE_UP_TEXT = '奧丁之眼暫時打不開，請稍後再試';
export const crowd = (from, count) => Array.from({length: count}, (_, i) => ({e: 'stop', id: from + i, x: 1, y: 1, at: 1}));
const stored = s => s.evaluate(() => localStorage.getItem('ghostIsland.odinEye.open'));
export const traces = async (s, metric) => (await s.probe()).traces.filter(row => row[1] === metric).length;
// Base + more items than the hold takes: opening finds a lossy hold and asks Native for a new base. The eye ends up open with no scene.
async function lossyOpen(s) {
  await s.click();
  await s.waitPosts(1);
  s.receipt(s.posts[0]);
  s.base(0);
  s.ev(1, ...crowd(1000, 2000)); s.ev(2, ...crowd(4000, 2000)); s.ev(3, ...crowd(7000, 2000));
  await s.settled();
  assert.equal((await s.diag()).lossy, true);
  s.eye(true);
  await s.waitOpen();
  await s.settled();
  assert.equal((await s.view()).blocked, true);
}
// Long spans: each due timer fires once and the frames in between are skipped, so that a 5 s deadline costs no 5 s of frames.
export async function runFor(s, ms) {
  await s.page.clock.fastForward(ms);
  await s.settled();
}
// The scene really is back: a new base and an entity, on a command id nobody used before.
async function sceneComes(s, data) {
  assert.equal(new Set(s.posts.map(row => row.commandId)).size, s.posts.length, 'every request has its own id');
  s.receipt(data);
  s.eye(true);
  s.base(0);
  s.ev(1, mob(100));
  await s.waitOpen();
  await s.settled();
  const view = await s.view();
  assert.equal(view.open, true);
  assert.equal(view.blocked, false);
  assert.ok(view.ids.includes(100));
  assert.equal((await s.diag()).request, null);
}

export const LIFECYCLE_SCENARIOS = [
  // --- M58 new cell: request failed x session open.
  {name: 'request failed with the session open: rate limited waits a second, asks again, and the scene comes back', deps: 'send:failure session:open', clock: true, async run(s) {
    await clockAhead(s);
    await lossyOpen(s);
    await runFor(s, 500);
    await s.waitPosts(2);
    s.receipt(s.posts[1], 'REJECTED', 'ODIN_EYE_RATE_LIMITED');
    await s.settled();
    const failed = await s.diag();
    assert.equal(failed.result.rejected, 1, 'the session keeps the diagnostic');
    assert.equal(failed.result.lastReason, 'ODIN_EYE_RATE_LIMITED');
    assert.equal(await s.isOpen(), true);
    await runFor(s, 999);
    assert.equal(s.posts.length, 2, 'still inside the retry gap');
    await runFor(s, 1);
    await s.waitPosts(3);
    assert.equal(s.posts[2].on, true);
    await sceneComes(s, s.posts[2]);
    assert.equal(await s.notice(), '');
  }},
  {name: 'request failed with the session open: a refused rate limit retries like the push does', deps: 'send:failure session:open', clock: true, async run(s) {
    await clockAhead(s);
    await lossyOpen(s);
    s.refuseNext(REFUSED_RATE);
    await runFor(s, 500);
    await s.waitPosts(2);
    await s.settled();
    assert.equal(await s.isOpen(), true);
    await runFor(s, 1000);
    await s.waitPosts(3);
    await sceneComes(s, s.posts[2]);
  }},
  {name: 'request failed with the session open: lost three times it closes, says so, tells Native once, and the next click really works', deps: 'send:failure session:open retry', clock: true, async run(s) {
    await clockAhead(s);
    await lossyOpen(s);
    s.refuseNext(LOST);
    await runFor(s, 500);
    await s.waitPosts(2);
    await s.settled();
    s.refuseNext(LOST);
    await runFor(s, 1000);
    await s.waitPosts(3);
    await s.settled();
    assert.equal(await s.isOpen(), true, 'inside the limit it still waits');
    assert.equal(await s.notice(), '');
    s.refuseNext(LOST);
    await runFor(s, 1000);
    await s.waitPosts(4);
    await s.settled();
    assert.deepEqual(s.posts.slice(1, 4).map(row => row.on), [true, true, true]);
    assert.equal(await s.isOpen(), false);
    assert.equal((await s.view()).open, false);
    assert.equal((await s.eyeState()).open, false);
    assert.equal(await s.notice(), GAVE_UP_TEXT);
    assert.equal(await traces(s, 'request_gave_up'), 1);
    assert.equal(await stored(s), '1', 'only the player clears the intent');
    await runFor(s, 500);
    await s.waitPosts(5);
    assert.equal(s.posts[4].on, false, 'Native is still on for an eye that closed');
    s.eye(false);
    await runFor(s, 10000);
    assert.equal(s.posts.length, 5, 'nothing more without a new request');
    await s.click();
    await runFor(s, 500);
    await s.waitPosts(6);
    assert.equal(s.posts[5].on, true);
    await sceneComes(s, s.posts[5]);
  }},
  {name: 'request failed with the session open: a refusal closes at once and says why, and asking again works', deps: 'send:failure session:open final', clock: true, async run(s) {
    await clockAhead(s);
    await lossyOpen(s);
    s.refuseNext(REFUSED);
    await runFor(s, 500);
    await s.waitPosts(2);
    await s.until('closed', async () => (await s.eyeState()).open === false);
    assert.equal(await s.isOpen(), false);
    assert.equal(await traces(s, 'request_gave_up'), 0, 'an answer, not a limit');
    assert.notEqual(await s.notice(), '');
    await runFor(s, 500);
    await s.waitPosts(3);
    assert.equal(s.posts[2].on, false);
    s.eye(false);
    await s.settled();
    await s.click();
    await runFor(s, 500);
    await s.waitPosts(4);
    assert.equal(s.posts[3].on, true);
    await sceneComes(s, s.posts[3]);
  }},
  {name: 'request failed with the session open: Native REJECTED closes it the same way', deps: 'eye:failure session:open', clock: true, async run(s) {
    await clockAhead(s);
    await lossyOpen(s);
    await runFor(s, 500);
    await s.waitPosts(2);
    s.receipt(s.posts[1], 'REJECTED', 'ODIN_EYE_STALE_VIEWER');
    await s.until('closed', async () => (await s.eyeState()).open === false);
    assert.equal(await s.notice(), '連線已更新，請重新打開奧丁之眼');
    assert.equal(await s.isOpen(), false);
  }},
  {name: 'off then on inside the gap reopens at once from Native\'s last push, and a lost request behind it still ends', deps: 'send:failure session:open reopen', clock: true, async run(s) {
    await clockAhead(s);
    await s.openEye();
    await runFor(s, 100);
    await s.click();
    await s.click();
    assert.equal(await s.isOpen(), true, 'Native still says on and no off left');
    s.refuseNext(LOST);
    await runFor(s, 500);
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, true);
    assert.equal((await s.view()).blocked, true);
    await s.settled();
    await runFor(s, 1000);
    await s.waitPosts(3);
    await sceneComes(s, s.posts[2]);
  }},
  // --- The closing deadline: a request nobody answers.
  {name: 'nothing answers: the request counts as failed at 5 s, three times, then the eye closes and says so', deps: 'send:lost', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    await runFor(s, 4999);
    assert.equal((await s.diag()).request.on, true);
    await runFor(s, 1);
    assert.equal((await s.diag()).request, null, 'over its deadline');
    await runFor(s, 1000);
    await s.waitPosts(2);
    await runFor(s, 5000);
    await runFor(s, 1000);
    await s.waitPosts(3);
    assert.equal((await s.eyeState()).open, true);
    await runFor(s, 5000);
    await s.until('closed', async () => (await s.eyeState()).open === false);
    assert.equal(await s.notice(), GAVE_UP_TEXT);
    await runFor(s, 6000);
    assert.equal(s.posts.length, 3);
    assert.deepEqual(s.posts.map(row => row.on), [true, true, true]);
  }},
  {name: 'receipt and eye:on without a base: the deadline still ends it, and each retry is a new on', deps: 'base:never eye:first', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.receipt(s.posts[0]);
    s.eye(true);
    await s.waitOpen();
    await s.settled();
    assert.equal((await s.diag()).request.answered, true);
    await runFor(s, 5000);
    await runFor(s, 1000);
    await s.waitPosts(2);
    s.receipt(s.posts[1]);
    await s.settled();
    await runFor(s, 5000);
    await runFor(s, 1000);
    await s.waitPosts(3);
    s.receipt(s.posts[2]);
    await s.settled();
    await runFor(s, 5000);
    await s.until('closed', async () => (await s.eyeState()).open === false);
    assert.equal(await s.isOpen(), false);
    assert.equal(await s.notice(), GAVE_UP_TEXT);
  }},
  {name: 'the hold ran out and the request deadline passes: the retry builds a session of its own', deps: 'eye:never retry', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.base(0);
    await s.settled();
    await s.page.clock.fastForward(3000);
    await s.until('hold released', async () => (await s.diag()).session === false);
    await runFor(s, 2000);
    await runFor(s, 1000);
    await s.waitPosts(2);
    assert.equal((await s.diag()).session, true);
    await sceneComes(s, s.posts[1]);
  }},
  {name: 'the base stops the deadline: a healthy scene is not asked for again', deps: 'base:later retry', clock: true, async run(s) {
    await clockAhead(s);
    await s.openEye([mob(100)]);
    assert.equal((await s.diag()).request, null);
    assert.equal((await s.diag()).attempts, 0);
    await runFor(s, 20000);
    assert.equal(s.posts.length, 1);
    assert.equal(await s.isOpen(), true);
  }},
  {name: 'a base from the hold stops the deadline too', deps: 'base:first retry', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.base(0);
    await s.settled();
    s.eye(true);
    await s.waitOpen();
    await s.settled();
    assert.equal((await s.diag()).request, null);
    await runFor(s, 20000);
    assert.equal(s.posts.length, 1);
  }},
  {name: 'closed while the retry waits: nothing more is sent', deps: 'send:failure close', clock: true, refuse: LOST, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    await s.settled();
    await s.click();
    await runFor(s, 5000);
    assert.equal(s.sentCount(true), 1);
  }},
  {name: 'disconnect with a request open: the old request neither retries nor closes anything', deps: 'disconnect:request', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.setAutoFull(false);
    s.dropStream();
    await s.until('reconnected', async () => { await s.page.clock.runFor(1000); return s.streams() >= 2 && s.viewerCount() >= 1; });
    await s.settled();
    assert.equal((await s.diag()).request, null);
    await runFor(s, 7000);
    assert.equal(s.posts.length, 1);
    assert.equal((await s.eyeState()).open, true);
  }},
  // --- M58 new cell: onPending x Native off. Whatever the request is doing, the picture follows Native.
  {name: 'Native off while an on is unanswered closes the picture at once; the answer that follows reopens it', deps: 'eye:off request:pending', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.eye(true);
    await s.waitOpen();
    await s.until('scene active', async () => (await s.probe()).sceneActive);
    s.eye(false);
    await s.settled();
    assert.equal(await s.isOpen(), false);
    assert.equal((await s.view()).open, false);
    await s.until('scene inactive', async () => (await s.probe()).sceneActive === false);
    assert.equal((await s.diag()).wanted, true, 'the on is still on its way');
    assert.equal(await stored(s), '1');
    s.receipt(s.posts[0]);
    s.eye(true);
    s.base(0);
    s.ev(1, mob(100));
    await s.waitOpen();
    await s.settled();
    assert.ok((await s.view()).ids.includes(100));
  }},
  {name: 'Native end frame while an on is unanswered closes the picture the same way', deps: 'base:end request:pending', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.eye(true);
    await s.waitOpen();
    s.end(1);
    await s.settled();
    assert.equal(await s.isOpen(), false);
    assert.equal((await s.diag()).wanted, true);
    s.receipt(s.posts[0], 'REJECTED', 'ODIN_EYE_NOT_RESIDENT');
    await s.until('closed', async () => (await s.eyeState()).open === false);
    assert.equal(await s.notice(), '角色目前不在地圖上，無法打開奧丁之眼');
  }},
  {name: 'Native off after a lost request: the tries already used still count, and it ends', deps: 'eye:off send:failure', clock: true, refuse: LOST, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    await s.settled();
    s.eye(true);
    await s.waitOpen();
    s.eye(false);
    await s.until('picture closed', async () => (await s.isOpen()) === false);
    s.refuseNext(LOST);
    await runFor(s, 500);
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, true);
    await s.settled();
    s.refuseNext(LOST);
    await runFor(s, 1000);
    await s.waitPosts(3);
    await s.until('closed', async () => (await s.eyeState()).open === false);
    assert.equal(await s.notice(), GAVE_UP_TEXT);
    await runFor(s, 7000);
    assert.equal(s.posts.length, 3, 'three tries, not one more');
    assert.equal(await stored(s), '1');
  }},
  {name: 'a receipt of another command says nothing about this request', deps: 'eye:failure foreign', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.eye(true);
    await s.waitOpen();
    s.receipt({commandId: '00000000-0000-4000-8000-000000000001', on: true}, 'REJECTED', 'ODIN_EYE_NOT_RESIDENT');
    await s.settled();
    assert.equal(await s.isOpen(), true);
    assert.equal(await s.notice(), '');
    s.receipt({commandId: '00000000-0000-4000-8000-000000000001', on: true});
    await s.settled();
    assert.equal((await s.diag()).request.answered, false);
  }},
  {name: 'an uncertain or pending receipt leaves the request unanswered', deps: 'eye:uncertain', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.eye(true);
    await s.waitOpen();
    s.receipt(s.posts[0], 'QUEUED');
    await s.settled();
    assert.equal((await s.diag()).request.answered, false, 'pending'); // The bus never lets a lower rank follow a higher one: pending goes first.
    s.receipt(s.posts[0], 'ACCEPTED', [...ReasonText.UNCERTAIN][0]);
    await s.settled();
    assert.equal((await s.diag()).request.answered, false, 'uncertain');
    s.eye(false);
    await s.settled();
    assert.equal((await s.diag()).wanted, true);
  }},
  {name: 'a late refusal after the base leaves the healthy scene alone', deps: 'eye:failure base:first', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.eye(true);
    s.base(0);
    s.ev(1, mob(100));
    await s.waitOpen();
    await s.settled();
    s.receipt(s.posts[0], 'REJECTED', 'ODIN_EYE_NOT_RESIDENT');
    await s.settled();
    assert.equal(await s.isOpen(), true);
    assert.equal(await s.notice(), '');
    assert.ok((await s.view()).ids.includes(100));
  }},
  {name: 'a late POST failure of an old on says nothing about the newer on', deps: 'send:failure late', clock: true, async run(s) {
    await clockAhead(s);
    let release;
    s.refuseNext({...REFUSED, wait: new Promise(resolve => { release = resolve; })});
    await s.click();
    await s.waitPosts(1);
    await s.click();
    await runFor(s, 500);
    await s.waitPosts(2);
    await s.click();
    await runFor(s, 500);
    await s.waitPosts(3);
    release();
    await s.settled();
    for (let trip = 0; trip < 2; trip += 1) await s.evaluate(() => fetch('/api/health').then(response => response.text()));
    assert.equal((await s.eyeState()).open, true);
    assert.equal((await s.diag()).request.on, true);
    assert.equal(await s.notice(), '');
  }},
  {name: 'closed with the on still open: its late refusal shows nothing', deps: 'eye:failure close', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    await s.click();
    s.receipt(s.posts[0], 'REJECTED', 'ODIN_EYE_NOT_RESIDENT');
    await s.settled();
    assert.equal(await s.notice(), '');
  }},
  {name: 'an unknown-closed result retries like a lost request', deps: 'eye:unknown', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.receipt(s.posts[0], 'CANCELLED', [...ReasonText.UNCERTAIN][0]);
    await s.settled();
    assert.equal((await s.eyeState()).open, true);
    await runFor(s, 1000);
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, true);
  }},
  {name: 'after the receipt a Native off is real, even with no base yet', deps: 'eye:off answered', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.receipt(s.posts[0]);
    s.eye(true);
    await s.waitOpen();
    s.eye(false);
    await s.until('picture closed', async () => (await s.isOpen()) === false);
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, true);
    const diag = await s.diag();
    assert.equal(diag.wanted, true);
    assert.deepEqual(diag.request, {on: true, answered: false}, 'a new request of its own');
  }},
  {name: 'a base the timeline refuses does not end the request', deps: 'base:failure request', async run(s) {
    await s.click();
    await s.waitPosts(1);
    s.eye(true);
    await s.waitOpen();
    s.sight({k: 'base', ss: 0, why: 'OPEN', map: 'prt_fild08'});
    await s.settled();
    assert.notEqual((await s.diag()).request, null);
    s.base(0);
    await s.settled();
    assert.equal((await s.diag()).request, null);
  }},
  {name: 'a new open intent gets three tries of its own', deps: 'send:failure retry budget', clock: true, refuse: LOST, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    await s.settled();
    await s.click();
    await runFor(s, 500);
    await s.waitPosts(2);
    await runFor(s, 500);
    s.refuseNext(LOST);
    await s.click();
    await s.waitPosts(3);
    await s.settled();
    assert.equal((await s.eyeState()).open, true, 'its first failure, not its third');
  }},
  {name: 'a new stream gets three tries of its own', deps: 'send:failure disconnect budget', clock: true, refuse: LOST, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    await s.settled();
    s.refuseNext(LOST);
    await runFor(s, 1000);
    await s.waitPosts(2);
    await s.settled();
    s.setAutoFull(false);
    s.dropStream();
    await s.until('reconnected', async () => { await s.page.clock.runFor(1000); return s.streams() >= 2 && s.viewerCount() >= 1; });
    s.refuseNext(LOST);
    s.full({on: false});
    await s.waitPosts(3);
    await s.settled();
    assert.equal((await s.eyeState()).open, true, 'its first failure, not its third');
  }},
  {name: 'a delta without state fields changes nothing', deps: 'eye:empty-delta', async run(s) {
    await s.openEye();
    s.delta(undefined);
    await s.settled();
    assert.deepEqual(s.errors, []);
    assert.equal(await s.isOpen(), true);
    assert.equal((await s.diag()).wanted, true);
  }},
  // --- MINOR-1: the latest intent reaches Native at the next push or stream, once per failure, no poll.
  {name: 'a refused off goes again on the next push, once', deps: 'send:failure off push', clock: true, async run(s) {
    await clockAhead(s);
    await s.openEye();
    await runFor(s, 500);
    await s.click();
    await s.waitPosts(2);
    s.receipt(s.posts[1], 'REJECTED', 'ODIN_EYE_RATE_LIMITED');
    await s.settled();
    assert.equal(s.posts.length, 2, 'not on a timer');
    await runFor(s, 5000);
    assert.equal(s.posts.length, 2);
    s.delta(undefined); // Any push will do, even one with no state fields.
    await s.waitPosts(3);
    assert.equal(s.posts[2].on, false);
    s.delta({hp: [80, 100]});
    await runFor(s, 1000);
    assert.equal(s.posts.length, 3, 'once');
    s.receipt(s.posts[2]);
    s.eye(false);
    await s.settled();
    s.delta({hp: [70, 100]});
    await runFor(s, 1000);
    assert.equal(s.posts.length, 3);
  }},
  {name: 'a refused off, then Native says off itself: nothing more goes', deps: 'send:failure off native-off', clock: true, async run(s) {
    await clockAhead(s);
    await s.openEye();
    await runFor(s, 500);
    await s.click();
    await s.waitPosts(2);
    s.receipt(s.posts[1], 'REJECTED', 'ODIN_EYE_RATE_LIMITED');
    s.eye(false);
    await s.settled();
    s.delta({hp: [90, 100]});
    await runFor(s, 1000);
    assert.equal(s.posts.length, 2);
  }},
  {name: 'a refused off stops after three tries until something new happens', deps: 'send:failure off limit', clock: true, async run(s) {
    await clockAhead(s);
    await s.openEye();
    await runFor(s, 500);
    await s.click();
    for (let count = 2; count <= 4; count += 1) {
      await s.waitPosts(count);
      s.receipt(s.posts[count - 1], 'REJECTED', 'ODIN_EYE_RATE_LIMITED');
      await s.settled();
      await runFor(s, 600);
      s.delta({hp: [count, 100]});
      await s.settled();
      await runFor(s, 600);
    }
    s.delta({hp: [5, 100]});
    await runFor(s, 1000);
    assert.equal(s.posts.length, 4);
  }},
  {name: 'an off lost to a 500 goes again with the next stream, once', deps: 'send:failure off reconnect', clock: true, async run(s) {
    await clockAhead(s);
    await s.openEye();
    await runFor(s, 500);
    s.refuseNext(LOST);
    await s.click();
    await s.waitPosts(2);
    await s.settled();
    s.setAutoFull(false);
    s.dropStream();
    await s.until('reconnected', async () => { await s.page.clock.runFor(1000); return s.streams() >= 2 && s.viewerCount() >= 1; });
    s.full({on: true});
    await s.waitPosts(3);
    assert.equal(s.posts[2].on, false);
    s.full({on: true});
    await runFor(s, 1000);
    assert.equal(s.posts.length, 3);
  }},
  {name: 'an off with no receipt in 5 s goes again on the next push', deps: 'send:lost off', clock: true, async run(s) {
    await clockAhead(s);
    await s.openEye();
    await runFor(s, 500);
    await s.click();
    await s.waitPosts(2);
    await runFor(s, 5000);
    assert.equal((await s.diag()).request, null);
    s.delta({hp: [90, 100]});
    await s.waitPosts(3);
    assert.equal(s.posts[2].on, false);
  }},
  {name: 'after giving up, the off keeps tries of its own', deps: 'send:failure off give-up', clock: true, async run(s) {
    await clockAhead(s);
    await lossyOpen(s);
    for (let count = 2; count <= 4; count += 1) {
      s.refuseNext(LOST);
      await runFor(s, count === 2 ? 500 : 1000);
      await s.waitPosts(count);
      await s.settled();
    }
    await runFor(s, 500);
    await s.waitPosts(5);
    assert.equal(s.posts[4].on, false);
    s.receipt(s.posts[4], 'REJECTED', 'ODIN_EYE_RATE_LIMITED');
    await s.settled();
    await runFor(s, 600);
    s.delta({hp: [90, 100]});
    await s.waitPosts(6);
    assert.equal(s.posts[5].on, false);
  }},
  {name: 'an open off survives an on and an off inside the gap', deps: 'send off gap', clock: true, async run(s) {
    await clockAhead(s);
    await s.openEye();
    await runFor(s, 500);
    await s.click();
    await s.waitPosts(2);
    await s.click();
    await s.click();
    s.receipt(s.posts[1], 'REJECTED', 'ODIN_EYE_RATE_LIMITED');
    await s.settled();
    await runFor(s, 600);
    s.delta({hp: [90, 100]});
    await s.waitPosts(3);
    assert.equal(s.posts[2].on, false);
  }},
  {name: 'a confirmed off ends the request', deps: 'send off', async run(s) {
    await s.openEye();
    await s.click();
    await s.waitPosts(2);
    assert.equal((await s.diag()).request.on, false);
    s.receipt(s.posts[1]);
    await s.settled();
    assert.equal((await s.diag()).request, null);
  }},
  {name: 'a refused on, then Native says on: one off, and only one', deps: 'eye:failure later-on', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.receipt(s.posts[0], 'REJECTED', 'ODIN_EYE_NOT_RESIDENT');
    await s.until('closed', async () => (await s.eyeState()).open === false);
    await runFor(s, 2000);
    assert.equal(s.posts.length, 1, 'Native never said on: nothing to take back');
    s.eye(true);
    await runFor(s, 500);
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, false);
    s.eye(true);
    await runFor(s, 1000);
    assert.equal(s.posts.length, 2);
  }},
  // --- MINOR-2 (R4): only the player's own close clears the stored intent. A Native close is its current state: the wanted eye asks again under M57.
  {name: 'Native closing a live stream\'s eye keeps the intent, asks once, and the scene comes back; the player\'s close clears it', deps: 'eye:later intent', async run(s) {
    await s.openEye([mob(100)]);
    s.setEpoch('sight-e2');
    s.full({on: false});
    await s.until('picture closed', async () => (await s.isOpen()) === false);
    assert.equal((await s.view()).open, false);
    assert.deepEqual((await s.view()).ids, []);
    assert.equal(await stored(s), '1');
    assert.equal((await s.diag()).wanted, true);
    await s.waitPosts(2);
    assert.deepEqual(s.posts.map(row => row.on), [true, true]);
    assert.notEqual(s.posts[1].commandId, s.posts[0].commandId);
    s.receipt(s.posts[1]);
    assert.equal(await s.isOpen(), false, 'M51: a receipt opens nothing');
    // The base beats eye:on: it waits in this session's hold.
    s.base(0);
    s.ev(1, mob(101));
    await s.settled();
    assert.equal(await s.isOpen(), false);
    s.eye(true);
    await s.waitOpen();
    await s.settled();
    const view = await s.view();
    assert.equal(view.open, true);
    assert.deepEqual(view.ids.filter(id => id === 100), [], 'nothing of the closed scene survives');
    assert.ok(view.ids.includes(101));
    assert.equal(s.posts.length, 2);
    await s.click();
    assert.equal(await stored(s), '0');
    await s.waitPosts(3);
    assert.equal(s.posts[2].on, false);
  }},
  {name: 'Native close with the base still to come: eye:on shows nothing of the closed scene', deps: 'eye:later base:later intent', async run(s) {
    await s.openEye([mob(100)]);
    s.eye(false);
    await s.until('picture closed', async () => (await s.isOpen()) === false);
    await s.waitPosts(2);
    s.receipt(s.posts[1]);
    s.eye(true);
    await s.waitOpen();
    await s.settled();
    assert.deepEqual((await s.view()).ids.filter(id => id === 100), [], 'a session of its own, not the old one reopened');
    s.base(0);
    s.ev(1, mob(101));
    await s.settled();
    const view = await s.view();
    assert.ok(view.ids.includes(101));
    assert.equal((await s.diag()).request, null);
  }},
  {name: 'Native end frame on an open eye keeps the intent; Native refusing the new on shows nothing, says why, and a click asks again', deps: 'base:end intent eye:failure', async run(s) {
    await s.openEye();
    s.end(1, 'OWNER');
    await s.until('picture closed', async () => (await s.isOpen()) === false);
    assert.equal(await stored(s), '1');
    await s.waitPosts(2);
    s.receipt(s.posts[1], 'REJECTED', 'ODIN_EYE_NOT_RESIDENT');
    await s.until('closed', async () => (await s.eyeState()).open === false);
    assert.equal(await s.isOpen(), false);
    assert.equal((await s.view()).open, false);
    assert.equal(await s.notice(), '角色目前不在地圖上，無法打開奧丁之眼');
    assert.equal(await stored(s), '1');
    await s.click();
    assert.equal(await s.isOpen(), false, 'Native has closed: a new click only asks');
    await s.waitPosts(3);
    assert.equal(s.posts[2].on, true);
    await sceneComes(s, s.posts[2]);
  }},
  {name: 'Native close, then the new on is lost three times: it says so, the intent stays, and the next click really works', deps: 'eye:later send:failure retry', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.receipt(s.posts[0]);
    s.eye(true);
    s.base(0);
    await s.waitOpen();
    await s.settled();
    s.refuseNext(LOST);
    s.eye(false);
    await s.until('picture closed', async () => (await s.isOpen()) === false);
    for (const count of [2, 3, 4]) {
      await runFor(s, 1000);
      await s.waitPosts(count);
      await s.settled();
      if (count < 4) s.refuseNext(LOST);
    }
    await s.until('closed', async () => (await s.diag()).wanted === false);
    assert.deepEqual(s.posts.map(row => row.on), [true, true, true, true]);
    assert.equal(await s.notice(), GAVE_UP_TEXT);
    assert.equal(await stored(s), '1');
    await runFor(s, 10000);
    assert.equal(s.posts.length, 4, 'pressure off: nothing goes until someone asks');
    await s.click();
    await runFor(s, 500);
    await s.waitPosts(5);
    assert.equal(s.posts[4].on, true);
    await sceneComes(s, s.posts[4]);
  }},
  {name: 'Native closing again and again asks three times a minute, then closes and says so; a click or a later minute asks again', deps: 'eye:off limit', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    const reopen = async (data, base = true) => {
      s.receipt(data);
      s.eye(true);
      if (base) s.base(0);
      await s.waitOpen();
      await s.settled();
    };
    await reopen(s.posts[0]);
    for (const count of [2, 3, 4]) {
      s.eye(false);
      await s.until('picture closed', async () => (await s.isOpen()) === false);
      await runFor(s, 500);
      await s.waitPosts(count);
      await reopen(s.posts[count - 1], count < 4); // The last one's base never comes: its deadline must not outlive the close.
    }
    assert.equal((await s.diag()).reasks, 3);
    // The end frame leaves Native's last pushed value at on: the page must still know Native closed.
    s.end(1, 'OWNER');
    await s.until('closed', async () => (await s.eyeState()).open === false);
    assert.equal(await s.isOpen(), false);
    assert.equal(await s.notice(), GAVE_UP_TEXT);
    assert.equal(await traces(s, 'request_gave_up'), 1);
    assert.equal(await stored(s), '1');
    await runFor(s, 5000);
    await runFor(s, 1000);
    await runFor(s, 10000);
    assert.equal(s.posts.length, 4, 'at the limit nothing more goes');
    await s.click();
    assert.equal(await s.isOpen(), false, 'Native closed: the click only asks');
    await runFor(s, 500);
    await s.waitPosts(5);
    await reopen(s.posts[4]);
    assert.equal((await s.diag()).reasks, 0, 'the player asked: a limit of its own');
    s.eye(false);
    await s.until('picture closed', async () => (await s.isOpen()) === false);
    await runFor(s, 500);
    await s.waitPosts(6);
    assert.equal((await s.eyeState()).open, true);
    await reopen(s.posts[5]);
    for (const count of [7, 8]) {
      s.eye(false);
      await s.until('picture closed', async () => (await s.isOpen()) === false);
      await runFor(s, 500);
      await s.waitPosts(count);
      await reopen(s.posts[count - 1]);
    }
    assert.equal((await s.diag()).reasks, 3);
    // In steps: the stream's watchdog must keep hearing Native.
    for (let step = 0; step < 6; step += 1) { s.full(undefined); await runFor(s, 10000); }
    s.eye(false);
    await s.until('picture closed', async () => (await s.isOpen()) === false);
    await runFor(s, 500);
    await s.waitPosts(9);
    assert.equal(s.posts[8].on, true, 'a minute later the count starts over');
    assert.equal((await s.eyeState()).open, true);
    assert.equal((await s.diag()).reasks, 1);
  }},
  {name: 'a new stream starts the Native-close count over', deps: 'eye:off limit disconnect', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.receipt(s.posts[0]);
    s.eye(true);
    s.base(0);
    await s.waitOpen();
    s.eye(false);
    await s.until('picture closed', async () => (await s.isOpen()) === false);
    await runFor(s, 500);
    await s.waitPosts(2);
    assert.equal((await s.diag()).reasks, 1);
    s.dropStream();
    await s.until('count reset', async () => (await s.diag()).reasks === 0);
  }},
  {name: 'the player closing while Native\'s close is being asked about: one off, the intent cleared, nothing reopens', deps: 'eye:later close', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.receipt(s.posts[0]);
    s.eye(true);
    s.base(0);
    await s.waitOpen();
    await s.settled();
    await runFor(s, 500);
    s.eye(false);
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, true);
    await s.click();
    assert.equal(await stored(s), '0');
    await runFor(s, 500);
    await s.waitPosts(3);
    assert.equal(s.posts[2].on, false);
    s.receipt(s.posts[1]);
    s.eye(true);
    await runFor(s, 10000);
    assert.equal(await s.isOpen(), false);
    assert.equal((await s.diag()).wanted, false);
    assert.equal(s.posts.filter(row => row.on).length, 2, 'no on after the close');
    assert.equal(await stored(s), '0');
  }},
];
