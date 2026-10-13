// G8L-169: stage a clean exact Web checkout as the KRM candidate and private-asset stage root.
// Bytes come only from that checkout, the pinned base package and a clean private asset
// checkout, or the four explicitly hash-pinned g106 EOL overlays. Sealed payloads
// supply comparison hashes only. Every row is size and SHA-256 checked.
// The receipt only rebinds candidate roots; KRM admission still re-verifies every file.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {reproduceEolLayout} from './post-debt-eol-proof.mjs';
import {HP60_SUCCESSOR as HP60} from './krm-hp60-successor.mjs';
export const WEB_CANDIDATE_SCHEMA='krm-web-candidate-stage-v1';
export const OVERLAY_SCHEMA='krm-web-hash-pinned-overlay-v1';
export const OVERLAY_PATHS=Object.freeze(['hunt-settings.css','hunt-settings.js','krm-frozen-shared.mjs','service-audio.mjs']
  .map(p=>'ops/ro-stack/dashboard/'+p));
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
// Hash the sealed file without retaining its bytes or using them as a candidate source.
function fileHash(p){
  const fd=fs.openSync(p,'r'),digest=createHash('sha256'),buffer=Buffer.alloc(64*1024);
  try{let n;while((n=fs.readSync(fd,buffer,0,buffer.length,null)))digest.update(buffer.subarray(0,n));}
  finally{fs.closeSync(fd);}return digest.digest('hex').toUpperCase();
}
function overlayRows(proof,proofHash,{webSha,files,manifestSha256}){
  if(!proof){need(!proofHash,'OVERLAY_PROOF_REQUIRED');return new Map();}
  need(proof.schema_version===OVERLAY_SCHEMA&&proof.web_git_sha===webSha&&
    /^[a-f0-9]{64}$/i.test(proofHash||'')&&typeof proof.authorization==='string'&&proof.authorization.trim()&&
    typeof proof.source_root==='string'&&path.isAbsolute(proof.source_root)&&!production(proof.source_root)&&
    Array.isArray(proof.files)&&proof.files.length===OVERLAY_PATHS.length,'OVERLAY_PROOF');
  const payload=new Map(files.map(r=>[r.path,r])),rows=new Map();
  for(const row of proof.files){
    const bound=payload.get(row.path),c=row.comparison;
    need(OVERLAY_PATHS.includes(row.path)&&!rows.has(row.path)&&bound?.source_class==='GIT_SOURCE'&&
      row.size===bound.size&&row.sha256?.toUpperCase()===bound.sha256.toUpperCase()&&
      typeof row.source_path==='string'&&path.resolve(row.source_path)===inside(path.resolve(proof.source_root),row.path)&&
      c?.sealed_payload_sha256?.toUpperCase()===bound.sha256.toUpperCase()&&
      c.manifest_file_sha256?.toUpperCase()===bound.sha256.toUpperCase()&&
      /^[a-f0-9]{64}$/i.test(c.source_manifest_sha256||'')&&
      (!manifestSha256||c.source_manifest_sha256.toUpperCase()===manifestSha256.toUpperCase())&&
      c.predecessor_transaction===HP60.predecessor&&c.predecessor_journal_sha256?.toUpperCase()===HP60.journal&&
      /^[a-f0-9]{64}$/i.test(c.predecessor_bundle_sha256||'')&&
      [c.source_manifest_path,c.predecessor_journal_path,c.sealed_payload_path].every(p=>typeof p==='string'&&path.isAbsolute(p))&&
      path.resolve(c.sealed_payload_path)===path.resolve(path.dirname(c.predecessor_journal_path),'bundle/payload',row.path),
      'OVERLAY_BINDING:'+row.path);
    rows.set(row.path,row);
  }
  return rows;
}
function validateOverlaySources(proof,proofHash,manifest,manifestSha256,candidate){
  const rows=overlayRows(proof,proofHash,{webSha:manifest.web_git_sha,files:manifest.files,manifestSha256}),bytes=new Map();
  if(!rows.size)return {rows,bytes};
  const source=directory(proof.source_root,'OVERLAY_ROOT');
  need(source!==candidate&&!candidate.toLowerCase().startsWith(source.toLowerCase()+path.sep),'OVERLAY_SOURCE_IS_TARGET');
  // Validate the whole set before the first candidate write. No Git command touches g106.
  for(const row of rows.values()){
    const p=inside(source,row.path),c=row.comparison;
    need(fs.lstatSync(p).isFile()&&fs.realpathSync.native(p).toLowerCase()===p.toLowerCase(),'OVERLAY_SOURCE_PATH:'+row.path);
    const b=fs.readFileSync(p),actual=sha(b).toUpperCase(),sealed=fileHash(c.sealed_payload_path);
    need(exactBytes(b,row)&&actual===sealed,'OVERLAY_HASH_MISMATCH:'+row.path+':source='+actual+':sealed='+sealed+':expected='+row.sha256);
    // The producer independently verifies the pinned predecessor journal/bundle.
    need(fileHash(c.source_manifest_path)===c.source_manifest_sha256.toUpperCase(),
      'OVERLAY_COMPARISON_CHANGED:'+row.path);
    need(reproduceEolLayout(blob(candidate,manifest.web_git_sha,row.path),b).output.equals(b),'OVERLAY_NOT_EOL_ONLY:'+row.path);
    bytes.set(row.path,b);
  }
  return {rows,bytes};
}
export const filesDigest=files=>sha(Buffer.from(JSON.stringify(
  files.map(r=>[r.path,r.sha256.toUpperCase(),r.size]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0)))).toUpperCase();
// Only exact private payload rows may be untracked. A tracked row may differ from the
// checkout only as the exact committed blob bytes (EOL layout), never as other content.
function assertCandidateStatus(root,payload,commit,overlays=new Map()){
  for(const status of git(root,'status','--porcelain=v1','-z','--untracked-files=all').split('\0').filter(Boolean)){
    const kind=status.slice(0,2),relative=status.slice(3),row=payload.get(relative),file=inside(root,relative);
    need(kind==='??'&&row?.source_class==='PRIVATE_ASSET_RELEASE'&&exact(file,row)||
      kind===' M'&&row?.source_class==='GIT_SOURCE'&&exact(file,row)&&
        (overlays.has(relative)||eolVariants(blob(root,commit,relative)).some(v=>v.equals(fs.readFileSync(file)))),
      'CANDIDATE_NOT_CLEAN:'+relative);
  }
}
export function stageWebCandidate({manifest,manifestSha256,candidateRoot,privateRoot,basePackageRoot,
  assetManifestPath='krm/v1/manifest/manifest.json',webRepository=WEB_REPOSITORY,assetRepository=ASSET_REPOSITORY,
  overlayProof=null,overlayProofSha256=null}){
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
  const overlays=validateOverlaySources(overlayProof,overlayProofSha256,manifest,manifestSha256,candidate);
  assertCandidateStatus(candidate,payload,manifest.web_git_sha,overlays.rows);
  const counts={git_source:0,git_blob_bytes:0,hash_pinned_overlay:0,base_package:0,private_checkout:0,already_staged:0},missing=[];
  for(const row of manifest.files){
    const target=inside(candidate,row.path);
    if(row.source_class==='GIT_SOURCE'){
      if(overlays.bytes.has(row.path)){
        if(!exact(target,row))fs.writeFileSync(target,overlays.bytes.get(row.path));
        need(exact(target,row),'STAGED_HASH:'+row.path);counts.hash_pinned_overlay++;continue;
      }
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
  assertCandidateStatus(candidate,payload,manifest.web_git_sha,overlays.rows);
  return {schema_version:WEB_CANDIDATE_SCHEMA,web_git_sha:manifest.web_git_sha,asset_git_sha:manifest.asset_git_sha,
    candidate_root:candidate,private_asset_checkout_root:priv,private_asset_base_package_root:base,
    source_manifest_sha256:manifestSha256.toUpperCase(),asset_manifest_sha256:manifest.asset_manifest_sha256.toLowerCase(),
    file_count:manifest.files.length,total_payload_bytes:manifest.files.reduce((n,r)=>n+r.size,0),
    files_digest:filesDigest(manifest.files),counts,production_used:false,
    ...(overlayProof?{hash_pinned_overlays:{proof_sha256:overlayProofSha256.toUpperCase(),
      proof_digest:sha(Buffer.from(JSON.stringify(overlayProof))).toUpperCase(),proof:structuredClone(overlayProof)}}:{})};
}
// Consumers bind the receipt to their exact payload rows before rebinding any root.
export function assertWebCandidateReceipt(receipt,{webSha,assetSha,files}){
  need(receipt?.schema_version===WEB_CANDIDATE_SCHEMA&&receipt.web_git_sha===webSha&&receipt.asset_git_sha===assetSha&&
    receipt.production_used===false&&receipt.file_count===files.length&&receipt.files_digest===filesDigest(files)&&
    [receipt.candidate_root,receipt.private_asset_checkout_root,receipt.private_asset_base_package_root]
      .every(p=>typeof p==='string'&&path.isAbsolute(p)&&!production(p)),'RECEIPT');
  const overlays=receipt.hash_pinned_overlays;
  if(overlays)need(/^[a-f0-9]{64}$/i.test(receipt.source_manifest_sha256||'')&&overlays.proof&&
    overlays.proof_digest===sha(Buffer.from(JSON.stringify(overlays.proof))).toUpperCase(),'OVERLAY_RECEIPT_DIGEST');
  overlayRows(overlays?.proof,overlays?.proof_sha256,{webSha,files,manifestSha256:receipt.source_manifest_sha256});
  return {...(overlays?{hash_pinned_overlays:structuredClone(overlays)}:{}),
    candidate_root:receipt.candidate_root,source_root:receipt.candidate_root,private_asset_package_root:receipt.candidate_root,
    private_asset_checkout_root:receipt.private_asset_checkout_root,private_asset_base_package_root:receipt.private_asset_base_package_root};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const args={};for(let i=2;i<process.argv.length;i+=2){need(process.argv[i]?.startsWith('--'),'ARGS');args[process.argv[i].slice(2)]=process.argv[i+1];}
    const bytes=fs.readFileSync(args.manifest);need(sha(bytes)===String(args['manifest-sha256']).toLowerCase(),'MANIFEST_HASH');
    const out=args.output;need(typeof out==='string'&&path.isAbsolute(out)&&!production(out)&&!fs.existsSync(out),'OUTPUT');
    let overlayProof=null;
    if(args['overlay-manifest']){
      const proofBytes=fs.readFileSync(args['overlay-manifest']);
      need(sha(proofBytes)===String(args['overlay-manifest-sha256']).toLowerCase(),'OVERLAY_MANIFEST_HASH');
      overlayProof=JSON.parse(proofBytes);
    }
    const receipt=stageWebCandidate({manifest:JSON.parse(bytes),manifestSha256:args['manifest-sha256'],
      candidateRoot:args['candidate-root'],privateRoot:args['private-root'],basePackageRoot:args['base-package-root'],
      overlayProof,overlayProofSha256:args['overlay-manifest-sha256']});
    fs.writeFileSync(out,json(receipt),{flag:'wx'});
    console.log(JSON.stringify({result:'KRM_WEB_CANDIDATE_STAGED',receipt:{path:out,sha256:sha(fs.readFileSync(out)).toUpperCase()},
      counts:receipt.counts,file_count:receipt.file_count,production_touched:false}));
  }catch(e){console.log(JSON.stringify({result:'BLOCKED',error:e.message}));process.exitCode=1;}
}
