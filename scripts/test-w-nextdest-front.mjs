// G8L-211 W-NEXTDEST page half (PLAN §3.2, §4.1; DECISIONS 2026-10-20 補給中按彩虹橋 / 狩獵鍵與彩虹橋流程 / PLAN §8 裁定 4):
//  - Native pushes f.dest while a supply journey is pending: derived.nextDestination {map, by}; null clears it.
//  - "補給完成後會前往 X" only when the player changed the destination (by:"player"); the automatic return shows nothing new (§8 Q4).
//  - A Native-decided farm press never starts the 30-second arrival wait and never ends as 結果未定 by a timer: the command's terminal ends it.
//  - The sentence has a Chinese map name, never an English code.
// The page's own classic scripts run in a vm (real StateDelta, command bus and followResult); only the clock is fake.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const read = (name) => readFileSync(new URL(name, dash), 'utf8');
const ctx = { setTimeout, clearTimeout, AbortController, AbortSignal };
ctx.globalThis = ctx;
for (const file of ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js', 'next-destination-ui.js']) runInNewContext(read(file), ctx);
const D = ctx.StateDelta, UI = ctx.NextDestinationUi;
const flush = async (n = 6) => { for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
const NAMES = { pay_fild04: '培倫野外 4', prt_fild08: '普隆德拉野外 8' };
const nameOf = (map) => NAMES[map] ?? map;
const id = '823e4567-e89b-42d3-a456-426614174000';

test('project: f.dest reaches derived.nextDestination; null clears it; a frame without dest leaves it alone', () => {
  const set = D.project({ phase: 'SUPPLY', dest: { map: 'pay_fild04', by: 'player' } }, 7, null);
  assert.deepEqual(set.derived.nextDestination, { map: 'pay_fild04', by: 'player' });
  const cleared = D.project({ phase: 'AUTO_FARM', dest: null }, 7, { derived: { nextDestination: { map: 'pay_fild04', by: 'player' } } });
  assert.equal(cleared.derived.nextDestination, null);
  assert.ok(!Object.hasOwn(D.project({ phase: 'SUPPLY' }, 7, null).derived, 'nextDestination'));
  // the null survives the "a pushed body never overwrites a known value with null" rule
  const previous = { nextDestination: { map: 'pay_fild04', by: 'player' } };
  assert.equal(D.pushedValueOmitted(previous, { nextDestination: null }, 'nextDestination', null), false);
  assert.equal(JSON.stringify(D.withoutOmittedFields(previous, { nextDestination: null })), '{"nextDestination":null}');
});

test('sentence: only a destination the player set is announced; the name is Chinese; an unknown map never leaks its code', () => {
  assert.equal(UI.derivedSentence({ nextDestination: { map: 'pay_fild04', by: 'player' } }, nameOf), '補給完成後會前往 培倫野外 4');
  assert.equal(UI.derivedSentence({ nextDestination: { map: 'pay_fild04', by: 'auto' } }, nameOf), null, '§8 Q4: the automatic return is not announced');
  assert.equal(UI.derivedSentence({ nextDestination: null }, nameOf), null);
  assert.equal(UI.derivedSentence({}, nameOf), null);
  const unknown = UI.derivedSentence({ nextDestination: { map: 'zzz_fild99', by: 'player' } }, nameOf);
  assert.ok(/[一-鿿]/.test(unknown) && !/zzz_fild99/.test(unknown) && !/[A-Za-z]{3,}_/.test(unknown), unknown);
});

test('stage text: the supply window line carries the sentence while the destination is set', () => {
  const derived = { nextDestination: { map: 'pay_fild04', by: 'player' } };
  assert.equal(UI.stageText('補給中', derived, nameOf), '補給中　補給完成後會前往 培倫野外 4');
  assert.equal(UI.stageText('補給中', { nextDestination: { map: 'pay_fild04', by: 'auto' } }, nameOf), '補給中');
  assert.equal(UI.stageText('尚未啟用', {}, nameOf), '尚未啟用');
});

test('CONFIRMED NEXT_DESTINATION_SET / UNCHANGED with the receipt value -> the sentence; nothing else is a "set" result', () => {
  const row = (reasonCode, receipt, status = 'CONFIRMED') => ({ commandId: id, charId: 7, action: 'world_map_teleport', status, reasonCode, receipt });
  for (const reason of ['NEXT_DESTINATION_SET', 'NEXT_DESTINATION_UNCHANGED'])
    assert.equal(UI.resultSentence(row(reason, { nextMap: 'pay_fild04', prevMap: 'prt_fild08' }), nameOf), '補給完成後會前往 培倫野外 4');
  assert.equal(UI.resultSentence(row('NEXT_DESTINATION_SET', null), nameOf), null, 'no value, no sentence (the pushed dest shows it)');
  assert.equal(UI.resultSentence(row('NEXT_DESTINATION_SET', { nextMap: 'pay_fild04' }, 'REJECTED'), nameOf), null);
  assert.equal(UI.resultSentence(row('WORLD_MAP_TELEPORT_CONFIRMED', { nextMap: 'pay_fild04' }), nameOf), null);
});

test('accepted(): only the Native-decided farm answer is a next-destination press', () => {
  assert.equal(UI.accepted({ reason: 'WORLD_MAP_NEXT_DESTINATION_QUEUED' }), true);
  for (const reason of ['WORLD_MAP_SUPPLY_QUEUED', 'WORLD_MAP_TELEPORT_QUEUED', 'WORLD_MAP_FARM_START_QUEUED', 'ALREADY_ON_TARGET_MAP', undefined])
    assert.equal(UI.accepted({ reason }), false);
  assert.equal(UI.accepted(null), false);
});

test('confirm texts: the farm map during a supply says it will not be interrupted; the town says it will; neither names an internal state', () => {
  const farm = UI.confirmText('培倫野外 4'), town = UI.townConfirmText('普隆德拉');
  assert.equal(farm, '目前正在補給，不會中斷。補給完成後會前往 培倫野外 4 掛機。');
  assert.equal(town, '會中斷目前的補給，立刻前往 普隆德拉。');
  assert.equal(UI.SUBMIT_TEXT, '設定為下一個掛機地圖');
  for (const text of [farm, town]) assert.ok(!/[A-Z]{3,}_[A-Z_]+/.test(text) && !/PERSISTENT|SERVER_AGENT|STOPPED/.test(text));
});

test('predicts(): the page predicts a Native-decided press only when the server switch is on AND Native pushed a pending journey (f.dest, the signal the server routes by); the server answer still decides', () => {
  const journey = { derived: { runtimePhase: 'SUPPLY', nextDestination: { map: 'prt_fild08', by: 'auto' } } };
  assert.equal(UI.predicts(journey, { nativeNextDestination: true }), true);
  assert.equal(UI.predicts(journey, { nativeNextDestination: false }), false, 'switch off: the old path will stop / refuse, so no "will not be interrupted" text');
  assert.equal(UI.predicts(journey, {}), false);
  assert.equal(UI.predicts(journey, null), false);
  // review M2: the phase name alone says nothing - Native reports RETURN_TO_FARM / INV_MAINT_BLOCKED / SUPPLY_HOME_REQUIRED for a plain AUTO_FARM too
  for (const runtimePhase of ['SUPPLY', 'INVENTORY_MAINTENANCE', 'RETURN_TO_FARM', 'INV_MAINT_BLOCKED', 'SUPPLY_HOME_REQUIRED', 'AUTO_FARM'])
    assert.equal(UI.predicts({ derived: { runtimePhase, nextDestination: null } }, { nativeNextDestination: true }), false, 'no journey: ' + runtimePhase);
  assert.equal(UI.predicts({ derived: { runtimePhase: 'SUPPLY' } }, { nativeNextDestination: true }), false, 'an older Native pushes no dest: never predicted');
  // a retrying own supply that stays in AUTO_FARM is a journey too
  assert.equal(UI.predicts({ derived: { runtimePhase: 'INV_MAINT_BLOCKED', nextDestination: { map: 'prt_fild08', by: 'auto' } } }, { nativeNextDestination: true }), true);
});

test('journeyPending(): exactly the shape the server routes by (a destination map name), nothing else', () => {
  for (const dest of [{ map: 'prt_fild08', by: 'auto' }, { map: 'prt_fild08', by: 'player' }]) assert.equal(UI.journeyPending({ derived: { nextDestination: dest } }), true);
  for (const dest of [null, undefined, '', 3, {}, { by: 'auto' }, { map: '' }, [], true]) assert.equal(UI.journeyPending({ derived: { nextDestination: dest } }), false, JSON.stringify(dest));
  assert.equal(UI.journeyPending(null), false);
  assert.equal(UI.arrivalDeadline(true), null, 'arrival after a supply takes minutes: no 30-second 結果確認中');
  assert.equal(UI.arrivalDeadline(false), 30000);
});

test('settle(): only Native "next destination set" says the sentence; another CONFIRMED row (a plain teleport) is a move the pushed map shows', async () => {
  const shown = [], id5 = 'c23e4567-e89b-42d3-a456-426614174000';
  const done = UI.settle({ commandId: id5, charId: 7, map: 'pay_fild04', nameOf, show: (t) => shown.push(t), isCurrent: () => true });
  D.commands.deliver({ command: { commandId: id5, charId: 7, action: 'world_map_teleport', status: 'CONFIRMED', reasonCode: null, receipt: null } });
  assert.equal((await done).status, 'CONFIRMED');
  assert.deepEqual(shown, [], 'no "補給完成後會前往" for a teleport that simply happened');
});

test('afterLostPost(): the lost answer of a predicted press follows its command; any other press keeps waiting for the arrival', async () => {
  assert.equal(JSON.stringify(UI.afterLostPost(true, new Promise(() => {}))), '{"reason":"WORLD_MAP_NEXT_DESTINATION_QUEUED"}');
  assert.equal(UI.accepted(UI.afterLostPost(true, new Promise(() => {}))), true);
  const arrival = await UI.afterLostPost(false, Promise.resolve({ player: { currentMap: 'pay_fild04' } }));
  assert.equal(arrival.arrival.player.currentMap, 'pay_fild04');
});

test('settle(): a pushed CONFIRMED shows the sentence at once; REJECTED throws its code; no timer ends it', async () => {
  const shown = [];
  const bus = D.commands;
  const confirmed = UI.settle({ commandId: id, charId: 7, nameOf, show: (text) => shown.push(text), isCurrent: () => true });
  bus.deliver({ command: { commandId: id, charId: 7, action: 'world_map_teleport', status: 'QUEUED', reasonCode: null } });
  await flush();
  assert.deepEqual(shown, [], 'QUEUED is not a result');
  bus.deliver({ command: { commandId: id, charId: 7, action: 'world_map_teleport', status: 'CONFIRMED', reasonCode: 'NEXT_DESTINATION_SET', receipt: { nextMap: 'pay_fild04', prevMap: 'prt_fild08' } } });
  const row = await confirmed;
  assert.equal(row.status, 'CONFIRMED');
  assert.deepEqual(shown, ['補給完成後會前往 培倫野外 4']);

  const id2 = '923e4567-e89b-42d3-a456-426614174000';
  const refused = UI.settle({ commandId: id2, charId: 7, nameOf, show: (text) => shown.push(text), isCurrent: () => true });
  bus.deliver({ command: { commandId: id2, charId: 7, action: 'world_map_teleport', status: 'REJECTED', reasonCode: 'NEXT_DESTINATION_JOURNEY_ENDED' } });
  await assert.rejects(refused, (error) => error.message === 'NEXT_DESTINATION_JOURNEY_ENDED' && error.code === 'NEXT_DESTINATION_JOURNEY_ENDED' && error.nativeDecided === true,
    'the refusal says it is Native\'s answer to a Native-decided press (its wording differs from the old path\'s, review m2/m3)');
});

test('wiring (app.js): the farm press asks the helper; the supply window line goes through stageText; the town confirm through townConfirmText; nothing hard-depends on the helper or on AbortSignal.any (review m1)', () => {
  const app = read('app.js');
  const apply = app.slice(app.indexOf("apply.onclick = () => {"), app.indexOf('controls.append(apply);'));
  assert.match(apply, /NextDestinationUi\?\.predicts\(lastState, farmMapAvailabilityData\)/, 'confirm text by switch and journey');
  assert.match(apply, /NextDestinationUi\.confirmText\(/);
  assert.match(apply, /NextDestinationUi\?\.arrivalDeadline\(predicts\) \?\? 30000/, 'no 30-second arrival wait for a press during a supply');
  assert.match(apply, /NextDestinationUi\?\.afterLostPost\(predicts, arrivalPromise\) \?\? arrivalPromise\.then/, 'a lost POST answer still has a closer');
  assert.match(apply, /NextDestinationUi\?\.finishPress\(\{result, arrivalWait,/);
  assert.ok(apply.indexOf('NextDestinationUi?.finishPress(') < apply.indexOf('preflightAccepted'), 'a next-destination press plays no teleport film');
  assert.match(apply, /arrivalWait\.signal/, 'the early arrival wait can be ended on its own');
  assert.match(apply, /travelSignal\.addEventListener\('abort', \(\) => arrivalWait\.abort\(\), \{ once: true \}\)/, 'it still ends with the press (no AbortSignal.any: Chrome 116 / Safari 17.4)');
  assert.ok(!app.includes('AbortSignal.any'), 'AbortSignal.any is newer than the rest of app.js (Safari 17.4)');
  assert.match(apply, /NextDestinationUi\?\.quiet\(arrivalResult\) \?\? arrivalResult/, 'an ended wait is not an unhandled rejection');
  assert.match(app, /NextDestinationUi\?\.stageText\(stageBase, live, mapDisplayName\) \?\? stageBase/, 'the supply window renders without the helper too');
  assert.match(app, /NextDestinationUi\?\.predicts\(lastState, farmMapAvailabilityData\) \? globalThis\.NextDestinationUi\.townConfirmText\(/);
  assert.ok(!/globalThis\.NextDestinationUi\.(predicts|arrivalDeadline|afterLostPost|finishPress|quiet|stageText|reasonText)\(/.test(app), 'every helper call tolerates a helper that did not load (staggered deploy, cache)');
  const html = read('index.html');
  const at = html.indexOf('/next-destination-ui.js'), appAt = html.indexOf('/app.js');
  assert.ok(at > 0 && at < appAt, 'the helper is loaded before app.js');
  assert.match(html, /\/next-destination-ui\.js\?v=[\w.-]+/);
});

test('without the helper the farm-map press is exactly the old one (review m1): the code a missing helper falls back to', () => {
  const app = read('app.js');
  const apply = app.slice(app.indexOf("apply.onclick = () => {"), app.indexOf('controls.append(apply);'));
  assert.match(apply, /const predicts = globalThis\.NextDestinationUi\?\.predicts\(lastState, farmMapAvailabilityData\) === true/, 'no helper = no prediction');
  assert.match(apply, /supplyNow \? globalThis\.NextDestinationUi\.confirmText\(map\.name\)/, 'the Native-decided wording is only built when the helper predicted');
});

test('finishPress(): a Native-decided answer ends the arrival wait, plays no film, and waits for the terminal only', async () => {
  const calls = [];
  const base = { arrivalWait: { abort: () => calls.push('abort') }, confirm: { classList: { add: (c) => calls.push(`confirm:${c}`) } },
    presentation: { preflightRejected: () => calls.push('rejected') }, charId: 7, map: 'pay_fild04', nameOf, show: (t) => calls.push(`show:${t}`), isCurrent: () => true };
  const other = await UI.finishPress({ ...base, commandId: id, result: { reason: 'WORLD_MAP_TELEPORT_QUEUED' } });
  assert.equal(other, false);
  assert.deepEqual(calls, [], 'any other answer is untouched');
  const id3 = 'a23e4567-e89b-42d3-a456-426614174000';
  const handled = UI.finishPress({ ...base, commandId: id3, result: { reason: 'WORLD_MAP_NEXT_DESTINATION_QUEUED' } });
  await flush();
  D.commands.deliver({ command: { commandId: id3, charId: 7, action: 'world_map_teleport', status: 'CONFIRMED', reasonCode: 'NEXT_DESTINATION_UNCHANGED', receipt: { nextMap: 'pay_fild04' } } });
  assert.equal(await handled, true);
  assert.deepEqual(calls, ['abort', 'confirm:hidden', 'rejected', 'show:補給完成後會前往 培倫野外 4']);
  // without a receipt the sentence still names the map the player asked for
  const id4 = 'b23e4567-e89b-42d3-a456-426614174000', shown = [];
  const bare = UI.settle({ commandId: id4, charId: 7, map: 'pay_fild04', nameOf, show: (t) => shown.push(t), isCurrent: () => true });
  D.commands.deliver({ command: { commandId: id4, charId: 7, action: 'world_map_teleport', status: 'CONFIRMED', reasonCode: 'NEXT_DESTINATION_SET', receipt: null } });
  await bare;
  assert.deepEqual(shown, ['補給完成後會前往 培倫野外 4']);
});

test('quiet(): a promise nobody awaits does not raise an unhandled rejection', async () => {
  let unhandled = 0;
  const onUnhandled = () => { unhandled += 1; };
  process.on('unhandledRejection', onUnhandled);
  try {
    UI.quiet(Promise.reject(new Error('aborted')));
    await flush();
  } finally { process.off('unhandledRejection', onUnhandled); }
  assert.equal(unhandled, 0);
});

test('no timer, no poll, no fetch in the helper (連線鐵律 1)', () => {
  const source = read('next-destination-ui.js');
  for (const forbidden of ['setInterval', 'requestAnimationFrame', 'fetch(', 'EventSource', 'addEventListener(\'focus\'', 'visibilitychange'])
    assert.ok(!source.includes(forbidden), forbidden);
});
