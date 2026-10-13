// G8L-169: stage a clean exact Web checkout as the KRM candidate and private-asset stage root.
// Bytes come only from that checkout, the pinned base package and a clean private asset
// checkout. Every row is size and SHA-256 checked; Production never fills candidate files.
// The receipt only rebinds candidate roots; KRM admission still re-verifies every file.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
export const WEB_CANDIDATE_SCHEMA='krm-web-candidate-stage-v1';
const WEB_REPOSITORY='https://github.com/amadiz1988-boop/terminal-arpg.git';
const ASSET_REPOSITORY='https://github.com/amadiz1988-boop/ghost-island-assets.git';
const need=(ok,code)=>{if(!ok)throw Error('KRM_WEB_CANDIDATE_'+code);};
const sha=b=>createHash('sha256').update(b).digest('hex');
const json=v=>JSON.stringify(v,null,2)+'\n';
function git(root,...args){
  const r=spawnSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,maxBuffer:64*2**20});
  need(r.status===0,'GIT_FAILED:'+args[0]);return r.stdout;
}
const production=p=>path.resolve(p).toLowerCase().split(path.sep).includes('ghost-island-production');
function directory(p,code){
  need(typeof p==='string'&&path.isAbsolute(p)&&fs.existsSync(p)&&fs.statSync(p).isDirectory()&&!production(p)&&
    fs.realpathSync.native(p).toLowerCase()===path.resolve(p).toLowerCase(),code);
  return path.resolve(p);
}
function inside(base,relative){
  need(typeof relative==='string'&&relative&&!path.isAbsolute(relative)&&
    relative.split(/[\\/]/).every(x=>x&&x!=='.'&&x!=='..'),'PATH');
  const p=path.resolve(base,relative);need(p.toLowerCase().startsWith(base.toLowerCase()+path.sep),'PATH');return p;
}
function blob(root,commit,relative){
  const r=spawnSync('git',['cat-file','blob',commit+':'+relative],{cwd:root,windowsHide:true,maxBuffer:256*2**20});
  need(r.status===0,'GIT_FAILED:cat-file');return r.stdout;
}
// Fixed committed-content layouts only: as committed, CRLF, and either with the final line flipped.
// A layout is accepted only by the manifest SHA-256; arbitrary per-line layouts are not guessed.
export function eolVariants(bytes){
  const lines=bytes.toString('latin1').replace(/\r\n/g,'\n').split('\n'),last=lines.length-2;
  const join=end=>Buffer.from(lines.map((x,i)=>i<lines.length-1?x+end(i):x).join(''),'latin1');
  return [bytes,join(()=>'\n'),join(()=>'\r\n'),join(i=>i===last?'\r\n':'\n'),join(i=>i===last?'\n':'\r\n')];
}
const exactBytes=(b,row)=>b.length===row.size&&sha(b)===row.sha256.toLowerCase();
const exact=(p,row)=>fs.existsSync(p)&&fs.lstatSync(p).isFile()&&exactBytes(fs.readFileSync(p),row);
export const filesDigest=files=>sha(Buffer.from(JSON.stringify(
  files.map(r=>[r.path,r.sha256.toUpperCase(),r.size]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0)))).toUpperCase();
// Only exact private payload rows may be untracked. A tracked row may differ from the
// checkout only as the exact committed blob bytes (EOL layout), never as other content.
function assertCandidateStatus(root,payload,commit){
  for(const status of git(root,'status','--porcelain=v1','-z','--untracked-files=all').split('\0').filter(Boolean)){
    const kind=status.slice(0,2),relative=status.slice(3),row=payload.get(relative),file=inside(root,relative);
    need(kind==='??'&&row?.source_class==='PRIVATE_ASSET_RELEASE'&&exact(file,row)||
      kind===' M'&&row?.source_class==='GIT_SOURCE'&&exact(file,row)&&eolVariants(blob(root,commit,relative)).some(v=>v.equals(fs.readFileSync(file))),
      'CANDIDATE_NOT_CLEAN:'+relative);
  }
}
export function stageWebCandidate({manifest,manifestSha256,candidateRoot,privateRoot,basePackageRoot,
  assetManifestPath='krm/v1/manifest/manifest.json',webRepository=WEB_REPOSITORY,assetRepository=ASSET_REPOSITORY}){
  const candidate=directory(candidateRoot,'CANDIDATE_ROOT'),priv=directory(privateRoot,'PRIVATE_ROOT'),
    base=directory(basePackageRoot,'BASE_PACKAGE_ROOT');
  need(/^[a-f0-9]{40}$/.test(manifest?.web_git_sha||'')&&/^[a-f0-9]{40}$/.test(manifest.asset_git_sha||'')&&
    /^[a-f0-9]{64}$/i.test(manifestSha256||'')&&Array.isArray(manifest.files)&&manifest.files.length===manifest.file_count,'MANIFEST');
  need(git(candidate,'rev-parse','HEAD').trim()===manifest.web_git_sha&&
    git(candidate,'remote','get-url','origin').trim()===webRepository,'WEB_SOURCE');
  need(git(priv,'rev-parse','HEAD').trim()===manifest.asset_git_sha&&
    git(priv,'remote','get-url','origin').trim()===assetRepository&&
    !git(priv,'status','--porcelain=v1','--untracked-files=all').trim(),'ASSET_SOURCE');
  const assetBytes=fs.readFileSync(inside(priv,assetManifestPath));
  need(sha(assetBytes)===manifest.asset_manifest_sha256?.toLowerCase(),'ASSET_MANIFEST');
  const assets=new Map(JSON.parse(assetBytes).assets.map(r=>[r.relative_path,r]));
  const payload=new Map(manifest.files.map(r=>[r.path,r]));
  need(payload.size===manifest.files.length,'DUPLICATE_PATH');
  assertCandidateStatus(candidate,payload,manifest.web_git_sha);
  const counts={git_source:0,git_blob_bytes:0,base_package:0,private_checkout:0,already_staged:0},missing=[];
  for(const row of manifest.files){
    const target=inside(candidate,row.path);
    if(row.source_class==='GIT_SOURCE'){
      if(exact(target,row)){counts.git_source++;continue;}
      const bytes=eolVariants(blob(candidate,manifest.web_git_sha,row.path)).find(v=>exactBytes(v,row));
      if(!bytes){missing.push(row.path);continue;}
      fs.writeFileSync(target,bytes);need(exact(target,row),'STAGED_HASH:'+row.path);counts.git_blob_bytes++;continue;
    }
    need(row.source_class==='PRIVATE_ASSET_RELEASE','SOURCE_CLASS:'+row.path);
    const asset=assets.get(row.path);
    need(asset&&asset.size===row.size&&asset.sha256.toLowerCase()===row.sha256.toLowerCase(),'ASSET_PROVENANCE:'+row.path);
    if(exact(target,row)){counts.already_staged++;continue;}
    need(!fs.existsSync(target),'TARGET_EXISTS:'+row.path);
    const sources=[['base_package',inside(base,'assets/'+row.path)],['private_checkout',inside(priv,'krm/v1/assets/'+row.path)],
      ...(asset.source_provenance?.private_path?[['private_checkout',inside(priv,asset.source_provenance.private_path)]]:[])];
    const hit=sources.find(([,p])=>exact(p,row));
    // A text overlay may be EOL-converted by the private checkout; its committed blob is exact.
    const committed=!hit&&asset.source_provenance?.private_path&&
      blob(priv,manifest.asset_git_sha,asset.source_provenance.private_path);
    if(!hit&&!(committed&&exactBytes(committed,row))){missing.push(row.path);continue;}
    fs.mkdirSync(path.dirname(target),{recursive:true});
    if(hit)fs.copyFileSync(hit[1],target,fs.constants.COPYFILE_EXCL);else fs.writeFileSync(target,committed,{flag:'wx'});
    need(exact(target,row),'STAGED_HASH:'+row.path);counts[hit?hit[0]:'private_checkout']++;
  }
  // No receipt for a partial candidate; report every row lacking an admissible byte source.
  need(missing.length===0,'SOURCE_BYTES_UNAVAILABLE:'+missing.length+':'+missing.join(','));
  assertCandidateStatus(candidate,payload,manifest.web_git_sha);
  return {schema_version:WEB_CANDIDATE_SCHEMA,web_git_sha:manifest.web_git_sha,asset_git_sha:manifest.asset_git_sha,
    candidate_root:candidate,private_asset_checkout_root:priv,private_asset_base_package_root:base,
    source_manifest_sha256:manifestSha256.toUpperCase(),asset_manifest_sha256:manifest.asset_manifest_sha256.toLowerCase(),
    file_count:manifest.files.length,total_payload_bytes:manifest.files.reduce((n,r)=>n+r.size,0),
    files_digest:filesDigest(manifest.files),counts,production_used:false};
}
// Consumers bind the receipt to their exact payload rows before rebinding any root.
export function assertWebCandidateReceipt(receipt,{webSha,assetSha,files}){
  need(receipt?.schema_version===WEB_CANDIDATE_SCHEMA&&receipt.web_git_sha===webSha&&receipt.asset_git_sha===assetSha&&
    receipt.production_used===false&&receipt.file_count===files.length&&receipt.files_digest===filesDigest(files)&&
    [receipt.candidate_root,receipt.private_asset_checkout_root,receipt.private_asset_base_package_root]
      .every(p=>typeof p==='string'&&path.isAbsolute(p)&&!production(p)),'RECEIPT');
  return {candidate_root:receipt.candidate_root,source_root:receipt.candidate_root,private_asset_package_root:receipt.candidate_root,
    private_asset_checkout_root:receipt.private_asset_checkout_root,private_asset_base_package_root:receipt.private_asset_base_package_root};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const args={};for(let i=2;i<process.argv.length;i+=2){need(process.argv[i]?.startsWith('--'),'ARGS');args[process.argv[i].slice(2)]=process.argv[i+1];}
    const bytes=fs.readFileSync(args.manifest);need(sha(bytes)===String(args['manifest-sha256']).toLowerCase(),'MANIFEST_HASH');
    const out=args.output;need(typeof out==='string'&&path.isAbsolute(out)&&!production(out)&&!fs.existsSync(out),'OUTPUT');
    const receipt=stageWebCandidate({manifest:JSON.parse(bytes),manifestSha256:args['manifest-sha256'],
      candidateRoot:args['candidate-root'],privateRoot:args['private-root'],basePackageRoot:args['base-package-root']});
    fs.writeFileSync(out,json(receipt),{flag:'wx'});
    console.log(JSON.stringify({result:'KRM_WEB_CANDIDATE_STAGED',receipt:{path:out,sha256:sha(fs.readFileSync(out)).toUpperCase()},
      counts:receipt.counts,file_count:receipt.file_count,production_touched:false}));
  }catch(e){console.log(JSON.stringify({result:'BLOCKED',error:e.message}));process.exitCode=1;}
}
