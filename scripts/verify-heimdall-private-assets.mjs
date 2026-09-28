// Read-only asset admission check; licensed binaries never enter public Git.
// Private package: --root <heim-musk-dall/v1 with manifest/manifest.json>.
// Candidate folder before F admission: --root <folder holding the hashed files>.
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { HEIMDALL_ASSETS } from '../ops/ro-stack/dashboard/heimdall-media.mjs';
const at=process.argv.indexOf('--root');
assert.ok(at>=0 && process.argv[at+1], 'explicit --root required');
const root=resolve(process.argv[at+1]);
const manifestPath=join(root,'manifest/manifest.json');
const manifest=await access(manifestPath).then(()=>readFile(manifestPath,'utf8')).then(JSON.parse,()=>null);
const assets=[HEIMDALL_ASSETS.art,...Object.values(HEIMDALL_ASSETS.videos),...Object.values(HEIMDALL_ASSETS.wideVideos),
  HEIMDALL_ASSETS.backdrop,HEIMDALL_ASSETS.closeupBackdrop];
let admitted=0, candidate=0;
for(const asset of assets){
 const file=asset.url.split('/').pop();
 const row=manifest?.assets?.find(a=>a.asset_id===asset.id);
 let path;
 if(row){ assert.equal(row.sha256,asset.sha256); assert.equal(row.deploy.browser_url,asset.url);
   assert.equal(row.public_repo_allowed,false); path=join(root,row.private_path); admitted++; }
 else { path=join(root,file); candidate++; }
 assert.equal(createHash('sha256').update(await readFile(path)).digest('hex'),asset.sha256,file);
 assert.ok(file.includes(asset.sha256.slice(0,12)),'content-hashed file name '+file);
}
const repo=resolve(import.meta.dirname,'..');
const css=await readFile(join(repo,'ops/ro-stack/dashboard/styles.css'),'utf8');
assert.ok(css.includes(HEIMDALL_ASSETS.art.url));
const tracked=execFileSync('git',['ls-files','-z'],{cwd:repo,encoding:'utf8'}).split('\0');
const licensed=tracked.filter(p=>/heimdall|heim-musk|rainbow-bridge/i.test(p)&&/\.(mp4|webm|webp|png|jpg|jpeg|gif|wav|mp3)$/i.test(p));
assert.deepEqual(licensed,[]);
console.log(`HEIM_MUSK_DALL_ASSETS=PASS HASHES=${assets.length}/${assets.length} ADMITTED=${admitted} PENDING_PRIVATE_ADMISSION=${candidate} PUBLIC_LICENSED_BINARY_COUNT=0`);

