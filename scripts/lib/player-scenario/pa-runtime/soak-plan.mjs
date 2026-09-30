import { SOAK_PROFILES } from './model.mjs';
// Generates actions for the existing executor. Never starts its own loop/runtime.
export function readbackSoakPlan(identity,{profile='SHORT_SMOKE'}={}) {
  if(!Object.hasOwn(SOAK_PROFILES,profile))throw new Error('SOAK_PROFILE');
  if(identity?.role!=='TEST_PLAYER'||!Number.isSafeInteger(identity.charId)||identity.charId<=0||[150105,150107].includes(identity.charId)||!Number.isSafeInteger(identity.accountId)||identity.accountId<=0)throw new Error('DEDICATED_IDENTITY_REQUIRED');
  const duration=SOAK_PROFILES[profile]*1000;
  // Existing v1 case cap includes query/action/cleanup overhead.
  if(duration+60000>660000)return {result:'BLOCKED',reason:'G8L97_CASE_DURATION_EXTENSION_REQUIRED',profile,requestedDurationMs:duration};
  const actions=Array.from({length:duration/5000+1},(_,i)=>({ID:'sample_'+i,ADAPTER:'PA_LIVE_READBACK',OP:'sample',LAYER:'L5',INPUT:{waitMs:i?5000:0},EVIDENCE:['PA_READBACK']}));
  return {result:'PASS',spec:{SPEC_SCHEMA:'ghost-island.test-spec.v1',TEST_ID:'pa-readback-'+profile,FEATURE:'Dedicated PA readback capture only; no gameplay soak PASS',PRECONDITIONS:[],TEST_IDENTITY:identity,FIXTURE_PROFILE:null,START_STATE:{},ACTIONS:actions,EXPECTED_TRANSITIONS:[],AUTHORITATIVE_ASSERTIONS:[],BROWSER_ASSERTIONS:[],VISUAL_ASSERTIONS:[],TIMEOUTS:{actionMs:20000,caseMs:duration+60000},RETRY_POLICY:{maxAttempts:1,mutationRetry:false},CLEANUP:[],RESIDUAL_POLICY:'NO_MUTATION',REQUIRED_LAYERS:['L5'],EVIDENCE_REQUIRED:['PA_READBACK'],PROFILE:'SMOKE',NOTES:'Captures raw DB state with monotonic request intervals. Missing combat/decision metrics remain NOT_MEASURED; this is not PA soak acceptance.'}};
}
