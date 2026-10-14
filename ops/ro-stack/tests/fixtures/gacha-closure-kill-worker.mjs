import fs from 'node:fs';
import {closeGachaPredispatch} from '../../krm-gacha-predispatch-closure.mjs';
import {lockExecutor} from '../../krm-release-executor.mjs';
const {args,snapshot,processes,sql,signal,cut}=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
await closeGachaPredispatch({...args,adapter:{snapshot:async()=>snapshot,processes:()=>processes,sql:async()=>sql,web:async()=>({ok:true})},
  afterDurable:async phase=>{if(phase===cut){fs.writeFileSync(signal,'READY');await new Promise(()=>setInterval(()=>{},1000));}}},{lock:lockExecutor});
