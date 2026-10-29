// ASSET-CONTRACT §5: left-hand weapon and shield are explicit asset kinds, not inferred from nullable fields.
import {describe, expect, it} from 'vitest';
import {createLookAssets} from '../../ops/ro-stack/ro-asset-resolver.mjs';

const source = {equipment: [
  {itemId: 1999001, type: 'Weapon', weaponType: '1hSword', viewId: 77, equipSlot: 'rightHand'},
  {itemId: 2150, type: 'Armor', viewId: 4, equipSlot: 'leftHand'},
]};

describe('appearance shared look queries', () => {
  it('distinguishes shield view 1 from weapon sprite 1 and keeps left weapon conversion explicit', async () => {
    const api = createLookAssets(source);
    expect(api.lookAsset('shield', 1)).toMatchObject({assetKind: 'shield', spriteId: 1});
    expect(api.lookAsset('shield', 2150)).toMatchObject({assetKind: 'shield', spriteId: 4});
    expect(api.lookAsset('shield', 1999001, {leftItemId: 1999001})).toMatchObject({assetKind: 'weapon', spriteId: 77});
    expect(api.lookAsset('weapon', 1)).toMatchObject({assetKind: 'weapon', spriteId: 1});
    const shared = await import('../../ops/ro-stack/dashboard/ro-look-assets.mjs');
    expect(createLookAssets).toBe(shared.createLookAssets);
  });
});
