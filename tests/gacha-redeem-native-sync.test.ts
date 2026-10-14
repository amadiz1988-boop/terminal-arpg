import { describe, expect, it } from 'vitest';
import { normalizeGachaIntent, parseGachaReceipt } from '../ops/ro-stack/gacha-transaction.mjs';

const id = '3f2b8c1e-7a4d-4e6b-9c2a-1d5e8f7a6b40';
const identity = { itemId: 4001, refine: 0 };
const base = { commandId: id, expectedRevision: 7, inventoryGeneration: 9, itemId: 4001, amount: 2, itemIdentity: identity };
const storage = { ...base, source: 'storage', storageIndex: 12, storageGeneration: 34 };
const inventory = { ...base, source: 'inventory', inventoryIndex: 7 };

function receipt(status: 'CONFIRMED' | 'ACCEPTED', source = 'storage'): any {
  const done = status === 'CONFIRMED', st = source === 'storage';
  return { schema: 'g8l125-gacha-receipt/1', commandId: id, operation: 'GACHA_REDEEM', accountId: 2000001, charId: 150001,
    resultingRevision: 77, status, outcome: done ? 'CONFIRMED' : 'UNCERTAIN', reason: done ? 'OK' : 'GACHA_RESULT_UNKNOWN',
    mutated: done ? true : null, currencyItemId: 60000, currencyDelta: 6, currencyBefore: 10, currencyAfter: done ? 16 : null,
    inventoryGenerationAfter: done ? 6 : null, prices: [], rewards: [], request: {},
    redeem: { source, itemId: 4001, amount: 4, sourceIndex: 12, itemIdentity: identity, inventoryGenerationBefore: 5,
      storageGenerationBefore: st ? 9 : null, storageGenerationAfter: st && done ? 10 : null,
      sourceAmountBefore: 6, sourceAmountAfter: done ? 2 : null },
    picklog: done ? [{ itemId: 4001, amount: -4, type: 'N' }, { itemId: 60000, amount: 6, type: 'N' }] : null };
}

describe('G8L-125 Web redeem sync with Native storage payout contract', () => {
  it('emits the 7-field storage and 6-field inventory payloads', () => {
    expect(Object.keys(normalizeGachaIntent('service_gacha_redeem', storage).payload)).toHaveLength(7);
    expect(Object.keys(normalizeGachaIntent('service_gacha_redeem', inventory).payload)).toHaveLength(6);
  });
  it('keeps the legacy placeholder and rejects mixed or incomplete shapes', () => {
    const legacy = { commandId: id, expectedRevision: 7, inventoryGeneration: 9 };
    expect(normalizeGachaIntent('service_gacha_redeem', legacy).payload).toEqual({ inventoryGeneration: 9 });
    for (const bad of [{ ...inventory, storageGeneration: 3 }, { ...storage, amount: 0 }, { ...storage, itemIdentity: undefined }, { ...storage, price: 1 }])
      expect(() => normalizeGachaIntent('service_gacha_redeem', bad)).toThrow(/GACHA_PAYLOAD_INVALID/);
  });
  it('parses CONFIRMED only when the Native invariants hold', () => {
    for (const source of ['storage', 'inventory']) expect(parseGachaReceipt(receipt('CONFIRMED', source))).not.toBeNull();
    const broken = receipt('CONFIRMED'); broken.currencyAfter = 17;
    expect(parseGachaReceipt(broken)).toBeNull();
    const noLog = receipt('CONFIRMED'); noLog.picklog.pop();
    expect(parseGachaReceipt(noLog)).toBeNull();
  });
  it('parses ACCEPTED/UNCERTAIN as pending and rejects a success claim', () => {
    expect(parseGachaReceipt(receipt('ACCEPTED'))).not.toBeNull();
    const lie = receipt('ACCEPTED'); lie.mutated = true;
    expect(parseGachaReceipt(lie)).toBeNull();
  });
});
