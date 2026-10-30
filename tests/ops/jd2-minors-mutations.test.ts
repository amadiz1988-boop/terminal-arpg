import {expect, it} from 'vitest';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root = fileURLToPath(new URL('../../', import.meta.url));
const executor = new URL('../../ops/ro-stack/web-own-command-executor.mjs', import.meta.url).href;
const retention = new URL('./fixtures/jd2-minors-retention.mjs', import.meta.url).href;
const scenarios = new URL('./fixtures/jd2-minors-scenarios.mjs', import.meta.url).href;
const client = new URL('./fixtures/jd2-minors-client.mjs', import.meta.url).href;
const mutations = [
  {name: 'following suppresses manual GET', target: new URL('../../ops/ro-stack/dashboard/mail-panel.mjs', import.meta.url).href, from: 'if (client.pending) void act', to: 'if (client.pending && !client.following) void act', message: 'JD2_MANUAL_REFRESH_GET', module: client, run: 'manualRefresh'},
  {name: 'manual GET cancels the original observer', target: new URL('../../ops/ro-stack/dashboard/auction-client.mjs', import.meta.url).href, from: 'const scope = observer ? globalThis.CommandTracking.scope(observer.signal) : begin();', to: 'const scope = begin();', message: 'JD2_REFRESH_PRESERVES_OBSERVER', module: client, run: 'manualRefresh'},
  {name: 'mail scope loses specific reasons', target: new URL('../../ops/ro-stack/dashboard/reason-text.generated.mjs', import.meta.url).href, from: '"mail":{"WEB_COMMAND_EXPIRED":"這次操作等候過久，尚未執行，請重新操作","WEB_COMMAND_FAILED":"操作失敗，請再試一次",', to: '"mail":{', message: 'JD2_MAIL_REASON_FAILED', module: client, run: 'mailReasons'},
  {name: 'temporary transport falsely rejected', from: 'applying && !temporary(error) && !failureReason', to: 'applying && !failureReason', message: 'JD2_ERROR_POLICY', module: scenarios, run: 'errorPolicy', args: "'ECONNRESET',true"},
  {name: 'unknown error silently stays queued', from: 'applying && !temporary(error) && !failureReason', to: 'false', message: 'JD2_ERROR_POLICY', module: scenarios, run: 'errorPolicy', args: "'ER_QUERY_INTERRUPTED',false"},
  {name: 'unfinished row guard', from: " AND command_status IN ('CONFIRMED','REJECTED')", to: '', message: 'JD2_RETENTION_STATUS', module: retention, run: 'retentionGuards'},
  {name: 'Web-only guard', from: 'WHERE char_id=? AND action IN (${actionSql()}) AND command_status IN', to: 'WHERE char_id=? AND command_status IN', message: 'JD2_RETENTION_ACTION', module: retention, run: 'retentionGuards'},
  {name: 'age guard', from: ' AND confirmed_at<DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL ? DAY)', to: '', message: 'JD2_RETENTION_AGE', module: retention, run: 'retentionGuards'},
  {name: 'exclusive age boundary', from: 'confirmed_at<DATE_SUB', to: 'confirmed_at<=DATE_SUB', message: 'JD2_RETENTION_AGE_BOUNDARY', module: retention, run: 'retentionGuards'},
  {name: 'cleanup before command execution', from: 'async function drainCharacter(cid, state) {', to: "async function drainCharacter(cid, state) { await query(`DELETE FROM persistent_agent_command WHERE char_id=? AND action IN (${actionSql()}) AND command_status IN ('CONFIRMED','REJECTED') AND confirmed_at<DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL ? DAY) LIMIT ?`, [cid, retentionDays, recoverMax]);", message: 'JD2_EXECUTION_BEFORE_CLEANUP', module: scenarios, run: 'cleanupLast'},
  {name: 'kick lost during cleanup', from: '    } while (state.again);\n  }\n  function finishIdle()', to: '    } while (false);\n  }\n  function finishIdle()', message: 'JD2_KICK_DURING_CLEANUP', module: scenarios, run: 'kickDuringCleanup'},
];
function execute(mutation: typeof mutations[number] | null) {
  const hook = `import {registerHooks} from 'node:module'; registerHooks({load(url,ctx,next){const result=next(url,ctx);if(url!==${JSON.stringify(mutation && 'target' in mutation ? mutation.target : executor)})return result;let source=String(result.source);const from=${JSON.stringify(mutation?.from ?? '')};${mutation ? `if(source.split(from).length!==2)throw Error('JD2_MUTATION_ANCHOR');source=source.replace(from,${JSON.stringify(mutation.to)});` : ''}return {...result,source};}});`;
  const script = mutation ? `import {${mutation.run}} from ${JSON.stringify(mutation.module)};await ${mutation.run}(${'args' in mutation ? mutation.args : ''});` :
    `import {retentionGuards} from ${JSON.stringify(retention)};import {cleanupLast,kickDuringCleanup,errorPolicy,inactiveReceipts} from ${JSON.stringify(scenarios)};import {manualRefresh,mailReasons} from ${JSON.stringify(client)};await retentionGuards();await cleanupLast();await kickDuringCleanup();await inactiveReceipts();await errorPolicy('ECONNRESET',true);await errorPolicy('ER_QUERY_INTERRUPTED',false);await manualRefresh();mailReasons();`;
  return spawnSync(process.execPath, ['--max-old-space-size=512', '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64'), '--input-type=module', '-e', script], {cwd: root, encoding: 'utf8', timeout: 15_000, windowsHide: true});
}
it('minor mutation negative control runs real executor scenarios unchanged', () => {
  const child = execute(null); expect(child.error).toBeUndefined(); expect(child.status, child.stdout + child.stderr).toBe(0);
}, 20_000);
for (const mutation of mutations) it(`minor reverse mutation: ${mutation.name}`, () => {
  const child = execute(mutation), output = child.stdout + child.stderr;
  expect(child.error, output).toBeUndefined();
  expect(output).not.toMatch(/JD2_MUTATION_ANCHOR|SyntaxError|ReferenceError|TypeError|Unexpected SQL/);
  expect(child.status, output).toBe(1); expect(output).toContain('AssertionError'); expect(output).toContain(mutation.message);
}, 20_000);
