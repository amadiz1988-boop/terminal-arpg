// Private, exact-byte local materialization. Never writes Production.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const root=path.resolve(import.meta.dirname,'..');
const args=process.argv.slice(2),reference=args[args.indexOf('--reference-root')+1],check=args.includes('--check');
if(!check&&(!args.includes('--reference-root')||!reference))throw Error('--reference-root is required');
const manifest=JSON.parse(await fs.readFile(path.join(root,'ops/ro-stack/dashboard/krm-ui-assets.json'),'utf8'));
const safe=(base,relative)=>{const p=path.resolve(base,relative);if(!p.startsWith(path.resolve(base)+path.sep))throw Error('PATH_ESCAPE');return p;};
for(const asset of manifest.assets){
 const target=safe(root,asset.deploy_path);
 const bytes=await fs.readFile(check?target:safe(reference,asset.reference_path));
 if(bytes.length!==asset.bytes||createHash('sha256').update(bytes).digest('hex')!==asset.sha256)throw Error(`ASSET_MISMATCH: ${asset.deploy_path}`);
 if(asset.width&&(bytes.readUInt32BE(16)!==asset.width||bytes.readUInt32BE(20)!==asset.height))throw Error(`DIMENSION_MISMATCH: ${asset.deploy_path}`);
 if(!check){await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,bytes);}
}
console.log(JSON.stringify({verifiedAssets:manifest.assets.length,mode:check?'CHECK_ONLY':'LOCAL_MATERIALIZED',productionTouched:false}));
