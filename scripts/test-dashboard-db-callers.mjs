// Actual Dashboard functions with an in-memory SQL transport only.
// Never import dashboard.mjs: its top-level startup performs database work.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { formatMysqlResult } from '../ops/ro-stack/dashboard-db.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

const source = (readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/admin-roster.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/web-auth-session.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const header = { affectedRows: 1, insertId: 0 };
class HttpError extends Error {
  constructor(statusCode, message, retryAfter) {
    super(message);
    Object.assign(this, { statusCode, retryAfter });
  }
}
function load(names, dependencies) {
  const blocks = names.map((name) => {
    const start = source.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
    const end = source.indexOf('\n}', start);
    assert.ok(start >= 0 && end > start, `missing function ${name}`);
    return source.slice(start, end + 2);
  });
  return runInNewContext(`${blocks.join('\n')}\n({${names.join(',')}})`, {
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, HttpError, ...dependencies,
  }, { timeout: 1_000 });
}
function sqlFixture(replies) {
  const statements = [];
  return {
    statements,
    async sql(statement) {
      statements.push(statement);
      const reply = replies.shift();
      assert.ok(reply, 'unexpected SQL');
      assert.match(statement, reply[0]);
      return formatMysqlResult(reply[1]);
    },
    done() { assert.equal(replies.length, 0, 'unconsumed SQL replies'); },
  };
}
const plain = (value) => JSON.parse(JSON.stringify(value));
let checks = 0;
try {
  // Registration consumes a real mixed transaction result, including COMMIT.
  for (const [accepted, count, retryAfter] of [[1, 3, null], [0, 5, 3600], [0, 1, 600]]) {
    const fixture = sqlFixture([[/^START TRANSACTION;[\s\S]*SET @registration_accepted[\s\S]*COMMIT;$/, [header, header, [], header, header, [[accepted, count, 10]], header]]]);
    const { assertRegistrationAllowed } = load(['assertRegistrationAllowed'], {
      sql: fixture.sql, registrationClientHash: () => 'fixture-client',
    });
    if (accepted) await assertRegistrationAllowed('fixture');
    else await assert.rejects(assertRegistrationAllowed('fixture'), (error) => error.statusCode === 429 && error.retryAfter === retryAfter);
    fixture.done();
    checks += 1;
  }
  // Keep the G8L-103 numeric comma compatibility during this shared fix.
  await load(['assertRegistrationAllowed'], {
    sql: async () => '1,3,10', registrationClientHash: () => 'fixture-client',
  }).assertRegistrationAllowed('fixture');
  checks += 1;

  const metaDependencies = {
    characterMetaFallback: { characterOrigin: 'UNKNOWN', characterRole: 'UNKNOWN' },
    CHARACTER_ORIGINS: new Set(['PLAYER', 'ADMIN', 'SYSTEM', 'UNKNOWN']),
    CHARACTER_ROLES: new Set(['PRODUCTION', 'CANARY', 'TEST', 'UNKNOWN']),
    SERVER_OPS_OPERATOR_ID: 0,
  };
  for (const [raw, expected] of [
    [[['PLAYER', 'TEST']], { characterOrigin: 'PLAYER', characterRole: 'TEST' }],
    [[], { characterOrigin: 'UNKNOWN', characterRole: 'UNKNOWN' }],
    [[[null, null]], { characterOrigin: 'UNKNOWN', characterRole: 'UNKNOWN' }],
  ]) {
    const fixture = sqlFixture([[/^SELECT character_origin,character_role FROM character_meta/, raw]]);
    const { readCharacterMeta } = load(['readCharacterMeta'], { ...metaDependencies, sql: fixture.sql });
    assert.deepEqual(plain(await readCharacterMeta(700)), expected);
    fixture.done();
    checks += 1;
  }
  {
    const fixture = sqlFixture([
      [/^SELECT character_origin,character_role/, [['PLAYER', 'PRODUCTION']]],
      [/^START TRANSACTION;[\s\S]*INSERT INTO character_meta[\s\S]*COMMIT;$/, [header, header, header, header]],
      [/^SELECT character_origin,character_role/, [['PLAYER', 'TEST']]],
    ]);
    const { setCharacterMeta, readCharacterMeta } = load(['readCharacterMeta', 'setCharacterMeta'], { ...metaDependencies, sql: fixture.sql });
    const result = await setCharacterMeta(700, { characterRole: 'TEST' });
    assert.equal(result.characterOrigin, 'PLAYER');
    assert.equal(result.characterRole, 'TEST');
    assert.equal(result.charId, 700);
    assert.match(fixture.statements[1], /'character_role','PRODUCTION','TEST'/);
    assert.ok(!fixture.statements[1].includes("'character_origin','"));
    assert.deepEqual(plain(await readCharacterMeta(700)), { characterOrigin: 'PLAYER', characterRole: 'TEST' });
    fixture.done();
    checks += 1;
  }
  {
    const fixture = sqlFixture([
      [/^SELECT char_id,name,class,base_level,char_num/, [[700, 'Fixture', 6, 42, 0]]],
      [/^SELECT COALESCE\(MAX\(char_num\)/, [[64]]],
      [/^START TRANSACTION;[\s\S]*COMMIT;$/, [header, header, header, header, header, header]],
      [/^SELECT c.char_num,COALESCE\(r.char_id,0\)/, [[64, 700]]],
    ]);
    const pending = new Set();
    let stopped = false;
    const { releaseCharacter } = load(['releaseCharacter'], {
      sql: fixture.sql, characterReleaseFailures: new Map(), pendingCharacterReleases: pending,
      accountCharacterReleaseUsed: async () => false, accountAutonomyLinked: async () => true,
      freshAccountReauth: async () => true,
      stopCharacterActivityForRelease: async () => { stopped = true; },
      releasedCharNumBase: 64, releasedCharNumMax: 127, escapeSql: (value) => value,
    });
    assert.deepEqual(plain(await releaseCharacter({ accountId: 501, characterId: 700 })), {
      characterName: 'Fixture', ownership: 'FREE_AGENT', releaseKind: 'VOLUNTARY_RELEASE',
    });
    assert.equal(stopped, true);
    assert.equal(pending.size, 0);
    fixture.done();
    checks += 1;
  }
  console.log(JSON.stringify({ result: 'PASS', firstBrokenLayer: null, checks, functions: ['assertRegistrationAllowed', 'releaseCharacter', 'readCharacterMeta', 'setCharacterMeta'], evidence: 'SOURCE_AND_OFFLINE_STUB_ONLY' }));
} catch (error) {
  console.error(JSON.stringify({ result: 'FAIL', firstBrokenLayer: 'DATA_INDEX', checks, error: error.message }));
  throw error;
}
