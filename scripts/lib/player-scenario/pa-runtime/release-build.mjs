// Bounded G97 component polling of one compiler process. No runtime/deployment authority.
import {spawn,execFileSync} from 'node:child_process';
import {mkdir,readFile,writeFile,open} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const native='C:/Users/Administrator/source/ghost-island-rathena';
export async function releaseBuildStep({final=false}={}) {
 const git=(...a)=>execFileSync('git',a,{cwd:native,encoding:'utf8',windowsHide:true}).trim();
 const sha=git('rev-parse','HEAD');if(git('status','--porcelain'))throw new Error('CLEAN_NATIVE_SOURCE_REQUIRED');
 const dir=resolve('.local/g8l93-release-validation',sha);await mkdir(dir,{recursive:true});
 const get=async name=>{try{return JSON.parse(await readFile(join(dir,name),'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}};
 let receipt=await get('receipt.json');
 if(!receipt&&!final) {
  let claimed=false;try{const f=await open(join(dir,'started.json'),'wx');await f.writeFile(JSON.stringify({sourceSha:sha,purpose:'SOURCE_BUILD_ONLY'}));await f.close();claimed=true;}catch(e){if(e.code!=='EEXIST')throw e;}
  if(claimed) {
   const log=await open(join(dir,'worker.log'),'a');
   const child=spawn('python',[join(native,'tools/pa-command-contract/build-pa-source-release.py'),dir],{cwd:native,detached:true,windowsHide:true,stdio:['ignore',log.fd,log.fd]});
   await new Promise((yes,no)=>{child.once('spawn',yes);child.once('error',no);});
   await writeFile(join(dir,'worker.json'),JSON.stringify({pid:child.pid,sourceSha:sha}));child.unref();await log.close();
  }
  const deadline=Date.now()+14000;
  while(!receipt&&Date.now()<deadline){await new Promise(r=>setTimeout(r,1000));receipt=await get('receipt.json');}
 }
 if(receipt) {
  if(receipt.result!=='PASS'||receipt.sourceSha!==sha)throw new Error('RELEASE_VALIDATION_FAILED:'+JSON.stringify(receipt));
  return {build:'PASS',receipt:join(dir,'receipt.json'),...receipt};
 }
 const status={build:'RUNNING',receipt:null,process:await get('running.json')??await get('worker.json'),directory:dir,DEPLOYABLE:false};
 if(final)throw new Error('BUILD_STILL_RUNNING_NOT_KILLED:'+JSON.stringify(status));
 return status;
}
