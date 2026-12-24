// Native projection is advisory. No gameplay tables or outcome calculations live here.
const int = (x, min=0) => Number.isSafeInteger(x) && x >= min;
export const uuid = x => typeof x === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
export function version(x) {
  if (typeof x === 'string' && !/^(0|[1-9][0-9]*)$/.test(x)) return null;
  if (typeof x !== 'number' && typeof x !== 'string') return null;
  const n=Number(x); return int(n) ? n : null; // Reject unsupported uint64, never round it.
}
export function parseRefineCatalog(v) {
  if (!v || v.schemaVersion !== 1 || typeof v.available !== 'boolean' ||
      !int(v.accountId,1) || !int(v.charId,1) || version(v.revision) === null ||
      !version(v.inventoryGeneration) || !Array.isArray(v.items)) return null;
  const slots=new Set();
  for (const item of v.items) {
    if (!item || !int(item.inventoryIndex) || slots.has(item.inventoryIndex) || !int(item.itemId,1) ||
        version(item.inventoryGeneration)!==version(v.inventoryGeneration) || !int(item.currentRefine) ||
        typeof item.eligible!=='boolean' || typeof item.reason!=='string' || !item.identity ||
        !Array.isArray(item.options)) return null;
    slots.add(item.inventoryIndex); const keys=new Set();
    for (const o of item.options) {
      if (!o || !int(o.costType) || keys.has(o.costType) || !int(o.materialItemId) ||
          !int(o.materialAmount,o.materialItemId ? 1 : 0) || (!o.materialItemId && o.materialAmount) || // 0 = zeny only
          !['chance','breakingRate','downgradeAmount'].every(k=>o[k]===undefined || int(o[k])) || !int(o.zeny) || !int(o.blessingItemId,1) || !int(o.blessingAmount) ||
          !['eligible','blessingAllowed','blessingEligible'].every(k=>typeof o[k]==='boolean') ||
          typeof o.reason!=='string' || typeof o.blessingReason!=='string') return null;
      keys.add(o.costType);
    }
  }
  // 全身 +10: how many worn items it would raise now, when it may run again (epoch s, 0 = now). An older Native has no such field.
  if (v.refineTen!==undefined && !(int(v.refineTen?.count) && int(v.refineTen.readyAt))) return null;
  return v;
}
export function refineSnapshot({charId,accountId,state,live,model,row,maxAgeMs,services=[],now=Date.now()}) {
  const no=reason=>({charId,accountId,consistent:false,available:false,reason});
  if (!state || state.charId!==charId || state.accountId!==accountId || !state.agentEnabled ||
      state.controlOwner!=='SERVER_AGENT' || state.ownershipState!=='SERVER_AGENT') return no('REFINE_OWNER_UNAVAILABLE');
  const fresh=age=>Number.isFinite(age) && age>=0 && age<=maxAgeMs;
  if (!live?.resident || live.accountId!==accountId || !fresh(live.ageMs) || !int(live.zeny) ||
      !model?.character || !row || !fresh(row.ageMs)) return no('REFINE_READBACK_UNAVAILABLE');
  const c=parseRefineCatalog(row.catalog), revision=version(state.revision), generation=version(model.character.inventoryGeneration);
  if (!c || revision===null || !generation || !Array.isArray(model.inventory) ||
      c.charId!==charId || c.accountId!==accountId || version(c.revision)!==revision ||
      version(c.inventoryGeneration)!==generation || version(row.revision)!==revision ||
      version(row.inventoryGeneration)!==generation || version(live.revision)!==revision ||
      version(model.character.revision)!==revision ||
      model.inventory.some(i=>version(i.inventoryGeneration)!==generation) ||
      c.items.length!==model.inventory.length || c.items.some(i=>!model.inventory.some(r=>
        r.inventoryIndex===i.inventoryIndex && r.itemId===i.itemId && r.refine===i.currentRefine)))
    return no('REFINE_SNAPSHOT_STALE');
  return {charId,accountId,revision,inventoryGeneration:generation,zeny:live.zeny,map:live.map,
    consistent:true,available:c.available,items:c.items,inventory:model.inventory,
    ...(c.refineTen?{refineTen:{count:c.refineTen.count,waitMs:Math.max(0,c.refineTen.readyAt*1000-now)}}:{}),
    services:services.filter(s=>s.targetMap===live.map),expiresInMs:Math.min(maxAgeMs-row.ageMs,maxAgeMs-live.ageMs)};
}
export function refinePayload(snapshot, item, option, useBlessing, service, commandId) {
  if (!snapshot?.consistent || !snapshot.available || !uuid(commandId) || typeof useBlessing!=='boolean' ||
      !snapshot.items.includes(item) || !item.options.includes(option) || !snapshot.services.includes(service) ||
      version(item.inventoryGeneration)!==snapshot.inventoryGeneration ||
      !(useBlessing ? option.blessingAllowed && option.blessingEligible : option.eligible))
    throw Error('REFINE_SELECTION_STALE');
  return {action:'service_refine_item',commandId,expectedRevision:snapshot.revision,
    inventoryIndex:item.inventoryIndex,itemId:item.itemId,inventoryGeneration:snapshot.inventoryGeneration,
    materialItemId:option.materialItemId,costType:option.costType,useBlessing,
    npcName:service.npcName,targetMap:service.targetMap};
}
export function validateRefineIntent(snapshot, body) {
  const allowed=['action','commandId','expectedRevision','inventoryIndex','itemId','inventoryGeneration',
    'materialItemId','costType','useBlessing','npcName','targetMap'];
  if (Object.keys(body).some(k=>!allowed.includes(k)) || body.action!=='service_refine_item' ||
      version(body.expectedRevision)!==snapshot.revision || version(body.inventoryGeneration)!==snapshot.inventoryGeneration)
    throw Error('REFINE_SELECTION_STALE');
  const item=snapshot.items?.find(i=>i.inventoryIndex===body.inventoryIndex && i.itemId===body.itemId);
  const option=item?.options.find(o=>o.costType===body.costType && o.materialItemId===body.materialItemId);
  const service=snapshot.services?.find(s=>s.npcName===body.npcName && s.targetMap===body.targetMap);
  return refinePayload(snapshot,item,option,body.useBlessing,service,body.commandId);
}
// Accepted Native 8382039d risks are variants of the same option, never rules
// inferred from refine level, costType, material or blessing availability.
export function refineRisk(option,useBlessing) {
  const unknown={riskKnown:false,mayBreak:null,mayDowngrade:null};
  if(typeof useBlessing!=='boolean'||!Array.isArray(option?.risks)||option.risks.length!==2)return unknown;
  const variants=new Set();
  for(const risk of option.risks){
    if(!risk||typeof risk.useBlessing!=='boolean'||variants.has(risk.useBlessing)||typeof risk.riskReason!=='string'||
      typeof risk.riskKnown!=='boolean'||(risk.riskKnown?
        typeof risk.mayBreak!=='boolean'||typeof risk.mayDowngrade!=='boolean':risk.mayBreak!==null||risk.mayDowngrade!==null))return unknown;
    variants.add(risk.useBlessing);
  }
  return option.risks.find(r=>r.useBlessing===useBlessing);
}
const stable=value=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'?
  Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])])):value;
export function refineSelectionContext(snapshot,intent){
  validateRefineIntent(snapshot,intent);
  const item=snapshot.items.find(i=>i.inventoryIndex===intent.inventoryIndex&&i.itemId===intent.itemId);
  const option=item.options.find(o=>o.costType===intent.costType&&o.materialItemId===intent.materialItemId);
  const risk=refineRisk(option,intent.useBlessing);
  if(!risk.riskKnown)throw Error('REFINE_RISK_UNKNOWN');
  return {risk,fingerprint:JSON.stringify(stable({accountId:snapshot.accountId,charId:snapshot.charId,
    revision:snapshot.revision,inventoryGeneration:snapshot.inventoryGeneration,item:{inventoryIndex:item.inventoryIndex,
      itemId:item.itemId,currentRefine:item.currentRefine,identity:item.identity},option,useBlessing:intent.useBlessing,
    npcName:intent.npcName,targetMap:intent.targetMap}))};
}
export function parseRefineReceipt(v) {
  if (!v || v.status!=='CONFIRMED' || v.operation!=='REFINE' || !uuid(v.commandId) ||
      !['SUCCESS','FAILURE','DOWNGRADE','BREAK','PRESERVED'].includes(v.outcome) ||
      typeof v.npcName!=='string' || typeof v.targetMap!=='string' || typeof v.useBlessing!=='boolean' ||
      typeof v.itemPresentAfter!=='boolean' ||
      !['inventoryIndex','costType','refineLevelBefore','zenyCost','zenyBefore','zenyAfter',
        'materialAmountBefore','materialAmountAfter','blessingAmountBefore','blessingAmountAfter'].every(k=>int(v[k])) ||
      !int(v.materialItemId) || !['itemId','inventoryGenerationBefore','inventoryGenerationAfter','resultingRevision'].every(k=>int(v[k],1)) ||
      (v.outcome==='BREAK' ? v.itemPresentAfter || v.refineLevelAfter!==null : !v.itemPresentAfter || !int(v.refineLevelAfter))) return null;
  return v;
}
// refine_ten: [[inventoryIndex, itemId, before, 10], ...] of what it raised.
export function parseRefineTenReceipt(v) {
  return v?.operation==='REFINE_TEN' && v.status==='CONFIRMED' && int(v.readyAt) && Array.isArray(v.items) && v.items.length>0 &&
    v.items.every(i=>Array.isArray(i) && i.length===4 && i.every(n=>int(n)) && i[1]>0 && i[2]<i[3]) ? v : null;
}
export function receiptMatches(receipt,pending) {
  return !!parseRefineReceipt(receipt) && ['commandId','inventoryIndex','itemId','materialItemId','costType',
    'useBlessing','npcName','targetMap'].every(k=>receipt[k]===pending[k]) &&
    receipt.inventoryGenerationBefore===pending.inventoryGeneration && receipt.resultingRevision>pending.expectedRevision;
}
export function refineReadbackReady(snapshot,receipt,pending) {
  if (!snapshot?.consistent || snapshot.charId!==pending.charId || snapshot.accountId!==pending.accountId ||
      !receiptMatches(receipt,pending) || snapshot.revision!==receipt.resultingRevision ||
      snapshot.inventoryGeneration!==receipt.inventoryGenerationAfter || snapshot.zeny!==receipt.zenyAfter) return false;
  const item=snapshot.inventory.find(i=>i.inventoryIndex===receipt.inventoryIndex);
  return receipt.itemPresentAfter ? item?.itemId===receipt.itemId && item.refine===receipt.refineLevelAfter : !item;
}
