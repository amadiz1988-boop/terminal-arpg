#!/usr/bin/env node
// G8L-211 W2-A 變異測試：每個關鍵改動各做一個「改壞」的副本，對應測試必須 FAIL（killed）；原版必須 PASS。
// 副本寫在系統暫存資料夾（相對 import 改成絕對路徑），結束一定刪除；不改 repo 檔案、不連 DB。
//   node scripts/test-g211-w2a-mutations.mjs
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const src = (p) => join(root, 'ops/ro-stack', p);
const PUSH = ['scripts/test-command-result-push.mjs'], REPLAY = ['scripts/test-state-sse-command-replay.mjs'],
  INTERNAL = ['scripts/test-command-view-internal-callers.mjs'];
const MUTANTS = [
  ['register before INSERT', 'dashboard.mjs', 'G211_DASHBOARD', PUSH, '  commandResultPush.register(charId, commandId, action);', ''],
  ['GET route returns the view', 'dashboard.mjs', 'G211_DASHBOARD', PUSH, 'command: await getOwnershipCommandView(', 'command: await getOwnershipCommand('],
  ['internal callers keep the parsed reader', 'dashboard.mjs', 'G211_DASHBOARD', INTERNAL, 'const getOwnershipCommand = readOwnershipCommand;', 'const getOwnershipCommand = getOwnershipCommandView;'],
  ['QUEUED/ACCEPTED(NULL) not pushed', 'command-result-push.mjs', 'G211_CMD_PUSH', PUSH, "const quiet = row.status === 'QUEUED' || (row.status === 'ACCEPTED' && row.reasonCode === null);", 'const quiet = false;'],
  ['(status, reason) dedupe', 'command-result-push.mjs', 'G211_CMD_PUSH', PUSH, '(entry.lastSent?.status !== row.status || entry.lastSent?.reason !== row.reasonCode)', 'true'],
  ['terminal leaves the list', 'command-result-push.mjs', 'G211_CMD_PUSH', PUSH, 'if (isTerminalOutcome(outcome)) settle(row);', ''],
  ['m1 rank guard (a lower rank never overwrites)', 'command-result-push.mjs', 'G211_CMD_PUSH', PUSH, 'rank >= (entry.rank ?? 0) && ', ''],
  ['m3 register-rejected log written', 'command-result-push.mjs', 'G211_CMD_PUSH', PUSH, 'if (rejectLogged < REGISTER_REJECT_LOG_MAX) {', 'if (false) {'],
  ['m3 register-rejected log capped', 'command-result-push.mjs', 'G211_CMD_PUSH', PUSH, 'if (rejectLogged < REGISTER_REJECT_LOG_MAX) {', 'if (true) {'],
  ['m3 log cap renews per TTL window', 'command-result-push.mjs', 'G211_CMD_PUSH', PUSH, '{ rejectWindowAt = now; rejectLogged = 0; }', '{ rejectWindowAt = now; }'],
  ['m4 V2 read limited to its character', 'command-result-push.mjs', 'G211_CMD_PUSH', PUSH, 'charId !== null && `c.char_id=${Number(charId)}`', 'false'],
  ['0 viewers → 0 reads', 'command-result-push.mjs', 'G211_CMD_PUSH', PUSH, 'const viewers = (cid) => [...(broker.byCharacter?.get(cid) ?? [])].filter((viewer) => viewer.delta && !viewer.closed);', 'const viewers = () => [{ accountId: 0 }];'],
  ['wakes during a query fold into one', 'command-result-push.mjs', 'G211_CMD_PUSH', PUSH, 'if (state) { state.again = true; return state.running; }', 'if (state) return query([...(prune(cid)?.keys() ?? [])], cid);'],
  ['receipt whitelist (TP null)', 'command-result-push.mjs', 'G211_CMD_PUSH', PUSH, 'const allowed = receiptActions instanceof Set ? receiptActions.has(row.action) : receiptActions.includes(row.action);', 'const allowed = true;'],
  ['Kafra arrays omitted + rx', 'command-result-push.mjs', 'G211_CMD_PUSH', PUSH, 'if (omit) for (const key of omit) delete receipt[key];', ''],
  ['TTL expiry', 'command-result-push.mjs', 'G211_CMD_PUSH', PUSH, 'if (now - entry.since >= ttlMs)', 'if (false)'],
  ['V1 30 s window', 'command-result-push.mjs', 'G211_CMD_PUSH', PUSH, 'if (now - entry.since <= v1WindowMs) picked.push', 'picked.push'],
  ['GET re-registers', 'command-result-push.mjs', 'G211_CMD_PUSH', PUSH, '      register(cid, id);\n      const [hit]', '      const [hit]'],
  ['receipt size cap', 'command-result-push.mjs', 'G211_CMD_PUSH', PUSH, 'if (!view.receipt || (bytes(view.receipt) <= COMMAND_RECEIPT_MAX_BYTES', 'if (true || (bytes(view.receipt) <= COMMAND_RECEIPT_MAX_BYTES'],
  ['commandSource=native stops W2', 'command-result-push.mjs', 'G211_CMD_PUSH', PUSH, "!== 'native';", "!== 'never';"],
  ['relay R1 ignores awaitingFull/gone', 'pa-notify-relay.mjs', 'G211_RELAY', PUSH, "if (this.commandSource === 'web' || !validCommandFrame(event, channel.cid))", "if (channel.awaitingFull || channel.gone || this.commandSource === 'web' || !validCommandFrame(event, channel.cid))"],
  ['relay R1 shape check', 'pa-notify-relay.mjs', 'G211_RELAY', PUSH, 'COMMAND_STATUSES.has(event.command.status) && Buffer.byteLength(JSON.stringify(event)) <= 4096', 'true'],
  ['relay default web drops Native', 'pa-notify-relay.mjs', 'G211_RELAY', PUSH, "commandSource = 'web' })", "commandSource = 'both' })"],
  // Merge with #248 (I-21): one congestion that drops combat and command frames takes both recovery paths.
  ['broadcast marks dropped frames', 'state-sse.mjs', 'G211_STATE_SSE', REPLAY, 'markDroppedReplay(viewer, event);', ''],
  ['broadcast holds combat (#248)', 'state-sse.mjs', 'G211_STATE_SSE', REPLAY, "if (event.type === 'combat') this.pushCombat(viewer, event);", "if (false) this.pushCombat(viewer, event);"],
  ['drain writes held combat (#248)', 'state-sse-helpers.mjs', 'G211_STATE_SSE', REPLAY, 'for (const frame of held) this.pushCombat(viewer, frame);', ''],
  ['drain asks Native for no combat replay (#248)', 'state-sse-helpers.mjs', 'G211_STATE_SSE', REPLAY, 'const held = heldCombatFrames(viewer.combatHold);', 'this.relay.resubscribeCombat(viewer.characterId, viewer.token); const held = heldCombatFrames(viewer.combatHold);'],
  // The cr mark lives in state-sse-helpers.mjs: its mutant is spliced into a state-sse copy (see below).
  ['broker marks dropped command', 'state-sse-helpers.mjs', 'G211_STATE_SSE', REPLAY, "if (event.type === 'command' || event.type === 'service') viewer.commandReplayNeeded = true;", ''],
  ['cr sent once', 'state-sse-helpers.mjs', 'G211_STATE_SSE', REPLAY, 'export function clearCommandReplay(viewer) { viewer.commandReplayNeeded = false; viewer.gachaHintLost = false; }', 'export function clearCommandReplay() {}'],
  ['broker passes commandSource to relay', 'state-sse-helpers.mjs', 'G211_STATE_SSE', PUSH, 'relay?.setCommandSource?.(source);', ''],
  ['stat UNKNOWN_CLOSED is not a rejection', 'persistent-agent/stat-command-queue.mjs', 'G211_STAT_QUEUE', PUSH, "rejected = outcome === 'REJECTED'", "rejected = ['REJECTED', 'CANCELLED'].includes(command.status)"],
  ['outcome: CANCELLED+UNCERTAIN is UNKNOWN_CLOSED', 'dashboard/command-outcome.mjs', 'G211_CMD_OUTCOME', PUSH, "UNCERTAIN_REASONS.has(reason) ? 'UNKNOWN_CLOSED' : 'REJECTED'", "'REJECTED'"],
];

// Relative imports become absolute file URLs, so a copy works from any folder.
const absolutize = (text, file) => text.replace(/(from\s+|import\(\s*)(['"])(\.\.?\/[^'"]+)\2/g,
  (_m, head, q, spec) => `${head}${q}${pathToFileURL(join(dirname(file), spec)).href}${q}`);
const run = (tests, env = {}) => spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...tests],
  { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 120_000 });

const dir = mkdtempSync(join(tmpdir(), 'g211-w2a-mutants-'));
let survived = 0;
try {
  const baseline = run([...PUSH, ...REPLAY, ...INTERNAL]);
  console.log(`baseline (unmutated) ${baseline.status === 0 ? 'PASS' : 'FAIL'}`);
  if (baseline.status !== 0) { console.log(baseline.stdout.slice(-2000)); process.exit(1); }
  MUTANTS.forEach(([name, rel, env, tests, find, replace], index) => {
    const file = src(rel), text = readFileSync(file, 'utf8');
    if (text.split(find).length !== 2) throw new Error(`mutation anchor not unique: ${name}`);
    let copy = join(dir, `m${index}-${rel.replaceAll('/', '_')}`);
    writeFileSync(copy, absolutize(text.replace(find, () => replace), file));
    if (rel === 'state-sse-helpers.mjs') { // a state-sse copy that imports the mutated helpers
      const sse = src('state-sse.mjs'), host = join(dir, `m${index}-state-sse.mjs`);
      writeFileSync(host, absolutize(readFileSync(sse, 'utf8'), sse).replace(pathToFileURL(file).href, pathToFileURL(copy).href));
      copy = host;
    }
    const result = run(tests, { [env]: pathToFileURL(copy).href });
    const killed = result.status !== 0;
    if (!killed) survived += 1;
    console.log(`${killed ? 'KILLED  ' : 'SURVIVED'} ${name} (${rel})`);
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`mutants ${MUTANTS.length}, survived ${survived}`);
process.exit(survived ? 1 : 0);
