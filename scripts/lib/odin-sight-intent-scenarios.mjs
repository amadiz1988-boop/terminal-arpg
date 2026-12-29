// G8L-211 S11-A (R4, M57, M51): only the player's close clears the stored intent; Native closing a wanted eye asks again, within a limit.
import assert from 'node:assert/strict';
import {mob} from './odin-sight-browser.mjs';
import {GAVE_UP_TEXT, LOST, clockAhead, crowd, maintenanceButton, recoverStream, runFor, sceneComes, stored, traces} from './odin-sight-lifecycle-scenarios.mjs';

// Native's answer to the count-th post: receipt, eye on, and the base that ends the request.
async function answerLast(s, count) {
  await s.waitPosts(count);
  s.receipt(s.posts[count - 1]);
  s.eye(true);
  s.base(0);
  await s.waitOpen();
  await s.until('the base ended the request', async () => (await s.diag()).request === null);
}
// The clock stands still: the first re-ask waits for the gap, the later ones join it.
async function closeThrice(s) {
  for (const reasks of [1, 2, 3]) {
    s.eye(false);
    await s.until(`re-ask ${reasks}`, async () => (await s.diag()).reasks === reasks && (await s.isOpen()) === false);
    s.eye(true);
    await s.waitOpen();
  }
}
// In steps: the stream's watchdog must keep hearing Native.
async function hearNative(s, steps) {
  for (let step = 0; step < steps; step += 1) { s.full(undefined); await runFor(s, 10000); }
}

export const INTENT_SCENARIOS = [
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
    await s.toggleBehindLock();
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
    // R4b（12/05 使用者）：關眼過場跑完前按鈕不收；玩家等過場結束（按鈕解鎖）再按。
    await s.until('close transition done', async () => !(await s.evaluate(() => document.getElementById('odinEyeToggle').disabled)));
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
    assert.equal(await maintenanceButton(s), true, 'retries used up: 維護中');
    await s.click();
    await runFor(s, 600);
    assert.equal(s.posts.length, 4, 'a press during 維護中 asks nothing');
    await recoverStream(s);
    assert.equal(await maintenanceButton(s), false, 'the connection is back');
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
    assert.equal(await maintenanceButton(s), true, 'the limit is used up: 維護中');
    await s.click();
    await runFor(s, 600);
    assert.equal(s.posts.length, 4, 'a press during 維護中 asks nothing');
    // Back by Native's own eye being pushed on (no new stream, so the stream's reset of the count is not what the check below sees), then off again.
    s.eye(true);
    await s.until('maintenance over', async () => (await maintenanceButton(s)) === false);
    s.eye(false);
    await s.settled();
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
    await s.toggleBehindLock();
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
  // --- R5 (M36): what the review's survivors could break, each from the page's public entries.
  {name: 'on-off-on inside the gap sends one on at the end of the gap, and nothing after it', deps: 'send', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    await s.toggleBehindLock();
    await s.toggleBehindLock();
    await s.page.clock.runFor(500);
    await s.waitPosts(2);
    await s.settled();
    await s.page.clock.runFor(1000);
    await s.settled();
    assert.deepEqual(s.posts.map(row => row.on), [true, true]);
  }},
  {name: 'the close at the re-ask limit cancels the on still waiting for the gap', deps: 'eye:off limit send', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.receipt(s.posts[0]);
    s.eye(true);
    s.base(0);
    await s.waitOpen();
    await s.settled();
    await closeThrice(s);
    s.eye(false);
    await s.until('closed', async () => (await s.eyeState()).open === false);
    assert.equal(await s.notice(), GAVE_UP_TEXT);
    await runFor(s, 600);
    assert.deepEqual(s.posts.map(row => row.on), [true], 'an on left after the eye gave up');
  }},
  {name: 'a held base the timeline refuses keeps the request, and its retry brings the scene', deps: 'base:failure hold request', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.sight({k: 'base', ss: 0, why: 'OPEN', map: 'prt_fild08'}); // No self: rift-core refuses it.
    await s.until('base held', async () => (await s.diag()).held === 1);
    s.eye(true);
    await s.waitOpen();
    await s.settled();
    assert.deepEqual((await s.diag()).request, {on: true, answered: false}, 'a refused base is no base');
    await runFor(s, 5000); // The request's deadline.
    await runFor(s, 1000); // The retry's gap.
    await s.waitPosts(2);
    assert.equal(s.posts[1].on, true);
    s.receipt(s.posts[1]);
    s.base(0);
    s.ev(1, mob(100));
    await s.settled();
    assert.equal((await s.diag()).request, null);
    assert.ok((await s.view()).ids.includes(100));
    assert.equal(s.posts.length, 2);
  }},
  {name: 'the hold\'s loss asks once: Native closing and opening again sends no second on', deps: 'eye:off hold', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.receipt(s.posts[0]);
    s.base(0);
    for (const [ss, from] of [[1, 1000], [2, 4000], [3, 7000]]) s.ev(ss, ...crowd(from, 2000));
    await s.until('hold lost events', async () => (await s.diag()).lossy === true);
    s.eye(true);
    await s.waitOpen();
    await runFor(s, 600);
    await s.waitPosts(2);
    s.eye(false);
    await s.until('picture closed', async () => (await s.isOpen()) === false);
    s.eye(true);
    await s.waitOpen();
    await runFor(s, 600);
    assert.deepEqual(s.posts.map(row => row.on), [true, true]);
    assert.equal((await s.diag()).lossy, false);
  }},
  {name: 'an eye off on an eye that never opened, receipt or not, is no close: no new on, and the hold stays', deps: 'eye:off answered hold', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.receipt(s.posts[0]);
    s.base(0);
    await s.until('base held', async () => (await s.diag()).held === 1);
    s.eye(false);
    await runFor(s, 600);
    const diag = await s.diag();
    assert.equal(diag.reasks, 0);
    assert.equal(diag.held, 1);
    assert.equal(s.posts.length, 1);
    s.eye(true);
    await s.waitOpen();
    await s.settled();
    assert.equal((await s.view()).blocked, false, 'the held base is the scene');
    assert.equal(s.posts.length, 1);
  }},
  {name: 'the re-ask window ends at exactly 60 s', deps: 'eye:off limit', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await answerLast(s, 1);
    await closeThrice(s);
    await runFor(s, 500);
    await answerLast(s, 2);
    await hearNative(s, 5);
    s.full(undefined);
    await runFor(s, 9500); // 500 + 5 x 10000 + 9500 since the window opened.
    s.eye(false);
    await s.until('picture closed', async () => (await s.isOpen()) === false);
    const diag = await s.diag();
    assert.equal(diag.reasks, 1, 'a window of its own');
    assert.equal(diag.wanted, true);
  }},
  ...[
    ['a new intent starts a re-ask window of its own', async s => {
      await s.toggleBehindLock();
      await s.toggleBehindLock();
      await runFor(s, 500);
      await answerLast(s, 3);
    }],
    ['a new stream starts a re-ask window of its own', async s => {
      s.setAutoFull(true, {on: false});
      s.dropStream();
      await s.until('reconnected', async () => { await s.page.clock.runFor(1000); return s.streams() >= 2 && s.viewerCount() >= 1; });
      await answerLast(s, 3);
    }],
  ].map(([name, renew]) => ({name, deps: 'eye:off limit', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await answerLast(s, 1);
    // The old window opens here.
    s.eye(false);
    await s.until('re-ask 1', async () => (await s.diag()).reasks === 1);
    await runFor(s, 500);
    await answerLast(s, 2);
    await renew(s);
    assert.equal((await s.diag()).reasks, 0);
    await hearNative(s, 3);
    // The new window opens here: the old one would run out inside it.
    for (const count of [4, 5, 6]) {
      s.eye(false);
      await s.until('picture closed', async () => (await s.isOpen()) === false);
      await runFor(s, 500);
      await answerLast(s, count);
    }
    await hearNative(s, 3);
    s.eye(false);
    await s.until('picture closed', async () => (await s.isOpen()) === false);
    assert.equal((await s.diag()).wanted, false, 'the fourth close of this window gives up');
    assert.equal(await s.notice(), GAVE_UP_TEXT);
    assert.equal(s.posts.length, 6);
  }})),
];
