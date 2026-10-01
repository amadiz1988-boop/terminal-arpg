import assert from 'node:assert/strict';
export const LIVE_BINDING=null;
const own=(o,k)=>assert.ok(o&&Object.hasOwn(o,k)&&o[k]!==undefined&&o[k]!==null,'MISSING:'+k);
const counter=x=>assert.ok(Number.isSafeInteger(x)&&x>=0,'UNSAFE_COUNTER');
const requiredItem=['internalId','itemId','equip','identify','refine','attribute','cards','options','expireTime','favorite','bound','uniqueId','equipSwitch','enchantGrade'];
const statusKeys=["hp","sp","ap","max_hp","max_sp","max_ap","str","agi","vit","int_","dex","luk","pow","sta","wis","spl","con","crt","eatk","batk","matk_min","matk_max","speed","amotion","clientamotion","adelay","dmotion","mode","hit","flee","cri","flee2","def2","mdef2","aspd_rate","patk","smatk","res","mres","hplus","crate","def","mdef","def_ele","ele_lv","size","race","class_"];
function slots(rows){
 assert.ok(Array.isArray(rows),'PARTIAL_SLOTS');
 for(const row of rows){
  if(row===null)continue;
  own(row,'amount');counter(row.amount);assert.ok(row.amount>0,'EMPTY_ITEM_ROW');
  own(row,'itemIdentity');const id=row.itemIdentity;
  for(const k of requiredItem)own(id,k);
  assert.match(id.uniqueId,/^(0|[1-9][0-9]*)$/,'LOSSLESS_UNIQUE_ID');
  assert.equal(typeof id.uniqueId,'string','LOSSLESS_UNIQUE_ID');
  assert.ok(BigInt(id.uniqueId)<=18446744073709551615n,'UNIQUE_ID_RANGE');
  for(const k of ['internalId','itemId','equip','expireTime','equipSwitch'])counter(id[k]);
  assert.equal(id.cards.length,4,'CARDS_PARTIAL');assert.equal(id.options.length,5,'OPTIONS_PARTIAL');
  for(const option of id.options)for(const key of ['id','value','param'])own(option,key);
 }
}
export function captureCoherent(raw,expected){
 assert.equal(raw.schema,'g95.native-coherent-snapshot.v1','SNAPSHOT_SCHEMA');
 for(const k of ['accountId','charId'])assert.equal(raw[k],expected[k],'WRONG_TUPLE:'+k);
 for(const k of ['revision','generation','inventoryGeneration','epoch'])counter(raw[k]);
 assert.equal(raw.generation,raw.inventoryGeneration,'GENERATION_MISMATCH');
 const o=raw.observation;own(o,'binding');assert.equal(o.producer,'pa_g95_coherent_snapshot');
 assert.equal(o.context,'SYNCHRONOUS_MAP_THREAD');assert.equal(o.liveBinding,null);
 assert.match(o.tick,/^[0-9]+$/);
 for(const k of ['accountId','charId','revision','inventoryGeneration','epoch'])assert.equal(o.binding[k],raw[k],'INCOHERENT_BINDING:'+k);
 assert.equal(o.binding.runtimeInstance,expected.runtimeInstance,'WRONG_SESSION');
 assert.equal(o.binding.mapSessionId,expected.mapSessionId,'WRONG_MAP_SESSION');
 assert.equal(raw.epoch,expected.epoch,'WRONG_EPOCH');
 assert.ok(expected.runtimeInstance&&Number.isSafeInteger(expected.mapSessionId),'SESSION_REQUIRED');
 for(const k of ['hp','sp','zeny','potion501'])counter(raw[k]);
 for(const k of ['map','position','savePoint','paMode','paState','paConfig','status','storage','equipment','inventory'])own(raw,k);
 for(const p of [raw.position,raw.savePoint])for(const k of ['x','y'])counter(p[k]);
 own(raw.savePoint,'map');
 for(const k of ['controlOwner','ownershipState','enabled','taskType','taskId','taskPhase','targetMap'])own(raw.paState,k);
 own(raw.paConfig,'targetRules');
 for(const k of [...statusKeys,'rhw','lhw','effects','options'])own(raw.status,k);
 for(const k of ['renewal','renewalAspd'])assert.equal(typeof raw.status[k],'boolean','STATUS_RULESET');
 if(raw.status.renewal)for(const k of ['watk','watk2'])own(raw.status,k);
 if(raw.status.renewalAspd)own(raw.status,'aspd_rate2');
 for(const hand of ['rhw','lhw'])for(const k of ['atk','atk2','range','ele',...(raw.status.renewal?['matk','wlv']:[])])own(raw.status[hand],k);
 for(const k of ['option','opt1','opt2','opt3'])own(raw.status.options,k);
 for(const e of Object.values(raw.status.effects))for(const k of ['timer','val1','val2','val3','val4'])own(e,k);
 assert.equal(raw.hp,raw.status.hp,'INCOHERENT_HP');assert.equal(raw.sp,raw.status.sp,'INCOHERENT_SP');
 slots(raw.inventory);
 counter(raw.inventoryCapacity);assert.ok(raw.inventoryCapacity>0);assert.equal(raw.inventory.length,raw.inventoryCapacity,'PARTIAL_INVENTORY');
 counter(raw.storageCapacity);assert.ok(raw.storageCapacity>0);
 assert.deepEqual(raw.equipment,raw.inventory.flatMap((slot,inventoryIndex)=>slot&&slot.itemIdentity.equip!==0?[{inventoryIndex,slot}]:[]),'EQUIPMENT_PROJECTION_MISMATCH');
 for(const k of ['availability','owner','type','storId','capacity','amount','dirty','open','locked'])own(raw.storage,k);
 if(raw.storage.availability==='LOADED'){assert.equal(raw.storage.owner,raw.accountId,'STORAGE_OWNER');slots(raw.storage.slots);assert.equal(raw.storage.slots.length,raw.storageCapacity,'PARTIAL_STORAGE');}
 else {assert.equal(raw.storage.availability,'UNAVAILABLE');assert.equal(raw.storage.slots,null,'UNKNOWN_STORAGE_NOT_EMPTY');}
 return structuredClone(raw);
}
export function compareCoherent(before,after,expected){
 const a=captureCoherent(before,expected),b=captureCoherent(after,expected);
 for(const k of ['revision','generation','inventoryGeneration'])assert.ok(b[k]>=a[k],'COUNTER_ROLLBACK');
 // Observation time and monotonic counters describe reads; all remaining raw data exact.
 for(const s of [a,b]){delete s.observation.tick;for(const k of ['revision','inventoryGeneration'])delete s.observation.binding[k];for(const k of ['revision','generation','inventoryGeneration'])delete s[k];}
 assert.deepEqual(b,a,'CONTENT_RESIDUAL');
 return {result:'PASS',contentResidual:0,counters:'MONOTONIC',layer:'OFFLINE_SOURCE',live:false,storage:before.storage.availability==='LOADED'?'UNCHANGED':'UNAVAILABLE_UNVERIFIED'};
}
