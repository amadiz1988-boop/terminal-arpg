import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createTestFixtureCommandTransport, normalizeTestFixtureCommand } from '../ops/ro-stack/test-fixture-command.mjs';
import { createTestCharacterLifecycleRoute } from '../ops/ro-stack/dashboard/test-character-lifecycle.mjs';

const admin = { context: 'ADMIN_TRANSPORT', actorAdminId: 'test-admin', authMethod: 'LOCAL_ADMIN_TOKEN', sessionId: randomUUID() };
const body = { accountId: 2000171, characterId: 150112, command: 'zeny', arguments: '1000000' };
assert.equal(normalizeTestFixtureCommand(body, {}, admin, randomUUID()).ok, true);
assert.equal(normalizeTestFixtureCommand({ ...body, command: '@zeny' }, {}, admin, randomUUID()).ok, false);
assert.equal(normalizeTestFixtureCommand({ ...body, arguments: '1\n@kickall' }, {}, admin, randomUUID()).ok, false);
assert.equal(normalizeTestFixtureCommand({ ...body, arguments: '"測試角色" 1' }, {}, admin, randomUUID()).ok, true);
assert.equal(normalizeTestFixtureCommand({ ...body, fixtureRole: 'TEST_PLAYER' }, {}, admin, randomUUID()).ok, false);
assert.equal(normalizeTestFixtureCommand(body, {}, null, randomUUID()).ok, false);

function backend(flag) {
  const writes = []; let command;
  const sql = async q => {
    if (q.includes('LEFT JOIN web_account_flags')) return `2000171\t${flag}`;
    if (q.includes('SELECT account_id,revision')) return '2000171\t18';
    if (q.includes('INSERT IGNORE INTO persistent_agent_command')) {
      writes.push(q);
      const id=q.match(/VALUES \('([^']+)'/)[1], hash=q.match(/','([a-f0-9]{64})',18/)[1];
      command=`${id}\t150112\ttest_fixture_atcommand\t18\tQUEUED\t\t\t\t\t${hash}`;
    }
    if (q.includes('SELECT c.command_id')) return command ?? '';
    return '';
  };
  return { sql, writes };
}
for (const flag of [0,1]) {
  const db=backend(flag);
  const transport=createTestFixtureCommandTransport({ ...db, escapeSql: s=>String(s).replaceAll("'","''"),
    registry:{}, audit:async()=>{}, nativeGrant:async()=>{} });
  const result=await transport.submit(body,admin);
  assert.equal(result.status,flag?202:403);
  assert.equal(db.writes.length,flag?1:0);
}
for (const operation of ['unload','reload']) for (const flag of [0,1]) {
  const db=backend(flag); let response;
  const route=createTestCharacterLifecycleRoute({ ...db,escapeSql:s=>String(s).replaceAll("'","''"),
    resolveContext:()=>admin,originAllowed:()=>true,requestBody:async()=>({requestId:randomUUID()}),
    issueGrant:async()=>{},json:(_r,status,value)=>{response={status,value};} });
  process.env.RO_TEST_FIXTURE_COMMANDS_ENABLED='1';
  assert.equal(await route(new URL(`http://127.0.0.1/api/admin/test-fixture/characters/150112/${operation}`),
    {method:'POST'},{}),true);
  assert.equal(response.status,flag?202:403);
  assert.equal(db.writes.length,flag?1:0);
  if(flag) assert.match(db.writes[0],new RegExp(`fixture_${operation}`));
}
console.log('G232 identity and lifecycle API PASS; non-test writes=0; layer=OFFLINE_SQL_DOUBLE');
