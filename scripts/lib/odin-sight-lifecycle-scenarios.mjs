// G8L-211 S11-A (M57, M51, M58): every way an odin_eye request can end, and the guards around it, from the toggle button and Native's pushes.
import assert from 'node:assert/strict';
import {ReasonText} from '../../ops/ro-stack/dashboard/reason-text.generated.mjs';
import {mob} from './odin-sight-browser.mjs';

export const clockAhead = s => s.page.clock.pauseAt(Date.now() + 2000);
const AT_ONCE_MS = 2000; // Well under any wait of the page's give-up path (5 s a request, 17 s in all).
const REFUSED = {status: 409, body: {code: 'ownership_conflict', error: 'ownership_conflict', admission: 'refused'}};
const REFUSED_RATE = {status: 409, body: {code: 'ODIN_EYE_RATE_LIMITED', error: 'ODIN_EYE_RATE_LIMITED', admission: 'refused'}};
export const LOST = {status: 500, body: {error: 'internal'}};
export const GAVE_UP_TEXT = '奧丁之眼暫時打不開，請稍後再試';
export const crowd = (from, count) => Array.from({length: count}, (_, i) => ({e: 'stop', id: from + i, x: 1, y: 1, at: 1}));
export const maintenanceButton = s => s.evaluate(() => document.querySelector('#odinEyeToggle').classList.contains('is-maintenance'));
export const hintText = s => s.evaluate(() => { const h = document.querySelector('.odin-eye-hint'); return h && !h.hidden ? h.textContent : null; });
// 維護中 ends with the connection: a new stream's first push (odin-sight-link broken).
export async function recoverStream(s) {
  const streams = s.streams();
  s.dropStream();
  await s.until('reconnected', async () => { await s.page.clock.runFor(1000); return s.streams() > streams && s.viewerCount() >= 1; });
  await s.settled();
}
export const stored = s => s.evaluate(() => localStorage.getItem('ghostIsland.odinEye.open'));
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
export async function sceneComes(s, data) {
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
    // User 12/15 R3: retries used up = 維護中. The button is dimmed, a press only says so (no request, no open), and it does not ask again by itself.
    assert.equal((await s.diag()).broken, true);
    assert.equal(await maintenanceButton(s), true);
    for (let i = 0; i < 3; i++) { await s.click(); await runFor(s, 600); }
    assert.equal(s.posts.length, 5, 'a press during 維護中 sends nothing');
    assert.equal(await hintText(s), '奧丁之眼維護中');
    assert.equal((await s.eyeState()).open, false);
    // The connection comes back (a new stream's first push): the button is normal again and the next press really works.
    await recoverStream(s);
    assert.equal((await s.diag()).broken, false);
    assert.equal(await maintenanceButton(s), false);
    await s.click();
    await runFor(s, 500);
    await s.waitPosts(6);
    assert.equal(s.posts[5].on, true);
    await sceneComes(s, s.posts[5]);
  }},
  {name: 'sight status: 連線中, then 重新連線中 (第 1 次) (第 2 次) as each try times out, then nothing (維護中), and no try is sent by anything but the link', deps: 'send:failure retry status', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    assert.equal((await s.diag()).status, '連線中');
    await runFor(s, 5000); // The first try brought no base within 5 s.
    assert.equal((await s.diag()).status, '重新連線中（第 1 次）');
    await runFor(s, 1000);
    await s.waitPosts(2);
    assert.equal((await s.diag()).status, '重新連線中（第 1 次）', 'the retry in flight is still the first retry');
    await runFor(s, 5000);
    assert.equal((await s.diag()).status, '重新連線中（第 2 次）');
    await runFor(s, 1000);
    await s.waitPosts(3);
    await runFor(s, 5000);
    const gone = await s.diag();
    assert.equal(gone.status, null, 'given up: no wait text, the button says 維護中');
    assert.equal(gone.broken, true);
    assert.deepEqual(s.posts.slice(0, 3).map(row => row.on), [true, true, true], 'three tries and no more');
    await runFor(s, 10000);
    assert.equal(s.posts.filter(row => row.on === true).length, 3, 'nothing asks again by itself');
    // A base arriving at last (Native answered late) ends it: the picture is open and the status is gone.
    s.receipt(s.posts[2]); s.eye(true); s.base(0);
    await s.settled();
    assert.equal((await s.diag()).broken, false, 'a base ends 維護中');
  }},
  // G8L-211 ui-fixes (R44-R49): given up during a long map change, the page's own off closes Native's eye (the last frame end why:CLOSE), so no eye:on
  // ever comes back and 維護中 stayed till a reload. Native's push of the hero on another map is the fresh start (Legacy MapEngine.js onMapChange).
  {name: 'map change ends 維護中: given up, Native closes the eye, the same map pushed again keeps it, another map ends it, nothing is sent by itself', deps: 'send:failure retry status map', clock: true, async run(s) {
    await clockAhead(s);
    s.delta({map: 'prt_fild08'});
    await s.click();
    await s.waitPosts(1);
    s.receipt(s.posts[0]); s.eye(true); // Native opened the eye, but no base comes (the hero is between maps)
    for (let tries = 1; tries <= 3; tries++) { await runFor(s, 5000); if (tries < 3) { await runFor(s, 1000); await s.waitPosts(tries + 1); s.receipt(s.posts[tries]); } }
    await runFor(s, 500);
    await s.settled();
    assert.equal((await s.diag()).broken, true);
    assert.equal(s.posts.at(-1).on, false, 'the page closes the eye it gave up on');
    s.receipt(s.posts.at(-1)); s.eye(false); s.end(0);
    s.delta({map: 'prt_fild08'}); s.delta({x: 30}); s.delta({map: ''}); s.delta({map: null});
    await s.settled();
    assert.equal((await s.diag()).broken, true, 'the same map, no map or another field is no fresh start');
    assert.equal(await maintenanceButton(s), true);
    const sent = s.posts.length;
    s.delta({map: 'gef_fild07', x: 40, y: 40});
    await s.settled();
    assert.equal((await s.diag()).broken, false, 'the hero on another map ends 維護中');
    assert.equal(await maintenanceButton(s), false);
    await runFor(s, 10000);
    assert.equal(s.posts.length, sent, 'it does not open or ask by itself');
    await s.click();
    await runFor(s, 500);
    await s.waitPosts(sent + 1);
    assert.equal(s.posts[sent].on, true, 'the next press really asks');
    await sceneComes(s, s.posts[sent]);
  }},
  {name: 'server-wide 維護 switch: the heartbeat closes every eye, a press only says so, and the switch off brings it back', deps: 'maintenance flag', clock: true, async run(s) {
    await clockAhead(s);
    await s.openEye();
    assert.equal((await s.eyeState()).open, true);
    const before = s.posts.length;
    s.raw('heartbeat', JSON.stringify({timestamp: Date.now(), eyeMaint: 1}));
    await s.until('maintenance shown', () => maintenanceButton(s));
    assert.equal((await s.eyeState()).open, false, 'the open eye closes');
    assert.equal(await stored(s), '1', 'the remembered level stays: the switch is not the player close');
    await s.click();
    await runFor(s, 600);
    assert.equal(await hintText(s), '奧丁之眼維護中');
    assert.equal(s.posts.filter(row => row.on === true).length, 1, 'no new open request while the switch is on');
    s.raw('heartbeat', JSON.stringify({timestamp: Date.now()}));
    await s.until('maintenance gone', async () => !(await maintenanceButton(s)));
    await s.click();
    await runFor(s, 500);
    await s.waitPosts(before + 2);
    assert.equal(s.posts.at(-1).on, true, 'after the switch, a press opens again');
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
    // R4b（12/05 使用者）：關眼過場跑完前按鈕不收；玩家等過場結束（按鈕解鎖）再按。
    await s.until('close transition done', async () => { await runFor(s, 100); return !(await s.evaluate(() => document.getElementById('odinEyeToggle').disabled)); });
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
    await s.toggleBehindLock();
    await s.toggleBehindLock();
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
    await s.toggleBehindLock();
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
    s.eye(false);
    await s.settled();
    assert.equal(await s.isOpen(), false);
    assert.equal((await s.view()).open, false); // R3: no self-written scene to wait for (roOdinScene is archived)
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
    await s.toggleBehindLock();
    await runFor(s, 500);
    await s.waitPosts(2);
    await s.toggleBehindLock();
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
    await s.toggleBehindLock();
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
  {name: 'after the receipt a Native off is real, even with no base yet', deps: 'eye:off answered', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.receipt(s.posts[0]);
    s.eye(true);
    await s.waitOpen();
    s.eye(false);
    // At once, whatever ODIN_SIGHT_WAIT_MS says: the clock stands still, so the request's own deadline can never be what ends this.
    await s.until('picture closed at once', async () => (await s.isOpen()) === false, AT_ONCE_MS);
    await s.until('re-asked at once', async () => (await s.diag()).reasks === 1, AT_ONCE_MS);
    await s.page.clock.runFor(500);
    await s.until('the new on', () => s.posts.length >= 2, AT_ONCE_MS);
    assert.equal(s.posts[1].on, true);
    const diag = await s.diag();
    assert.equal(diag.wanted, true);
    assert.deepEqual(diag.request, {on: true, answered: false}, 'a new request of its own');
  }},
  // R3 MAJOR-1: only a base answers an on. The first on's base can arrive while the re-open's on still waits for the gap; that on then leaves on a running timeline.
  {name: 'a flip inside the send gap: the running stream\'s event does not answer the on that left after its base', deps: 'base:before-send ev request', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.receipt(s.posts[0]);
    s.eye(true);
    await s.waitOpen();
    await s.settled();
    await s.toggleBehindLock();
    await s.toggleBehindLock();
    await s.until('reopened', s.isOpen);
    assert.equal(s.posts.length, 1, 'the on waits for the gap');
    s.base(0);
    await s.settled();
    assert.equal((await s.view()).blocked, false, 'the timeline runs');
    await s.page.clock.runFor(500);
    await s.waitPosts(2);
    await s.settled();
    assert.deepEqual((await s.diag()).request, {on: true, answered: false}, 'the second on is out');
    s.ev(1, mob(100));
    await s.settled();
    assert.ok((await s.view()).ids.includes(100), 'the event was accepted');
    assert.deepEqual((await s.diag()).request, {on: true, answered: false}, 'an event is no base: the on still waits for its own');
    await runFor(s, 5000);
    await runFor(s, 1000);
    await s.page.clock.runFor(500);
    await s.waitPosts(3);
    assert.equal(s.posts[2].on, true, 'its deadline passed with no base: it goes again (M57)');
  }},
  // R3 MAJOR-2: the ruling is close-and-rebuild, so a session Native closed takes its diagnostics with it. A refusal no request waits for counts on the open session only.
  {name: 'a session Native closed is gone: the re-ask starts a new one with clean diagnostics', deps: 'eye:off session rebuild', clock: true, async run(s) {
    await clockAhead(s);
    await s.click();
    await s.waitPosts(1);
    s.receipt(s.posts[0]);
    s.eye(true);
    s.base(0);
    await s.waitOpen();
    await s.settled();
    s.receipt({commandId: globalThis.crypto.randomUUID(), on: true}, 'REJECTED', 'ODIN_EYE_NOT_RESIDENT');
    await s.settled();
    assert.equal((await s.diag()).result.rejected, 1, 'the open session heard it');
    assert.equal(await s.isOpen(), true, 'no request waited for it: the picture did not move');
    s.eye(false);
    await s.until('re-asked', async () => (await s.diag()).reasks === 1);
    assert.equal((await s.diag()).result.rejected, 0, 'a new session starts clean');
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
    await s.toggleBehindLock();
    await runFor(s, 500);
    await s.waitPosts(2);
    await runFor(s, 500);
    s.refuseNext(LOST);
    await s.toggleBehindLock();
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
    await s.toggleBehindLock();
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
    await s.toggleBehindLock();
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
    await s.toggleBehindLock();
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
    await s.toggleBehindLock();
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
    await s.toggleBehindLock();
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
    await s.toggleBehindLock();
    await s.waitPosts(2);
    await s.toggleBehindLock();
    await s.toggleBehindLock();
    s.receipt(s.posts[1], 'REJECTED', 'ODIN_EYE_RATE_LIMITED');
    await s.settled();
    await runFor(s, 600);
    s.delta({hp: [90, 100]});
    await s.waitPosts(3);
    assert.equal(s.posts[2].on, false);
  }},
  {name: 'a confirmed off ends the request', deps: 'send off', async run(s) {
    await s.openEye();
    await s.toggleBehindLock();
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
  {name: 'the accepting query is a strict false with no link: before any open, and after a refused module load', deps: 'module:failure query', async run(s) {
    const accepting = () => s.evaluate(() => globalThis.roOdinSight.accepting());
    assert.strictEqual(await accepting(), false, 'entered, never opened');
    await s.page.route('**/odin-sight-link.mjs*', route => route.abort());
    await s.click();
    await s.until('load refused', () => s.evaluate(() => globalThis.__sightProbe.loadFailures >= 1));
    assert.strictEqual(await accepting(), false, 'the module was refused');
  }},
];
