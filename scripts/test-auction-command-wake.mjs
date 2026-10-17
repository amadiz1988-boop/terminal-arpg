import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createAuctionWebStore } from '../ops/ro-stack/auction-web-store.mjs';

const account = { accountId: 1, characterId: 7 };
const mail = () => ({ requestId: randomUUID(), to: 'Recipient', title: 'Title', body: 'Body' });
function fixture({ failInsert = false, failCommit = false, replay = null, omitWake = false, recipients = [[8]] } = {}) {
  const order = [];
  const db = {
    async beginTransaction() { order.push('begin'); },
    async commit() { if (failCommit) throw new Error('COMMIT_FAILED'); order.push('commit'); },
    async rollback() { order.push('rollback'); },
    release() {},
    async query(query) {
      if (query.startsWith('SELECT name,guild_id')) return [[['Sender', 1]]];
      if (query.startsWith('SELECT payload_hash,receipt_json')) return [replay ? [replay] : []];
      if (query.startsWith('SELECT ROUND')) return [[[100000, 1]]];
      if (query.startsWith('SELECT COUNT(*)')) return [[[0, 0]]];
      if (query.startsWith('SELECT COALESCE(MAX')) return [[[0]]];
      if (query.startsWith('SELECT guild_id')) return [[[1]]];
      if (query.startsWith('SELECT char_id FROM `char`')) return [recipients];
      if (query.startsWith('INSERT INTO persistent_agent_command')) {
        if (failInsert) throw new Error('INSERT_FAILED');
        order.push('insert');
        return [{ affectedRows: 1 }];
      }
      if (query.startsWith('SELECT command_status')) { order.push('read'); return [[]]; }
      if (/^(INSERT|SELECT char_id FROM web_auction_player)/.test(query)) return [[]];
      throw new Error(`UNEXPECTED_QUERY: ${query}`);
    },
  };
  const store = createAuctionWebStore({ getConnection: async () => db }, {
    textCleanupQueue: true, ...(omitWake ? {} : { wake: () => order.push('wake') }),
  });
  return { store, order };
}

test('mail cleanup wakes once after commit and before readback, including guild batches', async () => {
  for (const guild of [false, true]) {
    const f = fixture({ recipients: guild ? [[8], [9]] : [[8]] });
    const input = guild ? { ...mail(), guild: true } : mail();
    if (guild) delete input.to;
    const result = await f.store.sendText(account, input);
    assert.equal(result.cleanupPending, true);
    assert.deepEqual(f.order, ['begin', ...Array(guild ? 2 : 1).fill('insert'), 'commit', 'wake',
      ...Array(guild ? 2 : 1).fill('read')]);
  }
});

test('mail cleanup never wakes on refusal, INSERT failure or commit rollback', async () => {
  const refused = fixture({ recipients: [] });
  await assert.rejects(refused.store.sendText(account, mail()), /MAIL_RECIPIENT_NOT_FOUND/);
  for (const options of [{ failInsert: true }, { failCommit: true }]) {
    const f = fixture(options);
    await assert.rejects(f.store.sendText(account, mail()), /INSERT_FAILED|COMMIT_FAILED/);
    assert.equal(f.order.at(-1), 'rollback');
    assert.equal(f.order.includes('wake'), false);
  }
  assert.equal(refused.order.includes('wake'), false);
});

test('mail replay performs no insert or wake; omitted wake preserves transport compatibility', async () => {
  const input = mail();
  const fingerprint = createHash('sha256').update(JSON.stringify([input.to, false, input.title, input.body])).digest('hex');
  const f = fixture({ replay: [fingerprint, JSON.stringify({ requestId: input.requestId, recipients: 1,
    cleanup: [{ commandId: randomUUID() }] })] });
  await f.store.sendText(account, input);
  assert.deepEqual(f.order, ['begin', 'commit', 'read']);
  const optional = fixture({ omitWake: true });
  assert.equal((await optional.store.sendText(account, mail())).confirmed, true);
});

test('Dashboard and auction service forward the shared notifier without enabling player text mail', async () => {
  const dashboard = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  const service = await readFile(new URL('../ops/ro-stack/auction-service.mjs', import.meta.url), 'utf8');
  const start = dashboard.indexOf('const auctionService = createAuctionService({');
  assert.match(dashboard.slice(start, dashboard.indexOf('\n\n', start)), /wake: notifyPersistentAgentCommand/);
  assert.match(service, /createAuctionWebStore\(pool, \{[^}]*playerTextMail: false[^}]*\bwake\b/);
});
