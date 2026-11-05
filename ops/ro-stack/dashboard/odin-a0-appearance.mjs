import { appearanceRootUrl, normalizeAppearanceLook } from './appearance-paperdoll.mjs';
import { validateAppearanceRoot, parseJson } from './appearance-pack.mjs';
import { rawShardRelsFor, resolveRawReference, validateRawDescriptors, validateRawShard, rawPath, RAW_DECODED_LIMITS } from './appearance-raw-schema.mjs';
import { inspectRawSpr, inspectRawAct } from './appearance-raw-binary.mjs';
import { createRawAppearanceLoader } from './appearance-raw-loader.mjs';
import { COMBAT_ACT_DATA } from './combat-act-data.generated.mjs';
import { createCombatActProfile } from './combat-act-profile.mjs';
import { createWeaponTypeOf } from './combat-audio.mjs';

const digest=async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n => n.toString(16).padStart(2,'0')).join('');

/** Raw identities use the same upstream tables as combat-act-profile, not a second weapon map. */
export function odinRawParts(look,root,api){
  const sex=look.sex===1?'male':'female',job=root.jobMap[look.job],parts=[];
  if(!job || look.body!==0 || look.job===32767)throw Error('Odin appearance body unavailable');
  const value=kind => {
    const result=api.lookAsset(kind,look[kind]);
    if(result?.valid!==true || result.found!==true)throw Error(`Odin appearance ${kind} unavailable`);
    return result;
  };
  const add=(role,need) => parts.push({role,need:{...need,sex}});
  add('body',{kind:'body',job,color:value('clothesColor').spriteId});
  const hair=root.hairMap[sex==='male'?'M':'F']?.[value('hair').spriteId];
  if(!hair)throw Error('Odin appearance hair unavailable');
  add('hair',{kind:'hair',id:hair,color:value('hairColor').spriteId});
  for(const role of ['headMid','headTop','headBottom'])if(look[role])add(role,{kind:'head',id:value(role).spriteId});
  if(look.robe)add('robe',{kind:'robe',job,id:value('robe').spriteId});
  const paths=COMBAT_ACT_DATA.paths,weaponType=createWeaponTypeOf(api.lookAsset)(look);
  if(look.weapon){
    const sprite=value('weapon').spriteId,name=(paths.weaponSuffix[sprite]??`_${sprite}`).slice(1);
    add('weapon',{kind:'weapon',job,name});
    const trail=paths.weaponTrailSuffix[weaponType];
    if(trail)add('weapon_trail',{kind:'weapon_trail',job,name:trail.slice(1)});
  }
  if(look.shield){
    const shield=value('shield');
    // #568 requires role/kind equality. An unsupported offhand weapon keeps showcase,
    // rather than silently drawing it as a shield or dropping an equipped layer.
    if(shield.assetKind!=='shield')throw Error('Odin offhand raw composition unavailable');
    add('shield',{kind:'shield',job,name:paths.shieldSuffix[shield.spriteId]??paths.shieldSuffix[1]});
  }
  return parts;
}

/** Once per appearance, outside action/frame updates. Original body ACT supplies
 * cadence because the raw program's indexCount is the maximum across all layers. */
export async function prepareOdinA0Appearance(input,{signal,rootUrl=appearanceRootUrl(),lookApi=() => globalThis.roAssetResolver?.appearanceLookAssets(),fetch:fetchFn=globalThis.fetch,createLoader=createRawAppearanceLoader}={}){
  const look=normalizeAppearanceLook(input);
  if(!look || !rootUrl)throw Error('Odin A0 root/look unavailable');
  const base=new URL(rootUrl),rootName=base.pathname.split('/').pop();
  if(!/^root\.[a-f0-9]{16}\.json$/.test(rootName))throw Error('Odin A0 root URL');
  async function download(rel,limit){
    signal?.throwIfAborted();
    const response=await fetchFn(new URL(rel,base).href,{signal});
    if(!response.ok)throw Error(`Odin A0 asset HTTP ${response.status}`);
    const reader=response.body.getReader(),chunks=[];let size=0;
    try{for(;;){signal?.throwIfAborted();const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit)throw Error('Odin A0 asset budget');chunks.push(value);}}
    catch(error){await reader.cancel().catch(() => {});throw error;}finally{reader.releaseLock();}
    const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
    const hash=await digest(bytes);signal?.throwIfAborted();
    if(!rel.includes(hash.slice(0,16)))throw Error('Odin A0 asset SHA mismatch');
    return bytes;
  }
  const [rootBytes,api]=await Promise.all([download(rootName,1048576),Promise.resolve().then(lookApi)]);
  const root=parseJson(rootBytes);validateAppearanceRoot(root);const descriptors=validateRawDescriptors(root);
  if(!api?.lookAsset)throw Error('Odin A0 look adapter unavailable');
  const parts=odinRawParts(look,root,api),body=parts[0].need;
  const shards=new Map();
  for(const rel of rawShardRelsFor(root,body)){
    const shard=parseJson(await download(rel,4*1048576));validateRawShard(shard,descriptors.get(rel));shards.set(rel,shard);
  }
  const {entry}=resolveRawReference(shards,body),appearanceHash=(await digest(new TextEncoder().encode(JSON.stringify(look)))).slice(0,16);
  signal?.throwIfAborted();
  const loader=createLoader({rootUrl}),dispose=() => loader.dispose();
  signal?.addEventListener('abort',dispose,{once:true});
  try{
    const cadenceTask=Promise.all([download(rawPath(entry.s,'spr'),RAW_DECODED_LIMITS.spr),download(rawPath(entry.a,'act'),RAW_DECODED_LIMITS.act)]).then(([s,a]) => {
      const act=inspectRawAct(a,inspectRawSpr(s));
      return Array.from({length:104},(_,index) => {
        const action=act.actions[index%act.actions.length];
        if(!action?.frames.length)throw Error('Odin A0 body action unavailable');
        return {count:action.frames.length,intervalMs:action.interval};
      });
    });
    const [cadence,row]=await Promise.all([cadenceTask,loader.prepare({parts,appearanceHash})]);
    signal?.throwIfAborted();loader.retain(row);
    const profile=createCombatActProfile({lookOf:() => look,weaponTypeOf:createWeaponTypeOf(api.lookAsset)})(1,{s:1,t:2,sk:'pc',tk:'mob'});
    if(!profile)throw Error('Odin A0 combat profile unavailable');
    return {parts,appearanceHash,cadence,loader,profile,dispose(){signal?.removeEventListener('abort',dispose);dispose();}};
  }catch(error){signal?.removeEventListener('abort',dispose);dispose();throw error;}
}
