// Isolated test data, never imported by product code.
export const commandId='11111111-1111-4111-8111-111111111111';
export const service={npcName:'Hollgrehenn',targetMap:'prt_in',label:'忽克連'};
export function input() {
 const option={costType:0,materialItemId:1010,materialAmount:1,zeny:50,eligible:true,reason:'',
  blessingAllowed:true,blessingItemId:6635,blessingAmount:2,blessingEligible:true,blessingReason:'',
  risks:[false,true].map(useBlessing=>({useBlessing,riskKnown:true,mayBreak:false,mayDowngrade:false,riskReason:''}))};
 const items=[0,3].map((index)=>({inventoryIndex:index,itemId:1201,inventoryGeneration:'10',currentRefine:index===0?4:7,
  identity:{nameid:1201},eligible:true,reason:'',options:[{...option},{...option,costType:1,materialItemId:985,materialAmount:1,zeny:125}]}));
 return {charId:7,accountId:8,maxAgeMs:15000,services:[service],
  state:{charId:7,accountId:8,agentEnabled:true,controlOwner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',revision:20},
  live:{accountId:8,resident:true,revision:20,zeny:1000,map:'prt_in',ageMs:0},
  model:{character:{revision:20,inventoryGeneration:10},inventory:items.map(i=>({inventoryIndex:i.inventoryIndex,itemId:i.itemId,inventoryGeneration:10,amount:1,refine:i.currentRefine}))},
  row:{revision:'20',inventoryGeneration:'10',ageMs:0,catalog:{schemaVersion:1,available:true,accountId:8,charId:7,revision:'20',inventoryGeneration:'10',items}}};
}
export function receipt(outcome='SUCCESS',id=commandId,index=0) {
 return {commandId:id,status:'CONFIRMED',operation:'REFINE',npcName:service.npcName,targetMap:service.targetMap,
  itemId:1201,inventoryIndex:index,materialItemId:1010,costType:0,useBlessing:false,outcome,
  refineLevelBefore:index===0?4:7,refineLevelAfter:outcome==='BREAK'?null:outcome==='SUCCESS'?5:outcome==='DOWNGRADE'?2:4,
  itemPresentAfter:outcome!=='BREAK',zenyCost:50,zenyBefore:1000,zenyAfter:950,
  materialAmountBefore:3,materialAmountAfter:2,blessingAmountBefore:4,blessingAmountAfter:4,
  inventoryGenerationBefore:10,inventoryGenerationAfter:11,resultingRevision:23};
}
export function afterInput(r){
 const v=input();v.state.revision=v.live.revision=v.model.character.revision=23;v.live.zeny=r.zenyAfter;
 v.row.revision=v.row.catalog.revision='23';v.row.inventoryGeneration=v.row.catalog.inventoryGeneration='11';v.model.character.inventoryGeneration=11;
 v.model.inventory=v.model.inventory.filter(i=>r.itemPresentAfter||i.inventoryIndex!==r.inventoryIndex).map(i=>({...i,inventoryGeneration:11,refine:i.inventoryIndex===r.inventoryIndex?r.refineLevelAfter:i.refine}));
 v.row.catalog.items=v.row.catalog.items.filter(i=>r.itemPresentAfter||i.inventoryIndex!==r.inventoryIndex).map(i=>({...i,inventoryGeneration:'11',currentRefine:i.inventoryIndex===r.inventoryIndex?r.refineLevelAfter:i.currentRefine}));return v;
}
