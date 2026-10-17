import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {openDb,select,loadCandidateAccounts,readRosterText,DATA_DIR} from './lib-common.mjs';
import {launchBrowser,loginStorageState,readOnlyGuard,waitForGame} from './lib-viewer.mjs';
import {gm,agent,sleep} from './scenario.mjs';
const db=await openDb();let browser;try{
const v=JSON.parse(await readRosterText()).characters[0];const accounts=await loadCandidateAccounts();browser=await launchBrowser();const state=await loginStorageState(browser,'http://127.0.0.1:8788',accounts.find(a=>a.label===v.label));const ctx=await browser.newContext({storageState:state});await readOnlyGuard(ctx);const p=await ctx.newPage();await p.goto('http://127.0.0.1:8788');await waitForGame(p);
const base='http://127.0.0.1:8788',e=join(DATA_DIR,'pilot-events.jsonl');
console.log(await agent(db,base,v,ctx,'stop_farm',{},e));
console.log(await gm(db,base,v,'heal','',e));
console.log(await gm(db,base,v,'item','909 1800',e));
console.log(await gm(db,base,v,'mapmove','prt_fild08 150 150',e));
console.log(await agent(db,base,v,ctx,'start_farm',{targetMap:'prt_fild08',lootEnabled:true,survivalEnabled:true,deathRecoveryEnabled:true},e));
for(let i=0;i<16;i++){console.log(JSON.stringify(await select(db,'SELECT runtime_phase,hp,sp,max_hp,max_sp,weight,max_weight FROM persistent_agent_live_status WHERE char_id=?',[v.charId])));await sleep(1000);}
console.log(await agent(db,base,v,ctx,'stop_farm',{},e));
console.log(JSON.stringify(await select(db,'SELECT agent_mode,target_rules FROM persistent_agent_state WHERE char_id=?',[v.charId])));
}catch(e){console.log({error:e.code??e.name,message:/^[A-Z_]+$/.test(e.message)?e.message:'PILOT_FAILED'});}finally{await browser?.close();await db.end();}
