#!/usr/bin/env node
// G8L-211 P-SOCIAL S4: open-mailbox cost, real SQL on an isolated MariaDB (default 127.0.0.1:3308,
// throwaway schema test_g211_s4mail, dropped at the end). Production ports are refused; no rAthena.
//   node scripts/measure-mail-read-only.mjs [--runs 50] [--concurrency 500] [--out <file.json>] [--keep]
// Compares the old open path (GET /api/auction/snapshot -> auctionService.snapshot) with the
// mail-only path (GET /api/auction/mail -> auctionService.mailbox) on the same rows:
// SQL statements per open, p50/p95 latency, response bytes, event-loop delay, and a burst of N opens.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { createDashboardDatabase } from '../ops/ro-stack/dashboard-db.mjs';
import { createAuctionService, readAuctionCharacter, readMailCharacter } from '../ops/ro-stack/auction-service.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name, fallback) => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback; };
const port = Number(arg('port', '3308')), schema = arg('schema', 'test_g211_s4mail');
const runs = Number(arg('runs', '50')), burst = Number(arg('concurrency', '500')), out = arg('out', null);
if ([3306, 3307, 5122, 6122, 6901, 8788].includes(port) || !/^test_[a-z0-9_]+$/.test(schema)) {
  console.error('REFUSED: isolated port and test_* schema only'); process.exit(2);
}
const user = 's4_mail', password = 's4-mail-' + schema;
function adminSql(text) {
  const bin = arg('mariadb-bin', 'C:\\Program Files\\MariaDB 12.3\\bin');
  const r = spawnSync(join(bin, 'mariadb.exe'), ['--protocol=TCP', '--host=127.0.0.1', `--port=${port}`, '--user=root', '--skip-ssl'],
    { input: text, encoding: 'utf8', windowsHide: true, env: { ...process.env, MYSQL_PWD: '' } });
  if (r.status !== 0) throw new Error('ADMIN_SQL_FAILED: ' + (r.stderr ?? '').trim().split(/\r?\n/)[0]);
}
const reference = readFileSync(join(root, 'ops/ro-stack/sql/reference/production-project-schema-20260929.sql'), 'utf8');
const table = (name) => reference.match(new RegExp('CREATE TABLE IF NOT EXISTS `' + name + '` \\([\\s\\S]*?\\) ENGINE[^;]*;'))[0];
const ddl = [
  ...['persistent_agent_state', 'persistent_agent_live_status', 'persistent_agent_live_character', 'persistent_agent_live_inventory'].map(table),
  readFileSync(join(root, 'ops/ro-stack/sql/015-g8l-auction-mail.sql'), 'utf8'),
  // rAthena core tables: only the columns the auction reads touch.
  'CREATE TABLE `char` (char_id INT UNSIGNED PRIMARY KEY, account_id INT UNSIGNED NOT NULL, name VARCHAR(30) NOT NULL, guild_id INT UNSIGNED NOT NULL DEFAULT 0, KEY account_id (account_id)) ENGINE=MyISAM;',
  'CREATE TABLE guild (guild_id INT UNSIGNED PRIMARY KEY, char_id INT UNSIGNED NOT NULL) ENGINE=InnoDB;',
].join('\n');

// Shape: 500 characters x 30 mails (1/3 with an item attachment), 2000 active listings, 500 orders,
// target character with 10 watches and 20 inventory rows.
const CHARS = 500, MAILS = 30, base = 900000, now = Math.floor(Date.now() / 1000);
function seed() {
  const rows = [], chars = [], pa = [], status = [], live = [], mails = [], atts = [], listings = [], orders = [], inventory = [], watches = [];
  let mailId = 0, attId = 0;
  for (let i = 0; i < CHARS; i++) {
    const cid = base + 100 + i, aid = base + i;
    chars.push(`(${cid},${aid},'s4char${i}',0)`);
    pa.push(`(${cid},${aid},1,'SERVER_AGENT','SERVER_AGENT',5)`);
    status.push(`(${cid},${aid},5,1,1000,'g8l_hub',20,100,0,8000,CURRENT_TIMESTAMP(3))`);
    live.push(`(${cid},${aid},5,3)`);
    for (let m = 0; m < MAILS; m++) {
      mailId++;
      const item = m % 3 === 0;
      mails.push(item
        ? `(${mailId},${cid},'SYSTEM','拍賣場','@auction.bought','{"nameid":${1201 + (m % 5)},"amount":1,"total":900}',${m % 2},0,${now - m * 60},'BUY:s4-${mailId}:B')`
        : `(${mailId},${cid},'PLAYER','玩家${m}','信件${m}','內容${m}',${m % 2},0,${now - m * 60},NULL)`);
      if (item) { attId++; atts.push(`(${attId},${mailId},'ITEM',${1201 + (m % 5)},1,${7000000 + attId},'{"refine":0,"cards":[0,0,0,0]}',0,'UNCLAIMED',1)`); }
    }
  }
  const target = base + 100;
  for (let i = 0; i < 20; i++) inventory.push(`(${target},${base},${i},3,${501 + i},1,'{"itemId":${501 + i},"uniqueId":"${8000000 + i}"}')`);
  for (let l = 1; l <= 2000; l++) listings.push(`(${l},${base + (l % CHARS)},${base + 100 + (l % CHARS)},'s4char${l % CHARS}',${[501, 1201, 2301, 4001, 985][l % 5]},1,0,${9000000 + l},'{"refine":0,"cards":[${l % 7 === 0 ? 4001 : 0},0,0,0]}',${100 + l},${100 + l},10,'ACTIVE',1,'s4-listing-${l}',${now - l},${now + 86400})`);
  for (let o = 1; o <= 500; o++) orders.push(`(${o},${base + (o % CHARS)},${base + 100 + (o % CHARS)},'s4char${o % CHARS}',${[501, 985, 4001][o % 3]},'CARD',${50 + o},10,0,0,${500 + o},10,'ACTIVE',1,'s4-order-${o}',${now - o},${now + 86400})`);
  for (let w = 1; w <= 10; w++) watches.push(`(${target},'${w % 2 ? 'market' : 'orders'}',${w})`);
  const insert = (t, cols, values) => { for (let i = 0; i < values.length; i += 500) rows.push(`INSERT INTO ${t} ${cols} VALUES ${values.slice(i, i + 500).join(',')};`); };
  insert('`char`', '(char_id,account_id,name,guild_id)', chars);
  insert('persistent_agent_state', '(char_id,account_id,agent_enabled,control_owner,ownership_state,revision)', pa);
  insert('persistent_agent_live_status', '(char_id,account_id,revision,resident,zeny,map,inventory_slots,inventory_max_slots,weight,max_weight,updated_at)', status);
  insert('persistent_agent_live_character', '(char_id,account_id,revision,inventory_generation)', live);
  insert('persistent_agent_live_inventory', '(char_id,account_id,inventory_index,inventory_generation,item_id,amount,identity_json)', inventory);
  insert('g8l_mail', '(mail_id,dest_char_id,sender_kind,sender_name,title,body,is_read,is_starred,created_at,source_ref)', mails);
  insert('g8l_mail_attachment', '(attachment_id,mail_id,kind,nameid,amount,unique_id,item_json,zeny,state,version)', atts);
  insert('g8l_auction_listing', '(listing_id,seller_account_id,seller_char_id,seller_name,nameid,amount,refine,unique_id,item_json,unit_price,total_price,listing_fee,state,version,create_command_id,created_at,expires_at)', listings);
  insert('g8l_auction_order', '(order_id,buyer_account_id,buyer_char_id,buyer_name,nameid,category,unit_price,quantity_total,quantity_filled,quantity_reserved,deposit_remaining,listing_fee,state,version,create_command_id,created_at,expires_at)', orders);
  insert('web_auction_watch', '(char_id,kind,target_id)', watches);
  return { sql: rows.join('\n'), counts: { chars: chars.length, mails: mails.length, attachments: atts.length, listings: listings.length, orders: orders.length } };
}

const pct = (xs, p) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.ceil(xs.length * p) - 1)];
const r2 = (x) => Math.round(x * 100) / 100;
async function main() {
  adminSql(`DROP DATABASE IF EXISTS ${schema}; CREATE DATABASE ${schema} CHARACTER SET utf8mb4;
    CREATE USER IF NOT EXISTS '${user}'@'127.0.0.1' IDENTIFIED BY '${password}'; GRANT ALL ON ${schema}.* TO '${user}'@'127.0.0.1';
    USE ${schema};\n${ddl}`);
  const data = seed();
  adminSql(`USE ${schema};\n${data.sql}`);
  const db = createDashboardDatabase({ host: '127.0.0.1', port, user, password, database: schema });
  let statements = 0;
  const sql = (q) => { statements++; return db.queryText(q); };
  const service = createAuctionService({ sql, pool: db.pool, wake() {},
    character: (a) => readAuctionCharacter(sql, a, 60000), mailCharacter: (a) => readMailCharacter(sql, a, 60000) });
  const account = (i = 0) => ({ accountId: base + i, characterId: base + 100 + i });
  const paths = { snapshot: (a) => service.snapshot(a, {}), mailbox: (a) => service.mailbox(a) };
  const result = { schema, port, runs, burst, seeded: data.counts, measuredAt: new Date().toISOString(), paths: {} };
  for (const [name, open] of Object.entries(paths)) {
    for (let i = 0; i < 5; i++) await open(account()); // warm the pool and the asset index
    const times = [], counts = [], loop = monitorEventLoopDelay({ resolution: 1 }); let bytes = 0;
    loop.enable();
    for (let i = 0; i < runs; i++) {
      const before = statements, t0 = performance.now();
      const value = await open(account());
      times.push(performance.now() - t0); counts.push(statements - before);
      bytes = Buffer.byteLength(JSON.stringify(value));
      if (name === 'mailbox' && (value.mail.length !== MAILS || value.consistent !== true)) throw new Error('MAILBOX_SHAPE ' + value.mail.length);
    }
    loop.disable();
    // N simultaneous opens from N different characters (e.g. after a Dashboard restart everyone opens mail).
    const burstBefore = statements, b0 = performance.now(), burstLoop = monitorEventLoopDelay({ resolution: 1 });
    burstLoop.enable();
    // Default Dashboard pool (8 connections, queue 64): an open that cannot queue fails like production would.
    const settled = await Promise.allSettled(Array.from({ length: burst }, async (_, i) => { const t = performance.now(); await open(account(i % CHARS)); return performance.now() - t; }));
    burstLoop.disable();
    const burstTimes = settled.filter((s) => s.status === 'fulfilled').map((s) => s.value);
    const failed = settled.filter((s) => s.status === 'rejected').map((s) => s.reason?.code || s.reason?.message);
    result.paths[name] = {
      sqlPerOpen: { min: Math.min(...counts), max: Math.max(...counts) }, p50ms: r2(pct(times, 0.5)), p95ms: r2(pct(times, 0.95)),
      responseBytes: bytes, eventLoopMaxMs: r2(loop.max / 1e6),
      burst: { opens: burst, ok: burstTimes.length, failed: failed.length, failedCodes: [...new Set(failed)], sql: statements - burstBefore, wallMs: r2(performance.now() - b0), p50ms: burstTimes.length ? r2(pct(burstTimes, 0.5)) : null,
        p95ms: burstTimes.length ? r2(pct(burstTimes, 0.95)) : null, eventLoopMaxMs: r2(burstLoop.max / 1e6) },
    };
  }
  await db.close();
  if (!argv.includes('--keep')) adminSql(`DROP DATABASE IF EXISTS ${schema}; DROP USER IF EXISTS '${user}'@'127.0.0.1';`);
  const text = JSON.stringify(result, null, 2);
  if (out) writeFileSync(out, text + '\n');
  console.log(text);
}
main().catch((error) => {
  console.error('MEASURE_FAILED', error.message);
  try { if (!argv.includes('--keep')) adminSql(`DROP DATABASE IF EXISTS ${schema}; DROP USER IF EXISTS '${user}'@'127.0.0.1';`); } catch {}
  process.exit(1);
});
