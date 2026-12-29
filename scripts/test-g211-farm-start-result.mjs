// G8L-211: 開始掛機／停止掛機 on the real dashboard page (page fixture, scenario `farm`): the real #start / #stop click, the real 202, the
// result pushed on the state stream. A `hunt` answers twice (W-HUNT-a): the CONFIRMED row is the route receipt, the arrival fields under
// closedThrough end it. After every result the page asks the server for nothing. The bad pages at the end prove these checks can fail.
// Runs itself in a child process: the page's module scripts need --experimental-vm-modules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FARMING = { mode: 'PERSISTENT_FARM', phase: 'AUTO_FARM' }, IDLE = { mode: 'PERSISTENT_IDLE', phase: 'IDLE' };
const arrival = (st, rc = null, extra = {}) => rows => ({ closedThrough: rows.at(-1).seq, arv: { cmd: rows.at(-1).commandId, st, rc }, ...extra });
const started = arrival('FARM_STARTED', null, FARMING);
const receipt = (extra = {}) => ({ receipt: { status: 'CONFIRMED', receipt: { route: 'TRAVEL', map: 'pay_fild01', prevMap: 'prontera' } }, ...extra });
const SETTLE = 5000;
const CASES = {
  start: { frame: 'idle', steps: [{ press: ['#start'] }, receipt(), { fields: started, ms: SETTLE }] },
  blocked: { frame: 'idle', steps: [{ press: ['#start'] }, receipt(), { fields: arrival('FARM_BLOCKED', 'WORLD_MAP_BUSY'), ms: SETTLE }] },
  stop: { frame: 'farming', steps: [{ press: ['#stop'] }, { receipt: { status: 'CONFIRMED' } }, { fields: () => IDLE, ms: SETTLE }] },
  repeat: { frame: 'idle', steps: [{ press: ['#start', '#start', '#start'] }, receipt(), { press: ['#start', '#start'] }, receipt(), { fields: started, ms: SETTLE }] },
  dropped: { frame: 'idle', steps: [{ press: ['#start'] }, receipt(), { drop: started, ms: SETTLE }] },
  droppedEarly: { frame: 'idle', steps: [{ press: ['#start'] }, { drop: () => ({}) }, receipt(), { fields: started, ms: SETTLE }] },
};

if (process.argv[2] === '--run') {
  const { runPage } = await import('./g211-page-fixture.mjs');
  const files = JSON.parse(readFileSync(0, 'utf8'));
  const { farm, ok, violations, failed, skipped } = await runPage({ files, scenario: 'farm', command: CASES[process.argv[3]] });
  console.log(`@@FARM@@${JSON.stringify({ farm, ok, violations, failed, skipped })}`);
  process.exit(0);
}

function run(name, files = {}) {
  const child = spawnSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', fileURLToPath(import.meta.url), '--run', name],
    { input: JSON.stringify(files), encoding: 'utf8', timeout: 60_000, maxBuffer: 1 << 24, env: { ...process.env, NODE_TEST_CONTEXT: '' } });
  const line = child.stdout.split('\n').find(text => text.startsWith('@@FARM@@'));
  assert.ok(line, `the page fixture gave no result: ${child.stderr.slice(0, 600)}`);
  const result = JSON.parse(line.slice(8));
  assert.deepEqual([result.failed, result.skipped], [[], []], 'every page script loaded');
  return result;
}
const SENT = '已送出，等待遊戲伺服器確認', ROUTED = '遊戲伺服器已受理，正在前往掛機地圖', DONE = '遊戲伺服器已確認掛機指令';
const silent = (result, from = 0) => {
  assert.deepEqual(result.farm.slice(from).flatMap(step => step.reads), [], 'the page asks the server for nothing');
  assert.deepEqual(result.violations, []);
};

const CHECKS = {
  start(result) {
    const [press, routed, done] = result.farm;
    assert.deepEqual([press.posts, press.status, press.notice, press.start, press.stop], [1, ['QUEUED'], SENT, true, true]);
    assert.deepEqual([routed.status, routed.notice], [['ACCEPTED'], ROUTED], 'the route receipt is progress, not the result');
    assert.deepEqual([done.status, done.start, done.stop], [['CONFIRMED'], true, false], 'the arrival ends it: Stop can be pressed');
    silent(result);
  },
  blocked(result) {
    const done = result.farm.at(-1);
    assert.deepEqual([done.status, done.start, done.stop], [['REJECTED'], false, true]);
    assert.match(done.notice, /^角色正在進行其他傳送或行動/, 'the refusal is shown in plain words');
    silent(result);
  },
  stop(result) {
    const [press, done, idle] = result.farm;
    assert.deepEqual([press.posts, press.status, press.start, press.stop], [1, ['QUEUED'], true, true]);
    assert.deepEqual([done.status, done.notice], [['CONFIRMED'], DONE], 'stop answers once: its row is the result');
    assert.deepEqual([idle.start, idle.stop], [false, true]);
    silent(result);
  },
  repeat(result) {
    const [press, , again, , done] = result.farm;
    assert.equal(press.posts, 1, 'three clicks at once send one command');
    assert.equal(again.posts, 1, 'clicks after the first was routed send one new command');
    assert.deepEqual([done.status, done.start, done.stop], [['REJECTED', 'CONFIRMED'], true, false], 'one arrival ends both: the older is superseded');
    silent(result);
  },
  dropped(result) {
    const done = result.farm.at(-1);
    assert.deepEqual([done.opened, done.status, done.start, done.stop], [1, ['CONFIRMED'], true, false], 'the result missed while away comes in the next full');
    silent(result);
  },
  droppedEarly(result) {
    const [, back, routed, done] = result.farm;
    assert.equal(back.opened, 1);
    assert.equal(back.reads.length, 1, 'one read of the command in flight after a reconnect (C8)');
    assert.match(back.reads[0], /^GET \/api\/ro\/agents\/\d+\/ownership\/commands\/[0-9a-f-]{36}$/);
    assert.deepEqual([routed.status, done.status, done.stop], [['ACCEPTED'], ['CONFIRMED'], false]);
    silent(result, 2);
  },
};
const TITLES = {
  start: '開始掛機：受理 → 前往 → 已開始；結果後 0 次讀取', blocked: '開始掛機沒成功：結案為被拒並顯示白話原因；0 次讀取',
  stop: '停止掛機：一筆結果就結案；結果後 0 次讀取', repeat: '連按：同時按三下只送一筆；路上再按只多一筆，一次到達把兩筆都結案；0 次讀取',
  dropped: '斷線重連：斷線期間的結果由重連後的 full 帶回；0 次讀取', droppedEarly: '斷線重連時還沒結果：只讀那筆指令一次，之後的結果 0 次讀取',
};
for (const [name, check] of Object.entries(CHECKS)) test(TITLES[name], () => check(run(name)));

const DASHBOARD = 'ops/ro-stack/dashboard/';
const mutate = (file, from, to) => {
  const source = readFileSync(new URL(`../${DASHBOARD}${file}`, import.meta.url), 'utf8');
  assert.equal(source.split(from).length, 2, `mutation anchor in ${file}`);
  return { [DASHBOARD + file]: source.replace(from, () => to) };
};
const LISTENER = 'globalThis.StateDelta?.commands?.deliver(data);\n      if (Number(data.lost) > 0)';
for (const [title, name, files] of [
  ['the page drops the pushed result', 'stop', () => mutate('app.js', LISTENER, 'if (Number(data.lost) > 0)')],
  ['the page re-reads after a result', 'start', () => mutate('app.js', LISTENER, LISTENER.replace(';\n', ";\n      void fetch('/api/state');\n"))],
  ['the route receipt counts as the result', 'start', () => mutate('state-delta-commands.js', "const routeReceipt = row => row?.status === 'CONFIRMED'", "const routeReceipt = row => false && row?.status === 'CONFIRMED'")],
  ['the arrival never ends the command', 'start', () => mutate('state-delta-commands.js', 'row.seq > state.closedThrough) return;', 'row.seq > 0) return;')],
  ['the buttons stay open after a press', 'repeat', () => mutate('app.js', "$('#start').disabled = $('#stop').disabled = true;\n  const commandId", 'const commandId')],
  ['the reconnect full does not reach the commands', 'dropped', () => mutate('state-delta-commands.js', "(type === 'full' || type === 'delta')", "type === 'delta'")],
]) test(`壞掉的頁面會紅：${title}`, () => {
  const result = run(name, files());
  assert.throws(() => CHECKS[name](result), { code: 'ERR_ASSERTION' });
});
