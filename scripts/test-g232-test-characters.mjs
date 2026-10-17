import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createTestFixtureCommandTransport, normalizeTestFixtureCommand } from '../ops/ro-stack/test-fixture-command.mjs';
import { createAdminRescueRoute } from '../ops/ro-stack/dashboard/admin-rescue.mjs';

// G8L-211: an empty registry fails closed, so the allowed cases use the real canonical registry.
const registry = JSON.parse(await readFile(new URL('../docs/project-control/canonical-test-fixtures.json', import.meta.url), 'utf8'));
const admin = { context: 'ADMIN_TRANSPORT', actorAdminId: 'test-admin', authMethod: 'LOCAL_ADMIN_TOKEN', sessionId: randomUUID() };
const body = { accountId: 2000171, characterId: 150112, command: 'zeny', arguments: '1000000' };
assert.equal(normalizeTestFixtureCommand(body, registry, admin, randomUUID()).ok, true);
assert.equal(normalizeTestFixtureCommand({ ...body, command: '@zeny' }, registry, admin, randomUUID()).ok, false);
assert.equal(normalizeTestFixtureCommand({ ...body, arguments: '1\n@kickall' }, registry, admin, randomUUID()).ok, false);
assert.equal(normalizeTestFixtureCommand({ ...body, arguments: '"測試角色" 1' }, registry, admin, randomUUID()).ok, true);
assert.equal(normalizeTestFixtureCommand({ ...body, fixtureRole: 'TEST_PLAYER' }, registry, admin, randomUUID()).ok, false);
assert.equal(normalizeTestFixtureCommand(body, registry, null, randomUUID()).ok, false);

function backend(flag) {
  const writes = [], audits = []; let command, revision = 18, status = 'QUEUED';
  const sql = async q => {
    if (q.includes('LEFT JOIN web_account_flags')) return `2000171\t${flag}`;
    if (q.includes('SELECT account_id,revision')) return `2000171\t${revision}`;
    if (q.includes('INSERT INTO persistent_agent_rollout_event')) audits.push(q);
    if (q.includes('INSERT IGNORE INTO persistent_agent_command')) {
      writes.push(q);
      const id=q.match(/VALUES \('([^']+)'/)[1], hash=q.match(/','([a-f0-9]{64})',18/)[1];
      command={id, hash, payload:q.match(/'test_fixture_atcommand',\s*'([^']+)'/)[1]};
    }
    if (q.includes('SELECT c.command_id')) return command
      ? `${command.id}\t150112\ttest_fixture_atcommand\t18\t${status}\t\t\t\t\t${command.hash}\t${command.payload}` : '';
    return '';
  };
  return { sql, writes, audits, advance:()=>{revision++;status='CONFIRMED';} };
}
for (const flag of [0,1]) {
  const db=backend(flag);
  const transport=createTestFixtureCommandTransport({ ...db, escapeSql: s=>String(s).replaceAll("'","''"),
    registry, audit:async()=>{}, nativeGrant:async()=>{} });
  const result=await transport.submit(body,admin);
  assert.equal(result.status,flag?202:403);
  assert.equal(db.writes.length,flag?1:0);
}
const originalEnv=process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED;
try {
for (const operation of ['unload','reload']) for (const flag of [0,1]) {
  const db=backend(flag); let response; let wakes=0;
  const requestId=randomUUID();
  const route=createAdminRescueRoute({ ...db,escapeSql:s=>String(s).replaceAll("'","''"),
    audit:async()=>{},store:{}, wake:()=>{assert.equal(db.writes.length,1);wakes++;},
    resolveContext:()=>null,resolveToolContext:()=>admin,originAllowed:()=>true,requestBody:async()=>({requestId}),
    issueGrant:async()=>{},json:(_r,status,value)=>{response={status,value};} });
  process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED='1';
  assert.equal(await route(new URL(`http://127.0.0.1/api/admin/test-fixture/characters/150112/${operation}`),
    {method:'POST'},{}),true);
  assert.equal(response.status,flag?202:403);
  assert.equal(db.writes.length,flag?1:0);
  assert.equal(wakes,flag?1:0);
  if(flag) {
    assert.match(db.writes[0],new RegExp(`fixture_${operation}`));
    assert.ok(db.audits.some(q=>q.includes(`'TEST_FIXTURE_COMMAND_NAME'`)&&q.includes(`'fixture_${operation}'`)));
    const queued=db.writes[0];
    const url=new URL(`http://127.0.0.1/api/admin/test-fixture/characters/150112/${operation}`);
    await route(url,{method:'POST'},{});
    assert.equal(response.status,202);assert.equal(response.value.state,'QUEUED');
    assert.equal(db.writes.length,1);assert.equal(db.writes[0],queued);
    assert.equal(wakes,1,'lifecycle replay must not wake');
    db.advance();await route(url,{method:'POST'},{});
    assert.equal(response.status,202);assert.equal(response.value.state,'EXECUTED');
    assert.equal(db.writes.length,1);
    await route(new URL(`http://127.0.0.1/api/admin/test-fixture/characters/150112/${operation==='unload'?'reload':'unload'}`),{method:'POST'},{});
    assert.equal(response.status,409);assert.equal(response.value.error,'idempotency_conflict');
    assert.equal(db.writes.length,1);
  }
}
const db=backend(1), events=[];
const transport=createTestFixtureCommandTransport({...db,escapeSql:String,registry,audit:async e=>events.push(e),nativeGrant:async()=>{}});
const retryBody={...body,requestId:randomUUID()};
await transport.submit(retryBody,admin);db.advance();
assert.equal((await transport.submit(retryBody,{...admin,sessionId:randomUUID()})).body.state,'EXECUTED');
assert.equal((await transport.submit({...retryBody,arguments:'999'},admin)).status,409);
assert.equal((await transport.submit({...retryBody,command:'item'},admin)).status,409);
assert.equal(db.writes.length,1);
assert.ok(events.some(e=>e.eventType==='TEST_FIXTURE_COMMAND_NAME'&&e.errorCode==='zeny'));
} finally {
  if(originalEnv===undefined) delete process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED;
  else process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED=originalEnv;
}
console.log('G232 identity and lifecycle API PASS; non-test writes=0; layer=OFFLINE_SQL_DOUBLE');
