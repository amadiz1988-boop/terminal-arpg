import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

let reportedWindowsFsync=false;
export function syncRecordDirectory(directory) {
  let fd,failure;
  try { fd=fs.openSync(directory,'r');fs.fsyncSync(fd); }
  catch(error) {
    // Win32 does not expose directory handles through Node's open/fsync API.
    if(process.platform!=='win32'||!['EPERM','EACCES','EISDIR','EINVAL','ENOTSUP'].includes(error.code)){failure=error;throw error;}
    if(!reportedWindowsFsync){process.stderr.write('KRM_DIRECTORY_FSYNC_SKIPPED:UNAVAILABLE_WIN32\n');reportedWindowsFsync=true;}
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
