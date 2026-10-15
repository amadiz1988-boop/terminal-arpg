// Actual Web admission function; no server, database, account or network access.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const begin = source.indexOf('async function ensureIdleFarmSupplyPolicy(');
const end = source.indexOf('\n// G8L-197:', begin);
assert.ok(begin >= 0 && end > begin);
const initial = {available:true, controller:'SERVER_AGENT', agentMode:'PERSISTENT_IDLE',
  revision:103, liveStatus:{fresh:true, revision:103, map:'g8l_hub'}};
function setup({publishBeforeConfirm=true, stale=false, wrongMap=false, conflict=false}={}) {
  let revision=103, reads=0, sleeps=0, commands=0;
  const api = runInNewContext(source.slice(begin,end) + '\nensureIdleFarmSupplyPolicy', {
    SERVER_AGENT_OWNER:'SERVER_AGENT',
    HttpError:class extends Error {constructor(status,message){super(message);this.status=status;}},
    getOwnershipStatus:async()=>({revision:103,targetRules:{}}),
    configureSavedNativeSupplyPolicy:async()=>{
      commands++;
      if(publishBeforeConfirm) revision=104;
      return {applied:true,command:{status:'CONFIRMED',resultingRevision:104}};
    },
    readCharacterControllerStatus:async()=>{
      reads++;
      return {...initial,revision:conflict?105:104,
        liveStatus:{fresh:!stale,revision,map:wrongMap?'prontera':'g8l_hub'}};
    },
    sleep:async()=>{sleeps++;},
  });
  return {run:()=>api({accountId:2000181,characterId:150119},initial),
    counts:()=>({reads,sleeps,commands})};
}
const oldOrder=setup({publishBeforeConfirm:false});
await assert.rejects(oldOrder.run(), /SUPPLY_PREFLIGHT_UNAVAILABLE/);
assert.deepEqual(oldOrder.counts(), {reads:5,sleeps:4,commands:1});
const fixedOrder=setup();
assert.equal((await fixedOrder.run()).liveStatus.revision,104);
assert.deepEqual(fixedOrder.counts(), {reads:1,sleeps:0,commands:1});
for(const settings of [{stale:true},{wrongMap:true},{conflict:true}]) {
  const denied=setup(settings);
  await assert.rejects(denied.run());
  assert.equal(denied.counts().commands,1);
}
console.log(JSON.stringify({result:'PASS',layer:'CONTROLLER_RECONCILE_OFFLINE',cases:5,
  firstBrokenTransition:'CONFIRMED_POLICY_TO_MATCHING_LIVE_REVISION',
  baseline:'503_REPRODUCED',fixed:'FIRST_READ_READY',liveNative:'NOT_RUN',databaseAccess:false}));
