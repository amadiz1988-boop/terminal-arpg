#!/usr/bin/env node
// G8L-78 integration test: Life Director MariaDB adapter on an isolated DB.
// Needs a non-Production MariaDB (default 127.0.0.1:3308, the isolated test
// server) and LIFE_DIRECTOR_TEST_DB_PASSWORD for its root user. Creates a
// random scratch database, loads the Production structure reference plus the
// Native control-authority and inbox upgrades and the Life Director schema,
// runs real passes through runTick + createMariaDbIo, then drops the database.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { createMariaDbIo, parseJson } from '../ops/life-director/mariadb-io.mjs';
import { createWorld } from '../ops/life-director/world.mjs';
import { runTick } from '../ops/life-director/worker.mjs';
import { refuseProduction } from '../ops/life-director/run.mjs';
import { gameDay } from '../ops/life-director/day-plan.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : fallback; };
const port = Number(arg('port', '3308'));
const nativeRoot = arg('native-root', 'C:\\Users\\Administrator\\source\\ghost-island-rathena');
const nativeRef = arg('native-ref', 'ed51cb10121fd0b22c882edf8f1f45b4c3684e0a');
const reference = arg('reference', 'C:\\Users\\Administrator\\ghost-island-test\\schema\\production-project-schema.sql');
const rathenaRoot = arg('rathena-root', 'C:\\Users\\Administrator\\ghost-island-test\\rathena');
const dbName = `ld_it_${randomBytes(4).toString('hex')}`;
if (refuseProduction({ port, database: dbName })) { console.error('REFUSED_PRODUCTION'); process.exit(2); }

const nativeFile = (path) => execFileSync('git', ['-C', nativeRoot, 'show', `${nativeRef}:${path}`], { encoding: 'utf8' });
const charDdl = () => {
  const main = nativeFile('sql-files/main.sql');
  const m = main.match(/CREATE TABLE IF NOT EXISTS `char` \([\s\S]*?\) ENGINE=[^;]*;/);
  if (!m) throw new Error('CHAR_DDL_NOT_FOUND');
  return m[0];
};

let passes = 0;
const check = async (name, fn) => { try { await fn(); passes += 1; console.log(`PASS ${name}`); } catch (e) { console.log(`FAIL ${name}`); throw e; } };

const admin = await mysql.createConnection({ host: '127.0.0.1', port, user: 'root', password: process.env.LIFE_DIRECTOR_TEST_DB_PASSWORD, multipleStatements: true, charset: 'utf8mb4' });
await admin.query(`CREATE DATABASE ${dbName} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
const pool = mysql.createPool({ host: '127.0.0.1', port, user: 'root', password: process.env.LIFE_DIRECTOR_TEST_DB_PASSWORD, database: dbName,
  multipleStatements: true, rowsAsArray: true, dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, charset: 'utf8mb4', connectionLimit: 2 });
const db = { pool, close: () => pool.end() };
const q = async (sql) => (await pool.query(sql))[0];
try {
  await q(readFileSync(reference, 'utf8'));
  await q(nativeFile('sql-files/upgrades/upgrade_20260929_pa_control_authority.sql'));
  await q(nativeFile('sql-files/upgrades/upgrade_20260929_pa_social_inbox.sql'));
  await q(charDdl());
  await q(readFileSync(join(root, 'ops/life-director/schema.sql'), 'utf8'));

  const CHAR = 190001, ACC = 2100001;
  await q("INSERT INTO `char` (char_id,account_id,char_num,name,class,base_level,job_level,last_map,last_x,last_y,save_map,save_x,save_y) " +
    `VALUES (${CHAR},${ACC},0,'Aldric',1,40,30,'payon',162,233,'payon',162,233)`);
  await q(`INSERT INTO persistent_agent_control_authority (char_id,account_id,control_authority,authority_epoch,changed_by,updated_at) VALUES (${CHAR},${ACC},'WORLD_OWNED',1,'ADMIN',NOW(3))`);
  await q(`INSERT INTO life_director_resident (char_id,enabled,profile_json,created_at) VALUES (${CHAR},1,'{"farmRules":{"lootEnabled":true},"town":{"map":"payon","x":162,"y":233},"emotionIds":[1,2]}',NOW(3))`);
  await q("INSERT INTO life_director_control (id,enabled,updated_at) VALUES (1,1,NOW(3))");
  await q(`INSERT INTO persistent_agent_state (char_id,account_id,agent_enabled,control_owner,ownership_state,agent_mode,revision,updated_at) VALUES (${CHAR},${ACC},1,'SERVER_AGENT','SERVER_AGENT','PERSISTENT_IDLE',5,NOW(3))`);
  await q(`INSERT INTO persistent_agent_live_status (char_id,account_id,revision,resident,map,x,y,runtime_phase,agent_mode,updated_at) VALUES (${CHAR},${ACC},5,1,'payon',162,233,'IDLE','PERSISTENT_IDLE',NOW(3))`);

  const world = await createWorld({ root, rathenaRoot });
  const io = createMariaDbIo({ db, world });
  const now0 = Date.now();
  const touch = () => q(`UPDATE persistent_agent_live_status SET updated_at=NOW(3) WHERE char_id=${CHAR}`);

  let target;
  await check('first pass issues a fenced teleport to a level-fit map near home', async () => {
    const out = await runTick({ io, now: now0 });
    const d = out.decisions[0];
    assert.equal(d.outcome, 'ISSUE');
    assert.equal(d.commandAction, 'world_map_teleport');
    assert.ok(d.reasons.some((r) => r.startsWith('DAY_PLAN:RULE:')));
    const [[action, payload, issuer, epoch, expected, status]] = await q(`SELECT action,payload,issuer,authority_epoch,expected_revision,command_status FROM persistent_agent_command WHERE command_id='${d.commandId}'`);
    assert.deepEqual([action, issuer, Number(epoch), Number(expected), status], ['world_map_teleport', 'LIFE_DIRECTOR', 1, 5, 'QUEUED']);
    target = parseJson(payload);
    assert.equal(target.kind, 'farm');
    assert.ok(world.huntOptions('payon').some((o) => o.map === target.targetMap && o.landing.x === target.anchorX));
    const [[rev]] = await q(`SELECT revision FROM life_director_state WHERE char_id=${CHAR}`);
    assert.equal(Number(rev), 1);
    const [[n]] = await q(`SELECT COUNT(*) FROM life_director_decision WHERE char_id=${CHAR}`);
    assert.equal(Number(n), 1);
  });

  await check('while the command is queued nothing new is issued', async () => {
    await touch();
    const d = (await runTick({ io, now: now0 + 1000 })).decisions[0];
    assert.equal(d.outcome, 'WAIT');
    assert.ok(d.reasons.includes('COMMAND_PENDING'));
  });

  await check('after Native confirms and the ledger moves, the resident starts farming there', async () => {
    await q("UPDATE persistent_agent_command SET command_status='CONFIRMED',resulting_revision=6 WHERE issuer='LIFE_DIRECTOR'");
    await q(`UPDATE persistent_agent_state SET revision=6 WHERE char_id=${CHAR}`);
    await q(`UPDATE persistent_agent_live_status SET map='${target.targetMap}',revision=6,updated_at=NOW(3) WHERE char_id=${CHAR}`);
    await q("INSERT INTO persistent_life_session (session_id,char_id,account_id,started_at,status) VALUES ('11111111-1111-1111-1111-111111111111'," + `${CHAR},${ACC},NOW(3),'ACTIVE')`).catch(() => {});
    for (const [seq, type] of [[1, 'MAP_CHANGED'], [2, 'MONSTER_KILL'], [3, 'MONSTER_KILL'], [4, 'LOOT_ACQUIRED']])
      await q("INSERT INTO persistent_life_event (session_id,sequence,char_id,event_type,map,facts,source) VALUES ('11111111-1111-1111-1111-111111111111'," +
        `${seq},${CHAR},'${type}','${target.targetMap}','{}','NATIVE')`);
    const d = (await runTick({ io, now: now0 + 2000 })).decisions[0];
    assert.equal(d.commandAction, 'start_farm');
    const [[payload, expected]] = await q(`SELECT payload,expected_revision FROM persistent_agent_command WHERE command_id='${d.commandId}'`);
    assert.equal(parseJson(payload).targetMap, target.targetMap);
    assert.equal(parseJson(payload).lootEnabled, true);
    assert.equal(Number(expected), 6);
    const [[json]] = await q(`SELECT state_json FROM life_director_state WHERE char_id=${CHAR}`);
    const s = parseJson(json);
    assert.equal(s.ledgerCursor, 4);
    assert.equal(s.experience[target.targetMap].kills, 2);
  });

  await check('inbox rows decode sender and text from VARBINARY', async () => {
    const texts = (await q(`SELECT kind,text FROM life_director_thought WHERE char_id=${CHAR} ORDER BY thought_id`)).map(([k, t]) => `${k}:${t}`);
    assert.ok(texts.some((t) => t.startsWith('THOUGHT:請求海姆·馬斯克·達爾協助，傳送至')), texts.join(' | '));
    assert.ok(texts.some((t) => t.startsWith('THOUGHT:在海姆·馬斯克·達爾的協助下，抵達')), texts.join(' | '));
    const [[src]] = await q(`SELECT COUNT(*) FROM life_director_thought WHERE char_id=${CHAR} AND text LIKE '%TRAVEL%'`);
    assert.equal(Number(src), 0);
    await q(`INSERT INTO persistent_agent_inbox (char_id,account_id,kind,sender_char_id,sender_name,message,map,created_at) VALUES (${CHAR},${ACC},'WHISPER',190101,CONVERT('TestPlayerOne' USING utf8mb4),CONVERT('你好 Aldric' USING utf8mb4),'payon',NOW(3))`);
    const [m] = await io.loadInbox(CHAR, 0);
    assert.deepEqual([m.kind, m.senderName, m.text, m.senderCharId], ['WHISPER', 'TestPlayerOne', '你好 Aldric', 190101]);
  });

  await check('next game day: one reflection, diary from real ledger rows, plan followed', async () => {
    let calls = 0;
    const provider = async (prompt) => { calls += 1; assert.ok(prompt.user.includes('F1')); return JSON.stringify({ diary: '今天收穫不錯。', facts: ['F1'], tomorrow: { motive: 'EXPLORE', maps: [target.targetMap], reason: '想再去看看' } }); };
    await q("UPDATE persistent_agent_command SET command_status='CONFIRMED' WHERE issuer='LIFE_DIRECTOR'");
    await touch();
    const tomorrow = now0 + 86_400_000;
    const d = (await runTick({ io, now: tomorrow, provider })).decisions[0];
    assert.equal(calls, 1);
    assert.ok(d.reasons.includes('DIARY:LLM') && d.reasons.includes('DAY_PLAN:LLM:EXPLORE'));
    const [[day, text, source, facts]] = await q(`SELECT game_day,diary_text,diary_source,facts_json FROM life_director_diary WHERE char_id=${CHAR}`);
    assert.equal(Number(day), gameDay(now0));
    assert.equal(source, 'LLM');
    assert.equal(text, '今天收穫不錯。');
    assert.ok(parseJson(facts).some((f) => f.text.includes('打倒 2 隻怪物')));
    const [[usage]] = await q('SELECT usage_json FROM life_director_control WHERE id=1');
    assert.equal(parseJson(usage).calls.length, 1);
  });

  await check('player takes control back: authority change stands the Director down', async () => {
    await q(`UPDATE persistent_agent_control_authority SET control_authority='PLAYER_DIRECTED',authority_epoch=authority_epoch+1 WHERE char_id=${CHAR}`);
    const before = Number((await q("SELECT COUNT(*) FROM persistent_agent_command WHERE issuer='LIFE_DIRECTOR'"))[0][0]);
    const out = await runTick({ io, now: now0 + 86_400_000 + 5000 });
    assert.equal(out.decisions.length, 0);
    const after = Number((await q("SELECT COUNT(*) FROM persistent_agent_command WHERE issuer='LIFE_DIRECTOR'"))[0][0]);
    assert.equal(after, before);
  });

  await check('kill switch off writes nothing', async () => {
    await q(`UPDATE persistent_agent_control_authority SET control_authority='WORLD_OWNED',authority_epoch=authority_epoch+1 WHERE char_id=${CHAR}`);
    await q('UPDATE life_director_control SET enabled=0 WHERE id=1');
    const [[n0]] = await q('SELECT COUNT(*) FROM life_director_decision');
    const out = await runTick({ io, now: now0 + 86_400_000 + 9000 });
    assert.equal(out.stopped, true);
    const [[n1]] = await q('SELECT COUNT(*) FROM life_director_decision');
    assert.equal(Number(n1), Number(n0));
  });

  await check('intent panel keeps only the newest 200 lines per character', async () => {
    const many = Array.from({ length: 230 }, (_, i) => ({ kind: 'THOUGHT', text: `測試 ${i}`, sourceReason: 'TEST' }));
    await io.recordThoughts(CHAR, many);
    const [[n, newest]] = await q(`SELECT COUNT(*),MAX(text) FROM life_director_thought WHERE char_id=${CHAR}`);
    assert.equal(Number(n), 200);
    const [[last]] = await q(`SELECT text FROM life_director_thought WHERE char_id=${CHAR} ORDER BY thought_id DESC LIMIT 1`);
    assert.equal(last, '測試 229');
    void newest;
  });

  console.log(`LIFE_DIRECTOR_MARIADB_PASS checks=${passes} db=${dbName}`);
} finally {
  await pool.end().catch(() => {});
  await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
  await admin.end();
}
