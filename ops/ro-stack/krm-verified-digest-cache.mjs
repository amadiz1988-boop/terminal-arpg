// Stat-bound digest reuse for sealed bundle files across KRM processes.
// A cache file is a namespace: bundle digest + tool fingerprint + bundle
// directory. Each entry binds one file's size, mtime, ctime, birthtime, file id
// (ino) and volume (dev) to the SHA256 of its bytes. Any mismatch, or a missing,
// unreadable or corrupt cache, means a full read and hash of that file. Only files inside
// a bundle directory registered after its bundle.json hash matched are eligible.
// The cache stores digests, never verdicts: callers compare as before.
// Persistence lives only in an owner-only directory of the current account (never
// %TEMP%, the production root or a production cwd). ACL is checked once per action;
// directory identity/security changes disable subsequent loads and writes.
// Persistence is replaced atomically. Mode is off unless an executor action sets it
// and that directory passes the owner and ACL check. Finalize always rehashes the
// files a release changes; the cache only serves the rest.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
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
let mode='off',admittedDirectory=null,forceFull=0;const scopes=new Map(),stats={hits:0,misses:0,uncached:0,changed_full:0,acl_checks:0};
export function withFullDigests(run){forceFull++;try{return run();}finally{forceFull--;}}
const folded=p=>process.platform==='win32'?p.toLowerCase():p;
const inside=(child,parent)=>{const r=path.relative(parent,child);return r!==''&&!r.startsWith('..')&&!path.isAbsolute(r);};
// 'off': plain hashing. 'record': always hash, remember results. 'reuse': also accept matching entries.
// 'finalize': reuse, except files a release changed are always read and hashed.
export function setVerifiedDigestMode(next){
  if(!['off','record','reuse','finalize'].includes(next))throw Error('KRM_VERIFIED_DIGEST_MODE');
  admittedDirectory=null;scopes.clear();for(const k of Object.keys(stats))stats[k]=0;
  if(/^(0|off|false)$/i.test(process.env.KRM_VERIFY_CACHE??''))next='off';
  if(next!=='off'){
    const dir=cacheDirectory(null);stats.acl_checks++;
    if(!secureCacheDirectory(dir,{create:true}))next='off';
    else admittedDirectory={dir:path.resolve(dir),stamp:directoryStamp(dir)};
  }
  mode=next;return mode;
}
export const verifiedDigestStats=()=>({mode,...stats,scopes:scopes.size});
export const defaultCacheDirectory=(env=process.env)=>path.join(env.LOCALAPPDATA||path.join(os.homedir(),'.cache'),'ghost-island','krm-verified-digests');
// Real path of the deepest existing ancestor plus the rest, so 8.3 and junction spellings compare equal.
function realish(p){
  const abs=path.resolve(p),parent=path.dirname(abs);
  try{return fs.realpathSync.native(abs);}catch{return parent===abs?abs:path.join(realish(parent),path.basename(abs));}
}
const within=(child,parent)=>{const c=folded(realish(child)),p=folded(realish(parent));return c===p||inside(c,p);};
export const underTemp=(dir,env=process.env)=>[os.tmpdir(),env.TEMP,env.TMP,env.TMPDIR].filter(Boolean).some(t=>within(dir,t));
export function cacheDirectory(root,env=process.env){
  const fallback=defaultCacheDirectory(env);
  const dir=safeOutputDirectory(env.KRM_VERIFY_CACHE_DIR||fallback,{fallback});
  if(!dir||productionPath(dir)||underTemp(dir,env)||root&&within(dir,root))return null;
  return dir;
}
// Owner-only: owned by the current account and never a link; on Windows inheritance removed
// and only that account plus SYSTEM with full control, on POSIX mode 0700.
const SYSTEM_SID='S-1-5-18',FULL_CONTROL=0x1F01FF,OBJECT_AND_CONTAINER=3;
const system32=f=>path.join(process.env.SystemRoot||'C:\\Windows','System32',f);
const ACL_SCRIPT="$ErrorActionPreference='Stop';$a=Get-Acl -LiteralPath $env:KRM_ACL_PATH;$s=[Security.Principal.SecurityIdentifier];"+
  "@{user=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;owner=$a.GetOwner($s).Value;protected=$a.AreAccessRulesProtected;"+
  "rules=@($a.GetAccessRules($true,$true,$s)|%{@{sid=$_.IdentityReference.Value;type=[string]$_.AccessControlType;rights=[int]$_.FileSystemRights;"+
  "inherited=$_.IsInherited;inherit=[int]$_.InheritanceFlags;propagate=[int]$_.PropagationFlags}})}|ConvertTo-Json -Compress -Depth 4";
function readAcl(dir){
  const r=spawnSync(system32('WindowsPowerShell\\v1.0\\powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-Command',ACL_SCRIPT],
    {encoding:'utf8',windowsHide:true,timeout:30000,env:{...process.env,KRM_ACL_PATH:dir}});
  if(r.status!==0)throw Error('KRM_VERIFY_CACHE_ACL_UNREADABLE');
  const x=JSON.parse(r.stdout);x.rules=[x.rules??[]].flat();return x;
}
export function ownerOnlyDirectory(dir){
  try{
    const st=fs.lstatSync(dir);if(!st.isDirectory()||st.isSymbolicLink())return false;
    if(process.platform!=='win32')return typeof process.getuid==='function'&&st.uid===process.getuid()&&(st.mode&0o777)===0o700;
    const a=readAcl(dir),allowed=new Set([a.user,SYSTEM_SID]);
    return /^S-1-5-21-/.test(a.user)&&a.owner===a.user&&a.protected===true&&a.rules.some(r=>r.sid===a.user)&&
      a.rules.every(r=>allowed.has(r.sid)&&r.type==='Allow'&&r.rights===FULL_CONTROL&&r.inherited===false&&r.inherit===OBJECT_AND_CONTAINER&&r.propagate===0);
  }catch{return false;}
}
// A directory this call creates gets the owner-only ACL; an existing one is only checked, never changed.
export function secureCacheDirectory(dir,{create=false}={}){
  if(!dir)return false;
  try{
    if(create&&!fs.existsSync(dir)){
      fs.mkdirSync(path.dirname(dir),{recursive:true});fs.mkdirSync(dir,{mode:0o700});
      if(process.platform==='win32'){
        const sid=readAcl(dir).user,icacls=args=>{
          if(spawnSync(system32('icacls.exe'),[dir,...args,'/q'],{windowsHide:true,timeout:30000}).status!==0)throw Error('KRM_VERIFY_CACHE_ACL_SET');};
        icacls(['/setowner','*'+sid]);icacls(['/inheritance:r','/grant:r','*'+sid+':(OI)(CI)F','*'+SYSTEM_SID+':(OI)(CI)F']);
      }else fs.chmodSync(dir,0o700);
    }
  }catch{return false;}
  return ownerOnlyDirectory(dir);
}
// Windows ChangeTime includes security changes; creation/deletion of children
// also invalidates this conservative stamp. POSIX rechecks uid/mode each time.
// Never refresh a changed stamp within the action: skip persistence until the
// next action can admit the directory again with a full ACL check.
function directoryStamp(dir){
  try{const s=fs.lstatSync(dir,{bigint:true});
    if(!s.isDirectory()||s.isSymbolicLink())return null;
    return [fs.realpathSync.native(dir),s.dev,s.ino,s.birthtimeNs,s.uid,s.mode,
      process.platform==='win32'?s.ctimeNs:''].join(':');
  }catch{return null;}
}
function admittedCacheDirectory(dir){
  return !!dir&&admittedDirectory?.dir===path.resolve(dir)&&admittedDirectory.stamp!==null&&
    admittedDirectory.stamp===directoryStamp(dir);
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
  const cacheDir=cacheDirectory(root),file=cacheDir&&!within(cacheDir,dir)&&admittedCacheDirectory(cacheDir)?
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
// changed: the file is part of what the release changes; finalize never takes it from the cache.
export function verifiedDigest(file,{changed=false}={}){
  const abs=path.resolve(file),scope=mode==='off'||forceFull?null:scopeOf(abs);
  if(!scope){stats.uncached++;return readHash(abs);}
  const before=fs.lstatSync(abs,{bigint:true});
  if(!before.isFile()){stats.uncached++;return readHash(abs);}
  const key=folded(path.relative(scope.dir,abs).split(path.sep).join('/')),bound=id(before),entry=scope.entries.get(key);
  const forced=mode==='finalize'&&changed;
  if((mode==='reuse'||mode==='finalize'&&!forced)&&sameId(entry,bound)){stats.hits++;return {sha256:entry.sha256,size:Number(before.size)};}
  if(forced)stats.changed_full++;else stats.misses++;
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
function flushScope(scope,admitted=false){
  if(!scope.file||!scope.dirty)return null;
  const entries=Object.fromEntries([...scope.entries].sort(([a],[b])=>a<b?-1:a>b?1:0));
  const text=JSON.stringify({...scope.header,entries,entries_sha256:sha(JSON.stringify(entries))});
  const dir=path.dirname(scope.file),tmp=scope.file+'.'+process.pid+'.'+randomUUID()+'.tmp';
  if(!admitted&&!admittedCacheDirectory(dir))return {error:'KRM_VERIFY_CACHE_DIRECTORY_NOT_OWNER_ONLY'};
  try{
    const fd=fs.openSync(tmp,'wx');try{fs.writeSync(fd,text);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    fs.renameSync(tmp,scope.file);scope.dirty=false;prune(dir);return scope.file;
  }catch(error){try{fs.rmSync(tmp,{force:true});}catch{}return {error:error.message};}
}
// Admit the synchronous write batch before any of its own filesystem changes.
// Never refresh the admission stamp: later loads/flushes still reject drift.
// Persistence failures never change a verification outcome.
export function flushVerifiedDigests(){
  const pending=[...scopes.values()].filter(s=>s.file&&s.dirty);
  const admitted=pending.map(s=>admittedCacheDirectory(path.dirname(s.file)));
  return pending.map((s,i)=>admitted[i]?flushScope(s,true):{error:'KRM_VERIFY_CACHE_DIRECTORY_NOT_OWNER_ONLY'}).filter(Boolean);
}
// Health/acceptance reuse; finalize rehashes changed release files. Apply/resume
// only record full hashes. Keep the action lifecycle with its cache state.
const DIGEST_MODE={health:'reuse',acceptance:'reuse',finalize:'finalize',apply:'record',upgrade:'record',rollover:'record',resume:'record'};
export async function withVerifiedDigests(action,run){
  setVerifiedDigestMode(DIGEST_MODE[action]??'off');
  try{return await run();}finally{flushVerifiedDigests();setVerifiedDigestMode('off');}
}
