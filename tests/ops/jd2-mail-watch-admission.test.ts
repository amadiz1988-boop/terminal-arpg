import {expect, it} from 'vitest';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const {createAuctionService} = require('../../ops/ro-stack/auction-service.mjs');
const account = {accountId: 8, characterId: 7};
type Options = {owner?: boolean; recipient?: number; count?: number; target?: boolean; protectedMail?: boolean};

// Replace only the DB boundary. The service, validators and transaction are real;
// unexpected SQL fails rather than silently returning a successful write.
function fixture({owner = true, recipient = 7, count = 0, target = true, protectedMail = false}: Options = {}) {
  const statements: {sql: string; values: unknown[]}[] = [];
  const events: string[] = [];
  const watches = Array.from({length: count}, (_, i) => i + 1);
  const db = {
    async beginTransaction() { events.push('begin'); },
    async commit() { events.push('commit'); },
    async rollback() { events.push('rollback'); },
    release() { events.push('release'); },
    async query(sql: string, values: unknown[] = []) {
      statements.push({sql, values});
      if (sql === 'SELECT name,guild_id FROM `char` WHERE char_id=? AND account_id=?')
        return [owner && values[0] === 7 && values[1] === 8 ? [['測試角色', 0]] : []];
      if (sql === 'INSERT IGNORE INTO web_auction_player(char_id) VALUES (?)')
        return [{affectedRows: 1}];
      if (sql === 'SELECT char_id FROM web_auction_player WHERE char_id=? FOR UPDATE')
        return [[[7]]];
      if (sql === 'SELECT target_id FROM web_auction_watch WHERE char_id=? AND kind=?')
        return [watches.map(id => [id])];
      if (sql === 'SELECT listing_id FROM g8l_auction_listing WHERE listing_id=?' ||
          sql === 'SELECT order_id FROM g8l_auction_order WHERE order_id=?')
        return [target ? [[values[0]]] : []];
      if (sql === 'INSERT INTO web_auction_watch(char_id,kind,target_id) VALUES (?,?,?)' ||
          sql === 'DELETE FROM web_auction_watch WHERE char_id=? AND kind=? AND target_id=?')
        return [{affectedRows: 1}];
      if (sql === 'SELECT mail_id FROM g8l_mail WHERE mail_id=? AND dest_char_id=? FOR UPDATE')
        return [values[0] === 42 && values[1] === recipient ? [[42]] : []];
      if (sql === 'UPDATE g8l_mail SET is_read=? WHERE mail_id=? AND dest_char_id=?' ||
          sql === 'UPDATE g8l_mail SET is_starred=? WHERE mail_id=? AND dest_char_id=?')
        return [{affectedRows: values[1] === 42 && values[2] === recipient ? 1 : 0}];
      if (sql === "DELETE FROM g8l_mail WHERE mail_id=? AND dest_char_id=? AND NOT EXISTS (SELECT 1 FROM g8l_mail_attachment a WHERE a.mail_id=g8l_mail.mail_id AND a.state<>'CLAIMED')")
        return [{affectedRows: values[0] === 42 && values[1] === recipient && !protectedMail ? 1 : 0}];
      throw new Error(`Unexpected SQL at fixture boundary: ${sql}`);
    },
  };
  const pool = {async getConnection() { events.push('connect'); return db; }};
  const service = createAuctionService({pool, sql: async () => { throw Error('No read-model SQL in admission'); },
    character: async () => { throw Error('No character read in admission'); }, catalog: () => ({})});
  return {service, statements, events};
}

const writes = [
  {name: 'read', method: 'mailMeta', body: {id: 42, action: 'read', value: true}},
  {name: 'star', method: 'mailMeta', body: {id: 42, action: 'star', value: true}},
  {name: 'delete', method: 'mailMeta', body: {id: 42, action: 'delete'}},
  {name: 'watch', method: 'watch', body: {kind: 'market', id: 42, enabled: true}},
  {name: 'unwatch', method: 'watch', body: {kind: 'market', id: 42, enabled: false}},
];

// prompt.txt:15; agents-connection.md rule 2. This is the service boundary,
// not an HTTP/SSE end-to-end test: the missing dispatcher remains separately reported.
it.each(writes)('admission $name writes one intent, not a completed metadata transaction', async ({method, body}) => {
  const f = fixture();
  const reply = await f.service[method](account, body);
  expect(f.statements).toHaveLength(1);
  expect(f.events).not.toContain('begin');
  expect(f.events).not.toContain('commit');
  expect(reply.confirmed).not.toBe(true);
});

// Product policy: each kind keeps ten watches. Exercise both the tenth success
// and eleventh refusal, rather than accepting a validator that rejects everything.
it.each(['market', 'orders'])('safety %s accepts the tenth watch and refuses the eleventh', async kind => {
  const tenth = fixture({count: 9});
  await expect(tenth.service.watch(account, {kind, id: 42, enabled: true})).resolves.toBeDefined();
  const eleventh = fixture({count: 10});
  await expect(eleventh.service.watch(account, {kind, id: 42, enabled: true}))
    .rejects.toMatchObject({message: 'WATCH_LIMIT', status: 409});
  expect(eleventh.events).not.toContain('commit');
});

it.each(['market', 'orders'])('safety %s refuses a missing target', async kind => {
  const f = fixture({target: false});
  await expect(f.service.watch(account, {kind, id: 42, enabled: true}))
    .rejects.toMatchObject({message: 'WATCH_TARGET_NOT_FOUND', status: 404});
  expect(f.events).not.toContain('commit');
});

it.each(['read', 'star', 'delete'])('safety %s refuses another character’s mail', async action => {
  const f = fixture({recipient: 9});
  await expect(f.service.mailMeta(account, {id: 42, action, ...(action === 'delete' ? {} : {value: true})}))
    .rejects.toMatchObject({message: 'MAIL_PROTECTED_OR_MISSING', status: 409});
  expect(f.events).not.toContain('commit');
});

it.each(writes)('safety $name refuses a character not owned by the account', async ({method, body}) => {
  const f = fixture({owner: false});
  await expect(f.service[method](account, body)).rejects.toMatchObject({message: 'ownership_conflict', status: 403});
  expect(f.events).not.toContain('commit');
});

it('safety delete preserves mail with an unclaimed attachment', async () => {
  const f = fixture({protectedMail: true});
  await expect(f.service.mailMeta(account, {id: 42, action: 'delete'}))
    .rejects.toMatchObject({message: 'MAIL_PROTECTED_OR_MISSING', status: 409});
  expect(f.events).not.toContain('commit');
});

it('safety sendText remains disabled at the production service boundary with zero SQL', async () => {
  const f = fixture();
  await expect(f.service.sendText(account, {})).rejects.toMatchObject({message: 'MAIL_TEXT_DISABLED', status: 403});
  expect(f.statements).toHaveLength(0);
  expect(f.events).toHaveLength(0);
});
