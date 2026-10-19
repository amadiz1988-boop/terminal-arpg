// Same deterministic 1000-viewer fixture before/after, not Native/player latency acceptance.
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {runInNewContext} from 'node:vm';
import {performance} from 'node:perf_hooks';
import {createAuctionClient} from '../ops/ro-stack/dashboard/auction-client.mjs';
const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url), base = 'd1558597e';
const before = file => execFileSync('git', ['show', `${base}:ops/ro-stack/dashboard/${file}`], {encoding: 'utf8'});
const moduleURL = text => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
const imports = text => text.replace(/from '\.\/([^']+)'/g, (_, file) => `from '${new URL(file, dash).href}'`);
const oldWait = moduleURL(imports(before('command-wait.mjs')));
const oldClient = (await import(moduleURL(imports(before('auction-client.mjs')).replace(new URL('command-wait.mjs', dash).href, oldWait)))).createAuctionClient;
const flush = async () => { for (let n=0;n<8;n++) await new Promise(setImmediate); };
for (const [version, create] of [['before', oldClient], ['after', createAuctionClient]]) {
  const timers = new Map(); let serial=0, reads=0, posts=0, completed=0, checking=0;
  const ctx={AbortController,console,setTimeout,clearTimeout};ctx.globalThis=ctx;
  runInNewContext(readFileSync(new URL('state-delta.js',dash),'utf8'),ctx);
  const bus=ctx.StateDelta.createCommandBus({setTimer:(fn,ms)=>{const id=++serial;timers.set(id,{fn,ms});return id;},clearTimer:id=>timers.delete(id)});
  globalThis.StateDelta={commands:bus};
  const clients=[], pending=[], start=performance.now();
  for(let n=0;n<1000;n++) {
    const id=`623e4567-e89b-42d3-a456-${String(n).padStart(12,'0')}`, values=new Map();
    const client=create({uuid:()=>id,storage:{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},
      update:r=>{if(r.state==='CHECKING')checking++;}, fetcher:async(url,opts)=>{
        if(opts?.method==='POST'){posts++;return {ok:true,json:async()=>({command:{commandId:id,charId:7,action:'auction_order_cancel',status:'QUEUED'}})};}
        reads++;return {ok:true,json:async()=>({accountId:8,charId:7,revision:10,consistent:true,map:'g8l_hub',mail:[],attachments:[],items:{}})};
      }});
    await client.refresh();clients.push([id,client]);pending.push(client.command('auction_order_cancel',{orderId:5}).then(()=>completed++));
  }
  await flush();const peakTimers=timers.size;
  for(const [id,t] of [...timers]){timers.delete(id);t.fn();}await flush();
  const atDeadline={completed,checking,watched:bus.pending(1000).length,timers:timers.size,reads,posts};
  let frameBytes=0;
  const deliveryStart=performance.now();
  for(const [id] of clients){const data={command:{commandId:id,charId:7,action:'auction_order_cancel',status:'REJECTED',reasonCode:'AUCTION_NOT_FOUND'}};frameBytes+=Buffer.byteLength(JSON.stringify(data));bus.deliver(data);}
  await Promise.all(pending);
  console.log(JSON.stringify({version,N:1000,peakTimers,atDeadline,afterLate:{completed,pending:clients.filter(([,c])=>c.pending).length,watched:bus.pending(1000).length,timers:timers.size,reads,posts},frameBytes,deliveryAndSettleMs:+(performance.now()-deliveryStart).toFixed(3),fixtureMs:+(performance.now()-start).toFixed(3)}));
}
