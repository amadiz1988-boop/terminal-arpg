// G8L-211 poll-audit 12/16: offline tests for sections (5) Web server and (6) Native of check-no-state-polling.mjs.
// Run: node --test scripts/test-check-no-state-polling-ext.mjs   (no repo, no network; temp dirs only)
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { findTimerPolls, findServerPolls, findNativePolls, scanServer, check, checkClassified, compareAllowlists } from './check-no-state-polling.mjs';

const TODAY = '2026-12-16';
function repo(files) { // a fake Web repo: server entry + whatever it imports
  const root = mkdtempSync(join(tmpdir(), 'nsp-'));
  for (const [rel, text] of Object.entries(files)) { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text); }
  mkdirSync(join(root, 'ops/ro-stack/dashboard'), { recursive: true });
  return root;
}

// ---------- 3 deliberate violations: each must be red ----------
test('violation 1: a new server-side reread timer in a module the server loads (state-sse* was the only server scope before)', (t) => {
  const root = repo({
    'ops/ro-stack/dashboard.mjs': "import { start } from './mail-watch.mjs';\nstart();\n",
    'ops/ro-stack/mail-watch.mjs': "export function start() { setInterval(async () => notify(await sql('SELECT * FROM mail WHERE unread=1')), 2000); }\n",
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const found = scanServer(root);
  assert.deepEqual(found, ["srv-timer::ops/ro-stack/mail-watch.mjs::export function start() { setInterval(async () => notify(await sql('SELECT * FROM mail WHERE unread=1')), 2000); }"]);
  assert.match(checkClassified(found, [], TODAY)[0], /^new-poll::srv-timer::ops\/ro-stack\/mail-watch\.mjs/);
});

test('violation 1b: reached through `export … from` (state-sse-rollout.mjs is loaded this way) and an aliased server timer', (t) => {
  const root = repo({
    'ops/ro-stack/dashboard.mjs': "export { Watch } from './watch.mjs';\n",
    'ops/ro-stack/watch.mjs': "export class Watch { constructor({ every = setInterval } = {}) { every(() => this.reread(), 1000); } }\n",
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(scanServer(root), ['timer-alias::ops/ro-stack/watch.mjs::export class Watch { constructor({ every = setInterval } = {}) { every(() => this.reread(), 1000); } }']);
});

test('violation 2: a client poll hidden behind a timer alias (the log-ping shape) - section (2) misses it, section (5) catches it', (t) => {
  const text = "const every = root.setInterval?.bind(root);\nevery(() => fetch('/api/state?view=lean'), 5000);\n";
  assert.deepEqual(findTimerPolls(text, 'ops/ro-stack/dashboard/x.js'), [], 'the existing rule is blind to the alias (this is the gap)');
  const root = repo({ 'ops/ro-stack/dashboard.mjs': '', 'ops/ro-stack/dashboard/x.js': text });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const found = scanServer(root);
  assert.deepEqual(found, ['timer-alias::ops/ro-stack/dashboard/x.js::const every = root.setInterval?.bind(root);']);
  assert.equal(checkClassified(found, [], TODAY).length, 1);
});

test('violation 3: a new Native timer that asks the DB every 500 ms (project code, not in the rAthena snapshot)', () => {
  const head = findNativePolls('void pa_mail_init(){ add_timer(gettick() + 500, pa_mail_poll, 0, 0); }\n', 'src/map/pa_mail.cpp');
  const added = check(head, []); // upstream has no such site
  assert.deepEqual(added, ['native-timer::src/map/pa_mail.cpp::pa_mail_poll']);
  assert.match(checkClassified(added, [], TODAY)[0], /^new-poll::native-timer::src\/map\/pa_mail\.cpp::pa_mail_poll$/);
});

test('violation 3c: a timer behind the shared setter counts at its caller; the setter itself is no free pass', () => {
  const at = (text, file = 'src/map/pa_x.cpp') => findNativePolls(text, file);
  const setter = 'void rearm(int32& timer_id, TimerFunc timer, t_tick at) {\n\tif (timer_id != INVALID_TIMER) { delete_timer(timer_id, timer); }\n\ttimer_id = add_timer(at, timer, 0, 0);\n}\n';
  assert.deepEqual(at(setter), [], 'its callers are counted instead');
  assert.deepEqual(at('void rearm(int32& timer_id, TimerFunc timer, t_tick at);\n'), []);
  const caller = at('void go() { pa_sched::rearm(poll_tid, pa_poll, gettick() + 500); pa_sched::arm_deadline(pa_late, "pa_late", at, 1); pa_sched::rearm(pa_sched::Subsystem::FARM); }\n');
  assert.deepEqual(caller, ['native-timer::src/map/pa_x.cpp::pa_poll', 'native-timer::src/map/pa_x.cpp::pa_late']);
  assert.equal(checkClassified(caller, [], TODAY).length, 2, 'an unregistered caller is red');
  assert.deepEqual(at(setter.replace('rearm', 'wake_later')), ['native-timer::src/map/pa_x.cpp::timer'], 'a new setter is red until it is listed');
  assert.deepEqual(at(setter.replace('add_timer(at, timer', 'add_timer(at, pa_poll')), ['native-timer::src/map/pa_x.cpp::pa_poll'], 'a timer of its own inside a setter is red');
});

test('violation 3b: traffic-driven TTL reread and a SQL EVENT are red too', () => {
  assert.equal(findServerPolls('if (now() - policyAt >= policyTtlMs) policy = await sql("SELECT 1");\n', 'ops/ro-stack/a.mjs')[0].split('::')[0], 'ttl-reread');
  assert.equal(findNativePolls('CREATE EVENT pa_sweep ON SCHEDULE EVERY 1 SECOND DO DELETE FROM t;\n', 'sql-files/upgrades/x.sql')[0].split('::')[0], 'native-sql-event');
});

// ---------- 3 normal writings: each must stay green ----------
test('normal 1: push-driven server code (frame in, push out, no timer) finds nothing', (t) => {
  const root = repo({
    'ops/ro-stack/dashboard.mjs': "export { relay } from './relay-fanout.mjs';\n",
    'ops/ro-stack/relay-fanout.mjs': "export const relay = (hub, broker) => hub.on('frame', (frame) => broker.push(frame.cid, frame)); // setInterval in a comment is ignored\n",
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(scanServer(root), []);
});

test('normal 2: Native pushes in the ack callback (rAthena intif_parse_StorageSaved shape) - no timer, nothing found', () => {
  const text = 'static void pa_storage_saved(int32 fd) { auto* sd = map_id2sd(RFIFOL(fd, 2)); clif_updatestatus(*sd, SP_ZENY); pa_notify::mark(sd, INVENTORY); }\n';
  assert.deepEqual(findNativePolls(text, 'src/map/intif.cpp'), []);
});

test("normal 3: rAthena's own timers are subtracted (same file::callback in the upstream snapshot) and a listed bounded wait passes", () => {
  const up = findNativePolls('auction->auction_end_timer = add_timer( gettick() + tick , auction_end_timer, auction->auction_id, 0);\n', 'src/char/int_auction.cpp');
  assert.deepEqual(check(up, up), []);
  const deadline = findServerPolls('const timer = setTimeout(() => finish(new Error("逾時")), 12_000);\n', 'ops/ro-stack/http-wait.mjs');
  assert.deepEqual(checkClassified(deadline, [{ key: deadline[0], cls: '③', reason: '單次 12 秒期限' }], TODAY), []);
});

// ---------- allowlist rules: may only shrink, ①② must have a package and a date ----------
const poll = { key: 'native-timer::src/map/a.cpp::pa_poll', cls: '①', reason: 'N-01', pkg: 'PK-N1', until: '2027-01-15' };
test('allowlist: ①② without pkg/until, until past the deadline, an expired until, and a fixed (stale) entry are red', () => {
  assert.match(checkClassified([poll.key], [{ ...poll, pkg: undefined }], TODAY)[0], /allow-invalid/);
  assert.match(checkClassified([poll.key], [{ ...poll, until: '2027-01-16' }], TODAY)[0], /allow-invalid/);
  assert.match(checkClassified([poll.key], [poll], '2027-01-16')[0], /allow-expired/);
  assert.match(checkClassified([], [poll], TODAY)[0], /^allow-stale::/);
  assert.match(checkClassified([poll.key], [{ key: poll.key, cls: '④' }], TODAY)[0], /allow-invalid/, 'reason is required');
  assert.deepEqual(checkClassified([poll.key], [poll], TODAY), []);
  assert.deepEqual(checkClassified([poll.key], [{ ...poll, pkg: undefined, until: undefined, keep: 'USER 2026-10-16' }], TODAY), []);
});

test('pins vs origin/main: no new key, no larger n, no later until, no reclassify without fixedBy, no new keep', () => {
  assert.deepEqual(compareAllowlists([poll], [poll]), []);
  assert.deepEqual(compareAllowlists([poll], []), [], 'removing is always allowed');
  assert.match(compareAllowlists([], [poll])[0], /^pin-added::/);
  const once = { key: 'srv-timer::a.mjs::setTimeout(() => {', cls: '③', reason: '單次逾時' };
  assert.deepEqual(compareAllowlists([], [once]), [], 'a bounded one-shot timer may be registered with its reason');
  assert.deepEqual(compareAllowlists([once], [{ ...once, n: 2 }]), []);
  assert.match(compareAllowlists([], [{ ...once, reason: '' }])[0], /^pin-added::/);
  assert.match(compareAllowlists([], [{ ...once, keep: true }])[0], /^pin-added::/);
  assert.match(compareAllowlists([], [{ ...once, cls: '②' }])[0], /^pin-added::/);
  const ahead = { key: 'native-timer::src/map/a.cpp::cb', cls: '③', reason: '單次', ahead: '#1' };
  assert.deepEqual(checkClassified([], [ahead]), [], 'a Native timer newer than the Web pin is not stale');
  assert.match(checkClassified([], [{ ...ahead, ahead: undefined }])[0], /^allow-stale::/);
  assert.match(checkClassified([], [{ ...ahead, cls: '①', pkg: 'P', until: '2027-01-15' }], '2026-12-16')[0], /^allow-invalid::/);
  assert.match(compareAllowlists([poll], [{ ...poll, n: 2 }])[0], /^pin-widened::/);
  assert.match(compareAllowlists([poll], [{ ...poll, until: '2027-01-15T1' }])[0], /^pin-postponed::/);
  assert.match(compareAllowlists([poll], [{ ...poll, until: undefined }])[0], /^pin-postponed::/);
  assert.match(compareAllowlists([poll], [{ key: poll.key, cls: '④', reason: 'flush' }])[0], /^pin-reclassified::/);
  assert.deepEqual(compareAllowlists([poll], [{ key: poll.key, cls: '④', reason: 'outbound flush only', fixedBy: 'PK-N1' }]), []);
  assert.match(compareAllowlists([poll], [{ ...poll, keep: 'x' }])[0], /^pin-keep-added::/);
});

test('CLI --json (the debug-tool entry) fails on a new server poll too, not only the old sections', async (t) => {
  const { spawnSync } = await import('node:child_process');
  // the real tree (the old sections are green there) with an empty server allowlist: every listed server timer is new
  const dir = mkdtempSync(join(tmpdir(), 'nsp-allow-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'allow.mjs'), 'export const SERVER_POLL_ALLOWLIST = []; export const NATIVE_POLL_ALLOWLIST = [];\n');
  const cli = fileURLToPath(new URL('./check-no-state-polling.mjs', import.meta.url));
  const env = { ...process.env, CI: '', NATIVE_REPO: '' };
  const out = spawnSync(process.execPath, [cli, '--allowlist', join(dir, 'allow.mjs'), '--json'], { encoding: 'utf8', env });
  assert.equal(out.status, 1, out.stdout + out.stderr);
  const report = JSON.parse(out.stdout.trim().split('\n').at(-1));
  assert.equal(report.result, 'FAIL');
  assert.ok(report.unexpected.some((line) => line.startsWith('new-poll::srv-timer::')), report.unexpected.join('\n'));
});

test('the real tree: every server timer / loop / TTL reread the server loads is listed, and every listed one still exists', async () => {
  const allow = await import('./no-polling-allowlist.mjs');
  const root = fileURLToPath(new URL('..', import.meta.url));
  assert.deepEqual(checkClassified(scanServer(root), allow.SERVER_POLL_ALLOWLIST, TODAY), []);
});
