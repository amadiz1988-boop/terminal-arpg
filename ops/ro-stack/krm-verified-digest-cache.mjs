// Stat-bound digest reuse for sealed bundle files across KRM processes.
// A cache file is a namespace: bundle digest + tool fingerprint + bundle
// directory. Each entry binds one file's size, mtime, ctime, birthtime, file id
// (ino) and volume (dev) to the SHA256 of its bytes. Any mismatch, or a missing
// or corrupt cache, means a full read and hash of that file. Only files inside
// a bundle directory registered after its bundle.json hash matched are eligible.
// The cache stores digests, never verdicts: callers compare as before.
// Persistence lives in tool state, never in the production root or a production
// cwd, and is replaced atomically. Mode is off unless an executor action sets it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {safeOutputDirectory,productionPath} from './krm-cli-output.mjs';

export const VERIFIED_DIGEST_SCHEMA='krm-verified-digest-cache-v1';
const KEEP_FILES=16,PREFIX='krm-verified-digests-';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex').toUpperCase();
// Modules that compute or compare the cached digests; a change to any re-keys every cache.
const TOOL_FILES=['krm-verified-digest-cache.mjs','legacy-production-baseline.mjs','krm-executor-contract.mjs',
  'krm-release-bundle.mjs','krm-finite-archive.mjs'];
let fingerprint=null;
export function toolFingerprint(){
  if(!fingerprint){const h=createHash('sha256').update(VERIFIED_DIGEST_SCHEMA+'\0'+process.version);
    for(const f of TOOL_FILES)h.update('\0'+f+'\0').update(fs.readFileSync(fileURLToPath(new URL('./'+f,import.meta.url))));
    fingerprint=h.digest('hex').toUpperCase();}
  return fingerprint;
}
let mode='off';const scopes=new Map(),stats={hits:0,misses:0,uncached:0};
const folded=p=>process.platform==='win32'?p.toLowerCase():p;
const inside=(child,parent)=>{const r=path.relative(parent,child);return r!==''&&!r.startsWith('..')&&!path.isAbsolute(r);};
// 'off': plain hashing. 'record': always hash, remember results. 'reuse': also accept matching entries.
export function setVerifiedDigestMode(next){
  if(!['off','record','reuse'].includes(next))throw Error('KRM_VERIFIED_DIGEST_MODE');
  if(/^(0|off|false)$/i.test(process.env.KRM_VERIFY_CACHE??''))next='off';
  mode=next;stats.hits=stats.misses=stats.uncached=0;if(mode==='off')scopes.clear();return mode;
}
export const verifiedDigestStats=()=>({mode,...stats,scopes:scopes.size});
export function cacheDirectory(root,env=process.env){
  const fallback=path.join(os.tmpdir(),'krm-verified-digests');
  const dir=safeOutputDirectory(env.KRM_VERIFY_CACHE_DIR||fallback,{fallback});
  if(!dir||productionPath(dir)||root&&(folded(path.resolve(dir))===folded(path.resolve(root))||inside(folded(path.resolve(dir)),folded(path.resolve(root)))))return null;
  return dir;
}
const id=s=>({size:String(s.size),mtime_ns:String(s.mtimeNs),ctime_ns:String(s.ctimeNs),birthtime_ns:String(s.birthtimeNs),ino:String(s.ino),dev:String(s.dev)});
const sameId=(a,b)=>a&&b&&a.size===b.size&&a.mtime_ns===b.mtime_ns&&a.ctime_ns===b.ctime_ns&&a.birthtime_ns===b.birthtime_ns&&a.ino===b.ino&&a.dev===b.dev;
function load(file,header){
  try{
    const x=JSON.parse(fs.readFileSync(file,'utf8'));
    if(x.schema_version!==header.schema_version||x.bundle_sha256!==header.bundle_sha256||x.tool_fingerprint!==header.tool_fingerprint||
      x.scope_dir!==header.scope_dir||!x.entries||typeof x.entries!=='object'||x.entries_sha256!==sha(JSON.stringify(x.entries)))return new Map();
    return new Map(Object.entries(x.entries).filter(([,e])=>/^[A-F0-9]{64}$/.test(e?.sha256??'')));
  }catch{return new Map();}
}
// Called only after the bundle.json bytes matched the admitted bundle digest.
export function registerVerifiedScope(bundleDir,bundleSha256,root){
  if(mode==='off')return null;
  const dir=path.resolve(bundleDir),key=folded(dir),bundle=String(bundleSha256).toUpperCase();
  const prior=scopes.get(key);if(prior?.header.bundle_sha256===bundle)return prior;
  if(prior)flushScope(prior);
  const header={schema_version:VERIFIED_DIGEST_SCHEMA,bundle_sha256:bundle,tool_fingerprint:toolFingerprint(),scope_dir:dir};
  const cacheDir=cacheDirectory(root),file=cacheDir&&!inside(folded(path.resolve(cacheDir)),key)&&folded(path.resolve(cacheDir))!==key?
    path.join(cacheDir,PREFIX+sha(JSON.stringify([header.schema_version,bundle,header.tool_fingerprint,key])).slice(0,40)+'.json'):null;
  const scope={dir,header,file,entries:file?load(file,header):new Map(),dirty:false};
  scopes.set(key,scope);return scope;
}
function scopeOf(abs){
  const f=folded(abs);
  for(const [key,scope] of scopes)if(inside(f,key))return scope;
  return null;
}
function readHash(abs){const bytes=fs.readFileSync(abs);return {sha256:sha(bytes),size:bytes.length};}
// SHA256 (uppercase) and byte length of a file. A reuse hit needs every bound field equal.
export function verifiedDigest(file){
  const abs=path.resolve(file),scope=mode==='off'?null:scopeOf(abs);
  if(!scope){stats.uncached++;return readHash(abs);}
  const before=fs.lstatSync(abs,{bigint:true});
  if(!before.isFile()){stats.uncached++;return readHash(abs);}
  const key=folded(path.relative(scope.dir,abs).split(path.sep).join('/')),bound=id(before),entry=scope.entries.get(key);
  if(mode==='reuse'&&sameId(entry,bound)){stats.hits++;return {sha256:entry.sha256,size:Number(before.size)};}
  stats.misses++;
  const r=readHash(abs),after=id(fs.lstatSync(abs,{bigint:true}));
  // A file that changed while it was read is hashed again next time.
  if(sameId(bound,after)&&String(r.size)===bound.size){scope.entries.set(key,{...bound,sha256:r.sha256});scope.dirty=true;}
  else if(entry){scope.entries.delete(key);scope.dirty=true;}
  return r;
}
function prune(dir){
  const rows=fs.readdirSync(dir).filter(n=>n.startsWith(PREFIX)&&n.endsWith('.json')).map(n=>({n,t:fs.statSync(path.join(dir,n)).mtimeMs}));
  for(const r of rows.sort((a,b)=>b.t-a.t).slice(KEEP_FILES))fs.rmSync(path.join(dir,r.n),{force:true});
}
function flushScope(scope){
  if(!scope.file||!scope.dirty)return null;
  const entries=Object.fromEntries([...scope.entries].sort(([a],[b])=>a<b?-1:a>b?1:0));
  const text=JSON.stringify({...scope.header,entries,entries_sha256:sha(JSON.stringify(entries))});
  const dir=path.dirname(scope.file),tmp=scope.file+'.'+process.pid+'.'+randomUUID()+'.tmp';
  try{
    fs.mkdirSync(dir,{recursive:true});
    const fd=fs.openSync(tmp,'wx');try{fs.writeSync(fd,text);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    fs.renameSync(tmp,scope.file);scope.dirty=false;prune(dir);return scope.file;
  }catch(error){try{fs.rmSync(tmp,{force:true});}catch{}return {error:error.message};}
}
// Persistence failures never change a verification outcome.
export function flushVerifiedDigests(){return [...scopes.values()].map(flushScope).filter(Boolean);}
