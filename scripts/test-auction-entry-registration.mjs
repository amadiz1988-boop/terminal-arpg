// Exercise the accepted generator on a small pinned-source overlay only.
// Existing HUNT/G106 worktrees and their protected source are read-only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const output = process.argv[2], native = process.env.G8L_AUCTION_NATIVE_ROOT;
if (!output || !native) throw Error('EXPLICIT_GUARDED_OUTPUT_AND_NATIVE_ROOT_REQUIRED');
const root = path.resolve(output);
if (existsSync(root) || /ghost-island-production/i.test(root) || !root.includes('g8l-auction-entry-prune')) throw Error('FRESH_ISOLATED_OUTPUT_REQUIRED');
const webRef = '635f1385bb1ce728222523aeb099a0e028d6e0ba';
const nativeRef = 'c17e0af97d5818b06ebc8dfc63c14da68aab7fba';
const blob = (cwd, ref, file) => execFileSync('git', ['show', `${ref}:${file}`], {cwd,encoding:'utf8',maxBuffer:4*1024*1024});
const put = (file, text) => { const p=path.join(root,file);mkdirSync(path.dirname(p),{recursive:true});writeFileSync(p,text); };
mkdirSync(root,{recursive:true});
try {
  const cfg='ops/ro-stack/world-tree-services/services/';
  for (const service of ['merchant','refine','kafra','card_synthesis','job_change']) put('web/'+cfg+service+'.json',blob('.',webRef,cfg+service+'.json'));
  put('web/'+cfg+'auction.json',readFileSync(cfg+'auction.json','utf8'));
  for(const file of ['scripts/world-tree-service-gen.mjs','ops/ro-stack/dashboard/index.html','ops/ro-stack/dashboard.mjs']) put('web/'+file,blob('.',webRef,file));
  for(const file of ['src/map/script_constants.hpp','conf/persistent_agent_commands.json']) put('native/'+file,blob(native,nativeRef,file));
  const file='tools/shared-service-hub/hub.json';
  const hub=JSON.parse(blob(native,nativeRef,file));
  const before=structuredClone(hub.services);
  const own=JSON.parse(readFileSync(path.join(native,file),'utf8'));
  hub.services.push(own.services.find(s=>s.kind==='AUCTION'));
  assert.deepEqual(hub.services.slice(0,-1),before);
  put('native/'+file,JSON.stringify(hub));
  const generator=await import(pathToFileURL(path.join(root,'web/scripts/world-tree-service-gen.mjs')));
  const options={webRoot:path.join(root,'web'),nativeRoot:path.join(root,'native')};
  const dry=await generator.run(options);
  assert.deepEqual(dry.errors,[]);
  assert.equal(dry.ctx.legacy.length,6);assert.equal(dry.ctx.templated.length,0);
  const auction=dry.ctx.legacy.find(s=>s.kind==='AUCTION');
  assert.equal(auction.fee.status,'EXTERNAL');assert.equal(auction.npcId,'G8L_HubAuction');
  // Apply only to the disposable overlay, then check generation is stable.
  generator.apply(dry);
  const check=await generator.run(options);assert.deepEqual(check.errors,[]);
  assert.ok(check.plan.every(p=>!['CREATE','UPDATE','CONFLICT'].includes(p.action)));
  console.log('AUCTION_REGISTRATION_PASS legacy=6 unchangedServices=5 dryRun=PASS overlayCheck=PASS sharedRootsWritten=0');
} finally {
  // This exact fresh test directory was created above; no predecessor/build tree.
  rmSync(root,{recursive:true});
}
