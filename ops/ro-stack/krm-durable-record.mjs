import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

export function syncRecordDirectory(directory) {
  let fd;
  try { fd=fs.openSync(directory,'r');fs.fsyncSync(fd); }
  catch(error) {
    // Win32 does not expose directory handles through Node's open/fsync API.
    if(process.platform!=='win32'||!['EPERM','EACCES','EISDIR','EINVAL','ENOTSUP'].includes(error.code))throw error;
  } finally { if(fd!==undefined)fs.closeSync(fd); }
}
export function writeNew(file,value) {
  return writeNewBytes(file,Buffer.from(JSON.stringify(value,null,2)+'\n'));
}
export function writeNewBytes(file,bytes) {
  const directory=path.dirname(file);fs.mkdirSync(directory,{recursive:true});
  const partial=file+'.'+randomUUID()+'.partial';let fd;
  try {
    fd=fs.openSync(partial,'wx');fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);
    fs.closeSync(fd);fd=undefined;fs.linkSync(partial,file);
  } finally {
    if(fd!==undefined)fs.closeSync(fd);
    if(fs.existsSync(partial))fs.unlinkSync(partial);
    syncRecordDirectory(directory);
  }
}
export function atomic(file,value) {
  const temp=file+'.'+randomUUID()+'.tmp';
  try { writeNew(temp,value);fs.renameSync(temp,file);syncRecordDirectory(path.dirname(file)); }
  finally { if(fs.existsSync(temp))fs.unlinkSync(temp); }
}
