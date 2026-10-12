import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
import { createAuctionWebStore, validateTextMail } from '../ops/ro-stack/auction-web-store.mjs';
import { readAuctionCharacter, readAuctionEntry, createAuctionService } from '../ops/ro-stack/auction-service.mjs';
import { createAuctionClient, auctionProjection } from '../ops/ro-stack/dashboard/auction-client.mjs';
import { mediaRange } from '../ops/ro-stack/auction-media.mjs';
import { auctionFixture, auctionUuid, fixtureCommand } from './lib/auction-test-fixture.mjs';

function transport() {
  let raw = auctionFixture(), receipt, posts = [], failPost = false, stale = false;
  const storage = new Map();
  const client = createAuctionClient({ storage: { getItem: (k) => storage.get(k), setItem: (k,v) => storage.set(k,v), removeItem: (k) => storage.delete(k) },
    uuid: () => auctionUuid, wait: async () => {}, fetcher: async (url, options) => {
      if (url.startsWith('/api/auction/snapshot')) return { ok: true, json: async () => structuredClone({ ...raw, consistent: !stale }) };
      if (options.method === 'POST') { const body = JSON.parse(options.body); posts.push(body); receipt = fixtureCommand(body, raw); if (failPost) throw new Error('connection_lost'); }
      return { ok: true, json: async () => ({ command: receipt }) };
    } });
  return { client, posts, raw, setReceipt: (v) => { receipt = v; }, setFailPost: () => { failPost = true; }, setStale: (v) => { stale = v; } };
}

test('text mail client retains request across response loss/reload; committed delivery survives read failure', async () => {
  const map = new Map(), posts = [];
  const storage = { getItem: k => map.get(k), setItem: (k,v) => map.set(k,v), removeItem: k => map.delete(k) };
  let lost = true, failRead = false;
  const create = () => createAuctionClient({ storage, uuid: () => auctionUuid, fetcher: async (url, opts) => {
    if (url.startsWith('/api/auction/snapshot')) {
      if (failRead) throw Error('READ_OFFLINE');
      return { ok: true, json: async () => auctionFixture() };
    }
    const body = JSON.parse(opts.body); posts.push(body);
    if (lost) throw Error('RESPONSE_LOST');
    return { ok: true, json: async () => ({ confirmed: true, requestId: body.requestId, cleanupPending: true }) };
  } });
  const fields = { guild:false, to:'recipient', title:'hello', body:'text' };
  const first = create(); await first.refresh();
  await assert.rejects(first.sendText(fields), /RESPONSE_LOST/);
  const afterReload = create(); await afterReload.refresh();
  assert.equal(afterReload.pendingText.requestId, auctionUuid);
  await assert.rejects(afterReload.sendText({ ...fields, body:'changed' }), /PENDING/);
  lost=false;failRead=true;
  const receipt = await afterReload.sendText(fields);
  assert.equal(receipt.confirmed,true);assert.equal(receipt.cleanupPending,true);
  assert.equal(afterReload.pendingText,null);assert.deepEqual(posts[0],posts[1]);
});

test('auction entry requires Native descriptor, fresh matching revision/generation and Hub', async () => {
  const raw = auctionFixture();
  const projection = { available:true,accountId:1,charId:10,revision:'4',inventoryGeneration:'2',
    auctionServices:[{npcName:'G8L_HubAuction',targetMap:'g8l_hub',serviceKind:'AUCTION'}] };
  let p=structuredClone(projection), row={revision:'4',generation:'2',ageMs:1};
  const sql=async()=>Buffer.from(JSON.stringify({...row,catalog:JSON.stringify(p)})).toString('hex');
  const read=()=>readAuctionEntry(sql,{accountId:1,characterId:10},async()=>raw);
  assert.equal((await read()).available,true);
  for(const change of [{accountId:2},{charId:20},{revision:'3'},{inventoryGeneration:'1'},{available:false},{auctionServices:[]}]) {
    p={...projection,...change};assert.equal((await read()).available,false);
  }
  p=projection;row.ageMs=15001;assert.equal((await read()).available,false);
  row.ageMs=1;raw.map='prontera';assert.equal((await read()).available,false);
});
test('real client: lost POST response reconciles same UUID with only one submit', async () => {
  const h = transport(); await h.client.refresh(); h.setFailPost();
  const result = await h.client.command('service_auction_buy', { listingId: 1, listingVersion: 1, expectedTotal: 100 });
  assert.equal(result.state, 'CONFIRMED'); assert.equal(h.posts.length, 1); assert.equal(h.client.pending, null);
});
test('real client: queued/stale readback remains pending and rejects a second command', async () => {
  const h = transport(); await h.client.refresh(); h.setStale(true);
  const result = await h.client.command('service_auction_buy', { listingId: 1, listingVersion: 1, expectedTotal: 100 });
  assert.equal(result.state, 'AWAITING_READBACK');
  await assert.rejects(h.client.command('service_auction_buy', {}), /PENDING/); assert.equal(h.posts.length, 1);
  h.setStale(false); assert.equal((await h.client.reconcile()).state, 'CONFIRMED'); assert.equal(h.posts.length, 1);
});
test('partial and uncertain receipts retain each operation and block new submits', async () => {
  const h = transport(); await h.client.refresh(); h.setStale(true);
  await h.client.command('service_mail_claim', { attachments: [{ attachmentId:1,version:1,claimId:auctionUuid }] });
  const command = fixtureCommand(h.posts[0], h.raw, 'UNCERTAIN');
  command.receipt.ops[0].outcome = 'CONFIRMED'; h.setReceipt(command);
  const r = await h.client.reconcile(); assert.equal(r.state, 'UNCERTAIN'); assert.equal(r.ops[0].outcome, 'CONFIRMED'); assert.ok(h.client.pending);
});
test('character read sandwich rejects concurrent revision/identity drift, preserves uint64', async () => {
  const row = { charId:10,accountId:1,name:'x',revision:'4',liveRevision:'4',characterRevision:'4',inventoryGeneration:'2',zeny:100,slots:1,maxSlots:100,weight:400,maxWeight:10000,owner:'SERVER_AGENT',resident:1,ageMs:1 };
  const inventory = { inventoryIndex:0,inventoryGeneration:'2',itemId:1202,amount:1,identityJson:JSON.stringify(auctionFixture().inventory[0].itemIdentity) };
  const hex = (x) => Buffer.from(JSON.stringify(x)).toString('hex');
  let n = 0; const sql = async (q) => q.includes('FROM persistent_agent_live_inventory') ? hex(inventory) : hex({ ...row, revision: ++n > 1 ? '5' : '4' });
  assert.equal((await readAuctionCharacter(sql, { accountId:1,characterId:10 })).consistent, false);
  const good = await readAuctionCharacter(async (q) => hex(q.includes('FROM persistent_agent_live_inventory') ? inventory : row), { accountId:1,characterId:10 });
  assert.equal(good.consistent, true); assert.equal(good.inventory[0].itemIdentity.uniqueId, '18446744073709551615');
});
test('character freshness follows live_status only; a coalesced older live_character row stays accepted', async () => {
  const ident = auctionFixture().inventory[0].itemIdentity;
  const rowBase = { charId:10,accountId:1,name:'x',revision:'4',liveRevision:'4',characterRevision:'4',inventoryGeneration:'2',zeny:100,slots:1,maxSlots:100,weight:400,maxWeight:10000,owner:'SERVER_AGENT',resident:1 };
  const invBase = { inventoryIndex:0,inventoryGeneration:'2',itemId:1202,amount:1,identityJson:JSON.stringify(ident) };
  const hex = (x) => Buffer.from(JSON.stringify(x)).toString('hex');
  const account = { accountId:1,characterId:10 };
  // SQL-shape stub: computes ageMs from the timestamps the submitted query names. It models the query text,
  // not MariaDB time semantics. LEAST(l,r) is the older timestamp, i.e. the larger age.
  const run = (o = {}, maxAge) => {
    const { statusAgeMs = 1000, characterAgeMs = 29000, row = {}, inventory = [invBase], after = {} } = o;
    let characterQueries = 0; const queries = [];
    const sql = async (q) => {
      if (q.includes('FROM persistent_agent_live_inventory')) return inventory.map(hex).join('\n');
      queries.push(q); characterQueries += 1;
      const ageMs = /r\.updated_at/.test(q) ? Math.max(statusAgeMs, characterAgeMs) : statusAgeMs;
      return hex({ ...rowBase, ...row, ageMs, ...(characterQueries > 1 ? after : {}) });
    };
    return readAuctionCharacter(sql, account, maxAge).then((r) => Object.assign(r, { queries }));
  };
  const fresh = await run();
  assert.equal(fresh.consistent, true); assert.equal(fresh.reason, null);
  assert.match(fresh.queries[0], /TIMESTAMPDIFF\(MICROSECOND,l\.updated_at,/);
  assert.doesNotMatch(fresh.queries[0], /r\.updated_at/);
  assert.equal((await run({ statusAgeMs: 15000 })).consistent, true);
  assert.equal((await run({ statusAgeMs: 15001 })).consistent, false);
  assert.equal((await run({ statusAgeMs: 15001 })).reason, 'AUCTION_READ_MODEL_STALE');
  assert.equal((await run({ statusAgeMs: 4000 }, 3000)).consistent, false);
  assert.equal((await run({ statusAgeMs: -1 })).consistent, false);
});
test('character read rejects status/character revision, generation, slot, owner and resident mismatches', async () => {
  const ident = auctionFixture().inventory[0].itemIdentity;
  const rowBase = { charId:10,accountId:1,name:'x',revision:'4',liveRevision:'4',characterRevision:'4',inventoryGeneration:'2',zeny:100,slots:1,maxSlots:100,weight:400,maxWeight:10000,owner:'SERVER_AGENT',resident:1,ageMs:1 };
  const invBase = { inventoryIndex:0,inventoryGeneration:'2',itemId:1202,amount:1,identityJson:JSON.stringify(ident) };
  const hex = (x) => Buffer.from(JSON.stringify(x)).toString('hex');
  const read = (row, inventory = [invBase], after = {}) => {
    let n = 0;
    return readAuctionCharacter(async (q) => q.includes('FROM persistent_agent_live_inventory') ? inventory.map(hex).join('\n') :
      hex({ ...rowBase, ...row, ...(++n > 1 ? after : {}) }), { accountId:1,characterId:10 });
  };
  assert.equal((await read({})).consistent, true);
  for (const row of [{ liveRevision:'3' }, { characterRevision:'3' }, { revision:'5' }, { owner:'WEB' }, { resident:0 }, { slots:2 }, { inventoryGeneration:'3' }])
    assert.equal((await read(row)).consistent, false, JSON.stringify(row));
  assert.equal((await read({}, [{ ...invBase, inventoryGeneration:'1' }])).consistent, false);
  assert.equal((await read({}, [{ ...invBase, itemId:1203 }])).consistent, false);
  assert.equal((await read({}, [])).consistent, false);
  // Concurrent change between the two row SELECTs (the second SELECT sees different values).
  for (const after of [{ liveRevision:'5' }, { characterRevision:'5' }, { inventoryGeneration:'3' }, { zeny:99 }, { weight:401 }, { slots:2 }])
    assert.equal((await read({}, [invBase], after)).consistent, false, JSON.stringify(after));
});
test('projection preserves exact identity and literal mail text, includes closed watched rows', () => {
  const raw = auctionFixture(); raw.watchListings = [{ ...raw.market[0], state:'SOLD' }];
  const p = auctionProjection(raw);
  assert.equal(p.inventory[0].itemIdentity.uniqueId, '18446744073709551615');
  assert.equal(p.watchSnap[1].state, 'SOLD'); assert.match(p.mails[0].title, /<img/);
  raw.market[0].id = '9007199254740993'; assert.throws(() => auctionProjection(raw), /OUT_OF_RANGE/);
});
test('private media ranges reject malformed/multipart/empty suffix and support bounded ranges', () => {
  assert.deepEqual(mediaRange('bytes=2-4',10), { start:2,end:4,status:206 });
  assert.deepEqual(mediaRange('bytes=-3',10), { start:7,end:9,status:206 });
  for (const range of ['bytes=10-','bytes=5-1','bytes=-0','bytes=0-1,4-5','bad']) assert.equal(mediaRange(range,10), null);
});

// Actual store SQL executes in an in-memory SQLite process. Only dialect shims
// (INSERT IGNORE / FOR UPDATE / UNIX_TIMESTAMP) are used. One connection and a
// pool mutex simulate serial transaction acquisition, not MariaDB contention.
async function database() {
  const child = spawn('python', ['-X','utf8','-u','-c', String.raw`
import sqlite3,json,sys
c=sqlite3.connect(':memory:');c.isolation_level=None
c.create_function('UNIX_TIMESTAMP',0,lambda:2000000000)
c.executescript('''
CREATE TABLE char(char_id INTEGER PRIMARY KEY,account_id INTEGER,name TEXT,guild_id INTEGER);
INSERT INTO char VALUES(10,1,'sender',1),(20,2,'recipient',1),(30,3,'outsider',0);
CREATE TABLE guild(guild_id INTEGER,char_id INTEGER);INSERT INTO guild VALUES(1,10);
CREATE TABLE web_auction_player(char_id INTEGER PRIMARY KEY);
CREATE TABLE web_auction_watch(char_id INTEGER,kind TEXT,target_id INTEGER,PRIMARY KEY(char_id,kind,target_id));
CREATE TABLE g8l_auction_listing(listing_id INTEGER PRIMARY KEY);
CREATE TABLE g8l_auction_order(order_id INTEGER PRIMARY KEY);
CREATE TABLE g8l_mail(mail_id INTEGER PRIMARY KEY,dest_char_id INTEGER,sender_kind TEXT,sender_name TEXT,title TEXT,body TEXT,created_at INTEGER,source_ref TEXT UNIQUE,is_read INTEGER DEFAULT 0,is_starred INTEGER DEFAULT 0);
CREATE TABLE g8l_mail_attachment(mail_id INTEGER,state TEXT);
CREATE TABLE persistent_agent_command(command_id TEXT PRIMARY KEY,char_id INTEGER,action TEXT,payload TEXT,payload_hash TEXT,expected_revision INTEGER,command_status TEXT,requested_at TEXT,result_json TEXT);
CREATE TABLE web_auction_text_request(char_id INTEGER,request_id TEXT,payload_hash TEXT,kind TEXT,day_key INTEGER,created_at INTEGER,receipt_json TEXT,PRIMARY KEY(char_id,request_id));
''')
for i in range(1,15):c.execute('INSERT INTO g8l_auction_listing VALUES (?)',(i,));c.execute('INSERT INTO g8l_auction_order VALUES (?)',(i,))
for line in sys.stdin:
 try:
  p=json.loads(line);q=p['q'].replace('INSERT IGNORE','INSERT OR IGNORE').replace(' FOR UPDATE','').replace('ROUND(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000)','2000000000000').replace('CURRENT_TIMESTAMP(3)','CURRENT_TIMESTAMP')
  cur=c.execute(q,p.get('p',[]));value=cur.fetchall() if cur.description else {'affectedRows':cur.rowcount}
  print(json.dumps({'value':value}),flush=True)
 except Exception as e:print(json.dumps({'error':str(e)}),flush=True)
`], { stdio:['pipe','pipe','pipe'] });
  const waiting = []; const lines = createInterface({ input:child.stdout });
  lines.on('line', (line) => { const item = waiting.shift(), r = JSON.parse(line); r.error ? item.reject(new Error(r.error)) : item.resolve([r.value]); });
  const query = (q,p=[]) => new Promise((resolve,reject) => { waiting.push({ resolve,reject }); child.stdin.write(JSON.stringify({q,p})+'\n'); });
  let lock = Promise.resolve();
  const pool = { async getConnection() { const prior = lock; let release; lock = new Promise((r) => release=r); await prior;
    return { query, beginTransaction:()=>query('BEGIN'), commit:()=>query('COMMIT'), rollback:()=>query('ROLLBACK'), release }; } };
  return { pool, query, async close() { child.stdin.end(); await new Promise((r) => child.on('exit',r)); lines.close(); } };
}
test('store: watch cap serializes concurrent requests, independent categories, cross-account denial', async () => {
  const db = await database();
  try {
    const store = createAuctionWebStore(db.pool), a = { accountId:1,characterId:10 };
    const r = await Promise.allSettled(Array.from({ length:11 },(_,i)=>store.watch(a,{kind:'market',id:i+1,enabled:true})));
    assert.equal(r.filter((v)=>v.status==='fulfilled').length,10); assert.match(r.find((v)=>v.status==='rejected').reason.message,/WATCH_LIMIT/);
    await store.watch(a,{kind:'orders',id:1,enabled:true}); await store.watch(a,{kind:'market',id:1,enabled:true});
    await assert.rejects(store.watch({accountId:2,characterId:10},{kind:'market',id:2,enabled:false}),/ownership_conflict/);
    assert.equal((await db.query('SELECT COUNT(*) FROM web_auction_watch'))[0][0][0],11);
  } finally { await db.close(); }
});
test('store: text attachment injection denied; unavailable prune fails before DB; replay sends once; protected deletion and mail ownership', async () => {
  assert.throws(()=>validateTextMail({requestId:auctionUuid,to:'x',title:'x',body:'x',zeny:1}),/INVALID/);
  const body={requestId:auctionUuid,to:'recipient',title:'<b>text</b>',body:'字'};
  await assert.rejects(createAuctionWebStore({getConnection(){throw Error('MUST_NOT_CONNECT');}}).sendText({accountId:1,characterId:10},body),/PRUNE_TRANSPORT/);
  const db=await database();
  try {
    const store=createAuctionWebStore(db.pool,{textCleanupQueue:true}),a={accountId:1,characterId:10};
    await store.sendText(a,body);await store.sendText(a,body);
    assert.equal((await db.query('SELECT COUNT(*) FROM g8l_mail'))[0][0][0],1);assert.equal((await db.query('SELECT COUNT(*) FROM persistent_agent_command'))[0][0][0],1);
    await assert.rejects(store.sendText(a,{...body,body:'changed'}),/REUSED/);
    await assert.rejects(store.sendText(a,{...body,requestId:'00000000-0000-4000-8000-000000000002'}),/TOO_FAST/);
    await assert.rejects(store.sendText({accountId:2,characterId:20},{requestId:auctionUuid,guild:true,title:'guild',body:''}),/GUILD_LEADER/);
    assert.throws(()=>validateTextMail({...body,title:'bad\nline'}),/INVALID/);
    assert.throws(()=>validateTextMail({...body,title:'字'.repeat(14)}),/INVALID/);
    await assert.rejects(store.mailMeta(a,{id:1,action:'star',value:true}),/MISSING/);
    await db.query("INSERT INTO g8l_mail_attachment VALUES(1,'UNCLAIMED')");
    await assert.rejects(store.mailMeta({accountId:2,characterId:20},{id:1,action:'delete'}),/PROTECTED/);
    await store.mailMeta({accountId:2,characterId:20},{id:1,action:'star',value:true});
    assert.equal((await db.query('SELECT is_starred FROM g8l_mail'))[0][0][0],1);
    await db.query("UPDATE g8l_mail_attachment SET state='CLAIMED'");
    await store.mailMeta({accountId:2,characterId:20},{id:1,action:'delete'});
    assert.equal((await db.query('SELECT COUNT(*) FROM g8l_mail'))[0][0][0],0);
    assert.equal((await db.query('SELECT COUNT(*) FROM g8l_mail_attachment'))[0][0][0],1);
  } finally { await db.close(); }
});
test('Dashboard source wires authenticated auction routes after access gate and escapes command JSON', () => {
  const s=readFileSync(new URL('../ops/ro-stack/dashboard.mjs',import.meta.url),'utf8');
  assert.ok(s.indexOf("url.pathname.startsWith('/api/auction/')") > s.indexOf('discord.accessGate &&'));
  assert.ok(s.includes('payloadObject = auctionCommandRequest(account, body).payload'));
  assert.ok(s.includes("'${escapeSql(payload)}'"));
  assert.ok(s.includes('command.recordReadback = await auctionService.closeReadback'));
  assert.ok(!s.includes('readFileSync(\'./auction-web-schema.sql'));
});

 test('text mail and internal cleanup enqueue roll back together; lost response reuses receipt', async () => {
  const db=await database(), account={accountId:1,characterId:10}, body={requestId:auctionUuid,to:'recipient',title:'hello',body:'text'};
  try {
    await db.query("CREATE TRIGGER fail_enqueue BEFORE INSERT ON persistent_agent_command BEGIN SELECT RAISE(ABORT,'enqueue_fail'); END");
    const store=createAuctionWebStore(db.pool,{textCleanupQueue:true});
    await assert.rejects(store.sendText(account,body),/enqueue_fail/);
    assert.equal((await db.query('SELECT COUNT(*) FROM g8l_mail'))[0][0][0],0);
    assert.equal((await db.query('SELECT COUNT(*) FROM web_auction_text_request'))[0][0][0],0);
    await db.query('DROP TRIGGER fail_enqueue');
    const delivered=await store.sendText(account,body);assert.equal(delivered.confirmed,true);assert.equal(delivered.cleanupPending,true);
    const [[row]]=await db.query('SELECT receipt_json FROM web_auction_text_request');
    const bound=JSON.parse(row[0]), c=bound.cleanup[0];
    assert.equal(bound.accountId,1);assert.equal(bound.senderCharId,10);assert.equal(c.recipientId,20);
    await db.query("UPDATE persistent_agent_command SET command_status='CONFIRMED',result_json=?",[JSON.stringify({...c,requestId:auctionUuid,senderCharId:10,outcome:'CONFIRMED'})]);
    assert.equal((await store.sendText(account,body)).cleanupPending,false);
    await db.query("UPDATE persistent_agent_command SET result_json=?",[JSON.stringify({...c,recipientId:30,requestId:auctionUuid,senderCharId:10,outcome:'CONFIRMED'})]);
    assert.equal((await store.sendText(account,body)).cleanupPending,true);
    assert.equal((await db.query('SELECT COUNT(*) FROM g8l_mail'))[0][0][0],1);
    assert.equal((await db.query('SELECT COUNT(*) FROM persistent_agent_command'))[0][0][0],1);
  } finally {await db.close();}
});
