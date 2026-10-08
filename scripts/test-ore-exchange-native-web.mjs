// Offline interoperability: consume the receipt emitted by the Native C++ fixture.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {exchangePayload,parseExchangeReceipt,exchangeReadbackReady} from '../ops/ro-stack/dashboard/refine-contract.mjs';
const [receiptLog,contractPath]=process.argv.slice(2);
assert(receiptLog && contractPath,'Usage: node scripts/test-ore-exchange-native-web.mjs <Native fixture log> <Native command contract>');
const line=readFileSync(receiptLog,'utf8').split(/\r?\n/).find(s=>s.startsWith('ORE_EXCHANGE_RECEIPT='));
assert(line,'Native fixture must emit its actual receipt');
const receipt=JSON.parse(line.slice('ORE_EXCHANGE_RECEIPT='.length));
assert(parseExchangeReceipt(receipt),'Native receipt accepted by Web');
const service={npcName:receipt.npcName,targetMap:receipt.targetMap};
const offer={fromItemId:receipt.fromItemId,toItemId:receipt.toItemId,ratio:receipt.ratio,maxBatches:receipt.batches,reason:''};
const before={charId:150107,accountId:2000165,consistent:true,available:true,revision:receipt.resultingRevision-1,
 inventoryGeneration:receipt.inventoryGenerationBefore,services:[service],exchanges:[offer]};
const payload=exchangePayload(before,offer,offer.maxBatches,service,receipt.commandId);
const {action,commandId,expectedRevision,...body}=payload;
const native=JSON.parse(readFileSync(contractPath,'utf8')).commands.find(c=>c.action===action);
assert(native?.enqueueAdmitted && native.strictUnknownFields);
assert.deepEqual(Object.keys(body).sort(),Object.keys(native.payload.required).sort(),'helper payload exact Native required fields');
const pending={...payload,charId:before.charId,accountId:before.accountId};
const after={...before,revision:receipt.resultingRevision,inventoryGeneration:receipt.inventoryGenerationAfter,
 inventory:[{itemId:receipt.fromItemId,amount:receipt.fromAmountAfter},{itemId:receipt.toItemId,amount:receipt.toAmountAfter}]};
assert(exchangeReadbackReady(after,receipt,pending),'matching amounts and generation');
assert(!exchangeReadbackReady({...after,inventory:[]},receipt,pending),'missing product never confirms');
assert(!exchangeReadbackReady({...after,inventoryGeneration:receipt.inventoryGenerationBefore},receipt,pending),'stale inventory never confirms');
assert(!exchangeReadbackReady({...after,charId:150105},receipt,pending),'other character never confirms');
assert.equal(parseExchangeReceipt({...receipt,toAmountAfter:receipt.toAmountBefore}),null,'no product delta rejects');
console.log('ORE_EXCHANGE_NATIVE_WEB_PASS checks=8 layer=OFFLINE_FIXTURE live=NOT_RUN');
