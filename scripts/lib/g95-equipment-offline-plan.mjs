import assert from 'node:assert/strict';

// Source-only mapping to dashboard.mjs /api/item-action. Never dispatches.
// Rebuild inverse from fresh same-instance readback, never reuse old generation.
export function equipmentOfflinePlan(action,item,expectedRevision) {
  assert.ok(['equip','unequip'].includes(action),'NORMAL_EQUIPMENT_ACTION_REQUIRED');
  assert.equal(item.expiry,0,'PERMANENT_ISOLATED_ITEM_REQUIRED');
  assert.equal(item.irreversibleEffects,false,'NO_IRREVERSIBLE_EFFECTS_REQUIRED');
  assert.equal(typeof item.uniqueId,'string','LOSSLESS_ID_REQUIRED');
  for(const key of ['itemId','inventoryIndex','inventoryGeneration'])assert.ok(Number.isSafeInteger(item[key])&&item[key]>=0,'EXACT_ITEM_IDENTITY_REQUIRED');
  assert.ok(Number.isSafeInteger(expectedRevision)&&expectedRevision>=0,'REVISION_REQUIRED');
  return {offlineOnly:true,endpoint:'/api/item-action',action,nativeAction:action==='equip'?'equip_item':'unequip_item',inverse:action==='equip'?'unequip':'equip',expectedRevision,item:structuredClone(item)};
}
