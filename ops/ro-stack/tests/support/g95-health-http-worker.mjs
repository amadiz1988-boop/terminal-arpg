import http from 'node:http';
import {parentPort,workerData} from 'node:worker_threads';
const counts=new Int32Array(workerData.counts);
const server=http.createServer((q,r)=>{
  Atomics.add(counts,0,1);if(q.headers.connection==='close')Atomics.add(counts,1,1);
  if(workerData.mode==='hang')return;
  r.setHeader('Content-Type','application/json');
  // Deliberate stale-pool fixture: client retains the advertised lifetime while
  // the worker's real server closes idle sockets during the main-thread block.
  if(q.headers.connection!=='close')r.setHeader('Keep-Alive','timeout=60');
  r.statusCode=workerData.mode==='status'?503:200;
  r.end(workerData.mode==='json'?'invalid':JSON.stringify({ok:workerData.mode!=='false'}));
});
server.keepAliveTimeout=100;server.keepAliveTimeoutBuffer=0;
server.on('connection',socket=>socket.on('close',()=>Atomics.add(counts,2,1)));
server.listen(0,'127.0.0.1',()=>parentPort.postMessage({port:server.address().port}));
parentPort.on('message',()=>{server.closeAllConnections();server.close(()=>parentPort.close());});
