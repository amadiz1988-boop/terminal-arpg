// Verification-only model. Native enum inventory is pinned to d29ee97c;
// supply/combat/connection are orthogonal evidence, never new runtime modes.
import { FARM_STATES, FARM_EDGES } from '../farm/state-model.mjs';
import { SUPPLY_LIVE_MATRIX, SUPPLY_PRODUCT_RULE } from '../farm/supply-trigger.mjs';

export const NATIVE_MODES = Object.freeze(['DEAD','RESPAWNING','RECOVERING','NAVIGATING',
  'ROUTE_FAILED','DESTINATION_REACHED','NPC_APPROACHING','NPC_DIALOG_OPEN','NPC_WAIT_NEXT',
  'NPC_WAIT_MENU','NPC_WAIT_INPUT','NPC_COMPLETE','NPC_FAILED','SERVICE_APPROACHING',
  'SERVICE_EXECUTING','SERVICE_COMPLETE','SERVICE_FAILED','AUTO_QUEST','QUEST_FAILED',
  'PERSISTENT_IDLE','AUTO_FARM']);
export const WEB_STATES = Object.freeze(['LOADING','READY','COMMAND_PENDING','RUNNING','SUPPLY',
  'SERVICE','TRANSITION','BLOCKED','ERROR','RECONNECTING','STALE','DEAD','RECOVERING']);
export const PA_MODEL = Object.freeze({
  initial:'PERSISTENT_IDLE',
  states:[...FARM_STATES,'SERVICE_MODE','MAP_TRANSITION'],
  edges:[...FARM_EDGES.map(([from,to])=>({from,to,action:to})),
    ...['PERSISTENT_IDLE','AUTO_FARM_ACTIVE','SUPPLY_SERVICE','RECOVERING'].map(from=>({from,to:'SERVICE_MODE',action:'ENTER_SERVICE'})),
    {from:'SERVICE_MODE',to:'PERSISTENT_IDLE',action:'EXIT_SERVICE'},
    {from:'AUTO_FARM_ACTIVE',to:'MAP_TRANSITION',action:'BEGIN_MAP_CHANGE'},
    {from:'MAP_TRANSITION',to:'AUTO_FARM_ACTIVE',action:'ARRIVED'},
    ...['DEAD','PERSISTENT_IDLE','SERVICE_MODE','MAP_TRANSITION','SUPPLY_PENDING','SUPPLY_TRAVEL','SUPPLY_SERVICE']
      .map(from=>({from,to:from,action:'REJECT_ATTACK',reject:true}))],
});
export const SOAK_PROFILES = Object.freeze({SHORT_SMOKE:60,'10_MIN':600,'1_HOUR':3600,'6_HOUR':21600,'24_HOUR':86400});
export const BROWSER_E2E_CONTRACT = Object.freeze({
  status:'DESIGNED_LIVE_ADMISSION_PENDING',executor:'G8L-97',
  adapters:['PA_RUNTIME','BROWSER','API','NATIVE_COMMAND','RECEIPT','DB_READBACK','EVENT_LEDGER','TRACE'],
  viewports:[{width:1440,height:900,mobile:false},{width:390,height:844,mobile:true},{width:360,height:800,mobile:true}],
  phases:['START_CLICK','REQUEST_ONCE','NATIVE_ACCEPT','TARGET','HIT','KILL','LOOT','COMBAT_LOG',
    'POTION_19','SUPPLY','TOWN','PURCHASE','RETURN_MAP','RESUME_COMBAT','WEB_RUNNING','STOP_CLICK','NATIVE_IDLE','WEB_IDLE'],
  evidence:['BROWSER_SESSION_ID','CHAR_ID','PA_SESSION_ID','COMMAND_ID','TRACE_ID','DOM_STATE','SCREENSHOT',
    'CONSOLE_ERRORS','PAGE_ERRORS','FAILED_NETWORK_REQUESTS','NETWORK_TIMING','NATIVE_EVENT','RECEIPT','READBACK'],
  perturbations:['DOUBLE_CLICK','TOUCH_DOUBLE_TAP','REFRESH_PENDING','BACK_FORWARD','SESSION_EXPIRY',
    'CHARACTER_SWITCH','HIDDEN_FOREGROUND','SCROLL','SETTINGS_DURING_DECISION','STALE_RESPONSE'],
  allRequiredLayers:['L5','L6'],acceptance:'ANY_LAYER_FAIL_IS_E2E_FAIL; MISSING_LAYER_IS_BLOCKED',
});
export const FAULT_MATRIX = Object.freeze([
  ['API_TIMEOUT','QUERY_ORIGINAL_COMMAND'],['API_500','QUERY_ORIGINAL_COMMAND'],['API_409','RECONCILE_REVISION'],
  ['API_429','BOUNDED_READ_BACKOFF'],['NETWORK_ABORT','QUERY_ORIGINAL_COMMAND'],['SLOW_RESPONSE','NO_MUTATION_RETRY'],
  ['DUPLICATE_RESPONSE','DEDUP_DELIVERY'],['EVENT_DELAY','RECONCILE_CURSOR'],['EVENT_REORDER','REJECT_STALE_ORDER'],
  ['DASHBOARD_RESTART','REBUILD_PROJECTION'],['PA_RESTART','RECONCILE_EPOCH_INTENT'],
  ['MAP_SERVER_RESTART','RECONCILE_ATTACH'],['DB_READ_FAILURE','BLOCK_DEPENDENT_DECISION'],
  ['CHARACTER_DISCONNECT','RECONCILE_ATTACH'],['SESSION_EXPIRY','REAUTH_AND_RECONCILE'],
  ['EXTERNAL_MAP_CHANGE','INVALIDATE_OLD_TARGET'],['PLAYER_INTERRUPT','YIELD_AT_FENCE'],
  ['HP_DROP','AUTHORITATIVE_DECISION'],['DEATH','NO_ATTACK'],['SERVICE_UNAVAILABLE','EXPLICIT_REJECT'],
].map(([fault,invariant])=>({fault,invariant,execution:'OFFLINE_TRACE_ONLY',live:'NOT_RUN'})));

export function expectedWebState(state) {
  if(state.connected===false)return 'RECONNECTING';
  if(state.hp===0||state.mode==='DEAD')return 'DEAD';
  if(state.mapTransition)return 'TRANSITION';
  if(state.serviceActive||state.mode?.startsWith('SERVICE_'))return 'SERVICE';
  if(state.supplyRequired||state.supplyPhase && state.supplyPhase!=='NONE')return 'SUPPLY';
  if(state.blockedReason)return 'BLOCKED';
  if(state.mode==='RECOVERING'||state.mode==='RESPAWNING')return 'RECOVERING';
  if(state.mode==='PERSISTENT_IDLE')return 'READY';
  if(state.mode==='AUTO_FARM')return 'RUNNING';
  if(state.mode==='NAVIGATING')return 'TRANSITION';
  return null; // Unknown NPC/Quest projection needs its existing capability contract.
}

export function inventory() {
  return {nativeModes:NATIVE_MODES,stateCount:PA_MODEL.states.length,transitionCount:PA_MODEL.edges.length,
    expectedRejectCount:PA_MODEL.edges.filter(e=>e.reject).length,model:PA_MODEL,webStates:WEB_STATES,browserContract:BROWSER_E2E_CONTRACT,
    supplyMatrix:SUPPLY_LIVE_MATRIX,supplyRules:SUPPLY_PRODUCT_RULE,soakProfiles:SOAK_PROFILES,faults:FAULT_MATRIX,
    evidenceTier:'L3',liveAcceptance:'NOT_RUN',browserAcceptance:'NOT_RUN'};
}
