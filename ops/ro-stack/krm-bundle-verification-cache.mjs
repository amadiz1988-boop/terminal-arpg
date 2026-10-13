import fs from 'node:fs';
import path from 'node:path';

// A verdict can only be reused while the entire physical file set and every
// file identity remain unchanged. Links and unreadable paths never qualify.
export function bundleFileSnapshot(root){
  try{
    const rows=[];
    const visit=p=>{const s=fs.lstatSync(p,{bigint:true});if(s.isSymbolicLink())throw Error('link');
      rows.push([path.relative(root,p),String(s.dev),String(s.ino),String(s.size),String(s.mtimeNs),String(s.ctimeNs),String(s.birthtimeNs)]);
      if(s.isDirectory())for(const name of fs.readdirSync(p).sort())visit(path.join(p,name));
      else if(!s.isFile())throw Error('type');};
    visit(root);return JSON.stringify(rows);
  }catch{return null;}
}

export function freezeVerifiedBundle(value) {
  if(value && typeof value==='object' && !Object.isFrozen(value)){
    for(const child of Object.values(value))freezeVerifiedBundle(child);
    Object.freeze(value);
  }
  return value;
}

// Memory belongs to one Node process. Failed verification is never cached.
export function createBundleVerificationCache() {
  const verified=new Map();
  return (sha256,scope,binding,verify,{snapshot=()=>'',forceFull=false}={})=>{
    const key=sha256.toLowerCase(),inputs=JSON.stringify(binding?.inputs??null);
    const prior=verified.get(key),before=snapshot();
    if(!forceFull && before!==null && prior && prior.snapshot===before && prior.scope===scope && prior.binding===binding && prior.inputs===inputs)return prior.value;
    verified.delete(key);
    const value=freezeVerifiedBundle(verify());
    const after=snapshot();
    if(before!==null&&before===after)verified.set(key,{scope,binding,inputs,value,snapshot:after});
    return value;
  };
}
