// G8L-211 S11-A (R4, M57, M51): only the player's close clears the stored intent; Native closing a wanted eye asks again, within a limit.
import assert from 'node:assert/strict';
import {mob} from './odin-sight-browser.mjs';
import {GAVE_UP_TEXT, LOST, clockAhead, runFor, sceneComes, stored, traces} from './odin-sight-lifecycle-scenarios.mjs';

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
