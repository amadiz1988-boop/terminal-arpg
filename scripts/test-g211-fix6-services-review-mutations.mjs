// Independent-review faults must fail assertions, never pass by timeout or loader errors.
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const mutations=[
 ['kafra-busy-owner','kafra-ui.mjs','this.observerBusy = false; this.emit(this.state, this.detail);','this.busy = true; this.emit(this.state, this.detail);'],
 ['refine-reentry','refine-session.mjs','this.pending=null;\n    const raw','const raw'],
 ['card-reentry','card-synthesis-session.mjs','this.pending = null;\n    const raw','const raw'],
 ['kafra-reentry','kafra-ui.mjs','this.pending = null;\n      const raw','const raw'],
 ['tree-reentry','world-tree/core.mjs','this.pending = null; this.result = null;','this.result = null;'],
 ['merchant-reentry','merchant-ui.mjs','this.pending = null;\n    const raw','const raw'],
 ['refine-refresh','refine-session.mjs',"await this.read();if(generation!==this.generation||!owner())return;this.selection=null;this.emit('IDLE');","await this.read();this.selection=null;this.emit('IDLE');"],
 ['refine-late-catch','refine-frozen-ui.mjs',"if(generation===controller.generation&&isCurrent())controller.emit('UNCERTAIN',e.message);","controller.emit('UNCERTAIN',e.message);"],
 ['card-late-catch','card-synthesis-ui.mjs',"if(generation===controller.generation&&isCurrent())controller.emit('UNCERTAIN', e.message);","controller.emit('UNCERTAIN', e.message);"],
 ['tree-late-catch','world-tree/loader.mjs',"if(generation===controller.generation&&isCurrent())controller.pendingVerification(error.message);","controller.pendingVerification(error.message);"],
];
let killed=0;
for(const [name,file,before,after]of mutations){
 const text=readFileSync(new URL('../ops/ro-stack/dashboard/'+file,import.meta.url),'utf8').replaceAll('\r\n','\n');assert.equal(text.split(before).length,2,name+' unique anchor');
 const code=`import fs from 'node:fs';import {registerHooks,syncBuiltinESMExports} from 'node:module';const file=${JSON.stringify('/'+file)},before=${JSON.stringify(before)},after=${JSON.stringify(after)};function mutate(s){return s.replaceAll('\\r\\n','\\n').replace(before,after);}const original=fs.readFileSync;fs.readFileSync=function(path,...args){const value=original.call(this,path,...args);if(String(path).replaceAll('\\\\','/').endsWith(file)){const s=mutate(typeof value==='string'?value:value.toString());return typeof value==='string'?s:Buffer.from(s);}return value;};syncBuiltinESMExports();registerHooks({load(url,ctx,next){const row=next(url,ctx);return url.endsWith(file)?{...row,source:mutate(typeof row.source==='string'?row.source:Buffer.from(row.source).toString())}:row;}});`;
 const child=spawnSync(process.execPath,['--max-old-space-size=2048','--test','--test-timeout=120000','--test-force-exit','--import','data:text/javascript,'+encodeURIComponent(code),new URL('test-g211-fix6-services-review.mjs',import.meta.url).pathname.replace(/^\/(\w:)/,'$1')],{encoding:'utf8',timeout:12000,maxBuffer:1024*1024});
 const output=child.stdout+'\n'+child.stderr,dead=child.status===1&&!child.error&&output.includes('AssertionError')&&!/SyntaxError|ReferenceError/.test(output);
 console.log(`${dead?'KILLED':'SURVIVED'} ${name} exit=${child.status}\n${output}`);if(dead)killed++;
}
console.log(`review mutations ${killed}/${mutations.length} KILLED`);process.exit(killed===mutations.length?0:1);
