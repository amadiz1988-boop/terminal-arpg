import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {auctionReadQuery, decodeAuctionRows} from '../ops/ro-stack/auction-read-model.mjs';
import {createAuctionService} from '../ops/ro-stack/auction-service.mjs';

const account = {accountId: 8, characterId: 7};
const listingRow = (id, own) => ({id, seller: 'seller', itemId: 501, amount: 2, refine: 0, uniqueId: '0', itemJson: '{}',
  unitPrice: 10, totalPrice: 20, state: 'CANCELLED', version: '1', createdAt: 100, expiresAt: 200, frozen: false, own});
const orderRow = (id, own) => ({id, buyer: 'buyer', itemId: 501, category: 'REFINE_ORE', unitPrice: 10,
  quantityTotal: 2, quantityFilled: 0, quantityReserved: 0, state: 'CANCELLED', version: '1', createdAt: 100, expiresAt: 200, own,
  ...(own ? {depositRemaining: 20} : {})});
function fixture(t, watches = true) {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  db.function('UNIX_TIMESTAMP', () => 1000);
  db.exec(`CREATE TABLE char (char_id INTEGER PRIMARY KEY, account_id INTEGER);
    INSERT INTO char VALUES (7,8),(8,8),(9,9);
    CREATE TABLE g8l_auction_listing (listing_id INTEGER PRIMARY KEY, seller_char_id INTEGER, seller_account_id INTEGER,
      seller_name TEXT DEFAULT 'seller', nameid INTEGER DEFAULT 501, amount INTEGER DEFAULT 2, refine INTEGER DEFAULT 0,
      unique_id INTEGER DEFAULT 0, item_json TEXT DEFAULT '{}', unit_price INTEGER DEFAULT 10, total_price INTEGER DEFAULT 20,
      state TEXT DEFAULT 'CANCELLED', version INTEGER DEFAULT 1, created_at INTEGER DEFAULT 100, expires_at INTEGER DEFAULT 200);
    INSERT INTO g8l_auction_listing (listing_id,seller_char_id,seller_account_id) VALUES (41,9,9),(42,8,8),(43,7,8),(44,9,9);
    CREATE TABLE g8l_auction_order (order_id INTEGER PRIMARY KEY, buyer_char_id INTEGER, buyer_account_id INTEGER,
      buyer_name TEXT DEFAULT 'buyer', nameid INTEGER DEFAULT 501, category TEXT DEFAULT 'REFINE_ORE', unit_price INTEGER DEFAULT 10,
      quantity_total INTEGER DEFAULT 2, quantity_filled INTEGER DEFAULT 0, quantity_reserved INTEGER DEFAULT 0,
      state TEXT DEFAULT 'CANCELLED', version INTEGER DEFAULT 1, created_at INTEGER DEFAULT 100, expires_at INTEGER DEFAULT 200,
      deposit_remaining INTEGER DEFAULT 20);
    INSERT INTO g8l_auction_order (order_id,buyer_char_id,buyer_account_id) VALUES (51,9,9),(52,8,8),(53,7,8),(54,9,9);
    CREATE TABLE g8l_auction_item_hold (unique_id INTEGER);
    CREATE TABLE g8l_mail (mail_id INTEGER, dest_char_id INTEGER, sender_kind TEXT, sender_name TEXT, title TEXT, body TEXT,
      is_read INTEGER, is_starred INTEGER, created_at INTEGER);
    CREATE TABLE g8l_mail_attachment (attachment_id INTEGER, mail_id INTEGER, kind TEXT, nameid INTEGER, amount INTEGER,
      unique_id INTEGER, item_json TEXT, zeny INTEGER, state TEXT, version INTEGER);
    CREATE TABLE web_auction_watch (char_id INTEGER, kind TEXT, target_id INTEGER);`);
  if (watches) db.exec("INSERT INTO web_auction_watch VALUES (7,'market',41),(7,'market',42),(7,'orders',51),(7,'orders',52),(9,'market',44)");
  const queries = [];
  const sql = async query => {
    queries.push(query);
    return db.prepare(query).all().map(row => Object.values(row)[0]).join('\n');
  };
  const service = createAuctionService({sql, pool: {}, catalog: () => ({}), character: async () => ({inventory: []})});
  return {db, sql, service, queries};
}

test('watch rows preserve closed targets, ordering, own flags and deposit privacy', async t => {
  const {service, queries} = fixture(t);
  const value = await service.snapshot(account, {offset: 100});
  assert.deepEqual(value.watchListings, [listingRow('42', 1), listingRow('41', 0)], 'WATCH_ROWS_LISTINGS');
  assert.deepEqual(value.watchOrders, [orderRow('52', 1), orderRow('51', 0)], 'WATCH_ROWS_ORDERS');
  assert.deepEqual(value.myListings, [listingRow('43', 1)], 'WATCH_ROWS_MY_LISTINGS');
  assert.deepEqual(value.myOrders, [orderRow('53', 1)], 'WATCH_ROWS_MY_ORDERS');
  assert.deepEqual(value.market, []); assert.deepEqual(value.orders, []);
  assert.deepEqual(value.watches, [{kind: 'orders', id: '52'}, {kind: 'orders', id: '51'}, {kind: 'market', id: '42'}, {kind: 'market', id: '41'}]);
  assert.equal(queries.length, 10, 'WATCH_ROWS_SQL_COUNT');
});

test('empty watch lists add no target SELECTs', async t => {
  const {service, queries} = fixture(t, false);
  const value = await service.snapshot(account);
  assert.deepEqual(value.watchListings, []); assert.deepEqual(value.watchOrders, []); assert.deepEqual(value.watches, []);
  assert.equal(queries.length, 8);
});

test('watchIds explicitly scopes both builders and empty selections return no rows', async t => {
  const {sql, db} = fixture(t);
  for (const [section, id] of [['myListings', '41'], ['myOrders', '51']]) {
    const rows = decodeAuctionRows(await sql(auctionReadQuery(account, section, {watchIds: [id]})));
    assert.deepEqual(rows.map(row => row.id), [id], 'WATCH_PARAM_SCOPE');
    assert.deepEqual(decodeAuctionRows(await sql(auctionReadQuery(account, section, {watchIds: []}))), [], 'WATCH_PARAM_EMPTY');
    assert.deepEqual(decodeAuctionRows(await sql(auctionReadQuery({accountId: 99, characterId: 7}, section, {watchIds: [id]}))), [], 'WATCH_PARAM_ACCOUNT_GUARD');
  }
  db.exec("INSERT INTO g8l_auction_listing (listing_id,seller_char_id,seller_account_id) VALUES (9007199254740993,9,9)");
  assert.deepEqual(decodeAuctionRows(await sql(auctionReadQuery(account, 'myListings', {watchIds: ['9007199254740993']}))).map(row => row.id), ['9007199254740993']);
  const ten = Array.from({length: 10}, (_, i) => String(41 + i));
  assert.doesNotThrow(() => auctionReadQuery(account, 'myListings', {watchIds: ten}));
  assert.doesNotThrow(() => auctionReadQuery(account, 'myOrders', {watchIds: ['18446744073709551615']}));
});

test('watchIds reject malformed IDs, unsupported sections and excessive targets', () => {
  for (const section of ['myListings', 'myOrders']) {
    for (const watchIds of ['41', [41], [null], [{}], [''], ['1 OR 1=1'], ['1,2'], ['-1'], ['1.2'], ['1\n'], ['9'.repeat(21)], Array(11).fill('41')]) {
      assert.throws(() => auctionReadQuery(account, section, {watchIds}), {message: 'WATCH_READ_INVALID'}, 'WATCH_PARAM_INVALID');
    }
  }
  for (const section of ['market', 'orders', 'mail', 'attachments', 'mailSummary']) {
    assert.throws(() => auctionReadQuery(account, section, {watchIds: ['41']}), {message: 'WATCH_READ_INVALID'}, 'WATCH_PARAM_SECTION');
  }
});

test('snapshot keeps the existing ten-target ceiling for each watch kind', async t => {
  for (const kind of ['market', 'orders']) {
    const {db, service} = fixture(t, false);
    const insert = db.prepare('INSERT INTO web_auction_watch VALUES (7,?,?)');
    for (let id = 1; id <= 10; id++) insert.run(kind, id);
    await service.snapshot(account);
    insert.run(kind, 11);
    await assert.rejects(service.snapshot(account), {message: 'WATCH_READ_INVALID'});
  }
});

const formatChanges = [
  ['l.seller_char_id=${cid} AND l.seller_account_id=${aid}', 'l.seller_char_id = ${cid} AND l.seller_account_id = ${aid}'],
  ['o.buyer_char_id=${cid} AND o.buyer_account_id=${aid}', 'o.buyer_char_id = ${cid} AND o.buyer_account_id = ${aid}'],
];
const call = "auctionReadQuery(account, kind === 'market' ? 'myListings' : 'myOrders', { limit: MAX_AUCTION_READ_ROWS, watchIds: targets })";
const legacy = "auctionReadQuery(account, kind === 'market' ? 'myListings' : 'myOrders', { limit: MAX_AUCTION_READ_ROWS }).replace(kind === 'market' ? `l.seller_char_id=${cid} AND l.seller_account_id=${aid}` : `o.buyer_char_id=${cid} AND o.buyer_account_id=${aid}`, `${kind === 'market' ? 'l.listing_id' : 'o.order_id'} IN (${targets.join(',')})`)";
const childEnv = {...process.env}; delete childEnv.NODE_TEST_CONTEXT;
function run(changes, pattern = 'watch rows') {
  const hook = `import {registerHooks} from 'node:module';
const changes = ${JSON.stringify(changes)};
registerHooks({load(url, context, nextLoad) {
  const result = nextLoad(url, context);
  const file = new URL(url).pathname.split('/').at(-1);
  if (!changes[file]) return result;
  let source = String(result.source);
  for (const [before, after] of changes[file]) {
    if (source.split(before).length !== 2) throw Error('WATCH_MUTATION_ANCHOR');
    source = source.replace(before, after);
  }
  return {...result, source};
}});`;
  return spawnSync(process.execPath, ['--max-old-space-size=512', '--import', 'data:text/javascript,' + encodeURIComponent(hook),
    '--test', '--test-concurrency=1', '--test-timeout=30000', '--test-name-pattern=' + pattern, 'scripts/test-auction-watch-param.mjs'],
  {cwd: fileURLToPath(new URL('..', import.meta.url)), env: childEnv, encoding: 'utf8', timeout: 60000, maxBuffer: 2 * 1024 * 1024, windowsHide: true});
}

test('watch scope survives equivalent formatting of the former SQL anchors', {timeout: 120000}, () => {
  const result = run({'auction-read-model.mjs': formatChanges});
  assert.ifError(result.error); assert.equal(result.status, 0, 'WATCH_FORMAT_SCOPE\n' + result.stdout + result.stderr);
});

const mutants = [
  {name: 'legacy SQL replace with changed anchors', changes: {'auction-read-model.mjs': formatChanges, 'auction-service.mjs': [[call, legacy]]}, marker: 'WATCH_ROWS_LISTINGS'},
  {name: 'ignored listing scope', changes: {'auction-read-model.mjs': [["section === 'myListings' && watchIds !== null", "section === 'myListings' && false"]]}, marker: 'WATCH_ROWS_LISTINGS'},
  {name: 'ignored order scope', changes: {'auction-read-model.mjs': [["section === 'myOrders' && watchIds !== null", "section === 'myOrders' && false"]]}, marker: 'WATCH_ROWS_ORDERS'},
  {name: 'missing validation', changes: {'auction-read-model.mjs': [['if (watchIds !== null && (', 'if (false && (']]}, marker: 'WATCH_PARAM_INVALID', pattern: 'watchIds reject'},
  {name: 'leaked deposit', changes: {'auction-service.mjs': [['if (!row.own) delete row.depositRemaining;', 'if (false) delete row.depositRemaining;']]}, marker: 'WATCH_ROWS_ORDERS'},
];
for (const mutant of mutants) test(`watch mutation kills ${mutant.name}`, {timeout: 120000}, () => {
  const result = run(mutant.changes, mutant.pattern);
  const output = result.stdout + result.stderr;
  assert.ifError(result.error); assert.equal(result.status, 1, output);
  assert.doesNotMatch(output, /WATCH_MUTATION_ANCHOR|SyntaxError|ReferenceError|timed out|cancelled [1-9]/);
  assert.match(output, new RegExp(mutant.marker));
});
