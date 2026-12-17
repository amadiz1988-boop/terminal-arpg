// G8L-211 W2-A 回歸（指令結果推送合約 v0.4 §2.2）：伺服器內部的呼叫者照舊拿到「解析過的」指令格式。
// 改名前叫 getOwnershipCommand、改名後叫 readOwnershipCommand；兩者輸出必須相同（改前、改後都要 PASS）。
// 從 dashboard.mjs 取出讀取函式原文，在 vm 裡配假 DB 執行，不 import dashboard.mjs、不連 DB。
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {parseServiceEntryReceipt} from '../ops/ro-stack/dashboard/service-entry-contract.mjs';
import {parseJobChangeReceipt} from '../ops/ro-stack/dashboard/job-change-contract.mjs';
import {parseMerchantReceipt} from '../ops/ro-stack/dashboard/merchant-contract.mjs';
import {isKafraAction, parseKafraReceipt} from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import {parseRefineReceipt} from '../ops/ro-stack/dashboard/refine-contract.mjs';
import {parseCardSynthesisReceipt} from '../ops/ro-stack/dashboard/card-synthesis-contract.mjs';
import {AUCTION_ACTIONS, parseAuctionReceipt} from '../ops/ro-stack/dashboard/auction-contract.mjs';
import {isGachaAction, parseGachaReceipt} from '../ops/ro-stack/gacha-transaction.mjs';

const source = readFileSync(new URL(process.env.G211_DASHBOARD ?? '../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const reader = /\nasync function readOwnershipCommand\(/.test(source) ? 'readOwnershipCommand' : 'getOwnershipCommand';
function extract(name) {
  const start = source.search(new RegExp(`\\n(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `${name} not found`);
  const end = /\r?\n\}\r?\n/g; // dashboard.mjs mixes CRLF and LF
  end.lastIndex = start + 1;
  const match = end.exec(source);
  return source.slice(start + 1, match.index + match[0].length);
}
class HttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; } }
const ID = '00000000-0000-4000-8000-000000000001';

function run(rowFields, receipt, {charId = 7} = {}) {
  const calls = [];
  const row = {action: 'start_farm', status: 'CONFIRMED', reasonCode: '', resultingRevision: '5', acceptedAt: '2026-10-17 10:00:00.000', confirmedAt: '2026-10-17 10:00:01.000', ...rowFields};
  const context = vm.createContext({
    Buffer, HttpError, commandIdPattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    parseServiceEntryReceipt, parseJobChangeReceipt, parseMerchantReceipt, isKafraAction, parseKafraReceipt, parseRefineReceipt,
    parseCardSynthesisReceipt, AUCTION_ACTIONS, parseAuctionReceipt, isGachaAction, parseGachaReceipt,
    worldTree: {ownsAction: (action) => action === 'service_world_tree_x', parseReceipt: (_action, value) => (value?.ok ? {parsed: value.ok} : null)},
    auctionService: {closeReadback: async () => true},
    // G8L-211 PK-W4: no stateSseBroker here; the wake hint (clearWake) is retired, so the reader must not touch the broker.
    sql: async (statement) => {
      calls.push(statement);
      if (/HEX\(/.test(statement)) return receipt === undefined ? '' : Buffer.from(JSON.stringify(receipt)).toString('hex').toUpperCase();
      if (row.missing) return '';
      return [ID, 7, row.action, 3, row.status, row.reasonCode, row.resultingRevision, row.acceptedAt, row.confirmedAt].join('\t');
    },
  });
  vm.runInContext(['escapeSql', 'parseOwnershipCommandRow', 'decodeHexText', reader].map(extract).join('\n') + `\nglobalThis.read = ${reader};`, context);
  return context.read({accountId: 1, characterId: 7}, charId, ID).then((command) => ({command: JSON.parse(JSON.stringify(command)), calls}));
}
const base = {commandId: ID, charId: 7, expectedRevision: 3, resultingRevision: 5, acceptedAt: '2026-10-17 10:00:00.000', confirmedAt: '2026-10-17 10:00:01.000'};

test('內部讀取：沒有收據的 action 不帶 receipt 鍵，時間維持 DB 字串、帶 acceptedAt', async () => {
  for (const action of ['start_farm', 'world_map_teleport', 'allocate_stat_point', 'stop_farm']) {
    const {command, calls} = await run({action}, {activeSession: 'x', receipt: {session: 's'}});
    assert.deepEqual(command, {...base, action, status: 'CONFIRMED', reasonCode: null});
    assert.equal(calls.length, 1, action);
  }
});

test('內部讀取：收據一律經 parser 驗證（不合格就是 null，不是原始物件）', async () => {
  for (const action of ['service_enter', 'service_job_change', 'service_shop_buy', 'service_refine_item', 'service_card_synthesis',
    'service_storage_deposit', 'service_storage_withdraw', 'service_gacha_draw', 'service_auction_buy']) {
    const {command} = await run({action}, {raw: true, inventoryBefore: [1]});
    assert.deepEqual(command, {...base, action, status: 'CONFIRMED', reasonCode: null, receipt: null}, action);
  }
  const {command} = await run({action: 'service_world_tree_x'}, {ok: 'yes'});
  assert.deepEqual(command.receipt, {parsed: 'yes'});
});

test('內部讀取：終態與非終態照原樣回（不碰 broker、沒有 wake 提示）；權限與 404 照舊', async () => {
  for (const status of ['CONFIRMED', 'REJECTED', 'CANCELLED'])
    assert.deepEqual((await run({status, reasonCode: 'X'})).command, {...base, action: 'start_farm', status, reasonCode: 'X'}, status);
  const pending = await run({status: 'ACCEPTED', resultingRevision: '', confirmedAt: ''});
  assert.deepEqual(pending.command, {...base, action: 'start_farm', status: 'ACCEPTED', reasonCode: null, resultingRevision: null, confirmedAt: null});
  await assert.rejects(run({}, undefined, {charId: 8}), (error) => error.statusCode === 403);
  await assert.rejects(run({missing: true}), (error) => error.statusCode === 404);
});

test('內部呼叫者都用解析版讀取（不是 command view）', () => {
  // getOwnershipCommand may remain only as the internal reader itself or as an alias of it.
  const internal = reader === 'getOwnershipCommand' || /\nconst getOwnershipCommand = readOwnershipCommand;/.test(source);
  assert.ok(internal, 'getOwnershipCommand 必須是內部讀取');
  const name = '(?:getOwnershipCommand|readOwnershipCommand)';
  for (const site of [
    // (farm switch resume: tryResumePaidFarmSwitch had no caller and was removed by W1 hotfix v2)
    `return ${name}\\(account, charId, teleportStepCommandId\\(requestId, step\\)\\)`, // manual travel
    `activationId \\? ${name}\\(account, charId, activationId\\) : null`,
    `ids\\.map\\(id => ${name}\\(account, charId, id\\)\\)`,
    // (stat queue: G8L-211 P-ASYNC-Q removed its internal read; test-g211-p-stat-0.mjs pins that it is wired with no reader)
    `waitForCommandResult\\(\\{ getOwnershipCommand(?:: readOwnershipCommand)?, sleep, resultWake: persistentAgentResultWake \\}`, // reset wait
    `prior = await ${name}\\(account, charId, commandId\\);`, // reset replay
    `readCommand: \\(account, id\\) => ${name}\\(account, account\\.characterId, id\\)`, // admin test route
    `queueCommand: queueOwnershipCommand, readCommand: ${name},`, // admin rescue
  ]) assert.match(source, new RegExp(site), site);
  // G8L-211 J-D3 S4 (D31 sync): the auction cancel record readback is retired; the cancel completes from its pushed values.
  assert.doesNotMatch(extract(reader), /closeReadback|recordReadback/);
});
