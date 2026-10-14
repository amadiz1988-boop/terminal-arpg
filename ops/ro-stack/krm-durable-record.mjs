import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';

let reportedWindowsFsync=false;
export const executorAllocationPid=name=>{
  const m=/^\.executor-lock-allocation-(\d+)-[a-f0-9-]{36}$/.exec(name);
  return m&&Number.isSafeInteger(Number(m[1]))&&Number(m[1])>0?Number(m[1]):null;
};
export const EXECUTOR_ALLOCATION_TIMEOUT_MS=30000;
export function legacyExecutorAllocationPid(txRoot,stat) {
  // Old allocators wrote their claim after mkdir. An older/missing claim cannot
  // identify that directory's owner and must never authorize its deletion.
  const file=path.join(txRoot,'executor.lock.json');
  if(!fs.existsSync(file)||!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink())return null;
  const claim=JSON.parse(fs.readFileSync(file,'utf8')),started=Date.parse(claim.started_at);
  return claim.transaction_id===path.basename(txRoot)&&Number.isSafeInteger(claim.pid)&&claim.pid>0&&
    /^[a-f0-9-]{36}$/i.test(claim.token||'')&&Number.isFinite(started)&&
    started>=Math.floor(stat.birthtimeMs)&&started<=Date.now()?claim.pid:null;
}
export function assertExecutorAllocationGates(txRoot,self=null) {
  const dead=[];
  for(const name of fs.existsSync(txRoot)?fs.readdirSync(txRoot):[]){
    if(!name.startsWith('.executor-lock-allocation'))continue;
    const file=path.join(txRoot,name);if(file===self)continue;
    const s=fs.lstatSync(file),pid=name==='.executor-lock-allocation'?legacyExecutorAllocationPid(txRoot,s):executorAllocationPid(name);
    if(!pid||!s.isDirectory()||s.isSymbolicLink()||fs.readdirSync(file).length)throw Error('KRM_EXECUTOR_BUSY');
    try{process.kill(pid,0);throw Error('KRM_EXECUTOR_BUSY');}catch(error){if(error.code!=='ESRCH')throw error;}
    if(Date.now()-s.mtimeMs<EXECUTOR_ALLOCATION_TIMEOUT_MS)throw Error('KRM_EXECUTOR_BUSY');
    dead.push(file);
  }
  return dead;
}
export function withExecutorAllocation(txRoot,allocate) {
  // The atomic directory name carries its owner before any instruction runs.
  // A contender refuses every other live gate; simultaneous contenders can
  // both refuse, but cannot both enter. Empty dead gates have no payload.
  const gate=path.join(txRoot,'.executor-lock-allocation-'+process.pid+'-'+randomUUID());let failure;
  fs.mkdirSync(txRoot,{recursive:true});
  try{fs.mkdirSync(gate);}catch(error){if(error.code==='EEXIST')throw Error('KRM_EXECUTOR_BUSY');throw error;}
  try{
    for(const stale of assertExecutorAllocationGates(txRoot,gate))try{fs.rmdirSync(stale);}catch(error){if(error.code!=='ENOENT')throw error;}
    return allocate(gate);
  }catch(error){failure=error;throw error;}
  finally{try{fs.rmdirSync(gate);}catch(error){if(!failure)throw error;if(failure instanceof Error)failure.cleanup_error=error.message;}}
}
export function allocateExecutorClaim(ctx,{reclaimStale=true,beforeClaim}={}) {
  return withExecutorAllocation(ctx.txRoot,allocationGate=>{
    beforeClaim?.({allocationGate});const file=path.join(ctx.txRoot,'executor.lock.json');
    if(fs.existsSync(file)){
      if(!reclaimStale)throw Error('KRM_EXECUTOR_BUSY');
      const old=JSON.parse(fs.readFileSync(file,'utf8'));
      if(old.transaction_id!==ctx.transactionId)throw Error('KRM_EXECUTOR_LOCK_INVALID');
      let alive=true;try{process.kill(old.pid,0);}catch(error){if(error.code==='ESRCH')alive=false;else throw error;}
      if(alive)throw Error('KRM_EXECUTOR_BUSY');
      fs.renameSync(file,path.join(ctx.txRoot,'abandoned-lock-'+randomUUID()+'.json'));
    }
    const token=randomUUID(),claim=Object.freeze({pid:process.pid,token,transaction_id:ctx.transactionId,started_at:new Date().toISOString()});
    writeNew(file,claim);
    const release=()=>{if(fs.existsSync(file)&&JSON.parse(fs.readFileSync(file,'utf8')).token===token)fs.unlinkSync(file);};
    Object.defineProperty(release,'claim',{value:claim});return release;
  });
}
export function syncRecordDirectory(directory) {
  let fd,failure;
  try { fd=fs.openSync(directory,'r');fs.fsyncSync(fd);return {result:'SYNCED',platform:process.platform}; }
  catch(error) {
    // Win32 does not expose directory handles through Node's open/fsync API.
    if(process.platform!=='win32'||!['EPERM','EACCES','EISDIR','EINVAL','ENOTSUP'].includes(error.code)){failure=error;throw error;}
    if(!reportedWindowsFsync){process.stderr.write('KRM_DIRECTORY_FSYNC_SKIPPED:UNAVAILABLE_WIN32\n');reportedWindowsFsync=true;}
    return {result:'SKIPPED',platform:process.platform,code:error.code};
  } finally { try{if(fd!==undefined)fs.closeSync(fd);}catch(error){if(!failure)throw error;failure.cleanup_error=error.message;} }
}
export function writeNew(file,value) {
  return writeNewBytes(file,Buffer.from(JSON.stringify(value,null,2)+'\n'));
}
export function writeNewBytes(file,bytes) {
  const directory=path.dirname(file);fs.mkdirSync(directory,{recursive:true});
  const partial=file+'.'+randomUUID()+'.partial';let fd,failure;
  try {
    fd=fs.openSync(partial,'wx');fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);
    fs.closeSync(fd);fd=undefined;fs.linkSync(partial,file);
  } catch(error) { failure=error;throw error; }
  finally {
    for(const cleanup of [()=>{if(fd!==undefined)fs.closeSync(fd);},()=>{if(fs.existsSync(partial))fs.unlinkSync(partial);},()=>syncRecordDirectory(directory)]){
      try{cleanup();}catch(error){if(!failure)failure=error;else if(failure instanceof Error)failure.cleanup_error=error.message;}
    }
    if(failure)throw failure;
  }
}
export function atomic(file,value) {
  const temp=file+'.'+randomUUID()+'.tmp';let failure;
  try { writeNew(temp,value);fs.renameSync(temp,file);syncRecordDirectory(path.dirname(file)); }
  catch(error){failure=error;throw error;}
  finally { try{if(fs.existsSync(temp))fs.unlinkSync(temp);}catch(error){if(!failure)throw error;if(failure instanceof Error)failure.cleanup_error=error.message;} }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  try{if(process.argv[2]!=='--sync-directory'||!path.isAbsolute(process.argv[3]||''))throw Error('DIRECTORY_SYNC_ARGUMENT');
    console.log(JSON.stringify(syncRecordDirectory(process.argv[3])));}
  catch(error){console.log(JSON.stringify({error:error.message}));process.exitCode=1;}
}
