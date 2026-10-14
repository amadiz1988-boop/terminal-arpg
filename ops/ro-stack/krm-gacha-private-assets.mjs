// Exact additive private Git candidate. No remote push or Production access.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {bytesHash} from './krm-release-data.mjs';
import {GACHA_PRIVATE_ASSET_ROWS,GACHA_PRIVATE_PROFILE} from './web-runtime-source-policy.mjs';
import {evaluate} from '../../scripts/storage-budget-guard.mjs';
const need=(v,c)=>{if(!v)throw Error('GACHA_PRIVATE_'+c);};
const json=v=>Buffer.from(JSON.stringify(v,null,2)+'\n');
const hex=s=>/^[a-f0-9]{40}$/.test(s||'');
export function gachaPackageMetadata(previous,previousPackage){
  const seen=new Set(previous.assets.map(r=>r.relative_path));
  need(GACHA_PRIVATE_ASSET_ROWS.every(r=>!seen.has(r.path)),'ALREADY_PRESENT');
  const added=GACHA_PRIVATE_ASSET_ROWS.map(r=>({relative_path:r.path,size:r.size,sha256:r.sha256.toLowerCase(),
    source_class:'PRIVATE_PACKAGE_REQUIRED',required_for_web_runtime:true,extension:path.posix.extname(r.path),
    source_provenance:{kind:'GACHA_PRIVATE_RECORD_V1',record:GACHA_PRIVATE_PROFILE}}));
  const assets=[...previous.assets,...added].sort((a,b)=>a.relative_path<b.relative_path?-1:1);
  need(new Set(assets.map(r=>r.relative_path.toLowerCase())).size===assets.length,'MANIFEST_COLLISION');
  const tree=createHash('sha256').update(assets.map(r=>`${r.relative_path}\0${r.size}\0${r.sha256.toLowerCase()}\n`).join('')).digest('hex');
  const source_class_counts={AUTHORIZED_CLIENT_SOURCE:0,PRIVATE_PACKAGE_REQUIRED:0};
  for(const r of assets){need(Object.hasOwn(source_class_counts,r.source_class),'SOURCE_CLASS');source_class_counts[r.source_class]++;}
  const manifest={...previous,assets,asset_count:assets.length,package_required_asset_count:assets.length,
    source_class_counts,expected_package_tree_sha256:tree};
  const manifestBytes=json(manifest),packageBytes=json({...previousPackage,package_version:GACHA_PRIVATE_PROFILE,
    asset_count:assets.length,manifest_sha256:bytesHash(manifestBytes).toLowerCase(),asset_tree_sha256:tree});
  return {manifestBytes,packageBytes};
}
export function createGachaPrivateCandidate({previousRoot,previousSha,manifestSha256,packageSha256,originalsRoot,output,capacityPlan}){
  const outside=p=>{need(path.isAbsolute(p||'')&&!path.resolve(p).toLowerCase().split(path.sep).includes('ghost-island-production'),'NON_PRODUCTION_ROOT');return fs.realpathSync.native(p);};
  const base=outside(previousRoot),originals=outside(originalsRoot),out=outside(output);
  const publicRoot=path.resolve(fileURLToPath(new URL('../../',import.meta.url)));
  need(![publicRoot,base,originals].some(r=>out===r||out.startsWith(r+path.sep)),'OUTPUT_INSIDE_SOURCE');
  need(hex(previousSha)&&fs.readdirSync(out).length===0,'FRESH_OUTPUT_AND_PIN');
  const git=(root,args,{env={},input}={})=>{const r=spawnSync('git',args,{cwd:root,windowsHide:true,input,
    env:{...process.env,...env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never'},maxBuffer:64*2**20,timeout:30000});
    need(!r.error&&r.status===0,'GIT:'+args[0]);return r.stdout;};
  const blob=p=>git(base,['cat-file','blob',previousSha+':'+p]);
  const previousManifest=blob('krm/v1/manifest/manifest.json'),previousPackage=blob('krm/v1/asset-package.json');
  need(bytesHash(previousManifest)===manifestSha256.toUpperCase()&&bytesHash(previousPackage)===packageSha256.toUpperCase(),'PREVIOUS_PACKAGE_HASH');
  const metadata=gachaPackageMetadata(JSON.parse(previousManifest),JSON.parse(previousPackage));
  const payload=GACHA_PRIVATE_ASSET_ROWS.map(r=>{
    const rel=r.path.replace('ops/ro-stack/gacha-private-assets/',''),[prefix,...tail]=rel.split('/');
    const source=path.join(originals,prefix==='gods'?'gacha-lucky-gods':'hunt-exchange-zerofuku',...tail),bytes=fs.readFileSync(source);
    need(bytes.length===r.size&&bytesHash(bytes)===r.sha256,'SOURCE_BYTES:'+r.path);return {path:'krm/v1/assets/'+r.path,bytes};
  });
  const plan=JSON.parse(fs.readFileSync(capacityPlan,'utf8').replace(/^\uFEFF/,'')),budget=evaluate(plan);
  need(budget.result==='PASS'&&path.resolve(plan.outputRoot)===out&&plan.scope==='NON_PRODUCTION'&&plan.operation==='build'&&
    plan.extraBytes>=64*2**20&&payload.every(r=>plan.files.some(f=>f.path===r.path&&f.bytes===r.bytes.length&&f.sha256.toUpperCase()===bytesHash(r.bytes))),'CAPACITY_PLAN');
  const store=path.join(out,'store.git');git(out,['init','--bare',store]);
  const baseObjects=git(base,['rev-parse','--git-path','objects']).toString().trim();
  const env={GIT_OBJECT_DIRECTORY:path.join(store,'objects'),GIT_ALTERNATE_OBJECT_DIRECTORIES:path.resolve(base,baseObjects),GIT_OPTIONAL_LOCKS:'0'};
  // Retained predecessor payload is read by the existing candidate resolver.
  // Preserve its object access without copying the predecessor object store.
  fs.writeFileSync(path.join(store,'objects','info','alternates'),env.GIT_ALTERNATE_OBJECT_DIRECTORIES+'\n',{flag:'wx'});
  const message=Buffer.from('G8L-171: 納入世界樹轉蛋2145個私有素材');
  const stream=[Buffer.from(`commit refs/heads/gacha-candidate\ncommitter G8L-171 Asset Builder <assets@example.invalid> ${Math.floor(Date.now()/1000)} +0800\ndata ${message.length}\n`),message,Buffer.from(`\nfrom ${previousSha}\n`)];
  for(const r of [...payload,{path:'krm/v1/manifest/manifest.json',bytes:metadata.manifestBytes},{path:'krm/v1/asset-package.json',bytes:metadata.packageBytes}]){
    stream.push(Buffer.from(`M 100644 inline ${r.path}\ndata ${r.bytes.length}\n`),r.bytes,Buffer.from('\n'));
  }
  stream.push(Buffer.from('\ndone\n'));git(store,['fast-import','--quiet'],{env,input:Buffer.concat(stream)});
  const sha=git(store,['rev-parse','refs/heads/gacha-candidate'],{env}).toString().trim();
  const tag='world-tree-gacha-v1-'+sha.slice(0,12);
  const contract=json({schema_version:'gacha-private-git-read-v1',candidate:{gitDir:store},processEnvironment:env});
  fs.writeFileSync(path.join(out,'read-contract.json'),contract,{flag:'wx'});
  fs.writeFileSync(path.join(out,'manifest.json'),metadata.manifestBytes,{flag:'wx'});
  fs.writeFileSync(path.join(out,'asset-package.json'),metadata.packageBytes,{flag:'wx'});
  const pin={source_root:store,sources:{repository:'https://github.com/amadiz1988-boop/ghost-island-assets.git',ref:'refs/tags/'+tag,sha},
    manifest_sha256:bytesHash(metadata.manifestBytes),package_sha256:bytesHash(metadata.packageBytes),
    addition:{profile:GACHA_PRIVATE_PROFILE,asset_release:tag,read_contract_sha256:bytesHash(contract)},
    published:false,production_touched:false};
  fs.writeFileSync(path.join(out,'private-pin.json'),json(pin),{flag:'wx'});
  return pin;
}
