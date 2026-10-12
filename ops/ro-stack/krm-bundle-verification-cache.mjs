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
  return (sha256,scope,binding,verify)=>{
    const key=sha256.toLowerCase(),inputs=JSON.stringify(binding?.inputs??null);
    const prior=verified.get(key);
    if(prior && prior.scope===scope && prior.binding===binding && prior.inputs===inputs)return prior.value;
    const value=freezeVerifiedBundle(verify());
    verified.set(key,{scope,binding,inputs,value});
    return value;
  };
}
